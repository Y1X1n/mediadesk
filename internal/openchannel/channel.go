package openchannel

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"mediadesk-go/internal/analytics"
	"mediadesk-go/internal/store"
)

type Result struct {
	ChannelID string `json:"channelId"`
	Count     int    `json:"count"`
	HasMore   bool   `json:"hasMore"`
	Existing  bool   `json:"existing"`
	Applied   bool   `json:"applied"`
}

func Import(ctx context.Context, workspace, file, name string, apply bool) (Result, error) {
	name = strings.TrimSpace(name)
	if name == "" || len([]rune(name)) > 120 || strings.TrimSpace(workspace) == "" {
		return Result{}, errors.New("请指定工作区和账号名称")
	}
	f, err := os.Open(file)
	if err != nil {
		return Result{}, errors.New("无法打开导入文件")
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() > limit {
		return Result{}, errors.New("导入文件须为 16 MB 以内的作品列表")
	}
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil {
		return Result{}, errors.New("读取导入文件失败")
	}
	b, err := parse(data)
	if err != nil {
		return Result{}, err
	}
	mode := "ro"
	if apply {
		mode = "rw"
	}
	path, err := filepath.Abs(filepath.Join(workspace, "mediadesk.db"))
	if err != nil {
		return Result{}, err
	}
	u := url.URL{Scheme: "file", Path: path, RawQuery: "mode=" + mode + "&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)"}
	db, err := sql.Open("sqlite", u.String())
	if err != nil {
		return Result{}, err
	}
	defer db.Close()
	return b.save(ctx, db, name, info.ModTime(), apply)
}

func (b batch) save(ctx context.Context, db *sql.DB, name string, at time.Time, apply bool) (Result, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Result{}, err
	}
	defer tx.Rollback()
	var existing, conflict bool
	var last string
	if err = tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM channel_accounts WHERE id=? AND platform='douyin' AND auth_mode=? AND platform_uid=?),
	EXISTS(SELECT 1 FROM channel_accounts WHERE (id=? AND (platform!='douyin' OR auth_mode!=? OR platform_uid IS NOT ?))
	OR (platform='douyin' AND platform_uid=? AND id!=?)),
	coalesce((SELECT last_synced_at FROM channel_accounts WHERE id=?),'')`, b.id, Mode, b.uid, b.id, Mode, b.uid, b.uid, b.id, b.id).Scan(&existing, &conflict, &last); err != nil {
		return Result{}, err
	}
	if conflict || (!existing && name == "") {
		return Result{}, errors.New("抖音开放平台账号绑定不匹配")
	}
	stamp := at.UTC().Format("2006-01-02T15:04:05.000Z")
	if last > stamp {
		return Result{}, errors.New("本批作品早于已保存的采集时间")
	}
	result := Result{ChannelID: b.id, Count: len(b.rows), HasMore: b.more, Existing: existing}
	if !apply {
		return result, nil
	}
	if !existing {
		if _, err = tx.Exec(`INSERT INTO channel_accounts(id,platform,handle_name,platform_uid,auth_mode,created_at,updated_at)
		VALUES(?,'douyin',?,?,?,?,?)`, b.id, name, b.uid, Mode, stamp, stamp); err != nil {
			return Result{}, err
		}
	}
	if err = analytics.SaveOpenChannelPageTx(tx, b.id, b.uid, b.rows, at); err != nil {
		return Result{}, err
	}
	if err = tx.Commit(); err != nil {
		return Result{}, err
	}
	result.Applied = true
	return result, nil
}

func fetch(ctx context.Context) ([]byte, error) {
	path, err := exec.LookPath("douyin-open-cli")
	if err != nil {
		home, err := os.UserHomeDir()
		if err != nil {
			return nil, errors.New("未找到抖音开放平台工具")
		}
		path = filepath.Join(home, ".local", "bin", "douyin-open-cli")
	}
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, "video", "list", "--count", "30")
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err = cmd.Start(); err != nil {
		return nil, errors.New("无法启动抖音开放平台工具")
	}
	raw, err := io.ReadAll(io.LimitReader(out, limit+1))
	if err != nil || len(raw) > limit {
		cancel()
	}
	exit := cmd.Wait()
	if exit != nil || err != nil {
		return nil, errors.New("抖音开放平台未返回作品，请检查授权状态和网络")
	}
	return raw, nil
}

func Sync(ctx context.Context, st *store.Store, channelID string) error {
	return syncPage(ctx, st, channelID, fetch)
}

func syncPage(ctx context.Context, st *store.Store, channelID string, read func(context.Context) ([]byte, error)) error {
	var digest string
	err := st.DB.QueryRowContext(ctx, `SELECT platform_uid FROM channel_accounts WHERE id=? AND platform='douyin' AND auth_mode=?`, channelID, Mode).Scan(&digest)
	if err != nil || !strings.HasPrefix(digest, "sha256:") || len(digest) != 71 || channelID != "douyin-open-"+digest[7:39] {
		return errors.New("请先绑定该抖音开放平台账号")
	}
	raw, err := read(ctx)
	if err == nil {
		var b batch
		b, err = parse(raw)
		if err == nil && (b.id != channelID || b.uid != digest) {
			err = errors.New("当前抖音登录账号和绑定不同，未写入作品")
		}
		if err == nil {
			_, err = b.save(ctx, st.DB, "", time.Now(), true)
		}
	}
	if err != nil && ctx.Err() == nil {
		analytics.New(st).RecordChannelCollectionError(channelID, err)
	}
	return err
}

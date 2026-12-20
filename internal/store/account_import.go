package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

type AccountImport struct {
	Applied  bool           `json:"applied"`
	Added    map[string]int `json:"newRows"`
	Existing map[string]int `json:"existingRows"`
	Eligible int            `json:"eligibleLegacyCreators"`
}

func accountFile(dir string, write bool) (string, os.FileInfo, error) {
	if strings.TrimSpace(dir) == "" {
		return "", nil, errors.New("请指定现有工作区")
	}
	path, err := filepath.Abs(filepath.Join(dir, "mediadesk.db"))
	if err != nil {
		return "", nil, err
	}
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() {
		return "", nil, errors.New("找不到现有工作区数据库")
	}
	mode := "ro"
	if write {
		mode = "rw"
	}
	u := url.URL{Scheme: "file", Path: path, RawQuery: "mode=" + mode}
	return u.String(), info, nil
}

// ImportAccounts links one read-only snapshot to a single transaction. Existing rows always belong to the destination.
func ImportAccounts(ctx context.Context, from, to string, apply bool) (AccountImport, error) {
	var report AccountImport
	source, a, err := accountFile(from, false)
	if err != nil {
		return report, err
	}
	target, b, err := accountFile(to, apply)
	if err != nil {
		return report, err
	}
	if os.SameFile(a, b) {
		return report, errors.New("来源与目标工作区相同")
	}
	db, err := sql.Open("sqlite", target+"&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_pragma=trusted_schema(0)")
	if err != nil {
		return report, err
	}
	defer db.Close()
	conn, err := db.Conn(ctx)
	if err != nil {
		return report, err
	}
	defer conn.Close()
	if _, err = conn.ExecContext(ctx, "ATTACH DATABASE ? AS legacy", source); err != nil {
		return report, err
	}
	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return report, err
	}
	defer tx.Rollback()
	if err = validateImport(tx); err != nil {
		return report, err
	}
	report.Added = make(map[string]int)
	report.Existing = make(map[string]int)
	if err = tx.QueryRow(legacyAvailability + " SELECT count(*) FROM allowed").Scan(&report.Eligible); err != nil {
		return report, err
	}
	for _, table := range accountTables() {
		if err := table.transfer(tx, &report, apply); err != nil {
			return AccountImport{}, fmt.Errorf("%s: %w", table.name, err)
		}
	}
	if !apply {
		return report, nil
	}
	if err = verifyImport(tx); err != nil {
		return AccountImport{}, err
	}
	if err = tx.Commit(); err != nil {
		return AccountImport{}, err
	}
	report.Applied = true
	return report, nil
}

// Resolve the existing creator eligibility rule against legacy settings, without reading unrelated setting values.
const legacyAvailability = `WITH settings AS (SELECT key FROM legacy.settings),
 tracked_creators AS (SELECT id,platform FROM legacy.tracked_creators),
 allowed AS (SELECT id FROM tracked_creators WHERE ` + CreatorCanCollect + `)`

func validateImport(tx *sql.Tx) error {
	for _, db := range []string{"legacy", "main"} {
		var version int
		if err := tx.QueryRow("SELECT max(version) FROM " + db + ".schema_version").Scan(&version); err != nil || version < 22 {
			return errors.New("需先升级工作区数据库至 v22 或更新版本")
		}
	}
	for _, guard := range []struct{ query, msg string }{
		{`SELECT 1 FROM legacy.channel_accounts WHERE account_id IS NOT NULL`, "自有账号关联了旧项目身份，须先核对身份映射"},
		{`SELECT 1 FROM legacy.channel_accounts WHERE platform NOT IN (` + EditorialPlatformsSQL + `)
		  UNION ALL SELECT 1 FROM legacy.tracked_creators WHERE platform NOT IN (` + EditorialPlatformsSQL + `)`, "旧库含当前工作区范围外的平台"},
		{`SELECT 1 FROM legacy.channel_accounts s JOIN main.channel_accounts d ON d.platform=s.platform AND d.id!=s.id
		   WHERE (coalesce(s.platform_uid,'')!='' AND s.platform_uid=d.platform_uid)
		      OR (s.handle_name=d.handle_name AND (coalesce(s.platform_uid,'')='' OR coalesce(d.platform_uid,'')=''))`, "同平台自有账号身份有冲突，请先核对"},
		{`SELECT 1 FROM legacy.tracked_creators s JOIN main.tracked_creators d ON d.id!=s.id AND d.platform=s.platform
		   WHERE coalesce(s.uid,'')!='' AND d.uid=s.uid`, "对标账号已有不同标识，请先核对"},
		{`SELECT 1 FROM legacy.channel_works s JOIN main.channel_works d USING(channel_account_id,platform_item_id) WHERE s.id!=d.id
		  UNION ALL SELECT 1 FROM legacy.creator_works s JOIN main.creator_works d USING(creator_id,platform_item_id) WHERE s.id!=d.id`, "同一账号的作品已有不同标识"},
		{`SELECT 1 FROM legacy.channel_daily_snapshots s JOIN main.channel_daily_snapshots d USING(channel_account_id,stat_date) WHERE s.id!=d.id`, "同一账号的日快照已有不同标识"},
	} {
		var conflict bool
		if err := tx.QueryRow("SELECT EXISTS(" + guard.query + ")").Scan(&conflict); err != nil {
			return err
		}
		if conflict {
			return errors.New(guard.msg)
		}
	}
	return nil
}

func verifyImport(tx *sql.Tx) error {
	var unexpected bool
	// Compare permissions with the source using the same canonical predicate on both databases.
	query := `SELECT EXISTS(SELECT id FROM main.tracked_creators WHERE ` + CreatorCanCollect + `
	AND id IN (SELECT id FROM legacy.tracked_creators)
	EXCEPT SELECT id FROM (` + legacyAvailability + ` SELECT id FROM allowed))`
	if err := tx.QueryRow(query).Scan(&unexpected); err != nil {
		return err
	}
	if unexpected {
		return errors.New("采集权限会扩大，已回滚")
	}
	var bad bool
	if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM pragma_foreign_key_check)").Scan(&bad); err != nil {
		return err
	}
	var check string
	if err := tx.QueryRow("PRAGMA main.quick_check").Scan(&check); err != nil {
		return err
	}
	if bad || check != "ok" {
		return errors.New("工作区一致性校验未通过，已回滚")
	}
	return nil
}

type accountTable struct {
	name, columns, key          string
	selectList, scope, conflict string
}

func (t accountTable) transfer(tx *sql.Tx, r *AccountImport, apply bool) error {
	if t.selectList == "" {
		t.selectList = t.columns
	}
	if t.scope == "" {
		t.scope = "1"
	}
	source := " FROM legacy." + t.name + " s WHERE (" + t.scope + ")"
	destination := "(SELECT 1 FROM main." + t.name + " d WHERE " + t.key
	if t.conflict != "" {
		var bad bool
		if err := tx.QueryRow("SELECT EXISTS(SELECT 1" + source + " AND EXISTS" + destination + " AND (" + t.conflict + ")))").Scan(&bad); err != nil {
			return err
		}
		if bad {
			return errors.New("同一标识对应不同归属，已停止")
		}
	}
	add := source + " AND NOT EXISTS" + destination + ")"
	var count, missing int
	if err := tx.QueryRow("SELECT count(*)" + source).Scan(&count); err != nil {
		return err
	}
	if err := tx.QueryRow("SELECT count(*)" + add).Scan(&missing); err != nil {
		return err
	}
	r.Added[t.name] = missing
	r.Existing[t.name] = count - missing
	if !apply || missing == 0 {
		return nil
	}
	res, err := tx.Exec("INSERT INTO main." + t.name + " (" + t.columns + ") SELECT " + t.selectList + add)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil || n != int64(missing) {
		return errors.New("导入数量不符，已回滚")
	}
	return nil
}

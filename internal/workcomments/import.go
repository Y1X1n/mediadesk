package workcomments

import (
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type Report struct {
	Available int    `json:"available"`
	Partial   bool   `json:"partial"`
	Added     int    `json:"added"`
	Skipped   int    `json:"skipped"`
	Files     int    `json:"files"`
	Message   string `json:"message"`
}

func Import(db *sql.DB, work, sourceURL, path string, apply bool) (Report, error) {
	if work == "" && sourceURL == "" {
		return Report{}, errors.New("请先指定抖音作品链接或作品编号")
	}
	b, err := read(path)
	if err != nil {
		return Report{}, err
	}
	if sourceURL != "" && VideoID(sourceURL) != b.item {
		return Report{}, errors.New("下载链接与评论文件中的抖音作品编号不符")
	}
	tx, err := db.Begin()
	if err != nil {
		return Report{}, err
	}
	defer tx.Rollback()
	t, err := resolve(tx, work, b.item)
	if err != nil {
		return Report{}, err
	}
	report := Report{Skipped: b.skipped, Files: 1, Available: len(b.comments), Partial: b.partial}
	for _, c := range b.comments {
		var body string
		err := tx.QueryRow(`SELECT body FROM work_comments
    WHERE creator_work_id IS ? AND channel_work_id IS ? AND platform_item_id=? AND comment_id=?`,
			t.creator, t.channel, b.item, c.id).Scan(&body)
		if err == nil {
			if body != c.body {
				return Report{}, errors.New("同一评论编号已存在不同原文，文件未导入")
			}
			report.Skipped++
			continue
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return Report{}, err
		}
		if apply {
			_, err = tx.Exec(`INSERT INTO work_comments(id,creator_work_id,channel_work_id,platform_item_id,
    comment_id,parent_id,likes,body,published_at,collected_at)
    VALUES(?,?,?,?,?,NULLIF(?,''),?,?,NULLIF(?,''),?)`,
				rand.Text(), t.creator, t.channel, b.item, c.id, c.parent, c.likes, c.body, c.published, b.collected)
			if err != nil {
				return Report{}, err
			}
		}
		report.Added++
	}
	if err := tx.Commit(); err != nil {
		return Report{}, err
	}
	verb := "可导入"
	if apply {
		verb = "已导入"
	}
	report.Message = fmt.Sprintf("%s %d 条评论原文，跳过 %d 条重复或空内容", verb, report.Added, report.Skipped)
	if len(b.comments) == 0 {
		report.Message = "文件中没有可用评论原文，保留已有记录"
	}
	if b.partial {
		report.Message += "。采集完整性未确认"
	}
	return report, nil
}

// Only accept a single, fresh sidecar from the explicitly requested work.
func ImportDownload(db *sql.DB, sourceURL, outDir string, started time.Time) Report {
	if VideoID(sourceURL) == "" {
		return Report{Message: "批量结果仅保存文件。将已收录的抖音单条作品链接用于评论采集可直接导入原文"}
	}
	var sidecar string
	err := filepath.WalkDir(outDir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !d.Type().IsRegular() || !strings.HasSuffix(d.Name(), "_comments.json") {
			return nil
		}
		st, err := d.Info()
		if err != nil {
			return err
		}
		if !st.Mode().IsRegular() || st.ModTime().Before(started) {
			return nil
		}
		if sidecar != "" {
			return errors.New("多个文件")
		}
		sidecar = path
		return nil
	})
	if err != nil {
		return Report{Message: "未能唯一确定本次产生的评论文件，请指定单个文件导入"}
	}
	if sidecar == "" {
		return Report{Message: "未生成新的评论文件，未导入评论原文"}
	}
	report, err := Import(db, "", sourceURL, sidecar, true)
	if err != nil {
		var pathErr *os.PathError
		if errors.As(err, &pathErr) {
			return Report{Message: "评论文件不可用，请重新选择"}
		}
		return Report{Message: "未导入评论原文。" + err.Error()}
	}
	return report
}

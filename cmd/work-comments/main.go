package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"net/url"
	"os"
	"path/filepath"

	"mediadesk-go/internal/workcomments"
	_ "modernc.org/sqlite"
)

func run() error {
	workspace := flag.String("workspace", "", "现有工作区目录")
	work := flag.String("work", "", "已收录作品编号，格式为 creator:作品行ID 或 channel:作品行ID")
	link := flag.String("url", "", "已收录作品的完整抖音链接")
	path := flag.String("file", "", "要导入的单个评论 JSON 文件")
	apply := flag.Bool("apply", false, "将评论写入工作区，默认只预览")
	flag.Parse()
	if *workspace == "" || *path == "" || (*link == "" && *work == "") || flag.NArg() != 0 {
		return errors.New("work-comments -workspace DIR (-work WORK | -url URL) -file JSON [-apply]")
	}
	dbpath, err := filepath.Abs(filepath.Join(*workspace, "mediadesk.db"))
	if err != nil {
		return err
	}
	mode := "ro"
	if *apply {
		mode = "rw"
	}
	dsn := url.URL{Scheme: "file", Path: filepath.ToSlash(dbpath)}
	db, err := sql.Open("sqlite", dsn.String()+"?mode="+mode+"&_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)")
	if err != nil {
		return err
	}
	defer db.Close()
	var version int
	if err = db.QueryRow("SELECT max(version) FROM schema_version").Scan(&version); err != nil {
		return err
	}
	if version < 24 {
		return errors.New("此工作区尚未更新到评论入库版本")
	}
	r, err := workcomments.Import(db, *work, *link, *path, *apply)
	if err != nil {
		return err
	}
	return json.NewEncoder(os.Stdout).Encode(r)
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

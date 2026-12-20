package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"time"

	"mediadesk-go/internal/openchannel"
)

func main() {
	workspace := flag.String("workspace", "", "接收作品的现有工作区目录")
	file := flag.String("file", "", "抖音开放平台最近作品 JSON 文件")
	name := flag.String("name", "", "新账号的显示名称")
	apply := flag.Bool("apply", false, "确认创建或刷新同一开放平台身份的账号，默认只读预检")
	flag.Parse()
	if *workspace == "" || *file == "" || *name == "" || flag.NArg() > 0 {
		flag.Usage()
		os.Exit(2)
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	result, err := openchannel.Import(ctx, *workspace, *file, *name, *apply)
	if err == nil {
		err = json.NewEncoder(os.Stdout).Encode(result)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

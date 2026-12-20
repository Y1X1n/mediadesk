package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"time"

	"mediadesk-go/internal/store"
)

func main() {
	from := flag.String("from", "", "旧工作区目录，始终只读")
	to := flag.String("to", "", "接收账号历史的现有工作区目录")
	apply := flag.Bool("apply", false, "确认已备份并执行导入，默认只读预检")
	flag.Parse()
	if *from == "" || *to == "" || flag.NArg() > 0 {
		flag.Usage()
		os.Exit(2)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	result, err := store.ImportAccounts(ctx, *from, *to, *apply)
	if err == nil {
		err = json.NewEncoder(os.Stdout).Encode(result)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

package main

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"time"

	"mediadesk-go/internal/editorial"
)

const actor = "Gemini Neon"

type client struct {
	base  string
	track string
	http  *http.Client
}
type job struct {
	ID    string
	Step  string
	Rev   int
	Lease string
}
type args map[string]any

func (c client) request(op string, p args, out any) error {
	p["trackId"] = c.track
	p["executor"] = actor
	p["requestId"] = rand.Text()
	b, err := json.Marshal(args{"method": "workflow." + op, "args": []args{p}})
	if err != nil {
		return err
	}
	req, err := http.NewRequest(http.MethodPost, c.base+"/api/call", bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Origin", c.base)
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	var v struct {
		OK    bool
		Data  json.RawMessage
		Error struct{ Message string }
	}
	if err = json.NewDecoder(io.LimitReader(resp.Body, 16<<20)).Decode(&v); err != nil {
		return err
	}
	if !v.OK {
		return fmt.Errorf("%s: %s", op, v.Error.Message)
	}
	return json.Unmarshal(v.Data, out)
}
func (j job) params() args {
	return args{"revision": j.Rev, "stepId": j.Step, "runId": j.ID, "leaseId": j.Lease}
}

func (c client) queued(ids []string) ([]job, error) {
	result := make([]job, len(ids))
	seen := map[string]bool{}
	for i, id := range ids {
		var r editorial.Run
		if seen[id] || id == "" {
			return nil, errors.New("运行编号重复或为空")
		}
		seen[id] = true
		if err := c.request("read", args{"runId": id}, &r); err != nil {
			return nil, err
		}
		if r.Flow.Version < 6 || r.ID != id || r.Executor != actor || r.Reviewer != actor || r.State != "queued" || (r.StepID != "listen" && r.StepID != "audit") {
			return nil, fmt.Errorf("%s 未分配给 Gemini Neon 或当前不可领取", id)
		}
		if i > 0 && result[0].Step != r.StepID {
			return nil, errors.New("请分开领取盲读和复核任务")
		}
		result[i] = job{ID: id, Step: r.StepID, Rev: r.Revision}
	}
	return result, nil
}

func (c client) run(jobs []job) error {
	pending := map[string]job{}
	defer func() {
		for _, j := range pending {
			p := j.params()
			p["action"] = "fail"
			p["text"] = "审稿中断，请先核对 agy 记录和用量，未自动重试"
			if err := c.request("control", p, &editorial.Result{}); err != nil {
				fmt.Fprintln(os.Stderr, err)
			}
		}
	}()
	packet := map[string]args{}
	var instruction string
	for i, j := range jobs {
		var claim editorial.Result
		if err := c.request("claim", j.params(), &claim); err != nil {
			return err
		}
		j.Rev = claim.Revision
		j.Lease = claim.LeaseID
		key := fmt.Sprintf("R%d", i+1)
		pending[key] = j
		p := j.params()
		p["action"] = "task"
		var task editorial.Task
		if err := c.request("read", p, &task); err != nil {
			return err
		}
		if task.Packet == nil || task.Packet.Body == "" || task.Step.ID != j.Step {
			return errors.New("缺少授权送审稿")
		}
		instruction = task.Step.Instruction + " 每篇结果格式 " + task.Step.Output
		packet[key] = payload(task)
	}
	out, receipt, err := review(instruction, packet)
	if err != nil {
		return err
	}
	if len(out) != len(jobs) {
		return errors.New("审稿数量不一致")
	}
	for key, j := range pending {
		v, ok := out[key]
		if !ok || j.Step == "listen" && (v.Listening == nil || v.Audit != nil) || j.Step == "audit" && (v.Audit == nil || v.Listening != nil) {
			return errors.New("审稿结果与任务不匹配")
		}
	}
	for key, j := range pending {
		p := j.params()
		p["output"] = out[key]
		p["usage"] = receipt
		var saved editorial.Result
		if err := c.request("submit", p, &saved); err != nil {
			return err
		}
		delete(pending, key)
		fmt.Println(saved.RunID, saved.State, saved.StepID)
	}
	return nil
}

func main() {
	track := flag.String("track", "", "赛道 ID")
	port := flag.Int("port", 18659, "本机工作台端口")
	approve := flag.Bool("approve", false, "授权将所选任务的本步材料发往本机 agy 登录的 Gemini Neon High，可能计费")
	flag.Parse()
	if *track == "" || *port < 1 || *port > 65535 || flag.NArg() == 0 {
		fmt.Fprintln(os.Stderr, "neon-review -track TRACK [-approve] RUN...")
		os.Exit(2)
	}
	c := client{fmt.Sprintf("http://127.0.0.1:%d", *port), *track, &http.Client{Timeout: 20 * time.Second, Transport: &http.Transport{}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	jobs, err := c.queued(flag.Args())
	if err == nil && !*approve {
		fmt.Println("待审稿数", len(jobs), jobs[0].Step, "未调用模型")
		return
	}
	if err == nil {
		err = c.run(jobs)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

package editorial

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
)

const modelByteLimit = 160000

func taskSize(task Task) int {
	payload, _ := json.Marshal(task)
	return len(payload)
}

func splitWorks(m Source, budget int) ([]Source, error) {
	data, _ := json.Marshal(m)
	if len(data) <= budget {
		return []Source{m}, nil
	}
	if m.Text == "" {
		return nil, invalid("单条材料的附加信息太长，请核对原始资料")
	}
	body := []rune(m.Text)
	base := m
	base.Text = ""
	header, _ := json.Marshal(base)
	if len(header)+256 >= budget {
		return nil, invalid("本步业务资料太长，无法容纳作品")
	}
	var parts []Source
	for len(body) > 0 {
		n := min(len(body), budget-len(header))
		for n > 0 {
			base.Text = string(body[:n])
			b, _ := json.Marshal(base.Text)
			if len(header)+len(b) <= budget {
				break
			}
			n /= 2
		}
		if n == 0 {
			return nil, invalid("无法分段，请缩短业务资料")
		}
		parts = append(parts, base)
		body = body[n:]
	}
	return parts, nil
}

func researchBatches(task Task) ([]Task, error) {
	if taskSize(task) <= modelByteLimit {
		return []Task{task}, nil
	}
	base := task
	base.Materials = []Source{}
	base.Rules += " 本次只研读这一批。长稿按原顺序分段时沿用同一编号，只引用本段可见的原话。每个编号最多一条发现，保留具体依据，等待全部批次完成后统一选题。"
	budget := modelByteLimit - taskSize(base) - 128
	if budget < 1024 {
		return nil, invalid("业务资料或账号信息过长，请缩小范围")
	}
	var batches []Task
	current := base
	used := 0
	for _, m := range task.Materials {
		parts, err := splitWorks(m, budget-1)
		if err != nil {
			return nil, err
		}
		for _, part := range parts {
			b, _ := json.Marshal(part)
			if used > 0 && (used+len(b)+1 > budget || len(parts) > 1) {
				batches = append(batches, current)
				current = base
				used = 0
			}
			current.Materials = append(current.Materials, part)
			used += len(b) + 1
		}
	}
	if used > 0 {
		batches = append(batches, current)
	}
	if len(batches) == 0 {
		return nil, invalid("缺少可研读的材料")
	}
	return batches, nil
}

func (r *Run) modelTask(task Task) (Task, int, error) {
	if r.Flow.ID == "A" && r.StepID == "research" {
		// Retry diagnostics must not move the boundary of an already completed batch.
		task.Issues = nil
		task.Revision = 0
		batches, err := researchBatches(task)
		if err != nil {
			return Task{}, 0, err
		}
		count := len(batches)
		if count+1 > max(2, r.CallLimit) {
			return Task{}, 0, invalid(fmt.Sprintf("需要 %d 批研读和 1 次选题，超过授权上限。可调整上限后恢复，或转交外部执行者。", count))
		}
		if len(r.Batches) >= count {
			return Task{}, 0, conflict
		}
		return batches[len(r.Batches)], count, nil
	}
	if r.Flow.ID == "A" && r.StepID == "topics" && taskSize(task) > modelByteLimit {
		task.Materials = slices.Clone(task.Materials)
		for i := range task.Materials {
			task.Materials[i].Text = ""
		}
		task.Rules += " 依据前一步逐条核对过的 findings 和各批次观察生成选题，材料表仅提供标题与指标。"
		if taskSize(task) > modelByteLimit {
			task.Materials = nil
		}
	}
	if taskSize(task) > modelByteLimit {
		return Task{}, 0, invalid("本步资料仍超出模型上限，可转交外部执行者继续")
	}
	return task, 1, nil
}

func mergedResearch(outputs []Output) Output {
	combined := Output{Findings: []Finding{}}
	seen := map[string]int{}
	var notes []string
	for _, out := range outputs {
		notes = append(notes, out.Text)
		for _, f := range out.Findings {
			if i, ok := seen[f.ID]; ok {
				if combined.Findings[i].Quote == "" && f.Quote != "" {
					combined.Findings[i] = f
				}
				continue
			}
			seen[f.ID] = len(combined.Findings)
			combined.Findings = append(combined.Findings, f)
		}
	}
	combined.Text = strings.Join(notes, "\n\n")
	return combined
}

func (s *Service) saveBatch(t *Track, r *Run, in Input) error {
	if !r.automatic() || r.Flow.ID != "A" || r.StepID != "research" || r.Revision != in.Revision {
		return conflict
	}
	task, err := s.task(t, r, in.LeaseID)
	if err != nil {
		return err
	}
	batch, count, err := r.modelTask(task)
	if err != nil {
		return err
	}
	if count < 2 || clean(in.Output.Text) == "" || in.Output.Findings == nil {
		return invalid("请交付本批观察和发现")
	}
	allowed := materialMap(batch.Materials)
	for _, f := range in.Output.Findings {
		m, ok := allowed[f.ID]
		if !ok || !strings.Contains(m.Text, f.Quote) {
			return invalid("引用不属于当前研读批次")
		}
	}
	if err = s.checkFindings(t, r, in.Output.Findings); err != nil {
		return err
	}
	r.Batches = append(r.Batches, Output{Text: in.Output.Text, Findings: in.Output.Findings})
	if len(r.Batches) == count {
		in.Output = mergedResearch(r.Batches)
		_, err = s.advance(t, r, "submit", in, false)
		return err
	}
	delete(t.Leases, r.ID)
	r.change("queued", fmt.Sprintf("已研读 %d / %d 批", len(r.Batches), count), "")
	return nil
}

package editorial

import "strings"

func (t *Track) checkTranscript(run *Run, text string) error {
	const start = "【原稿】\n"
	const finish = "\n【编导拆解】\n"
	if len(run.Works) != 1 || !strings.Contains(text, start) {
		return nil
	}
	work := materialMap(t.Materials)[run.Works[0]]
	if !work.Approved || hash(work) != run.Hashes[work.ID] {
		return invalid("原稿已变化，请重新核对作品")
	}
	remaining := work.Text
	for {
		_, body, found := strings.Cut(text, start)
		if !found {
			break
		}
		raw, rest, ok := strings.Cut(body, finish)
		if !ok || raw == "" || clean(rest) == "" || !strings.HasPrefix(remaining, raw) {
			return invalid("请核对原稿段落顺序、标点和换行，原文与编导拆解应分开填写")
		}
		remaining = remaining[len(raw):]
		text = rest
	}
	if remaining != "" {
		return invalid("还有原文未拆解，请补齐最后的段落")
	}
	return nil
}

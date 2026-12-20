package corpus

import (
	"errors"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

var cueTiming = regexp.MustCompile(`^((?:\d{1,3}:)?[0-5]\d:[0-5]\d[.,]\d{3})[ \t]+-->[ \t]+((?:\d{1,3}:)?[0-5]\d:[0-5]\d[.,]\d{3})(?:[ \t]+.*)?$`)

type cue struct {
	start, end  int64
	first, last int
}

type Transcript struct {
	text       string
	paragraphs []string
	cues       []cue
}

type Evidence struct {
	Match   string `json:"match"`
	Before  string `json:"before"`
	After   string `json:"after"`
	Count   int    `json:"count"`
	StartMS *int64 `json:"startMs,omitempty"`
	EndMS   *int64 `json:"endMs,omitempty"`
}

func cueMillis(raw string) int64 {
	p := strings.Split(strings.ReplaceAll(raw, ",", "."), ":")
	last := strings.SplitN(p[len(p)-1], ".", 2)
	sec, _ := strconv.ParseInt(last[0], 10, 64)
	ms, _ := strconv.ParseInt(last[1], 10, 64)
	min, _ := strconv.ParseInt(p[len(p)-2], 10, 64)
	var hour int64
	if len(p) == 3 {
		hour, _ = strconv.ParseInt(p[0], 10, 64)
	}
	return ((hour*60+min)*60+sec)*1000 + ms
}

func ParseTranscript(raw string) (Transcript, error) {
	raw = strings.TrimPrefix(strings.ReplaceAll(strings.ReplaceAll(raw, "\r\n", "\n"), "\r", "\n"), "\ufeff")
	lines := strings.Split(raw, "\n")
	timed := strings.HasPrefix(strings.TrimSpace(raw), "WEBVTT")
	for _, line := range lines {
		s := strings.TrimSpace(line)
		if len(s) > 0 && s[0] >= '0' && s[0] <= '9' && strings.Contains(s, "-->") {
			timed = true
			break
		}
	}
	if !timed {
		return Transcript{text: Normalize(raw), paragraphs: strings.Split(raw, "\n\n")}, nil
	}
	var result Transcript
	var joined strings.Builder
	for i := 0; i < len(lines); {
		line := strings.TrimSpace(lines[i])
		i++
		p := cueTiming.FindStringSubmatch(line)
		if p == nil {
			if strings.Contains(line, "-->") {
				return result, errors.New("字幕时间格式无效。请粘贴完整的 SRT 或 WebVTT 字幕。")
			}
			if line == "NOTE" || strings.HasPrefix(line, "NOTE ") || line == "STYLE" || line == "REGION" {
				for i < len(lines) && strings.TrimSpace(lines[i]) != "" {
					i++
				}
			}
			continue
		}
		var cueLines []string
		for i < len(lines) && strings.TrimSpace(lines[i]) != "" && !strings.Contains(lines[i], "-->") {
			cueLines = append(cueLines, lines[i])
			i++
		}
		first, last := cueMillis(p[1]), cueMillis(p[2])
		if last <= first || len(result.cues) > 0 && first < result.cues[len(result.cues)-1].start {
			return result, errors.New("字幕时间倒序或区间无效，无法用于引用定位。")
		}
		text := Normalize(strings.Join(cueLines, " "))
		if text == "" {
			continue
		}
		if len(result.cues) > 0 {
			joined.WriteByte(' ')
		}
		offset := joined.Len()
		joined.WriteString(text)
		result.cues = append(result.cues, cue{first, last, offset, joined.Len()})
	}
	result.text = joined.String()
	if len(result.cues) == 0 {
		return result, errors.New("字幕文件没有可用的正文。")
	}
	return result, nil
}

func (t Transcript) Locate(quote string) Evidence {
	quote = Normalize(quote)
	if utf8.RuneCountInString(quote) < 6 {
		return Evidence{}
	}
	from := strings.Index(t.text, quote)
	if from < 0 {
		return Evidence{}
	}
	to := from + len(quote)
	a, b := []rune(t.text[:from]), []rune(t.text[to:])
	a = a[max(0, len(a)-36):]
	b = b[:min(len(b), 36)]
	result := Evidence{Match: quote, Before: string(a), After: string(b), Count: matches(t.text, quote)}
	if result.Count != 1 {
		return result
	}
	for _, cue := range t.cues {
		if cue.last <= from || cue.first >= to {
			continue
		}
		if result.StartMS == nil {
			v := cue.start
			result.StartMS = &v
		}
		if result.EndMS == nil || cue.end > *result.EndMS {
			v := cue.end
			result.EndMS = &v
		}
	}
	return result
}

func Normalize(s string) string { return strings.Join(strings.Fields(s), " ") }

func (t Transcript) Text() string { return t.text }

func (t Transcript) Paragraph(quote string) int {
	for i, block := range t.paragraphs {
		if strings.Contains(Normalize(block), quote) {
			return i + 1
		}
	}
	return 0
}

// Count overlapping occurrences as ambiguous too.
func matches(text, quote string) int {
	count := 0
	for {
		pos := strings.Index(text, quote)
		if pos < 0 {
			return count
		}
		count++
		_, width := utf8.DecodeRuneInString(text[pos:])
		text = text[pos+width:]
	}
}

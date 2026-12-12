package ai

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"

	"mediadesk-go/internal/store"
)

// Local de-AI-flavor scanning: fixed term list + structural patterns.
// Hits are reported with character offsets so the UI can highlight them.
var deaiTerms = []string{
	"值得注意的是", "值得一提的是", "综上所述", "总而言之", "总的来说", "简而言之",
	"在当今社会", "众所周知", "不可否认", "毋庸置疑", "至关重要", "不可或缺",
	"深入探讨", "深入剖析", "全面解析", "深度解析", "为您呈现", "让我们一探究竟",
	"让我们一起来", "赋能", "抓手", "颗粒度", "闭环", "保驾护航", "一站式",
	"革命性", "颠覆性", "前所未有", "引领行业", "开启新篇章", "乘风破浪",
	"首先其次", "让我们", "需要注意的是", "不难发现", "由此可见", "换句话说",
}

var deaiPatterns = []*regexp.Regexp{
	regexp.MustCompile(`首先[^，。]{0,40}其次`),
	regexp.MustCompile(`在[^，。]{0,24}背景下`),
	regexp.MustCompile(`随着[^，。]{0,30}的发展`),
	regexp.MustCompile(`不仅[^，。]{0,30}而且`),
}

type DeaiHit struct {
	Kind    string `json:"kind"`
	Text    string `json:"text"`
	Index   int    `json:"index"`
	Length  int    `json:"length"`
	Excerpt string `json:"excerpt"`
}

type DeaiScan struct {
	Hits         []DeaiHit `json:"hits"`
	TermCount    int       `json:"termCount"`
	PatternCount int       `json:"patternCount"`
	Risk         string    `json:"risk"`
	TotalChars   int       `json:"totalChars"`
}

func ScanDeai(text string) DeaiScan {
	runes := []rune(text)
	hits := []DeaiHit{}
	termsMatched := map[string]bool{}
	for _, term := range deaiTerms {
		termRunes := []rune(term)
		for i := 0; i+len(termRunes) <= len(runes); i++ {
			match := true
			for j := range termRunes {
				if runes[i+j] != termRunes[j] {
					match = false
					break
				}
			}
			if match {
				hits = append(hits, DeaiHit{
					Kind: "term", Text: term, Index: i, Length: len(termRunes),
					Excerpt: excerptAround(runes, i, len(termRunes)),
				})
				termsMatched[term] = true
				i += len(termRunes) - 1
			}
		}
	}
	patternsMatched := map[string]bool{}
	for _, re := range deaiPatterns {
		for _, loc := range re.FindAllStringIndex(text, 20) {
			matched := text[loc[0]:loc[1]]
			// convert byte offsets to rune offsets
			runeIndex := len([]rune(text[:loc[0]]))
			runeLen := len([]rune(matched))
			hits = append(hits, DeaiHit{
				Kind: "pattern", Text: matched, Index: runeIndex, Length: runeLen,
				Excerpt: excerptAround(runes, runeIndex, runeLen),
			})
			patternsMatched[re.String()] = true
		}
	}
	sort.Slice(hits, func(i, j int) bool { return hits[i].Index < hits[j].Index })
	risk := "clean"
	switch {
	case len(hits) > 8:
		risk = "high"
	case len(hits) > 3:
		risk = "medium"
	case len(hits) > 0:
		risk = "low"
	}
	if hits == nil {
		hits = []DeaiHit{}
	}
	return DeaiScan{
		Hits: hits, TermCount: len(termsMatched), PatternCount: len(patternsMatched),
		Risk: risk, TotalChars: len(runes),
	}
}

func excerptAround(runes []rune, start, length int) string {
	lo := start - 12
	if lo < 0 {
		lo = 0
	}
	hi := start + length + 12
	if hi > len(runes) {
		hi = len(runes)
	}
	return string(runes[lo:hi])
}

func (s *Service) DeaiScan(projectID string, content *string) (DeaiScan, error) {
	text := ""
	if content != nil {
		text = *content
	} else {
		var err error
		text, _, err = s.readScript(projectID)
		if err != nil {
			return DeaiScan{}, err
		}
	}
	return ScanDeai(text), nil
}

var variantAngles = []struct {
	Label string
	Hint  string
}{
	{"痛点共鸣", "从观众熟悉的痛点或尴尬瞬间切入，前三秒点名问题，再给出解法。"},
	{"干货清单", "开门见山给结论，分点讲清方法与细节，结尾给一个可立即执行的动作。"},
	{"故事叙事", "用一个具体场景或经历开场，在叙事中自然带出观点与方法。"},
}

func (s *Service) GenerateVariants(ctx context.Context, projectID, requestID string, emit func(map[string]any)) ([]map[string]any, error) {
	project, err := s.getProjectInfo(projectID)
	if err != nil {
		return nil, err
	}
	script, _, err := s.readScript(projectID)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(script) == "" {
		return nil, fmt.Errorf("当前主稿为空，无法生成变体")
	}
	var accountTone string
	var accountName string
	if project.AccountID != nil {
		var name, tone sql.NullString
		_ = s.Store.DB.QueryRow(`SELECT name, tone_style FROM accounts WHERE id = ?`, *project.AccountID).Scan(&name, &tone)
		accountName = name.String
		accountTone = tone.String
	}
	var referenceText string
	if project.SourceRefID != nil {
		var content sql.NullString
		_ = s.Store.DB.QueryRow(`SELECT content_text FROM references_items WHERE id = ?`, *project.SourceRefID).Scan(&content)
		referenceText = content.String
	}
	var angleText string
	if project.SourceAngleID != nil {
		var statement sql.NullString
		_ = s.Store.DB.QueryRow(`SELECT statement FROM angles WHERE id = ?`, *project.SourceAngleID).Scan(&statement)
		angleText = statement.String
	}
	if requestID == "" {
		requestID = newUUID()
	}
	versions := []map[string]any{}
	for i, angle := range variantAngles {
		if ctx.Err() != nil {
			if emit != nil {
				emit(map[string]any{"type": "variants_done", "requestId": requestID, "projectId": projectID, "versions": versions, "aborted": true})
			}
			return versions, nil
		}
		if emit != nil {
			emit(map[string]any{"type": "variant_start", "requestId": requestID, "projectId": projectID, "index": i, "label": angle.Label})
		}
		userPrompt := fmt.Sprintf("项目：%s\n目标：%s\n账号：%s（语气：%s）\n参考素材节选：%s\n创作角度：%s\n本变体方向：%s\n\n原稿：\n%s\n\n请只输出改写后的完整口播稿正文，不要标题、不要解释、不要代码围栏。",
			project.Title, project.Goal, accountName, accountTone,
			truncateRunes(referenceText, 1500), angleText, angle.Hint, truncateRunes(script, 6000))
		text, _, err := s.CompleteText(ctx, "chat",
			"你是短视频口播编导，在保持原意与事实的前提下按指定方向改写，语言口语自然，避免套话。", userPrompt, 4000)
		if err != nil {
			if emit != nil {
				emit(map[string]any{"type": "variant_error", "requestId": requestID, "projectId": projectID, "index": i, "message": err.Error()})
			}
			return versions, err
		}
		if emit != nil {
			emit(map[string]any{"type": "variant_delta", "requestId": requestID, "projectId": projectID, "index": i, "text": text})
		}
		version, err := s.SaveVersionOnly(projectID, text, "ai", "变体-"+angle.Label)
		if err != nil {
			return versions, err
		}
		versions = append(versions, version)
		if emit != nil {
			emit(map[string]any{"type": "variant_done", "requestId": requestID, "projectId": projectID, "index": i, "label": angle.Label, "version": version})
		}
	}
	if emit != nil {
		emit(map[string]any{"type": "variants_done", "requestId": requestID, "projectId": projectID, "versions": versions, "aborted": false})
	}
	return versions, nil
}

func (s *Service) DeaiRewrite(ctx context.Context, projectID string, content *string) (map[string]any, error) {
	source := ""
	if content != nil {
		source = *content
	} else {
		var err error
		source, _, err = s.readScript(projectID)
		if err != nil {
			return nil, err
		}
	}
	if strings.TrimSpace(source) == "" {
		return nil, fmt.Errorf("当前主稿为空，无法进行去 AI 味重写")
	}
	scan := ScanDeai(source)
	hitTexts := uniqueStrings(hitTexts(scan.Hits))
	var tone string
	var catchphrases []string
	if p, err := s.getProjectInfo(projectID); err == nil && p.AccountID != nil {
		var t sql.NullString
		var cp sql.NullString
		_ = s.Store.DB.QueryRow(`SELECT tone_style, catchphrases_json FROM accounts WHERE id = ?`, *p.AccountID).Scan(&t, &cp)
		tone = t.String
		catchphrases = parseJSONStringArray(cp.String)
	}
	userPrompt := fmt.Sprintf("请把下面稿子改写得更像真人口语表达：删掉套话与排比腔，长短句交错，保留全部事实与结构，不要新增信息。\n账号语气：%s\n口头禅参考：%s\n重点避免的 AI 套话：%s\n\n原稿：\n%s",
		tone, strings.Join(catchphrases, "、"), strings.Join(hitTexts, "、"), source)
	text, _, err := s.CompleteText(ctx, "utility",
		"你是口播稿润色编辑，只输出改写后的正文，不要标题不要解释。", userPrompt, 4000)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(text) == "" {
		return nil, fmt.Errorf("改写结果为空，请重试")
	}
	version, err := s.SaveVersionOnly(projectID, text, "deai", "去 AI 味重写")
	if err != nil {
		return nil, err
	}
	rescan := ScanDeai(text)
	return map[string]any{"version": version, "text": text, "scan": rescan}, nil
}

func hitTexts(hits []DeaiHit) []string {
	out := []string{}
	for _, h := range hits {
		out = append(out, h.Text)
	}
	return out
}

func uniqueStrings(in []string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, s := range in {
		if !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out
}

// Only the final filesystem check and commit share the editor's write lock.
type PrepGuard struct {
	Source     *string
	CommitLock sync.Locker
}

func prepDigest(script, prompt, shots string) string {
	return fmt.Sprintf("%x:%x:%x", sha256.Sum256([]byte(script)), sha256.Sum256([]byte(prompt)), sha256.Sum256([]byte(shots)))
}

func (s *Service) GeneratePrepDocs(ctx context.Context, projectID string, guard ...PrepGuard) (map[string]any, error) {
	project, script, err := s.readScriptInfo(projectID)
	if err != nil {
		return nil, err
	}
	if len(guard) > 0 && guard[0].Source != nil && *guard[0].Source != script {
		return nil, fmt.Errorf("主稿已更新，请重新读取后再生成")
	}
	if strings.TrimSpace(script) == "" {
		return nil, fmt.Errorf("当前主稿为空，无法生成提词稿与拍摄清单")
	}
	obj, _, err := s.CompleteJSON(ctx, "chat",
		"你是拍摄执行稿整理员。只输出 JSON：{\"teleprompter\":\"提词稿全文（按段落换行，停顿用空行标记）\",\"shotList\":\"拍摄清单（逐行列出镜头/画面/台词提示）\"}，不要解释。",
		fmt.Sprintf("项目：%s\n主稿：\n%s", project.Title, truncateRunes(script, 8000)), 6000)
	if err != nil {
		return nil, err
	}
	teleprompter, _ := obj["teleprompter"].(string)
	shotList, _ := obj["shotList"].(string)
	if strings.TrimSpace(teleprompter) == "" || strings.TrimSpace(shotList) == "" {
		return nil, fmt.Errorf("提词稿与拍摄清单结构不符合约定，请重试")
	}
	dir, err := s.projectDir(project.FolderRelPath)
	if err != nil {
		return nil, err
	}
	if len(guard) > 0 && guard[0].CommitLock != nil {
		guard[0].CommitLock.Lock()
		defer guard[0].CommitLock.Unlock()
	}
	current, _, err := s.readScript(projectID)
	if err != nil || current != script {
		return nil, fmt.Errorf("主稿已更新，本次结果未写入，请重新读取后再生成")
	}
	if err := os.WriteFile(filepath.Join(dir, "teleprompter.md"), []byte(teleprompter+"\n"), 0o644); err != nil {
		return nil, err
	}
	if err := os.WriteFile(filepath.Join(dir, "shot_list.md"), []byte(shotList+"\n"), 0o644); err != nil {
		return nil, err
	}
	if err := s.Store.SetSetting("copy.prep."+projectID, prepDigest(script, teleprompter+"\n", shotList+"\n")); err != nil {
		return nil, err
	}
	return map[string]any{
		"teleprompter": teleprompter, "shotList": shotList,
		"teleprompterPath": "teleprompter.md", "shotListPath": "shot_list.md",
		"generatedAt": store.NowISO(),
	}, nil
}

func (s *Service) readScriptInfo(projectID string) (projectInfo, string, error) {
	content, p, err := s.readScript(projectID)
	return p, content, err
}

func (s *Service) ReadPrepDocs(projectID string) (map[string]any, error) {
	p, err := s.getProjectInfo(projectID)
	if err != nil {
		return nil, err
	}
	dir, err := s.projectDir(p.FolderRelPath)
	if err != nil {
		return nil, err
	}
	readOrEmpty := func(name string) string {
		data, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			return ""
		}
		return string(data)
	}
	// Legacy documents remain available to Studio. The copy workflow only
	// presents them as current if both generated files and the source match.
	prompt, shots := readOrEmpty("teleprompter.md"), readOrEmpty("shot_list.md")
	script, _, readErr := s.readScript(projectID)
	var digest string
	_, _ = s.Store.GetSetting("copy.prep."+projectID, &digest)
	return map[string]any{
		"current":      readErr == nil && digest == prepDigest(script, prompt, shots),
		"teleprompter": prompt, "shotList": shots,
		"teleprompterPath": "teleprompter.md", "shotListPath": "shot_list.md",
	}, nil
}

func parseJSONStringArray(raw string) []string {
	var out []string
	if err := json.Unmarshal([]byte(raw), &out); err != nil || out == nil {
		return []string{}
	}
	return out
}

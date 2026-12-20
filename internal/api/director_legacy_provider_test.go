package api

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestLegacyStructureUsesOnlyLocatorVerifiedExcerpts(t *testing.T) {
	const quote = "当前文本中的一段证据"
	const sourceURL = "https://www.douyin.com/video/1901?ignored=fixture"
	full := map[string]string{sourceURL: quote + "。" + strings.Repeat("无关背景内容", 260)}
	excerpts, links := legacySourceExcerpts(full)
	refs := make([]map[string]string, len(legacyTextMoves))
	for i := range refs {
		refs[i] = map[string]string{"sourceId": "r1", "quote": quote}
	}
	raw, _ := json.Marshal(refs)
	if got, ok := legacyTextBeats(raw, excerpts, links, full); !ok || got[0].URL != sourceURL {
		t.Fatal("valid citation did not rejoin to the existing URL")
	}
	full[sourceURL] += "。" + quote
	if _, ok := legacyTextBeats(raw, excerpts, links, full); ok {
		t.Fatal("an ambiguous full-text quote looked unique only in the excerpt")
	}
}

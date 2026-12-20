package ai

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestLoadLocalAttachmentAndOpenAIMultimodalRender(t *testing.T) {
	dir := t.TempDir()
	vid := filepath.Join(dir, "clip.mp4")
	if err := os.WriteFile(vid, []byte("fake-mp4-bytes"), 0o644); err != nil {
		t.Fatal(err)
	}
	att, err := LoadLocalAttachment(vid)
	if err != nil || att.MimeType != "video/mp4" || att.DataBase64 == "" {
		t.Fatalf("unexpected attachment: %+v err=%v", att, err)
	}

	rendered := renderOpenAIMessages([]Message{{Role: "user", Content: "拆解这段视频", Attachments: []MediaAttachment{att}}})
	parts, ok := rendered[0]["content"].([]map[string]any)
	if !ok || len(parts) != 2 || parts[1]["type"] != "video_url" {
		t.Fatalf("expected multimodal video_url part, got %#v", rendered[0]["content"])
	}
	bad := filepath.Join(dir, "doc.txt")
	_ = os.WriteFile(bad, []byte("hello"), 0o644)
	if _, err := LoadLocalAttachment(bad); err == nil || !strings.Contains(err.Error(), "暂不支持") {
		t.Fatalf("expected unsupported extension error, got %v", err)
	}
}

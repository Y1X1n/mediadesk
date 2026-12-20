package ai

import (
	"encoding/base64"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// MediaAttachment carries a bounded inline media file (video, image or audio)
// for multimodal online models (e.g. Gemini video understanding, Qwen-VL).
type MediaAttachment struct {
	MimeType   string `json:"mimeType"`
	DataBase64 string `json:"dataBase64"`
}

const MaxInlineMediaBytes = 18 * 1024 * 1024

var mediaExtMime = map[string]string{
	".mp4":  "video/mp4",
	".mov":  "video/quicktime",
	".webm": "video/webm",
	".m4v":  "video/mp4",
	".jpg":  "image/jpeg",
	".jpeg": "image/jpeg",
	".png":  "image/png",
	".webp": "image/webp",
	".mp3":  "audio/mpeg",
	".wav":  "audio/wav",
	".m4a":  "audio/mp4",
}

// LoadLocalAttachment reads a bounded local media file and returns its base64
// payload with a validated MIME type.
func LoadLocalAttachment(path string) (MediaAttachment, error) {
	clean := strings.TrimSpace(path)
	if clean == "" {
		return MediaAttachment{}, fmt.Errorf("媒体文件路径为空")
	}
	ext := strings.ToLower(filepath.Ext(clean))
	mime, ok := mediaExtMime[ext]
	if !ok {
		return MediaAttachment{}, fmt.Errorf("暂不支持直接发送 %s 格式，请使用 mp4/mov/webm/jpg/png", ext)
	}
	info, err := os.Stat(clean)
	if err != nil {
		return MediaAttachment{}, fmt.Errorf("无法读取媒体文件：%w", err)
	}
	if info.IsDir() || info.Size() == 0 {
		return MediaAttachment{}, fmt.Errorf("媒体文件为空或不是有效文件")
	}
	if info.Size() > MaxInlineMediaBytes {
		return MediaAttachment{}, fmt.Errorf("视频文件超过 %dMB 直传上限，请先压缩或附逐字稿后拆片", MaxInlineMediaBytes/(1024*1024))
	}
	raw, err := os.ReadFile(clean)
	if err != nil {
		return MediaAttachment{}, err
	}
	return MediaAttachment{
		MimeType:   mime,
		DataBase64: base64.StdEncoding.EncodeToString(raw),
	}, nil
}

func renderOpenAIContent(m Message) any {
	if len(m.Attachments) == 0 {
		return m.Content
	}
	parts := []map[string]any{}
	if m.Content != "" {
		parts = append(parts, map[string]any{"type": "text", "text": m.Content})
	}
	for _, a := range m.Attachments {
		if a.DataBase64 == "" || a.MimeType == "" {
			continue
		}
		dataURL := "data:" + a.MimeType + ";base64," + a.DataBase64
		if strings.HasPrefix(a.MimeType, "video/") {
			parts = append(parts, map[string]any{"type": "video_url", "video_url": map[string]any{"url": dataURL}})
		} else {
			parts = append(parts, map[string]any{"type": "image_url", "image_url": map[string]any{"url": dataURL}})
		}
	}
	return parts
}

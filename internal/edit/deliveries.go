// Project-bound receipts for finished ChatCut files. Never enumerate exports:
// it may also contain files made by other features or added by the user.
package edit

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"mediadesk-go/internal/store"
)

const deliveryLimit = 20

// Delivery contains no absolute path, transcript or source filename.
type Delivery struct {
	ID         string `json:"id"`
	ProjectID  string `json:"projectId"`
	Kind       string `json:"kind"`
	FileName   string `json:"fileName"`
	CreatedAt  string `json:"createdAt"`
	Revision   int    `json:"revision"`
	DurationMs int64  `json:"durationMs"`
	SizeBytes  int64  `json:"sizeBytes"`
	Burned     bool   `json:"burned"`
	Current    bool   `json:"current"`
	Available  bool   `json:"available"`
}
type receipt struct {
	Delivery
	Snapshot string `json:"snapshot"`
	Hash     string `json:"hash"`
	Modified int64  `json:"modified"`
}

// Re-rendering updates stats and revision without changing the output. Bind
// each receipt to effective output inputs, not to today's revision counter.
func outputKey(t Timeline, kind string) string {
	var inputs any
	if kind == "srt" {
		inputs = []any{t.ProjectID, t.PrimaryAssetID, FormatSRT(OutputSRTCues(BuildOutputCues(t)))}
	} else {
		inputs = []any{t.ProjectID, t.PrimaryAssetID, t.Tracks, BuildOutputCues(t), t.SubtitleStyle, t.Render}
	}
	data, _ := json.Marshal(inputs)
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

func receiptKey(projectID string) string { return "chatcut.receipts.v1." + projectID }

// Resolve only the existing project's direct exports folder. Check both
// directory components for symlinks/junctions before creating or opening files.
func (m *Manager) exportDir(projectID string, create bool) (string, error) {
	dir, err := m.projectDir(projectID)
	if err != nil {
		return "", err
	}
	base := filepath.Join(m.Store.WorkspaceRoot, "projects")
	if filepath.Dir(dir) != base {
		return "", Errf(CodeInvalid, "项目目录不合法。")
	}
	for i, dir := range []string{base, dir, filepath.Join(dir, "exports")} {
		if create && i == 2 {
			if err := os.Mkdir(dir, 0755); err != nil && !os.IsExist(err) {
				return "", Errf(CodeIO, "无法创建交付目录。")
			}
		}
		stat, err := os.Lstat(dir)
		if err != nil || !stat.IsDir() || stat.Mode()&(os.ModeSymlink|os.ModeIrregular) != 0 {
			return "", Errf(CodeIO, "交付目录不存在或不是本项目的普通目录。")
		}
	}
	return filepath.Join(dir, "exports"), nil
}

func validReceipt(r receipt, projectID string) bool {
	id, err := hex.DecodeString(r.ID)
	return err == nil && len(id) == 8 && r.ProjectID == projectID && (r.Kind == "srt" || r.Kind == "mp4") &&
		filepath.IsLocal(r.FileName) && filepath.Base(r.FileName) == r.FileName &&
		!strings.ContainsAny(r.FileName, "/\\:\x00") && !strings.HasPrefix(r.FileName, ".part-") &&
		filepath.Ext(r.FileName) == "."+r.Kind && r.SizeBytes > 0 && len(r.Hash) == 64 && len(r.Snapshot) == 64
}
func (m *Manager) receipts(projectID string) ([]receipt, error) {
	if _, err := m.projectFolder(projectID); err != nil {
		return nil, err
	}
	var saved []receipt
	if _, err := m.Store.GetSetting(receiptKey(projectID), &saved); err != nil {
		return nil, Errf(CodeDB, "无法读取当前项目的交付记录。")
	}
	items := make([]receipt, 0, deliveryLimit)
	for _, r := range saved {
		if validReceipt(r, projectID) {
			items = append(items, r)
		}
		if len(items) == deliveryLimit {
			break
		}
	}
	return items, nil
}

// Never accept a link or a replacement between stat and open. OpenInRoot
// additionally rejects any attempt to traverse outside the exports directory.
func openOutput(dir, name string) (*os.File, os.FileInfo, error) {
	before, err := os.Lstat(filepath.Join(dir, name))
	if err != nil || !before.Mode().IsRegular() {
		return nil, nil, Errf(CodeNotFound, "文件已移动、失效或不是普通文件。")
	}
	f, err := os.OpenInRoot(dir, name)
	if err != nil {
		return nil, nil, Errf(CodeNotFound, "无法打开此交付文件。")
	}
	info, err := f.Stat()
	if err != nil || !os.SameFile(before, info) || !info.Mode().IsRegular() {
		f.Close()
		return nil, nil, Errf(CodeIO, "交付文件已变更。")
	}
	return f, info, nil
}
func outputHash(f *os.File) (string, error) {
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	if _, err := f.Seek(0, 0); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func (m *Manager) rememberDelivery(t Timeline, kind, name string, duration int64, burned bool) error {
	dir, err := m.exportDir(t.ProjectID, false)
	if err != nil {
		return err
	}
	f, info, err := openOutput(dir, name)
	if err != nil {
		return err
	}
	defer f.Close()
	sum, err := outputHash(f)
	if err != nil || info.Size() == 0 {
		return Errf(CodeIO, "文件已生成，但无法核对内容。请检查项目的 exports 目录。")
	}
	r := receipt{
		Delivery: Delivery{ID: newJobID(), ProjectID: t.ProjectID, Kind: kind, FileName: name, CreatedAt: store.NowISO(), Revision: t.Revision, DurationMs: duration, SizeBytes: info.Size(), Burned: burned},
		Snapshot: outputKey(t, kind), Hash: sum, Modified: info.ModTime().UnixNano(),
	}
	if !validReceipt(r, t.ProjectID) {
		return Errf(CodeInvalid, "文件已生成，但交付记录无效。请检查项目的 exports 目录。")
	}
	m.opMu.Lock()
	defer m.opMu.Unlock()
	previous, err := m.receipts(t.ProjectID)
	if err != nil {
		return err
	}
	// Trimming metadata must never delete a user's earlier files.
	if len(previous) >= deliveryLimit {
		previous = previous[:deliveryLimit-1]
	}
	if err := m.Store.SetSetting(receiptKey(t.ProjectID), append([]receipt{r}, previous...)); err != nil {
		return Errf(CodeDB, "文件已生成，交付记录写入失败。请检查项目的 exports 目录。")
	}
	return nil
}

func (m *Manager) Deliveries(projectID string) ([]Delivery, error) {
	t, err := m.GetTimeline(projectID)
	if err != nil {
		return nil, err
	}
	saved, err := m.receipts(projectID)
	if err != nil {
		return nil, err
	}
	result := make([]Delivery, 0, len(saved))
	if len(saved) == 0 {
		return result, nil
	}
	dir, dirErr := m.exportDir(projectID, false)
	keys := map[string]string{"srt": outputKey(t, "srt"), "mp4": outputKey(t, "mp4")}
	for _, r := range saved {
		item := r.Delivery
		item.Current = r.Snapshot == keys[item.Kind]
		item.Available = false
		if dirErr == nil {
			info, err := os.Lstat(filepath.Join(dir, r.FileName))
			item.Available = err == nil && info.Mode().IsRegular() && info.Size() == r.SizeBytes && info.ModTime().UnixNano() == r.Modified
		}
		result = append(result, item)
	}
	return result, nil
}

// OpenDelivery accepts only an opaque project-scoped receipt ID. The caller
// serves the already verified handle, never a browser-supplied local path.
func (m *Manager) OpenDelivery(projectID, id string) (*os.File, Delivery, error) {
	saved, err := m.receipts(projectID)
	if err != nil {
		return nil, Delivery{}, err
	}
	for _, r := range saved {
		if r.ID != id {
			continue
		}
		dir, err := m.exportDir(projectID, false)
		if err != nil {
			return nil, Delivery{}, err
		}
		f, info, err := openOutput(dir, r.FileName)
		if err != nil {
			return nil, Delivery{}, err
		}
		if info.Size() == r.SizeBytes && info.ModTime().UnixNano() == r.Modified {
			if sum, err := outputHash(f); err == nil && sum == r.Hash {
				return f, r.Delivery, nil
			}
		}
		f.Close()
		return nil, Delivery{}, Errf(CodeIO, "文件内容已变更，请重新导出。")
	}
	return nil, Delivery{}, Errf(CodeNotFound, "本项目没有这条交付记录。")
}

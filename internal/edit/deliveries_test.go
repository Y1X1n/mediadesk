package edit

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDeliveryVersionRecoveryAndIntegrity(t *testing.T) {
	m, id, root := newEditTestManager(t)
	before, err := m.GetTimeline(id)
	if err != nil {
		t.Fatal(err)
	}
	initial, rel, err := m.ExportSRTAt(id, &before.Revision)
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(root, "projects", "folder-edit")
	absolute := filepath.Join(dir, filepath.FromSlash(rel))
	if err := os.WriteFile(filepath.Join(dir, "exports", "unrelated.mp4"), []byte("other"), 0600); err != nil {
		t.Fatal(err)
	}
	// Recreate the job manager: receipts must not depend on its in-memory jobs.
	m = NewManager(m.Store)
	rows, err := m.Deliveries(id)
	if err != nil || len(rows) != 1 || !rows[0].Current || !rows[0].Available {
		t.Fatalf("reopen %#v: %v", rows, err)
	}
	oldID := rows[0].ID
	if _, _, err := m.OpenDelivery("other", oldID); err == nil {
		t.Fatal("cross-project receipt")
	}
	if _, _, err := m.OpenDelivery(id, "../"+oldID); err == nil {
		t.Fatal("path accepted as ID")
	}
	before.Cues[0].Text = "新版本"
	changed, err := m.SaveTimeline(before)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := m.ExportSRTAt(id, &before.Revision); err == nil {
		t.Fatal("stale export accepted")
	}
	if _, err := m.StartRender(id, RenderOptions{ExpectedRevision: &before.Revision}); err == nil || !strings.Contains(err.Error(), "时间线已变化") {
		t.Fatalf("render did not reject old revision: %v", err)
	}
	latest, second, err := m.ExportSRTAt(id, &changed.Revision)
	if err != nil || initial == latest || rel == second {
		t.Fatalf("overwritten %q %q %v", rel, second, err)
	}
	restored, err := os.ReadFile(absolute)
	if err != nil || string(restored) != initial {
		t.Fatal("initial subtitle file changed")
	}
	rows, err = m.Deliveries(id)
	if err != nil || len(rows) != 2 || rows[1].Current || !rows[0].Current {
		t.Fatalf("versions %#v: %v", rows, err)
	}
	// A mere render timestamp/revision bump must not mark the subtitle out of date.
	m.TouchRendered(id)
	rows, err = m.Deliveries(id)
	if err != nil || !rows[0].Current {
		t.Fatal("timestamp change invalidated SRT")
	}
	stat, _ := os.Stat(absolute)
	restored[0] ^= 1
	if err := os.WriteFile(absolute, restored, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(absolute, stat.ModTime(), stat.ModTime()); err != nil {
		t.Fatal(err)
	}
	if f, _, err := m.OpenDelivery(id, oldID); err == nil {
		f.Close()
		t.Fatal("modified same-size file accepted")
	}
	if err := os.Rename(absolute, absolute+".moved"); err != nil {
		t.Fatal(err)
	}
	rows, err = m.Deliveries(id)
	if err != nil || rows[1].Available {
		t.Fatal("missing file marked available")
	}
}
func TestDeliveryMetadataLimitPreservesEveryFile(t *testing.T) {
	m, id, root := newEditTestManager(t)
	var first string
	for i := 0; i < deliveryLimit+2; i++ {
		_, rel, err := m.ExportSRT(id)
		if err != nil {
			t.Fatal(err)
		}
		if i == 0 {
			first = rel
		}
	}
	rows, err := m.Deliveries(id)
	if err != nil || len(rows) != deliveryLimit {
		t.Fatalf("count %d, %v", len(rows), err)
	}
	if _, err := os.Stat(filepath.Join(root, "projects", "folder-edit", filepath.FromSlash(first))); err != nil {
		t.Fatal("old file was removed")
	}
}
func TestDeliveryInvalidRecordAndLink(t *testing.T) {
	m, id, root := newEditTestManager(t)
	_, rel, err := m.ExportSRT(id)
	if err != nil {
		t.Fatal(err)
	}
	saved, err := m.receipts(id)
	if err != nil || len(saved) != 1 {
		t.Fatal("no receipt")
	}
	for _, name := range []string{"../outside.srt", "folder/clip.srt", "folder\\clip.srt", "clip.srt:other", "fake.exe", ".part-bad.srt"} {
		row := saved[0]
		row.FileName = name
		if validReceipt(row, id) {
			t.Fatalf("unsafe name %q", name)
		}
	}
	row := saved[0]
	row.ProjectID = "other"
	if validReceipt(row, id) {
		t.Fatal("foreign receipt")
	}
	path := filepath.Join(root, "projects", "folder-edit", filepath.FromSlash(rel))
	if err := os.Rename(path, path+".moved"); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(path+".moved", path); err != nil {
		t.Skipf("platform cannot create symbolic links: %v", err)
	}
	if f, _, err := m.OpenDelivery(id, saved[0].ID); err == nil {
		f.Close()
		t.Fatal("link accepted")
	}
}
func TestDeliveryRejectsRedirectedOutputDirectory(t *testing.T) {
	m, id, root := newEditTestManager(t)
	dir := filepath.Join(root, "projects", "folder-edit", "exports")
	other := t.TempDir()
	if err := os.Symlink(other, dir); err != nil {
		t.Skipf("platform cannot create symbolic links: %v", err)
	}
	if _, _, err := m.ExportSRT(id); err == nil {
		t.Fatal("exported through redirected directory")
	}
	if entries, err := os.ReadDir(other); err != nil || len(entries) != 0 {
		t.Fatal("unexpected output outside project")
	}
}

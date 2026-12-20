package editorial

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestWorkspaceLocalLibrary(t *testing.T) {
	a, b := t.TempDir(), t.TempDir()
	dir := filepath.Join(a, ".mediadesk-private")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "library.json")
	c := catalog
	c.Schema = 1
	c.Author = "local-author"
	c.Series = "local-series"
	c.Title = "local-title"
	c.Patterns = []Method{{ID: "untrusted"}}
	c.Foundation.Monologues = []Study{{Numbers: []int{1, 2}, Title: "local-only"}}
	c.Foundation.Episodes = []Study{{Numbers: []int{1}, Title: "local-episode"}}
	write := func() {
		raw, err := json.Marshal(c)
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(file, raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
	write()
	private, issue := LoadLibrary(a)
	if issue != "" || private == nil || private.Pages[0].Book != c.Title || len(private.Patterns) != 32 || private.Foundation.Monologues[0].Title != "local-only" {
		t.Fatal("private library")
	}
	if other, issue := LoadLibrary(b); other != nil || issue != "" || knowledge(other).Author != "" || len(knowledge(other).Foundation.Episodes) != 0 || catalog.Pages[0].Book == c.Title {
		t.Fatal("library crossed workspace")
	}
	c.Schema = 99
	write()
	if val, issue := LoadLibrary(a); val != nil || issue == "" {
		t.Fatal("bad schema")
	}
	if err := os.Symlink(dir, filepath.Join(b, ".mediadesk-private")); err != nil {
		t.Fatal(err)
	}
	if val, issue := LoadLibrary(b); val != nil || issue == "" {
		t.Fatal("linked directory")
	}
	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(a, "outside"), file); err != nil {
		t.Fatal(err)
	}
	if val, issue := LoadLibrary(a); val != nil || issue == "" {
		t.Fatal("linked file")
	}
}

func TestPublicPatternSelection(t *testing.T) {
	tr, r := testMatch(t, "C", Input{IncludePatterns: true})
	tr.Methods = nil
	pool := tr.matchLibrary(r)
	if len(pool.Methods) != 32 || len(pool.Book) != 77 || len(pool.Approaches) != 9 {
		t.Fatal("missing public methods")
	}
	seen := map[string]bool{}
	for _, m := range pool.Methods {
		if seen[m.ID] || !filled(m.ID, m.Title, m.Text, m.Fit, m.Avoid) || len(m.Quotes) > 0 || m.RunID != "" {
			t.Fatal(m.ID)
		}
		seen[m.ID] = true
	}
	choice := Output{Text: "chosen", Selection: &Selection{Approach: "follow", Picks: []MethodPick{{"core-20", "reason", "action"}}}}
	if err := tr.acceptMatch(r, choice); err != nil || len(r.Methods) != 1 || r.Methods[0].ID != "core-20" {
		t.Fatal("selection", err)
	}
	tr, r = testMatch(t, "C", Input{})
	if err := tr.acceptMatch(r, choice); err == nil {
		t.Fatal("accepted outside scope")
	}
}

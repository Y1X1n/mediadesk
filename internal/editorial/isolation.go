package editorial

import (
	"encoding/json"
	"errors"
	"io"
	"os"
	"slices"
)

type Isolation struct {
	PrivateLibrary bool   `json:"privateLibrary"`
	Issue          string `json:"issue,omitempty"`
}

func knowledge(v *Catalog) *Catalog {
	if v != nil {
		return v
	}
	return &catalog
}
func (t *Track) knowledge() *Catalog { return knowledge(t.library) }
func (r *Run) knowledge() *Catalog   { return knowledge(r.library) }

const invalidLibrary = "本地研读资料无法读取。已保留原文件，当前只使用通用工具。"

func LoadLibrary(workspace string) (*Catalog, string) {
	if workspace == "" {
		return nil, ""
	}
	root, err := os.OpenRoot(workspace)
	if err != nil {
		return nil, invalidLibrary
	}
	defer root.Close()
	const dir = ".mediadesk-private"
	info, err := root.Lstat(dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil, ""
	}
	if err != nil || !info.IsDir() {
		return nil, invalidLibrary
	}
	const path = dir + "/library.json"
	info, err = root.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, ""
	}
	const limit = 8 << 20
	if err != nil || !info.Mode().IsRegular() || info.Size() > limit {
		return nil, invalidLibrary
	}
	f, err := root.Open(path)
	if err != nil {
		return nil, invalidLibrary
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, limit+1))
	c := Catalog{}
	if err != nil || len(b) > limit || json.Unmarshal(b, &c) != nil || !c.initialize() {
		return nil, invalidLibrary
	}
	return &c, ""
}

func (c *Catalog) initialize() bool {
	if c.Schema != 1 || !filled(c.Title, c.Author, c.Series) || len(c.Pages) == 0 || len(c.Foundation.Approaches) != len(catalog.Foundation.Approaches) {
		return false
	}
	c.Patterns = catalog.Patterns
	c.MethodLimit = maxMethods
	c.PageLimit = 2
	c.Defaults = readingDefaults()
	seen := map[string]bool{}
	for i, p := range c.Pages {
		if !filled(p.ID, p.Title, p.Advice, p.Check) || seen[p.ID] {
			return false
		}
		seen[p.ID] = true
		c.Pages[i].Book = c.Title
		c.Pages[i].Version = bookVersion
	}
	for _, keys := range c.Defaults {
		for _, key := range keys {
			if !seen[key] {
				return false
			}
		}
	}
	for i, a := range c.Foundation.Approaches {
		if a.ID != catalog.Foundation.Approaches[i].ID || len(a.Book) != 4 {
			return false
		}
		a.Reading = a.reading()
		for _, keys := range a.Reading {
			for _, key := range keys {
				if !seen[key] {
					return false
				}
			}
		}
		c.Foundation.Approaches[i] = a
	}
	if c.Foundation.Monologues == nil || c.Foundation.Episodes == nil {
		return false
	}
	for _, rows := range [][]Study{c.Foundation.Monologues, c.Foundation.Episodes} {
		for _, entry := range rows {
			if len(entry.Numbers) == 0 || slices.Min(entry.Numbers) < 1 {
				return false
			}
		}
	}
	return true
}

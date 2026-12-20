package archcheck_test

import (
	"bytes"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

const hardLimit = 800

func TestProductionFileBoundaries(t *testing.T) {
	root := filepath.Join("..", "..")
	check := func(path string) error {
		raw, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		name, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		name = filepath.ToSlash(name)
		size := bytes.Count(raw, []byte{'\n'})
		if len(raw) != 0 && raw[len(raw)-1] != '\n' {
			size++
		}
		if size > hardLimit {
			t.Errorf("%s: %d lines exceeds %d", name, size, hardLimit)
		}
		return nil
	}
	if err := check(filepath.Join(root, "main.go")); err != nil {
		t.Fatal(err)
	}
	for _, dir := range []string{"internal", "frontend/src"} {
		err := filepath.WalkDir(filepath.Join(root, dir), func(path string, item fs.DirEntry, err error) error {
			if err != nil || item.IsDir() {
				return err
			}
			n := item.Name()
			if strings.HasSuffix(n, "_test.go") || strings.Contains(n, ".test.") || strings.Contains(n, ".spec.") ||
				strings.HasSuffix(n, ".gen.go") || strings.Contains(n, ".generated.") {
				return nil
			}
			switch filepath.Ext(n) {
			case ".go", ".ts", ".tsx", ".css":
				return check(path)
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
}

func TestCoreImportBoundaries(t *testing.T) {
	// A dependency on another pure domain is explicit, never a shared host.
	allowed := map[string]map[string]bool{
		"corpus": {}, "director": {"mediadesk-go/internal/corpus": true}, "playbook": {}, "workflow": {},
	}
	host := map[string]bool{"database/sql": true, "net": true, "net/http": true, "os": true, "os/exec": true}
	for dir, internal := range allowed {
		paths, err := filepath.Glob(filepath.Join("..", "..", "internal", dir, "*.go"))
		if err != nil || len(paths) == 0 {
			t.Fatalf("missing %s source: %v", dir, err)
		}
		for _, path := range paths {
			if strings.HasSuffix(path, "_test.go") {
				continue
			}
			f, err := parser.ParseFile(token.NewFileSet(), path, nil, parser.ImportsOnly)
			if err != nil {
				t.Fatal(err)
			}
			for _, imp := range f.Imports {
				name, err := strconv.Unquote(imp.Path.Value)
				if err != nil {
					t.Fatal(err)
				}
				first := strings.SplitN(name, "/", 2)[0]
				if host[name] || (strings.Contains(first, ".") || first == "mediadesk-go") && !internal[name] {
					t.Errorf("%s: forbidden import %s", path, name)
				}
			}
		}
	}
}

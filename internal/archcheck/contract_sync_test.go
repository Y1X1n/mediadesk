package archcheck_test

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
)

// TestContractDispatchAndEventSync guards the frontend/backend contract:
// every rpc.ts contract method must exist in dispatch.go, every direct
// window.mediadesk.<group>.<method> call must exist in dispatch.go, and the
// bridge event subscriptions must match the event kinds the backend emits.

var (
	caseRe     = regexp.MustCompile(`case\s+((?:"[A-Za-z0-9_.]+"(?:\s*,\s*)?)+):`)
	quotedRe   = regexp.MustCompile(`"([A-Za-z0-9_.]+)"`)
	ifaceRe    = regexp.MustCompile(`(?m)export interface (\w+)(?: extends ([^{]+))? \{`)
	nestedRe   = regexp.MustCompile(`\{[^{}]*\}`)
	ifaceMeth  = regexp.MustCompile(`(?m)^  ([a-zA-Z][a-zA-Z0-9]*)\s*(?:\(|:)`)
	groupRef   = regexp.MustCompile(`^  ([a-zA-Z][a-zA-Z0-9]*): ([A-Za-z][A-Za-z0-9]*);$`)
	groupOpen  = regexp.MustCompile(`^  ([a-zA-Z][a-zA-Z0-9]*): \{$`)
	groupClose = regexp.MustCompile(`^  \};?$`)
	rpcMeth    = regexp.MustCompile(`^    ([a-zA-Z][a-zA-Z0-9]*)\s*\(`)
	directCall = regexp.MustCompile(`window\.mediadesk\.([a-zA-Z][a-zA-Z0-9]*)\.([a-zA-Z][a-zA-Z0-9]*)`)
	bridgePath = regexp.MustCompile(`if \(path === '([^']+)'\) return '([^']+)';`)
	broadcast  = regexp.MustCompile(`Broadcast\("([a-z-]+)"`)
	eventName  = regexp.MustCompile(`^[a-z]+\.on[A-Z]`)
)

type ifaceDef struct {
	extends []string
	methods map[string]bool
}

func parseInterfaces(src string) map[string]ifaceDef {
	out := map[string]ifaceDef{}
	for _, loc := range ifaceRe.FindAllStringSubmatchIndex(src, -1) {
		name := src[loc[2]:loc[3]]
		ext := ""
		if loc[4] >= 0 {
			ext = src[loc[4]:loc[5]]
		}
		depth, i := 1, loc[1]
		for i < len(src) && depth > 0 {
			switch src[i] {
			case '{':
				depth++
			case '}':
				depth--
			}
			i++
		}
		if depth != 0 {
			continue
		}
		body := src[loc[1] : i-1]
		flat := nestedRe.ReplaceAllString(body, "{}")
		flat = nestedRe.ReplaceAllString(flat, "{}")
		ms := map[string]bool{}
		for _, m := range ifaceMeth.FindAllStringSubmatch(flat, -1) {
			ms[m[1]] = true
		}
		def := ifaceDef{methods: ms}
		for _, e := range strings.Split(ext, ",") {
			if s := strings.TrimSpace(e); s != "" {
				def.extends = append(def.extends, s)
			}
		}
		out[name] = def
	}
	return out
}

func resolveIface(name string, defs map[string]ifaceDef, seen map[string]bool) map[string]bool {
	out := map[string]bool{}
	if seen[name] {
		return out
	}
	seen[name] = true
	def, ok := defs[name]
	if !ok {
		return out
	}
	for m := range def.methods {
		out[m] = true
	}
	for _, ext := range def.extends {
		for m := range resolveIface(ext, defs, seen) {
			out[m] = true
		}
	}
	return out
}

func parseDispatchMethods(src string) map[string]bool {
	out := map[string]bool{}
	for _, m := range caseRe.FindAllStringSubmatch(src, -1) {
		for _, q := range quotedRe.FindAllStringSubmatch(m[1], -1) {
			if strings.Contains(q[1], ".") {
				out[q[1]] = true
			}
		}
	}
	return out
}

func parseFrontendContract(root string, ifaces map[string]ifaceDef) (methods, events map[string]bool) {
	raw, err := os.ReadFile(filepath.Join(root, "frontend/src/shared/contracts/rpc.ts"))
	if err != nil {
		panic(err)
	}
	methods = map[string]bool{}
	events = map[string]bool{}
	add := func(s string) {
		if eventName.MatchString(s) {
			events[s] = true
		} else {
			methods[s] = true
		}
	}
	cur := ""
	for _, ln := range strings.Split(string(raw), "\n") {
		if m := groupRef.FindStringSubmatch(ln); m != nil {
			for name := range resolveIface(m[2], ifaces, map[string]bool{}) {
				add(m[1] + "." + name)
			}
			cur = ""
			continue
		}
		if m := groupOpen.FindStringSubmatch(ln); m != nil {
			cur = m[1]
			continue
		}
		if groupClose.MatchString(ln) {
			cur = ""
			continue
		}
		if cur != "" {
			if m := rpcMeth.FindStringSubmatch(ln); m != nil {
				add(cur + "." + m[1])
			}
		}
	}
	return methods, events
}

func parseDirectCalls(root string) map[string]bool {
	out := map[string]bool{}
	_ = filepath.WalkDir(filepath.Join(root, "frontend/src"), func(path string, item os.DirEntry, err error) error {
		if err != nil || item.IsDir() {
			return err
		}
		if !strings.HasSuffix(path, ".ts") && !strings.HasSuffix(path, ".tsx") {
			return nil
		}
		raw, rerr := os.ReadFile(path)
		if rerr != nil {
			return nil
		}
		for _, m := range directCall.FindAllStringSubmatch(string(raw), -1) {
			name := m[1] + "." + m[2]
			if !eventName.MatchString(name) {
				out[name] = true
			}
		}
		return nil
	})
	return out
}

func sortedKeys(m map[string]bool) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func TestContractDispatchAndEventSync(t *testing.T) {
	root := filepath.Join("..", "..")
	read := func(rel string) string {
		raw, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(rel)))
		if err != nil {
			t.Fatalf("read %s: %v", rel, err)
		}
		return string(raw)
	}

	ifaces := map[string]ifaceDef{}
	contractsDir := filepath.Join(root, "frontend/src/shared/contracts")
	entries, err := os.ReadDir(contractsDir)
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".ts") {
			for name, def := range parseInterfaces(read("frontend/src/shared/contracts/" + e.Name())) {
				ifaces[name] = def
			}
		}
	}
	for _, rel := range []string{"frontend/src/shared/director.ts", "frontend/src/shared/composition.ts"} {
		for name, def := range parseInterfaces(read(rel)) {
			ifaces[name] = def
		}
	}

	dispatch := parseDispatchMethods(read("internal/api/dispatch.go"))
	contract, contractEvents := parseFrontendContract(root, ifaces)
	calls := parseDirectCalls(root)

	var missingInDispatch []string
	for _, m := range sortedKeys(contract) {
		if !dispatch[m] {
			missingInDispatch = append(missingInDispatch, m)
		}
	}
	if len(missingInDispatch) > 0 {
		t.Fatalf("contract methods missing in dispatch.go: %v", missingInDispatch)
	}

	var missingCalls []string
	for _, m := range sortedKeys(calls) {
		if !dispatch[m] {
			missingCalls = append(missingCalls, m)
		}
	}
	if len(missingCalls) > 0 {
		t.Fatalf("frontend calls not implemented in dispatch.go: %v", missingCalls)
	}

	bridgeSrc := read("frontend/src/api/bridge.ts")
	bridgePaths := map[string]bool{}
	kinds := map[string]bool{}
	for _, m := range bridgePath.FindAllStringSubmatch(bridgeSrc, -1) {
		bridgePaths[m[1]] = true
		kinds[m[2]] = true
	}
	for _, p := range sortedKeys(contractEvents) {
		if !bridgePaths[p] {
			t.Fatalf("event subscription %s has no bridge kind mapping", p)
		}
	}
	for _, p := range sortedKeys(bridgePaths) {
		if !contractEvents[p] {
			t.Fatalf("bridge path %s is not declared in the rpc contract", p)
		}
	}

	emitted := map[string]bool{}
	apiDir := filepath.Join(root, "internal/api")
	apiEntries, err := os.ReadDir(apiDir)
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range apiEntries {
		if strings.HasSuffix(e.Name(), ".go") && !strings.HasSuffix(e.Name(), "_test.go") {
			for _, m := range broadcast.FindAllStringSubmatch(read("internal/api/"+e.Name()), -1) {
				emitted[m[1]] = true
			}
		}
	}
	for _, m := range broadcast.FindAllStringSubmatch(read("main.go"), -1) {
		emitted[m[1]] = true
	}
	for _, k := range sortedKeys(kinds) {
		if !emitted[k] {
			t.Fatalf("bridge subscribes event kind %q but backend never broadcasts it", k)
		}
	}
}

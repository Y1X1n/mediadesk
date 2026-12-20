package workflow

import (
	"encoding/json"
	"testing"
)

func TestSOPIntegrity(t *testing.T) {
	d := SOP()
	if len(d.Nodes) == 0 || len(d.Edges) == 0 {
		t.Fatal("empty definition")
	}
	ids := map[string]bool{}
	for _, n := range d.Nodes {
		if n.ID == "" || n.Label == "" || n.RPC == "" || n.Page == "" {
			t.Fatalf("node missing fields: %+v", n)
		}
		if n.Kind != KindAction && n.Kind != KindAI && n.Kind != KindGate {
			t.Fatalf("bad kind: %s", n.Kind)
		}
		ids[n.ID] = true
	}
	for _, e := range d.Edges {
		if !ids[e.From] || !ids[e.To] {
			t.Fatalf("edge references unknown node: %+v", e)
		}
	}
	var round Definition
	if err := json.Unmarshal([]byte(JSON()), &round); err != nil {
		t.Fatalf("JSON not parseable: %v", err)
	}
	if len(round.Nodes) != len(d.Nodes) {
		t.Fatal("roundtrip node count mismatch")
	}
}
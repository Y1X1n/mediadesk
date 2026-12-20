package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"strings"

	"mediadesk-go/internal/agentcli"
	"mediadesk-go/internal/editorial"
	"mediadesk-go/internal/workflow"
)

func (s *Server) Editorial() *editorial.Service {
	s.deskOnce.Do(func() {
		library, issue := editorial.LoadLibrary(s.Store.WorkspaceRoot)
		s.desk = &editorial.Service{Agents: agentcli.Discover(), Library: library, LibraryIssue: issue, DB: s.Store.DB, AI: s.AI, Projects: deskProjects{s}, Connected: func() bool {
			if s.MCPStatus == nil {
				return false
			}
			ok, _ := s.MCPStatus()
			return ok
		}, Notify: func(event editorial.Result) { s.Broadcast("workflow", event) }}
	})
	return s.desk
}
func (s *Server) handleEditorial(ctx context.Context, w http.ResponseWriter, method string, args []json.RawMessage) {
	var data json.RawMessage
	if len(args) > 0 {
		data = args[0]
	}
	result, err := s.deskAction(ctx, method, data, false)
	if err != nil {
		s.writeErr(w, "ERR_WORKFLOW", err.Error())
		return
	}
	writeOK(w, result)
}
func (s *Server) EditorialTool(ctx context.Context, method string, data json.RawMessage) (any, error) {
	return s.deskAction(ctx, method, data, true)
}
func (s *Server) deskAction(ctx context.Context, method string, data json.RawMessage, external bool) (any, error) {
	var in editorial.Input
	if len(data) > 1100000 {
		return nil, errors.New("内容过长，请缩小处理范围")
	}
	if len(data) > 0 && json.Unmarshal(data, &in) != nil {
		return nil, errors.New("请检查参数格式")
	}
	switch method {
	case "workflow.get":
		if in.FlowID == "" {
			return workflow.SOP(), nil
		}
		if f, ok := workflow.Lookup(in.FlowID); ok {
			return f, nil
		}
		return nil, errors.New("未知流程")
	case "workflow.list":
		return workflow.Flows(), nil
	}
	svc := s.Editorial()
	switch method {
	case "editorial.previewFeed":
		if external {
			return nil, errors.New("请在工作台预览")
		}
		return svc.ImportPreview(in)
	case "editorial.compare":
		return svc.Compare(in)
	case "editorial.view":
		return svc.View(in.TrackID)
	case "editorial.search":
		return svc.Search(in.Text)
	case "workflow.read":
		return svc.Read(in, external)
	case "methods.list", "methods.get":
		return svc.Methods(in, external)
	}
	_, op, _ := strings.Cut(method, ".")
	if method == "script.applyVersion" {
		op = "apply"
	}
	if method == "script.saveCandidate" {
		op = "candidate"
	}
	return svc.Write(ctx, op, in, external)
}

type deskProjects struct{ *Server }

func (p deskProjects) OpenProject(title, topicID string) (*editorial.PreparedProject, error) {
	var found string
	err := p.Store.DB.QueryRow("SELECT id FROM projects WHERE source_angle_id=? AND origin_mode='editorial'", "desk:"+topicID).Scan(&found)
	if err == nil {
		return &editorial.PreparedProject{ID: found}, nil
	}
	if err != sql.ErrNoRows {
		return nil, err
	}
	project, discard, err := p.prepareProject(map[string]any{"title": title, "originMode": "editorial", "sourceAngleId": "desk:" + topicID})
	if err != nil {
		return nil, err
	}
	return &editorial.PreparedProject{ID: project.ID, Discard: discard, Insert: func(tx *sql.Tx) error { return insertProject(tx, project) }}, nil
}
func (p deskProjects) Manuscript(key string) (editorial.Manuscript, error) {
	project, err := p.getProject(key)
	if err != nil {
		return editorial.Manuscript{}, err
	}
	m, err := p.readMasterScript(key, project.FolderRelPath)
	return editorial.Manuscript{Text: m.Text, Revision: m.Revision}, err
}
func (p deskProjects) Candidate(key, body, label string) (string, error) {
	p.scriptMu.Lock()
	defer p.scriptMu.Unlock()
	proj, err := p.getProject(key)
	if err != nil {
		return "", err
	}
	v, err := p.writeVersionFile(proj.FolderRelPath, "ai", label, body)
	if err != nil {
		return "", err
	}
	return v["relPath"].(string), p.insertVersionRow(key, v)
}
func (p deskProjects) Version(key, rel string) (string, error) {
	proj, err := p.getProject(key)
	if err != nil {
		return "", err
	}
	path, err := p.versionFilePath(proj.FolderRelPath, rel)
	if err != nil {
		return "", err
	}
	data, err := os.ReadFile(path)
	return string(data), err
}
func (p deskProjects) Save(key, text, revision, label string, commit func(*sql.Tx) error) (string, error) {
	m, err := p.Manuscript(key)
	if err != nil {
		return "", err
	}
	result, err := p.saveScriptInternal(key, text, "human", label, true, nil, copyWriteGuard{source: m.Text, revision: revision, backup: m.Text != "" && m.Text != text, backupLabel: "变更前的主稿", commit: commit})
	if err != nil {
		return "", err
	}
	return result["revision"].(string), nil
}

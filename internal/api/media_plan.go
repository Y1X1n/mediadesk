package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

func (s *Server) projectFilePath(projectID, name string) (string, projectRow, error) {
	project, err := s.getProject(projectID)
	if err != nil {
		return "", projectRow{}, fmt.Errorf("项目不存在")
	}
	dir, err := s.projectDir(project.FolderRelPath)
	if err != nil {
		return "", project, err
	}
	if strings.Contains(name, "..") || strings.Contains(name, "/") {
		return "", project, fmt.Errorf("文件名不合法")
	}
	return filepath.Join(dir, name), project, nil
}

func (s *Server) handleMediaReadPlan(w http.ResponseWriter, args []json.RawMessage) {
	projectID := strField(argObject(args, 0), "projectId")
	if projectID == "" {
		projectID = argString(args, 0)
	}
	path, _, err := s.projectFilePath(projectID, "edit_plan.json")
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", err.Error())
		return
	}
	data, err := os.ReadFile(path)
	if err != nil || len(strings.TrimSpace(string(data))) == 0 {
		writeOK(w, nil)
		return
	}
	var plan any
	if json.Unmarshal(data, &plan) != nil {
		writeOK(w, nil)
		return
	}
	writeOK(w, map[string]any{"plan": plan, "raw": string(data)})
}

func (s *Server) handleMediaSavePlan(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	if projectID == "" {
		projectID = argString(args, 0)
	}
	planRaw, ok := obj["plan"]
	if !ok && len(args) > 1 {
		var raw any
		if json.Unmarshal(args[1], &raw) == nil && raw != nil {
			planRaw, ok = raw, true
		}
	}
	if !ok {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少 plan")
		return
	}
	path, _, err := s.projectFilePath(projectID, "edit_plan.json")
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", err.Error())
		return
	}
	data, err := json.MarshalIndent(planRaw, "", "  ")
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "plan 不是合法 JSON 对象")
		return
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, append(data, '\n'), 0o644); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	if err := os.Rename(tmp, path); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, planRaw)
}

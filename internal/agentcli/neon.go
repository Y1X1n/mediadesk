package agentcli

import (
	"encoding/json"
	"errors"
	"io"
	"strings"
)

const NeonModel = "gemini-4-neon-high"

func NeonReply(stream io.Reader) (string, string, error) {
	dec := json.NewDecoder(io.LimitReader(stream, 32<<20))
	session := ""
	result := ""
	for {
		var event struct {
			Event   string
			Session string `json:"conversation_id"`
			Init    struct{ Model string }
			Step    struct {
				Type string `json:"step_type"`
			} `json:"step_update"`
			Result struct {
				Status, Response string
				ID               string `json:"conversation_id"`
				Turns            int    `json:"num_turns"`
			}
		}
		if err := dec.Decode(&event); err == io.EOF {
			break
		} else if err != nil {
			return "", "", err
		}
		switch event.Event {
		case "init":
			if session != "" || event.Init.Model != NeonModel {
				return "", "", errors.New("agy 未使用指定模型")
			}
			session = event.Session
		case "step_update":
			switch event.Step.Type {
			case "user_input", "agent_response", "system_message":
			default:
				return "", "", errors.New("审稿出现额外操作，停止提交")
			}
		case "result":
			if event.Result.Status != "SUCCESS" || session == "" || event.Result.ID != session || event.Result.Turns != 1 {
				return "", "", errors.New("必须是新开的独立审稿会话")
			}
			result = strings.TrimSpace(event.Result.Response)
		}
	}

	if result == "" {
		return "", "", errors.New("Gemini Neon 未返回审稿结果")
	}
	return result, session, nil
}

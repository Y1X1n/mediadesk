//go:build !unix

package agentcli

import "os/exec"

func stopGroup(cmd *exec.Cmd) {}

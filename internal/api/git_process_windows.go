//go:build windows

package api

import (
	"os/exec"
	"syscall"

	"golang.org/x/sys/windows"
)

func prepareGitProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
}

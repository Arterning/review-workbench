//go:build !windows

package api

import "os/exec"

func prepareGitProcess(*exec.Cmd) {}

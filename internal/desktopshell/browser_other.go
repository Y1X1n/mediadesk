//go:build !darwin || !cgo

package desktopshell

func processIdentity(int) uint64       { return 0 }
func processWindow(int) windowState    { return windowUnknown }
func activateProcess(int, uint64) bool { return false }

package iosystem

import (
	"log"
	"os"
	"syscall"
)

// Keep the original *os.File alive so its finalizer never closes descriptor 2.
var hostStderr = os.Stderr

func init() {
	if os.Getenv("SIMULATOR_UDID") == "" {
		return
	}
	// MyGo redirects os.Stderr.Fd() into a pipe and sends each line to os_log.
	// Simulator logging can mirror os_log back to fd 2. Give MyGo a separate
	// descriptor before mygo_start runs, so that pipe can never feed itself.
	fd, err := syscall.Dup(int(hostStderr.Fd()))
	if err != nil {
		log.Fatalf("无法分离模拟器日志输出：%v", err)
	}
	os.Stderr = os.NewFile(uintptr(fd), hostStderr.Name())
	log.SetOutput(os.Stderr)
}

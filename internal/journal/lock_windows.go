package journal

import (
	"os"

	"golang.org/x/sys/windows"
)

func lockHandle(file *os.File, exclusive bool) error {
	var mode uint32
	if exclusive {
		mode = windows.LOCKFILE_EXCLUSIVE_LOCK
	}
	return windows.LockFileEx(windows.Handle(file.Fd()), mode, 0, 1, 0, &windows.Overlapped{})
}

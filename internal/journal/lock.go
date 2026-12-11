package journal

import (
	"fmt"
	"os"
	"path/filepath"
)

// LockFile acquires the exclusive lock shared by readers and writers of path.
// Close the returned file to release the lock; the lock file itself is never
// replaced or removed.
func LockFile(path string) (*os.File, error) { return lockFile(path, true) }

func lockFile(path string, exclusive bool) (*os.File, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return nil, fmt.Errorf("锁定日记：%w", err)
	}
	file, err := os.OpenFile(path+".lock", os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, fmt.Errorf("锁定日记：%w", err)
	}
	if err := lockHandle(file, exclusive); err != nil {
		file.Close()
		return nil, fmt.Errorf("锁定日记：%w", err)
	}
	return file, nil
}

//go:build darwin || linux

package desktopshell

import (
	"errors"
	"os"
	"time"

	"golang.org/x/sys/unix"
)

func lockFile(path string, wait time.Duration) (*os.File, error) {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	until := time.Now().Add(wait)
	for {
		if err := unix.Flock(int(f.Fd()), unix.LOCK_EX|unix.LOCK_NB); err != nil {
			if !errors.Is(err, unix.EWOULDBLOCK) && !errors.Is(err, unix.EINTR) {
				_ = f.Close()
				return nil, err
			}
			if time.Now().After(until) {
				_ = f.Close()
				return nil, errAlreadyLocked
			}
			time.Sleep(60 * time.Millisecond)
			continue
		}
		return f, nil
	}
}

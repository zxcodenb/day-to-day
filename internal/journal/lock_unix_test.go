//go:build darwin || dragonfly || freebsd || linux || netbsd || openbsd

package journal

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

func TestWidgetFlockAndAtomicWriteSurviveAppMutation(t *testing.T) {
	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	path := filepath.Join(t.TempDir(), "journal.json")
	const date = "2026-12-09"
	seed := openTestStore(t, path, &now)
	if _, err := seed.SetFeeling(date, Sunny, false); err != nil {
		t.Fatal(err)
	}
	if _, err := seed.SaveItem(date, ItemInput{Text: "小组件完成的事项", Kind: "intention"}); err != nil {
		t.Fatal(err)
	}
	widget, err := os.OpenFile(path+".lock", os.O_RDWR, 0600)
	if err != nil {
		t.Fatal(err)
	}
	defer widget.Close()
	var contention error
	app, err := Open(path, func() time.Time {
		// The same independent open-file description used by C flock must
		// see the app's exclusive lock while its transaction is in progress.
		contention = unix.Flock(int(widget.Fd()), unix.LOCK_EX|unix.LOCK_NB)
		if contention == nil {
			_ = unix.Flock(int(widget.Fd()), unix.LOCK_UN)
		}
		return now
	}, false)
	if err != nil {
		t.Fatal(err)
	}
	if err := unix.Flock(int(widget.Fd()), unix.LOCK_EX); err != nil {
		t.Fatal(err)
	}
	if err := func() error {
		defer unix.Flock(int(widget.Fd()), unix.LOCK_UN)
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		var doc State
		if err := json.Unmarshal(data, &doc); err != nil {
			return err
		}
		doc.Days[date].Items[0].Done = true
		doc.Days[date].UpdatedAt = now.Add(time.Millisecond).Format(time.RFC3339Nano)
		data, err = json.Marshal(doc)
		if err != nil {
			return err
		}
		return AtomicWrite(path, data)
	}(); err != nil {
		t.Fatal(err)
	}
	updated, err := app.SaveNote(date, "同时写下的备注")
	if err != nil {
		t.Fatal(err)
	}
	if !errors.Is(contention, unix.EWOULDBLOCK) {
		t.Fatalf("widget's sibling flock did not see the app write lock: %v", contention)
	}
	if day := updated.Days[date]; !day.Items[0].Done || day.Note != "同时写下的备注" {
		t.Fatalf("app wrote over the widget's completion: %+v", day)
	}
	if state, err := seed.Reload(); err != nil || !state.Days[date].Items[0].Done {
		t.Fatalf("reload did not pick up the widget's completion: %+v, %v", state, err)
	}
}

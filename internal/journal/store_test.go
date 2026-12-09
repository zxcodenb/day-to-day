package journal

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestLogicalDateAtRolloverAndDST(t *testing.T) {
	loc, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct{ wall, want string }{
		{"2026-12-09 03:59", "2026-12-08"}, {"2026-12-09 04:00", "2026-12-09"},
		{"2026-03-08 03:30", "2026-03-07"}, {"2026-03-08 04:00", "2026-03-08"},
		{"2026-11-01 03:30", "2026-10-31"}, {"2026-11-01 04:00", "2026-11-01"},
	} {
		now, err := time.ParseInLocation("2006-01-02 15:04", c.wall, loc)
		if err != nil {
			t.Fatal(err)
		}
		if got := LogicalDate(now); got != c.want {
			t.Errorf("%s: got %s, want %s", c.wall, got, c.want)
		}
	}
}

func TestPersistAndSealHistory(t *testing.T) {
	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	path := filepath.Join(t.TempDir(), "journal.json")
	s, err := Open(path, func() time.Time { return now }, false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetFeeling("2026-12-09", Sunny, false); err != nil {
		t.Fatal(err)
	}
	snap, err := s.SaveItem("2026-12-09", ItemInput{Text: "给妈妈打电话", Sticker: "phone", Kind: "intention"})
	if err != nil {
		t.Fatal(err)
	}
	id := snap.Days["2026-12-09"].Items[0].ID
	if _, err := s.ToggleItem("2026-12-09", id); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveNote("2026-12-09", "今天很好。"); err != nil {
		t.Fatal(err)
	}
	reopened, err := Open(path, func() time.Time { return now }, false)
	if err != nil {
		t.Fatal(err)
	}
	day := reopened.Snapshot().Days["2026-12-09"]
	if !day.Items[0].Done || day.Note != "今天很好。" {
		t.Fatalf("reopened: %+v", day)
	}
	now = now.AddDate(0, 0, 1)
	if _, err := s.ToggleItem("2026-12-09", id); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveItem("2026-12-09", ItemInput{Text: "新增", Kind: "intention"}); err == nil {
		t.Fatal("yesterday accepted new item")
	}
	now = now.AddDate(0, 0, 1)
	if _, err := s.ToggleItem("2026-12-09", id); err == nil {
		t.Fatal("sealed day accepted edit")
	}
	if _, err := s.SaveNote("2026-12-09", "重写"); err == nil {
		t.Fatal("sealed day accepted rewrite")
	}
	if _, err := s.AddReflection("2026-12-09", "想起这一天，很开心。"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetFeeling("2026-12-12", Sunny, false); err == nil {
		t.Fatal("future day accepted edit")
	}
	md, err := s.Export("md")
	if err != nil || !strings.Contains(md, "给妈妈打电话") || !strings.Contains(md, "想起这一天") {
		t.Fatalf("export: %s %v", md, err)
	}
}

func TestConcurrentWritesAndSaveFailure(t *testing.T) {
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	path := filepath.Join(t.TempDir(), "journal.json")
	s, err := Open(path, func() time.Time { return now }, false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetFeeling("2026-12-09", Sunny, false); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for range 12 {
		wg.Go(func() {
			if _, err := s.SaveItem("2026-12-09", ItemInput{Text: "完成一件事", Kind: "intention"}); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if got := len(s.Snapshot().Days["2026-12-09"].Items); got != 12 {
		t.Fatalf("lost writes: %d", got)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(path, 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetFeeling("2026-12-09", Rainy, false); err == nil {
		t.Fatal("expected save failure")
	}
	if got := s.Snapshot().Days["2026-12-09"].Feeling; got != Sunny {
		t.Fatalf("failed save mutated memory: %s", got)
	}
}

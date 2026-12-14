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
	s := openTestStore(t, path, &now)
	if _, err := s.SetFeeling("2026-12-09", Sunny, false); err != nil {
		t.Fatal(err)
	}
	snap, err := s.SaveItem("2026-12-09", ItemInput{Text: "给妈妈打电话", Sticker: "phone", Kind: "remember", Time: "15:00", Reminder: true})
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
	snap, err = s.SaveItem("2026-12-09", ItemInput{ID: id, Text: "给妈妈回电话", Kind: "intention", Sticker: "book", Time: "12:30"})
	if err != nil {
		t.Fatal(err)
	}
	item := snap.Days["2026-12-09"].Items[0]
	if item.Text != "给妈妈回电话" || item.Done || item.Kind != "remember" || item.Sticker != "phone" || item.Time != "15:00" || !item.Reminder {
		t.Fatalf("yesterday changed more than the text and completion: %+v", item)
	}
	if _, err := s.SaveNote("2026-12-09", "今天很好，还想再试一次。"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveItem("2026-12-09", ItemInput{Text: "新增", Kind: "intention"}); err == nil {
		t.Fatal("yesterday accepted new item")
	}
	if _, err := s.DeleteItem("2026-12-09", id); err == nil {
		t.Fatal("yesterday accepted an item delete")
	}
	if _, err := s.SetFeeling("2026-12-09", Rainy, false); err == nil {
		t.Fatal("yesterday accepted a different weather")
	}
	if _, err := s.AddReflection("2026-12-09", "还没封存"); err == nil {
		t.Fatal("yesterday accepted a look-back")
	}
	if _, err := s.SetFeeling("2026-12-10", Cloudy, false); err != nil {
		t.Fatal(err)
	}
	now = now.AddDate(0, 0, 1)
	if _, err := s.SaveNote("2026-12-10", "新增备注"); err == nil {
		t.Fatal("yesterday accepted an addition rather than a note correction")
	}
	if _, err := s.SaveItem("2026-12-09", ItemInput{ID: id, Text: "重写"}); err == nil {
		t.Fatal("sealed day accepted a text correction")
	}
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
	if err != nil || !strings.Contains(md, "给妈妈回电话") || !strings.Contains(md, "想起这一天") {
		t.Fatalf("export: %s %v", md, err)
	}
}

func TestConcurrentWritesAndSaveFailure(t *testing.T) {
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	path := filepath.Join(t.TempDir(), "journal.json")
	s := openTestStore(t, path, &now)
	if _, err := s.SetFeeling("2026-12-09", Sunny, false); err != nil {
		t.Fatal(err)
	}
	widget := openTestStore(t, path, &now)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := range 12 {
		writer := s
		if i%2 == 0 {
			writer = widget
		}
		wg.Go(func() {
			<-start
			if _, err := writer.SaveItem("2026-12-09", ItemInput{Text: "完成一件事", Kind: "intention"}); err != nil {
				t.Error(err)
			}
		})
	}
	close(start)
	wg.Wait()
	snapshot, err := s.Reload()
	if err != nil {
		t.Fatal(err)
	}
	if got := len(snapshot.Days["2026-12-09"].Items); got != 12 {
		t.Fatalf("lost writes across store instances: %d", got)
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

func openTestStore(t *testing.T, path string, now *time.Time) *Store {
	t.Helper()
	s, err := Open(path, func() time.Time { return *now }, false)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestSettingsMigrationAndConfiguredHours(t *testing.T) {
	path := filepath.Join(t.TempDir(), "journal.json")
	if err := os.WriteFile(path, []byte(`{"version":1,"days":{},"settings":{"textSize":"large","reducedMotion":true,"notifications":true}}`), 0600); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 9, 5, 59, 0, 0, time.UTC)
	s := openTestStore(t, path, &now)
	settings := s.Preferences()
	if settings != (Settings{TextSize: "large", ReducedMotion: true, Notifications: true, DayStart: "04:00", EveningStart: "21:00", CloudSync: true}) {
		t.Fatalf("legacy settings lost existing preferences or defaults: %+v", settings)
	}
	settings.DayStart, settings.EveningStart = "06:00", "02:00"
	settings.SkyPalette, settings.Appearance = "lagoon", "dark"
	settings.CloudSync, settings.BiometricLock = false, true
	snapshot, err := s.SaveSettings(settings)
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.Today != "2026-12-08" || snapshot.Yesterday != "2026-12-07" || !snapshot.Evening || snapshot.LocalTime != "05:59" {
		t.Fatalf("overnight snapshot: %+v", snapshot)
	}
	if got := openTestStore(t, path, &now).Preferences(); got != settings {
		t.Fatalf("reopened settings: %+v, want %+v", got, settings)
	}
	now = now.Add(time.Minute)
	if snapshot = s.Snapshot(); snapshot.Today != "2026-12-09" || snapshot.Evening {
		t.Fatalf("configured rollover: %+v", snapshot)
	}
	if _, err := s.SetFeeling("2026-12-09", Sunny, false); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetFeeling("2026-12-09", Clear, true); err == nil {
		t.Fatal("first closing weather was accepted before the configured evening")
	}
	now = now.Add(20 * time.Hour)
	if snapshot = s.Snapshot(); !snapshot.Evening || snapshot.Today != "2026-12-09" || snapshot.LocalTime != "02:00" {
		t.Fatalf("configured evening: %+v", snapshot)
	}
	if _, err := s.SetFeeling("2026-12-09", Clear, true); err != nil {
		t.Fatal(err)
	}
	invalid := settings
	invalid.SkyPalette = "unknown"
	if _, err := s.SaveSettings(invalid); err == nil || s.Preferences() != settings {
		t.Fatal("invalid palette replaced the saved sky")
	}
	settings.DayStart = "24:00"
	if _, err := s.SaveSettings(settings); err == nil || s.Preferences().DayStart != "06:00" {
		t.Fatal("invalid cutoff replaced the configured cutoff")
	}
}

func TestConfiguredDSTCutoffNeverRollsBack(t *testing.T) {
	loc, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct{ instant, cutoff, date string }{
		{"2026-03-08T01:59:00-05:00", "02:30", "2026-03-07"},
		{"2026-03-08T03:00:00-04:00", "02:30", "2026-03-08"},
		{"2026-11-01T01:29:00-04:00", "01:30", "2026-10-31"},
		{"2026-11-01T01:30:00-04:00", "01:30", "2026-11-01"},
		{"2026-11-01T01:00:00-05:00", "01:30", "2026-11-01"},
	} {
		now, err := time.Parse(time.RFC3339, test.instant)
		if err != nil {
			t.Fatal(err)
		}
		if got := DayDate(now.In(loc), test.cutoff); got != test.date {
			t.Errorf("at %s cutoff %s: got %s, want %s", test.instant, test.cutoff, got, test.date)
		}
	}
}

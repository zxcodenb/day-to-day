package main

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"daytoday/internal/journal"
)

func TestMigrateJournalPreservesExistingData(t *testing.T) {
	old := filepath.Join(t.TempDir(), "journal.json")
	shared := filepath.Join(t.TempDir(), "journal.json")
	now := func() time.Time { return time.Date(2026, 12, 9, 14, 0, 0, 0, time.UTC) }
	oldStore, err := journal.Open(old, now, false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := oldStore.SetFeeling("2026-12-09", journal.Rainy, false); err != nil {
		t.Fatal(err)
	}
	if _, err := oldStore.SaveNote("2026-12-09", "旧版留下的一句话"); err != nil {
		t.Fatal(err)
	}
	if err := migrateJournal(old, shared); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(old); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("old copy still present: %v", err)
	}
	newStore, err := journal.Open(shared, now, false)
	if err != nil {
		t.Fatal(err)
	}
	got := newStore.Snapshot().Days["2026-12-09"]
	if got == nil || got.Feeling != journal.Rainy || got.Note != "旧版留下的一句话" {
		t.Fatalf("migration changed the journal: %+v", got)
	}
	if err := os.WriteFile(old, []byte("an unrelated legacy file"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := migrateJournal(old, shared); err != nil {
		t.Fatal(err)
	}
	reopened, err := journal.Open(shared, now, false)
	if err != nil {
		t.Fatal(err)
	}
	if d := reopened.Snapshot().Days["2026-12-09"]; d == nil || d.Note != got.Note {
		t.Fatalf("existing shared journal changed on startup with legacy file: %+v", d)
	}
}

func TestMigrateJournalLeavesUnreadableLegacyFile(t *testing.T) {
	old := filepath.Join(t.TempDir(), "journal.json")
	shared := filepath.Join(t.TempDir(), "journal.json")
	const damaged = `{"version":1,"days":`
	if err := os.WriteFile(old, []byte(damaged), 0600); err != nil {
		t.Fatal(err)
	}
	if err := migrateJournal(old, shared); err == nil {
		t.Fatal("damaged journal was accepted")
	}
	if oldBytes, err := os.ReadFile(old); err != nil || string(oldBytes) != damaged {
		t.Fatalf("damaged journal changed: %q, %v", oldBytes, err)
	}
	if _, err := os.Stat(shared); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("invalid shared copy created: %v", err)
	}
}

func TestExportPreservesEarlierCopiesAndCleansStaging(t *testing.T) {
	documents, staging := t.TempDir(), t.TempDir()
	const name = "day-to-day-2026-12-14.json"
	original := filepath.Join(documents, name)
	if err := os.WriteFile(original, []byte("first"), 0600); err != nil {
		t.Fatal(err)
	}
	for i, text := range []string{"second", "third"} {
		file := filepath.Join(staging, name)
		if err := os.WriteFile(file, []byte(text), 0600); err != nil {
			t.Fatal(err)
		}
		created, err := publishExport(file, documents)
		if err != nil {
			t.Fatal(err)
		}
		want := []string{"day-to-day-2026-12-14 (2).json", "day-to-day-2026-12-14 (3).json"}[i]
		if created != want {
			t.Fatalf("export named %q, want %q", created, want)
		}
		if err := os.Remove(file); err != nil {
			t.Fatal(err)
		}
	}
	for file, want := range map[string]string{name: "first", "day-to-day-2026-12-14 (2).json": "second", "day-to-day-2026-12-14 (3).json": "third"} {
		if got, err := os.ReadFile(filepath.Join(documents, file)); err != nil || string(got) != want {
			t.Fatalf("saved %s = %q, %v, want %q", file, got, err, want)
		}
	}
	if _, err := publishExport(original, original); err == nil {
		t.Fatal("export reported success for a non-directory destination")
	}
}

func TestClearStagedExportsOnlyRemovesAbandonedJournalCopies(t *testing.T) {
	root := t.TempDir()
	const legacy = "FE76A1F6-CBDC-4F27-970F-04B1E7E46D9E/"
	for _, file := range []string{legacy + "day-to-day-2026-12-09.json", "daytoday-export-123/day-to-day-2026-12-09.md", legacy + "keep.json", "other/day-to-day-2026-12-09.md"} {
		path := filepath.Join(root, file)
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("data"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	clearStagedExports(root)
	for _, file := range []string{legacy + "day-to-day-2026-12-09.json", "daytoday-export-123"} {
		if _, err := os.Stat(filepath.Join(root, file)); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("staged export %s survived cleanup: %v", file, err)
		}
	}
	for _, file := range []string{legacy + "keep.json", "other/day-to-day-2026-12-09.md"} {
		if data, err := os.ReadFile(filepath.Join(root, file)); err != nil || string(data) != "data" {
			t.Fatalf("unrelated file %s changed: %q, %v", file, data, err)
		}
	}
}

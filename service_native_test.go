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

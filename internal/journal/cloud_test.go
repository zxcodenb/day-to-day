package journal

import (
	"path/filepath"
	"slices"
	"testing"
	"time"
)

func TestCloudMergesByInstantWithoutRewritingUnrelatedDays(t *testing.T) {
	const date, other = "2026-12-09", "2026-12-08"
	now := time.Date(2026, 12, 9, 9, 0, 0, 0, time.FixedZone("CST", 8*60*60))
	s := openTestStore(t, "", &now)
	if _, err := s.SetFeeling(date, Sunny, false); err != nil {
		t.Fatal(err)
	}
	old := time.Date(2026, 12, 9, 12, 30, 0, 0, time.FixedZone("east", 12*60*60))
	newer := time.Date(2026, 12, 8, 23, 0, 0, 0, time.FixedZone("west", -4*60*60))
	created := old.Add(-time.Hour)
	snap, err := s.ApplyCloud([]CloudRecord{cloudDay(other, created, old, Hazy), cloudDay(date, created, old, Rainy)})
	if err != nil {
		t.Fatal(err)
	}
	if snap.Days[date].Feeling != Sunny || snap.Days[other].Feeling != Hazy {
		t.Fatalf("an older instant rewrote local content or a distinct day got lost: %+v", snap.Days)
	}
	snap, err = s.ApplyCloud([]CloudRecord{cloudDay(date, created, newer, Snowy)})
	if err != nil {
		t.Fatal(err)
	}
	if snap.Days[date].Feeling != Snowy || snap.Days[other].Feeling != Hazy {
		t.Fatalf("newer update did not win independently: %+v", snap.Days)
	}
	snap, err = s.ApplyCloud([]CloudRecord{cloudDay(date, created, newer.UTC(), Stormy)})
	if err != nil || snap.Days[date].Feeling != Snowy {
		t.Fatalf("equal instants replaced local data: %+v, %v", snap, err)
	}
	if _, err := s.ApplyCloud([]CloudRecord{
		cloudDay(date, created, newer.Add(time.Minute), Rainy), {Date: "invalid", ModifiedAt: newer},
	}); err == nil || s.Snapshot().Days[date].Feeling != Snowy {
		t.Fatalf("invalid merge batch changed live data: %v", err)
	}
}

func TestDeleteDaySurvivesOfflineMergeAndReopen(t *testing.T) {
	const date = "2026-12-09"
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	created := now
	path := filepath.Join(t.TempDir(), "journal.json")
	s := openTestStore(t, path, &now)
	if _, err := s.SetFeeling(date, Sunny, false); err != nil {
		t.Fatal(err)
	}
	live := s.CloudRecords()
	if _, err := s.DeleteDay(date); err == nil {
		t.Fatal("today was removed through the Before-only action")
	}
	now = now.AddDate(0, 0, 1)
	removed, err := s.DeleteDay(date)
	if err != nil || removed.Days[date] != nil {
		t.Fatalf("deleted day still visible: %+v, %v", removed, err)
	}
	s = openTestStore(t, path, &now)
	if _, err := s.ApplyCloud(append(live, cloudDay(date, created, now.Add(time.Hour), Rainy))); err != nil {
		t.Fatal(err)
	}
	tombstones := s.CloudRecords()
	if len(tombstones) != 1 || tombstones[0].Date != date || tombstones[0].Day != nil {
		t.Fatalf("stale offline edit resurrected a deleted day: %+v", tombstones)
	}
	other := openTestStore(t, "", &now)
	if snap, err := other.ApplyCloud(live); err != nil || snap.Days[date] == nil {
		t.Fatalf("other device did not start with the day: %+v, %v", snap, err)
	}
	if snap, err := other.ApplyCloud(tombstones); err != nil || snap.Days[date] != nil {
		t.Fatalf("per-day deletion did not propagate: %+v, %v", snap, err)
	}
}

func TestDeleteAllKeepsPreferencesAndBlocksStaleOfflineDays(t *testing.T) {
	const date, older = "2026-12-09", "2026-12-08"
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	path := filepath.Join(t.TempDir(), "journal.json")
	s := openTestStore(t, path, &now)
	prefs := s.Preferences()
	prefs.TextSize, prefs.DayStart, prefs.BiometricLock, prefs.CloudSync = "large", "06:30", true, false
	if _, err := s.SaveSettings(prefs); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetFeeling(date, Sunny, false); err != nil {
		t.Fatal(err)
	}
	old := s.CloudRecords()
	if snap, err := s.DeleteAll(); err != nil || len(snap.Days) != 0 || snap.Settings != prefs {
		t.Fatalf("purge did not preserve preferences or remove today's contents: %+v, %v", snap, err)
	}
	s = openTestStore(t, path, &now)
	unseen := cloudDay(older, now.AddDate(0, 0, -1), now.Add(time.Hour), Rainy)
	if snap, err := s.ApplyCloud(append(old, unseen)); err != nil || len(snap.Days) != 0 {
		t.Fatalf("an offline copy returned after the purge: %+v, %v", snap, err)
	}
	// Start over today without waiting for the wall clock to tick: a new day
	// must replicate, while the old copy of the same logical date must not.
	if _, err := s.SetFeeling(date, Cloudy, false); err != nil {
		t.Fatal(err)
	}
	records := s.CloudRecords()
	if len(records) != 2 || records[0].Date != "*" || records[0].Day != nil {
		t.Fatalf("record set omitted the delete-all watermark: %+v", records)
	}
	other := openTestStore(t, "", &now)
	if _, err := other.ApplyCloud(append(old, unseen)); err != nil {
		t.Fatal(err)
	}
	slices.Reverse(records)
	snap, err := other.ApplyCloud(records)
	if err != nil || snap.Days[date] == nil || snap.Days[date].Feeling != Cloudy || snap.Days[older] != nil {
		t.Fatalf("purge lost a newly written day or retained an old one: %+v, %v", snap, err)
	}
}

func cloudDay(date string, created, modified time.Time, feeling Feeling) CloudRecord {
	day := newDay(date, created)
	day.Feeling, day.UpdatedAt = feeling, modified.Format(time.RFC3339Nano)
	return CloudRecord{Date: date, ModifiedAt: modified, Day: day}
}

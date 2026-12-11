package journal

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestExportIncludesRealDayAsSingleSentence(t *testing.T) {
	const date = "2026-12-09"
	now := time.Date(2026, 12, 8, 20, 0, 0, 0, time.UTC)
	s := openTestStore(t, filepath.Join(t.TempDir(), "journal.json"), &now)
	if _, err := s.SetFeeling("2026-12-08", Sunny, false); err != nil {
		t.Fatal(err)
	}
	now = now.Add(26 * time.Hour)
	if _, err := s.DeleteDay("2026-12-08"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetFeeling(date, Sunny, false); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetFeeling(date, Cloudy, true); err != nil {
		t.Fatal(err)
	}
	item := addTestItem(t, s, date, ItemInput{Text: "做完幻灯片", Kind: "intention"})
	if _, err := s.ToggleItem(date, item.ID); err != nil {
		t.Fatal(err)
	}
	addTestItem(t, s, date, ItemInput{Text: "试新菜", Kind: "intention"})
	dentist := addTestItem(t, s, date, ItemInput{Text: "牙医", Kind: "remember", Time: "23:00", Reminder: true})
	if _, err := s.SaveNote(date, "去看海。\n今天很好。"); err != nil {
		t.Fatal(err)
	}
	if err := s.RecordVisit(now); err != nil {
		t.Fatal(err)
	}
	if err := s.MarkReminded(date, dentist.ID, now); err != nil {
		t.Fatal(err)
	}
	now = now.AddDate(0, 0, 2)
	if _, err := s.AddReflection(date, "想再去一次。\n记得带伞。"); err != nil {
		t.Fatal(err)
	}
	md, err := s.Export("md")
	if err != nil {
		t.Fatal(err)
	}
	paragraph := "那天心情是晴天；原本打算：~~做完幻灯片~~、试新菜；别忘了：牙医 23:00；一天结束时是阴天；备注：“去看海。 今天很好。”；回顾（2026-12-11）：“想再去一次。 记得带伞。”。"
	if !strings.Contains(md, "## "+date+"\n\n"+paragraph+"\n\n") || strings.Contains(md, "2026-12-08") {
		t.Fatalf("export is not a single continuous sentence for the written day:\n%s", md)
	}
	raw, err := s.Export("json")
	if err != nil {
		t.Fatal(err)
	}
	var contents State
	if err := json.Unmarshal([]byte(raw), &contents); err != nil {
		t.Fatal(err)
	}
	day := contents.Days[date]
	if day == nil || day.Note != "去看海。\n今天很好。" || len(day.Reflections) != 1 || day.Reflections[0].Text != "想再去一次。\n记得带伞。" || contents.Settings.DayStart != "04:00" || !contents.Settings.CloudSync {
		t.Fatalf("JSON export omitted journal content or preferences: %s", raw)
	}
	for _, privateField := range []string{`"deleted"`, `"lastVisit"`, `"notificationSlots"`, `"remindedAt"`, `"localTime"`} {
		if strings.Contains(raw, privateField) {
			t.Errorf("JSON export leaked device bookkeeping %s", privateField)
		}
	}
}

func addTestItem(t *testing.T, s *Store, date string, input ItemInput) Item {
	t.Helper()
	snapshot, err := s.SaveItem(date, input)
	if err != nil {
		t.Fatal(err)
	}
	items := snapshot.Days[date].Items
	return items[len(items)-1]
}

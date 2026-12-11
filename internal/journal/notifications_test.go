package journal

import (
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestNotificationBudgetSurvivesEditAndHandoff(t *testing.T) {
	const date = "2026-12-09"
	now := time.Date(2026, 12, 9, 7, 0, 0, 0, time.UTC)
	path := filepath.Join(t.TempDir(), "journal.json")
	s := openTestStore(t, path, &now)
	enableNudges(t, s)
	if err := s.RecordVisit(now); err != nil {
		t.Fatal(err)
	}
	day := requestsOn(t, s, now, date)
	if len(day) != 1 || day[0].ItemID != "" || !day[0].At.Equal(now.Add(time.Hour)) {
		t.Fatalf("unwritten day should first get its morning nudge: %+v", day)
	}

	now = now.Add(65 * time.Minute)
	if _, err := s.SetFeeling(date, Sunny, false); err != nil {
		t.Fatal(err)
	}
	first := addTestItem(t, s, date, ItemInput{Text: "牙医", Kind: "remember", Time: "10:00", Reminder: true})
	addTestItem(t, s, date, ItemInput{Text: "午餐", Kind: "remember", Time: "12:00", Reminder: true})
	day = requestsOn(t, s, now, date)
	if len(day) != 1 || day[0].ItemID != first.ID || day[0].At.Format(clockLayout) != "09:45" {
		t.Fatalf("after morning, only the earlier timed item should take the one remaining slot: %+v", day)
	}

	// Simulate handing over to a new process after the native request fired.
	now = now.Add(2 * time.Hour)
	s = openTestStore(t, path, &now)
	if _, err := s.SaveItem(date, ItemInput{ID: first.ID, Text: "改期的牙医", Kind: "remember", Time: "19:00", Reminder: true}); err != nil {
		t.Fatal(err)
	}
	addTestItem(t, s, date, ItemInput{Text: "接孩子", Kind: "intention", Time: "17:00", Reminder: true})
	if day := requestsOn(t, s, now, date); len(day) != 0 {
		t.Fatalf("edit/handoff replenished a spent civil-day budget: %+v", day)
	}
}

func TestNotificationPlanUsesCivilDaysAndCancelsStaleRequests(t *testing.T) {
	const date, tomorrow = "2026-12-09", "2026-12-10"
	now := time.Date(2026, 12, 9, 20, 0, 0, 0, time.UTC)
	s := openTestStore(t, "", &now)
	enableNudges(t, s)
	if err := s.RecordVisit(now); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetFeeling(date, Cloudy, false); err != nil {
		t.Fatal(err)
	}
	first := addTestItem(t, s, date, ItemInput{Text: "事项一", Kind: "remember", Time: "23:30", Reminder: true})
	second := addTestItem(t, s, date, ItemInput{Text: "事项二", Kind: "intention", Time: "23:45", Reminder: true})
	overnight := addTestItem(t, s, date, ItemInput{Text: "午夜事项", Kind: "intention", Time: "00:20", Reminder: true})
	day := requestsOn(t, s, now, date)
	if len(day) != 2 || day[0].ItemID != first.ID || day[1].ItemID != second.ID || !strings.HasPrefix(day[1].ID, "daytoday.") {
		t.Fatalf("timed items did not preempt the evening slot: %+v", day)
	}
	nextDay := requestsOn(t, s, now, tomorrow)
	if len(nextDay) != 2 || nextDay[0].ItemID != overnight.ID || nextDay[0].At.Format(clockLayout) != "00:05" || nextDay[1].ItemID != "" {
		t.Fatalf("overnight item should use the following civil day's budget: %+v", nextDay)
	}
	if _, err := s.ToggleItem(date, first.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveItem(date, ItemInput{ID: second.ID, Text: "改期的事项二", Kind: "intention", Time: "23:55", Reminder: true}); err != nil {
		t.Fatal(err)
	}
	updated := requestsOn(t, s, now, date)
	if len(updated) != 2 || updated[0].ItemID != "" || updated[0].At.Format(clockLayout) != "21:00" ||
		updated[1].ID != day[1].ID || updated[1].At.Format(clockLayout) != "23:40" || !strings.Contains(updated[1].Body, "改期的事项二") {
		t.Fatalf("plan did not cancel the completed item and reschedule the edited one: %+v", updated)
	}
	settings := s.Preferences()
	settings.Notifications = false
	if _, err := s.SaveSettings(settings); err != nil {
		t.Fatal(err)
	}
	if requests, err := s.NotificationPlan(now); err != nil || len(requests) != 0 {
		t.Fatalf("turning notifications off left requests pending: %+v, %v", requests, err)
	}
}

func TestNotificationIgnoreExpiryAndFreshVisit(t *testing.T) {
	now := time.Date(2026, 12, 9, 7, 0, 0, 0, time.UTC)
	s := openTestStore(t, filepath.Join(t.TempDir(), "journal.json"), &now)
	enableNudges(t, s)
	if plan, err := s.NotificationPlan(now); err != nil || len(plan) != 0 {
		t.Fatalf("scheduled before the user visited: %+v, %v", plan, err)
	}
	if err := s.RecordVisit(now); err != nil {
		t.Fatal(err)
	}
	plan, err := s.NotificationPlan(now)
	if err != nil || !slices.ContainsFunc(plan, func(r NotificationRequest) bool {
		return r.At.Equal(now.Add(25 * time.Hour)) && r.ItemID == ""
	}) {
		t.Fatalf("visit did not schedule a future morning: %+v, %v", plan, err)
	}
	now = now.AddDate(0, 0, 7)
	if slices.ContainsFunc(plan, func(r NotificationRequest) bool { return !r.At.Before(now) }) {
		t.Fatalf("visit scheduled indefinitely into the future: %+v", plan)
	}
	if plan, err := s.NotificationPlan(now); err != nil || len(plan) != 0 {
		t.Fatalf("ignored nudges kept scheduling: %+v, %v", plan, err)
	}
	if err := s.RecordVisit(now); err != nil {
		t.Fatal(err)
	}
	if day := requestsOn(t, s, now, now.Format(time.DateOnly)); len(day) != 1 || !day[0].At.Equal(now.Add(time.Hour)) {
		t.Fatalf("fresh visit did not resume nudges: %+v", day)
	}
}

func TestTimedNotificationsCrossDSTAndAdjustedCutoff(t *testing.T) {
	loc, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	const date = "2026-03-07"
	now := time.Date(2026, 3, 7, 23, 0, 0, 0, loc)
	s := openTestStore(t, "", &now)
	enableNudges(t, s)
	settings := s.Preferences()
	settings.DayStart = "06:00"
	if _, err := s.SaveSettings(settings); err != nil {
		t.Fatal(err)
	}
	if err := s.RecordVisit(now); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetFeeling(date, Clear, false); err != nil {
		t.Fatal(err)
	}
	item := addTestItem(t, s, date, ItemInput{Text: "春天提醒", Kind: "intention", Time: "03:05", Reminder: true})
	plan := requestsOn(t, s, now, "2026-03-08")
	// 03:05 daylight time minus 15 elapsed minutes is 01:50 standard time.
	now = time.Date(2026, 3, 8, 1, 50, 0, 0, loc)
	if len(plan) != 2 || plan[0].ItemID != item.ID || !plan[0].At.Equal(now) {
		t.Fatalf("DST reminder lost its physical offset or moved to the wrong date: %+v", plan)
	}

	desktop := openTestStore(t, "", &now)
	if _, err := desktop.SaveSettings(settings); err != nil {
		t.Fatal(err)
	}
	if _, err := desktop.SetFeeling(date, Clear, false); err != nil {
		t.Fatal(err)
	}
	late := addTestItem(t, desktop, date, ItemInput{Text: "凌晨事项", Kind: "intention", Time: "05:30", Reminder: true})
	now = time.Date(2026, 3, 8, 5, 15, 0, 0, loc)
	if due := desktop.DueReminders(now); len(due) != 1 || due[0].Date != date || due[0].ID != late.ID {
		t.Fatalf("desktop fallback ignored the adjusted cutoff: %+v", due)
	}
	before := desktop.CloudRecords()[0].ModifiedAt
	if err := desktop.MarkReminded(date, late.ID, now); err != nil {
		t.Fatal(err)
	}
	if due := desktop.DueReminders(now); len(due) != 0 || !desktop.CloudRecords()[0].ModifiedAt.Equal(before) {
		t.Fatalf("delivered reminder reappeared or changed journal content: %+v", due)
	}
}

func enableNudges(t *testing.T, s *Store) {
	t.Helper()
	settings := s.Preferences()
	settings.Notifications = true
	if _, err := s.SaveSettings(settings); err != nil {
		t.Fatal(err)
	}
}

func requestsOn(t *testing.T, s *Store, now time.Time, date string) []NotificationRequest {
	t.Helper()
	plan, err := s.NotificationPlan(now)
	if err != nil {
		t.Fatal(err)
	}
	return slices.DeleteFunc(plan, func(request NotificationRequest) bool {
		return request.At.In(now.Location()).Format(time.DateOnly) != date
	})
}

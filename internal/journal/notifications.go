package journal

import (
	"cmp"
	"slices"
	"time"
)

const (
	dailyNudgeLimit = 2
	nudgeHorizon    = 72 * time.Hour
	morningMinute  = 8 * 60
)

// NotificationRequest is one one-shot local notification. Native schedulers
// replace their pending daytoday.* requests with the result of NotificationPlan.
type NotificationRequest struct {
	ID     string    `json:"id"`
	ItemID string    `json:"itemId"`
	Body   string    `json:"body"`
	At     time.Time `json:"at"`
}

type notificationSlot struct {
	ID string    `json:"id"`
	At time.Time `json:"at"`
}

func itemNotificationID(date, id string) string { return "daytoday.item." + date + "." + id }

// RecordVisit renews the notification window after an actual foreground visit.
func (s *Store) RecordVisit(now time.Time) error {
	if s.demo {
		return nil
	}
	_, err := s.transact(false, func(doc *document, _ time.Time) (bool, error) {
		if now.Equal(doc.LastVisit) {
			return false, nil
		}
		doc.LastVisit = now.UTC()
		return true, nil
	})
	return err
}

// NotificationPlan returns the complete set of future notifications. Reserve
// the selected slots on disk so a notification that could already have fired
// still counts after a restart, an edit, or a replacement of the native plan.
func (s *Store) NotificationPlan(now time.Time) ([]NotificationRequest, error) {
	if s.demo {
		return nil, nil
	}
	var requests []NotificationRequest
	_, err := s.transact(false, func(doc *document, _ time.Time) (bool, error) {
		past, budget, sent := spentSlots(doc.Notifications, now)
		if doc.Settings.Notifications && !doc.LastVisit.IsZero() {
			until := doc.LastVisit.Add(nudgeHorizon)
			if bound := now.Add(nudgeHorizon); bound.Before(until) {
				until = bound
			}
			requests = candidates(doc, now, until)
			// Timed items take available slots before the morning/evening
			// nudges. Ties are chronological and then stable by request ID.
			slices.SortFunc(requests, func(a, b NotificationRequest) int {
				if (a.ItemID == "") != (b.ItemID == "") {
					if a.ItemID != "" {
						return -1
					}
					return 1
				}
				return compareRequests(a, b)
			})
			selected := requests[:0]
			for _, request := range requests {
				date := request.At.In(now.Location()).Format(time.DateOnly)
				if budget[date] >= dailyNudgeLimit || sent[request.ID] {
					continue
				}
				budget[date]++
				selected = append(selected, request)
			}
			requests = selected
			slices.SortFunc(requests, compareRequests)
		}
		for _, request := range requests {
			past = append(past, notificationSlot{ID: request.ID, At: request.At.UTC()})
		}
		if slices.Equal(past, doc.Notifications) {
			return false, nil
		}
		doc.Notifications = past
		return true, nil
	})
	if err != nil {
		return nil, err
	}
	return requests, nil
}

func spentSlots(slots []notificationSlot, now time.Time) ([]notificationSlot, map[string]int, map[string]bool) {
	var past []notificationSlot
	budget := make(map[string]int)
	sent := make(map[string]bool)
	oldest := now.Add(-nudgeHorizon)
	for _, slot := range slots {
		if slot.At.After(now) || slot.At.Before(oldest) {
			continue
		}
		past = append(past, slot)
		budget[slot.At.In(now.Location()).Format(time.DateOnly)]++
		sent[slot.ID] = true
	}
	return past, budget, sent
}

func compareRequests(a, b NotificationRequest) int {
	if order := a.At.Compare(b.At); order != 0 {
		return order
	}
	return cmp.Compare(a.ID, b.ID)
}

func candidates(doc *document, now, until time.Time) []NotificationRequest {
	if !now.Before(until) {
		return nil
	}
	loc := now.Location()
	start := clockMinutes(doc.Settings.DayStart)
	eveningStart := clockMinutes(doc.Settings.EveningStart)
	first := parseDate(DayDate(now, doc.Settings.DayStart))
	last := parseDate(DayDate(until.In(loc).Add(15*time.Minute), doc.Settings.DayStart))
	var requests []NotificationRequest
	add := func(request NotificationRequest) {
		if request.At.After(now) && request.At.Before(until) {
			requests = append(requests, request)
		}
	}
	for date := first; !date.After(last); date = date.AddDate(0, 0, 1) {
		key := date.Format(time.DateOnly)
		day := doc.Days[key]
		evening := logicalTime(date, eveningStart, start, loc)
		if day == nil || day.Feeling == "" {
			morning := wallTime(date, max(morningMinute, start), loc)
			if morning.Before(evening) {
				add(NotificationRequest{ID: "daytoday.morning." + key, Body: "早上好。今天的心情，是什么天气？", At: morning})
			}
			continue
		}
		for _, item := range day.Items {
			if !item.Done && item.Reminder && item.Time != "" {
				add(itemRequest(key, date, item, start, loc))
			}
		}
		if day.Ending == "" {
			add(NotificationRequest{ID: "daytoday.evening." + key, Body: "一天结束时，是什么天气？", At: evening})
		}
	}
	return requests
}

func itemRequest(key string, date time.Time, item Item, start int, loc *time.Location) NotificationRequest {
	return NotificationRequest{
		ID: itemNotificationID(key, item.ID), ItemID: item.ID,
		Body: item.Text + " " + item.Time + "，还有 15 分钟。",
		At:   logicalTime(date, clockMinutes(item.Time), start, loc).Add(-15 * time.Minute),
	}
}

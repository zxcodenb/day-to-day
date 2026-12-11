package journal

import (
	"slices"
	"time"
)

type Reminder struct {
	ID   string
	Date string
	Text string
}

// DueReminders is the desktop fallback for timed items, due within the last
// five minutes while the app is running; missed reminders never accumulate.
func (s *Store) DueReminders(now time.Time) []Reminder {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.doc.Settings.Notifications {
		return nil
	}
	key := DayDate(now, s.doc.Settings.DayStart)
	day := s.doc.Days[key]
	if day == nil {
		return nil
	}
	_, budget, sent := spentSlots(s.doc.Notifications, now)
	available := dailyNudgeLimit - budget[now.Format(time.DateOnly)]
	if available <= 0 {
		return nil
	}
	date, start := parseDate(key), clockMinutes(s.doc.Settings.DayStart)
	var due []NotificationRequest
	for _, item := range day.Items {
		if item.Done || !item.Reminder || item.Time == "" || sent[itemNotificationID(key, item.ID)] {
			continue
		}
		request := itemRequest(key, date, item, start, now.Location())
		if age := now.Sub(request.At); age >= 0 && age < 5*time.Minute {
			due = append(due, request)
		}
	}
	slices.SortFunc(due, compareRequests)
	out := make([]Reminder, 0, min(available, len(due)))
	for _, request := range due[:min(available, len(due))] {
		out = append(out, Reminder{ID: request.ItemID, Date: key, Text: request.Body})
	}
	return out
}

func (s *Store) MarkReminded(date, id string, now time.Time) error {
	_, err := s.transact(false, func(doc *document, _ time.Time) (bool, error) {
		requestID := itemNotificationID(date, id)
		for _, slot := range doc.Notifications {
			if slot.ID == requestID && !slot.At.After(now) {
				return false, nil
			}
		}
		oldest := now.Add(-nudgeHorizon)
		doc.Notifications = slices.DeleteFunc(doc.Notifications, func(slot notificationSlot) bool {
			return slot.At.Before(oldest) || slot.ID == requestID
		})
		doc.Notifications = append(doc.Notifications, notificationSlot{ID: requestID, At: now.UTC()})
		return true, nil
	})
	return err
}

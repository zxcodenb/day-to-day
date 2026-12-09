package journal

import "time"

type Reminder struct {
	ID   string
	Date string
	Text string
}

// DueReminders returns reminders due within the last five minutes while the
// application is running. Missed reminders do not accumulate after a restart.
func (s *Store) DueReminders(now time.Time) []Reminder {
	snapshot := s.Snapshot()
	if !snapshot.Settings.Notifications {
		return nil
	}
	day := snapshot.Days[LogicalDate(now)]
	if day == nil {
		return nil
	}
	var out []Reminder
	for _, it := range day.Items {
		if it.Done || !it.Reminder || it.Time == "" || it.RemindedAt != "" {
			continue
		}
		due, err := time.ParseInLocation("2006-01-02 15:04", day.Date+" "+it.Time, now.Location())
		if err != nil {
			continue
		}
		// 00:00–03:59 belongs to the following calendar date in this journal.
		if due.Hour() < 4 {
			due = due.AddDate(0, 0, 1)
		}
		trigger := due.Add(-15 * time.Minute)
		if !now.Before(trigger) && now.Sub(trigger) < 5*time.Minute {
			out = append(out, Reminder{ID: it.ID, Date: day.Date, Text: it.Text + " " + it.Time + "，还有 15 分钟。"})
		}
	}
	return out
}

func (s *Store) MarkReminded(date, id string, now time.Time) error {
	_, err := s.mutate(func(state *State, _ time.Time) error {
		if day := state.Days[date]; day != nil {
			for i := range day.Items {
				if day.Items[i].ID == id {
					day.Items[i].RemindedAt = now.Format(time.RFC3339)
				}
			}
		}
		return nil
	})
	return err
}

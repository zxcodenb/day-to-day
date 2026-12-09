package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sync"
	"time"

	"daytoday/internal/journal"
	"github.com/egoist/mygo"
)

// Journal exposes the local journal to the MyGo page. The screenshot demo has
// its own memory store and never writes to the user's journal.
type Journal struct {
	mu   sync.Mutex
	user *journal.Store
	demo *journal.Store
}

func (j *Journal) store(demo bool) (*journal.Store, error) {
	j.mu.Lock()
	defer j.mu.Unlock()
	if demo {
		if j.demo == nil {
			j.demo, _ = journal.Open("", func() time.Time {
				return time.Date(2026, 12, 9, 14, 19, 0, 0, time.Local)
			}, true)
		}
		return j.demo, nil
	}
	if j.user == nil {
		dir, err := mygo.App.Path(mygo.PathUserData)
		if err != nil {
			return nil, err
		}
		j.user, err = journal.Open(filepath.Join(dir, "journal.json"), nil, false)
		if err != nil {
			return nil, err
		}
	}
	return j.user, nil
}

func (j *Journal) Load(demo bool) (journal.Snapshot, error) {
	s, err := j.store(demo)
	if err != nil {
		return journal.Snapshot{}, err
	}
	return s.Snapshot(), nil
}

type WeatherCoordinates struct {
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
}

func (j *Journal) CurrentWeatherLocation(ctx context.Context) (WeatherCoordinates, error) {
	return resolveWeatherLocation(ctx, currentWeatherCoordinates)
}

func (j *Journal) SetFeeling(demo bool, date string, feeling journal.Feeling, ending bool) (journal.Snapshot, error) {
	s, err := j.store(demo)
	if err != nil {
		return journal.Snapshot{}, err
	}
	return s.SetFeeling(date, feeling, ending)
}

func (j *Journal) SaveItem(demo bool, date string, input journal.ItemInput) (journal.Snapshot, error) {
	s, err := j.store(demo)
	if err != nil {
		return journal.Snapshot{}, err
	}
	return s.SaveItem(date, input)
}

func (j *Journal) ToggleItem(demo bool, date, id string) (journal.Snapshot, error) {
	s, err := j.store(demo)
	if err != nil {
		return journal.Snapshot{}, err
	}
	return s.ToggleItem(date, id)
}

func (j *Journal) DeleteItem(demo bool, date, id string) (journal.Snapshot, error) {
	s, err := j.store(demo)
	if err != nil {
		return journal.Snapshot{}, err
	}
	return s.DeleteItem(date, id)
}

func (j *Journal) SaveNote(demo bool, date, note string) (journal.Snapshot, error) {
	s, err := j.store(demo)
	if err != nil {
		return journal.Snapshot{}, err
	}
	return s.SaveNote(date, note)
}

func (j *Journal) AddReflection(demo bool, date, text string) (journal.Snapshot, error) {
	s, err := j.store(demo)
	if err != nil {
		return journal.Snapshot{}, err
	}
	return s.AddReflection(date, text)
}

func (j *Journal) SaveSettings(demo bool, settings journal.Settings) (journal.Snapshot, error) {
	s, err := j.store(demo)
	if err != nil {
		return journal.Snapshot{}, err
	}
	return s.SaveSettings(settings)
}

// RequestNotificationPermission asks through the system notification service.
// Showing this confirmation is triggered only by the user's settings switch.
func (j *Journal) RequestNotificationPermission(ctx context.Context) error {
	if !mygo.NotificationsSupported() {
		return errors.New("当前系统不支持通知")
	}
	return mygo.NewNotification(mygo.NotificationOptions{
		ID: "daytoday-notifications-enabled", Title: "Day to Day", Body: "提醒已开启。", Silent: true,
	}).ShowContext(ctx)
}

// Export writes a journal copy using the operating system's save dialog.
func (j *Journal) Export(ctx context.Context, demo bool, format string) (string, error) {
	s, err := j.store(demo)
	if err != nil {
		return "", err
	}
	content, err := s.Export(format)
	if err != nil {
		return "", err
	}
	path, err := mygo.Dialog.Save(mygo.SaveDialogOptions{
		Parent: mygo.CallerWindow(ctx), Title: "导出日记",
		DefaultPath: fmt.Sprintf("day-to-day-%s.%s", time.Now().Format(time.DateOnly), format),
		Filters:     []mygo.FileFilter{{Name: "Day to Day", Extensions: []string{format}}},
	})
	if err != nil || path == "" {
		return "", err
	}
	if err = os.WriteFile(path, []byte(content), 0600); err != nil {
		return "", err
	}
	return path, nil
}

func (j *Journal) reminders() {
	ticker := time.NewTicker(20 * time.Second)
	defer ticker.Stop()
	for now := range ticker.C {
		j.mu.Lock()
		s := j.user
		j.mu.Unlock()
		if s == nil {
			continue
		}
		pending := s.DueReminders(now)
		for _, r := range pending {
			n := mygo.NewNotification(mygo.NotificationOptions{
				ID: "daytoday-" + r.ID, Title: "Day to Day", Body: r.Text,
			})
			if err := n.Show(); err != nil {
				log.Printf("提醒未发送：%v", err)
				continue
			}
			if err := s.MarkReminded(r.Date, r.ID, now); err != nil {
				log.Printf("提醒状态未保存：%v", err)
			}
		}
	}
}

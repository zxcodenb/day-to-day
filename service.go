package main

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"daytoday/internal/journal"
	"github.com/egoist/mygo"
)

// Journal exposes the local journal to the MyGo page. The screenshot demo has
// its own memory store and never writes to the user's journal.
type Journal struct {
	mu         sync.Mutex
	user       *journal.Store
	demo       *journal.Store
	settingsMu sync.Mutex
	effectsMu  sync.Mutex

	lockEnabled    atomic.Bool
	inBackground   atomic.Bool
	needsVisit     atomic.Bool
	nativeWork     chan struct{}
	cloudWork      chan struct{}
	cloudState     atomic.Pointer[string]
	supporter      atomic.Pointer[supporterStatus]
	journalChanged func()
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
		s, err := openUserJournal()
		if err != nil {
			return nil, err
		}
		j.lockEnabled.Store(s.Preferences().BiometricLock)
		if isIOS {
			if err := j.setNativeLock(j.lockEnabled.Load()); err != nil {
				return nil, err
			}
		}
		j.user = s
	}
	return j.user, nil
}

func (j *Journal) Load(demo bool) (journal.Snapshot, error) {
	s, err := j.openForUser(demo)
	if err != nil {
		return journal.Snapshot{}, err
	}
	if isIOS && !demo && j.needsVisit.Swap(false) {
		if err := s.RecordVisit(time.Now()); err != nil {
			j.needsVisit.Store(true)
			return journal.Snapshot{}, err
		}
		j.reconcileDevice(s, true)
		j.scheduleCloudWork()
	}
	return s.Reload()
}

func (j *Journal) openForUser(demo bool) (*journal.Store, error) {
	s, err := j.store(demo)
	if err != nil || !isIOS || demo || !j.lockEnabled.Load() {
		return s, err
	}
	if j.inBackground.Load() {
		return nil, errJournalLocked
	}
	state, err := readDeviceStatus(context.Background())
	if err != nil {
		return nil, err
	}
	if !state.Unlocked {
		return nil, errJournalLocked
	}
	return s, nil
}

func (j *Journal) change(demo bool, fn func(*journal.Store) (journal.Snapshot, error)) (journal.Snapshot, error) {
	s, err := j.openForUser(demo)
	if err != nil {
		return journal.Snapshot{}, err
	}
	next, err := fn(s)
	if err == nil && !demo && isIOS {
		j.reconcileDevice(s, true)
		j.scheduleCloudWork()
	}
	return next, err
}

type WeatherCoordinates struct {
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
}

func (j *Journal) CurrentWeatherLocation(ctx context.Context) (WeatherCoordinates, error) {
	return resolveWeatherLocation(ctx, currentWeatherCoordinates)
}

func (j *Journal) SetFeeling(demo bool, date string, feeling journal.Feeling, ending bool) (journal.Snapshot, error) {
	return j.change(demo, func(s *journal.Store) (journal.Snapshot, error) { return s.SetFeeling(date, feeling, ending) })
}

func (j *Journal) SaveItem(demo bool, date string, input journal.ItemInput) (journal.Snapshot, error) {
	return j.change(demo, func(s *journal.Store) (journal.Snapshot, error) { return s.SaveItem(date, input) })
}

func (j *Journal) ToggleItem(demo bool, date, id string) (journal.Snapshot, error) {
	return j.change(demo, func(s *journal.Store) (journal.Snapshot, error) { return s.ToggleItem(date, id) })
}

func (j *Journal) DeleteItem(demo bool, date, id string) (journal.Snapshot, error) {
	return j.change(demo, func(s *journal.Store) (journal.Snapshot, error) { return s.DeleteItem(date, id) })
}

func (j *Journal) SaveNote(demo bool, date, note string) (journal.Snapshot, error) {
	return j.change(demo, func(s *journal.Store) (journal.Snapshot, error) { return s.SaveNote(date, note) })
}

func (j *Journal) AddReflection(demo bool, date, text string) (journal.Snapshot, error) {
	return j.change(demo, func(s *journal.Store) (journal.Snapshot, error) { return s.AddReflection(date, text) })
}

func (j *Journal) DeleteDay(demo bool, date string) (journal.Snapshot, error) {
	return j.change(demo, func(s *journal.Store) (journal.Snapshot, error) { return s.DeleteDay(date) })
}

func (j *Journal) DeleteAll(demo bool) (journal.Snapshot, error) {
	return j.change(demo, (*journal.Store).DeleteAll)
}

func (j *Journal) SaveSettings(demo bool, settings journal.Settings) (journal.Snapshot, error) {
	j.settingsMu.Lock()
	defer j.settingsMu.Unlock()
	s, err := j.openForUser(demo)
	if err != nil {
		return journal.Snapshot{}, err
	}
	if !isIOS || demo {
		settings.BiometricLock = false
		return s.SaveSettings(settings)
	}
	previous := s.Preferences()
	if settings.SkyPalette != "" && settings.SkyPalette != previous.SkyPalette {
		if err := j.requireSupporter(); err != nil {
			return journal.Snapshot{}, err
		}
	}
	changed := settings.BiometricLock != previous.BiometricLock
	if changed && settings.BiometricLock {
		if err := j.Unlock(context.Background()); err != nil {
			return journal.Snapshot{}, err
		}
	}
	next, err := s.SaveSettings(settings)
	if err != nil {
		return journal.Snapshot{}, err
	}
	if changed {
		j.lockEnabled.Store(next.Settings.BiometricLock)
		if err := j.setNativeLock(next.Settings.BiometricLock); err != nil {
			log.Printf("更新隐私遮盖失败：%v", err)
		}
	}
	if next.Settings.CloudSync != previous.CloudSync {
		j.cloudState.Store(nil)
	}
	j.reconcileDevice(s, true)
	j.scheduleCloudWork()
	return next, nil
}

// RequestNotificationPermission asks through the system notification service.
// Showing this confirmation is triggered only by the user's settings switch.
func (j *Journal) RequestNotificationPermission(ctx context.Context) error {
	if isIOS {
		return nativeNotificationPermission(ctx)
	}
	if !mygo.NotificationsSupported() {
		return errors.New("当前系统不支持通知")
	}
	return mygo.NewNotification(mygo.NotificationOptions{
		ID: "daytoday-notifications-enabled", Title: "Day to Day", Body: "提醒已开启。", Silent: true,
	}).ShowContext(ctx)
}

// Export writes a journal copy using the operating system's save dialog.
func (j *Journal) Export(ctx context.Context, demo bool, format string) (string, error) {
	s, err := j.openForUser(demo)
	if err != nil {
		return "", err
	}
	content, err := s.Export(format)
	if err != nil {
		return "", err
	}
	name := fmt.Sprintf("day-to-day-%s.%s", time.Now().Format(time.DateOnly), format)
	if isIOS {
		return saveCopy(name, []byte(content))
	}
	path, err := mygo.Dialog.Save(mygo.SaveDialogOptions{
		Parent: mygo.CallerWindow(ctx), Title: "导出日记",
		DefaultPath: name,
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

func (j *Journal) ExportSkyPoster(month, png string) (string, error) {
	if _, err := j.openForUser(false); err != nil {
		return "", err
	}
	if err := j.requireSupporter(); err != nil {
		return "", err
	}
	if _, err := time.Parse("2006-01", month); err != nil {
		return "", errors.New("请选择要导出的月份")
	}
	data, err := base64.StdEncoding.DecodeString(png)
	if err != nil || len(data) < 8 || string(data[:8]) != "\x89PNG\r\n\x1a\n" {
		return "", errors.New("无法读取天空海报")
	}
	return saveCopy("day-to-day-sky-"+month+".png", data)
}

func saveCopy(name string, content []byte) (string, error) {
	dir, err := os.MkdirTemp("", "daytoday-export-*")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(dir)
	file := filepath.Join(dir, name)
	if err := os.WriteFile(file, content, 0600); err != nil {
		return "", err
	}
	return mygo.Dialog.SaveCopy(file, name)
}

func (j *Journal) desktopReminders() {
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

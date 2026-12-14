package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"time"

	"daytoday/internal/iossystem"
	"daytoday/internal/journal"
	"github.com/egoist/mygo"
)

const isIOS = runtime.GOOS == "ios"

var errJournalLocked = errors.New("日记已锁定，请先验证身份")

type deviceStatus struct {
	Speech   bool   `json:"speech"`
	Unlocked bool   `json:"unlocked"`
	Version  string `json:"version"`
	AppIcon  string `json:"appIcon"`
}

type supporterStatus struct {
	Available bool   `json:"available"`
	Owned     bool   `json:"owned"`
	Price     string `json:"price"`
}

type nativeStatus struct {
	IOS       bool            `json:"ios"`
	Locked    bool            `json:"locked"`
	Speech    bool            `json:"speech"`
	Version   string          `json:"version"`
	AppIcon   string          `json:"appIcon"`
	Cloud     string          `json:"cloud"`
	Supporter supporterStatus `json:"supporter"`
}

type dictationStatus struct {
	Text      string `json:"text"`
	Recording bool   `json:"recording"`
	Error     string `json:"error"`
}

func openUserJournal() (*journal.Store, error) {
	dir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return nil, err
	}
	original := filepath.Join(dir, "journal.json")
	if !isIOS {
		return journal.Open(original, nil, false)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	var group string
	if err := iosystem.Call(ctx, "container", nil, &group); err != nil {
		return nil, fmt.Errorf("无法访问 App 与小组件共享的日记：%w", err)
	}
	shared := filepath.Join(group, "journal.json")
	if err := migrateJournal(original, shared); err != nil {
		return nil, fmt.Errorf("迁移日记失败，已保留原记录：%w", err)
	}
	return journal.Open(shared, nil, false)
}

// Publish the legacy file once, without overwriting a journal an extension
// or a previous release has already created. The shared file is complete
// before it can be opened by WidgetKit.
func migrateJournal(from, to string) error {
	if from == to {
		return nil
	}
	lock, err := journal.LockFile(to)
	if err != nil {
		return err
	}
	defer lock.Close()
	if _, err := os.Stat(to); !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if _, err := journal.Open(from, nil, false); err != nil {
		return err
	}
	source, err := os.Open(from)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer source.Close()
	file, err := os.CreateTemp(filepath.Dir(to), ".daytoday-migrate-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	if _, err = io.Copy(file, source); err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if err := os.Link(file.Name(), to); err != nil {
		if errors.Is(err, os.ErrExist) {
			return nil
		}
		return err
	}
	if err := os.Remove(from); err != nil {
		return fmt.Errorf("已有共享副本，但未能移除旧副本：%w", err)
	}
	return nil
}

func readDeviceStatus(ctx context.Context) (deviceStatus, error) {
	var state deviceStatus
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	err := iosystem.Call(ctx, "status", nil, &state)
	return state, err
}

func (j *Journal) NativeStatus(ctx context.Context) (nativeStatus, error) {
	if !isIOS {
		return nativeStatus{Cloud: "unavailable"}, nil
	}
	s, err := j.store(false)
	if err != nil {
		return nativeStatus{}, err
	}
	state, err := readDeviceStatus(ctx)
	if err != nil {
		return nativeStatus{}, err
	}
	cloud := "disabled"
	if s.Preferences().CloudSync {
		cloud = "checking"
		if value := j.cloudState.Load(); value != nil {
			cloud = *value
		}
	}
	status := nativeStatus{IOS: true, Locked: j.lockEnabled.Load() && (j.inBackground.Load() || !state.Unlocked),
		Speech: state.Speech, Version: state.Version, AppIcon: state.AppIcon, Cloud: cloud}
	if value := j.supporter.Load(); value != nil {
		status.Supporter = *value
	}
	return status, nil
}

func (j *Journal) Unlock(ctx context.Context) error {
	var ok bool
	if err := iosystem.Call(ctx, "authenticate", nil, &ok); err != nil {
		return err
	}
	if !ok {
		return errJournalLocked
	}
	return nil
}

// ConfigureWebView lets the page reach under the status bar, so the sky is
// continuous instead of stopping at the safe area.
func (j *Journal) ConfigureWebView(ctx context.Context) error {
	if !isIOS {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	return iosystem.Call(ctx, "configureWebView", nil, nil)
}

func (j *Journal) NativeGateReady(ctx context.Context) error {
	if !isIOS {
		return nil
	}
	return iosystem.Call(ctx, "showJournalGate", nil, nil)
}

func (j *Journal) setNativeLock(enabled bool) error {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	return iosystem.Call(ctx, "setLockEnabled", map[string]bool{"enabled": enabled}, nil)
}

func nativeNotificationPermission(ctx context.Context) error {
	var granted bool
	if err := iosystem.Call(ctx, "notificationPermission", nil, &granted); err != nil {
		return err
	}
	if !granted {
		return errors.New("请在 iPhone 设置中允许 Day to Day 发送通知")
	}
	return nil
}

func (j *Journal) StartDictation(ctx context.Context) (dictationStatus, error) {
	var status dictationStatus
	if _, err := j.openForUser(false); err != nil {
		return status, err
	}
	err := iosystem.Call(ctx, "startDictation", nil, &status)
	return status, err
}

func (j *Journal) DictationStatus(ctx context.Context) (dictationStatus, error) {
	var status dictationStatus
	err := iosystem.Call(ctx, "dictationStatus", nil, &status)
	return status, err
}

func (j *Journal) FinishDictation(ctx context.Context) (string, error) {
	var text string
	err := iosystem.Call(ctx, "finishDictation", nil, &text)
	return text, err
}

func (j *Journal) CancelDictation(ctx context.Context) error {
	return iosystem.Call(ctx, "cancelDictation", nil, nil)
}

func (j *Journal) SupporterStatus(ctx context.Context) (supporterStatus, error) {
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	return j.requestSupporter(ctx, "supporter")
}

func (j *Journal) requireSupporter() error {
	if status := j.supporter.Load(); status == nil || !status.Owned {
		return errors.New("请先购买或恢复支持包")
	}
	return nil
}

func (j *Journal) SetAppearance(ctx context.Context, style string) error {
	return iosystem.Call(ctx, "setAppearance", map[string]string{"style": style}, nil)
}

func (j *Journal) SetAppIcon(ctx context.Context, name string) (string, error) {
	if name != "" {
		if err := j.requireSupporter(); err != nil {
			return "", err
		}
	}
	var selected string
	err := iosystem.Call(ctx, "setAppIcon", map[string]string{"name": name}, &selected)
	return selected, err
}

func (j *Journal) PurchaseSupporter(ctx context.Context) (supporterStatus, error) {
	return j.requestSupporter(ctx, "buySupporter")
}

func (j *Journal) RestoreSupporter(ctx context.Context) (supporterStatus, error) {
	return j.requestSupporter(ctx, "restoreSupporter")
}

func (j *Journal) requestSupporter(ctx context.Context, method string) (supporterStatus, error) {
	var status supporterStatus
	err := iosystem.Call(ctx, method, nil, &status)
	if err == nil {
		j.supporter.Store(&status)
	} else if native, ok := errors.AsType[*mygo.NativeError](err); ok && native.Message != "" {
		return status, errors.New(native.Message)
	}
	return status, err
}

func (j *Journal) scheduleNativeWork() {
	select {
	case j.nativeWork <- struct{}{}:
	default:
	}
}

func (j *Journal) scheduleCloudWork() {
	select {
	case j.cloudWork <- struct{}{}:
	default:
	}
}

func (j *Journal) userStore() *journal.Store {
	j.mu.Lock()
	defer j.mu.Unlock()
	return j.user
}

func (j *Journal) maintainNative() {
	timer := time.NewTicker(time.Minute)
	defer timer.Stop()
	for {
		reload := false
		select {
		case <-j.nativeWork:
			reload = true
		case <-timer.C:
		}
		if s := j.userStore(); s != nil && !j.inBackground.Load() {
			j.reconcileDevice(s, reload)
		}
	}
}

func (j *Journal) reconcileDevice(s *journal.Store, reload bool) {
	j.effectsMu.Lock()
	defer j.effectsMu.Unlock()
	if err := scheduleNotifications(s); err != nil {
		log.Printf("更新日程提醒失败：%v", err)
	}
	if reload {
		ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
		defer cancel()
		if err := iosystem.Call(ctx, "reloadWidgets", nil, nil); err != nil {
			log.Printf("刷新小组件失败：%v", err)
		}
	}
}

func (j *Journal) maintainCloud() {
	timer := time.NewTicker(time.Minute)
	defer timer.Stop()
	for {
		select {
		case <-j.cloudWork:
		case <-timer.C:
		}
		s := j.userStore()
		if s == nil || j.inBackground.Load() {
			continue
		}
		if j.supporter.Load() == nil {
			_, _ = j.SupporterStatus(context.Background())
		}
		j.syncCloud(s)
	}
}

func scheduleNotifications(s *journal.Store) error {
	plan, err := s.NotificationPlan(time.Now())
	if err != nil {
		return err
	}
	if plan == nil {
		plan = []journal.NotificationRequest{}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return iosystem.Call(ctx, "scheduleNotifications", struct {
		Requests []journal.NotificationRequest `json:"requests"`
	}{plan}, nil)
}

func (j *Journal) syncCloud(s *journal.Store) {
	prefs := s.Preferences()
	if !prefs.CloudSync {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	state := "error"
	if err := iosystem.Call(ctx, "cloudAccount", nil, &state); err != nil || state != "ready" {
		j.cloudState.Store(&state)
		return
	}
	if _, err := s.Reload(); err != nil {
		state = "error"
		j.cloudState.Store(&state)
		return
	}
	local := s.CloudRecords()
	if local == nil {
		local = []journal.CloudRecord{}
	}
	var remote []journal.CloudRecord
	if err := iosystem.Call(ctx, "syncCloud", struct {
		Records []journal.CloudRecord `json:"records"`
	}{local}, &remote); err != nil {
		state = "error"
		log.Printf("iCloud 同步失败：%v", err)
	} else if s.Preferences().CloudSync && !slices.EqualFunc(local, remote, sameCloudRecord) {
		if _, err := s.ApplyCloud(remote); err != nil {
			state = "error"
			log.Printf("应用 iCloud 更新失败：%v", err)
		} else {
			j.scheduleNativeWork()
			j.journalChanged()
		}
	}
	j.cloudState.Store(&state)
}

func sameCloudRecord(a, b journal.CloudRecord) bool {
	return a.Date == b.Date && a.ModifiedAt.Equal(b.ModifiedAt) && (a.Day == nil) == (b.Day == nil)
}

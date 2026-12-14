package journal

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// Store shares its journal with the widget. Mutations refresh and replace the
// file while holding its sibling lock so neither writer loses the other's work.
type Store struct {
	mu    sync.Mutex
	path  string
	doc   document
	now   func() time.Time
	demo  bool
}

// The public State is also the export format; synchronization and scheduling
// history belong only in the on-disk document.
type document struct {
	State
	Deleted       map[string]time.Time `json:"deleted,omitempty"`
	LastVisit     time.Time            `json:"lastVisit,omitzero"`
	Notifications []notificationSlot   `json:"notificationSlots,omitempty"`
}

func Open(path string, now func() time.Time, demo bool) (*Store, error) {
	if now == nil {
		now = time.Now
	}
	s := &Store{path: path, now: now, demo: demo}
	if demo {
		s.path = ""
		s.doc.State = DemoState(now())
	} else if path == "" {
		s.doc.State = DefaultState()
	} else if err := s.reloadLocked(); err != nil {
		return nil, err
	}
	return s, nil
}

func readDocument(path string) (document, error) {
	// Decode over defaults so fields absent from legacy files migrate without
	// confusing an explicitly disabled preference with a missing field.
	doc := document{State: DefaultState()}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return doc, nil
	}
	if err != nil {
		return document{}, fmt.Errorf("读取日记：%w", err)
	}
	if err = json.Unmarshal(data, &doc); err == nil {
		err = validateDocument(doc)
	}
	if err != nil {
		return document{}, fmt.Errorf("日记文件无法读取，已保留原文件：%w", err)
	}
	for date, day := range doc.Days {
		for i := range day.Items {
			item := &day.Items[i]
			if item.RemindedAt == "" {
				continue
			}
			if at, err := time.Parse(time.RFC3339, item.RemindedAt); err == nil {
				doc.Notifications = append(doc.Notifications, notificationSlot{ID: itemNotificationID(date, item.ID), At: at.UTC()})
			}
			item.RemindedAt = ""
		}
	}
	return doc, nil
}

func copyDay(day *Day, public bool) *Day {
	out := *day
	out.Items = slices.Clone(day.Items)
	out.Reflections = slices.Clone(day.Reflections)
	if public {
		for i := range out.Items {
			out.Items[i].RemindedAt = ""
		}
	}
	return &out
}

func copyState(state State, public bool) State {
	out := state
	out.Days = make(map[string]*Day, len(state.Days))
	for date, day := range state.Days {
		out.Days[date] = copyDay(day, public)
	}
	return out
}

func (s *Store) snapshotLocked(now time.Time) Snapshot {
	settings := s.doc.Settings
	today := DayDate(now, settings.DayStart)
	return Snapshot{
		State: copyState(s.doc.State, true), Today: today, Yesterday: PreviousDate(today),
		LocalTime: now.Format(clockLayout), Evening: isEvening(now, today, settings), Demo: s.demo,
	}
}

func (s *Store) Snapshot() Snapshot {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.snapshotLocked(s.now())
}

func (s *Store) Preferences() Settings {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.doc.Settings
}

// Reload refreshes the in-memory view after a mutation in another process.
func (s *Store) Reload() (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.reloadLocked(); err != nil {
		return Snapshot{}, err
	}
	return s.snapshotLocked(s.now()), nil
}

func (s *Store) reloadLocked() error {
	if s.path == "" {
		return nil
	}
	lock, err := lockFile(s.path, false)
	if err != nil {
		return err
	}
	defer lock.Close()
	doc, err := readDocument(s.path)
	if err != nil {
		return err
	}
	s.doc = doc
	return nil
}

func (s *Store) transact(snapshot bool, fn func(*document, time.Time) (bool, error)) (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := s.doc
	if s.path != "" {
		lock, err := LockFile(s.path)
		if err != nil {
			return Snapshot{}, err
		}
		defer lock.Close()
		next, err = readDocument(s.path)
		if err != nil {
			return Snapshot{}, err
		}
	} else {
		next.State = copyState(next.State, false)
		next.Deleted = maps.Clone(next.Deleted)
		next.Notifications = slices.Clone(next.Notifications)
	}
	now := s.now()
	changed, err := fn(&next, now)
	if err != nil {
		return Snapshot{}, err
	}
	if changed && s.path != "" {
		data, err := json.Marshal(next)
		if err != nil {
			return Snapshot{}, err
		}
		if err := AtomicWrite(s.path, append(data, '\n')); err != nil {
			return Snapshot{}, fmt.Errorf("保存失败，修改未写入：%w", err)
		}
	}
	s.doc = next
	if !snapshot {
		return Snapshot{}, nil
	}
	return s.snapshotLocked(now), nil
}

func (s *Store) mutate(fn func(*document, time.Time) error) (Snapshot, error) {
	return s.transact(true, func(doc *document, now time.Time) (bool, error) {
		return true, fn(doc, now)
	})
}

func AtomicWrite(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	file, err := os.CreateTemp(dir, ".daytoday-*")
	if err != nil {
		return err
	}
	tmp := file.Name()
	defer os.Remove(tmp)
	if _, err = file.Write(data); err == nil {
		err = file.Sync()
	}
	closeErr := file.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(tmp, path)
}

func editable(doc *document, date string, now time.Time, todayOnly bool) (*Day, bool, error) {
	if err := validDate(date); err != nil {
		return nil, false, err
	}
	today := DayDate(now, doc.Settings.DayStart)
	if date > today {
		return nil, false, errors.New("明天还没有开始")
	}
	past := date != today
	if past && (todayOnly || date != PreviousDate(today)) {
		return nil, false, errors.New("这一天已封存，可以写下回顾")
	}
	day := doc.Days[date]
	if day == nil {
		if past || !doc.Deleted[date].IsZero() {
			return nil, false, errors.New("这一天没有记录")
		}
		// A new entry after an explicit purge must not compare equal to the
		// deletion watermark, including when the clock hasn't advanced yet.
		created := now
		if watermark := doc.Deleted[deleteAllDate]; !watermark.Before(now) {
			created = watermark.Add(time.Nanosecond).In(now.Location())
		}
		day = newDay(date, created)
		doc.Days[date] = day
	} else {
		stampDay(day, now)
	}
	return day, past, nil
}

func (s *Store) SetFeeling(date string, feeling Feeling, ending bool) (Snapshot, error) {
	if !feeling.Valid() {
		return Snapshot{}, errors.New("请选择一种天气")
	}
	return s.mutate(func(doc *document, now time.Time) error {
		day, _, err := editable(doc, date, now, true)
		if err != nil {
			return err
		}
		if ending {
			if day.Feeling == "" {
				return errors.New("先选今天的心情")
			}
			if day.Ending == "" && !isEvening(now, date, doc.Settings) {
				return errors.New("还没有到晚上")
			}
			day.Ending = feeling
		} else {
			day.Feeling = feeling
		}
		return nil
	})
}

func validateItemText(text string) error {
	if strings.TrimSpace(text) == "" {
		return errors.New("写下想做的事")
	}
	if utf8.RuneCountInString(text) > 120 {
		return errors.New("每件事最多 120 个字")
	}
	return nil
}

func validateInput(input ItemInput) error {
	if err := validateItemText(input.Text); err != nil {
		return err
	}
	if input.Kind != "intention" && input.Kind != "remember" {
		return errors.New("事项类型不正确")
	}
	if len(input.Sticker) > 40 {
		return errors.New("贴纸不正确")
	}
	if input.Time != "" && clockMinutes(input.Time) < 0 {
		return errors.New("时间格式不正确")
	}
	if input.Reminder && input.Time == "" {
		return errors.New("请先设置提醒时间")
	}
	return nil
}

func (s *Store) SaveItem(date string, input ItemInput) (Snapshot, error) {
	input.Text = strings.TrimSpace(input.Text)
	return s.mutate(func(doc *document, now time.Time) error {
		day, past, err := editable(doc, date, now, input.ID == "")
		if err != nil {
			return err
		}
		if past {
			err = validateItemText(input.Text)
		} else {
			err = validateInput(input)
		}
		if err != nil {
			return err
		}
		if day.Feeling == "" {
			return errors.New("先选今天的心情")
		}
		if input.ID == "" {
			if len(day.Items) >= 50 {
				return errors.New("今天已经写了 50 件事")
			}
			day.Items = append(day.Items, Item{ID: rand.Text(), Text: input.Text, Sticker: input.Sticker, Kind: input.Kind, Time: input.Time, Reminder: input.Reminder})
			return nil
		}
		for i := range day.Items {
			item := &day.Items[i]
			if item.ID == input.ID {
				item.Text = input.Text
				if !past {
					item.Sticker, item.Kind = input.Sticker, input.Kind
					item.Time, item.Reminder = input.Time, input.Reminder
				}
				return nil
			}
		}
		return errors.New("找不到这件事")
	})
}

func (s *Store) ToggleItem(date, id string) (Snapshot, error) {
	return s.mutate(func(doc *document, now time.Time) error {
		day, _, err := editable(doc, date, now, false)
		if err != nil {
			return err
		}
		for i := range day.Items {
			if day.Items[i].ID == id {
				day.Items[i].Done = !day.Items[i].Done
				return nil
			}
		}
		return errors.New("找不到这件事")
	})
}

func (s *Store) DeleteItem(date, id string) (Snapshot, error) {
	return s.mutate(func(doc *document, now time.Time) error {
		day, _, err := editable(doc, date, now, true)
		if err != nil {
			return err
		}
		i := slices.IndexFunc(day.Items, func(it Item) bool { return it.ID == id })
		if i < 0 {
			return errors.New("找不到这件事")
		}
		day.Items = slices.Delete(day.Items, i, i+1)
		return nil
	})
}

func (s *Store) SaveNote(date, note string) (Snapshot, error) {
	note = strings.TrimSpace(note)
	if utf8.RuneCountInString(note) > 2000 {
		return Snapshot{}, errors.New("最多 2000 个字")
	}
	return s.mutate(func(doc *document, now time.Time) error {
		day, past, err := editable(doc, date, now, false)
		if err != nil {
			return err
		}
		if day.Feeling == "" {
			return errors.New("先选今天的心情")
		}
		if past && day.Note == "" {
			return errors.New("昨天没有可修改的备注")
		}
		day.Note = note
		return nil
	})
}

func (s *Store) AddReflection(date, text string) (Snapshot, error) {
	text = strings.TrimSpace(text)
	if text == "" || utf8.RuneCountInString(text) > 2000 {
		return Snapshot{}, errors.New("回顾需要 1 到 2000 个字")
	}
	return s.mutate(func(doc *document, now time.Time) error {
		day := doc.Days[date]
		if day == nil || date >= PreviousDate(DayDate(now, doc.Settings.DayStart)) {
			return errors.New("请选择已封存的往日记录")
		}
		day.Reflections = append(day.Reflections, Reflection{ID: rand.Text(), Text: text, CreatedAt: now.Format(time.RFC3339Nano)})
		stampDay(day, now)
		return nil
	})
}

func (s *Store) SaveSettings(settings Settings) (Snapshot, error) {
	if err := validateSettings(settings); err != nil {
		return Snapshot{}, err
	}
	return s.transact(true, func(doc *document, _ time.Time) (bool, error) {
		if doc.Settings == settings {
			return false, nil
		}
		doc.Settings = settings
		return true, nil
	})
}

func validateSettings(settings Settings) error {
	if settings.SkyPalette != "" && settings.SkyPalette != "lagoon" && settings.SkyPalette != "dusk" {
		return errors.New("天空配色不正确")
	}
	if settings.Appearance != "" && settings.Appearance != "light" && settings.Appearance != "dark" {
		return errors.New("外观设置不正确")
	}
	if settings.TextSize != "standard" && settings.TextSize != "large" {
		return errors.New("字号设置不正确")
	}
	if clockMinutes(settings.DayStart) < 0 || clockMinutes(settings.EveningStart) < 0 {
		return errors.New("请输入 24 小时制的时间")
	}
	return nil
}

func validateDocument(doc document) error {
	if doc.Version != 1 || doc.Days == nil {
		return errors.New("不支持的日记格式")
	}
	if err := validateSettings(doc.Settings); err != nil {
		return err
	}
	for date, day := range doc.Days {
		if err := validateDay(date, day); err != nil {
			return err
		}
	}
	return nil
}

func validateDay(date string, day *Day) error {
	if err := validDate(date); err != nil {
		return err
	}
	if day == nil || day.Date != date || (day.Feeling != "" && !day.Feeling.Valid()) || (day.Ending != "" && !day.Ending.Valid()) {
		return errors.New("日记格式不正确")
	}
	if len(day.Items) > 50 || utf8.RuneCountInString(day.Note) > 2000 {
		return errors.New("日记内容超出长度限制")
	}
	for _, stamp := range []string{day.CreatedAt, day.UpdatedAt} {
		if _, err := time.Parse(time.RFC3339, stamp); err != nil {
			return errors.New("日记时间不正确")
		}
	}
	ids := make(map[string]bool, len(day.Items))
	for _, it := range day.Items {
		if it.ID == "" || ids[it.ID] {
			return errors.New("事项编号重复或为空")
		}
		ids[it.ID] = true
		if err := validateInput(ItemInput{Text: it.Text, Sticker: it.Sticker, Kind: it.Kind, Time: it.Time, Reminder: it.Reminder}); err != nil {
			return err
		}
	}
	for _, r := range day.Reflections {
		if strings.TrimSpace(r.Text) == "" || utf8.RuneCountInString(r.Text) > 2000 {
			return errors.New("回顾内容不正确")
		}
		if _, err := time.Parse(time.RFC3339, r.CreatedAt); err != nil {
			return errors.New("回顾时间不正确")
		}
	}
	return nil
}

package journal

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// Store is the single writer. Every mutation is validated and atomically
// persisted before it becomes visible to readers; a failed save changes nothing.
type Store struct {
	mu    sync.Mutex
	path  string
	state State
	now   func() time.Time
	demo  bool
}

func Open(path string, now func() time.Time, demo bool) (*Store, error) {
	if now == nil {
		now = time.Now
	}
	s := &Store{path: path, state: DefaultState(), now: now, demo: demo}
	if demo {
		s.path = ""
		s.state = DemoState(now())
		return s, nil
	}
	if path == "" {
		return s, nil
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, fmt.Errorf("读取日记：%w", err)
	}
	if err = json.Unmarshal(data, &s.state); err != nil {
		return nil, fmt.Errorf("日记文件无法读取，已保留原文件：%w", err)
	}
	if err = validateState(s.state); err != nil {
		return nil, fmt.Errorf("日记文件无法读取，已保留原文件：%w", err)
	}
	return s, nil
}

func copyState(state State) State {
	data, _ := json.Marshal(state)
	var out State
	_ = json.Unmarshal(data, &out)
	return out
}

func (s *Store) snapshotLocked() Snapshot {
	today := LogicalDate(s.now())
	return Snapshot{State: copyState(s.state), Today: today, Yesterday: PreviousDate(today), Demo: s.demo}
}

func (s *Store) Snapshot() Snapshot {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.snapshotLocked()
}

func (s *Store) mutate(fn func(*State, time.Time) error) (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := copyState(s.state)
	if err := fn(&next, s.now()); err != nil {
		return Snapshot{}, err
	}
	if err := validateState(next); err != nil {
		return Snapshot{}, err
	}
	if s.path != "" {
		data, err := json.MarshalIndent(next, "", "  ")
		if err != nil {
			return Snapshot{}, err
		}
		if err := AtomicWrite(s.path, append(data, '\n')); err != nil {
			return Snapshot{}, fmt.Errorf("保存失败，修改未写入：%w", err)
		}
	}
	s.state = next
	return s.snapshotLocked(), nil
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

func editable(state *State, date string, now time.Time, todayOnly bool) (*Day, error) {
	if err := validDate(date); err != nil {
		return nil, err
	}
	today := LogicalDate(now)
	if date > today {
		return nil, errors.New("明天还没有开始")
	}
	if date != today && (todayOnly || date != PreviousDate(today)) {
		return nil, errors.New("这一天已封存，可以写下回顾")
	}
	day := state.Days[date]
	if day == nil {
		if date != today {
			return nil, errors.New("这一天没有记录")
		}
		day = newDay(date, now)
		state.Days[date] = day
	}
	day.UpdatedAt = now.Format(time.RFC3339)
	return day, nil
}

func (s *Store) SetFeeling(date string, feeling Feeling, ending bool) (Snapshot, error) {
	if !feeling.Valid() {
		return Snapshot{}, errors.New("请选择一种天气")
	}
	return s.mutate(func(state *State, now time.Time) error {
		day, err := editable(state, date, now, true)
		if err != nil {
			return err
		}
		if ending {
			if day.Feeling == "" {
				return errors.New("先选今天的心情")
			}
			day.Ending = feeling
		} else {
			day.Feeling = feeling
		}
		return nil
	})
}

func validateInput(input ItemInput) error {
	if strings.TrimSpace(input.Text) == "" {
		return errors.New("写下想做的事")
	}
	if utf8.RuneCountInString(input.Text) > 120 {
		return errors.New("每件事最多 120 个字")
	}
	if input.Kind != "intention" && input.Kind != "remember" {
		return errors.New("事项类型不正确")
	}
	if len(input.Sticker) > 40 {
		return errors.New("贴纸不正确")
	}
	if input.Time != "" {
		t, err := time.Parse("15:04", input.Time)
		if err != nil || t.Format("15:04") != input.Time {
			return errors.New("时间格式不正确")
		}
	}
	if input.Reminder && input.Time == "" {
		return errors.New("请先设置提醒时间")
	}
	return nil
}

func (s *Store) SaveItem(date string, input ItemInput) (Snapshot, error) {
	input.Text = strings.TrimSpace(input.Text)
	if err := validateInput(input); err != nil {
		return Snapshot{}, err
	}
	return s.mutate(func(state *State, now time.Time) error {
		day, err := editable(state, date, now, input.ID == "")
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
				if item.Time != input.Time || item.Reminder != input.Reminder {
					item.RemindedAt = ""
				}
				item.Text, item.Sticker, item.Kind = input.Text, input.Sticker, input.Kind
				item.Time, item.Reminder = input.Time, input.Reminder
				return nil
			}
		}
		return errors.New("找不到这件事")
	})
}

func (s *Store) ToggleItem(date, id string) (Snapshot, error) {
	return s.mutate(func(state *State, now time.Time) error {
		day, err := editable(state, date, now, false)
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
	return s.mutate(func(state *State, now time.Time) error {
		day, err := editable(state, date, now, false)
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
	return s.mutate(func(state *State, now time.Time) error {
		day, err := editable(state, date, now, false)
		if err != nil {
			return err
		}
		if day.Feeling == "" {
			return errors.New("先选今天的心情")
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
	return s.mutate(func(state *State, now time.Time) error {
		day := state.Days[date]
		if day == nil || date >= LogicalDate(now) {
			return errors.New("请选择有记录的往日")
		}
		day.Reflections = append(day.Reflections, Reflection{ID: rand.Text(), Text: text, CreatedAt: now.Format(time.RFC3339)})
		day.UpdatedAt = now.Format(time.RFC3339)
		return nil
	})
}

func (s *Store) SaveSettings(settings Settings) (Snapshot, error) {
	return s.mutate(func(state *State, _ time.Time) error {
		state.Settings = settings
		return nil
	})
}

func validateState(state State) error {
	if state.Version != 1 || state.Days == nil {
		return errors.New("不支持的日记格式")
	}
	if state.Settings.TextSize != "standard" && state.Settings.TextSize != "large" {
		return errors.New("字号设置不正确")
	}
	for date, day := range state.Days {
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
		ids := map[string]bool{}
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
	}
	return nil
}

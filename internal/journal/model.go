package journal

import (
	"fmt"
	"time"
)

type Feeling string

const (
	Sunny  Feeling = "sunny"
	Clear  Feeling = "clear"
	Cloudy Feeling = "cloudy"
	Hazy   Feeling = "hazy"
	Snowy  Feeling = "snowy"
	Rainy  Feeling = "rainy"
	Stormy Feeling = "stormy"
)

var Feelings = []Feeling{Sunny, Clear, Cloudy, Hazy, Snowy, Rainy, Stormy}

var FeelingNames = map[Feeling]string{
	Sunny: "晴天", Clear: "多云", Cloudy: "阴天", Hazy: "雾天",
	Snowy: "雪天", Rainy: "雨天", Stormy: "雷雨",
}

func (f Feeling) Valid() bool {
	_, ok := FeelingNames[f]
	return ok
}

type Item struct {
	ID         string `json:"id"`
	Text       string `json:"text"`
	Sticker    string `json:"sticker"`
	Kind       string `json:"kind"`
	Done       bool   `json:"done"`
	Time       string `json:"time"`
	Reminder   bool   `json:"reminder"`
	RemindedAt string `json:"remindedAt,omitempty"`
}

type Reflection struct {
	ID        string `json:"id"`
	Text      string `json:"text"`
	CreatedAt string `json:"createdAt"`
}

type Day struct {
	Date        string       `json:"date"`
	Feeling     Feeling      `json:"feeling"`
	Ending      Feeling      `json:"ending"`
	Note        string       `json:"note"`
	Items       []Item       `json:"items"`
	Reflections []Reflection `json:"reflections"`
	CreatedAt   string       `json:"createdAt"`
	UpdatedAt   string       `json:"updatedAt"`
}

type Settings struct {
	TextSize      string `json:"textSize"`
	SkyPalette    string `json:"skyPalette,omitempty"`
	Appearance    string `json:"appearance,omitempty"`
	ReducedMotion bool   `json:"reducedMotion"`
	Notifications bool   `json:"notifications"`
	DayStart      string `json:"dayStart"`
	EveningStart  string `json:"eveningStart"`
	CloudSync     bool   `json:"cloudSync"`
	BiometricLock bool   `json:"biometricLock"`
}

type State struct {
	Version  int             `json:"version"`
	Days     map[string]*Day `json:"days"`
	Settings Settings        `json:"settings"`
}

type Snapshot struct {
	State
	Today     string `json:"today"`
	Yesterday string `json:"yesterday"`
	LocalTime string `json:"localTime"`
	Evening   bool   `json:"evening"`
	Demo      bool   `json:"demo"`
}

type ItemInput struct {
	ID       string `json:"id"`
	Text     string `json:"text"`
	Sticker  string `json:"sticker"`
	Kind     string `json:"kind"`
	Time     string `json:"time"`
	Reminder bool   `json:"reminder"`
}

func DefaultState() State {
	return State{
		Version: 1, Days: map[string]*Day{},
		Settings: Settings{TextSize: "standard", DayStart: defaultDayStart, EveningStart: defaultEveningStart, CloudSync: true},
	}
}

func validDate(date string) error {
	t, err := time.Parse(time.DateOnly, date)
	if err != nil || t.Format(time.DateOnly) != date {
		return fmt.Errorf("日期格式不正确")
	}
	return nil
}

func newDay(date string, now time.Time) *Day {
	stamp := now.Format(time.RFC3339Nano)
	return &Day{Date: date, Items: []Item{}, Reflections: []Reflection{}, CreatedAt: stamp, UpdatedAt: stamp}
}

func stampDay(day *Day, now time.Time) {
	previous, _ := time.Parse(time.RFC3339, day.UpdatedAt)
	if !now.After(previous) {
		now = previous.Add(time.Nanosecond).In(now.Location())
	}
	day.UpdatedAt = now.Format(time.RFC3339Nano)
}

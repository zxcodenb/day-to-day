package journal

import (
	"fmt"
	"time"
)

// DemoState is kept entirely in memory, separate from the user's journal.
// The November and December patterns match the supplied screenshots.
func DemoState(now time.Time) State {
	state := DefaultState()
	today, _ := time.ParseInLocation(time.DateOnly, LogicalDate(now), now.Location())
	previousMonth := time.Date(today.Year(), today.Month()-1, 1, 9, 46, 0, 0, now.Location())
	pattern := []Feeling{Clear, Clear, Sunny, Cloudy, "", Clear, Sunny, Hazy, Clear, Cloudy, "", Rainy, Stormy, "", Hazy, Clear, Stormy, Stormy, Cloudy, "", "", Clear, Sunny, Clear, Hazy, Clear, "", Sunny, Clear, Cloudy}
	endings := map[int]Feeling{2: Cloudy, 7: Clear, 10: Rainy, 13: Rainy, 15: Clear, 18: Cloudy, 24: Sunny, 28: Hazy, 30: Clear}
	texts := []string{"给自己一点时间", "出门走走", "读几页书", "好好吃一顿饭", "整理房间", "和朋友见面"}
	icons := []string{"cup", "shoe", "book", "fork", "sparkle", "heart"}
	for i := 0; i < 31; i++ {
		date := previousMonth.AddDate(0, 0, i)
		if date.Month() != previousMonth.Month() || i >= len(pattern) || pattern[i] == "" {
			continue
		}
		day := newDay(date.Format(time.DateOnly), date)
		day.Feeling, day.Ending = pattern[i], endings[i+1]
		day.Items = []Item{{ID: fmt.Sprintf("demo-%s", day.Date), Text: texts[i%len(texts)], Sticker: icons[i%len(icons)], Kind: "intention", Done: true}}
		state.Days[day.Date] = day
	}
	currentPattern := []Feeling{Sunny, Clear, "", Hazy, Snowy, Clear, "", Stormy}
	for d := 1; d < today.Day(); d++ {
		f := currentPattern[(d-1)%len(currentPattern)]
		if f == "" {
			continue
		}
		date := time.Date(today.Year(), today.Month(), d, 9, 46, 0, 0, now.Location())
		day := newDay(date.Format(time.DateOnly), date)
		day.Feeling = f
		if d == 1 {
			day.Ending = Cloudy
		}
		day.Items = []Item{{ID: fmt.Sprintf("demo-%s", day.Date), Text: texts[d%len(texts)], Sticker: icons[d%len(icons)], Kind: "intention", Done: true}}
		state.Days[day.Date] = day
	}
	day := newDay(today.Format(time.DateOnly), time.Date(today.Year(), today.Month(), today.Day(), 9, 46, 0, 0, now.Location()))
	day.Feeling = Sunny
	day.Items = []Item{
		{ID: "demo-deck", Text: "做完幻灯片", Sticker: "laptop", Kind: "intention", Done: true},
		{ID: "demo-mom", Text: "给妈妈打电话", Sticker: "phone", Kind: "intention"},
		{ID: "demo-run", Text: "跑步", Sticker: "shoe", Kind: "intention"},
		{ID: "demo-gift", Text: "给丽娜的礼物", Sticker: "gift", Kind: "remember"},
		{ID: "demo-dentist", Text: "牙医", Sticker: "tooth", Kind: "remember", Time: "15:00", Reminder: true},
	}
	state.Days[day.Date] = day
	return state
}

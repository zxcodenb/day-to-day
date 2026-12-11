package journal

import "time"

const (
	clockLayout         = "15:04"
	defaultDayStart     = "04:00"
	defaultEveningStart = "21:00"
)

// LogicalDate returns the date using the default 04:00 cutoff.
func LogicalDate(now time.Time) string { return DayDate(now, defaultDayStart) }

// DayDate returns the date of the day that started at the given local cutoff.
// A repeated cutoff uses its first occurrence; a skipped one uses the first
// valid instant after the gap, so the journal never rolls backwards at DST.
func DayDate(now time.Time, dayStart string) string {
	minute := clockMinutes(dayStart)
	if minute < 0 {
		minute = clockMinutes(defaultDayStart)
	}
	y, m, d := now.Date()
	date := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
	if now.Before(wallTime(date, minute, now.Location())) {
		date = date.AddDate(0, 0, -1)
	}
	return date.Format(time.DateOnly)
}

func PreviousDate(date string) string {
	return parseDate(date).AddDate(0, 0, -1).Format(time.DateOnly)
}

func parseDate(date string) time.Time {
	t, _ := time.Parse(time.DateOnly, date)
	return t
}

func clockMinutes(clock string) int {
	if len(clock) != 5 || clock[2] != ':' || clock[0] < '0' || clock[0] > '2' ||
		clock[1] < '0' || clock[1] > '9' || clock[3] < '0' || clock[3] > '5' || clock[4] < '0' || clock[4] > '9' {
		return -1
	}
	hour := int(clock[0]-'0')*10 + int(clock[1]-'0')
	if hour >= 24 {
		return -1
	}
	return hour*60 + int(clock[3]-'0')*10 + int(clock[4]-'0')
}

// wallTime resolves a calendar date and clock reading into a real instant.
// time.Date can choose either side of a transition. Check the neighboring
// offset periods and take the earliest valid instant at or past the reading.
func wallTime(date time.Time, minute int, loc *time.Location) time.Time {
	y, m, d := date.Date()
	anchor := time.Date(y, m, d, minute/60, minute%60, 0, 0, loc)
	start, end := anchor.ZoneBounds()
	wall := date.Add(time.Duration(minute) * time.Minute)
	var best time.Time
	consider := func(inZone time.Time) {
		_, offset := inZone.Zone()
		lower, upper := inZone.ZoneBounds()
		candidate := wall.Add(-time.Duration(offset) * time.Second)
		if !lower.IsZero() && candidate.Before(lower) {
			candidate = lower
		}
		if (upper.IsZero() || candidate.Before(upper)) && (best.IsZero() || candidate.Before(best)) {
			best = candidate
		}
	}
	consider(anchor)
	if !start.IsZero() {
		consider(start.Add(-time.Nanosecond))
	}
	if !end.IsZero() {
		consider(end)
	}
	return best.In(loc)
}

// logicalTime converts a time in a journal day, which can run into the next
// civil date, to an instant before applying any elapsed-time offsets.
func logicalTime(date time.Time, minute, dayStart int, loc *time.Location) time.Time {
	if minute < dayStart {
		date = date.AddDate(0, 0, 1)
	}
	return wallTime(date, minute, loc)
}

func isEvening(now time.Time, date string, settings Settings) bool {
	return !now.Before(logicalTime(parseDate(date), clockMinutes(settings.EveningStart), clockMinutes(settings.DayStart), now.Location()))
}

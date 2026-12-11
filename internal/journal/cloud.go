package journal

import (
	"cmp"
	"errors"
	"fmt"
	"slices"
	"time"
)

const deleteAllDate = "*"

// CloudRecord holds a single day, its permanent tombstone, or the delete-all
// watermark (Date "*"). Preferences and notification history stay local.
type CloudRecord struct {
	Date       string    `json:"date"`
	ModifiedAt time.Time `json:"modifiedAt"`
	Day        *Day      `json:"day,omitempty"`
}

// DeleteDay permanently removes a recorded day from Before.
func (s *Store) DeleteDay(date string) (Snapshot, error) {
	if err := validDate(date); err != nil {
		return Snapshot{}, err
	}
	return s.transact(true, func(doc *document, now time.Time) (bool, error) {
		if date >= DayDate(now, doc.Settings.DayStart) {
			return false, errors.New("只能删除往日记录")
		}
		day := doc.Days[date]
		if day == nil {
			if !doc.Deleted[date].IsZero() {
				return false, nil
			}
			return false, errors.New("这一天没有记录")
		}
		modified, _ := time.Parse(time.RFC3339, day.UpdatedAt)
		if modified.After(now) {
			now = modified
		}
		doc.setDeletion(date, now)
		delete(doc.Days, date)
		return true, nil
	})
}

// DeleteAll removes all days, preserving preferences and the daily
// notification budget. The watermark includes all days already seen locally.
func (s *Store) DeleteAll() (Snapshot, error) {
	return s.transact(true, func(doc *document, now time.Time) (bool, error) {
		for _, day := range doc.Days {
			created, _ := time.Parse(time.RFC3339, day.CreatedAt)
			if created.After(now) {
				now = created
			}
		}
		changed := doc.setDeletion(deleteAllDate, now) || len(doc.Days) != 0
		clear(doc.Days)
		return changed, nil
	})
}

func (doc *document) setDeletion(date string, at time.Time) bool {
	if !at.After(doc.Deleted[date]) {
		return false
	}
	if doc.Deleted == nil {
		doc.Deleted = make(map[string]time.Time)
	}
	doc.Deleted[date] = at.UTC()
	return true
}

// CloudRecords returns the current in-memory set of journal records for sync.
func (s *Store) CloudRecords() []CloudRecord {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]CloudRecord, 0, len(s.doc.Days)+len(s.doc.Deleted))
	for date, day := range s.doc.Days {
		stamp, _ := time.Parse(time.RFC3339, day.UpdatedAt)
		out = append(out, CloudRecord{Date: date, ModifiedAt: stamp.UTC(), Day: copyDay(day, true)})
	}
	for date, stamp := range s.doc.Deleted {
		out = append(out, CloudRecord{Date: date, ModifiedAt: stamp})
	}
	slices.SortFunc(out, func(a, b CloudRecord) int { return cmp.Compare(a.Date, b.Date) })
	return out
}

// ApplyCloud merges whole days by modification instant, without interpreting an
// omitted day as a deletion. Equal live versions preserve the local copy.
// Explicit deletion wins over stale offline edits; only a genuinely new day
// can outlive a delete-all watermark.
func (s *Store) ApplyCloud(records []CloudRecord) (Snapshot, error) {
	for _, record := range records {
		if err := validateCloudRecord(record); err != nil {
			return Snapshot{}, fmt.Errorf("同步日记 %q：%w", record.Date, err)
		}
	}
	return s.transact(true, func(doc *document, _ time.Time) (bool, error) {
		changed, purgeAdvanced := false, false
		for _, record := range records {
			if record.Day != nil || !doc.setDeletion(record.Date, record.ModifiedAt) {
				continue
			}
			changed = true
			if record.Date == deleteAllDate {
				purgeAdvanced = true
			} else {
				delete(doc.Days, record.Date)
			}
		}
		watermark := doc.Deleted[deleteAllDate]
		if purgeAdvanced {
			for date, day := range doc.Days {
				modified, _ := time.Parse(time.RFC3339, day.UpdatedAt)
				if coveredByPurge(watermark, modified, day) {
					delete(doc.Days, date)
				}
			}
		}
		for _, record := range records {
			if record.Day == nil || !doc.Deleted[record.Date].IsZero() || coveredByPurge(watermark, record.ModifiedAt, record.Day) {
				continue
			}
			if local := doc.Days[record.Date]; local != nil {
				modified, _ := time.Parse(time.RFC3339, local.UpdatedAt)
				if !record.ModifiedAt.After(modified) {
					continue
				}
			}
			day := copyDay(record.Day, true)
			day.UpdatedAt = record.ModifiedAt.UTC().Format(time.RFC3339Nano)
			doc.Days[record.Date] = day
			changed = true
		}
		return changed, nil
	})
}

func coveredByPurge(watermark, modified time.Time, day *Day) bool {
	if watermark.IsZero() {
		return false
	}
	created, _ := time.Parse(time.RFC3339, day.CreatedAt)
	return !created.After(watermark) || !modified.After(watermark)
}

func validateCloudRecord(record CloudRecord) error {
	if record.ModifiedAt.IsZero() {
		return errors.New("修改时间不正确")
	}
	if record.Day != nil {
		if err := validateDay(record.Date, record.Day); err != nil {
			return err
		}
		created, _ := time.Parse(time.RFC3339, record.Day.CreatedAt)
		if record.ModifiedAt.Before(created) {
			return errors.New("修改时间早于创建时间")
		}
		return nil
	}
	if record.Date == deleteAllDate {
		return nil
	}
	return validDate(record.Date)
}

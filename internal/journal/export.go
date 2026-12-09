package journal

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
)

func (s *Store) Export(format string) (string, error) {
	state := s.Snapshot().State
	switch format {
	case "json":
		data, err := json.MarshalIndent(state, "", "  ")
		return string(data) + "\n", err
	case "md":
		var b strings.Builder
		b.WriteString("# Day to Day\n\n")
		dates := make([]string, 0, len(state.Days))
		for date := range state.Days {
			dates = append(dates, date)
		}
		slices.Sort(dates)
		for _, date := range dates {
			day := state.Days[date]
			fmt.Fprintf(&b, "## %s\n\n今天是%s。", date, FeelingNames[day.Feeling])
			if day.Ending != "" {
				fmt.Fprintf(&b, " 一天结束时是%s。", FeelingNames[day.Ending])
			}
			b.WriteString("\n\n")
			for _, kind := range []string{"intention", "remember"} {
				label := "打算"
				if kind == "remember" {
					label = "别忘了"
				}
				written := false
				for _, it := range day.Items {
					if it.Kind != kind {
						continue
					}
					if !written {
						fmt.Fprintf(&b, "### %s\n\n", label)
						written = true
					}
					check := " "
					if it.Done {
						check = "x"
					}
					fmt.Fprintf(&b, "- [%s] %s", check, strings.ReplaceAll(it.Text, "\n", " "))
					if it.Time != "" {
						fmt.Fprintf(&b, " %s", it.Time)
					}
					b.WriteByte('\n')
				}
				if written {
					b.WriteByte('\n')
				}
			}
			if day.Note != "" {
				fmt.Fprintf(&b, "%s\n\n", day.Note)
			}
			for _, r := range day.Reflections {
				fmt.Fprintf(&b, "### 回顾 · %s\n\n%s\n\n", r.CreatedAt[:10], r.Text)
			}
		}
		return b.String(), nil
	default:
		return "", fmt.Errorf("不支持的导出格式")
	}
}

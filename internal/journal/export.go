package journal

import (
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"strings"
)

func (s *Store) Export(format string) (string, error) {
	if format != "json" && format != "md" {
		return "", fmt.Errorf("不支持的导出格式")
	}
	snapshot, err := s.Reload()
	if err != nil {
		return "", err
	}
	if format == "json" {
		data, err := json.MarshalIndent(snapshot.State, "", "  ")
		if err != nil {
			return "", err
		}
		return string(data) + "\n", nil
	}
	var b strings.Builder
	b.WriteString("# Day to Day\n\n")
	for _, date := range slices.Sorted(maps.Keys(snapshot.Days)) {
		day := snapshot.Days[date]
		fmt.Fprintf(&b, "## %s\n\n", date)
		if day.Feeling == "" {
			b.WriteString("那天没有记录心情")
		} else {
			fmt.Fprintf(&b, "那天心情是%s", FeelingNames[day.Feeling])
		}
		writeItems(&b, day.Items, "intention", "原本打算")
		writeItems(&b, day.Items, "remember", "别忘了")
		if day.Ending != "" {
			fmt.Fprintf(&b, "；一天结束时是%s", FeelingNames[day.Ending])
		}
		if day.Note != "" {
			fmt.Fprintf(&b, "；备注：“%s”", inlineText(day.Note))
		}
		for _, r := range day.Reflections {
			fmt.Fprintf(&b, "；回顾（%s）：“%s”", r.CreatedAt[:10], inlineText(r.Text))
		}
		b.WriteString("。\n\n")
	}
	return b.String(), nil
}

func writeItems(b *strings.Builder, items []Item, kind, label string) {
	first := true
	for _, item := range items {
		if item.Kind != kind {
			continue
		}
		if first {
			fmt.Fprintf(b, "；%s：", label)
			first = false
		} else {
			b.WriteString("、")
		}
		if item.Done {
			b.WriteString("~~")
		}
		b.WriteString(inlineText(item.Text))
		if item.Time != "" {
			fmt.Fprintf(b, " %s", item.Time)
		}
		if item.Done {
			b.WriteString("~~")
		}
	}
}

var markdownInline = strings.NewReplacer(
	`\`, `\\`, "`", "\\`", "*", `\*`, "_", `\_`, "[", `\[`, "]", `\]`, "~", `\~`, "<", `\<`, "&", `\&`,
)

func inlineText(text string) string {
	return markdownInline.Replace(strings.Join(strings.Fields(text), " "))
}

// Command demo-data writes the isolated screenshot fixture for browser previews.
package main

import (
	"encoding/json"
	"log"
	"os"
	"time"

	"daytoday/internal/journal"
)

func main() {
	now := time.Date(2026, 12, 9, 14, 19, 0, 0, time.FixedZone("CST", 8*60*60))
	s, err := journal.Open("", func() time.Time { return now }, true)
	if err != nil {
		log.Fatal(err)
	}
	data, err := json.MarshalIndent(s.Snapshot(), "", "  ")
	if err != nil {
		log.Fatal(err)
	}
	if err := os.WriteFile("frontend/assets/demo.json", append(data, '\n'), 0644); err != nil {
		log.Fatal(err)
	}
}

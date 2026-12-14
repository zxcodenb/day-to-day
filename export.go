package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"

	"daytoday/internal/iossystem"
	"github.com/egoist/mygo"
)

// Keep the only staging copy private until the picker completes or is canceled.
func (j *Journal) saveCopy(demo bool, name string, content []byte) (string, error) {
	choice, err := mygo.Dialog.Message(mygo.MessageOptions{
		Title:   "保存到哪里？",
		Message: "本机副本保存在「文件」的 Day to Day 文件夹。导出的文件不受日记锁保护。",
		Buttons: []string{"存到本机", "选择其他位置", "取消"}, CancelButton: 2,
	})
	if err != nil || choice.Button == 2 {
		return "", err
	}
	// The app may have been locked while the destination prompt was open.
	if _, err := j.openForUser(demo); err != nil {
		return "", err
	}
	dir, err := os.MkdirTemp("", "daytoday-export-*")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(dir)
	file := filepath.Join(dir, name)
	if err := os.WriteFile(file, content, 0600); err != nil {
		return "", err
	}
	var destination string
	if choice.Button == 0 {
		if err := iosystem.Call(context.Background(), "documentsDirectory", nil, &destination); err != nil {
			return "", err
		}
		created, err := publishExport(file, destination)
		if err != nil {
			return "", fmt.Errorf("无法保存到本机：%w", err)
		}
		return "「文件」→ Day to Day → " + created, nil
	}
	err = iosystem.Call(context.Background(), "exportFile", map[string]string{"path": file}, &destination)
	return destination, err
}

// The staging file and Documents live in the same app sandbox. Publishing a
// hard link makes the complete file visible without ever replacing an old copy.
func publishExport(file, documents string) (string, error) {
	name := filepath.Base(file)
	ext := filepath.Ext(name)
	stem := name[:len(name)-len(ext)]
	for index := 2; ; index++ {
		err := os.Link(file, filepath.Join(documents, name))
		if err == nil {
			return name, nil
		}
		if !errors.Is(err, os.ErrExist) {
			return "", err
		}
		name = fmt.Sprintf("%s (%d)%s", stem, index, ext)
	}
}

// Called once on iOS launch, before any export can start. Older MyGo pickers
// made a second copy in a UUID directory, including when the user canceled.
func clearStagedExports(root string) {
	stage := regexp.MustCompile(`^(daytoday-export-[0-9]+|[A-F0-9]{8}-(?:[A-F0-9]{4}-){3}[A-F0-9]{12})$`)
	export := regexp.MustCompile(`^day-to-day-(?:[0-9]{4}-[0-9]{2}-[0-9]{2}\.(?:md|json)|sky-[0-9]{4}-[0-9]{2}\.png)$`)
	entries, _ := os.ReadDir(root)
	for _, entry := range entries {
		if !entry.IsDir() || !stage.MatchString(entry.Name()) {
			continue
		}
		dir := filepath.Join(root, entry.Name())
		files, _ := os.ReadDir(dir)
		for _, file := range files {
			if file.Type().IsRegular() && export.MatchString(file.Name()) {
				if os.Remove(filepath.Join(dir, file.Name())) == nil && len(files) == 1 {
					_ = os.Remove(dir)
				}
			}
		}
	}
}

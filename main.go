package main

import (
	"embed"
	"io/fs"
	"log"
	"os"
	"slices"

	"github.com/egoist/mygo"
)

//go:embed all:frontend
var frontend embed.FS

func main() {
	mygo.App.SetName("Day to Day")
	if os.Getenv("DAYTODAY_DATA_DIR") != "" {
		mygo.App.SetPath(mygo.PathUserData, os.Getenv("DAYTODAY_DATA_DIR"))
	}
	web, err := fs.Sub(frontend, "frontend")
	if err != nil {
		log.Fatal(err)
	}
	mygo.SetFrontend(web)
	service := &Journal{}
	mygo.Bind(service)
	demo := slices.Contains(os.Args[1:], "--demo")
	openWindow := func() {
		url := "/"
		if demo {
			url = "/?demo=1"
		}
		mygo.NewWindow(mygo.WindowOptions{
			Title: "Day to Day", URL: url,
			Width: 393, Height: 852, UseContentSize: true,
			MinWidth: 340, MinHeight: 600,
			TitleBarStyle: mygo.TitleBarHidden, TitleBarHeight: 32,
			BackgroundColor: "#FBF7F0",
		})
	}
	mygo.App.WhenReady(func() {
		mygo.App.SetMenu(mygo.NewMenu([]*mygo.MenuItem{
			{Role: mygo.RoleAppMenu},
			{Role: mygo.RoleEditMenu},
			{Role: mygo.RoleWindowMenu},
		}))
		openWindow()
		go service.reminders()
	})
	mygo.App.OnWindowAllClosed(func() {})
	mygo.App.OnActivate(func(visible bool) {
		if !visible {
			openWindow()
		}
	})
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}

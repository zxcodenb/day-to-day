package main

import (
	"context"
	"embed"
	"io/fs"
	"log"
	"os"
	"slices"
	"strconv"
	"sync/atomic"
	"time"

	"github.com/egoist/mygo"
)

//go:embed all:frontend
var frontend embed.FS

func main() {
	if isIOS {
		clearStagedExports(os.TempDir())
	}
	mygo.App.SetName("Day to Day")
	if os.Getenv("DAYTODAY_DATA_DIR") != "" {
		mygo.App.SetPath(mygo.PathUserData, os.Getenv("DAYTODAY_DATA_DIR"))
	}
	web, err := fs.Sub(frontend, "frontend")
	if err != nil {
		log.Fatal(err)
	}
	mygo.SetFrontend(web)
	service := &Journal{nativeWork: make(chan struct{}, 1), cloudWork: make(chan struct{}, 1)}
	service.needsVisit.Store(true)
	mygo.Bind(service)
	var window atomic.Pointer[mygo.Window]
	dispatch := func(event string) {
		w := window.Load()
		if w == nil || (event == "daytoday-background" && !service.inBackground.Load()) {
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_, _ = w.Page().EvalContext(ctx, "window.dispatchEvent(new Event("+strconv.Quote(event)+"))")
	}
	service.journalChanged = func() { dispatch("daytoday-journal-changed") }
	demo := slices.Contains(os.Args[1:], "--demo")
	openWindow := func() {
		url := "/"
		if demo {
			url = "/?demo=1"
		}
		window.Store(mygo.NewWindow(mygo.WindowOptions{
			Title: "Day to Day", URL: url,
			Width: 393, Height: 852, UseContentSize: true,
			MinWidth: 340, MinHeight: 600,
			TitleBarStyle: mygo.TitleBarHidden, TitleBarHeight: 32,
			BackgroundColor: "#FBF7F0",
		}))
	}
	mygo.App.WhenReady(func() {
		mygo.App.SetMenu(mygo.NewMenu([]*mygo.MenuItem{
			{Role: mygo.RoleAppMenu},
			{Role: mygo.RoleEditMenu},
			{Role: mygo.RoleWindowMenu},
		}))
		openWindow()
		if isIOS {
			go service.ConfigureWebView(context.Background())
			go service.maintainNative()
			go service.maintainCloud()
		} else {
			go service.desktopReminders()
		}
	})
	if isIOS {
		mygo.Power.OnSuspend(func() {
			service.inBackground.Store(true)
			service.needsVisit.Store(true)
			go dispatch("daytoday-background")
		})
		mygo.Power.OnResume(func() {
			service.inBackground.Store(false)
			service.scheduleNativeWork()
			service.scheduleCloudWork()
			go dispatch("daytoday-foreground")
		})
	}
	mygo.App.OnOpenURL(func(raw string) {
		if raw == "daytoday://today" || raw == "daytoday://today/" {
			go dispatch("daytoday-show-today")
		}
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

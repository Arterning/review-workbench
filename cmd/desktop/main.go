package main

import (
	"context"
	_ "embed"
	"log"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"go-quick/internal/appserver"
)

//go:embed icon.png
var appIcon []byte

func main() {
	backend, err := appserver.Start("127.0.0.1:17890")
	if err != nil {
		log.Fatal(err)
	}
	defer shutdownBackend(backend)

	app := application.New(application.Options{
		Name:        "Review Workbench",
		Icon:        appIcon,
		Description: "A reusable Go HTTP and Wails application starter",
		OnShutdown:  func() { shutdownBackend(backend) },
	})
	window := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:      "main-window",
		Title:     "Review Workbench",
		URL:       backend.URL,
		Width:     1280,
		Height:    820,
		MinWidth:  900,
		MinHeight: 620,
	})
	window.Center()
	window.Show()
	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}

func shutdownBackend(backend *appserver.Server) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := backend.Close(ctx); err != nil {
		log.Printf("shutdown local API: %v", err)
	}
}

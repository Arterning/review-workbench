package appserver

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"go-quick/internal/api"
	"go-quick/internal/database"
	"go-quick/internal/webui"
	"gorm.io/gorm"
)

type Server struct {
	URL          string
	DatabasePath string
	server       *http.Server
	Errors       chan error
	db           *gorm.DB
	closeOnce    sync.Once
	closeErr     error
	cancel       context.CancelFunc
}

func Start(address string) (*Server, error) {
	db, dbPath, err := database.Open()
	if err != nil {
		return nil, err
	}
	listener, err := net.Listen("tcp", address)
	if err != nil {
		closeDB(db)
		return nil, fmt.Errorf("listen on %s: %w", address, err)
	}
	server, err := serve(listener, db, dbPath)
	if err != nil {
		closeDB(db)
	}
	return server, err
}

func StartEphemeral() (*Server, error) {
	return Start("127.0.0.1:0")
}

func serve(listener net.Listener, db *gorm.DB, dbPath string) (*Server, error) {
	origins := strings.Split(os.Getenv("GO_QUICK_CORS_ORIGINS"), ",")
	apiHandler := api.WithCORS(api.NewHandler(db), origins)
	handler, err := webui.NewHandler(apiHandler)
	if err != nil {
		_ = listener.Close()
		return nil, err
	}
	work, err := api.Workbench(db, listener.Addr().String())
	if err != nil {
		listener.Close()
		return nil, err
	}
	routes := http.NewServeMux()
	routes.Handle("/api/work/", work)
	routes.Handle("/mcp", work)
	routes.Handle("/", handler)
	serverContext, cancel := context.WithCancel(context.Background())
	httpServer := &http.Server{Handler: routes, ReadHeaderTimeout: 5 * time.Second, BaseContext: func(net.Listener) context.Context { return serverContext }}
	server := &Server{
		URL:          "http://" + listener.Addr().String(),
		DatabasePath: dbPath,
		server:       httpServer,
		Errors:       make(chan error, 1),
		db:           db,
		cancel:       cancel,
	}
	go func() {
		server.Errors <- httpServer.Serve(listener)
		close(server.Errors)
	}()
	return server, nil
}

func (s *Server) Close(ctx context.Context) error {
	s.closeOnce.Do(func() {
		s.cancel()
		s.closeErr = s.server.Shutdown(ctx)
		if err := closeDB(s.db); s.closeErr == nil {
			s.closeErr = err
		}
	})
	return s.closeErr
}

func closeDB(db *gorm.DB) error {
	sqlDB, err := db.DB()
	if err != nil {
		return err
	}
	return sqlDB.Close()
}

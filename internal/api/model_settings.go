package api

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

type AIModelSettings struct {
	ID      uint   `json:"-"`
	BaseURL string `json:"baseURL"`
	Model   string `json:"model"`
	APIKey  string `json:"apiKey"`
}

func modelSettingsRoutes(mux *http.ServeMux, db *gorm.DB) {
	// Database errors involving credentials must not print SQL parameters.
	db = db.Session(&gorm.Session{Logger: logger.Default.LogMode(logger.Silent)})
	mux.HandleFunc("POST /api/work/model-settings/test", func(w http.ResponseWriter, r *http.Request) {
		var settings AIModelSettings
		if !decodeJSON(w, r, &settings) {
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
		defer cancel()
		messages := []modelMessage{{Role: "user", Content: "Call list_files with no arguments to test tool calling. If tools are unavailable, reply OK."}}
		answer, err := modelRequest(ctx, settings, messages, repositoryTools, false, func(string) {})
		if err == nil && len(answer.ToolCalls) > 0 {
			writeJSON(w, 200, map[string]any{"tools": true})
			return
		}
		if err == nil {
			writeJSON(w, 200, map[string]any{"tools": false})
			return
		}
		_, err = modelRequest(ctx, settings, []modelMessage{{Role: "user", Content: "Reply OK."}}, nil, false, func(string) {})
		if err != nil {
			http.Error(w, err.Error(), 400)
			return
		}
		writeJSON(w, 200, map[string]any{"tools": false})
	})
	mux.HandleFunc("GET /api/work/model-settings", func(w http.ResponseWriter, r *http.Request) {
		settings := AIModelSettings{ID: 1}
		if err := db.FirstOrInit(&settings, 1).Error; err != nil {
			http.Error(w, "读取模型配置失败", 500)
			return
		}
		writeJSON(w, 200, settings)
	})
	mux.HandleFunc("PUT /api/work/model-settings", func(w http.ResponseWriter, r *http.Request) {
		var settings AIModelSettings
		if !decodeJSON(w, r, &settings) {
			return
		}
		settings.BaseURL = strings.TrimRight(strings.TrimSpace(settings.BaseURL), "/")
		settings.Model = strings.TrimSpace(settings.Model)
		settings.APIKey = strings.TrimSpace(settings.APIKey)
		if settings.BaseURL != "" || settings.Model != "" || settings.APIKey != "" {
			u, err := url.Parse(settings.BaseURL)
			if err != nil || u.Hostname() == "" || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
				http.Error(w, "请输入有效的 HTTP 或 HTTPS API 基础地址", 400)
				return
			}
			if settings.Model == "" {
				http.Error(w, "请输入模型名称", 400)
				return
			}
		}
		settings.ID = 1
		if err := db.Save(&settings).Error; err != nil {
			http.Error(w, "保存模型配置失败", 500)
			return
		}
		writeJSON(w, 200, settings)
	})
}

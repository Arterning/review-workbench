# Review Workbench

[使用说明与 MCP 配置](WORKBENCH.md)

## Original starter notes


Go Quick is a small starter for applications that share one Go HTTP API and React frontend across two runtimes:

- A Wails desktop application starts the Go server on an available loopback port and opens its embedded frontend.
- A browser deployment runs the same Go HTTP server and serves the built frontend, or hosts the frontend separately and proxies `/api` to Go.

The repository contains framework plumbing plus a small system-settings example. The settings page demonstrates a complete frontend-to-SQLite data flow; add product behavior in your application after copying or forking this starter.

## Development

Requirements: Go, Node.js, pnpm, and the platform prerequisites for Wails when building desktop binaries.

Run `dev.bat` on Windows. It starts the Go API at `127.0.0.1:34115` and Vite at `127.0.0.1:5173`. Vite proxies `/api` to the Go server. To change the API port, set the matching target in Vite's `GO_QUICK_API_URL` environment variable and the Go process's `GO_QUICK_ADDR` variable.

Run the API and embedded web server directly with:

```sh
go run ./cmd/server
```

The server listens on `127.0.0.1:34115` by default. Set `GO_QUICK_ADDR` to change the address; for example, use `0.0.0.0:8080` when the server must accept connections from other machines. Set `GO_QUICK_DB` to choose the SQLite file path; by default it uses the operating system's user config directory under `go-quick/go-quick.db`. Build the frontend first if you want the server to serve the real UI rather than the checked-in placeholder page.

## Build

On Windows, run:

```powershell
./build.ps1
```

The script builds the frontend, copies it into the Go embed directory, then creates `dist/go-quick.exe` (Wails desktop) and `dist/go-quick-server.exe` (HTTP server with embedded frontend).

On Linux, install Go, Node.js, and pnpm. The Wails desktop build also requires a C compiler, `pkg-config`, and the GTK 4, WebKitGTK 6.0, and libsoup 3 development packages. On Ubuntu 24.04 LTS, install the system dependencies with the following commands.

```sh
sudo apt update
sudo apt install build-essential pkg-config libgtk-4-dev libwebkitgtk-6.0-dev libsoup-3.0-dev
```

Run `./build.sh` from the repository root. The script installs frontend dependencies using the lockfile and produces `dist/go-quick` (desktop) and `dist/go-quick-server` (HTTP server).

If the desktop app exits on Ubuntu GNOME with a GSettings error about `org.gnome.settings-daemon.plugins.xsettings` and `antialiasing`, launch it from a terminal inside the GNOME session and try reading the desktop settings through the portal.

```sh
env -u GSETTINGS_SCHEMA_DIR GTK_USE_PORTAL=1 ./dist/go-quick
```

You can check that the session exposes the font setting through the portal with this command.

```sh
busctl --user call org.freedesktop.portal.Desktop /org/freedesktop/portal/desktop org.freedesktop.portal.Settings Read ss org.gnome.desktop.interface font-antialiasing
```

If the schema error persists and XWayland is available, try the X11 backend for this launch with `GDK_BACKEND=x11 ./dist/go-quick`.

## HTTP API

The starter exposes `GET /api/health` and CRUD-style endpoints for the system configuration table: `GET /api/settings`, `POST /api/settings` (insert or update by key), and `DELETE /api/settings/{key}`. GORM automatically migrates the `app_settings` table at startup. SQLite uses `github.com/glebarez/sqlite`, a pure-Go driver that does not require CGO. Add application endpoints under `internal/api`; keep the UI independent of the runtime by calling HTTP endpoints instead of Wails-bound methods.

The frontend uses same-origin `/api` requests by default. Set `VITE_API_BASE_URL` at frontend build time when the API is hosted on a separate origin, and configure `GO_QUICK_CORS_ORIGINS` on the Go server as a comma-separated allowlist of frontend origins. In a same-origin B/S deployment, route `/api` to Go with the web server or reverse proxy; CORS is not needed in that setup.

## Layout

```text
cmd/
  desktop/       Wails entry point; starts Go on an ephemeral loopback port
  server/        Standalone HTTP entry point
internal/
  api/           HTTP routes and CORS configuration
  appserver/     Listener lifecycle and API + frontend wiring
  database/      SQLite connection and GORM auto-migration
  model/         Shared persistence models, including app settings
  webui/         Embedded frontend and SPA fallback
web/             React + TypeScript + Vite frontend with home and settings pages
```

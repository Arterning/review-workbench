@echo off
setlocal
cd /d "%~dp0"
start "Review Workbench API" cmd /k "set GO_QUICK_ADDR=127.0.0.1:34115&& go run ./cmd/server"
cd web
pnpm dev -- --host 127.0.0.1 --port 5173 --open

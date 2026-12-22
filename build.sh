#!/usr/bin/env bash
set -euo pipefail

root_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
web_dir="$root_dir/web"
embedded_dir="$root_dir/internal/webui/dist"
output_dir="$root_dir/dist"

for tool in go node pnpm; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        printf 'Required command not found: %s\n' "$tool" >&2
        exit 1
    fi
done

(
    cd -- "$web_dir"
    pnpm install --frozen-lockfile
    pnpm build
)

test -f "$web_dir/dist/index.html"
mkdir -p -- "$embedded_dir" "$output_dir"
find "$embedded_dir" -mindepth 1 -maxdepth 1 ! -name placeholder.html -exec rm -rf -- {} +
cp -a -- "$web_dir/dist/." "$embedded_dir/"

cd -- "$root_dir"
go build -trimpath -o "$output_dir/review-workbench-server" ./cmd/server
go build -trimpath -o "$output_dir/review-workbench" ./cmd/desktop

printf 'Built desktop and HTTP server binaries in %s\n' "$output_dir"

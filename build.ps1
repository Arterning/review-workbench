$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$webDir = Join-Path $root "web"
$embeddedDir = Join-Path $root "internal\webui\dist"
$outputDir = Join-Path $root "dist"

Push-Location $webDir
try {
    pnpm.cmd build
    if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }
} finally {
    Pop-Location
}

New-Item -ItemType Directory -Path $embeddedDir -Force | Out-Null
Get-ChildItem -LiteralPath $embeddedDir -Force | Where-Object Name -ne "placeholder.html" | Remove-Item -Recurse -Force
Copy-Item -Path (Join-Path $webDir "dist\*") -Destination $embeddedDir -Recurse -Force

New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
Push-Location $root
try {
    go build -trimpath -ldflags "-H windowsgui" -o (Join-Path $outputDir "review-workbench.exe") ./cmd/desktop
    if ($LASTEXITCODE -ne 0) { throw "Desktop build failed." }
    go build -trimpath -o (Join-Path $outputDir "review-workbench-server.exe") ./cmd/server
    if ($LASTEXITCODE -ne 0) { throw "Server build failed." }
} finally {
    Pop-Location
}
Write-Host "Built desktop and HTTP server binaries in $outputDir"

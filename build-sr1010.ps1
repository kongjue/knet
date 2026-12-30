# Build the base with the embedded recovery page.
$ErrorActionPreference = "Stop"

# The product version is written here and nowhere else.
$ProductVersion = "0.8.3-beta.1"
# Compatibility version, follows upstream: plugins' min_host_version refers to it.
$BaseVersion = "2.3.7"
# Orders builds of one product version, so it must only ever grow.
$BuildNumber = [DateTime]::UtcNow.ToString("yyyyMMddHHmm", [Globalization.CultureInfo]::InvariantCulture)
if ("$ProductVersion $BaseVersion" -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)? \d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') { throw "Bad version: $ProductVersion / $BaseVersion" }

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$GoCmd = Get-Command go -ErrorAction SilentlyContinue
if (-not $GoCmd) {
  Write-Host "`n[WARN] Go toolchain not found in PATH." -ForegroundColor Yellow
  Write-Host "Install Go 1.26.0+ (toolchain go1.26.12) from https://go.dev/dl/ and re-run this script for Nebula MAX."
  exit 0
}

Write-Host "`n=== Cross-compiling zteplus for linux/arm64 (SR1010) ==="
$OutDir = Join-Path $Root "dist-sr1010"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$OutBin = Join-Path $OutDir "zteplus"

Push-Location (Join-Path $Root "src\zteplus")
$env:GOOS = "linux"
$env:GOARCH = "arm64"
$env:CGO_ENABLED = "0"
$LdFlags = "-s -w -X main.buildVersion=$BaseVersion -X zteplus/internal/model.ProductStamp=KNET-BUILD:$ProductVersion+$BuildNumber@$BaseVersion;"
# Public half of our own release key (base64). It also marks our own .kpkg files as trusted.
$ReleaseKey = $env:HOMELAB_RELEASE_PUBKEY
if (-not $ReleaseKey) { $ReleaseKey = (Get-Content (Join-Path $Root "release.pub") -Raw).Trim() }
$LdFlags += " -X zteplus/internal/app.HomelabReleasePublicKey=$ReleaseKey"
go build -trimpath -ldflags="$LdFlags" -o $OutBin .
$BuildExit = $LASTEXITCODE
Pop-Location
if ($BuildExit -ne 0) { throw "go build failed" }

$sizeMB = [math]::Round((Get-Item $OutBin).Length / 1MB, 2)
Write-Host "`nDone! KNet Console $ProductVersion+$BuildNumber (base $BaseVersion): $OutBin ($sizeMB MB)" -ForegroundColor Green
Write-Host "XZ compression: xz -9e --check=crc32 -k `"$OutBin`""

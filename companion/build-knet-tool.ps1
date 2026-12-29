# Build KNet Tool (KNet 工具箱) for Windows, macOS (Apple Silicon) and Linux.
#
# Output: <repo>/dist/knet-tool/ (ignored by git via /dist/), with
#   KNet-Tool-windows-amd64.exe, KNet-Tool-darwin-arm64, KNet-Tool-linux-amd64
#   and SHA256SUMS.
#
# Release key: KNET_RELEASE_PUBKEY, else HOMELAB_RELEASE_PUBKEY, else <repo>/release.pub
# (public key only; this script never reads or creates a private key).
#
# Online install / update check / self-update stay OFF unless our own release
# source is injected. Optional variables (all must point at our own releases):
#   KNET_MANIFEST_URL   e.g. https://github.com/kongjue/knet/releases/latest/download/manifest.json
#   KNET_CDN_BASE       our own CDN base (optional)
#   KNET_RELEASE_PAGE   release page shown in the UI (optional; derived from the manifest URL)
#   KNET_MIRRORS        comma separated mirror prefixes (optional)
# Android and iOS are not built here (see scripts/build-android.sh / build-ios.sh).
param(
  [string]$Version = "2.3.7"
)
$ErrorActionPreference = "Stop"

if ($Version -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') { throw "Bad version: $Version" }

$Companion = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = Split-Path -Parent $Companion
$GoCmd = Get-Command go -ErrorAction SilentlyContinue
if (-not $GoCmd) {
  $Fallback = "C:\Program Files\Go\bin\go.exe"
  if (Test-Path $Fallback) { $GoCmd = Get-Item $Fallback } else { throw "Go toolchain not found in PATH" }
}
$Go = $GoCmd.Source
if (-not $Go) { $Go = $GoCmd.FullName }

$ReleaseKey = $env:KNET_RELEASE_PUBKEY
if (-not $ReleaseKey) { $ReleaseKey = $env:HOMELAB_RELEASE_PUBKEY }
if (-not $ReleaseKey) { $ReleaseKey = (Get-Content (Join-Path $Root "release.pub") -Raw).Trim() }
if ($ReleaseKey -notmatch '^[A-Za-z0-9+/]{43}=$') { throw "Release public key must be a base64 Ed25519 public key" }

# Refuse to bake in any upstream (non-KNet) download source.
$Banned = @(("miohalationm/" + "zteplus"), ("zteplus" + ".org"), ("gh-" + "proxy."))
foreach ($name in "KNET_MANIFEST_URL", "KNET_CDN_BASE", "KNET_RELEASE_PAGE", "KNET_MIRRORS") {
  $val = [Environment]::GetEnvironmentVariable($name)
  if (-not $val) { continue }
  foreach ($b in $Banned) {
    if ($val.ToLowerInvariant().Contains($b)) { throw "$name points at an upstream source ($b); only our own release source is allowed" }
  }
  if ($val -match '\s') { throw "$name must not contain spaces" }
}

$Pkg = "zteplus-companion/core/workflow"
$LdFlags = "-s -w -X main.buildVersion=$Version -X $Pkg.BuiltinReleasePublicKey=$ReleaseKey"
if ($env:KNET_MANIFEST_URL) { $LdFlags += " -X $Pkg.DefaultManifestURL=$($env:KNET_MANIFEST_URL)" }
if ($env:KNET_CDN_BASE) { $LdFlags += " -X $Pkg.DefaultOfficialCDNBase=$($env:KNET_CDN_BASE)" }
if ($env:KNET_RELEASE_PAGE) { $LdFlags += " -X $Pkg.DefaultReleasePageURL=$($env:KNET_RELEASE_PAGE)" }
if ($env:KNET_MIRRORS) { $LdFlags += " -X $Pkg.DefaultMirrorPrefixes=$($env:KNET_MIRRORS)" }

$OutDir = Join-Path $Root "dist\knet-tool"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$Targets = @(
  @{ GOOS = "windows"; GOARCH = "amd64"; Name = "KNet-Tool-windows-amd64.exe" },
  @{ GOOS = "darwin"; GOARCH = "arm64"; Name = "KNet-Tool-darwin-arm64" },
  @{ GOOS = "linux"; GOARCH = "amd64"; Name = "KNet-Tool-linux-amd64" }
)

$saved = @{ GOOS = $env:GOOS; GOARCH = $env:GOARCH; CGO_ENABLED = $env:CGO_ENABLED }
Push-Location $Companion
try {
  foreach ($t in $Targets) {
    $env:GOOS = $t.GOOS
    $env:GOARCH = $t.GOARCH
    $env:CGO_ENABLED = "0"
    $out = Join-Path $OutDir $t.Name
    Write-Host "=== $($t.GOOS)/$($t.GOARCH) -> $($t.Name)"
    & $Go build -trimpath -ldflags="$LdFlags" -o $out ./cmd/zteplus-tool
    if ($LASTEXITCODE -ne 0) { throw "go build failed for $($t.GOOS)/$($t.GOARCH)" }
  }
} finally {
  Pop-Location
  $env:GOOS = $saved.GOOS
  $env:GOARCH = $saved.GOARCH
  $env:CGO_ENABLED = $saved.CGO_ENABLED
}

$lines = foreach ($t in $Targets) {
  $h = (Get-FileHash -Algorithm SHA256 (Join-Path $OutDir $t.Name)).Hash.ToLowerInvariant()
  "$h  $($t.Name)"
}
$sums = Join-Path $OutDir "SHA256SUMS"
[IO.File]::WriteAllText($sums, (($lines -join "`n") + "`n"), (New-Object Text.UTF8Encoding $false))

$online = if ($env:KNET_MANIFEST_URL) { "on ($($env:KNET_MANIFEST_URL))" } else { "off (在线更新尚未开放，请使用本地安装包)" }
Write-Host "`nKNet Tool $Version built into $OutDir" -ForegroundColor Green
Write-Host "Online install / update: $online"
Get-Content $sums

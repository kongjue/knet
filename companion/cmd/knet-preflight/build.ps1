$ErrorActionPreference = 'Stop'
$env:GOPROXY = 'off'
$env:CGO_ENABLED = '0'
Push-Location $PSScriptRoot
try {
    foreach ($platform in 'windows-amd64','darwin-arm64','darwin-amd64','linux-amd64','linux-arm64') {
        $env:GOOS,$env:GOARCH = $platform.Split('-')
        $name = "knet-preflight-0.8.0-$platform"
        $flags = '-s -w'
        if ($env:GOOS -eq 'windows') { $name += '.exe'; $flags += ' -H windowsgui' }
        $out = Join-Path ([IO.Path]::GetTempPath()) $name
        go build -trimpath -ldflags $flags -o $out .
        if ($LASTEXITCODE) { throw "Build failed for $platform" }
        Get-Item $out | Select-Object FullName,Length
    }
} finally { Pop-Location }

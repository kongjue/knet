#!/usr/bin/env bash
# macOS host integration only. No SDK/device, signing, router or external network.
set -euo pipefail
cd "$(dirname "$0")/../.."
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
GOPROXY=off GOTOOLCHAIN=local CGO_ENABLED=1 go build -buildmode=c-archive -o "$out/libztepluscore.a" ./cmd/zteplus-ios-core
swiftc -parse-as-library -I ios/Headers \
  ios/Sources/CoreBridge.swift \
  ios/Packages/ZTEPlusToolCore/Sources/ZTEPlusToolCore/NavigationPolicy.swift \
  ios/offline/BridgeCheck.swift "$out/libztepluscore.a" \
  -framework Security -framework CoreFoundation -framework SystemConfiguration -lresolv \
  -o "$out/bridge-check"
"$out/bridge-check" "$out"

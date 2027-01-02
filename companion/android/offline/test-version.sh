#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
unset ANDROID_VERSION_CODE ANDROID_PREVIOUS_VERSION_CODE
"${JAVA_HOME:+$JAVA_HOME/bin/}javac" -d "$out" android/buildSrc/src/main/java/knet/AndroidVersion.java android/offline/AndroidVersionTest.java
"${JAVA_HOME:+$JAVA_HOME/bin/}java" -cp "$out" AndroidVersionTest
test "$(bash scripts/build-android.sh --print-version-code v0.8.4-beta.2)" = 904302
test "$(ANDROID_PREVIOUS_VERSION_CODE=904302 bash scripts/build-android.sh --print-version-code 0.8.4-beta.3)" = 904303
if ANDROID_PREVIOUS_VERSION_CODE=904303 bash scripts/build-android.sh --print-version-code 0.8.4-beta.3 >"$out/result" 2>&1; then
    echo "Accepted a reused versionCode" >&2
    exit 1
fi
grep -q 'must exceed' "$out/result"
echo 'PASS: Android build entry point'

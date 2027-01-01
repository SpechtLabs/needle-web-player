#!/usr/bin/env bash
# Builds the plugin for Navidrome: a zip with the manifest and the WebAssembly in it.
set -euo pipefail
cd "$(dirname "$0")/../plugin"
mkdir -p dist
rm -f dist/needle.ndp
GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 go build -buildmode=c-shared -trimpath -ldflags='-s -w' -o dist/plugin.wasm .
# Always the same time, so the same source makes the same file.
touch -t 202001010000 dist/plugin.wasm
cp manifest.json dist/manifest.json
touch -t 202001010000 dist/manifest.json
(cd dist && zip -qX needle.ndp manifest.json plugin.wasm && rm plugin.wasm manifest.json)

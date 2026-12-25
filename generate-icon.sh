#!/bin/bash
set -eu
project="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
swift "$project/icon.swift"
mkdir AppIcon.iconset
for i in 16 32 128 256 512; do
  sips -z "$i" "$i" icon.png --out "AppIcon.iconset/icon_${i}x${i}.png" >/dev/null
  sips -z "$((i*2))" "$((i*2))" icon.png --out "AppIcon.iconset/icon_${i}x${i}@2x.png" >/dev/null
done
iconutil -c icns AppIcon.iconset -o AppIcon.icns
cp AppIcon.icns "$project/src/"
cp AppIcon.iconset/icon_256x256.png "$project/src/Brand.png"

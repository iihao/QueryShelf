#!/bin/bash
set -eu

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

version="$(sed -n 's/.*CFBundleShortVersionString<\/key><string>\([^<]*\)<\/string>.*/\1/p' build.sh | head -1)"
if [ -z "$version" ]; then
  echo "error: could not read CFBundleShortVersionString from build.sh" >&2
  exit 1
fi

arch="$(uname -m)"
case "$arch" in
  arm64) arch="arm64" ;;
  x86_64) arch="x64" ;;
  *) echo "error: unsupported macOS architecture: $arch" >&2; exit 1 ;;
esac

out="${ARTIFACTS_DIR:-$root/dist}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/queryshelf-dmg.XXXXXX")"
mount=""
cleanup() {
  if [ -n "$mount" ] && [ -d "$mount" ]; then hdiutil detach "$mount" >/dev/null 2>&1 || true; fi
  rm -rf "$tmp"
}
trap cleanup EXIT

echo "Building QueryShelf $version for macOS ($arch)..."
bash "$root/build.sh" "$tmp/QueryShelf.app"

stage="$tmp/dmgroot"
mkdir -p "$stage"
cp -R "$tmp/QueryShelf.app" "$stage/QueryShelf.app"
ln -s /Applications "$stage/Applications"

image="$out/QueryShelf-${version}-macOS-${arch}.dmg"
rm -f "$image"
hdiutil create -quiet -volname "QueryShelf $version" -srcfolder "$stage" -ov -fs HFS+ -format UDZO "$image"

# Verify the disk image actually mounts and contains a runnable app bundle.
mount="$tmp/mount"
mkdir -p "$mount"
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$mount" "$image"
test -x "$mount/QueryShelf.app/Contents/MacOS/QueryShelf"
test -L "$mount/Applications"
hdiutil detach "$mount" >/dev/null
mount=""

shasum -a 256 "$image" | awk '{print $1}' > "${image}.sha256"
echo "macOS installer: $image"
echo "SHA256: $(cat "${image}.sha256")"

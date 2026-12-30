#!/bin/bash
set -eu
cd "$(dirname "$0")"
target="${1:-./QueryShelf.app}"
target="${target%/}"
case "$target" in
 *.app) ;;
 *)
  echo "error: target must end with .app: $target" >&2
  exit 1
  ;;
esac
parent="$(dirname "$target")"
mkdir -p "$parent"
staging="$(mktemp -d "$parent/.QueryShelf-build.XXXXXX")"
backup=""
cleanup() {
 rm -rf "$staging"
 if [ -n "$backup" ] && [ -e "$backup" ]; then
  if [ -e "$target" ]; then
   rm -rf "$backup"
  else
   mv "$backup" "$target" || true
  fi
 fi
}
trap cleanup EXIT
app="$staging/QueryShelf.app"
contents="$app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources"
node_modules/.bin/esbuild src/app.js --bundle --minify --outfile="$contents/Resources/app.js"
cp src/{index.html,tokens.css,style.css,chat.css,library.css,tableIndex.css,explorer.css,lineage.css,tagEditor.css,team.css,Brand.png,Notices.txt} "$contents/Resources/"
cp desktop/team-engine.cjs desktop/github-cloud.cjs "$contents/Resources/"
swiftc src/main.swift src/Services.swift src/Team.swift src/GitHub.swift -o "$contents/MacOS/QueryShelf"
cat > "$contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleName</key><string>QueryShelf</string>
<key>CFBundleExecutable</key><string>QueryShelf</string>
<key>CFBundleIdentifier</key><string>local.queryshelf.desktop</string>
<key>CFBundleVersion</key><string>27</string>
<key>CFBundleShortVersionString</key><string>4.12.1</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleIconFile</key><string>QueryMark</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
if test -f src/AppIcon.icns; then cp src/AppIcon.icns "$contents/Resources/QueryMark.icns"; fi
codesign --force --sign - "$app"
if [ -e "$target" ] || [ -L "$target" ]; then
 backup="$(mktemp -d "$parent/.QueryShelf-backup.XXXXXX")"
 rmdir "$backup"
 mv "$target" "$backup"
fi
mv "$app" "$target"
if [ -n "$backup" ]; then
 rm -rf "$backup"
 backup=""
fi

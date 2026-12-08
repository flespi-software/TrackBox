#!/usr/bin/env bash
#
# Post-process a Tauri-built AppImage: drop the bundled libwayland-* libraries so
# the app uses the host's. Tauri/linuxdeploy bundles libwayland-client (against
# the AppImage excludelist), and the old bundled copy conflicts with a modern
# Wayland compositor / Mesa - WebKit then aborts with
#   "Could not create default EGL display: EGL_BAD_PARAMETER. Aborting..."
# and renders a blank window. Using the system libwayland fixes it. libwayland is
# present on every Wayland desktop, so this is safe; X11-only sessions are
# unaffected (the libs just go unused).
#
# Runs on the host or inside the build container. Needs network (fetches
# appimagetool + runtime) and APPIMAGE_EXTRACT_AND_RUN=1 so no FUSE is required.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/src-tauri/target/release/bundle/appimage"
APPIMAGE="$(ls "$OUT"/*.AppImage 2>/dev/null | head -1 || true)"
[ -n "$APPIMAGE" ] || { echo "repack: no AppImage in $OUT" >&2; exit 1; }

export APPIMAGE_EXTRACT_AND_RUN=1
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

cp "$APPIMAGE" "$work/in.AppImage"
chmod +x "$work/in.AppImage"
( cd "$work" && ./in.AppImage --appimage-extract >/dev/null )

removed=0
for lib in libwayland-client.so.0 libwayland-cursor.so.0 libwayland-egl.so.1 libwayland-server.so.0; do
  if rm -f "$work/squashfs-root/usr/lib/$lib"; then removed=$((removed + 1)); fi
done
echo "repack: dropped $removed bundled libwayland-* libs (use system)"

# Pinned + checksummed: the upstream "continuous" builds change under us.
TOOL_URL="https://github.com/AppImage/appimagetool/releases/download/1.9.1/appimagetool-x86_64.AppImage"
TOOL_SHA="ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0"
RUNTIME_URL="https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64"
RUNTIME_SHA="2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d"

# fetch <url> <sha256> <dest>, up to 3 attempts
fetch() {
  local n
  for n in 1 2 3; do
    if { if command -v wget >/dev/null; then wget -nv -O "$3" "$1"; else curl -fsSL -o "$3" "$1"; fi; } &&
      echo "$2  $3" | sha256sum -c - >/dev/null; then
      return 0
    fi
    echo "repack: download attempt $n failed: $1" >&2
    sleep 5
  done
  return 1
}

# appimagetool: prefer a cached copy ($APPIMAGETOOL), else download.
TOOL="${APPIMAGETOOL:-$work/appimagetool}"
if [ ! -x "$TOOL" ]; then
  TOOL="$work/appimagetool"
  fetch "$TOOL_URL" "$TOOL_SHA" "$TOOL"
  chmod +x "$TOOL"
fi
# Pass the runtime explicitly, otherwise appimagetool downloads it itself.
fetch "$RUNTIME_URL" "$RUNTIME_SHA" "$work/runtime"

# Keep the output visible: a silent failure here is undebuggable in CI.
ARCH=x86_64 "$TOOL" --appimage-extract-and-run --runtime-file "$work/runtime" \
  "$work/squashfs-root" "$work/out.AppImage"
mv -f "$work/out.AppImage" "$APPIMAGE"
chmod +x "$APPIMAGE"
echo "repack: done -> $APPIMAGE"

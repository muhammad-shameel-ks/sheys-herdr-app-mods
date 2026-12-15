#!/bin/sh
# Installs the herdr-rail layout: Herdr's main layout whose folded sidebar is a
# sleek minimal rail of grouped space avatars and names, folding and unfolding
# animated, with named space groups and a + on each group to open a new space in it.
# Copies the herdr-rail* mods to <home>/mods/ and the layout (+ preview)
# to <home>/layouts/, then switches to it when Herdr is running.
# Home: $HERDR_APP_HOME, else ~/.config/herdr-app. Herdr applies it live.
# Run from a checkout, or straight from GitHub:
#   curl -fsSL https://raw.githubusercontent.com/muhammad-shameel-ks/sheys-herdr-app-mods/main/sidebar-rail/install.sh | sh
set -eu

base=https://raw.githubusercontent.com/muhammad-shameel-ks/sheys-herdr-app-mods/main/sidebar-rail
home=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
files="mods/herdr-rail/main.js mods/herdr-rail/mod.json mods/herdr-rail-chrome/main.js mods/herdr-rail-chrome/mod.json mods/herdr-rail-spaces/main.js mods/herdr-rail-spaces/mod.json mods/herdr-rail-tabs/main.js mods/herdr-rail-tabs/mod.json mods/herdr-rail-pane/main.js mods/herdr-rail-pane/mod.json mods/herdr-rail-drag/main.js mods/herdr-rail-drag/geometry.js mods/herdr-rail-drag/mod.json mods/herdr-rail-usage/main.js mods/herdr-rail-usage/mod.json mods/herdr-rail-usage/state.js mods/herdr-rail-usage/providers.js mods/herdr-rail-usage/format.js mods/herdr-rail-usage/claude.svg mods/herdr-rail-usage/opencode-go.svg mods/herdr-rail-usage/antigravity.svg mods/herdr-rail-usage/refresh.svg mods/herdr-rail-usage/pin.svg mods/herdr-rail-usage/pin-outline.svg layouts/herdr-rail.json layouts/herdr-rail.svg"

[ -d "$home" ] || { echo "install.sh: no Herdr app home at $home" >&2; exit 1; }

# Files come from the checkout beside this script, else from GitHub (curl | sh).
if [ -f "$0" ] && [ -f "$(dirname "$0")/layouts/herdr-rail.json" ]; then
  here=$(cd "$(dirname "$0")" && pwd)
else
  command -v curl >/dev/null 2>&1 || { echo "install.sh: curl is required" >&2; exit 1; }
  here=$(mktemp -d)
  trap 'rm -rf "$here"' EXIT
  for f in $files; do
    mkdir -p "$here/$(dirname "$f")"
    curl -fsSL "$base/$f" -o "$here/$f"
  done
fi

# Mods before the layout that names them (the list is in that order).
for f in $files; do
  mkdir -p "$home/$(dirname "$f")"
  cp "$here/$f" "$home/$f"
done

if command -v herdr-app >/dev/null 2>&1; then
  for m in herdr-rail herdr-rail-chrome herdr-rail-spaces herdr-rail-tabs herdr-rail-pane herdr-rail-drag herdr-rail-usage; do
    herdr-app check "$home/mods/$m"
  done
  herdr-app do layout.switch --name herdr-rail >/dev/null 2>&1 \
    || echo "Herdr isn't running: pick herdr-rail in Settings > Look, or press ctrl-shift-l"
fi

echo "installed herdr-rail -> $home/layouts/herdr-rail.json"

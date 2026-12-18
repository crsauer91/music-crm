#!/usr/bin/env bash
# Builds the Music CRM Mac installer (.dmg) on this Mac. No GitHub Actions needed.
# Usage, from the repo folder:  ./scripts/build-mac.sh
# Installs anything missing (Rust, Node 22 via Homebrew) and produces a
# universal .dmg that runs on Apple Silicon and Intel Macs.
set -euo pipefail

cd "$(dirname "$0")/.."
say() { printf '\n==> %s\n' "$1"; }

if [[ "$(uname)" != "Darwin" ]]; then
  echo "This script builds the Mac installer and must run on a Mac." >&2
  exit 1
fi

say "Checking Apple developer tools"
if ! xcode-select -p >/dev/null 2>&1; then
  xcode-select --install || true
  echo "Finish the Apple developer tools installer that just opened, then run this script again." >&2
  exit 1
fi

say "Checking Rust"
if [[ -f "$HOME/.cargo/env" ]]; then source "$HOME/.cargo/env"; fi
if ! command -v rustup >/dev/null 2>&1; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
  source "$HOME/.cargo/env"
fi
rustup target add aarch64-apple-darwin x86_64-apple-darwin

say "Checking Node 22+"
for dir in /opt/homebrew/opt/node@22/bin /usr/local/opt/node@22/bin; do
  [[ -d "$dir" ]] && export PATH="$dir:$PATH"
done
node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
if ! command -v node >/dev/null 2>&1 || (( $(node_major) < 22 )); then
  if command -v brew >/dev/null 2>&1; then
    brew install node@22
    export PATH="$(brew --prefix node@22)/bin:$PATH"
  else
    echo "Node 22 or newer is needed. Install it from https://nodejs.org and run this script again." >&2
    exit 1
  fi
fi
echo "Using Node $(node -v)"

say "Installing JavaScript packages"
npm ci

say "Building the installer (takes a few minutes the first time)"
npm run tauri build -- --target universal-apple-darwin

out="src-tauri/target/universal-apple-darwin/release/bundle/dmg"
dmg="$(ls -t "$out"/*.dmg | head -1)"
say "Done: $PWD/$dmg"
echo "Open it and drag Music CRM into Applications. The first time, allow it in"
echo "System Settings > Privacy & Security > Open Anyway (the build is not notarized)."
open "$out"

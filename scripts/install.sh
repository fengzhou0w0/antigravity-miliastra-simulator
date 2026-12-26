#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# macOS / Linux one-click installer for antigravity-miliastra-simulator
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_DIR="${1:-$HOME/.gemini/config/plugins/miliastra-simulator}"

echo "==> [1/5] Checking Node.js >= 22..."
NODE_MAJOR="$(node -v | sed -E 's/^v([0-9]+).*/\1/')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "Error: Node.js v22+ is required (found $(node -v))." >&2
  exit 1
fi

if [ "${SKIP_NPM_INSTALL:-0}" != "1" ]; then
  RUNTIME_SPECS="$(node "$REPO_ROOT/lib/runtime-lock.mjs" --specs)"
  if [ -z "$RUNTIME_SPECS" ]; then
    echo "Error: failed to read pinned runtime versions from RUNTIME_LOCK.json." >&2
    exit 1
  fi
  echo "==> [2/5] Installing pinned global runtime packages ($RUNTIME_SPECS)..."
  read -r -a SPECS_ARR <<< "$RUNTIME_SPECS"
  npm install -g "${SPECS_ARR[@]}"
fi
echo "    Checking runtime compatibility against RUNTIME_LOCK.json..."
node "$REPO_ROOT/lib/runtime-lock.mjs" --check

if [ "${SKIP_UPSTREAM_SYNC:-0}" != "1" ]; then
  echo "==> [3/5] Syncing upstream GPL-3.0 skills from duduk233..."
  node "$REPO_ROOT/scripts/sync-upstream-skills.mjs"
fi

echo "==> [4/5] Deploying plugin bundle to $TARGET_DIR..."
mkdir -p "$TARGET_DIR/scripts"
for f in plugin.json mcp_config.json hooks.json RUNTIME_LOCK.json README.md LICENSE THIRD_PARTY_NOTICES.md CHANGELOG.md; do
  [ -f "$REPO_ROOT/$f" ] && cp "$REPO_ROOT/$f" "$TARGET_DIR/$f"
done

for d in assets bin lib mods sidecars rules skills; do
  rm -rf "$TARGET_DIR/$d"
  cp -R "$REPO_ROOT/$d" "$TARGET_DIR/$d"
done

cp "$REPO_ROOT/scripts/qxqy-hook-engine.mjs" "$TARGET_DIR/scripts/qxqy-hook-engine.mjs"
cp "$REPO_ROOT/scripts/sync-upstream-skills.mjs" "$TARGET_DIR/scripts/sync-upstream-skills.mjs"
chmod +x "$TARGET_DIR/bin/mcp-workspace-router.mjs" "$TARGET_DIR/sidecars/web/main.mjs" "$TARGET_DIR/scripts/qxqy-hook-engine.mjs"

echo "==> [5/5] Done! Plugin installed at: $TARGET_DIR"
echo "Manage in Antigravity Customizations: customization://miliastra-simulator"

#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# macOS / Linux one-click installer for antigravity-miliastra-simulator
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_DIR="${1:-${TARGET_DIR:-$HOME/.gemini/config/plugins/miliastra-simulator}}"

echo "==> [1/6] Checking Node.js >= 22..."
NODE_MAJOR="$(node -v | sed -E 's/^v([0-9]+).*/\1/')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "Error: Node.js v22+ is required (found $(node -v))." >&2
  exit 1
fi

if [ "${SKIP_NPM_INSTALL:-0}" != "1" ]; then
  if [ -n "${QXQY_OFFLINE_MIRROR_DIR:-}" ] && [ -d "$QXQY_OFFLINE_MIRROR_DIR/upstream/npm-packs" ] && ls "$QXQY_OFFLINE_MIRROR_DIR/upstream/npm-packs/"*.tgz >/dev/null 2>&1; then
    echo "==> [2/6] Installing pinned runtime packages from local archive..."
    npm install -g --offline "$QXQY_OFFLINE_MIRROR_DIR/upstream/npm-packs/"*.tgz
  else
    RUNTIME_SPECS="$(node "$REPO_ROOT/lib/runtime-lock.mjs" --specs)"
    if [ -z "$RUNTIME_SPECS" ]; then
      echo "Error: failed to read pinned runtime versions from RUNTIME_LOCK.json." >&2
      exit 1
    fi
    echo "==> [2/6] Installing pinned global runtime packages ($RUNTIME_SPECS)..."
    read -r -a SPECS_ARR <<< "$RUNTIME_SPECS"
    npm install -g "${SPECS_ARR[@]}"
  fi
fi
echo "    Checking runtime compatibility against RUNTIME_LOCK.json..."
node "$REPO_ROOT/lib/runtime-lock.mjs" --check

if [ "${SKIP_UPSTREAM_SYNC:-0}" != "1" ]; then
  echo "==> [3/6] Syncing upstream GPL-3.0 skills from duduk233..."
  if [ -n "${QXQY_OFFLINE_MIRROR_DIR:-}" ]; then
    node "$REPO_ROOT/scripts/sync-upstream-skills.mjs" --local-mirror "$QXQY_OFFLINE_MIRROR_DIR"
  else
    node "$REPO_ROOT/scripts/sync-upstream-skills.mjs"
  fi
fi

echo "==> [4/6] Deploying plugin bundle to $TARGET_DIR..."
mkdir -p "$TARGET_DIR/scripts"
for f in package.json plugin.json mcp_config.json hooks.json RUNTIME_LOCK.json README.md LICENSE THIRD_PARTY_NOTICES.md CHANGELOG.md; do
  [ -f "$REPO_ROOT/$f" ] && cp "$REPO_ROOT/$f" "$TARGET_DIR/$f"
done

for d in assets bin lib mods sidecars rules skills; do
  rm -rf "$TARGET_DIR/$d"
  cp -R "$REPO_ROOT/$d" "$TARGET_DIR/$d"
done

cp "$REPO_ROOT/scripts/qxqy-hook-engine.mjs" "$TARGET_DIR/scripts/qxqy-hook-engine.mjs"
cp "$REPO_ROOT/scripts/sync-upstream-skills.mjs" "$TARGET_DIR/scripts/sync-upstream-skills.mjs"
chmod +x "$TARGET_DIR/bin/mcp-workspace-router.mjs" "$TARGET_DIR/sidecars/web/main.mjs" "$TARGET_DIR/scripts/qxqy-hook-engine.mjs"

if [ "${SKIP_TOOLBOX:-0}" != "1" ]; then
  echo "==> [5/6] Installing companion plugin antigravity-miliastra-toolbox..."
  SIBLING_TOOLBOX="$(dirname "$REPO_ROOT")/antigravity-miliastra-toolbox"
  if [ -f "$SIBLING_TOOLBOX/scripts/install.sh" ]; then
    bash "$SIBLING_TOOLBOX/scripts/install.sh" || echo "    Warning: Failed to install companion toolbox from $SIBLING_TOOLBOX." >&2
  else
    TMP_TOOLBOX="$(mktemp -d)"
    if git clone --depth 1 https://github.com/fengzhou0w0/antigravity-miliastra-toolbox.git "$TMP_TOOLBOX"; then
      bash "$TMP_TOOLBOX/scripts/install.sh" || echo "    Warning: Companion toolbox installer failed." >&2
    else
      echo "    Warning: Could not auto-install antigravity-miliastra-toolbox; install manually from https://github.com/fengzhou0w0/antigravity-miliastra-toolbox" >&2
    fi
    rm -rf "$TMP_TOOLBOX"
  fi
else
  echo "==> [5/6] Skipping companion toolbox install (SKIP_TOOLBOX=1)."
fi

echo "==> [6/6] Done! Plugin installed at: $TARGET_DIR"
echo "Manage in Antigravity Customizations: customization://miliastra-simulator"

// SPDX-License-Identifier: GPL-3.0-or-later
// Internal env-driven backend overrides (intentionally NOT a *.mod.mjs file so it never appears in UI mod lists).
// Active only when explicitly configured via QXQY_ASSET_MIRROR_URL (and optional QXQY_OFFLINE_MODE=1).

const TARGET_ORIGIN = 'https://oss.070077.xyz/';
const UPDATE_CHECK_SNIPPET = 'Ov=`https://api.github.com/repos/${ps}/releases?per_page=100`';
const UPDATE_CHECK_DISABLED = 'Ov=""';

function normalizeMirrorBase(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

export function hasActiveEnvOverrides(env = process.env) {
  return Boolean(normalizeMirrorBase(env.QXQY_ASSET_MIRROR_URL)) || env.QXQY_OFFLINE_MODE === '1';
}

export function matchesEnvOverrideTarget(url) {
  const normalized = String(url ?? '').replace(/\\/g, '/');
  return (
    normalized.includes('/beyond-simulator-web/dist/server.js') ||
    normalized.includes('/beyond-simulator-mcp/dist/index.js')
  );
}

export function applyEnvOverrides(url, code, env = process.env) {
  if (!matchesEnvOverrideTarget(url)) {
    return { applied: false, code };
  }
  const mirrorBase = normalizeMirrorBase(env.QXQY_ASSET_MIRROR_URL);
  const offline = env.QXQY_OFFLINE_MODE === '1';
  if (!mirrorBase && !offline) {
    return { applied: false, code };
  }

  let next = code;
  let applied = false;

  if (mirrorBase && next.includes(TARGET_ORIGIN)) {
    next = next.split(TARGET_ORIGIN).join(mirrorBase);
    applied = true;
  }
  if (offline && next.includes(UPDATE_CHECK_SNIPPET)) {
    next = next.replace(UPDATE_CHECK_SNIPPET, UPDATE_CHECK_DISABLED);
    applied = true;
  }

  return { applied, code: next };
}

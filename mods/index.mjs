// SPDX-License-Identifier: GPL-3.0-or-later
// Standardized Mod Loader & Runtime Patcher for beyond-simulator-web

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MODS_DIR = dirname(fileURLToPath(import.meta.url));
const BACKEND_REGISTER_URL = pathToFileURL(join(MODS_DIR, 'backend-register.mjs')).href;
const DEFAULT_MODS_STATE_FILE = join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'miliastra-simulator', 'mods-state.json');

export function getBackendModSpawnConfig(stateFile = DEFAULT_MODS_STATE_FILE) {
  return {
    nodeArgs: ['--import', BACKEND_REGISTER_URL],
    env: {
      QXQY_BACKEND_MODS_STATE: stateFile,
    },
  };
}

function parseDisabledSet() {
  const raw = String(process.env.QXQY_DISABLE_MODS || '').trim();
  if (!raw) return { all: false, ids: new Set() };
  if (raw === '1' || raw.toLowerCase() === 'true' || raw === '*') {
    return { all: true, ids: new Set() };
  }
  return {
    all: false,
    ids: new Set(raw.split(',').map(s => s.trim()).filter(Boolean)),
  };
}

function loadPersistedDisabledIds(stateFile) {
  if (!stateFile) return new Set();
  try {
    if (!existsSync(stateFile)) return new Set();
    const raw = JSON.parse(readFileSync(stateFile, 'utf8'));
    if (Array.isArray(raw?.disabledIds)) {
      return new Set(raw.disabledIds.map(s => String(s).trim()).filter(Boolean));
    }
  } catch {
    // Ignore malformed state file and fall back to default enabled
  }
  return new Set();
}

function savePersistedDisabledIds(stateFile, entries) {
  if (!stateFile) return;
  try {
    mkdirSync(dirname(stateFile), { recursive: true });
    const disabledIds = entries
      .filter(e => !e.forcedDisabled && !e.enabled && e.def?.id)
      .map(e => e.def.id);
    writeFileSync(
      stateFile,
      JSON.stringify({ disabledIds, updatedAt: new Date().toISOString() }, null, 2),
      'utf8'
    );
  } catch (err) {
    console.warn(`[qxqy-mod] failed to persist mod state: ${err?.message || err}`);
  }
}

export async function createModManager(options = {}) {
  const stateFile = options?.stateFile || null;
  const disabled = parseDisabledSet();
  const persistedDisabled = loadPersistedDisabledIds(stateFile);
  const entries = [];

  let files = [];
  try {
    files = readdirSync(MODS_DIR)
      .filter(name => name.endsWith('.mod.mjs'))
      .sort();
  } catch {
    files = [];
  }

  for (const file of files) {
    try {
      const modUrl = pathToFileURL(join(MODS_DIR, file)).href;
      const loaded = await import(modUrl);
      const def = loaded?.default;
      if (!def || !def.id || !def.type) continue;
      const forcedDisabled = disabled.all || disabled.ids.has(def.id);
      const userDisabled = !forcedDisabled && persistedDisabled.has(def.id);
      const isEnabled = !forcedDisabled && !userDisabled;
      entries.push({
        def,
        file,
        enabled: isEnabled,
        forcedDisabled,
        appliedCount: 0,
        lastStatus: isEnabled ? 'pending' : 'disabled',
        lastReason: forcedDisabled ? 'QXQY_DISABLE_MODS' : (userDisabled ? 'user_disabled' : ''),
        lastAt: null,
      });
    } catch (err) {
      entries.push({
        def: { id: file, version: '0.0.0', type: 'unknown', description: '' },
        file,
        enabled: false,
        forcedDisabled: true,
        appliedCount: 0,
        lastStatus: 'load_error',
        lastReason: String(err?.message || err),
        lastAt: new Date().toISOString(),
      });
    }
  }

  function needsAssetTransform(reqPath) {
    // Match any loaded asset mod (or hybrid backend mod with matchAsset) even when currently disabled
    // so proxy strips cache headers and never serves a stale 304 cached asset after toggling.
    return entries.some(
      e =>
        (e.def.type === 'asset' && typeof e.def.match === 'function' && e.def.match(reqPath)) ||
        (typeof e.def.matchAsset === 'function' && e.def.matchAsset(reqPath))
    );
  }

  function applyAssetMods(reqPath, codeStr, ctx = {}) {
    let current = codeStr;
    const appliedIds = [];
    for (const entry of entries) {
      if (!entry.enabled) continue;
      const isPureAsset = entry.def.type === 'asset' && typeof entry.def.match === 'function' && entry.def.match(reqPath);
      const isHybridAsset = typeof entry.def.matchAsset === 'function' && entry.def.matchAsset(reqPath);
      if (!isPureAsset && !isHybridAsset) continue;
      const applyFn = isHybridAsset ? entry.def.applyAsset : entry.def.apply;
      try {
        const res = applyFn.call(entry.def, current, { reqPath, ...ctx });
        entry.lastAt = new Date().toISOString();
        if (res && res.applied && typeof res.code === 'string') {
          current = res.code;
          entry.appliedCount += 1;
          entry.lastStatus = 'applied';
          entry.lastReason = res.reason || 'patched';
          appliedIds.push(`${entry.def.id}@${entry.def.version || '1.0.0'}`);
        } else {
          entry.lastStatus = 'skipped';
          entry.lastReason = res?.reason || 'not_matched';
          console.warn(`[qxqy-mod] skipped ${entry.def.id} on ${reqPath}: ${entry.lastReason}`);
        }
      } catch (err) {
        entry.lastStatus = 'error';
        entry.lastReason = String(err?.message || err);
        entry.lastAt = new Date().toISOString();
        console.error(`[qxqy-mod] error in ${entry.def.id} on ${reqPath}:`, err);
      }
    }
    return { code: current, appliedIds };
  }

  function getClientScriptTags(target) {
    const tags = [];
    for (const entry of entries) {
      if (!entry.enabled || entry.def.type !== 'client-script') continue;
      const t = entry.def.injectTarget || 'both';
      if (t !== 'both' && t !== target) continue;
      tags.push(`<script src="/__qxqy_mod/${encodeURIComponent(entry.def.id)}.js"></script>`);
    }
    return tags;
  }

  function getClientScriptBody(modId, ctx = {}) {
    const entry = entries.find(e => e.enabled && e.def.type === 'client-script' && e.def.id === modId);
    if (!entry) return null;
    entry.appliedCount += 1;
    entry.lastStatus = 'applied';
    entry.lastReason = 'served';
    entry.lastAt = new Date().toISOString();
    if (typeof entry.def.getScript === 'function') return entry.def.getScript(ctx);
    return String(entry.def.script || '');
  }

  function getStatus() {
    return {
      ok: true,
      modsDir: MODS_DIR,
      count: entries.length,
      mods: entries.map(e => ({
        id: e.def.id,
        version: e.def.version || '1.0.0',
        type: e.def.type,
        targetPackage: e.def.targetPackage || null,
        targetVersions: e.def.targetVersions || null,
        description: e.def.description || '',
        file: e.file,
        enabled: e.enabled,
        forcedDisabled: Boolean(e.forcedDisabled),
        appliedCount: e.appliedCount,
        lastStatus: e.lastStatus,
        lastReason: e.lastReason,
        lastAt: e.lastAt,
      })),
    };
  }

  function setModEnabled(modId, enabled) {
    const entry = entries.find(e => e.def?.id === modId);
    if (!entry) {
      return { ok: false, statusCode: 404, error: `Mod not found: ${modId}` };
    }
    if (entry.forcedDisabled) {
      return { ok: false, statusCode: 400, error: `Mod ${modId} is locked by QXQY_DISABLE_MODS` };
    }
    entry.enabled = Boolean(enabled);
    entry.lastStatus = entry.enabled ? (entry.appliedCount > 0 ? 'applied' : 'pending') : 'disabled';
    entry.lastReason = entry.enabled ? 'user_enabled' : 'user_disabled';
    entry.lastAt = new Date().toISOString();
    savePersistedDisabledIds(stateFile, entries);
    return {
      ok: true,
      modId,
      enabled: entry.enabled,
      requiresBackendRestart: entry.def.type === 'backend',
      ...getStatus(),
    };
  }

  return {
    needsAssetTransform,
    applyAssetMods,
    getClientScriptTags,
    getClientScriptBody,
    getStatus,
    setModEnabled,
  };
}

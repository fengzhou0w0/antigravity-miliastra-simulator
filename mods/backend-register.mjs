// SPDX-License-Identifier: GPL-3.0-or-later
// Node --import registration hook for backend simulator mods.
// Uses synchronous module.registerHooks() when available (Node >= 22.15 / 26, zero deprecation warnings),
// falling back to module.register() on older Node 22.x releases.

import * as moduleNs from 'node:module';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { applyEnvOverrides, hasActiveEnvOverrides } from './env-overrides.mjs';

const MODS_DIR = dirname(fileURLToPath(import.meta.url));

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
  } catch {}
  return new Set();
}

async function loadEnabledBackendMods() {
  const disabled = parseDisabledSet();
  if (disabled.all) return [];
  const persistedDisabled = loadPersistedDisabledIds(process.env.QXQY_BACKEND_MODS_STATE || '');
  const mods = [];
  let files = [];
  try {
    files = readdirSync(MODS_DIR).filter(n => n.endsWith('.mod.mjs')).sort();
  } catch {
    files = [];
  }
  for (const file of files) {
    try {
      const modUrl = pathToFileURL(join(MODS_DIR, file)).href;
      const loaded = await import(modUrl);
      const def = loaded?.default;
      if (!def || def.type !== 'backend' || !def.id) continue;
      if (disabled.ids.has(def.id) || persistedDisabled.has(def.id)) continue;
      mods.push(def);
    } catch (err) {
      console.warn(`[qxqy-mod] failed to load backend mod ${file}:`, err?.message || err);
    }
  }
  return mods;
}

if (typeof moduleNs.registerHooks === 'function') {
  const mods = await loadEnabledBackendMods();
  const envActive = hasActiveEnvOverrides();
  if (mods.length > 0 || envActive) {
    moduleNs.registerHooks({
      load(url, context, nextLoad) {
        const result = nextLoad(url, context);
        if (!url.startsWith('file://') || result.source == null) return result;
        const matched = mods.filter(m => typeof m.match === 'function' && m.match(url));
        if (matched.length === 0 && !envActive) return result;

        let code =
          typeof result.source === 'string'
            ? result.source
            : Buffer.from(result.source).toString('utf8');
        let changed = false;

        for (const mod of matched) {
          try {
            const res = mod.apply(code, { url });
            if (res && res.applied && typeof res.code === 'string') {
              code = res.code;
              changed = true;
            }
          } catch (err) {
            console.warn(`[qxqy-mod] backend mod ${mod.id} apply failed on ${url}:`, err?.message || err);
          }
        }

        if (envActive) {
          const envRes = applyEnvOverrides(url, code);
          if (envRes.applied && typeof envRes.code === 'string') {
            code = envRes.code;
            changed = true;
          }
        }

        return changed ? { ...result, source: code } : result;
      },
    });
  }
} else if (typeof moduleNs.register === 'function') {
  moduleNs.register('./backend-loader.mjs', import.meta.url);
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Local Genshin Impact installation probe for dynamic .gil editor version alignment.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const DEFAULT_BLANK_GAME_VERSION = '7.3.0';

const DEFAULT_GAME_DIR_CANDIDATES = Object.freeze([
  'C:\\Program Files\\miHoYo Launcher\\games\\Genshin Impact Game',
  'D:\\Program Files\\miHoYo Launcher\\games\\Genshin Impact Game',
  'C:\\Program Files\\Genshin Impact\\Genshin Impact Game',
  'D:\\Program Files\\Genshin Impact\\Genshin Impact Game',
  'D:\\Genshin Impact\\Genshin Impact Game',
  'E:\\Genshin Impact\\Genshin Impact Game',
  'D:\\miHoYo Launcher\\games\\Genshin Impact Game',
]);

function isLikelyGenshinGameDir(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return false;
  try {
    const abs = resolve(dirPath.trim());
    if (!existsSync(abs) || !statSync(abs).isDirectory()) return false;
    if (existsSync(join(abs, 'YuanShen.exe')) || existsSync(join(abs, 'GenshinImpact.exe'))) {
      return true;
    }
    const iniPath = join(abs, 'config.ini');
    if (existsSync(iniPath)) {
      const iniText = readFileSync(iniPath, 'utf8');
      return /^\s*game_version\s*=/m.test(iniText);
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Locate the local Genshin Impact Game installation directory.
 * Priority: explicitDir -> QXQY_GENSHIN_GAME_DIR / GENSHIN_GAME_DIR -> common defaults.
 */
export function detectGenshinGameDir(explicitDir = null) {
  const candidates = [];
  if (typeof explicitDir === 'string' && explicitDir.trim()) {
    candidates.push(explicitDir.trim());
  }
  if (typeof process.env.QXQY_GENSHIN_GAME_DIR === 'string' && process.env.QXQY_GENSHIN_GAME_DIR.trim()) {
    candidates.push(process.env.QXQY_GENSHIN_GAME_DIR.trim());
  }
  if (typeof process.env.GENSHIN_GAME_DIR === 'string' && process.env.GENSHIN_GAME_DIR.trim()) {
    candidates.push(process.env.GENSHIN_GAME_DIR.trim());
  }
  for (const cand of DEFAULT_GAME_DIR_CANDIDATES) {
    candidates.push(cand);
  }

  for (const cand of candidates) {
    if (isLikelyGenshinGameDir(cand)) {
      return resolve(cand);
    }
  }
  return null;
}

function parseConfigIni(text) {
  const result = {};
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';') || line.startsWith('[')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim().toLowerCase();
    const val = line.slice(eq + 1).trim();
    if (key) result[key] = val;
  }
  return result;
}

/**
 * Read current Genshin Impact & Miliastra editor version metadata from the local game directory.
 * Falls back cleanly to DEFAULT_BLANK_GAME_VERSION when no installation is found.
 */
export function readGenshinVersionInfo(explicitDir = null) {
  const gameDir = detectGenshinGameDir(explicitDir);
  if (!gameDir) {
    return {
      found: false,
      gameDir: null,
      gameVersion: DEFAULT_BLANK_GAME_VERSION,
      wpfVersion: null,
      hasBeyondEditor: false,
      beyondPkgSize: null,
      versionSource: 'default-fallback',
    };
  }

  const configIniPath = join(gameDir, 'config.ini');
  let gameVersion = null;
  let wpfVersion = null;
  if (existsSync(configIniPath)) {
    try {
      const cfg = parseConfigIni(readFileSync(configIniPath, 'utf8'));
      if (cfg.game_version && /^\d+\.\d+\.\d+/.test(cfg.game_version)) {
        gameVersion = cfg.game_version;
      }
      if (cfg.wpf_version) {
        wpfVersion = cfg.wpf_version;
      }
    } catch {
      // Ignore unreadable config.ini and fall back cleanly
    }
  }

  const beyondExePath = join(gameDir, 'BeyondAssets', 'BeyondAssistEditor', 'BeyondEditor.exe');
  const beyondPkgPath = join(gameDir, 'beyond_pkg_version');
  const hasBeyondEditor = existsSync(beyondExePath);
  let beyondPkgSize = null;
  if (existsSync(beyondPkgPath)) {
    try {
      beyondPkgSize = statSync(beyondPkgPath).size;
    } catch {
      beyondPkgSize = null;
    }
  }

  return {
    found: true,
    gameDir,
    gameVersion: gameVersion || DEFAULT_BLANK_GAME_VERSION,
    wpfVersion,
    hasBeyondEditor,
    beyondPkgSize,
    versionSource: gameVersion ? 'genshin-config-ini' : 'default-fallback',
  };
}

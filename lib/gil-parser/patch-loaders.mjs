// SPDX-License-Identifier: GPL-3.0-or-later
// External patch loaders (lua directory & simulator .save.json) extracted from patch.mjs.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

/**
 * Normalize a Lua relative path for robust matching between .gil f50.f3,
 * extracted lua directories, and simulator .save.json script paths.
 */
export function normalizeMatchPath(rawPath) {
  let cleaned = String(rawPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  cleaned = cleaned.replace(/^(?:default_import_file|external_lua_file)\//i, '');
  const parts = cleaned
    .split('/')
    .filter(seg => seg && seg !== '.' && seg !== '..');
  if (parts.length === 0) return '';
  const joined = parts.join('/');
  return joined.toLowerCase().endsWith('.lua') ? joined : `${joined}.lua`;
}

function stripLuaExt(name) {
  return String(name || '').replace(/\.lua$/i, '');
}

function collectLuaFilesRecursive(rootDir, currentDir = rootDir, out = []) {
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectLuaFilesRecursive(rootDir, fullPath, out);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.lua')) {
      const relPath = relative(rootDir, fullPath).replace(/\\/g, '/');
      out.push({ fullPath, relPath });
    }
  }
  out.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return out;
}

/**
 * Load Lua script patch entries from a directory (e.g. output of extract-lua or a workspace lua dir).
 * Automatically uses gil-manifest.json in that directory (if present) to preserve script IDs.
 */
export function loadLuaDirPatches(luaDir, options = {}) {
  const {
    op = 'replace',
    useManifest = true,
    manifestPath = null,
  } = options;

  const absDir = resolve(luaDir);
  if (!existsSync(absDir)) {
    throw new Error(`Lua directory does not exist: ${absDir}`);
  }

  const manifestByPath = new Map();
  const resolvedManifest = manifestPath ? resolve(manifestPath) : join(absDir, 'gil-manifest.json');
  if (useManifest && existsSync(resolvedManifest)) {
    const manifest = JSON.parse(readFileSync(resolvedManifest, 'utf8'));
    for (const s of manifest.scripts || []) {
      const key = normalizeMatchPath(s.relPath);
      if (key) {
        manifestByPath.set(key.toLowerCase(), s);
      }
    }
  }

  const luaFiles = collectLuaFilesRecursive(absDir);
  const scripts = luaFiles.map(file => {
    const norm = normalizeMatchPath(file.relPath);
    const meta = manifestByPath.get(norm.toLowerCase()) || null;
    const source = readFileSync(file.fullPath, 'utf8');
    return {
      op,
      ...(meta?.id != null ? { id: meta.id } : {}),
      relPath: meta?.relPath || file.relPath,
      ...(meta?.displayName ? { displayName: meta.displayName } : {}),
      source,
      sourceFile: file.fullPath,
    };
  });

  return {
    patchSpec: { scripts },
    summary: {
      luaDir: absDir,
      usedManifest: manifestByPath.size > 0 ? resolvedManifest : null,
      fileCount: scripts.length,
    },
  };
}

/**
 * Load Lua script patches from a Miliastra Simulator .save.json archive (qxqy-simulator-save).
 * Follows simulator resolution contract: non-empty inline source takes precedence;
 * otherwise reads the referenced workspace path file. Also audits pending controlGuidChanges
 * and inline-vs-disk source mismatches.
 */
export function loadSimulatorSavePatches(savePathOrObject, options = {}) {
  const {
    op = 'replace',
    workspaceDir = null,
    strictGuidCheck = false,
  } = options;

  let saveObj;
  let resolvedSavePath = null;
  let baseWorkspace = workspaceDir ? resolve(workspaceDir) : null;

  if (typeof savePathOrObject === 'string') {
    resolvedSavePath = resolve(savePathOrObject);
    saveObj = JSON.parse(readFileSync(resolvedSavePath, 'utf8'));
    if (!baseWorkspace) {
      baseWorkspace = dirname(resolvedSavePath);
    }
  } else if (savePathOrObject && typeof savePathOrObject === 'object') {
    saveObj = savePathOrObject;
  } else {
    throw new Error('loadSimulatorSavePatches requires a .save.json file path or parsed object');
  }

  const warnings = [];
  const pendingChanges = Array.isArray(saveObj.controlGuidChanges) ? saveObj.controlGuidChanges : [];
  if (pendingChanges.length > 0) {
    const msg = `Simulator save has ${pendingChanges.length} unacknowledged controlGuidChanges; verify Lua GUID references before deploying .gil`;
    if (strictGuidCheck) {
      throw new Error(msg);
    }
    warnings.push(msg);
  }

  const rawScripts = Array.isArray(saveObj.assets?.scripts)
    ? saveObj.assets.scripts
    : Array.isArray(saveObj.scripts)
      ? saveObj.scripts
      : [];

  const scriptSyncCfg = saveObj.scriptSync || null;
  const syncWorkspaceSubdir = scriptSyncCfg?.workspaceDir ? String(scriptSyncCfg.workspaceDir).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : '';
  const syncClientSubdir = scriptSyncCfg?.clientSubdir ? String(scriptSyncCfg.clientSubdir).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : '';

  const scripts = [];
  const skipped = [];

  for (const s of rawScripts) {
    if (!s || typeof s !== 'object') continue;
    const rawPath = String(s.path || s.relPath || '').trim();
    const displayName = String(s.name || s.displayName || '').trim();
    const hasInline = typeof s.source === 'string' && s.source.trim().length > 0;

    let diskPath = null;
    let diskSource = null;
    if (rawPath) {
      const allowExternal = options?.allowExternalPaths === true;
      const isWithinBase = (baseDir, candidate) => {
        if (!baseDir) return false;
        const rel = relative(resolve(baseDir), resolve(candidate));
        return Boolean(rel) && !rel.startsWith('..') && !isAbsolute(rel);
      };
      if (isAbsolute(rawPath)) {
        if (!allowExternal && (!baseWorkspace || !isWithinBase(baseWorkspace, rawPath))) {
          throw new Error(`Security rejection: script path "${rawPath}" escapes workspace boundary`);
        }
        if (existsSync(rawPath)) diskPath = resolve(rawPath);
      } else if (baseWorkspace) {
        const direct = resolve(baseWorkspace, rawPath);
        if (!allowExternal && !isWithinBase(baseWorkspace, direct)) {
          throw new Error(`Security rejection: script path "${rawPath}" escapes workspace boundary`);
        }
        if (existsSync(direct)) {
          diskPath = direct;
        } else if (syncWorkspaceSubdir) {
          const underSub = resolve(baseWorkspace, syncWorkspaceSubdir, rawPath);
          if (!allowExternal && !isWithinBase(baseWorkspace, underSub)) {
            throw new Error(`Security rejection: script path "${rawPath}" escapes workspace boundary`);
          }
          if (existsSync(underSub)) diskPath = underSub;
        }
      }
      if (diskPath) {
        diskSource = readFileSync(diskPath, 'utf8');
      }
    }

    let resolvedSource = null;
    let sourceOrigin = 'empty';
    if (hasInline) {
      resolvedSource = s.source;
      sourceOrigin = 'inline';
      if (diskSource !== null && diskSource !== s.source) {
        warnings.push(
          `Script "${rawPath || displayName}" has different inline source vs disk file (${diskPath}); used inline source per simulator precedence`
        );
      }
    } else if (diskSource !== null) {
      resolvedSource = diskSource;
      sourceOrigin = 'file';
    } else if (typeof s.source === 'string') {
      resolvedSource = s.source;
      sourceOrigin = 'empty';
    }

    if (resolvedSource === null) {
      skipped.push({ name: displayName, path: rawPath, reason: 'No inline source and disk file not found' });
      continue;
    }

    const matchCandidates = [];
    if (rawPath) {
      const normRaw = normalizeMatchPath(rawPath);
      if (normRaw) matchCandidates.push(normRaw);
      if (syncWorkspaceSubdir && normRaw.toLowerCase().startsWith(`${syncWorkspaceSubdir.toLowerCase()}/`)) {
        const stripped = normRaw.slice(syncWorkspaceSubdir.length + 1);
        if (stripped) {
          matchCandidates.push(stripped);
          if (syncClientSubdir) {
            matchCandidates.push(`${syncClientSubdir}/${stripped}`);
          }
        }
      } else if (syncClientSubdir && !normRaw.toLowerCase().startsWith(`${syncClientSubdir.toLowerCase()}/`)) {
        matchCandidates.push(`${syncClientSubdir}/${normRaw}`);
      }
    }

    let numericId = undefined;
    for (const candidateId of [s.guid, s.scriptGuid, s.id]) {
      if (typeof candidateId === 'number' && Number.isInteger(candidateId) && candidateId > 0) {
        numericId = candidateId;
        break;
      }
      if (typeof candidateId === 'string' && /^\d+$/.test(candidateId.trim())) {
        numericId = Number(candidateId.trim());
        break;
      }
    }

    scripts.push({
      op,
      ...(numericId !== undefined ? { id: numericId } : {}),
      relPath: rawPath || (displayName ? `${stripLuaExt(displayName)}.lua` : ''),
      ...(displayName ? { displayName } : {}),
      ...(matchCandidates.length > 0 ? { matchCandidates: [...new Set(matchCandidates)] } : {}),
      source: resolvedSource,
      sourceOrigin,
    });
  }

  return {
    patchSpec: { scripts },
    summary: {
      savePath: resolvedSavePath,
      workspaceDir: baseWorkspace,
      scriptCount: scripts.length,
      skippedCount: skipped.length,
      skipped,
      pendingControlGuidChangeCount: pendingChanges.length,
    },
    warnings,
  };
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Workspace .gil discovery, recent target persistence, save provenance detection,
// and read-only beyond-simulator-web state bridge for the MCP App workbench.

import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { catalogGilUiUnits, extractGilReadonlyContext, readGenshinVersionInfo } from '../gil-parser/index.mjs';

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.vscode',
  '.idea',
  'dist',
  'build',
  '__pycache__',
]);

function normPathKey(p) {
  const abs = resolve(p);
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

function toRelPosix(wsPath, absPath) {
  const rel = relative(wsPath, absPath);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return absPath;
  return rel.replaceAll('\\', '/');
}

export function scanFilesByExt(rootDir, matchFn, maxDepth = 4, maxFiles = 120, maxVisitedDirs = 400) {
  const results = [];
  let visitedDirs = 0;
  let visitedEntries = 0;
  const maxEntries = Math.max(200, maxVisitedDirs * 25);
  const walk = (dir, depth) => {
    if (depth > maxDepth || results.length >= maxFiles || visitedDirs >= maxVisitedDirs || visitedEntries >= maxEntries) return;
    visitedDirs++;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (results.length >= maxFiles || visitedDirs >= maxVisitedDirs || visitedEntries >= maxEntries) break;
      visitedEntries++;
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name) || ent.name.startsWith('.')) continue;
        walk(join(dir, ent.name), depth + 1);
      } else if (ent.isFile() && matchFn(ent.name)) {
        results.push(join(dir, ent.name));
      }
    }
  };
  walk(resolve(rootDir), 0);
  return results;
}

function cleanInputPath(raw) {
  let s = String(raw || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

function isPathInsideDir(parentDir, childPath) {
  const rel = relative(resolve(parentDir), resolve(childPath));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

export function readWorkbenchStore(dataDir) {
  const file = join(dataDir, 'gil-workbench.json');
  try {
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return {
          activeInstanceId: typeof parsed.activeInstanceId === 'string' && parsed.activeInstanceId
            ? parsed.activeInstanceId
            : 'default',
          instances: Array.isArray(parsed.instances) ? parsed.instances : [],
          byWorkspace: parsed.byWorkspace || {},
          globalRecentDirs: Array.isArray(parsed.globalRecentDirs) ? parsed.globalRecentDirs : [],
          globalRecentGils: Array.isArray(parsed.globalRecentGils) ? parsed.globalRecentGils : [],
          directoryHistory: parsed.directoryHistory && typeof parsed.directoryHistory === 'object'
            ? parsed.directoryHistory
            : {},
        };
      }
    }
  } catch {}
  return {
    activeInstanceId: 'default',
    instances: [],
    byWorkspace: {},
    globalRecentDirs: [],
    globalRecentGils: [],
    directoryHistory: {},
  };
}

export function resolveStudioInstance(dataDir, defaultWorkspace) {
  const defWs = resolve(defaultWorkspace);
  const store = readWorkbenchStore(dataDir);
  const defaultInst = {
    id: 'default',
    name: '默认实例（当前工作区）',
    workspace: defWs,
    isDefault: true,
  };
  const customInstances = (store.instances || [])
    .filter(i => i && typeof i.id === 'string' && i.id !== 'default' && typeof i.workspace === 'string' && i.workspace.trim())
    .map(i => ({
      id: i.id,
      name: i.name || i.id,
      workspace: resolve(i.workspace),
      createdAt: i.createdAt || null,
      isDefault: false,
    }));
  const instances = [defaultInst, ...customInstances];
  const matched = instances.find(i => i.id === store.activeInstanceId) || defaultInst;
  if (!matched.isDefault) {
    mkdirSync(matched.workspace, { recursive: true });
  }
  return {
    activeInstanceId: matched.id,
    activeInstance: matched,
    activeWorkspace: matched.workspace,
    instances,
  };
}

export function createStudioInstance(dataDir, defaultWorkspace, { name, workspace } = {}) {
  const store = readWorkbenchStore(dataDir);
  const existingCount = (store.instances || []).length;
  const id = `inst-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const cleanName = String(name || '').trim() || `实例 ${existingCount + 2}`;
  const cleanedWs = cleanInputPath(workspace);
  const absWs = cleanedWs
    ? (isAbsolute(cleanedWs) ? resolve(cleanedWs) : resolve(defaultWorkspace, cleanedWs))
    : resolve(dataDir, 'instances', id);
  mkdirSync(absWs, { recursive: true });

  writeWorkbenchStore(dataDir, s => {
    s.instances = Array.isArray(s.instances) ? s.instances : [];
    s.instances.push({
      id,
      name: cleanName,
      workspace: absWs,
      createdAt: new Date().toISOString(),
    });
    s.activeInstanceId = id;
  });
  return resolveStudioInstance(dataDir, defaultWorkspace);
}

export function switchStudioInstance(dataDir, defaultWorkspace, instanceId) {
  const targetId = String(instanceId || '').trim() || 'default';
  const current = resolveStudioInstance(dataDir, defaultWorkspace);
  const found = current.instances.find(i => i.id === targetId);
  if (!found) {
    throw new Error(`找不到模拟器实例: ${targetId}`);
  }
  if (!found.isDefault) {
    mkdirSync(found.workspace, { recursive: true });
  }
  writeWorkbenchStore(dataDir, s => {
    s.activeInstanceId = found.id;
  });
  return resolveStudioInstance(dataDir, defaultWorkspace);
}

export function deleteStudioInstance(dataDir, defaultWorkspace, instanceId) {
  const targetId = String(instanceId || '').trim();
  if (!targetId || targetId === 'default') {
    throw new Error('默认实例不可删除。');
  }
  writeWorkbenchStore(dataDir, s => {
    s.instances = (s.instances || []).filter(i => i && i.id !== targetId);
    if (s.activeInstanceId === targetId) {
      s.activeInstanceId = 'default';
    }
  });
  return resolveStudioInstance(dataDir, defaultWorkspace);
}

export function resetStudioInstanceState(dataDir, defaultWorkspace, instanceId = null) {
  const current = resolveStudioInstance(dataDir, defaultWorkspace);
  const targetId = String(instanceId || '').trim() || current.activeInstanceId;
  const target = current.instances.find(i => i.id === targetId);
  if (!target) {
    throw new Error(`找不到模拟器实例: ${targetId}`);
  }
  if (!target.isDefault) {
    mkdirSync(target.workspace, { recursive: true });
  }
  const wsKey = normPathKey(target.workspace);
  writeWorkbenchStore(dataDir, s => {
    if (s.byWorkspace && typeof s.byWorkspace === 'object') {
      delete s.byWorkspace[wsKey];
    }
  });
  return {
    ...resolveStudioInstance(dataDir, defaultWorkspace),
    resetInstance: target,
  };
}

export function writeWorkbenchStore(dataDir, mutator) {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, 'gil-workbench.json');
  const store = readWorkbenchStore(dataDir);
  mutator(store);
  const text = JSON.stringify(store, null, 2) + '\n';
  const tmp = `${file}.tmp.${process.pid}.${Date.now()}.${randomBytes(4).toString('hex')}`;
  writeFileSync(tmp, text, 'utf8');
  let renamed = false;
  try {
    for (let i = 0; i < 3; i++) {
      try {
        renameSync(tmp, file);
        renamed = true;
        return store;
      } catch {
        if (i === 2) {
          writeFileSync(file, text, 'utf8');
        }
      }
    }
  } finally {
    if (!renamed) {
      try { rmSync(tmp, { force: true }); } catch {}
    }
  }
  return store;
}

function upsertDirectoryHistoryInStore(store, dirPath, gilEvent = null) {
  const absDir = resolve(dirPath);
  const dirKey = normPathKey(absDir);
  const now = new Date().toISOString();
  if (!store.directoryHistory || typeof store.directoryHistory !== 'object') {
    store.directoryHistory = {};
  }
  const dirRec = store.directoryHistory[dirKey] || {
    dirPath: absDir,
    dirName: basename(absDir) || absDir,
    lastActiveAt: now,
    files: {},
  };
  dirRec.dirPath = absDir;
  dirRec.dirName = basename(absDir) || absDir;
  dirRec.lastActiveAt = now;
  if (!dirRec.files || typeof dirRec.files !== 'object') dirRec.files = {};

  if (gilEvent && gilEvent.gilPath) {
    const absGil = resolve(gilEvent.gilPath);
    const gilKey = normPathKey(absGil);
    const fileRec = dirRec.files[gilKey] || {
      gilPath: absGil,
      fileName: basename(absGil),
      levelName: gilEvent.levelName || null,
      lastActionAt: now,
      actions: [],
    };
    fileRec.gilPath = absGil;
    fileRec.fileName = basename(absGil);
    if (gilEvent.levelName) fileRec.levelName = gilEvent.levelName;
    fileRec.lastActionAt = now;
    const actions = Array.isArray(fileRec.actions) ? fileRec.actions : [];
    const newAction = {
      type: gilEvent.type || 'import', // 'import' | 'process' | 'export'
      label: gilEvent.label || (gilEvent.type === 'export' ? '置入导出' : gilEvent.type === 'process' ? '提取处理' : '导入接入'),
      detail: gilEvent.detail || '',
      outputPath: gilEvent.outputPath || null,
      timestamp: now,
    };
    if (newAction.type === 'import' && actions[0]?.type === 'import') {
      actions[0] = { ...actions[0], ...newAction };
    } else {
      actions.unshift(newAction);
    }
    fileRec.actions = actions.slice(0, 20);
    dirRec.files[gilKey] = fileRec;
  }

  store.directoryHistory[dirKey] = dirRec;

  // Keep at most 40 most recently active directories
  const entries = Object.entries(store.directoryHistory);
  if (entries.length > 40) {
    entries.sort((a, b) => String(b[1]?.lastActiveAt || '').localeCompare(String(a[1]?.lastActiveAt || '')));
    store.directoryHistory = Object.fromEntries(entries.slice(0, 40));
  }
}

export function recordGilHistoryEvent(dataDir, gilPath, event) {
  const absGil = resolve(gilPath);
  const absDir = event?.dirPath ? resolve(event.dirPath) : dirname(absGil);
  writeWorkbenchStore(dataDir, store => {
    store.globalRecentDirs = [
      absDir,
      ...(store.globalRecentDirs || []).filter(p => normPathKey(p) !== normPathKey(absDir)),
    ].slice(0, 25);
    upsertDirectoryHistoryInStore(store, absDir, {
      ...event,
      gilPath: absGil,
    });
  });
}

export function clearDirectoryHistory(dataDir, opts = {}) {
  const onlyDirPath = typeof opts?.dirPath === 'string' && opts.dirPath.trim()
    ? resolve(opts.dirPath.trim())
    : null;
  let clearedCount = 0;
  writeWorkbenchStore(dataDir, store => {
    const hist = store.directoryHistory && typeof store.directoryHistory === 'object'
      ? store.directoryHistory
      : {};
    if (onlyDirPath) {
      const targetKey = normPathKey(onlyDirPath);
      if (hist[targetKey]) {
        const files = hist[targetKey].files && typeof hist[targetKey].files === 'object'
          ? hist[targetKey].files
          : {};
        clearedCount = Object.keys(files).length || 1;
        delete hist[targetKey];
      }
      store.directoryHistory = hist;
    } else {
      clearedCount = Object.values(hist).reduce((sum, rec) => {
        const files = rec?.files && typeof rec.files === 'object' ? rec.files : {};
        return sum + Object.keys(files).length;
      }, 0) || Object.keys(hist).length;
      store.directoryHistory = {};
    }
  });
  return { clearedCount, dirPath: onlyDirPath };
}

export function rememberTargetDir(dataDir, wsPath, dirOrGilPath) {
  const cleaned = cleanInputPath(dirOrGilPath);
  if (!cleaned) {
    throw new Error('请输入有效的文件夹目录路径。');
  }
  const absInput = isAbsolute(cleaned) ? resolve(cleaned) : resolve(wsPath, cleaned);
  if (!existsSync(absInput)) {
    throw new Error(`目录或文件不存在: ${absInput}`);
  }
  const st = statSync(absInput);
  let absDir = absInput;
  let explicitGil = null;
  if (st.isFile()) {
    if (extname(absInput).toLowerCase() !== '.gil') {
      throw new Error(`请选择文件夹目录或 .gil 文件，当前路径不是目录或 .gil: ${absInput}`);
    }
    absDir = dirname(absInput);
    explicitGil = absInput;
  } else if (!st.isDirectory()) {
    throw new Error(`路径不是有效目录: ${absInput}`);
  }

  const gilsInDir = scanFilesByExt(absDir, name => name.toLowerCase().endsWith('.gil'), 3, 120);
  const wsKey = normPathKey(wsPath);
  let selectedGil = explicitGil;

  writeWorkbenchStore(dataDir, store => {
    const entry = store.byWorkspace[wsKey] || { activeGilDir: null, activeTargetGil: null, recentDirs: [], recentGils: [] };
    entry.activeGilDir = absDir;
    entry.targetGilCleared = false;
    entry.recentDirs = [
      absDir,
      ...(entry.recentDirs || []).filter(p => normPathKey(p) !== normPathKey(absDir)),
    ].slice(0, 15);
    store.globalRecentDirs = [
      absDir,
      ...(store.globalRecentDirs || []).filter(p => normPathKey(p) !== normPathKey(absDir)),
    ].slice(0, 25);

    if (!selectedGil) {
      if (entry.activeTargetGil && existsSync(entry.activeTargetGil) && isPathInsideDir(absDir, entry.activeTargetGil)) {
        selectedGil = resolve(entry.activeTargetGil);
      } else {
        selectedGil = gilsInDir[0] || null;
      }
    }
    entry.activeTargetGil = selectedGil;
    if (selectedGil) {
      entry.recentGils = [
        selectedGil,
        ...(entry.recentGils || []).filter(p => normPathKey(p) !== normPathKey(selectedGil)),
      ].slice(0, 12);
      store.globalRecentGils = [
        selectedGil,
        ...(store.globalRecentGils || []).filter(p => normPathKey(p) !== normPathKey(selectedGil)),
      ].slice(0, 20);
    }
    store.byWorkspace[wsKey] = entry;

    upsertDirectoryHistoryInStore(
      store,
      absDir,
      selectedGil
        ? {
            gilPath: selectedGil,
            type: 'import',
            label: '导入接入',
            detail: explicitGil ? '通过文件路径接入目录并选中' : '接入目录并加载',
          }
        : null
    );
  });

  return { dirPath: absDir, selectedGilPath: selectedGil, gilCount: gilsInDir.length };
}

export function rememberTargetGil(dataDir, wsPath, gilPath, opts = {}) {
  const cleaned = cleanInputPath(gilPath);
  const absGil = isAbsolute(cleaned) ? resolve(cleaned) : resolve(wsPath, cleaned);
  if (!existsSync(absGil)) {
    throw new Error(`.gil file not found: ${absGil}`);
  }
  if (extname(absGil).toLowerCase() !== '.gil') {
    throw new Error(`Expected a .gil file, got: ${absGil}`);
  }
  const gilDir = dirname(absGil);
  const wsKey = normPathKey(wsPath);
  writeWorkbenchStore(dataDir, store => {
    const entry = store.byWorkspace[wsKey] || { activeGilDir: null, activeTargetGil: null, recentDirs: [], recentGils: [] };
    entry.activeTargetGil = absGil;
    entry.targetGilCleared = false;
    if (!entry.activeGilDir || !isPathInsideDir(entry.activeGilDir, absGil) || opts.updateActiveDir === true) {
      entry.activeGilDir = gilDir;
    }
    entry.recentDirs = [
      entry.activeGilDir,
      ...(entry.recentDirs || []).filter(p => normPathKey(p) !== normPathKey(entry.activeGilDir)),
    ].slice(0, 15);
    entry.recentGils = [
      absGil,
      ...(entry.recentGils || []).filter(p => normPathKey(p) !== normPathKey(absGil)),
    ].slice(0, 12);
    store.byWorkspace[wsKey] = entry;
    store.globalRecentDirs = [
      gilDir,
      ...(store.globalRecentDirs || []).filter(p => normPathKey(p) !== normPathKey(gilDir)),
    ].slice(0, 25);
    store.globalRecentGils = [
      absGil,
      ...(store.globalRecentGils || []).filter(p => normPathKey(p) !== normPathKey(absGil)),
    ].slice(0, 20);
    if (!opts.skipHistory) {
      upsertDirectoryHistoryInStore(store, entry.activeGilDir || gilDir, {
        gilPath: absGil,
        type: 'import',
        label: '导入接入',
        detail: opts.historyDetail || '选中为目标 .gil',
      });
    }
  });
  return absGil;
}

export function clearTargetGil(dataDir, wsPath) {
  const wsKey = normPathKey(wsPath);
  writeWorkbenchStore(dataDir, store => {
    const entry = store.byWorkspace[wsKey] || { activeGilDir: null, activeTargetGil: null, recentDirs: [], recentGils: [] };
    entry.activeTargetGil = null;
    entry.targetGilCleared = true;
    store.byWorkspace[wsKey] = entry;
  });
  return { cleared: true };
}

let cachedGenshinVer = null;
let cachedGenshinVerAt = 0;
const GENSHIN_VER_CACHE_TTL_MS = 30_000;

function getCachedGenshinVersionInfo() {
  const now = Date.now();
  if (!cachedGenshinVer || now - cachedGenshinVerAt > GENSHIN_VER_CACHE_TTL_MS) {
    cachedGenshinVer = readGenshinVersionInfo();
    cachedGenshinVerAt = now;
  }
  return cachedGenshinVer;
}

export function queryWebJson(webOrigin, pathName, method = 'GET', bodyObj = null, timeoutMs = 2500, extraHeaders = null) {
  return new Promise(resolveRes => {
    try {
      const url = new URL(pathName, webOrigin);
      const payload = bodyObj ? Buffer.from(JSON.stringify(bodyObj), 'utf8') : null;
      const headers = {
        ...(payload
          ? { 'content-type': 'application/json; charset=utf-8', 'content-length': payload.length }
          : {}),
        ...(extraHeaders && typeof extraHeaders === 'object' ? extraHeaders : {}),
      };
      const req = httpRequest(
        {
          hostname: url.hostname,
          port: url.port || 80,
          path: url.pathname + url.search,
          method,
          timeout: timeoutMs,
          headers,
        },
        res => {
          const chunks = [];
          res.on('data', c => chunks.push(c));
          res.on('end', () => {
            try {
              const text = Buffer.concat(chunks).toString('utf8');
              resolveRes({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data: JSON.parse(text) });
            } catch {
              resolveRes({ ok: false, status: res.statusCode, data: null });
            }
          });
        }
      );
      req.on('error', () => resolveRes({ ok: false, status: 0, data: null }));
      req.on('timeout', () => {
        req.destroy();
        resolveRes({ ok: false, status: 0, data: null });
      });
      if (payload) req.write(payload);
      req.end();
    } catch {
      resolveRes({ ok: false, status: 0, data: null });
    }
  });
}

/**
 * Resolve extracted plaintext `.lua` disk files corresponding to `.save.json` `assets.scripts`.
 */
export function resolveSaveScriptDiskMapping(wsPath, absSavePath, scriptsInput = []) {
  const saveDir = absSavePath ? dirname(resolve(absSavePath)) : null;
  const luaDir = saveDir ? join(saveDir, 'lua') : null;
  const rawScripts = Array.isArray(scriptsInput) ? scriptsInput : [];

  return rawScripts.map((sc, idx) => {
    const src = typeof sc?.source === 'string'
      ? sc.source
      : (typeof sc?.code === 'string' ? sc.code : '');
    const compatMatches = src.match(/qxqy-sim-compat/g);
    const compatShimCount = compatMatches ? compatMatches.length : 0;
    const scriptPath = typeof sc?.path === 'string' ? sc.path.trim() : '';

    let diskPath = null;
    if (scriptPath && saveDir) {
      const normalizedRel = scriptPath.replace(/^[\\/]+/, '').replaceAll('\\', '/');
      const candidates = [];
      if (luaDir) {
        candidates.push({ abs: resolve(luaDir, normalizedRel), base: saveDir });
        candidates.push({ abs: resolve(luaDir, basename(normalizedRel)), base: saveDir });
      }
      if (wsPath) {
        candidates.push({ abs: resolve(wsPath, normalizedRel), base: resolve(wsPath) });
      }
      for (const cand of candidates) {
        if (isPathInsideDir(cand.base, cand.abs) && existsSync(cand.abs)) {
          try {
            if (statSync(cand.abs).isFile()) {
              diskPath = cand.abs;
              break;
            }
          } catch {}
        }
      }
    }

    return {
      id: sc?.id ?? `script-${idx + 1}`,
      guid: sc?.guid ?? null,
      name: sc?.name ?? null,
      path: scriptPath || null,
      bytes: Buffer.byteLength(src, 'utf8'),
      lines: src ? src.split(/\r?\n/).length : 0,
      hasCompatShim: compatShimCount > 0,
      compatShimCount,
      diskPath,
      diskRelPath: diskPath && wsPath ? toRelPosix(wsPath, diskPath) : null,
    };
  });
}

function inspectSaveFile(wsPath, absSavePath) {
  if (!absSavePath || !existsSync(absSavePath)) return null;
  let parsed = null;
  try {
    parsed = JSON.parse(readFileSync(absSavePath, 'utf8'));
  } catch {
    return null;
  }
  const pendingChanges = Array.isArray(parsed?.controlGuidChanges) ? parsed.controlGuidChanges : [];
  const serverChildren = parsed?.assets?.server?.root?.children?.length || 0;
  const clientTemplates = parsed?.assets?.client?.root?.children?.length || 0;
  const rawScripts = Array.isArray(parsed?.assets?.scripts) ? parsed.assets.scripts : [];
  const scriptCount = rawScripts.length;
  const serverLogicRuleCount = Array.isArray(parsed?.serverLogic?.rules) ? parsed.serverLogic.rules.length : 0;
  const candidateLuaDir = join(dirname(absSavePath), 'lua');
  const luaDir = existsSync(candidateLuaDir) ? candidateLuaDir : null;
  const scripts = resolveSaveScriptDiskMapping(wsPath, absSavePath, rawScripts);
  const hasCompatShim = scripts.some(s => s.hasCompatShim);
  return {
    absPath: absSavePath,
    relPath: toRelPosix(wsPath, absSavePath),
    name: parsed?.meta?.name || basename(absSavePath, '.save.json'),
    activeAssetType: parsed?.activeAssetType || 'server-control-template',
    pendingGuidChangeCount: pendingChanges.length,
    pendingGuidChanges: pendingChanges,
    serverChildCount: serverChildren,
    clientTemplateCount: clientTemplates,
    scriptCount,
    serverLogicRuleCount,
    luaDir,
    luaDirRelPath: luaDir ? toRelPosix(wsPath, luaDir) : null,
    hasCompatShim,
    scripts,
  };
}

function findBridgeForSave(wsPath, absSavePath, allBridgePaths) {
  if (!absSavePath) return null;
  const saveKey = normPathKey(absSavePath);

  // 1. Check sibling gil-ui-bridge.json in the same directory first
  const sibling = join(dirname(absSavePath), 'gil-ui-bridge.json');
  const candidates = existsSync(sibling)
    ? [sibling, ...allBridgePaths.filter(p => normPathKey(p) !== normPathKey(sibling))]
    : allBridgePaths;

  for (const bp of candidates) {
    try {
      const manifest = JSON.parse(readFileSync(bp, 'utf8'));
      if (manifest?.format !== 'qxqy-gil-ui-bridge') continue;
      const recordedSave = manifest?.artifacts?.savePath;
      if (recordedSave && normPathKey(recordedSave) === saveKey) {
        return { bridgePath: bp, bridgeRelPath: toRelPosix(wsPath, bp), manifest };
      }
      if (normPathKey(dirname(bp)) === normPathKey(dirname(absSavePath))) {
        return { bridgePath: bp, bridgeRelPath: toRelPosix(wsPath, bp), manifest };
      }
    } catch {}
  }
  return null;
}

const gilSummaryCache = new Map(); // cacheKey -> summary
const GIL_SUMMARY_CACHE_MAX = 32;

function summarizeGilFile(absGilPath) {
  const stat = statSync(absGilPath);
  const cacheKey = `${normPathKey(absGilPath)}:${stat.mtimeMs}:${stat.size}`;
  if (gilSummaryCache.has(cacheKey)) {
    const cached = gilSummaryCache.get(cacheKey);
    gilSummaryCache.delete(cacheKey);
    gilSummaryCache.set(cacheKey, cached);
    return cached;
  }
  const buf = readFileSync(absGilPath);
  const catalog = catalogGilUiUnits(buf);
  const readonlyCtx = extractGilReadonlyContext(buf);
  const mountedScriptIdSet = new Set();
  for (const u of catalog.units || []) {
    for (const sid of u.mountedScriptIds || []) mountedScriptIdSet.add(sid);
  }
  const scripts = (catalog.scripts || []).map(sc => ({
    id: sc.id,
    displayName: sc.displayName,
    relPath: sc.relPath,
    mounted: mountedScriptIdSet.has(sc.id),
    lineCount: sc.lineCount || 0,
  }));
  const summary = {
    path: absGilPath,
    fileName: basename(absGilPath),
    sizeBytes: stat.size,
    sha256: createHash('sha256').update(buf).digest('hex'),
    stageId: catalog.stageId,
    levelName: catalog.levelName || basename(absGilPath, '.gil'),
    defaultLayoutId: catalog.defaultLayoutId,
    summary: catalog.summary,
    readonlySummary: readonlyCtx.summary,
    readonlyPreview: {
      customVarNames: (readonlyCtx.customVariables?.uniqueNames || []).slice(0, 12),
      signalNames: (readonlyCtx.signals?.uniqueNames || []).slice(0, 12),
      localizationKeys: (readonlyCtx.localization?.keys || []).slice(0, 8),
    },
    scripts,
    units: catalog.units.map(u => ({
      unitId: u.unitId,
      unitType: u.unitType,
      rootId: u.rootId,
      name: u.name,
      widgetCount: u.widgetCount,
      mountedScriptCount: u.mountedScriptIds.length,
      referencedTemplateIds: u.referencedTemplateIds || [],
      gridItemTemplateIds: u.gridItemTemplateIds || [],
      transitiveTemplateIds: u.transitiveTemplateIds || [],
    })),
  };
  gilSummaryCache.set(cacheKey, summary);
  if (gilSummaryCache.size > GIL_SUMMARY_CACHE_MAX) {
    const oldestKey = gilSummaryCache.keys().next().value;
    gilSummaryCache.delete(oldestKey);
  }
  return summary;
}

/**
 * Build complete live workbench state for the MCP App panel:
 *   - discovered workspace .gil files + remembered recent external .gil files
 *   - active target .gil overview & extractable UI units
 *   - current editor active .save.json + provenance (new project vs extracted from which .gil & units)
 *   - computed placement intent (in-place-replace vs cross-stage-add)
 */
export async function buildGilWorkbenchState({ dataDir, workspace, defaultWorkspace, webOrigin }) {
  const instInfo = resolveStudioInstance(dataDir, defaultWorkspace || workspace);
  const wsPath = resolve(workspace || instInfo.activeWorkspace);
  const wsKey = normPathKey(wsPath);
  const store = readWorkbenchStore(dataDir);
  const wsEntry = store.byWorkspace[wsKey] || { activeGilDir: null, activeTargetGil: null, recentDirs: [], recentGils: [] };

  const workspaceSaves = scanFilesByExt(wsPath, name => name.toLowerCase().endsWith('.save.json'), 4, 80)
    .sort((a, b) => {
      let mtA = 0;
      let mtB = 0;
      try { mtA = statSync(a).mtimeMs; } catch {}
      try { mtB = statSync(b).mtimeMs; } catch {}
      return mtB - mtA;
    });
  const workspaceBridges = scanFilesByExt(wsPath, name => name === 'gil-ui-bridge.json', 4, 80);

  // Collect candidate .gil directories: active dir, workspace, remembered dirs, history dirs, legacy recent .gil parent dirs
  const dirCandidatesMap = new Map();
  const targetActiveDirKey = wsEntry.activeGilDir ? normPathKey(resolve(wsEntry.activeGilDir)) : null;
  const addDirCandidate = (rawDir, inWorkspace = false) => {
    if (!rawDir) return;
    const absDir = resolve(rawDir);
    if (!existsSync(absDir)) return;
    try {
      if (!statSync(absDir).isDirectory()) return;
    } catch {
      return;
    }
    const key = normPathKey(absDir);
    if (dirCandidatesMap.has(key)) return;
    const isActiveCandidate = key === targetActiveDirKey || (!targetActiveDirKey && key === wsKey);
    const gilsHere = isActiveCandidate
      ? scanFilesByExt(absDir, name => name.toLowerCase().endsWith('.gil'), 3, 120)
      : [];
    dirCandidatesMap.set(key, {
      path: absDir,
      dirName: basename(absDir) || absDir,
      relPath: toRelPosix(wsPath, absDir),
      inWorkspace: inWorkspace || key === wsKey,
      gilCount: gilsHere.length,
    });
  };

  if (wsEntry.activeGilDir) addDirCandidate(wsEntry.activeGilDir);
  addDirCandidate(wsPath, true);
  for (const d of [...(wsEntry.recentDirs || []), ...(store.globalRecentDirs || [])]) {
    addDirCandidate(d);
  }
  for (const rec of Object.values(store.directoryHistory || {})) {
    if (rec?.dirPath) addDirCandidate(rec.dirPath);
  }
  for (const g of [...(wsEntry.recentGils || []), ...(store.globalRecentGils || [])]) {
    if (g && existsSync(g)) addDirCandidate(dirname(g));
  }
  const availableDirs = [...dirCandidatesMap.values()];

  let activeGilDir = null;
  if (wsEntry.activeGilDir && existsSync(wsEntry.activeGilDir)) {
    try {
      if (statSync(wsEntry.activeGilDir).isDirectory()) activeGilDir = resolve(wsEntry.activeGilDir);
    } catch {}
  }
  if (!activeGilDir && wsEntry.activeTargetGil && existsSync(wsEntry.activeTargetGil)) {
    activeGilDir = dirname(resolve(wsEntry.activeTargetGil));
  }
  if (!activeGilDir) {
    activeGilDir = wsPath;
  }

  // Scan .gil files inside the active .gil directory
  const activeDirGils = scanFilesByExt(activeGilDir, name => name.toLowerCase().endsWith('.gil'), 3, 120)
    .sort((a, b) => {
      const relA = toRelPosix(activeGilDir, a);
      const relB = toRelPosix(activeGilDir, b);
      const depthA = relA.split('/').length;
      const depthB = relB.split('/').length;
      if (depthA !== depthB) return depthA - depthB;
      return relA.localeCompare(relB, 'zh-CN');
    });

  const availableGils = activeDirGils.map(p => ({
    path: p,
    relPath: toRelPosix(activeGilDir, p),
    workspaceRelPath: toRelPosix(wsPath, p),
    dirPath: dirname(p),
    inWorkspace: isPathInsideDir(wsPath, p),
    fileName: basename(p),
  }));

  let activeTargetGilPath = null;
  if (wsEntry.targetGilCleared === true) {
    activeTargetGilPath = null;
  } else if (
    wsEntry.activeTargetGil &&
    existsSync(wsEntry.activeTargetGil) &&
    isPathInsideDir(activeGilDir, wsEntry.activeTargetGil)
  ) {
    activeTargetGilPath = resolve(wsEntry.activeTargetGil);
  } else {
    activeTargetGilPath = availableGils[0]?.path || null;
  }

  const genshinVersionInfo = getCachedGenshinVersionInfo();

  // Build structured directory + file history for the workbench UI
  const history = Object.values(store.directoryHistory || {})
    .filter(rec => rec && rec.dirPath)
    .map(rec => {
      const files = Object.values(rec.files || {})
        .filter(f => f && f.gilPath)
        .map(f => {
          const actions = Array.isArray(f.actions) ? f.actions : [];
          const types = [...new Set(actions.map(a => a.type))];
          return {
            gilPath: f.gilPath,
            fileName: f.fileName || basename(f.gilPath),
            levelName: f.levelName || null,
            exists: existsSync(f.gilPath),
            lastActionAt: f.lastActionAt || actions[0]?.timestamp || null,
            types,
            actions: actions.slice(0, 8),
          };
        })
        .sort((a, b) => String(b.lastActionAt || '').localeCompare(String(a.lastActionAt || '')));
      const counts = { import: 0, process: 0, export: 0 };
      for (const f of files) {
        if (f.types.includes('import')) counts.import++;
        if (f.types.includes('process')) counts.process++;
        if (f.types.includes('export')) counts.export++;
      }
      return {
        dirPath: rec.dirPath,
        dirName: rec.dirName || basename(rec.dirPath) || rec.dirPath,
        exists: existsSync(rec.dirPath),
        isActiveDir: normPathKey(rec.dirPath) === normPathKey(activeGilDir),
        lastActiveAt: rec.lastActiveAt || files[0]?.lastActionAt || null,
        counts,
        files,
      };
    })
    .sort((a, b) => String(b.lastActiveAt || '').localeCompare(String(a.lastActiveAt || '')));

  let targetGil = null;
  let targetGilError = null;
  if (activeTargetGilPath) {
    try {
      targetGil = summarizeGilFile(activeTargetGilPath);
    } catch (err) {
      targetGilError = err?.message || String(err);
    }
  }

  // Query live beyond-simulator-web state (read-only) to identify active save file
  let liveWebArchivePath = null;
  let webStateOk = false;
  if (webOrigin) {
    const webRes = await queryWebJson(webOrigin, '/api/state');
    if (webRes.ok && webRes.data?.ok) {
      webStateOk = true;
      const val = webRes.data.value || {};
      const candidatePath = val.activePath || val.archivePath || val.currentPath || val.path || val.savePath || null;
      if (typeof candidatePath === 'string' && candidatePath.trim()) {
        liveWebArchivePath = isAbsolute(candidatePath)
          ? resolve(candidatePath)
          : resolve(wsPath, candidatePath);
      }
    }
  }

  const saveInfos = workspaceSaves.map(p => inspectSaveFile(wsPath, p)).filter(Boolean);
  const currentSaveAbs = (liveWebArchivePath && existsSync(liveWebArchivePath))
    ? liveWebArchivePath
    : (saveInfos[0]?.absPath || null);
  const currentSave = currentSaveAbs ? inspectSaveFile(wsPath, currentSaveAbs) : null;

  // Determine provenance of current save
  const matchedBridge = currentSave ? findBridgeForSave(wsPath, currentSave.absPath, workspaceBridges) : null;
  let provenance = {
    originType: 'none', // 'none' | 'new-project' | 'gil-extracted'
    label: '当前工作区暂无可识别的 .save.json 存档',
    sourceGilPath: null,
    sourceGilLevelName: null,
    sourceGilSha256: null,
    unitNames: [],
    unitIds: [],
    bridgePath: null,
    bridgeRelPath: null,
  };

  if (currentSave) {
    if (matchedBridge) {
      const m = matchedBridge.manifest;
      const units = Array.isArray(m.units) ? m.units : [];
      provenance = {
        originType: 'gil-extracted',
        label: `提取自 ${m.sourceGil?.levelName || (m.sourceGil?.path ? basename(m.sourceGil.path) : '未知 .gil')}`,
        sourceGilPath: m.sourceGil?.path || null,
        sourceGilLevelName: m.sourceGil?.levelName || null,
        sourceGilSha256: m.sourceGil?.sha256 || null,
        unitNames: units.filter(u => !u.autoIncluded).map(u => u.name),
        autoIncludedUnitNames: units.filter(u => u.autoIncluded).map(u => u.name),
        unitIds: units.map(u => u.unitId),
        bridgePath: matchedBridge.bridgePath,
        bridgeRelPath: matchedBridge.bridgeRelPath,
      };
    } else {
      provenance = {
        originType: 'new-project',
        label: '新建工程（独立绘制，无 .gil 提取溯源）',
        sourceGilPath: null,
        sourceGilLevelName: null,
        sourceGilSha256: null,
        unitNames: [],
        autoIncludedUnitNames: [],
        unitIds: [],
        bridgePath: null,
        bridgeRelPath: null,
      };
    }
  }

  // Compute placement intent by comparing provenance.sourceGil vs active targetGil
  let placementIntent = {
    mode: 'add',
    kind: 'cross-stage-add', // 'in-place-replace' | 'cross-stage-add' | 'unavailable'
    sameSourceGil: false,
    title: '跨关置入（新增并自动处理 GUID 冲突）',
    description: '将作为独立客户端 UI 新增置入目标 .gil，发生 GUID 冲突时自动安全重映射并校准 Lua 源码。',
  };

  if (!targetGil && currentSave) {
    placementIntent = {
      mode: 'create-new',
      kind: 'create-new-gil',
      sameSourceGil: false,
      title: `新建导出（${genshinVersionInfo.gameVersion} 超限模式）`,
      description: `当前未挂载目标 .gil，点击「一键导出全新 .gil」将基于本地原神 ${genshinVersionInfo.gameVersion} 超限模式空白骨架直接生成全新 .gil 到工作区 gil-exported/。`,
    };
  } else if (!currentSave || !targetGil) {
    placementIntent = {
      mode: 'add',
      kind: 'unavailable',
      sameSourceGil: false,
      title: '请先在编辑器打开或保存 .save.json',
      description: '',
    };
  } else if (provenance.originType === 'gil-extracted') {
    const pathMatches = Boolean(
      provenance.sourceGilPath &&
      normPathKey(provenance.sourceGilPath) === normPathKey(targetGil.path)
    );
    const shaMatches = Boolean(
      provenance.sourceGilSha256 &&
      targetGil.sha256 &&
      provenance.sourceGilSha256 === targetGil.sha256
    );
    const sameGil = pathMatches || shaMatches;
    if (sameGil) {
      placementIntent = {
        mode: 'replace',
        kind: 'in-place-replace',
        sameSourceGil: true,
        title: '原位回写（保留原 GUID 与布局槽位）',
        description: `当前存档与目标 .gil 同源，将使用 ${provenance.bridgeRelPath} 原位无损替换对应 UI 单元并保留原始 GUID。`,
      };
    } else {
      placementIntent = {
        mode: 'add',
        kind: 'cross-stage-add',
        sameSourceGil: false,
        title: '跨关置入（新增并自动处理 GUID 冲突）',
        description: '来源 .gil 与当前目标 .gil 不同，将以新增模式置入并自动处理 GUID 碰撞重映射与 Lua 校准。',
      };
    }
  }

  return {
    activeWorkspace: wsPath,
    activeInstanceId: instInfo.activeInstanceId,
    activeInstance: instInfo.activeInstance,
    instances: instInfo.instances,
    webStateOk,
    activeGilDir,
    availableDirs,
    availableGils,
    activeTargetGilPath,
    targetGilCleared: Boolean(wsEntry.targetGilCleared),
    targetGil,
    targetGilError,
    genshinVersionInfo,
    history,
    availableSaves: saveInfos.map(s => ({
      relPath: s.relPath,
      name: s.name,
      pendingGuidChangeCount: s.pendingGuidChangeCount,
    })),
    currentSave,
    provenance,
    placementIntent,
  };
}

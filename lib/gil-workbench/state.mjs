// SPDX-License-Identifier: GPL-3.0-or-later
// Workspace .gil discovery, recent target persistence, save provenance detection,
// and read-only beyond-simulator-web state bridge for the MCP App workbench.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { catalogGilUiUnits, extractGilReadonlyContext } from '../gil-parser/index.mjs';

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

function sha256File(filePath) {
  try {
    return createHash('sha256').update(readFileSync(filePath)).digest('hex');
  } catch {
    return null;
  }
}

export function scanFilesByExt(rootDir, matchFn, maxDepth = 4, maxFiles = 120) {
  const results = [];
  const walk = (dir, depth) => {
    if (depth > maxDepth || results.length >= maxFiles) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (results.length >= maxFiles) break;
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

export function readWorkbenchStore(dataDir) {
  const file = join(dataDir, 'gil-workbench.json');
  try {
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return {
          byWorkspace: parsed.byWorkspace || {},
          globalRecentGils: Array.isArray(parsed.globalRecentGils) ? parsed.globalRecentGils : [],
        };
      }
    }
  } catch {}
  return { byWorkspace: {}, globalRecentGils: [] };
}

export function writeWorkbenchStore(dataDir, mutator) {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, 'gil-workbench.json');
  const store = readWorkbenchStore(dataDir);
  mutator(store);
  writeFileSync(file, JSON.stringify(store, null, 2) + '\n', 'utf8');
  return store;
}

export function rememberTargetGil(dataDir, wsPath, gilPath) {
  const absGil = isAbsolute(gilPath) ? resolve(gilPath) : resolve(wsPath, gilPath);
  if (!existsSync(absGil)) {
    throw new Error(`.gil file not found: ${absGil}`);
  }
  if (extname(absGil).toLowerCase() !== '.gil') {
    throw new Error(`Expected a .gil file, got: ${absGil}`);
  }
  const wsKey = normPathKey(wsPath);
  writeWorkbenchStore(dataDir, store => {
    const entry = store.byWorkspace[wsKey] || { activeTargetGil: null, recentGils: [] };
    entry.activeTargetGil = absGil;
    entry.recentGils = [
      absGil,
      ...(entry.recentGils || []).filter(p => normPathKey(p) !== normPathKey(absGil)),
    ].slice(0, 12);
    store.byWorkspace[wsKey] = entry;
    store.globalRecentGils = [
      absGil,
      ...(store.globalRecentGils || []).filter(p => normPathKey(p) !== normPathKey(absGil)),
    ].slice(0, 20);
  });
  return absGil;
}

export function queryWebJson(webOrigin, pathName, method = 'GET', bodyObj = null, timeoutMs = 2500) {
  return new Promise(resolveRes => {
    try {
      const url = new URL(pathName, webOrigin);
      const payload = bodyObj ? Buffer.from(JSON.stringify(bodyObj), 'utf8') : null;
      const req = httpRequest(
        {
          hostname: url.hostname,
          port: url.port || 80,
          path: url.pathname + url.search,
          method,
          timeout: timeoutMs,
          headers: payload
            ? { 'content-type': 'application/json; charset=utf-8', 'content-length': payload.length }
            : {},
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
  const scriptCount = Array.isArray(parsed?.assets?.scripts) ? parsed.assets.scripts.length : 0;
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

function summarizeGilFile(absGilPath) {
  const buf = readFileSync(absGilPath);
  const stat = statSync(absGilPath);
  const catalog = catalogGilUiUnits(buf);
  const readonlyCtx = extractGilReadonlyContext(buf);
  return {
    path: absGilPath,
    fileName: basename(absGilPath),
    sizeBytes: stat.size,
    sha256: createHash('sha256').update(buf).digest('hex'),
    stageId: catalog.stageId,
    levelName: catalog.levelName || basename(absGilPath, '.gil'),
    defaultLayoutId: catalog.defaultLayoutId,
    summary: catalog.summary,
    readonlySummary: readonlyCtx.summary,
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
}

/**
 * Build complete live workbench state for the MCP App panel:
 *   - discovered workspace .gil files + remembered recent external .gil files
 *   - active target .gil overview & extractable UI units
 *   - current editor active .save.json + provenance (new project vs extracted from which .gil & units)
 *   - computed placement intent (in-place-replace vs cross-stage-add)
 */
export async function buildGilWorkbenchState({ dataDir, workspace, webOrigin }) {
  const wsPath = resolve(workspace);
  const wsKey = normPathKey(wsPath);
  const store = readWorkbenchStore(dataDir);
  const wsEntry = store.byWorkspace[wsKey] || { activeTargetGil: null, recentGils: [] };

  const workspaceGils = scanFilesByExt(wsPath, name => name.toLowerCase().endsWith('.gil'), 4, 80);
  const workspaceSaves = scanFilesByExt(wsPath, name => name.toLowerCase().endsWith('.save.json'), 4, 80);
  const workspaceBridges = scanFilesByExt(wsPath, name => name === 'gil-ui-bridge.json', 4, 80);

  // Merge workspace .gil files + remembered recent .gil files (deduped, existing only)
  const gilCandidatesMap = new Map();
  for (const p of workspaceGils) {
    gilCandidatesMap.set(normPathKey(p), {
      path: p,
      relPath: toRelPosix(wsPath, p),
      inWorkspace: true,
      fileName: basename(p),
    });
  }
  for (const p of [...(wsEntry.recentGils || []), ...(store.globalRecentGils || [])]) {
    if (!p || !existsSync(p)) continue;
    const key = normPathKey(p);
    if (!gilCandidatesMap.has(key)) {
      gilCandidatesMap.set(key, {
        path: resolve(p),
        relPath: toRelPosix(wsPath, p),
        inWorkspace: false,
        fileName: basename(p),
      });
    }
  }
  const availableGils = [...gilCandidatesMap.values()];

  let activeTargetGilPath = wsEntry.activeTargetGil && existsSync(wsEntry.activeTargetGil)
    ? resolve(wsEntry.activeTargetGil)
    : (availableGils[0]?.path || null);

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
      const candidatePath = val.archivePath || val.currentPath || val.path || val.savePath || null;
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

  if (!currentSave || !targetGil) {
    placementIntent = {
      mode: 'add',
      kind: 'unavailable',
      sameSourceGil: false,
      title: !targetGil ? '请先接入目标 .gil' : '请先在编辑器打开或保存 .save.json',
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
    webStateOk,
    availableGils,
    activeTargetGilPath,
    targetGil,
    targetGilError,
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

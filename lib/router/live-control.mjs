// SPDX-License-Identifier: GPL-3.0-or-later
// Unified left-to-right live control bridge between MCP (AI) and the right-side Miliastra Simulator.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { applySimulatorLuaCompatShim } from '../gil-parser/lua-compat-shim.mjs';
import { buildGilWorkbenchState, resolveSaveScriptDiskMapping, resolveStudioInstance } from '../gil-workbench/state.mjs';
import { summarizeStudioSnapshot } from './frame-guard.mjs';

const LARGE_INLINE_SCRIPTS_BYTES = 48 * 1024;

function buildScriptWorkflowHint(currentSave) {
  const scripts = Array.isArray(currentSave?.scripts) ? currentSave.scripts : [];
  const withDisk = scripts.filter(s => Boolean(s?.diskPath));
  if (withDisk.length > 0) {
    const compatNote = currentSave?.hasCompatShim
      ? '（磁盘 .lua 为纯净源码，.save.json 内联源码含自动注入的 qxqy-sim-compat 兼容层，切勿手工 diff）'
      : '';
    return `检测到 ${withDisk.length} 个磁盘明文 .lua 文件${compatNote}：请直接用 read_file / edit_file 修改 workbench.currentSave.scripts[].diskPath，完成后调用 qxqy_live_control({ action: "script_sync_from_disk" }) 一键自动应用兼容补丁、写回 .save.json 并热重载右侧模拟器（可选 autoPlay: true）。`;
  }
  return '当前存档暂无磁盘明文 .lua 映射：请使用 qxqy_live_control({ action: "editor_get", scriptName/controlId }) 按需读取，并通过 editor_patch 修改（自动刷新右侧视图）。';
}

function toRelPosix(wsPath, absPath) {
  const rel = relative(wsPath, absPath);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return absPath;
  return rel.replaceAll('\\', '/');
}

const liveCaptures = new Map(); // captureId -> captureObj (max 5)
const MAX_LIVE_CAPTURES = 5;
let nextCaptureSeq = 1;

async function captureLivePlayFrame(callLiveEditorApi, extraArgs = {}) {
  const apiRes = await callLiveEditorApi('play', { action: 'capture', args: extraArgs });
  const raw = apiRes.data?.value ?? apiRes.data;
  if (typeof raw?.data !== 'string' || !raw.data.startsWith('iVBORw0KGgo')) {
    throw new Error('当前试玩未返回有效 PNG 帧（请确认右侧试玩已启动或先调用 play_control start）');
  }
  const captureId = `live-cap-${Date.now()}-${nextCaptureSeq++}`;
  const captureObj = {
    captureId,
    data: raw.data,
    scene: raw.scene,
    tree: Array.isArray(raw.tree) ? raw.tree : [],
    state: {
      width: raw.width,
      height: raw.height,
      frame: raw.frame,
      time: raw.time,
      paused: raw.paused,
    },
    canvasWidth: raw.width,
    canvasHeight: raw.height,
  };
  liveCaptures.set(captureId, captureObj);
  if (liveCaptures.size > MAX_LIVE_CAPTURES) {
    liveCaptures.delete(liveCaptures.keys().next().value);
  }
  return { captureId, captureObj, sessionId: apiRes.sessionId };
}

function readFreshSidecarAuth(dataDir, fallbackOrigin) {
  let raw = {};
  try {
    const stateFile = join(dataDir, 'workspaces.json');
    if (existsSync(stateFile)) {
      raw = JSON.parse(readFileSync(stateFile, 'utf8')) || {};
    }
  } catch {}
  return {
    proxyOrigin: raw.proxyOrigin || fallbackOrigin || 'http://127.0.0.1:4173',
    proxyToken: typeof raw.proxyToken === 'string' ? raw.proxyToken : '',
    raw,
  };
}

function sidecarRequest(proxyOrigin, method, reqPath, bodyObj = null, token = '', timeoutMs = 30000) {
  return new Promise((resolveReq, rejectReq) => {
    let parsed;
    try {
      parsed = new URL(proxyOrigin);
    } catch (err) {
      rejectReq(new Error(`Invalid sidecar proxyOrigin (${proxyOrigin}): ${err.message}`));
      return;
    }
    const headers = {};
    let bodyStr = null;
    if (token) headers['x-qxqy-token'] = token;
    if (bodyObj !== null && method !== 'GET' && method !== 'HEAD') {
      bodyStr = JSON.stringify(bodyObj);
      headers['content-type'] = 'application/json';
      headers['content-length'] = String(Buffer.byteLength(bodyStr, 'utf8'));
    }
    const req = httpRequest(
      {
        hostname: parsed.hostname,
        port: parsed.port || 80,
        path: reqPath,
        method,
        headers,
        timeout: timeoutMs,
      },
      res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : {};
          } catch {
            json = { raw: text };
          }
          resolveReq({ statusCode: res.statusCode || 200, data: json });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error(`Sidecar ${method} ${reqPath} timed out after ${timeoutMs}ms`)));
    req.on('error', err => {
      rejectReq(
        new Error(
          `无法连接右侧千星模拟器 Sidecar (${proxyOrigin}${reqPath}): ${err.message}。请确认右侧模拟器面板已开启或 Sidecar 正在运行。`
        )
      );
    });
    if (bodyStr !== null) req.write(bodyStr);
    req.end();
  });
}

function findMatchingScripts(snapshot, scriptQuery) {
  const q = String(scriptQuery || '').trim().toLowerCase();
  const rawScripts =
    (Array.isArray(snapshot?.assets?.scripts) && snapshot.assets.scripts) ||
    (Array.isArray(snapshot?.scripts) && snapshot.scripts) ||
    (Array.isArray(snapshot?.save?.assets?.scripts) && snapshot.save.assets.scripts) ||
    (Array.isArray(snapshot?.save?.scripts) && snapshot.save.scripts) ||
    [];
  return rawScripts.filter(s => {
    const id = String(s?.id ?? '').toLowerCase();
    const name = String(s?.name ?? '').toLowerCase();
    const path = String(s?.path ?? '').toLowerCase();
    return id === q || name === q || path === q || name.includes(q) || path.includes(q);
  });
}

function findMatchingControls(snapshot, controlQuery) {
  const q = String(controlQuery || '').trim().toLowerCase();
  const matches = [];
  const visit = (node, trail = []) => {
    if (!node || typeof node !== 'object' || matches.length >= 25) return;
    const id = String(node.id ?? node.guid ?? '').toLowerCase();
    const name = String(node.name ?? node.label ?? '').toLowerCase();
    if (id === q || name === q || id.includes(q) || name.includes(q)) {
      matches.push({ trail: trail.join(' > '), control: node });
    }
    const children = Array.isArray(node.children)
      ? node.children
      : Array.isArray(node.controls)
        ? node.controls
        : [];
    for (const child of children) {
      visit(child, [...trail, node.name || node.id || node.type || 'node']);
    }
  };
  const roots =
    snapshot?.ui?.roots ||
    snapshot?.ui?.controls ||
    snapshot?.ui?.widgets ||
    snapshot?.controls ||
    snapshot?.widgets ||
    snapshot?.rootControls ||
    snapshot?.save?.ui?.roots ||
    snapshot?.save?.ui?.controls ||
    snapshot?.save?.controls ||
    [];
  if (Array.isArray(roots)) {
    for (const root of roots) visit(root, []);
  } else if (snapshot?.ui && typeof snapshot.ui === 'object') {
    visit(snapshot.ui, []);
  }
  return matches;
}

export async function handleLiveControlCall(rawArgs, ctx) {
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
  const action = String(args.action || '').trim();
  if (!action) throw new Error('qxqy_live_control requires an action');

  const {
    dataDir,
    getActiveWorkspaceInfo,
    getProxyOrigin,
    resetBackendForWorkspace,
    handleAppToolCall,
    appCtx,
    toolResult,
  } = ctx;

  const baseInfo = getActiveWorkspaceInfo();
  const instInfo = resolveStudioInstance(dataDir, baseInfo.workspace);
  const activeWorkspace = instInfo.activeWorkspace;
  const auth = readFreshSidecarAuth(dataDir, getProxyOrigin(baseInfo.raw));

  const callLiveEditorApi = async (editorAction, payload = {}, sessionIdOverride = '') => {
    const res = await sidecarRequest(
      auth.proxyOrigin,
      'POST',
      '/__qxqy_live/editor_api',
      {
        action: editorAction,
        payload,
        ...(sessionIdOverride || args.sessionId ? { sessionId: sessionIdOverride || args.sessionId } : {}),
        workspace: activeWorkspace,
      },
      auth.proxyToken,
      30000
    );
    if (res.statusCode >= 400 || res.data?.ok === false) {
      const msg = res.data?.data?.error || res.data?.error || JSON.stringify(res.data);
      throw new Error(`右侧编辑器接口 /editor/api/${editorAction} 调用失败: ${msg}`);
    }
    return res.data;
  };

  const broadcastUi = async (event, payload = {}) => {
    try {
      const res = await sidecarRequest(
        auth.proxyOrigin,
        'POST',
        '/__qxqy_live/command',
        { event, payload },
        auth.proxyToken,
        5000
      );
      return res.data;
    } catch {
      return { ok: false, delivered: 0 };
    }
  };

  if (action === 'status') {
    const [liveRes, wbState] = await Promise.all([
      sidecarRequest(auth.proxyOrigin, 'GET', '/__qxqy_live/status', null, '', 8000).catch(err => ({
        statusCode: 0,
        data: { ok: false, error: err.message },
      })),
      buildGilWorkbenchState({
        dataDir,
        workspace: activeWorkspace,
        defaultWorkspace: baseInfo.workspace,
        webOrigin: auth.proxyOrigin,
      }),
    ]);
    return toolResult({
      ok: true,
      workspace: activeWorkspace,
      defaultWorkspace: baseInfo.workspace,
      activeInstanceId: instInfo.activeInstanceId,
      proxyOrigin: auth.proxyOrigin,
      hasProxyToken: Boolean(auth.proxyToken),
      live: liveRes.data,
      workflowHint: buildScriptWorkflowHint(wbState.currentSave),
      workbench: {
        activeInstanceId: wbState.activeInstanceId,
        instances: wbState.instances,
        currentSave: wbState.currentSave,
        targetGil: wbState.targetGil ? { fileName: wbState.targetGil.fileName, path: wbState.targetGil.path } : null,
      },
    });
  }

  if (action === 'editor_get') {
    const apiRes = await callLiveEditorApi('get', {});
    const snapshot = apiRes.data?.value ?? apiRes.data;

    if (typeof args.scriptName === 'string' && args.scriptName.trim()) {
      const matched = findMatchingScripts(snapshot, args.scriptName);
      return toolResult({
        ok: true,
        sessionId: apiRes.sessionId,
        workspace: apiRes.workspace,
        version: snapshot?.version ?? snapshot?.revision ?? null,
        scriptQuery: args.scriptName,
        matchCount: matched.length,
        scripts: matched,
      });
    }

    if (typeof args.controlId === 'string' && args.controlId.trim()) {
      const matched = findMatchingControls(snapshot, args.controlId);
      return toolResult({
        ok: true,
        sessionId: apiRes.sessionId,
        workspace: apiRes.workspace,
        version: snapshot?.version ?? snapshot?.revision ?? null,
        controlQuery: args.controlId,
        matchCount: matched.length,
        matches: matched,
      });
    }

    const section = String(args.section || 'summary').trim();
    if (section === 'full') {
      return toolResult({
        ok: true,
        sessionId: apiRes.sessionId,
        workspace: apiRes.workspace,
        snapshot,
      });
    }
    if (section === 'ui') {
      return toolResult({
        ok: true,
        sessionId: apiRes.sessionId,
        workspace: apiRes.workspace,
        version: snapshot?.version ?? snapshot?.revision ?? null,
        ui: snapshot?.ui ?? snapshot?.controls ?? snapshot?.widgets ?? snapshot?.save?.ui ?? null,
      });
    }
    if (section === 'scripts') {
      const scripts =
        snapshot?.assets?.scripts || snapshot?.scripts || snapshot?.save?.assets?.scripts || snapshot?.save?.scripts || [];
      const archiveRef = snapshot?.storage?.path || snapshot?.archivePath || '';
      const absSavePath = archiveRef
        ? (isAbsolute(archiveRef) ? resolve(archiveRef) : resolve(activeWorkspace, archiveRef))
        : null;
      const mappedScripts = absSavePath
        ? resolveSaveScriptDiskMapping(activeWorkspace, absSavePath, scripts)
        : [];
      const totalInlineBytes = scripts.reduce((sum, sc) => {
        const src = typeof sc?.source === 'string' ? sc.source : (typeof sc?.code === 'string' ? sc.code : '');
        return sum + Buffer.byteLength(src, 'utf8');
      }, 0);
      const hasDiskFile = mappedScripts.some(s => Boolean(s.diskPath));
      if (args.includeSource !== true && hasDiskFile && totalInlineBytes > LARGE_INLINE_SCRIPTS_BYTES) {
        return toolResult({
          ok: true,
          sessionId: apiRes.sessionId,
          workspace: apiRes.workspace,
          version: snapshot?.version ?? snapshot?.revision ?? null,
          omittedLargeInlineSource: true,
          totalInlineBytes,
          note: '脚本体积较大且本地已有明文 .lua 文件，请直接用 read_file / batch_search 读取 diskPath；修改后调用 qxqy_live_control({ action: "script_sync_from_disk" }) 同步。如需强行拉取内联源码请传 includeSource: true 或指定 scriptName。',
          scripts: mappedScripts,
        });
      }
      return toolResult({
        ok: true,
        sessionId: apiRes.sessionId,
        workspace: apiRes.workspace,
        version: snapshot?.version ?? snapshot?.revision ?? null,
        scripts,
        ...(mappedScripts.length > 0 ? { diskScripts: mappedScripts } : {}),
      });
    }
    if (section === 'serverLogic') {
      return toolResult({
        ok: true,
        sessionId: apiRes.sessionId,
        workspace: apiRes.workspace,
        version: snapshot?.version ?? snapshot?.revision ?? null,
        serverLogic: snapshot?.serverLogic ?? snapshot?.save?.serverLogic ?? null,
      });
    }
    if (section === 'guidChanges') {
      return toolResult({
        ok: true,
        sessionId: apiRes.sessionId,
        workspace: apiRes.workspace,
        version: snapshot?.version ?? snapshot?.revision ?? null,
        controlGuidChanges: snapshot?.controlGuidChanges ?? [],
      });
    }

    const summary = summarizeStudioSnapshot(snapshot);
    const archiveRef = snapshot?.storage?.path || snapshot?.archivePath || '';
    const absSavePath = archiveRef
      ? (isAbsolute(archiveRef) ? resolve(archiveRef) : resolve(activeWorkspace, archiveRef))
      : null;
    const rawScripts =
      snapshot?.assets?.scripts || snapshot?.scripts || snapshot?.save?.assets?.scripts || snapshot?.save?.scripts || [];
    const diskScripts = absSavePath && existsSync(absSavePath)
      ? resolveSaveScriptDiskMapping(activeWorkspace, absSavePath, rawScripts)
      : [];
    const hasCompatShim = diskScripts.some(s => s.hasCompatShim);
    const workflowHint = buildScriptWorkflowHint({ scripts: diskScripts, hasCompatShim });
    return toolResult({
      ok: true,
      sessionId: apiRes.sessionId,
      workspace: apiRes.workspace,
      summary,
      ...(diskScripts.length > 0 ? { diskScripts } : {}),
      workflowHint,
    });
  }

  if (action === 'editor_patch') {
    if (!args.op || typeof args.op !== 'object') {
      throw new Error('editor_patch requires an `op` object');
    }
    const op = { ...args.op };
    let targetSid = args.sessionId || '';
    if (!Number.isInteger(op.expectedRevision)) {
      const getRes = await callLiveEditorApi('get', {}, targetSid);
      targetSid = getRes.sessionId;
      const snap = getRes.data?.value ?? getRes.data;
      const rev = snap?.version ?? snap?.revision;
      if (Number.isInteger(rev)) {
        op.expectedRevision = rev;
      }
    }
    const patchRes = await callLiveEditorApi('patch', { op }, targetSid);
    let broadcast = null;
    if (args.refreshUi !== false) {
      broadcast = await broadcastUi('reload_editor', {
        sessionId: patchRes.sessionId,
        reason: 'editor_patch',
      });
      await broadcastUi('toast', { message: '✅ AI 已同步修改右侧编辑器' });
    }
    return toolResult({
      ok: true,
      sessionId: patchRes.sessionId,
      workspace: patchRes.workspace,
      result: patchRes.data?.value ?? patchRes.data,
      uiBroadcast: broadcast,
    });
  }

  if (action === 'editor_save') {
    let expectedRevision = args.expectedRevision;
    let targetSid = args.sessionId || '';
    if (!Number.isInteger(expectedRevision)) {
      const getRes = await callLiveEditorApi('get', {}, targetSid);
      targetSid = getRes.sessionId;
      const snap = getRes.data?.value ?? getRes.data;
      expectedRevision = snap?.version ?? snap?.revision;
    }
    const savePayload = {
      ...(args.path ? { path: args.path } : {}),
      ...(Number.isInteger(expectedRevision) ? { expectedRevision } : {}),
    };
    const saveRes = await callLiveEditorApi('save', savePayload, targetSid);
    const broadcast = await broadcastUi('reload_workbench', {
      reason: 'editor_save',
      saveRelPath: args.path || null,
      reloadFrame: false,
    });
    return toolResult({
      ok: true,
      sessionId: saveRes.sessionId,
      workspace: saveRes.workspace,
      result: saveRes.data?.value ?? saveRes.data,
      uiBroadcast: broadcast,
    });
  }

  if (action === 'editor_load') {
    if (typeof args.path !== 'string' || !args.path.trim()) {
      throw new Error('editor_load requires `path`');
    }
    const loadRes = await callLiveEditorApi('load-archive', {
      path: args.path.trim(),
      force: args.force !== false,
    });
    const broadcast = await broadcastUi('reload_editor', {
      sessionId: loadRes.sessionId,
      saveRelPath: args.path.trim(),
      reason: 'editor_load',
    });
    return toolResult({
      ok: true,
      sessionId: loadRes.sessionId,
      workspace: loadRes.workspace,
      result: loadRes.data?.value ?? loadRes.data,
      uiBroadcast: broadcast,
    });
  }

  if (action === 'script_sync_from_disk') {
    let absSavePath = null;
    if (typeof args.savePath === 'string' && args.savePath.trim()) {
      const rawPath = args.savePath.trim();
      absSavePath = isAbsolute(rawPath) ? resolve(rawPath) : resolve(activeWorkspace, rawPath);
    } else {
      try {
        const liveRes = await callLiveEditorApi('get', {}, args.sessionId || '');
        const snap = liveRes.data?.value ?? liveRes.data;
        const liveArchiveRef = snap?.storage?.path || snap?.archivePath || '';
        if (typeof liveArchiveRef === 'string' && liveArchiveRef.trim()) {
          const candidate = isAbsolute(liveArchiveRef)
            ? resolve(liveArchiveRef)
            : resolve(activeWorkspace, liveArchiveRef);
          if (existsSync(candidate)) absSavePath = candidate;
        }
      } catch {}
      if (!absSavePath) {
        const wbState = await buildGilWorkbenchState({
          dataDir,
          workspace: activeWorkspace,
          defaultWorkspace: baseInfo.workspace,
          webOrigin: auth.proxyOrigin,
        });
        absSavePath = wbState.currentSave?.absPath || null;
      }
    }

    if (!absSavePath || !existsSync(absSavePath)) {
      throw new Error(`未找到目标 .save.json 存档: ${absSavePath || '(空)'}`);
    }

    const saveRelPath = toRelPosix(activeWorkspace, absSavePath);
    const saveObj = JSON.parse(readFileSync(absSavePath, 'utf8'));
    const saveScripts = Array.isArray(saveObj?.assets?.scripts) ? saveObj.assets.scripts : [];
    const mapped = resolveSaveScriptDiskMapping(activeWorkspace, absSavePath, saveScripts);

    const filterNames = Array.isArray(args.scriptNames)
      ? args.scriptNames.map(s => String(s || '').trim().toLowerCase()).filter(Boolean)
      : [];
    const shouldApplyCompat = args.applyCompatShim !== false;
    const synced = [];

    for (let i = 0; i < saveScripts.length; i++) {
      const info = mapped[i];
      if (!info?.diskPath) continue;
      if (filterNames.length > 0) {
        const hay = [info.id, info.name, info.path, info.diskRelPath]
          .filter(Boolean)
          .map(v => String(v).toLowerCase());
        const matched = filterNames.some(q => hay.some(h => h === q || h.includes(q)));
        if (!matched) continue;
      }
      const rawSource = readFileSync(info.diskPath, 'utf8');
      const compatRes = shouldApplyCompat
        ? applySimulatorLuaCompatShim(rawSource)
        : { source: rawSource, count: 0 };
      saveScripts[i].source = compatRes.source;
      synced.push({
        id: info.id,
        name: info.name,
        path: info.path,
        diskPath: info.diskPath,
        diskRelPath: info.diskRelPath,
        rawBytes: Buffer.byteLength(rawSource, 'utf8'),
        syncedBytes: Buffer.byteLength(compatRes.source, 'utf8'),
        lines: rawSource ? rawSource.split(/\r?\n/).length : 0,
        compatShimCount: compatRes.count,
      });
    }

    if (synced.length === 0) {
      return toolResult({
        ok: false,
        error: '未在磁盘找到可同步的明文 .lua 文件',
        savePath: absSavePath,
        saveRelPath,
        scripts: mapped,
      });
    }

    writeFileSync(absSavePath, JSON.stringify(saveObj, null, 2) + '\n', 'utf8');

    let editorReloaded = false;
    let reloadError = null;
    let sessionId = args.sessionId || null;
    let uiBroadcast = null;
    let autoPlayed = false;
    let autoPlayError = null;

    try {
      const loadRes = await callLiveEditorApi('load-archive', {
        path: saveRelPath,
        force: true,
      }, sessionId || '');
      editorReloaded = true;
      sessionId = loadRes.sessionId || sessionId;
    } catch (err) {
      reloadError = String(err?.message || err);
    }

    if (editorReloaded && args.refreshUi !== false) {
      uiBroadcast = await broadcastUi('reload_editor', {
        sessionId,
        saveRelPath,
        reason: 'script_sync_from_disk',
      });
      await broadcastUi('toast', {
        message: `✅ 已同步 ${synced.length} 个 Lua 脚本并重载右侧模拟器`,
      });
    }

    if (editorReloaded && args.autoPlay === true) {
      try {
        await callLiveEditorApi('play', { action: 'start', args: {} }, sessionId || '');
        autoPlayed = true;
        await broadcastUi('switch_view', { view: 'play', sessionId });
      } catch (err) {
        autoPlayError = String(err?.message || err);
      }
    }

    return toolResult({
      ok: true,
      savePath: absSavePath,
      saveRelPath,
      syncedCount: synced.length,
      applyCompatShim: shouldApplyCompat,
      synced,
      editorReloaded,
      ...(reloadError ? { reloadError } : {}),
      sessionId,
      autoPlayed,
      ...(autoPlayError ? { autoPlayError } : {}),
      uiBroadcast,
    });
  }

  if (action === 'play_get') {
    try {
      const playRes = await callLiveEditorApi('play', {
        action: 'get',
        args: args.playArgs && typeof args.playArgs === 'object' ? args.playArgs : {},
      });
      return toolResult({
        ok: true,
        running: true,
        sessionId: playRes.sessionId,
        workspace: playRes.workspace,
        play: playRes.data?.value ?? playRes.data,
      });
    } catch (err) {
      const msg = String(err?.message || err);
      if (msg.includes('play session has not started') || msg.includes('not started')) {
        return toolResult({
          ok: true,
          running: false,
          started: false,
          sessionId: args.sessionId || null,
          workspace: activeWorkspace,
          message: '右侧试玩尚未启动（可调用 qxqy_live_control({ action: "play_control", playAction: "start" }) 启动试玩）',
        });
      }
      throw err;
    }
  }

  if (action === 'play_control') {
    const playAction = String(args.playAction || 'start').trim();
    const playRes = await callLiveEditorApi('play', {
      action: playAction,
      args: args.playArgs && typeof args.playArgs === 'object' ? args.playArgs : {},
    });
    let broadcast = null;
    if (args.switchToPlay) {
      broadcast = await broadcastUi('switch_view', {
        view: 'play',
        sessionId: playRes.sessionId,
      });
    }
    return toolResult({
      ok: true,
      sessionId: playRes.sessionId,
      workspace: playRes.workspace,
      playAction,
      play: playRes.data?.value ?? playRes.data,
      uiBroadcast: broadcast,
    });
  }

  if (action === 'play_screenshot') {
    const { captureId, captureObj, sessionId } = await captureLivePlayFrame(
      callLiveEditorApi,
      args.playArgs && typeof args.playArgs === 'object' ? args.playArgs : {}
    );
    const summary = {
      ok: true,
      sessionId,
      workspace: activeWorkspace,
      captureId,
      width: captureObj.canvasWidth,
      height: captureObj.canvasHeight,
      frame: captureObj.state.frame,
      time: captureObj.state.time,
      paused: captureObj.state.paused,
      treeCount: captureObj.tree.length,
      ...(args.inspect !== false ? { tree: captureObj.tree } : {}),
    };
    const content = [{ type: 'text', text: JSON.stringify(summary, null, 2) }];
    if (args.includeImage !== false) {
      content.push({ type: 'image', data: captureObj.data, mimeType: 'image/png' });
    }
    return { content, structuredContent: summary };
  }

  if (action === 'play_annotate') {
    const subAction = String(args.annotateAction || 'show').trim();
    if (subAction === 'get') {
      if (typeof args.reviewId === 'string' && args.reviewId.trim()) {
        const apiRes = await callLiveEditorApi('review', {
          action: 'get',
          reviewId: args.reviewId.trim(),
          ...(args.includeImage === true ? { includeImage: true } : {}),
        });
        return toolResult({
          ok: true,
          workspace: activeWorkspace,
          review: apiRes.data?.value ?? apiRes.data,
        });
      }
      // Fall through to annotation_get latest semantics when reviewId is omitted
      const listRes = await sidecarRequest(
        auth.proxyOrigin,
        'GET',
        '/__qxqy_live/annotations?limit=20',
        null,
        '',
        8000
      );
      const listData = listRes.data || {};
      const latest = listData.latest || null;
      return toolResult({
        ok: true,
        workspace: activeWorkspace,
        count: listData.count || 0,
        latest,
        annotations: Array.isArray(listData.annotations) ? listData.annotations : [],
      });
    }

    let captureObj = null;
    if (typeof args.captureId === 'string' && args.captureId.trim()) {
      captureObj = liveCaptures.get(args.captureId.trim()) || null;
      if (!captureObj) {
        throw new Error(`未找到或已过期 captureId: ${args.captureId}（请重新调用 play_screenshot 或省略 captureId 自动截帧）`);
      }
    } else {
      const captured = await captureLivePlayFrame(
        callLiveEditorApi,
        args.playArgs && typeof args.playArgs === 'object' ? args.playArgs : {}
      );
      captureObj = captured.captureObj;
    }

    const apiRes = await callLiveEditorApi('review', {
      action: 'show',
      capture: captureObj,
      annotations: Array.isArray(args.annotations) ? args.annotations : [],
    });
    const val = apiRes.data?.value ?? apiRes.data;
    const url = `${auth.proxyOrigin}/editor/play?review=1#${val.reviewId}`;
    const shouldOpen = args.openInPanel !== false;
    let uiBroadcast = null;
    if (shouldOpen) {
      uiBroadcast = await broadcastUi('switch_view', { view: 'review', reviewId: val.reviewId });
    }
    return toolResult({
      ok: true,
      workspace: activeWorkspace,
      reviewId: val.reviewId,
      captureId: captureObj.captureId,
      frame: val.frame,
      count: val.count,
      revision: val.revision,
      url,
      openedInPanel: shouldOpen,
      ...(uiBroadcast ? { uiBroadcast } : {}),
    });
  }

  if (action === 'ui_navigate') {
    const results = [];
    if (args.view) {
      results.push({
        event: 'switch_view',
        ...(await broadcastUi('switch_view', {
          view: args.view,
          sessionId: args.sessionId || null,
          ...(args.reviewId ? { reviewId: args.reviewId } : {}),
          ...(args.videoId ? { videoId: args.videoId } : {}),
        })),
      });
    }
    if (args.reload) {
      const ev = args.reload === 'workbench' ? 'reload_workbench' : 'reload_editor';
      results.push({
        event: ev,
        ...(await broadcastUi(ev, { sessionId: args.sessionId || null, reason: 'ui_navigate' })),
      });
    }
    if (args.message) {
      results.push({
        event: 'toast',
        ...(await broadcastUi('toast', { message: String(args.message) })),
      });
    }
    return toolResult({
      ok: true,
      actions: results,
    });
  }

  if (action === 'mod_list') {
    const res = await sidecarRequest(auth.proxyOrigin, 'GET', '/__qxqy_mods', null, '', 8000);
    if (res.statusCode >= 400 || res.data?.ok === false) {
      throw new Error(`读取 Mod 列表失败 (HTTP ${res.statusCode}): ${res.data?.error || JSON.stringify(res.data)}`);
    }
    return toolResult({ ok: true, mods: res.data });
  }

  if (action === 'mod_toggle') {
    if (typeof args.modId !== 'string' || !args.modId.trim()) {
      throw new Error('mod_toggle requires `modId`');
    }
    const res = await sidecarRequest(
      auth.proxyOrigin,
      'POST',
      '/__qxqy_mods/toggle',
      { id: args.modId.trim(), enabled: Boolean(args.enabled) },
      auth.proxyToken,
      8000
    );
    if (res.statusCode >= 400 || res.data?.ok === false) {
      throw new Error(`切换 Mod 失败: ${res.data?.error || JSON.stringify(res.data)}`);
    }
    const broadcast = await broadcastUi('mod_changed', {
      modId: args.modId.trim(),
      enabled: Boolean(args.enabled),
      reloadFrame: args.refreshUi !== false,
    });
    return toolResult({ ok: true, result: res.data, uiBroadcast: broadcast });
  }

  if (action === 'instance_list') {
    const wbState = await buildGilWorkbenchState({
      dataDir,
      workspace: activeWorkspace,
      defaultWorkspace: baseInfo.workspace,
      webOrigin: auth.proxyOrigin,
    });
    return toolResult({
      ok: true,
      activeInstanceId: wbState.activeInstanceId,
      activeWorkspace,
      instances: wbState.instances,
    });
  }

  if (
    action === 'instance_create' ||
    action === 'instance_switch' ||
    action === 'instance_delete' ||
    action === 'instance_reset'
  ) {
    const wbActionMap = {
      instance_create: 'create_instance',
      instance_switch: 'switch_instance',
      instance_delete: 'delete_instance',
      instance_reset: 'reset_instance',
    };
    const res = await handleAppToolCall(
      'app_gil_workbench',
      {
        action: wbActionMap[action],
        ...(args.instanceId ? { instanceId: args.instanceId } : {}),
        ...(args.instanceName ? { instanceName: args.instanceName } : {}),
        ...(args.instanceWorkspace ? { instanceWorkspace: args.instanceWorkspace } : {}),
        ...(args.sessionId ? { sessionId: args.sessionId } : {}),
      },
      appCtx
    );
    const broadcast = await broadcastUi('instance_changed', {
      action,
      instanceId: args.instanceId || null,
      reloadFrame: true,
    });
    return toolResult({
      ok: true,
      action,
      result: res?.structuredContent || res,
      uiBroadcast: broadcast,
    });
  }

  if (action === 'gil_workbench') {
    if (typeof args.workbenchAction !== 'string' || !args.workbenchAction.trim()) {
      throw new Error('gil_workbench requires `workbenchAction`');
    }
    const wbAction = args.workbenchAction.trim();
    const wbPayload = {
      action: wbAction,
      ...(args.workbenchArgs && typeof args.workbenchArgs === 'object' ? args.workbenchArgs : {}),
    };
    const res = await handleAppToolCall('app_gil_workbench', wbPayload, appCtx);
    const broadcast = await broadcastUi('reload_workbench', {
      workbenchAction: wbAction,
      reloadFrame: wbAction === 'extract_and_open' || wbAction === 'reload_editor',
    });
    return toolResult({
      ok: true,
      workbenchAction: wbAction,
      result: res?.structuredContent || res,
      uiBroadcast: broadcast,
    });
  }

  if (action === 'client_logs') {
    const limit = Math.max(1, Math.min(200, Number(args.limit) || 50));
    const clearFlag = args.clear ? '&clear=1' : '';
    const res = await sidecarRequest(
      auth.proxyOrigin,
      'GET',
      `/__qxqy_live/client_logs?limit=${limit}${clearFlag}`,
      null,
      args.clear ? auth.proxyToken : '',
      8000
    );
    if (res.statusCode >= 400 || res.data?.ok === false) {
      throw new Error(`读取前端日志失败 (HTTP ${res.statusCode}): ${res.data?.error || JSON.stringify(res.data)}`);
    }
    return toolResult({ ok: true, ...(res.data || {}) });
  }

  if (action === 'annotation_get') {
    const limit = Math.max(1, Math.min(30, Number(args.limit) || 20));
    const clearFlag = args.clear ? '&clear=1' : '';
    const listRes = await sidecarRequest(
      auth.proxyOrigin,
      'GET',
      `/__qxqy_live/annotations?limit=${limit}${clearFlag}`,
      null,
      args.clear ? auth.proxyToken : '',
      8000
    );
    if (listRes.statusCode >= 400 || listRes.data?.ok === false) {
      throw new Error(`读取实时批注失败 (HTTP ${listRes.statusCode}): ${listRes.data?.error || JSON.stringify(listRes.data)}`);
    }
    const listData = listRes.data || {};
    const annotations = Array.isArray(listData.annotations) ? listData.annotations : [];
    const latest = listData.latest || (annotations.length > 0 ? annotations[annotations.length - 1] : null);

    let liveDetail = null;
    let detailError = null;
    const targetReviewId = typeof args.reviewId === 'string' && args.reviewId.trim()
      ? args.reviewId.trim()
      : ((!args.videoId && latest?.kind === 'review' && latest?.reviewId) ? latest.reviewId : '');
    const targetVideoId = typeof args.videoId === 'string' && args.videoId.trim()
      ? args.videoId.trim()
      : ((!targetReviewId && latest?.kind === 'video' && latest?.videoId) ? latest.videoId : '');

    if (targetReviewId) {
      try {
        const apiRes = await callLiveEditorApi('review', {
          action: 'get',
          reviewId: targetReviewId,
          ...(args.includeImage === true ? { includeImage: true } : {}),
        });
        liveDetail = apiRes.data?.value ?? apiRes.data;
      } catch (err) {
        detailError = String(err?.message || err);
      }
    } else if (targetVideoId) {
      try {
        const hasAt = args.at !== undefined && args.at !== null && Number.isFinite(Number(args.at));
        const apiRes = await callLiveEditorApi('video', {
          op: hasAt ? 'frame' : 'get',
          videoId: targetVideoId,
          ...(hasAt ? { at: Number(args.at), compact: true } : {}),
          ...(args.includeImage === true ? { includeImage: true } : {}),
        });
        liveDetail = apiRes.data?.value ?? apiRes.data;
      } catch (err) {
        detailError = String(err?.message || err);
      }
    } else if (latest?.kind === 'clipboard_prompt' && latest.promptText) {
      liveDetail = { kind: 'clipboard_prompt', promptText: latest.promptText };
    }

    return toolResult({
      ok: true,
      workspace: activeWorkspace,
      count: annotations.length,
      latest,
      liveDetail,
      ...(detailError ? { detailError } : {}),
      annotations,
    });
  }

  if (action === 'reconnect_backend') {
    const target = String(args.target || 'all').trim();
    let mcpResult = null;
    let webResult = null;
    if (target === 'mcp' || target === 'all') {
      mcpResult = await resetBackendForWorkspace(activeWorkspace);
      if (baseInfo.workspace && baseInfo.workspace !== activeWorkspace) {
        await resetBackendForWorkspace(baseInfo.workspace).catch(() => {});
      }
    }
    if (target === 'web' || target === 'all') {
      const resetRes = await sidecarRequest(
        auth.proxyOrigin,
        'POST',
        '/__qxqy_proxy_reset_instance',
        { workspace: activeWorkspace },
        auth.proxyToken,
        20000
      );
      if (resetRes.statusCode >= 400 || resetRes.data?.ok === false) {
        throw new Error(`重置 Web 后端失败 (HTTP ${resetRes.statusCode}): ${resetRes.data?.error || JSON.stringify(resetRes.data)}`);
      }
      webResult = resetRes.data;
      await broadcastUi('reload_editor', { reason: 'reconnect_backend' });
    }
    return toolResult({
      ok: true,
      target,
      mcpResult,
      webResult,
    });
  }

  throw new Error(`Unknown qxqy_live_control action: ${action}`);
}

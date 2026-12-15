// SPDX-License-Identifier: GPL-3.0-or-later
// MCP App-only visual workbench handlers extracted from mcp-workspace-router.mjs.

import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import {
  exportGilReadonlyContext,
  extractGilUiBundle,
  injectGiaIntoGil,
} from '../gil-parser/index.mjs';
import {
  buildGilWorkbenchState,
  createStudioInstance,
  deleteStudioInstance,
  queryWebJson,
  recordGilHistoryEvent,
  rememberTargetDir,
  rememberTargetGil,
  resetStudioInstanceState,
  resolveStudioInstance,
  switchStudioInstance,
} from '../gil-workbench/state.mjs';

const UNIFIED_ACTION_TO_HANDLER = {
  state: 'app_gil_workbench_state',
  set_dir: 'app_gil_set_dir',
  set_target: 'app_gil_set_target',
  extract_and_open: 'app_gil_extract_and_open',
  inject_current: 'app_gil_inject_current',
  export_staged: 'app_gil_export_staged',
  export_readonly_context: 'app_gil_export_readonly_context',
  read_guid_ledger: 'app_read_guid_ledger',
  create_instance: 'app_gil_create_instance',
  switch_instance: 'app_gil_switch_instance',
  delete_instance: 'app_gil_delete_instance',
  reset_instance: 'app_gil_reset_instance',
  ai_chat_status: 'app_ai_chat_status',
  ai_chat_send: 'app_ai_chat_send',
  ai_chat_reload_editor: 'app_ai_chat_reload_editor',
};

function getAntigravityConversationEnv() {
  const lsAddress = String(process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  const csrfToken = String(process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
  const projectId = String(process.env.ANTIGRAVITY_PROJECT_ID || '').trim();
  const appDataDir = String(process.env.ANTIGRAVITY_APP_DATA_DIR || join(homedir(), '.gemini', 'antigravity')).trim();
  return {
    available: Boolean(lsAddress && csrfToken),
    lsAddress,
    csrfToken,
    projectId,
    appDataDir,
  };
}

async function callConversationService(method, payload = {}) {
  const env = getAntigravityConversationEnv();
  if (!env.available) {
    throw new Error('当前环境未检测到 Antigravity 本地对话服务（ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN）。');
  }
  const url = `http://${env.lsAddress}/product.v1.ConversationService/${method}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-antigravity-csrf-token': env.csrfToken,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(12000),
  });
  const text = await resp.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  if (!resp.ok) {
    throw new Error(data?.message || data?.error || `ConversationService/${method} HTTP ${resp.status}`);
  }
  return data || {};
}

function stripInjectedChatContext(rawText) {
  let s = String(rawText || '').trim();
  const mReq = s.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  if (mReq) s = mReq[1].trim();
  const marker = '【用户指令】';
  const idx = s.indexOf(marker);
  if (idx !== -1) {
    s = s.slice(idx + marker.length).trim();
  }
  return s;
}

function readConversationTranscriptMessages(appDataDir, conversationId, maxMessages = 40) {
  if (!conversationId || !/^[a-zA-Z0-9_-]{8,100}$/.test(String(conversationId))) return [];
  const transcriptPath = join(appDataDir, 'brain', String(conversationId), '.system_generated', 'logs', 'transcript.jsonl');
  if (!existsSync(transcriptPath)) return [];
  try {
    const raw = readFileSync(transcriptPath, 'utf8');
    const lines = raw.split(/\r?\n/).filter(Boolean);
    const messages = [];
    for (const line of lines) {
      let item;
      try { item = JSON.parse(line); } catch { continue; }
      if (item.type === 'USER_INPUT') {
        const text = stripInjectedChatContext(item.content);
        if (text) {
          messages.push({
            role: 'user',
            text,
            tools: [],
            createdAt: item.created_at || null,
          });
        }
      } else if (item.type === 'PLANNER_RESPONSE') {
        const text = String(item.content || '').trim();
        const tools = Array.isArray(item.tool_calls)
          ? item.tool_calls.map(tc => tc?.name || tc?.function?.name || '').filter(Boolean)
          : [];
        if (text || tools.length > 0) {
          messages.push({
            role: 'assistant',
            text,
            tools,
            createdAt: item.created_at || null,
          });
        }
      }
    }
    return messages.slice(-maxMessages);
  } catch {
    return [];
  }
}

/**
 * Handles MCP App-only (`app_gil_workbench` and legacy `app_*`) tool calls.
 * Returns a toolResult object if handled, or null if `name` is not an app-only tool.
 */
export async function handleAppToolCall(rawName, rawArgs, ctx) {
  let name = rawName;
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
  if (rawName === 'app_gil_workbench') {
    const mapped = UNIFIED_ACTION_TO_HANDLER[args.action];
    if (!mapped) {
      throw new Error(`Unknown app_gil_workbench action: ${String(args.action || '')}`);
    }
    name = mapped;
  }

  const {
    dataDir,
    getActiveWorkspaceInfo,
    getProxyOrigin,
    getBackendForWorkspace,
    normalizeRelativeArg,
    scanPendingGuidLedger,
    toolResult,
    computeUiInjectDiff = null,
  } = ctx;

  const getInstanceInfo = () => {
    const base = getActiveWorkspaceInfo();
    const inst = resolveStudioInstance(dataDir, base.workspace);
    return {
      ...base,
      defaultWorkspace: base.workspace,
      workspace: inst.activeWorkspace,
      activeInstanceId: inst.activeInstanceId,
    };
  };

  if (name === 'app_gil_create_instance') {
    const base = getActiveWorkspaceInfo();
    createStudioInstance(dataDir, base.workspace, {
      name: args.instanceName,
      workspace: args.instanceWorkspace,
    });
    const info = getInstanceInfo();
    const state = await buildGilWorkbenchState({
      dataDir,
      workspace: info.workspace,
      defaultWorkspace: info.defaultWorkspace,
      webOrigin: getProxyOrigin(info.raw),
    });
    return toolResult(state);
  }

  if (name === 'app_gil_switch_instance') {
    const base = getActiveWorkspaceInfo();
    switchStudioInstance(dataDir, base.workspace, args.instanceId);
    const info = getInstanceInfo();
    const state = await buildGilWorkbenchState({
      dataDir,
      workspace: info.workspace,
      defaultWorkspace: info.defaultWorkspace,
      webOrigin: getProxyOrigin(info.raw),
    });
    return toolResult(state);
  }

  if (name === 'app_gil_delete_instance') {
    const base = getActiveWorkspaceInfo();
    deleteStudioInstance(dataDir, base.workspace, args.instanceId);
    const info = getInstanceInfo();
    const state = await buildGilWorkbenchState({
      dataDir,
      workspace: info.workspace,
      defaultWorkspace: info.defaultWorkspace,
      webOrigin: getProxyOrigin(info.raw),
    });
    return toolResult(state);
  }

  if (name === 'app_gil_reset_instance') {
    const base = getActiveWorkspaceInfo();
    const resetInfo = resetStudioInstanceState(dataDir, base.workspace, args.instanceId);
    const info = getInstanceInfo();
    const proxyOrigin = getProxyOrigin(info.raw);
    const targetWs = resetInfo.resetInstance?.workspace || info.workspace;
    const proxyReset = await queryWebJson(
      proxyOrigin,
      '/__qxqy_proxy_reset_instance',
      'POST',
      { workspace: targetWs },
      12000
    );
    const state = await buildGilWorkbenchState({
      dataDir,
      workspace: info.workspace,
      defaultWorkspace: info.defaultWorkspace,
      webOrigin: proxyOrigin,
    });
    return toolResult({
      ...state,
      instanceReset: {
        ok: true,
        instanceId: resetInfo.resetInstance?.id || info.activeInstanceId,
        workspace: targetWs,
        webRestarted: Boolean(proxyReset?.ok && proxyReset?.data?.ok),
        port: proxyReset?.data?.port ?? null,
      },
    });
  }

  if (name === 'app_read_guid_ledger') {
    const info = getInstanceInfo();
    return toolResult({
      activeWorkspace: info.workspace,
      ledgers: scanPendingGuidLedger(info.workspace),
    });
  }

  if (name === 'app_gil_workbench_state') {
    const info = getInstanceInfo();
    const proxyOrigin = getProxyOrigin(info.raw);
    const state = await buildGilWorkbenchState({
      dataDir,
      workspace: info.workspace,
      defaultWorkspace: info.defaultWorkspace,
      webOrigin: proxyOrigin,
    });
    if (typeof args.saveRelPath === 'string' && args.saveRelPath.trim()) {
      const overrideAbs = isAbsolute(args.saveRelPath)
        ? resolve(args.saveRelPath)
        : resolve(info.workspace, args.saveRelPath);
      if (existsSync(overrideAbs)) {
        const refreshed = await buildGilWorkbenchState({
          dataDir,
          workspace: info.workspace,
          defaultWorkspace: info.defaultWorkspace,
          webOrigin: null,
        });
        const matchedSave = refreshed.availableSaves.find(s => resolve(info.workspace, s.relPath) === overrideAbs);
        if (matchedSave && state.currentSave?.absPath !== overrideAbs) {
          const parsedSave = JSON.parse(readFileSync(overrideAbs, 'utf8'));
          const pendingChanges = Array.isArray(parsedSave?.controlGuidChanges) ? parsedSave.controlGuidChanges : [];
          state.currentSave = {
            absPath: overrideAbs,
            relPath: normalizeRelativeArg(info.workspace, overrideAbs),
            name: parsedSave?.meta?.name || basename(overrideAbs, '.save.json'),
            activeAssetType: parsedSave?.activeAssetType || 'server-control-template',
            pendingGuidChangeCount: pendingChanges.length,
            pendingGuidChanges: pendingChanges,
          };
          const sibBridge = join(dirname(overrideAbs), 'gil-ui-bridge.json');
          if (existsSync(sibBridge)) {
            try {
              const m = JSON.parse(readFileSync(sibBridge, 'utf8'));
              if (m?.format === 'qxqy-gil-ui-bridge') {
                const units = Array.isArray(m.units) ? m.units : [];
                state.provenance = {
                  originType: 'gil-extracted',
                  label: `提取自 ${m.sourceGil?.levelName || (m.sourceGil?.path ? basename(m.sourceGil.path) : '未知 .gil')}`,
                  sourceGilPath: m.sourceGil?.path || null,
                  sourceGilLevelName: m.sourceGil?.levelName || null,
                  sourceGilSha256: m.sourceGil?.sha256 || null,
                  unitNames: units.filter(u => !u.autoIncluded).map(u => u.name),
                  autoIncludedUnitNames: units.filter(u => u.autoIncluded).map(u => u.name),
                  unitIds: units.map(u => u.unitId),
                  bridgePath: sibBridge,
                  bridgeRelPath: normalizeRelativeArg(info.workspace, sibBridge),
                };
                const samePath = Boolean(
                  m.sourceGil?.path &&
                  state.targetGil?.path &&
                  (process.platform === 'win32'
                    ? resolve(m.sourceGil.path).toLowerCase() === resolve(state.targetGil.path).toLowerCase()
                    : resolve(m.sourceGil.path) === resolve(state.targetGil.path))
                );
                const sameSha = Boolean(m.sourceGil?.sha256 && state.targetGil?.sha256 && m.sourceGil.sha256 === state.targetGil.sha256);
                state.placementIntent = (samePath || sameSha)
                  ? {
                      mode: 'replace',
                      kind: 'in-place-replace',
                      sameSourceGil: true,
                      title: '原位回写（保留原 GUID 与布局槽位）',
                      description: `当前存档与目标 .gil 同源，将使用 ${state.provenance.bridgeRelPath} 原位无损替换对应 UI 单元并保留原始 GUID。`,
                    }
                  : {
                      mode: 'add',
                      kind: 'cross-stage-add',
                      sameSourceGil: false,
                      title: '跨关置入（新增并自动处理 GUID 冲突）',
                      description: '来源 .gil 与当前目标 .gil 不同，将以新增模式置入并自动处理 GUID 碰撞重映射与 Lua 校准。',
                    };
              }
            } catch {}
          } else {
            state.provenance = {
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
            state.placementIntent = state.targetGil
              ? {
                  mode: 'add',
                  kind: 'cross-stage-add',
                  sameSourceGil: false,
                  title: '跨关置入（新增并自动处理 GUID 冲突）',
                  description: '将作为独立客户端 UI 新增置入目标 .gil，发生 GUID 冲突时自动安全重映射并校准 Lua 源码。',
                }
              : state.placementIntent;
          }
        }
      }
    }
    return toolResult(state);
  }

  if (name === 'app_gil_set_dir') {
    const info = getInstanceInfo();
    rememberTargetDir(dataDir, info.workspace, args.dirPath);
    const state = await buildGilWorkbenchState({
      dataDir,
      workspace: info.workspace,
      defaultWorkspace: info.defaultWorkspace,
      webOrigin: getProxyOrigin(info.raw),
    });
    return toolResult(state);
  }

  if (name === 'app_gil_set_target') {
    const info = getInstanceInfo();
    rememberTargetGil(dataDir, info.workspace, args.gilPath);
    const state = await buildGilWorkbenchState({
      dataDir,
      workspace: info.workspace,
      defaultWorkspace: info.defaultWorkspace,
      webOrigin: getProxyOrigin(info.raw),
    });
    return toolResult(state);
  }

  if (name === 'app_gil_extract_and_open') {
    const info = getInstanceInfo();
    const absGil = isAbsolute(args.gilPath) ? resolve(args.gilPath) : resolve(info.workspace, args.gilPath);
    if (!existsSync(absGil)) throw new Error(`.gil file not found: ${absGil}`);
    rememberTargetGil(dataDir, info.workspace, absGil, { skipHistory: true });

    const safeDir = `${basename(absGil, extname(absGil))}-${Date.now().toString(36)}`.replace(/[\\/:*?"<>|]/g, '-');
    const outDir = resolve(info.workspace, 'gil-extracted', safeDir);
    const hasExplicitUnits = Array.isArray(args.unitIds) && args.unitIds.length > 0;
    const bundle = extractGilUiBundle(absGil, outDir, {
      unitIds: hasExplicitUnits ? args.unitIds : null,
      all: !hasExplicitUnits,
      includeReferencedTemplates: args.includeReferencedTemplates !== false,
      includeAllScripts: args.includeAllScripts !== false,
      includeRequireClosure: args.includeRequireClosure !== false,
      includeServerLogic: args.includeServerLogic !== false,
      forceShowCursor: args.forceShowCursor !== false,
    });
    const saveRelPath = bundle.savePath ? normalizeRelativeArg(info.workspace, bundle.savePath) : null;
    const extractedUnitCount = Array.isArray(bundle.selectedUnits) ? bundle.selectedUnits.length : (hasExplicitUnits ? args.unitIds.length : 0);
    const scriptCount = bundle.stats?.scriptCount || 0;
    const serverRuleCount = bundle.serverLogicSummary?.ruleCount || 0;
    recordGilHistoryEvent(dataDir, absGil, {
      type: 'process',
      label: args.autoPlay ? '提取并试玩' : '全量提取',
      levelName: bundle.sourceGil?.levelName || null,
      detail: `提取 ${extractedUnitCount} 单元 / ${scriptCount} 脚本 / ${serverRuleCount} 服务端规则 → ${saveRelPath || basename(bundle.savePath || '')}`,
      outputPath: bundle.savePath || null,
    });
    const rawSessionId = typeof args.sessionId === 'string' ? args.sessionId.trim() : '';
    const editorSessionId = /^[a-zA-Z0-9_-]{1,100}$/.test(rawSessionId)
      ? rawSessionId
      : `qxqy_${Date.now().toString(36)}_${randomBytes(6).toString('hex')}`;
    let openedInWeb = false;
    let loadedInEditor = false;
    if (saveRelPath) {
      const proxyOrigin = getProxyOrigin(info.raw);
      const openRes = await queryWebJson(proxyOrigin, '/api/open', 'POST', {
        path: saveRelPath,
        expectedWorkspace: info.workspace,
      });
      openedInWeb = Boolean(openRes.ok && openRes.data?.ok);
      const loadRes = await queryWebJson(proxyOrigin, '/editor/api/load-archive', 'POST', {
        sessionId: editorSessionId,
        path: saveRelPath,
      });
      loadedInEditor = Boolean(loadRes.ok && loadRes.data?.ok);
    }
    return toolResult({
      ok: true,
      openedInWeb,
      loadedInEditor,
      editorSessionId,
      autoPlay: Boolean(args.autoPlay),
      ...bundle,
      saveRelPath,
      giaRelPath: bundle.giaPath ? normalizeRelativeArg(info.workspace, bundle.giaPath) : null,
      bridgeRelPath: bundle.bridgePath ? normalizeRelativeArg(info.workspace, bundle.bridgePath) : null,
    });
  }

  if (name === 'app_gil_inject_current') {
    const info = getInstanceInfo();
    const absTargetGil = isAbsolute(args.targetGilPath)
      ? resolve(args.targetGilPath)
      : resolve(info.workspace, args.targetGilPath);
    if (!existsSync(absTargetGil)) throw new Error(`Target .gil file not found: ${absTargetGil}`);
    const absSave = isAbsolute(args.saveRelPath)
      ? resolve(args.saveRelPath)
      : resolve(info.workspace, args.saveRelPath);
    if (!existsSync(absSave)) throw new Error(`.save.json file not found: ${absSave}`);

    const parsedSave = JSON.parse(readFileSync(absSave, 'utf8'));
    const pendingChanges = Array.isArray(parsedSave?.controlGuidChanges) ? parsedSave.controlGuidChanges : [];
    if (pendingChanges.length > 0 && !args.forceIgnorePendingGuids) {
      throw new Error(
        `当前存档存在 ${pendingChanges.length} 项未清账的 controlGuidChanges，请先推送 GUID 账本同步 Lua 引用后再置入。`
      );
    }

    const sibBridge = join(dirname(absSave), 'gil-ui-bridge.json');
    let bridgeManifest = null;
    let effectiveMode = 'add';
    const origGilBuf = readFileSync(absTargetGil);
    if (existsSync(sibBridge)) {
      try {
        const m = JSON.parse(readFileSync(sibBridge, 'utf8'));
        if (m?.format === 'qxqy-gil-ui-bridge') {
          const targetSha = createHash('sha256').update(origGilBuf).digest('hex');
          const samePath = Boolean(
            m.sourceGil?.path &&
            (process.platform === 'win32'
              ? resolve(m.sourceGil.path).toLowerCase() === absTargetGil.toLowerCase()
              : resolve(m.sourceGil.path) === absTargetGil)
          );
          const sameSha = Boolean(m.sourceGil?.sha256 && m.sourceGil.sha256 === targetSha);
          if (samePath || sameSha) {
            bridgeManifest = m;
            effectiveMode = 'replace';
          }
        }
      } catch {}
    }

    const backend = await getBackendForWorkspace(info.workspace, info.raw);
    const saveRel = normalizeRelativeArg(backend.workspace, absSave);
    const openRes = await backend.request('tools/call', {
      name: 'qxqy_project_open',
      arguments: { path: saveRel },
    });
    if (openRes?.isError || !openRes?.structuredContent?.handle) {
      throw new Error(`Upstream qxqy_project_open failed for ${saveRel}: ${JSON.stringify(openRes)}`);
    }
    const rawHandle = openRes.structuredContent.handle;
    const getRes = await backend.request('tools/call', {
      name: 'qxqy_studio_get',
      arguments: { handle: rawHandle },
    });
    const expectedRevision = getRes?.structuredContent?.revision;

    const tmpExportRel = `.qxqy-wb-inject-tmp-${process.pid}-${Date.now()}.gia`;
    const tmpExportAbs = resolve(backend.workspace, tmpExportRel);
    let giaBuf = null;
    try {
      const expRes = await backend.request('tools/call', {
        name: 'qxqy_studio_export',
        arguments: {
          handle: rawHandle,
          action: 'export',
          args: {
            format: 'gia-combined',
            includeScripts: true,
            ...(Number.isInteger(expectedRevision) ? { expectedRevision } : {}),
            path: tmpExportRel,
          },
        },
      });
      if (expRes?.isError) {
        throw new Error(`Upstream qxqy_studio_export failed: ${JSON.stringify(expRes)}`);
      }
      if (existsSync(tmpExportAbs)) {
        giaBuf = readFileSync(tmpExportAbs);
      } else if (typeof expRes?.structuredContent?.base64 === 'string') {
        giaBuf = Buffer.from(expRes.structuredContent.base64, 'base64');
      } else {
        throw new Error('Upstream qxqy_studio_export returned neither file nor base64 payload');
      }
    } finally {
      if (existsSync(tmpExportAbs)) {
        try { rmSync(tmpExportAbs, { force: true }); } catch {}
      }
    }

    const defaultExportBaseDir = existsSync(dirname(absTargetGil))
      ? dirname(absTargetGil)
      : resolve(info.workspace, 'gil-exported');
    const defaultOut = (() => {
      const ext = extname(absTargetGil) || '.gil';
      const stem = basename(absTargetGil, ext);
      return join(defaultExportBaseDir, `${stem}.patched${ext}`);
    })();
    const absOut = args.outputGilPath
      ? (isAbsolute(args.outputGilPath) ? resolve(args.outputGilPath) : resolve(defaultExportBaseDir, args.outputGilPath))
      : defaultOut;
    if (!args.dryRun && !args.stageTemp && absOut === absTargetGil) {
      throw new Error('为保护原文件，可视化面板默认不允许直接覆盖源 .gil，请使用不同的输出文件名。');
    }

    const injRes = injectGiaIntoGil(origGilBuf, giaBuf, {
      mode: effectiveMode,
      conflictPolicy: 'preserve-or-remap',
      bridgeManifest,
      syncScripts: true,
      autoCalibrateLua: args.autoCalibrateLua || 'safe',
      preserveUnknownComponents: true,
      strictMounts: true,
      verify: true,
    });

    const uiDiff = typeof computeUiInjectDiff === 'function'
      ? computeUiInjectDiff(origGilBuf, injRes.buffer, injRes.report)
      : null;

    if (args.stageTemp) {
      const stagedDir = join(dataDir, 'staged-gil');
      mkdirSync(stagedDir, { recursive: true });
      const ext = extname(absTargetGil) || '.gil';
      const stem = basename(absTargetGil, ext).replace(/[\\/:*?"<>|]/g, '-');
      const stagedGilPath = join(stagedDir, `${stem}.staged-${Date.now().toString(36)}${ext}`);
      writeFileSync(stagedGilPath, injRes.buffer);

      let stagedLedgerPath = null;
      if (injRes.report?.guidRemapLedger?.hasRemaps) {
        stagedLedgerPath = `${stagedGilPath}.guid-remap-ledger.json`;
        writeFileSync(stagedLedgerPath, JSON.stringify(injRes.report.guidRemapLedger, null, 2) + '\n', 'utf8');
      }

      const modeLabel = effectiveMode === 'replace' ? '原位暂存' : '跨关暂存';
      recordGilHistoryEvent(dataDir, absTargetGil, {
        type: 'process',
        label: modeLabel,
        detail: `${modeLabel}至临时 .gil（+${injRes.report?.addedWidgetIds?.length || 0}/~${injRes.report?.replacedWidgetIds?.length || 0} 控件，待导出）`,
        outputPath: stagedGilPath,
      });

      return toolResult({
        ok: injRes.verification?.ok ?? true,
        staged: true,
        stagedGilPath,
        stagedLedgerPath,
        effectiveMode,
        targetGilPath: absTargetGil,
        saveRelPath: saveRel,
        plannedOutputGilPath: absOut,
        report: injRes.report,
        verification: injRes.verification,
        uiDiff,
      });
    }

    if (args.dryRun) {
      return toolResult({
        ok: injRes.verification?.ok ?? true,
        dryRun: true,
        effectiveMode,
        targetGilPath: absTargetGil,
        saveRelPath: saveRel,
        plannedOutputGilPath: absOut,
        report: injRes.report,
        verification: injRes.verification,
        uiDiff,
      });
    }

    mkdirSync(dirname(absOut), { recursive: true });
    writeFileSync(absOut, injRes.buffer);

    let ledgerPath = null;
    if (injRes.report?.guidRemapLedger?.hasRemaps) {
      const ext = extname(absOut) || '.gil';
      const stem = basename(absOut, ext);
      ledgerPath = join(dirname(absOut), `${stem}.guid-remap-ledger.json`);
      writeFileSync(ledgerPath, JSON.stringify(injRes.report.guidRemapLedger, null, 2) + '\n', 'utf8');
    }

    const modeLabel = effectiveMode === 'replace' ? '原位回写导出' : '跨关置入导出';
    const exportDetail = `${modeLabel}（+${injRes.report?.addedWidgetIds?.length || 0}/~${injRes.report?.replacedWidgetIds?.length || 0} 控件）→ ${basename(absOut)}`;
    recordGilHistoryEvent(dataDir, absTargetGil, {
      type: 'export',
      label: modeLabel,
      detail: exportDetail,
      outputPath: absOut,
    });
    if (dirname(absOut).toLowerCase() !== dirname(absTargetGil).toLowerCase()) {
      recordGilHistoryEvent(dataDir, absOut, {
        type: 'export',
        label: modeLabel,
        detail: `由 ${basename(absTargetGil)} ${modeLabel}生成`,
        outputPath: absOut,
      });
    }

    return toolResult({
      ok: injRes.verification?.ok ?? true,
      dryRun: false,
      effectiveMode,
      targetGilPath: absTargetGil,
      saveRelPath: saveRel,
      outputGilPath: absOut,
      ledgerPath,
      report: injRes.report,
      verification: injRes.verification,
      uiDiff,
    });
  }

  if (name === 'app_gil_export_staged') {
    const info = getInstanceInfo();
    const absStaged = resolve(args.stagedGilPath);
    if (!existsSync(absStaged)) {
      throw new Error(`临时 .gil 文件不存在或已清理，请重新点击「暂存并预览 Diff」：${absStaged}`);
    }
    const absTargetGil = args.targetGilPath
      ? (isAbsolute(args.targetGilPath) ? resolve(args.targetGilPath) : resolve(info.workspace, args.targetGilPath))
      : null;
    const hasOriginalDir = Boolean(absTargetGil && existsSync(dirname(absTargetGil)));
    const baseExportDir = hasOriginalDir
      ? dirname(absTargetGil)
      : resolve(info.workspace, 'gil-exported');
    const defaultStem = absTargetGil
      ? basename(absTargetGil, extname(absTargetGil) || '.gil')
      : basename(absStaged, extname(absStaged) || '.gil').replace(/\.staged-[a-z0-9]+$/i, '');
    const defaultOut = join(baseExportDir, `${defaultStem}.patched.gil`);

    const rawOut = typeof args.outputGilPath === 'string' ? args.outputGilPath.trim() : '';
    const absOut = rawOut
      ? (isAbsolute(rawOut) ? resolve(rawOut) : resolve(baseExportDir, rawOut))
      : defaultOut;

    if (absTargetGil && absOut.toLowerCase() === absTargetGil.toLowerCase()) {
      throw new Error('为保护原文件，默认不允许直接覆盖源 .gil，请在输出路径填写新文件名或留空使用 <原名>.patched.gil。');
    }

    mkdirSync(dirname(absOut), { recursive: true });
    copyFileSync(absStaged, absOut);

    let ledgerPath = null;
    const stagedLedger = `${absStaged}.guid-remap-ledger.json`;
    if (existsSync(stagedLedger)) {
      const ext = extname(absOut) || '.gil';
      const stem = basename(absOut, ext);
      ledgerPath = join(dirname(absOut), `${stem}.guid-remap-ledger.json`);
      copyFileSync(stagedLedger, ledgerPath);
    }

    const effectiveMode = args.effectiveMode || 'add';
    const modeLabel = effectiveMode === 'replace' ? '原位回写导出' : '跨关置入导出';
    const countsPart = (Number.isFinite(args.addedWidgetCount) || Number.isFinite(args.replacedWidgetCount))
      ? `（+${args.addedWidgetCount || 0}/~${args.replacedWidgetCount || 0} 控件）`
      : '';
    const exportDetail = `${modeLabel}${countsPart}→ ${basename(absOut)}`;

    if (absTargetGil) {
      recordGilHistoryEvent(dataDir, absTargetGil, {
        type: 'export',
        label: modeLabel,
        detail: exportDetail,
        outputPath: absOut,
      });
    }
    if (!absTargetGil || dirname(absOut).toLowerCase() !== dirname(absTargetGil).toLowerCase()) {
      recordGilHistoryEvent(dataDir, absOut, {
        type: 'export',
        label: modeLabel,
        detail: absTargetGil ? `由 ${basename(absTargetGil)} ${modeLabel}生成` : `导出生成 ${basename(absOut)}`,
        outputPath: absOut,
      });
    }

    return toolResult({
      ok: true,
      effectiveMode,
      usedFallbackDir: !hasOriginalDir,
      exportDir: dirname(absOut),
      targetGilPath: absTargetGil,
      stagedGilPath: absStaged,
      outputGilPath: absOut,
      ledgerPath,
    });
  }

  if (name === 'app_gil_export_readonly_context') {
    const info = getInstanceInfo();
    const absGil = isAbsolute(args.gilPath) ? resolve(args.gilPath) : resolve(info.workspace, args.gilPath);
    if (!existsSync(absGil)) throw new Error(`.gil file not found: ${absGil}`);
    const stem = basename(absGil, extname(absGil)).replace(/[\\/:*?"<>|]/g, '-');
    const outDir = resolve(info.workspace, 'gil-context');
    const exported = exportGilReadonlyContext(absGil, {
      jsonOutPath: resolve(outDir, `${stem}.readonly-context.json`),
      luaOutPath: resolve(outDir, `${stem}.stage-ref.lua`),
    });
    recordGilHistoryEvent(dataDir, absGil, {
      type: 'process',
      label: '导出只读对账',
      levelName: exported.context?.levelName || null,
      detail: `导出服务端变量/信号对账 → ${normalizeRelativeArg(info.workspace, exported.writtenLuaPath)}`,
      outputPath: exported.writtenLuaPath,
    });
    return toolResult({
      ok: true,
      gilPath: absGil,
      writtenJsonPath: exported.writtenJsonPath,
      writtenLuaPath: exported.writtenLuaPath,
      jsonRelPath: normalizeRelativeArg(info.workspace, exported.writtenJsonPath),
      luaRelPath: normalizeRelativeArg(info.workspace, exported.writtenLuaPath),
      summary: exported.context.summary,
    });
  }

  if (name === 'app_ai_chat_status') {
    const env = getAntigravityConversationEnv();
    const convId = typeof args.conversationId === 'string' ? args.conversationId.trim() : '';
    if (!env.available) {
      return toolResult({
        ok: true,
        available: false,
        conversations: [],
        activeConversation: null,
        messages: [],
      });
    }
    let conversations = [];
    try {
      const listRes = await callConversationService('ListConversations', {
        pageSize: 15,
        includeArchived: false,
        tags: ['miliastra-simulator'],
      });
      conversations = (listRes.conversations || []).map(c => ({
        id: c.id,
        title: c.annotations?.title || c.state?.summary || c.id.slice(0, 8),
        runState: c.state?.runState || 'RUN_STATE_IDLE',
        updateTime: c.state?.updateTime || c.metadata?.createTime || null,
      }));
    } catch {}

    let activeConversation = null;
    let messages = [];
    if (convId) {
      try {
        const getRes = await callConversationService('GetConversation', { conversationId: convId });
        const c = getRes.conversation || getRes;
        if (c && c.id) {
          activeConversation = {
            id: c.id,
            title: c.annotations?.title || c.state?.summary || c.id.slice(0, 8),
            runState: c.state?.runState || 'RUN_STATE_IDLE',
            updateTime: c.state?.updateTime || null,
          };
        }
      } catch {}
      messages = readConversationTranscriptMessages(env.appDataDir, convId);
    }

    return toolResult({
      ok: true,
      available: true,
      conversations,
      activeConversation,
      messages,
    });
  }

  if (name === 'app_ai_chat_send') {
    const info = getInstanceInfo();
    const env = getAntigravityConversationEnv();
    const userMessage = String(args.message || '').trim();
    if (!userMessage) throw new Error('消息内容不能为空。');

    const wbState = await buildGilWorkbenchState({
      dataDir,
      workspace: info.workspace,
      defaultWorkspace: info.defaultWorkspace,
      webOrigin: getProxyOrigin(info.raw),
    });
    const saveRel = String(args.saveRelPath || wbState?.currentSave?.relPath || '').trim();
    const targetGil = String(wbState?.activeTargetGilPath || '').trim();
    const attachContext = args.attachContext !== false;

    const contextLines = [];
    if (attachContext) {
      contextLines.push('【千星模拟器实时上下文】');
      contextLines.push(`- 当前工作区：${info.workspace}`);
      if (saveRel) contextLines.push(`- 当前编辑器存档：${saveRel}`);
      if (targetGil) contextLines.push(`- 当前目标 .gil：${targetGil}`);
      contextLines.push('- 执行要求：如需修改千星编辑器中的 UI 控件或 Lua 脚本，请直接调用 qxqy_project_open / qxqy_studio_load 打开该工作区存档，使用 qxqy_studio_patch 完成修改后调用 qxqy_project_save 保存并调用 qxqy_preview_open 刷新预览，让我能在左侧千星模拟器中立即看到改动。');
    }
    if (args.historySummary && String(args.historySummary).trim()) {
      contextLines.push('');
      contextLines.push('【近期侧栏对话摘录】');
      contextLines.push(String(args.historySummary).trim().slice(0, 1800));
    }
    const fullPrompt = contextLines.length > 0
      ? `${contextLines.join('\n')}\n\n【用户指令】\n${userMessage}`
      : userMessage;

    const shortTitle = userMessage.replace(/\s+/g, ' ').slice(0, 14);
    const modelChoice = ['flash', 'flash_lite', 'pro'].includes(String(args.model || ''))
      ? String(args.model)
      : 'flash';

    const createPayload = {
      title: `千星AI | ${shortTitle}`,
      model: modelChoice,
      tags: ['miliastra-simulator'],
      prompt: [{ text: fullPrompt }],
      ...(env.projectId ? { projectId: env.projectId } : {}),
    };
    const created = await callConversationService('CreateConversation', createPayload);
    const conv = created.conversation || created;
    return toolResult({
      ok: true,
      conversationId: conv.id,
      title: conv.annotations?.title || createPayload.title,
      runState: conv.state?.runState || 'RUN_STATE_RUNNING',
    });
  }

  if (name === 'app_ai_chat_reload_editor') {
    const info = getInstanceInfo();
    const wbState = await buildGilWorkbenchState({
      dataDir,
      workspace: info.workspace,
      defaultWorkspace: info.defaultWorkspace,
      webOrigin: getProxyOrigin(info.raw),
    });
    const saveRel = String(args.saveRelPath || wbState?.currentSave?.relPath || '').trim();
    const sessionId = String(args.sessionId || '').trim();
    let loadedInEditor = false;
    let openedInWeb = false;
    if (saveRel) {
      const proxyOrigin = getProxyOrigin(info.raw);
      const openRes = await queryWebJson(proxyOrigin, '/api/open', 'POST', {
        path: saveRel,
        expectedWorkspace: info.workspace,
      });
      openedInWeb = Boolean(openRes.ok && openRes.data?.ok);
      if (sessionId) {
        const loadRes = await queryWebJson(proxyOrigin, '/editor/api/load-archive', 'POST', {
          sessionId,
          path: saveRel,
        });
        loadedInEditor = Boolean(loadRes.ok && loadRes.data?.ok);
      }
    }
    return toolResult({
      ok: true,
      saveRelPath: saveRel || null,
      openedInWeb,
      loadedInEditor,
    });
  }

  return null;
}

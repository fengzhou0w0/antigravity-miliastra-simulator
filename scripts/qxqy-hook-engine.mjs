#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Antigravity Lifecycle Hook Engine: Real-time workspace sync + 5 configurable workflow hard gates
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';

const DEFAULT_BLIND_TTL_MS = 30 * 60 * 1000;
const SKIP_SCAN_DIRS = new Set([
  'node_modules',
  '.git',
  '.gemini',
  'dist',
  'build',
  '.next',
  '.cache',
  'coverage',
]);

function atomicWriteJson(filePath, data) {
  const text = JSON.stringify(data, null, 2);
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${randomBytes(4).toString('hex')}`;
  writeFileSync(tmpPath, text, 'utf8');
  let renamed = false;
  try {
    for (let i = 0; i < 3; i++) {
      try {
        renameSync(tmpPath, filePath);
        renamed = true;
        return;
      } catch {
        if (i === 2) {
          writeFileSync(filePath, text, 'utf8');
        }
      }
    }
  } finally {
    if (!renamed) {
      try { rmSync(tmpPath, { force: true }); } catch {}
    }
  }
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!existsSync(filePath)) return fallback;
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function getBlindTtlMs() {
  const raw = Number(process.env.QXQY_BLIND_TTL_MS);
  if (Number.isFinite(raw) && raw > 0) return raw;
  return DEFAULT_BLIND_TTL_MS;
}

function persistBlindState(blindFile, state) {
  const keys = Object.keys(state);
  if (keys.length === 0) {
    try { rmSync(blindFile, { force: true }); } catch {}
    return;
  }
  atomicWriteJson(blindFile, state);
}

function loadAndPruneBlindState(blindFile, now, ttlMs) {
  if (!existsSync(blindFile)) return { state: {}, mutated: false };
  const rawState = readJsonSafe(blindFile, {});
  const next = {};
  let mutated = false;
  for (const [convId, entry] of Object.entries(rawState || {})) {
    if (!entry || typeof entry !== 'object') {
      mutated = true;
      continue;
    }
    const lockedAt = Number(entry.lockedAt || 0);
    const expiresAt = Number(entry.expiresAt || (lockedAt ? lockedAt + ttlMs : 0));
    if (!expiresAt || now >= expiresAt) {
      mutated = true;
      continue;
    }
    next[convId] = { ...entry, lockedAt, expiresAt };
  }
  if (mutated) {
    persistBlindState(blindFile, next);
  }
  return { state: next, mutated };
}

function loadGateConfig(dataDir, workspace) {
  const defaults = {
    strictWorkflowGates: true,
    gateA_blindPlaytest: true,
    gateB_lockSimSteps1to4: true,
    gateC_isolate2d3dKnowledge: true,
    gateD_requireGuidAckBeforeSync: true,
    gateE_requirePlaytestEvidenceOnStop: true,
  };
  const globalCfg = readJsonSafe(join(dataDir, 'gates.json'), {});
  const wsCfg = readJsonSafe(join(workspace, '.qxqy-gates.json'), {});
  const merged = { ...defaults, ...globalCfg, ...wsCfg };
  if (process.env.QXQY_STRICT_GATES === '0' || process.env.QXQY_STRICT_GATES === 'false') {
    merged.strictWorkflowGates = false;
  }
  return merged;
}

function extractMcpCall(toolCall) {
  if (!toolCall || typeof toolCall !== 'object') return null;
  const rawName = String(toolCall.name || '');
  let args = toolCall.args ?? toolCall.arguments ?? {};
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { args = {}; }
  }
  if (rawName === 'call_mcp_tool') {
    let nested = args.Arguments ?? args.arguments ?? {};
    if (typeof nested === 'string') {
      try { nested = JSON.parse(nested); } catch { nested = {}; }
    }
    return {
      serverName: String(args.ServerName || args.serverName || ''),
      toolName: String(args.ToolName || args.toolName || ''),
      args: nested || {},
    };
  }
  const directMatch = rawName.match(
    /^mcp_([^_]+_[^_]+)_(qxqy_.+|app_gil_workbench|get_node_info|rag_search|list_documents|get_document|list_client_documents|get_client_document|open_qxqy_studio)$/
  );
  if (directMatch) {
    return { serverName: directMatch[1], toolName: directMatch[2], args: args || {} };
  }
  return null;
}

function findSaveFiles(workspace, maxDepth = 3) {
  const results = [];
  function walk(dir, depth) {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith('.save.json')) {
        const rel = relative(workspace, join(dir, entry.name)).replaceAll('\\', '/');
        results.push(rel);
      } else if (entry.isDirectory() && depth < maxDepth && !SKIP_SCAN_DIRS.has(entry.name)) {
        walk(join(dir, entry.name), depth + 1);
      }
    }
  }
  walk(workspace, 0);
  results.sort();
  return results;
}

function detectProjectState(workspace) {
  const planPath = join(workspace, 'docs', 'production-plan.md');
  const cardPath = join(workspace, 'docs', 'game-card.md');
  const saveFiles = findSaveFiles(workspace, 3);
  let currentStep = null;
  let planActive = false;
  if (existsSync(planPath)) {
    const text = readFileSync(planPath, 'utf8');
    const stepMatch = text.match(/current_step\s*[:=]\s*(\d+)/i);
    if (stepMatch) currentStep = Number(stepMatch[1]);
    planActive = /status\s*[:=]\s*in_progress/i.test(text);
  }
  const is2dLuaProject = existsSync(planPath) || existsSync(cardPath) || saveFiles.length > 0;
  return { is2dLuaProject, currentStep, planActive, saveFiles };
}

function hasPendingGuidChanges(workspace, saveFiles, extraCandidatePaths = []) {
  const seen = new Set();
  const orderedCandidates = [];

  for (const rawPath of extraCandidatePaths) {
    if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
    const abs = isAbsolute(rawPath) ? resolve(rawPath) : resolve(workspace, rawPath);
    if (abs.endsWith('.save.json') && !seen.has(abs)) {
      seen.add(abs);
      orderedCandidates.push({ abs, label: relative(workspace, abs).replaceAll('\\', '/') || rawPath });
    }
  }

  for (const rel of saveFiles) {
    const abs = resolve(workspace, rel);
    if (!seen.has(abs)) {
      seen.add(abs);
      orderedCandidates.push({ abs, label: rel });
    }
  }

  for (const item of orderedCandidates) {
    try {
      if (!existsSync(item.abs)) continue;
      const data = JSON.parse(readFileSync(item.abs, 'utf8'));
      if (Array.isArray(data?.controlGuidChanges) && data.controlGuidChanges.length > 0) {
        return { file: item.label, count: data.controlGuidChanges.length };
      }
    } catch {}
  }
  return null;
}

const dataDir = process.env.PLUGIN_DATA || join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'miliastra-simulator');
const blindFile = join(dataDir, 'blind_sessions.json');

// Optional CLI maintenance entrypoint: `--clear-blind [conversationId]`
const clearIdx = process.argv.indexOf('--clear-blind');
if (clearIdx >= 0) {
  const targetConv = process.argv[clearIdx + 1];
  if (!existsSync(blindFile)) {
    process.stdout.write(JSON.stringify({ cleared: 0, remaining: 0 }) + '\n');
    process.exit(0);
  }
  const current = readJsonSafe(blindFile, {});
  let cleared = 0;
  if (targetConv && !targetConv.startsWith('-')) {
    if (Object.prototype.hasOwnProperty.call(current, targetConv)) {
      delete current[targetConv];
      cleared = 1;
    }
    persistBlindState(blindFile, current);
    process.stdout.write(JSON.stringify({ cleared, remaining: Object.keys(current).length }) + '\n');
  } else {
    cleared = Object.keys(current).length;
    persistBlindState(blindFile, {});
    process.stdout.write(JSON.stringify({ cleared, remaining: 0 }) + '\n');
  }
  process.exit(0);
}

let payload = {};
try {
  const raw = readFileSync(0, 'utf8');
  payload = raw.trim() ? JSON.parse(raw) : {};
} catch {
  payload = {};
}
const event = String(payload.hookEventName || '');
const now = Date.now();
const blindTtlMs = getBlindTtlMs();

// Fast-path for PreToolUse on non-MCP local tools (read_file/edit_file/write_file/run_command):
// These tools are ONLY inspected when an active blind-playtest sandbox session exists.
// Skipping mkdirSync, workspaces.json writes, and project scans makes non-blind calls O(1).
if (event === 'PreToolUse') {
  const toolCall = payload.toolCall || {};
  const toolName = String(toolCall.name || '');
  const mcp = extractMcpCall(toolCall);

  if (!mcp) {
    if (!existsSync(blindFile) || !payload.conversationId) {
      process.stdout.write(JSON.stringify({ decision: 'allow' }));
      process.exit(0);
    }
    const { state: blindState } = loadAndPruneBlindState(blindFile, now, blindTtlMs);
    if (!blindState[payload.conversationId]) {
      process.stdout.write(JSON.stringify({ decision: 'allow' }));
      process.exit(0);
    }
    const defaultScratch = process.env.QXQY_DEFAULT_SCRATCH || join(homedir(), '.gemini', 'antigravity', 'scratch');
    const candidateWs = (Array.isArray(payload.workspacePaths) && payload.workspacePaths[0])
      || payload.cwd
      || defaultScratch;
    const workspace = resolve(candidateWs);
    const gates = loadGateConfig(dataDir, workspace);

    if (gates.gateA_blindPlaytest) {
      if (toolName === 'read_file') {
        let toolArgs = toolCall.args ?? toolCall.arguments ?? {};
        if (typeof toolArgs === 'string') {
          try { toolArgs = JSON.parse(toolArgs); } catch { toolArgs = {}; }
        }
        if (!toolArgs || typeof toolArgs !== 'object') toolArgs = {};
        const rawTargetPath = String(
          toolArgs.Path ??
          toolArgs.path ??
          toolArgs.filePath ??
          toolArgs.file_path ??
          toolArgs.TargetFile ??
          toolArgs.AbsolutePath ??
          ''
        ).trim();
        const resolvedTarget = rawTargetPath ? resolve(workspace, rawTargetPath) : '';
        const normTarget = resolvedTarget.replaceAll('\\', '/');
        const allowedMcpRoot = resolve(homedir(), '.gemini', 'antigravity', 'mcp').replaceAll('\\', '/');
        const isWin = process.platform === 'win32';
        const inAllowedMcpDir = Boolean(
          normTarget && (
            isWin
              ? normTarget.toLowerCase().startsWith(allowedMcpRoot.toLowerCase() + '/')
              : normTarget.startsWith(allowedMcpRoot + '/')
          )
        );
        if (!inAllowedMcpDir) {
          process.stdout.write(JSON.stringify({
            decision: 'deny',
            reason: '【Step 6 黑盒玩家盲测沙箱锁】盲测子代理严禁读取工作区任何 .lua 源码、.save.json 存档、设计文档或 Skill，仅允许读取 MCP 工具 Schema 并完全凭截图画面操作游戏！',
          }));
          process.exit(0);
        }
      } else if (['edit_file', 'write_file', 'run_command'].includes(toolName)) {
        process.stdout.write(JSON.stringify({
          decision: 'deny',
          reason: '【Step 6 黑盒玩家盲测沙箱锁】盲测子代理严禁执行终端命令或修改任何文件。',
        }));
        process.exit(0);
      }
    }
    process.stdout.write(JSON.stringify({ decision: 'allow' }));
    process.exit(0);
  }

  // MCP tool call path
  const defaultScratch = process.env.QXQY_DEFAULT_SCRATCH || join(homedir(), '.gemini', 'antigravity', 'scratch');
  const candidateWs = (Array.isArray(payload.workspacePaths) && payload.workspacePaths[0])
    || payload.cwd
    || defaultScratch;
  const workspace = resolve(candidateWs);
  const gates = loadGateConfig(dataDir, workspace);

  const { state: blindState } = loadAndPruneBlindState(blindFile, now, blindTtlMs);
  const isBlindSession = Boolean(payload.conversationId && blindState[payload.conversationId]);

  // [Gate A] Step 6 Blind Playtest Physical Sandbox Lock (MCP tools)
  if (isBlindSession && gates.gateA_blindPlaytest) {
    const allowedTools = new Set(['qxqy_project_open', 'qxqy_studio_play', 'qxqy_studio_play_screenshot']);
    if (!allowedTools.has(mcp.toolName)) {
      process.stdout.write(JSON.stringify({
        decision: 'deny',
        reason: `【Step 6 黑盒玩家盲测沙箱锁】盲测子代理禁止调用 ${mcp.toolName}，仅允许 qxqy_project_open、qxqy_studio_play 与 qxqy_studio_play_screenshot。`,
      }));
      process.exit(0);
    }
    if (mcp.toolName === 'qxqy_studio_play') {
      const act = String(mcp.args?.action || '');
      const allowedPlayActions = new Set(['start', 'device', 'pointer', 'key', 'step']);
      if (!allowedPlayActions.has(act)) {
        process.stdout.write(JSON.stringify({
          decision: 'deny',
          reason: `【Step 6 黑盒玩家盲测沙箱锁】盲测中严禁调用 qxqy_studio_play(action="${act}")（禁止按控件名 click、get 读树、history、runCase 或结束时调 stop），请仅使用 start/device/pointer(像素坐标)/key/step！`,
        }));
        process.exit(0);
      }
    }
  }

  const proj = detectProjectState(workspace);

  // [Gate B] Steps 1-4 Simulator Lock (skipped when strictWorkflowGates is false)
  const simTools = new Set([
    'qxqy_project_open',
    'qxqy_project_save',
    'qxqy_studio_load',
    'qxqy_studio_query',
    'qxqy_studio_batch',
    'qxqy_studio_patch',
    'qxqy_studio_play',
    'qxqy_studio_play_screenshot',
    'qxqy_studio_play_annotate',
    'qxqy_studio_export',
    'qxqy_studio_import',
    'qxqy_live_control',
    'app_gil_workbench',
    'open_qxqy_studio',
    'qxqy_server_logic_get',
    'qxqy_server_logic_patch',
    'qxqy_server_logic_test',
    'qxqy_script_sync',
  ]);
  if (
    gates.strictWorkflowGates &&
    gates.gateB_lockSimSteps1to4 &&
    simTools.has(mcp.toolName) &&
    proj.currentStep !== null &&
    proj.currentStep >= 1 &&
    proj.currentStep <= 4
  ) {
    process.stdout.write(JSON.stringify({
      decision: 'deny',
      reason: `【七步工作流硬门禁】当前 docs/production-plan.md 记录处于 Step ${proj.currentStep}。根据 qxqy-game-studio 铁律，Steps 1–4 严禁打开模拟器、修改 .save.json 存档或运行 runCase！请先完成前置步骤并更新 current_step: 5（如需临时放宽可在工作区 .qxqy-gates.json 中设 strictWorkflowGates: false）。`,
    }));
    process.exit(0);
  }

  // [Gate C] 2D/3D Knowledge Isolation Lock (auto-unlocked at Step 7 for server signal graphs)
  const server3dTools = new Set(['get_node_info', 'rag_search', 'list_documents', 'get_document']);
  if (
    gates.strictWorkflowGates &&
    gates.gateC_isolate2d3dKnowledge &&
    proj.is2dLuaProject &&
    (proj.currentStep === null || proj.currentStep < 7) &&
    server3dTools.has(mcp.toolName)
  ) {
    process.stdout.write(JSON.stringify({
      decision: 'deny',
      reason: '【2D/3D 知识库隔离门禁】当前处于千星 2D+Lua 客户端开发阶段（Step < 7），严禁调用 3D 服务端节点图工具（get_node_info / rag_search 等）猜测 Lua 接口！请改用 list_client_documents 与 get_client_document 查询 10 篇客户端官方文档。',
    }));
    process.exit(0);
  }

  // [Gate D] Pending controlGuidChanges protection before script_sync apply or simulator-handle/save-based gil inject
  const isSyncApply =
    mcp.toolName === 'qxqy_script_sync' && String(mcp.args?.action || '') === 'apply';
  const isGilInjectFromHandleOrSave =
    (mcp.toolName === 'qxqy_gil_inject_ui' &&
      ((typeof mcp.args?.handle === 'string' && mcp.args.handle.trim().length > 0) ||
        (typeof mcp.args?.savePath === 'string' && mcp.args.savePath.trim().length > 0) ||
        (typeof mcp.args?.sourcePath === 'string' && mcp.args.sourcePath.trim().endsWith('.save.json')))) ||
    (mcp.toolName === 'qxqy_live_control' &&
      String(mcp.args?.action || '') === 'gil_workbench' &&
      ['inject_current', 'export_new_gil'].includes(String(mcp.args?.workbenchAction || ''))) ||
    (mcp.toolName === 'app_gil_workbench' &&
      ['inject_current', 'export_new_gil'].includes(String(mcp.args?.action || '')));
  if (gates.gateD_requireGuidAckBeforeSync && (isSyncApply || isGilInjectFromHandleOrSave)) {
    const extraPaths = [mcp.args?.savePath, mcp.args?.sourcePath, mcp.args?.path];
    const pending = hasPendingGuidChanges(workspace, proj.saveFiles, extraPaths);
    if (pending) {
      process.stdout.write(JSON.stringify({
        decision: 'deny',
        reason: `【实机同步安全门禁】检测到存档 ${pending.file} 仍有 ${pending.count} 条未核销的 controlGuidChanges 控件索引变更！请先按语义同步存档内联 scripts[].source 与工作区 .lua 源文件中的模板索引引用，并调用 acknowledgeControlGuidChanges 清账后再执行 ${isGilInjectFromHandleOrSave ? 'qxqy_gil_inject_ui' : 'apply'}。`,
      }));
      process.exit(0);
    }
  }

  process.stdout.write(JSON.stringify({ decision: 'allow' }));
  process.exit(0);
}

// Non-PreToolUse events (SessionStart, PreInvocation, Stop)
mkdirSync(dataDir, { recursive: true });
const defaultScratch = process.env.QXQY_DEFAULT_SCRATCH || join(homedir(), '.gemini', 'antigravity', 'scratch');
mkdirSync(defaultScratch, { recursive: true });

const candidateWs = (Array.isArray(payload.workspacePaths) && payload.workspacePaths[0])
  || payload.cwd
  || defaultScratch;
const workspace = resolve(candidateWs);

// Sync active workspace on SessionStart and first PreInvocation of each turn
if (event === 'SessionStart' || (event === 'PreInvocation' && Number(payload.invocationNum || 0) === 0)) {
  const wsFile = join(dataDir, 'workspaces.json');
  const wsState = readJsonSafe(wsFile, {
    activeWorkspace: workspace,
    activeConversationId: '',
    byConversation: {},
    webPorts: {},
    updatedAt: 0,
  });
  wsState.activeWorkspace = workspace;
  if (payload.conversationId) {
    wsState.activeConversationId = payload.conversationId;
    wsState.byConversation[payload.conversationId] = workspace;
  }
  wsState.updatedAt = now;
  atomicWriteJson(wsFile, wsState);
}

// Track, unlock, and TTL-prune Step 6 blind-playtest sandboxed conversations
const { state: blindState } = loadAndPruneBlindState(blindFile, now, blindTtlMs);
const lastInput = String(payload.lastUserInput || '');
if (payload.conversationId) {
  if (lastInput.includes('[QXQY_BLIND_PLAYTEST_UNLOCK]')) {
    if (blindState[payload.conversationId]) {
      delete blindState[payload.conversationId];
      persistBlindState(blindFile, blindState);
    }
  } else if (lastInput.includes('[QXQY_BLIND_PLAYTEST_MODE]')) {
    blindState[payload.conversationId] = {
      workspace,
      lockedAt: now,
      expiresAt: now + blindTtlMs,
    };
    persistBlindState(blindFile, blindState);
  }
}

// [Gate E] Stop Playtest Evidence Completeness Check + auto-release blind session lock on Stop
if (event === 'Stop') {
  if (payload.conversationId && blindState[payload.conversationId] && !payload.continuationActive) {
    delete blindState[payload.conversationId];
    persistBlindState(blindFile, blindState);
  }

  const planPath = join(workspace, 'docs', 'production-plan.md');
  if (
    payload.terminationReason === 'NO_TOOL_CALL' &&
    !payload.continuationActive &&
    existsSync(planPath)
  ) {
    const gates = loadGateConfig(dataDir, workspace);
    if (gates.strictWorkflowGates && gates.gateE_requirePlaytestEvidenceOnStop) {
      const proj = detectProjectState(workspace);
      if (proj.planActive && proj.currentStep === 6) {
        const playtestFile = join(workspace, 'records', 'playtest.md');
        const content = existsSync(playtestFile) ? readFileSync(playtestFile, 'utf8') : '';
        if (!content.includes('runtime=simulator')) {
          process.stdout.write(JSON.stringify({
            decision: 'continue',
            reason: '【Step 6 交付证据门禁】当前处于 Step 6（模拟器测试），但 records/playtest.md 尚未记录带 runtime=simulator 标签的实测与盲测结果。请补齐客观试玩记录后再向用户汇报。',
          }));
          process.exit(0);
        }
      }
    }
  }
  process.stdout.write('{}');
  process.exit(0);
}

process.stdout.write('{}');

// SPDX-License-Identifier: GPL-3.0-or-later
// End-to-end smoke test suite for antigravity-miliastra-simulator
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CONTAINER_KIND,
  WIRE_TYPE,
  encodeField,
  encodePackedVarints,
  parseGil,
  wrapContainer,
} from '../lib/gil-parser/index.mjs';
import { checkRuntimeCompatibility, satisfiesRange } from '../lib/runtime-lock.mjs';
import { renderStudioAppHtml } from '../lib/gil-workbench/studio-app-html.mjs';
import {
  buildGilWorkbenchState,
  clearTargetGil,
  rememberTargetDir,
} from '../lib/gil-workbench/state.mjs';
import { createModManager } from '../mods/index.mjs';
import { guardMcpToolResult, serializeSafeRpcMessage } from '../lib/router/frame-guard.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');

function killProcessTree(child) {
  if (!child || !child.pid) return;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      return;
    } catch {}
  }
  try {
    child.kill('SIGTERM');
  } catch {}
}

function runHook(payload, envExtra = {}) {
  const out = execFileSync(process.execPath, [join(repoRoot, 'scripts', 'qxqy-hook-engine.mjs')], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env: { ...process.env, ...envExtra },
  });
  return JSON.parse(out.trim() || '{}');
}

function httpGet(port, path, headers = {}) {
  return new Promise((resolveRes, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method: 'GET', headers, timeout: 5000 }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => { body += c; });
      res.on('end', () => resolveRes({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('1. Plugin JSON manifests and SPDX/GPL-3.0 compliance files are valid', () => {
  for (const rel of ['plugin.json', 'mcp_config.json', 'hooks.json', 'sidecars/web/sidecar.json', 'package.json', 'RUNTIME_LOCK.json']) {
    const parsed = JSON.parse(readFileSync(join(repoRoot, rel), 'utf8'));
    assert.ok(parsed && typeof parsed === 'object', `${rel} must be valid JSON`);
  }
  assert.equal(satisfiesRange('1.1.2', '>=1.0.0 <2.0.0'), true);
  assert.equal(satisfiesRange('2.0.0', '>=1.0.0 <2.0.0'), false);
  const compatExact = checkRuntimeCompatibility(repoRoot, {
    installedVersions: { 'beyond-simulator-mcp': '1.1.2', 'beyond-simulator-web': '1.1.2' },
  });
  assert.equal(compatExact.ok, true);
  assert.equal(compatExact.warnings.length, 0);
  const compatMismatch = checkRuntimeCompatibility(repoRoot, {
    installedVersions: { 'beyond-simulator-mcp': '0.7.2', 'beyond-simulator-web': null },
  });
  assert.equal(compatMismatch.ok, false);
  assert.equal(compatMismatch.packages['beyond-simulator-mcp'].status, 'mismatch');
  assert.equal(compatMismatch.packages['beyond-simulator-web'].status, 'missing');
  assert.ok(compatMismatch.warnings.length >= 2);
  const plugin = JSON.parse(readFileSync(join(repoRoot, 'plugin.json'), 'utf8'));
  assert.equal(plugin.name, 'miliastra-simulator');
  assert.equal(plugin.suggestedPrompts.length, 3);
  const sidecar = JSON.parse(readFileSync(join(repoRoot, 'sidecars/web/sidecar.json'), 'utf8'));
  assert.equal(sidecar.has_web_ui, false, 'sidecars/web/sidecar.json must not register a duplicate web UI entrypoint');
  assert.equal(sidecar.ui_config, undefined, 'sidecars/web/sidecar.json must not define ui_config');
  assert.ok(existsSync(join(repoRoot, 'LICENSE')), 'LICENSE must exist');
  assert.ok(readFileSync(join(repoRoot, 'LICENSE'), 'utf8').includes('GNU GENERAL PUBLIC LICENSE'));
  assert.ok(existsSync(join(repoRoot, 'THIRD_PARTY_NOTICES.md')));

  // Ensure no hardcoded local user paths leaked into manifests
  const mcpRaw = readFileSync(join(repoRoot, 'mcp_config.json'), 'utf8');
  assert.ok(!mcpRaw.includes('Administrator'), 'mcp_config.json must not hardcode username');
  assert.ok(!mcpRaw.includes('"variables"'), 'mcp_config.json must omit variables for auto-enable');

  // Ensure no private local gir-to-gil references or third-party .gil/.gia samples remain in tracked files
  const trackedFiles = execFileSync('git', ['ls-files'], { cwd: repoRoot, encoding: 'utf8' })
    .split(/\r?\n/)
    .filter(Boolean);
  for (const rel of trackedFiles) {
    assert.ok(
      !/^(gil-extracted|gil-exported|gil-context)\//i.test(rel) && !/\.(gil|gia)$/i.test(rel),
      `Local .gil/.gia sample or extracted artifact must not be tracked in repo: ${rel}`
    );
    if (rel.endsWith('.png') || rel.endsWith('.svg') || rel === 'tests/smoke.test.mjs') continue;
    const fullPath = join(repoRoot, rel);
    if (!existsSync(fullPath)) continue;
    const text = readFileSync(fullPath, 'utf8');
    assert.ok(!/gir[-_]to[-_]gil/i.test(text), `Private local gir-to-gil reference leaked in ${rel}`);
  }
});

test('2. Hook engine enforces all 5 gates and respects .qxqy-gates.json override', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'qxqy-hook-test-'));
  const dataDir = join(tmp, 'data');
  const ws = join(tmp, 'game-a');
  mkdirSync(join(ws, 'docs'), { recursive: true });
  mkdirSync(join(ws, 'records'), { recursive: true });
  writeFileSync(join(ws, 'docs', 'production-plan.md'), 'current_step: 2\nstatus: in_progress\n');

  try {
    // SessionStart syncs workspace
    const ss = runHook({ hookEventName: 'SessionStart', conversationId: 'conv-1', workspacePaths: [ws] }, { PLUGIN_DATA: dataDir });
    assert.deepEqual(ss, {});
    const savedState = JSON.parse(readFileSync(join(dataDir, 'workspaces.json'), 'utf8'));
    assert.equal(savedState.activeWorkspace, resolve(ws));

    // Gate B: Steps 1-4 lock simulator
    const gateB = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-1',
      workspacePaths: [ws],
      toolCall: { name: 'call_mcp_tool', args: { ServerName: 'miliastra-simulator_miliastra-simulator', ToolName: 'qxqy_project_open', Arguments: {} } },
    }, { PLUGIN_DATA: dataDir });
    assert.equal(gateB.decision, 'deny');
    assert.match(gateB.reason, /Step 2/);

    // Gate C: 2D/3D knowledge isolation lock at step < 7
    const gateC = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-1',
      workspacePaths: [ws],
      toolCall: { name: 'call_mcp_tool', args: { ServerName: 'miliastra-toolbox_miliastra-toolbox', ToolName: 'rag_search', Arguments: { query: 'lua' } } },
    }, { PLUGIN_DATA: dataDir });
    assert.equal(gateC.decision, 'deny');
    assert.match(gateC.reason, /2D\/3D/);

    // Gate override: .qxqy-gates.json strictWorkflowGates=false relaxes Gate B
    writeFileSync(join(ws, '.qxqy-gates.json'), JSON.stringify({ strictWorkflowGates: false }));
    const gateBRelaxed = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-1',
      workspacePaths: [ws],
      toolCall: { name: 'call_mcp_tool', args: { ServerName: 'miliastra-simulator_miliastra-simulator', ToolName: 'qxqy_project_open', Arguments: {} } },
    }, { PLUGIN_DATA: dataDir });
    assert.equal(gateBRelaxed.decision, 'allow');
    rmSync(join(ws, '.qxqy-gates.json'));

    // Gate A: Blind playtest sandbox lock blocks source read & click by name, allows pointer & MCP schema read
    runHook({
      hookEventName: 'PreInvocation',
      invocationNum: 0,
      conversationId: 'conv-blind',
      workspacePaths: [ws],
      lastUserInput: '[QXQY_BLIND_PLAYTEST_MODE]\n请直接开始玩',
    }, { PLUGIN_DATA: dataDir });

    const blindReadLua = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-blind',
      workspacePaths: [ws],
      toolCall: { name: 'read_file', args: { Path: join(ws, 'main.lua') } },
    }, { PLUGIN_DATA: dataDir });
    assert.equal(blindReadLua.decision, 'deny');

    // Gate A must also block lowercase `path` and path-traversal attempts via `/.gemini/antigravity/mcp/..`
    const blindReadLower = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-blind',
      workspacePaths: [ws],
      toolCall: { name: 'read_file', args: { path: join(ws, 'main.lua') } },
    }, { PLUGIN_DATA: dataDir });
    assert.equal(blindReadLower.decision, 'deny');

    const blindReadTraversal = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-blind',
      workspacePaths: [ws],
      toolCall: { name: 'read_file', args: { Path: '/tmp/.gemini/antigravity/mcp/../../../../main.lua' } },
    }, { PLUGIN_DATA: dataDir });
    assert.equal(blindReadTraversal.decision, 'deny');

    const blindClickByName = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-blind',
      workspacePaths: [ws],
      toolCall: { name: 'call_mcp_tool', args: { ServerName: 'miliastra-simulator_miliastra-simulator', ToolName: 'qxqy_studio_play', Arguments: { action: 'click' } } },
    }, { PLUGIN_DATA: dataDir });
    assert.equal(blindClickByName.decision, 'deny');

    const blindPointer = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-blind',
      workspacePaths: [ws],
      toolCall: { name: 'call_mcp_tool', args: { ServerName: 'miliastra-simulator_miliastra-simulator', ToolName: 'qxqy_studio_play', Arguments: { action: 'pointer' } } },
    }, { PLUGIN_DATA: dataDir });
    // Still blocked by Gate B while step=2; advance to step=6 and retry
    writeFileSync(join(ws, 'docs', 'production-plan.md'), 'current_step: 6\nstatus: in_progress\n');
    const blindPointerStep6 = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-blind',
      workspacePaths: [ws],
      toolCall: { name: 'call_mcp_tool', args: { ServerName: 'miliastra-simulator_miliastra-simulator', ToolName: 'qxqy_studio_play', Arguments: { action: 'pointer' } } },
    }, { PLUGIN_DATA: dataDir });
    assert.equal(blindPointerStep6.decision, 'allow');

    // Gate D: Pending controlGuidChanges in gil-extracted/<name>/*.save.json must also be detected
    mkdirSync(join(ws, 'gil-extracted', 'shop-ui'), { recursive: true });
    writeFileSync(
      join(ws, 'gil-extracted', 'shop-ui', 'shop-ui.save.json'),
      JSON.stringify({ controlGuidChanges: [{ id: 'c-ext', oldGuid: 1073741850, newGuid: 1073741998 }] })
    );
    const gateDExtracted = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-1',
      workspacePaths: [ws],
      toolCall: { name: 'call_mcp_tool', args: { ServerName: 'miliastra-simulator_miliastra-simulator', ToolName: 'qxqy_gil_inject_ui', Arguments: { targetGilPath: 'a.gil', handle: 'ws-1:project-1' } } },
    }, { PLUGIN_DATA: dataDir });
    assert.equal(gateDExtracted.decision, 'deny');
    assert.match(gateDExtracted.reason, /gil-extracted\/shop-ui\/shop-ui\.save\.json/);
    rmSync(join(ws, 'gil-extracted'), { recursive: true, force: true });

    // Gate D: Pending controlGuidChanges blocks script_sync apply
    writeFileSync(join(ws, 'demo.save.json'), JSON.stringify({ controlGuidChanges: [{ id: 'c1', oldGuid: 1073741850, newGuid: 1073741999 }] }));
    const gateD = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-1',
      workspacePaths: [ws],
      toolCall: { name: 'call_mcp_tool', args: { ServerName: 'miliastra-simulator_miliastra-simulator', ToolName: 'qxqy_script_sync', Arguments: { action: 'apply' } } },
    }, { PLUGIN_DATA: dataDir });
    assert.equal(gateD.decision, 'deny');
    assert.match(gateD.reason, /controlGuidChanges/);

    // Gate D must also protect qxqy_gil_inject_ui when injecting from active simulator handle
    const gateDGilBlock = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-1',
      workspacePaths: [ws],
      toolCall: { name: 'call_mcp_tool', args: { ServerName: 'miliastra-simulator_miliastra-simulator', ToolName: 'qxqy_gil_inject_ui', Arguments: { targetGilPath: 'a.gil', handle: 'ws-1:project-1' } } },
    }, { PLUGIN_DATA: dataDir });
    assert.equal(gateDGilBlock.decision, 'deny');

    // Gate A auto-release: Stop unlocks blind session and cleans blind_sessions.json
    runHook({
      hookEventName: 'Stop',
      conversationId: 'conv-blind',
      workspacePaths: [ws],
      terminationReason: 'NO_TOOL_CALL',
      continuationActive: false,
    }, { PLUGIN_DATA: dataDir });
    assert.equal(existsSync(join(dataDir, 'blind_sessions.json')), false, 'blind_sessions.json must be removed when empty');
    const afterStopRead = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-blind',
      workspacePaths: [ws],
      toolCall: { name: 'read_file', args: { Path: join(ws, 'main.lua') } },
    }, { PLUGIN_DATA: dataDir });
    assert.equal(afterStopRead.decision, 'allow');

    // Gate A TTL expiration & CLI --clear-blind
    runHook({
      hookEventName: 'PreInvocation',
      invocationNum: 0,
      conversationId: 'conv-ttl',
      workspacePaths: [ws],
      lastUserInput: '[QXQY_BLIND_PLAYTEST_MODE]',
    }, { PLUGIN_DATA: dataDir, QXQY_BLIND_TTL_MS: '1' });
    // Force lockedAt/expiresAt in the past to deterministically test TTL prune
    writeFileSync(
      join(dataDir, 'blind_sessions.json'),
      JSON.stringify({ 'conv-ttl': { workspace: ws, lockedAt: 1000, expiresAt: 1001 } })
    );
    const afterTtlRead = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-ttl',
      workspacePaths: [ws],
      toolCall: { name: 'read_file', args: { Path: join(ws, 'main.lua') } },
    }, { PLUGIN_DATA: dataDir });
    assert.equal(afterTtlRead.decision, 'allow');
    assert.equal(existsSync(join(dataDir, 'blind_sessions.json')), false, 'expired blind session must be pruned');

    // Fast-path: non-blind PreToolUse on read_file must not write workspaces.json
    const freshDataDir = join(tmp, 'fresh-data');
    const fastAllow = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-normal',
      workspacePaths: [ws],
      toolCall: { name: 'read_file', args: { Path: join(ws, 'main.lua') } },
    }, { PLUGIN_DATA: freshDataDir });
    assert.equal(fastAllow.decision, 'allow');
    assert.equal(existsSync(join(freshDataDir, 'workspaces.json')), false, 'PreToolUse fast-path must not write workspaces.json');

    const gateDGilInspectAllow = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-1',
      workspacePaths: [ws],
      toolCall: { name: 'call_mcp_tool', args: { ServerName: 'miliastra-simulator_miliastra-simulator', ToolName: 'qxqy_gil_inspect_ui', Arguments: { gilPath: 'a.gil' } } },
    }, { PLUGIN_DATA: dataDir });
    assert.equal(gateDGilInspectAllow.decision, 'allow');

    // Gate E: Stop requires runtime=simulator evidence at Step 6, guarded by continuationActive
    const gateEBlock = runHook({
      hookEventName: 'Stop',
      conversationId: 'conv-1',
      workspacePaths: [ws],
      terminationReason: 'NO_TOOL_CALL',
      continuationActive: false,
    }, { PLUGIN_DATA: dataDir });
    assert.equal(gateEBlock.decision, 'continue');

    const gateEGuard = runHook({
      hookEventName: 'Stop',
      conversationId: 'conv-1',
      workspacePaths: [ws],
      terminationReason: 'NO_TOOL_CALL',
      continuationActive: true,
    }, { PLUGIN_DATA: dataDir });
    assert.deepEqual(gateEGuard, {});

    writeFileSync(join(ws, 'records', 'playtest.md'), '- verified runtime=simulator\n');
    const gateEPass = runHook({
      hookEventName: 'Stop',
      conversationId: 'conv-1',
      workspacePaths: [ws],
      terminationReason: 'NO_TOOL_CALL',
      continuationActive: false,
    }, { PLUGIN_DATA: dataDir });
    assert.deepEqual(gateEPass, {});
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('3. Live MCP Workspace Router + Multi-Workspace Handle Affinity + MCP App resource', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'qxqy-router-test-'));
  const dataDir = join(tmp, 'data');
  const wsA = join(tmp, 'ws-a');
  const wsB = join(tmp, 'ws-b');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(wsA, { recursive: true });
  mkdirSync(wsB, { recursive: true });
  writeFileSync(join(dataDir, 'workspaces.json'), JSON.stringify({ activeWorkspace: wsA }));

  const child = spawn(process.execPath, [join(repoRoot, 'bin', 'mcp-workspace-router.mjs'), '--data-dir', dataDir], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  let buf = '';
  const pending = new Map();
  let nextId = 1;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
      }
    }
  });

  function rpc(method, params = {}) {
    const id = nextId++;
    return new Promise((res, rej) => {
      pending.set(id, { resolve: res, reject: rej });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  try {
    const init = await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'smoke', version: '1.0' } });
    assert.equal(init.serverInfo.name, 'miliastra-simulator-router');

    const toolsRes = await rpc('tools/list');
    const names = toolsRes.tools.map(t => t.name);
    assert.ok(names.includes('qxqy_project_open'), 'must expose upstream qxqy_project_open');
    assert.ok(names.includes('qxqy_workspace_status'), 'must expose router status tool');
    assert.ok(names.includes('open_qxqy_studio'), 'must expose MCP App launcher');
    assert.ok(names.includes('qxqy_gil_inspect_ui'), 'must expose qxqy_gil_inspect_ui');
    assert.ok(names.includes('qxqy_gil_extract_ui'), 'must expose qxqy_gil_extract_ui');
    assert.ok(names.includes('qxqy_gil_inject_ui'), 'must expose qxqy_gil_inject_ui');
    assert.ok(names.includes('qxqy_gil_readonly_context'), 'must expose qxqy_gil_readonly_context');
    assert.ok(names.includes('app_gil_workbench'), 'must expose unified app_gil_workbench tool');
    assert.ok(!names.includes('app_gil_extract_and_open'), 'legacy fragmented app_gil_* tools must be consolidated into app_gil_workbench');
    assert.ok(!names.includes('app_read_guid_ledger'), 'app_read_guid_ledger must be consolidated into app_gil_workbench');

    const resRead = await rpc('resources/read', { uri: 'ui://miliastra-simulator/studio.html' });
    assert.equal(resRead.contents[0].mimeType, 'text/html;profile=mcp-app');
    const appHtml = resRead.contents[0].text;
    assert.ok(appHtml.includes('推送 GUID'));
    assert.ok(appHtml.includes('gil-drawer'), 'MCP App must include visual .gil workbench drawer');
    assert.ok(appHtml.includes('gil-dir-select'), 'MCP App must include .gil folder directory selector');
    assert.ok(appHtml.includes('gil-history-panel'), 'MCP App must include collapsible directory/file history panel');
    assert.ok(
      appHtml.indexOf('可视化提取（.gil → 模拟器）') < appHtml.indexOf('回写与导出（模拟器 → .gil）'),
      'Extract card must appear before Write-back & Export card'
    );
    assert.ok(appHtml.includes('app_gil_workbench'), 'MCP App must route panel calls through unified app_gil_workbench');
    assert.ok(appHtml.includes('customization://miliastra-simulator'), 'MCP App must guide users when tool is disabled');
    assert.ok(appHtml.includes('inject-diff-preview'), 'MCP App must include UI tree diff preview container');
    assert.ok(appHtml.includes('btn-stage-inject'), 'MCP App must include stage-and-preview button');
    assert.ok(appHtml.includes('btn-export-gil'), 'MCP App must include export .gil button');
    assert.ok(appHtml.includes('instance-select'), 'MCP App must include simulator instance switcher');
    assert.ok(appHtml.includes('btn-copy-gil-name'), 'MCP App must include copy original .gil filename button');
    assert.ok(appHtml.includes('btn-cleanup-extracted'), 'MCP App must include cleanup extracted saves button');
    assert.ok(appHtml.includes('btn-delete-save'), 'MCP App must include delete selected extracted save button');

    // Verify cleanup_extracted removes unused gil-extracted dirs while keeping active and manual saves
    const exKeepDir = join(wsA, 'gil-extracted', 'keep-unit');
    const exOldDir = join(wsA, 'gil-extracted', 'old-unit');
    mkdirSync(exKeepDir, { recursive: true });
    mkdirSync(exOldDir, { recursive: true });
    writeFileSync(join(exKeepDir, 'keep-ui.save.json'), JSON.stringify({ format: 'qxqy-simulator-save' }));
    writeFileSync(join(exOldDir, 'old-ui.save.json'), JSON.stringify({ format: 'qxqy-simulator-save' }));
    writeFileSync(join(wsA, 'manual-custom.save.json'), JSON.stringify({ format: 'qxqy-simulator-save' }));

    const cleanRes = await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: {
        action: 'cleanup_extracted',
        mode: 'all_unused',
        keepSaveRelPath: 'gil-extracted/keep-unit/keep-ui.save.json',
      },
    });
    assert.equal(cleanRes.structuredContent.removedCount, 1);
    assert.equal(existsSync(exOldDir), false, 'unused gil-extracted subdir must be removed');
    assert.equal(existsSync(exKeepDir), true, 'kept gil-extracted subdir must remain');
    assert.equal(existsSync(join(wsA, 'manual-custom.save.json')), true, 'manual save outside gil-extracted must never be removed');

    // Verify studio workbench HTML includes clear-history button, collapsible metrics toggle (default collapsed), and high-contrast select styles
    assert.ok(appHtml.includes('id="btn-clear-history"'), 'workbench must include clear history button');
    assert.ok(appHtml.includes('id="btn-toggle-metrics"'), 'workbench must include metrics row toggle button');
    assert.ok(appHtml.includes('.metrics { display: none;'), 'metrics row must be collapsed by default');
    assert.ok(appHtml.includes('.card select, .card input[type="text"]'), 'card selects and inputs must define distinct contrast styles');

    // Verify clear_history action clears directory history cleanly
    const clearHistRes = await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: {
        action: 'clear_history',
      },
    });
    assert.ok(!clearHistRes.isError, `clear_history failed: ${JSON.stringify(clearHistRes)}`);
    assert.equal(clearHistRes.structuredContent.ok, true);
    assert.deepEqual(clearHistRes.structuredContent.history, []);

    // Open project in wsA
    const openA = await rpc('tools/call', { name: 'qxqy_project_open', arguments: {} });
    const handleA = openA.structuredContent.handle;
    assert.match(handleA, /^ws-[a-f0-9]{8}:project-1$/);

    // Switch activeWorkspace to wsB via workspaces.json and open another project
    writeFileSync(join(dataDir, 'workspaces.json'), JSON.stringify({ activeWorkspace: wsB }));
    const openB = await rpc('tools/call', { name: 'qxqy_project_open', arguments: {} });
    const handleB = openB.structuredContent.handle;
    assert.match(handleB, /^ws-[a-f0-9]{8}:project-1$/);
    assert.notEqual(handleA, handleB, 'multi-workspace handles must never collide');

    // Verify Handle Affinity routes handleA back to wsA even while wsB is active
    const getA = await rpc('tools/call', { name: 'qxqy_studio_get', arguments: { handle: handleA } });
    assert.ok(!getA.isError);
    const status = await rpc('tools/call', { name: 'qxqy_workspace_status', arguments: {} });
    assert.equal(status.structuredContent.pooledBackends.length, 2);
    assert.equal(status.structuredContent.activeHandles.length, 2);
    assert.ok(status.structuredContent.runtimeCompatibility, 'qxqy_workspace_status must report runtimeCompatibility');
    assert.equal(status.structuredContent.runtimeCompatibility.packages['beyond-simulator-mcp'].lockedVersion, '1.1.2');

    // End-to-end single-function UI draw (via upstream qxqy_studio_patch) -> direct qxqy_gil_inject_ui into a .gil -> new file!
    const minimalLayout = Buffer.concat([
      encodeField(501, WIRE_TYPE.VARINT, 1073741825),
      encodeField(502, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(11, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.VARINT, 1073741825)),
        encodeField(501, WIRE_TYPE.VARINT, 1),
        encodeField(502, WIRE_TYPE.VARINT, 5),
      ])),
      encodeField(505, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(12, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.LEN, '默认布局')),
        encodeField(501, WIRE_TYPE.VARINT, 2),
        encodeField(502, WIRE_TYPE.VARINT, 15),
      ])),
      encodeField(505, WIRE_TYPE.LEN, encodeField(503, WIRE_TYPE.LEN, encodeField(502, WIRE_TYPE.VARINT, 11))),
    ]);
    const minimalGil = wrapContainer(
      Buffer.concat([
        encodeField(1, WIRE_TYPE.VARINT, 1073741920),
        encodeField(2, WIRE_TYPE.LEN, '路由直注测试关'),
        encodeField(9, WIRE_TYPE.LEN, Buffer.concat([
          encodeField(501, WIRE_TYPE.LEN, encodePackedVarints([1073741825])),
          encodeField(502, WIRE_TYPE.LEN, minimalLayout),
          encodeField(503, WIRE_TYPE.VARINT, 1),
        ])),
      ]),
      { kind: CONTAINER_KIND.GIL }
    );
    const targetGilPath = join(wsA, 'target.gil');
    writeFileSync(targetGilPath, minimalGil);

    const getA2 = await rpc('tools/call', { name: 'qxqy_studio_get', arguments: { handle: handleA } });
    const revA = getA2.structuredContent.revision;
    const rootA = getA2.structuredContent.root || getA2.structuredContent.project?.root;
    const childContainer = rootA?.children?.[0]?.id || rootA?.id;
    const patchA = await rpc('tools/call', {
      name: 'qxqy_studio_patch',
      arguments: {
        handle: handleA,
        op: { op: 'add', parentId: childContainer, kind: 'textbox', name: '直注功能弹窗', expectedRevision: revA },
      },
    });
    assert.ok(!patchA.isError, `patchA failed: ${JSON.stringify(patchA)}`);

    // Switch workspaces.json back to wsA for relative output
    writeFileSync(join(dataDir, 'workspaces.json'), JSON.stringify({ activeWorkspace: wsA }));
    const injRes = await rpc('tools/call', {
      name: 'qxqy_gil_inject_ui',
      arguments: {
        targetGilPath,
        handle: handleA,
      },
    });
    assert.ok(!injRes.isError, `qxqy_gil_inject_ui failed: ${JSON.stringify(injRes)}`);
    assert.equal(injRes.structuredContent.ok, true);
    assert.ok(injRes.structuredContent.outputGilPath.endsWith('target.patched.gil'));
    assert.ok(existsSync(injRes.structuredContent.outputGilPath));
    const parsedInjected = parseGil(readFileSync(injRes.structuredContent.outputGilPath));
    assert.ok(parsedInjected.ui.widgets.some(w => w.name === '直注功能弹窗'));

    // Now inspect & extract from the newly created .gil via MCP router!
    const inspRes = await rpc('tools/call', {
      name: 'qxqy_gil_inspect_ui',
      arguments: { gilPath: injRes.structuredContent.outputGilPath },
    });
    assert.equal(inspRes.structuredContent.summary.serverContainerCount, 1);

    const extRes = await rpc('tools/call', {
      name: 'qxqy_gil_extract_ui',
      arguments: { gilPath: injRes.structuredContent.outputGilPath, all: true },
    });
    assert.equal(extRes.structuredContent.ok, true);
    assert.ok(existsSync(extRes.structuredContent.giaPath));
    assert.ok(existsSync(extRes.structuredContent.savePath));
    assert.ok(existsSync(extRes.structuredContent.bridgePath));

    // Verify reset_instance resets write-back & export panel controls in studio-app-html
    const studioHtml = renderStudioAppHtml('http://127.0.0.1:4173', 'tok');
    assert.ok(studioHtml.includes("injectOutName.value = ''"));
    assert.ok(studioHtml.includes("injectCalMode.value = 'safe'"));
    assert.ok(studioHtml.includes('chkForceGuid.checked = false'));

    // Verify visual .gil workbench unified app_gil_workbench tool: target switch, provenance detection, readonly context
    const setTargetRes = await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: { action: 'set_target', gilPath: injRes.structuredContent.outputGilPath },
    });
    assert.equal(setTargetRes.structuredContent.targetGil.fileName, 'target.patched.gil');
    assert.ok(setTargetRes.structuredContent.targetGil.units.length >= 1);
    assert.equal(
      setTargetRes.structuredContent.targetGil.units.filter(u => u.unitType === 'server-container').length,
      1
    );

    const wbSameSource = await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: { action: 'state', saveRelPath: extRes.structuredContent.saveRelPath },
    });
    assert.equal(wbSameSource.structuredContent.provenance.originType, 'gil-extracted');
    assert.equal(wbSameSource.structuredContent.placementIntent.kind, 'in-place-replace');

    // Switch target to the original target.gil (different SHA/path) -> intent must flip to cross-stage-add
    await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: { action: 'set_target', gilPath: targetGilPath },
    });
    const wbCrossStage = await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: { action: 'state', saveRelPath: extRes.structuredContent.saveRelPath },
    });
    assert.equal(wbCrossStage.structuredContent.placementIntent.kind, 'cross-stage-add');

    // Verify dry-run UI tree diff preview via app_gil_workbench before writing to disk
    const diffOutPath = join(wsA, 'dryrun-never-written.gil');
    const dryRunRes = await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: {
        action: 'inject_current',
        targetGilPath,
        saveRelPath: extRes.structuredContent.saveRelPath,
        outputGilPath: diffOutPath,
        dryRun: true,
      },
    });
    assert.ok(!dryRunRes.isError, `app_gil_workbench inject_current dryRun failed: ${JSON.stringify(dryRunRes)}`);
    assert.equal(dryRunRes.structuredContent.dryRun, true);
    assert.equal(existsSync(diffOutPath), false, 'dryRun must not write output .gil to disk');
    assert.ok(dryRunRes.structuredContent.uiDiff?.summary, 'dryRun must return structured uiDiff.summary');
    assert.ok(dryRunRes.structuredContent.uiDiff.summary.addedCount >= 1, 'uiDiff must show added widgets');

    // Verify directory attachment (set_dir) + per-directory import/process/export history
    const extGilDir = join(tmp, 'external-gil-folder');
    mkdirSync(extGilDir, { recursive: true });
    const extGilA = join(extGilDir, 'alpha.gil');
    const extGilB = join(extGilDir, 'beta.gil');
    writeFileSync(extGilA, minimalGil);
    writeFileSync(extGilB, readFileSync(injRes.structuredContent.outputGilPath));

    const setDirRes = await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: { action: 'set_dir', dirPath: extGilDir },
    });
    assert.ok(!setDirRes.isError, `app_gil_workbench set_dir failed: ${JSON.stringify(setDirRes)}`);
    assert.equal(setDirRes.structuredContent.activeGilDir, extGilDir);
    assert.equal(setDirRes.structuredContent.availableGils.length, 2, 'must list all .gil files inside attached directory');
    assert.ok(
      setDirRes.structuredContent.history.some(h => h.dirPath === extGilDir && h.counts.import >= 1),
      'directory history must record attached directory and import action'
    );

    // Export readonly context on alpha.gil -> records 'process' action in external-gil-folder history
    const exportRoRes = await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: { action: 'export_readonly_context', gilPath: extGilA },
    });
    assert.equal(exportRoRes.structuredContent.ok, true);

    // Two-step flow: stageTemp into temporary .gil -> export to original directory via export_staged
    const stageRes = await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: {
        action: 'inject_current',
        targetGilPath: extGilA,
        saveRelPath: extRes.structuredContent.saveRelPath,
        stageTemp: true,
      },
    });
    assert.ok(!stageRes.isError, `app_gil_workbench stageTemp failed: ${JSON.stringify(stageRes)}`);
    assert.equal(stageRes.structuredContent.staged, true);
    assert.ok(existsSync(stageRes.structuredContent.stagedGilPath), 'staged temp .gil must exist');
    assert.equal(existsSync(join(extGilDir, 'alpha.patched.gil')), false, 'stageTemp must NOT write to original directory yet');

    const exportStagedRes = await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: {
        action: 'export_staged',
        stagedGilPath: stageRes.structuredContent.stagedGilPath,
        targetGilPath: extGilA,
        effectiveMode: stageRes.structuredContent.effectiveMode,
      },
    });
    assert.ok(!exportStagedRes.isError, `app_gil_workbench export_staged failed: ${JSON.stringify(exportStagedRes)}`);
    assert.equal(exportStagedRes.structuredContent.usedFallbackDir, false);
    assert.equal(exportStagedRes.structuredContent.outputGilPath, join(extGilDir, 'alpha.patched.gil'));
    assert.ok(existsSync(exportStagedRes.structuredContent.outputGilPath), 'exported .gil must exist in original directory');

    // Fallback directory when no targetGilPath (no original directory) -> exports to <workspace>/gil-exported/
    const fallbackExportRes = await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: {
        action: 'export_staged',
        stagedGilPath: stageRes.structuredContent.stagedGilPath,
        outputGilPath: 'fallback-out.gil',
      },
    });
    assert.ok(!fallbackExportRes.isError, `fallback export_staged failed: ${JSON.stringify(fallbackExportRes)}`);
    assert.equal(fallbackExportRes.structuredContent.usedFallbackDir, true);
    assert.equal(fallbackExportRes.structuredContent.outputGilPath, join(wsA, 'gil-exported', 'fallback-out.gil'));
    assert.ok(existsSync(fallbackExportRes.structuredContent.outputGilPath));

    const wbWithHistory = await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: { action: 'state' },
    });
    const extDirHist = wbWithHistory.structuredContent.history.find(h => h.dirPath === extGilDir);
    assert.ok(extDirHist, 'history must include external-gil-folder');
    assert.ok(extDirHist.counts.import >= 1, 'history must count import');
    assert.ok(extDirHist.counts.process >= 1, 'history must count process');
    assert.ok(extDirHist.counts.export >= 1, 'history must count export');
    const alphaRec = extDirHist.files.find(f => f.fileName === 'alpha.gil');
    assert.ok(alphaRec && alphaRec.types.includes('import') && alphaRec.types.includes('process') && alphaRec.types.includes('export'));

    const ledgerRes = await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: { action: 'read_guid_ledger' },
    });
    assert.ok(!ledgerRes.isError && Array.isArray(ledgerRes.structuredContent.ledgers));

    // Verify multi-instance isolation: create custom instance, set its own .gil dir, switch back to default -> untouched
    const inst2Dir = join(tmp, 'inst2-gils');
    mkdirSync(inst2Dir, { recursive: true });
    writeFileSync(join(inst2Dir, 'inst2-only.gil'), minimalGil);

    const createInstRes = await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: { action: 'create_instance', instanceName: '测试实例2' },
    });
    assert.ok(!createInstRes.isError, `create_instance failed: ${JSON.stringify(createInstRes)}`);
    const inst2Id = createInstRes.structuredContent.activeInstanceId;
    assert.notEqual(inst2Id, 'default');
    assert.equal(createInstRes.structuredContent.instances.length, 2);
    assert.notEqual(createInstRes.structuredContent.activeWorkspace, wsA, 'custom instance must have isolated workspace');

    const inst2SetDir = await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: { action: 'set_dir', dirPath: inst2Dir },
    });
    assert.equal(inst2SetDir.structuredContent.targetGil?.fileName, 'inst2-only.gil');

    // Reset inst2 -> clears its .gil dir/target state without deleting files on disk or touching default instance
    const inst2Ws = createInstRes.structuredContent.activeWorkspace;
    const inst2Marker = join(inst2Ws, 'keep-me.txt');
    writeFileSync(inst2Marker, 'do not delete');
    const resetInstRes = await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: { action: 'reset_instance', instanceId: inst2Id },
    });
    assert.ok(!resetInstRes.isError, `reset_instance failed: ${JSON.stringify(resetInstRes)}`);
    assert.equal(resetInstRes.structuredContent.instanceReset?.ok, true);
    assert.equal(resetInstRes.structuredContent.activeInstanceId, inst2Id);
    assert.equal(resetInstRes.structuredContent.activeGilDir, inst2Ws, 'reset must clear inst2 activeGilDir back to its workspace');
    assert.equal(resetInstRes.structuredContent.targetGil, null, 'reset must clear inst2 targetGil');
    assert.ok(existsSync(inst2Marker), 'reset_instance must NOT delete any disk files');

    // Switch back to default instance -> must still point to extGilDir, completely unaffected by inst2
    const switchBackRes = await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: { action: 'switch_instance', instanceId: 'default' },
    });
    assert.equal(switchBackRes.structuredContent.activeInstanceId, 'default');
    assert.equal(switchBackRes.structuredContent.activeGilDir, extGilDir);

    const delInstRes = await rpc('tools/call', {
      name: 'app_gil_workbench',
      arguments: { action: 'delete_instance', instanceId: inst2Id },
    });
    assert.equal(delInstRes.structuredContent.instances.length, 1);

    // Verify qxqy_gil_readonly_context MCP tool
    const readonlyRes = await rpc('tools/call', {
      name: 'qxqy_gil_readonly_context',
      arguments: { gilPath: targetGilPath },
    });
    assert.equal(readonlyRes.structuredContent.ok, true);
    assert.equal(readonlyRes.structuredContent.context.levelName, '路由直注测试关');
    assert.ok(readonlyRes.structuredContent.luaTemplate.includes('local StageRef = {'));
  } finally {
    try { child.stdin.end(); } catch {}
    await new Promise(r => {
      const t = setTimeout(() => { killProcessTree(child); r(); }, 1500);
      child.once('exit', () => { clearTimeout(t); r(); });
    });
    killProcessTree(child);
    await new Promise(r => setTimeout(r, 400));
    try {
      rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
    } catch {}
  }
});

test('4. Live Sidecar Loopback Proxy strips frame-ancestors CSP and blocks non-loopback Host', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'qxqy-sidecar-test-'));
  const dataDir = join(tmp, 'data');
  const ws = join(tmp, 'game');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(ws, { recursive: true });
  writeFileSync(join(dataDir, 'workspaces.json'), JSON.stringify({ activeWorkspace: ws }));

  const proxyPort = 14173;
  const backendBase = 14181;
  const proc = spawn(process.execPath, [join(repoRoot, 'sidecars', 'web', 'main.mjs')], {
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...process.env,
      PLUGIN_DATA: dataDir,
      QXQY_PROXY_PORT: String(proxyPort),
      QXQY_BACKEND_BASE_PORT: String(backendBase),
    },
  });

  try {
    // Wait for proxy listener
    let ready = false;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await httpGet(proxyPort, '/health');
        if (res.status === 200) { ready = true; break; }
      } catch {}
      await new Promise(r => setTimeout(r, 200));
    }
    assert.ok(ready, 'Sidecar proxy must respond 200 on /health');

    const editorRes = await httpGet(proxyPort, '/editor');
    assert.equal(editorRes.status, 200);
    const csp = String(editorRes.headers['content-security-policy'] || '');
    assert.ok(!/frame-ancestors/i.test(csp), `CSP must strip all frame-ancestors directives, got: ${csp}`);
    assert.ok(editorRes.body.includes('/__qxqy_session_shim.js'), '/editor HTML must inject same-origin session shim');
    assert.ok(editorRes.body.includes('/__qxqy_download_shim.js'), '/editor HTML must inject same-origin download shim');

    const playRes = await httpGet(proxyPort, '/editor/play');
    const playCsp = String(playRes.headers['content-security-policy'] || '');
    assert.ok(!/frame-ancestors/i.test(playCsp), `Play CSP must strip frame-ancestors 'self', got: ${playCsp}`);
    assert.ok(playRes.body.includes('/__qxqy_session_shim.js'), '/editor/play HTML must inject same-origin session shim');

    const sessionShimRes = await httpGet(proxyPort, '/__qxqy_session_shim.js');
    assert.equal(sessionShimRes.status, 200);
    assert.ok(sessionShimRes.body.includes('qxqy-editor-session'));

    const shimRes = await httpGet(proxyPort, '/__qxqy_download_shim.js');
    assert.equal(shimRes.status, 200);
    assert.ok(shimRes.body.includes('__qxqy_proxy_save_download'));

    const postJson = (path, payloadObj, extraHeaders = {}) => {
      const payload = JSON.stringify(payloadObj);
      return new Promise((resolveReq, rejectReq) => {
        const req = httpRequest(
          {
            host: '127.0.0.1',
            port: proxyPort,
            path,
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'content-length': Buffer.byteLength(payload),
              ...extraHeaders,
            },
          },
          res => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', c => { body += c; });
            res.on('end', () => resolveReq({ status: res.statusCode, body: JSON.parse(body) }));
          }
        );
        req.on('error', rejectReq);
        req.write(payload);
        req.end();
      });
    };

    const wsStateAfterListen = JSON.parse(readFileSync(join(dataDir, 'workspaces.json'), 'utf8'));
    const proxyToken = wsStateAfterListen.proxyToken;
    assert.ok(typeof proxyToken === 'string' && proxyToken.length >= 16, 'workspaces.json must contain proxyToken');

    // Verify missing x-qxqy-token is rejected with 403
    const unauthSave = await postJson('/__qxqy_proxy_save_download', {
      filename: 'unauth.gia',
      base64: Buffer.from('NOPE', 'utf8').toString('base64'),
    });
    assert.equal(unauthSave.status, 403, 'Missing x-qxqy-token on save_download must return 403');

    const unauthReset = await postJson('/__qxqy_proxy_reset_instance', { workspace: ws });
    assert.equal(unauthReset.status, 403, 'Missing x-qxqy-token on reset_instance must return 403');

    // Verify proxied download endpoint saves .gia to <activeWorkspace>/exports/
    const saveRes = await postJson(
      '/__qxqy_proxy_save_download',
      {
        filename: 'test-export.gia',
        base64: Buffer.from('FAKE_GIA_BYTES', 'utf8').toString('base64'),
      },
      { 'x-qxqy-token': proxyToken }
    );
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.body.ok, true);
    assert.ok(existsSync(join(ws, 'exports', 'test-export.gia')), 'proxied download must write .gia to workspace/exports');

    // Verify reset rejects unknown workspace with 403 even with valid token
    const unknownReset = await postJson(
      '/__qxqy_proxy_reset_instance',
      { workspace: join(tmp, 'unregistered-ws') },
      { 'x-qxqy-token': proxyToken }
    );
    assert.equal(unknownReset.status, 403, 'Unknown workspace on reset_instance must return 403');

    // Verify proxied reset endpoint kills & respawns a fresh beyond-simulator-web backend on a new port
    const resetRes = await postJson(
      '/__qxqy_proxy_reset_instance',
      { workspace: ws },
      { 'x-qxqy-token': proxyToken }
    );
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.body.ok, true);
    assert.equal(resetRes.body.restarted, true);
    assert.ok(resetRes.body.port > backendBase, `reset backend must spawn on a fresh port > ${backendBase}, got ${resetRes.body.port}`);
    const editorAfterReset = await httpGet(proxyPort, '/editor');
    assert.equal(editorAfterReset.status, 200, '/editor must remain healthy right after instance reset');

    const forbidden = await httpGet(proxyPort, '/health', { host: 'evil.example.com' });
    assert.equal(forbidden.status, 403, 'Non-loopback Host header must be rejected');
  } finally {
    killProcessTree(proc);
    await new Promise(r => {
      if (proc.exitCode !== null || proc.killed) return r();
      const t = setTimeout(r, 1500);
      proc.once('exit', () => { clearTimeout(t); r(); });
    });
    await new Promise(r => setTimeout(r, 300));
    rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
  }
});

test('10. Mod manager runtime toggle, persistence, and studio UI Mod dropdown', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'qxqy-mod-test-'));
  const stateFile = join(tmp, 'mods-state.json');
  try {
    const mm1 = await createModManager({ stateFile });
    const st1 = mm1.getStatus();
    assert.equal(st1.ok, true);
    const maskMod = st1.mods.find(m => m.id === 'mask-enable-fill');
    assert.ok(maskMod, 'mask-enable-fill mod must be discovered');
    assert.equal(maskMod.enabled, true);
    const nonmaskMod = st1.mods.find(m => m.id === 'nonmask-primitive-radial90');
    assert.ok(nonmaskMod, 'nonmask-primitive-radial90 mod must be discovered');
    assert.equal(nonmaskMod.enabled, true);
    assert.equal(mm1.needsAssetTransform('/play-renderer.js'), true);

    // Disable mod & verify persistence across fresh manager instance
    const offRes = mm1.setModEnabled('mask-enable-fill', false);
    const offNonmask = mm1.setModEnabled('nonmask-primitive-radial90', false);
    assert.equal(offRes.ok, true);
    assert.equal(offRes.enabled, false);
    assert.equal(offNonmask.ok, true);
    assert.equal(mm1.needsAssetTransform('/play-renderer.js'), true, 'needsAssetTransform must stay true for cache-busting');
    const skipped = mm1.applyAssetMods('/play-renderer.js', 'raw_code');
    assert.equal(skipped.code, 'raw_code');
    assert.deepEqual(skipped.appliedIds, []);
    mm1.setModEnabled('nonmask-primitive-radial90', true);

    const mm2 = await createModManager({ stateFile });
    const maskMod2 = mm2.getStatus().mods.find(m => m.id === 'mask-enable-fill');
    assert.equal(maskMod2.enabled, false, 'disabled state must persist across restarts');

    // Re-enable mod
    const onRes = mm2.setModEnabled('mask-enable-fill', true);
    assert.equal(onRes.ok, true);
    assert.equal(onRes.enabled, true);

    const mm3 = await createModManager({ stateFile });
    assert.equal(mm3.getStatus().mods.find(m => m.id === 'mask-enable-fill').enabled, true);

    // Verify studio UI places Mod button to the left of Instance button with dropdown
    const html = renderStudioAppHtml('http://127.0.0.1:4173');
    const modBtnIdx = html.indexOf('id="btn-toggle-mods"');
    const instBtnIdx = html.indexOf('id="btn-toggle-inst"');
    assert.ok(modBtnIdx > 0 && instBtnIdx > modBtnIdx, 'Mod button must appear to the left of Instance button');
    assert.ok(html.includes('id="mod-dropdown"'), 'Mod dropdown container must be present');
    assert.ok(html.includes("callWorkbench('set_mod_enabled'"), 'UI must invoke set_mod_enabled action');
    assert.ok(html.includes('/__qxqy_live/events'), 'Studio UI must subscribe to live SSE control stream');
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('11. MCP frame guard spills oversized snapshots to .qxqy-mcp-cache and bounds RPC frame bytes', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'qxqy-frame-guard-'));
  try {
    const hugeSource = 'local x = 1\n'.repeat(12000);
    const largeSnapshot = {
      version: 7,
      storage: { path: 'demo.save.json', hasDraft: false },
      controlGuidChanges: [{ oldGuid: 101, newGuid: 202 }],
      assets: {
        scripts: [
          { id: 's1', name: 'main', path: 'lua/main.lua', source: hugeSource },
        ],
      },
      ui: {
        roots: [{ id: 'r1', name: 'RootHUD', type: 'panel', children: [{ id: 'b1', name: 'BtnStart', type: 'button' }] }],
      },
    };
    const bigToolRes = {
      content: [{ type: 'text', text: JSON.stringify(largeSnapshot, null, 2) }],
      structuredContent: largeSnapshot,
    };

    const guarded = guardMcpToolResult('qxqy_studio_get', bigToolRes, tmp, { maxBytes: 8192 });
    assert.equal(guarded.structuredContent._truncated, true);
    assert.equal(guarded.structuredContent.tool, 'qxqy_studio_get');
    assert.ok(guarded.structuredContent.fullSnapshotFile && existsSync(guarded.structuredContent.fullSnapshotFile));
    assert.equal(guarded.structuredContent.summary.version, 7);
    assert.equal(guarded.structuredContent.summary.scriptCount, 1);
    assert.equal(guarded.structuredContent.summary.ui.totalNodes, 2);

    const frame = serializeSafeRpcMessage({ jsonrpc: '2.0', id: 99, result: bigToolRes }, 16384);
    assert.ok(frame.endsWith('\n'));
    assert.ok(Buffer.byteLength(frame, 'utf8') <= 16384, 'serializeSafeRpcMessage must enforce hardMaxBytes');
    const parsedFrame = JSON.parse(frame);
    assert.equal(parsedFrame.id, 99);
    assert.ok(parsedFrame.result.content[0].text.includes('TRUNCATED BY QXQY FRAME GUARD'));
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
});

test('12. Live bidirectional sidecar bus, SSE command broadcast, and qxqy_live_control MCP tool', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'qxqy-live-bus-'));
  const dataDir = join(tmp, 'data');
  const ws = join(tmp, 'game');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(ws, { recursive: true });
  writeFileSync(join(dataDir, 'workspaces.json'), JSON.stringify({ activeWorkspace: ws }));

  const proxyPort = 14273;
  const backendBase = 14281;
  const sidecarProc = spawn(process.execPath, [join(repoRoot, 'sidecars', 'web', 'main.mjs')], {
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...process.env,
      PLUGIN_DATA: dataDir,
      QXQY_PROXY_PORT: String(proxyPort),
      QXQY_BACKEND_BASE_PORT: String(backendBase),
    },
  });

  let routerProc = null;
  try {
    let ready = false;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await httpGet(proxyPort, '/health');
        if (res.status === 200) { ready = true; break; }
      } catch {}
      await new Promise(r => setTimeout(r, 200));
    }
    assert.ok(ready, 'Sidecar proxy must respond 200 on /health');

    const postJson = (path, payloadObj, extraHeaders = {}) => {
      const payload = JSON.stringify(payloadObj);
      return new Promise((resolveReq, rejectReq) => {
        const req = httpRequest(
          {
            host: '127.0.0.1',
            port: proxyPort,
            path,
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'content-length': Buffer.byteLength(payload),
              ...extraHeaders,
            },
          },
          res => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', c => { body += c; });
            res.on('end', () => resolveReq({ status: res.statusCode, body: JSON.parse(body) }));
          }
        );
        req.on('error', rejectReq);
        req.write(payload);
        req.end();
      });
    };

    const wsState = JSON.parse(readFileSync(join(dataDir, 'workspaces.json'), 'utf8'));
    const proxyToken = wsState.proxyToken;
    assert.ok(proxyToken);

    // 1. Register live session & verify status reflects it
    const regRes = await postJson('/__qxqy_live/register_session', {
      sessionId: 'live_test_session_01',
      mode: 'editor',
    });
    assert.equal(regRes.status, 200);
    assert.equal(regRes.body.ok, true);

    const statusRes = await httpGet(proxyPort, '/__qxqy_live/status');
    assert.equal(statusRes.status, 200);
    const statusJson = JSON.parse(statusRes.body);
    assert.equal(statusJson.activeSession.sessionId, 'live_test_session_01');

    // 2. Client log capture & retrieval
    const logPost = await postJson('/__qxqy_live/client_log', {
      level: 'error',
      source: 'window.onerror',
      message: 'Simulated Lua UI runtime error',
      sessionId: 'live_test_session_01',
    });
    assert.equal(logPost.status, 200);
    const logsRes = await httpGet(proxyPort, '/__qxqy_live/client_logs?limit=10');
    const logsJson = JSON.parse(logsRes.body);
    assert.equal(logsJson.logs.length, 1);
    assert.equal(logsJson.logs[0].message, 'Simulated Lua UI runtime error');

    // 3. SSE event delivery & CSRF protection on /__qxqy_live/command
    const unauthCmd = await postJson('/__qxqy_live/command', { event: 'toast', payload: { message: 'hi' } });
    assert.equal(unauthCmd.status, 403);

    const ssePromise = new Promise((resolveSse, rejectSse) => {
      const req = httpRequest({ host: '127.0.0.1', port: proxyPort, path: '/__qxqy_live/events', method: 'GET' }, res => {
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', chunk => {
          buf += chunk;
          if (buf.includes('event: switch_view') && buf.includes('"view":"play"')) {
            req.destroy();
            resolveSse(buf);
          }
        });
      });
      req.on('error', err => {
        if (err.code !== 'ECONNRESET') rejectSse(err);
      });
      req.end();
      setTimeout(() => rejectSse(new Error('Timed out waiting for SSE switch_view event')), 5000).unref();
    });
    await new Promise(r => setTimeout(r, 150));
    const cmdRes = await postJson(
      '/__qxqy_live/command',
      { event: 'switch_view', payload: { view: 'play' } },
      { 'x-qxqy-token': proxyToken }
    );
    assert.equal(cmdRes.status, 200);
    assert.ok(cmdRes.body.delivered >= 1);
    const sseOutput = await ssePromise;
    assert.ok(sseOutput.includes('event: switch_view'));

    // 4. Router exposes qxqy_live_control & reads live editor session
    routerProc = spawn(process.execPath, [join(repoRoot, 'bin', 'mcp-workspace-router.mjs'), '--data-dir', dataDir], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        QXQY_PROXY_PORT: String(proxyPort),
        QXQY_SIDECAR_PROXY_URL: `http://127.0.0.1:${proxyPort}`,
      },
    });
    let rpcSeq = 1;
    let outBuf = '';
    const pendingRpc = new Map();
    routerProc.stdout.setEncoding('utf8');
    routerProc.stdout.on('data', chunk => {
      outBuf += chunk;
      let nl;
      while ((nl = outBuf.indexOf('\n')) >= 0) {
        const line = outBuf.slice(0, nl).trim();
        outBuf = outBuf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id !== undefined && pendingRpc.has(msg.id)) {
          const { resolve: r, reject: j } = pendingRpc.get(msg.id);
          pendingRpc.delete(msg.id);
          if (msg.error) j(new Error(msg.error.message));
          else r(msg.result);
        }
      }
    });
    const callRouter = (method, params = {}) => {
      const id = rpcSeq++;
      return new Promise((resolveCall, rejectCall) => {
        pendingRpc.set(id, { resolve: resolveCall, reject: rejectCall });
        routerProc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      });
    };

    await callRouter('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } });
    const listRes = await callRouter('tools/list', {});
    assert.ok(listRes.tools.some(t => t.name === 'qxqy_live_control'), 'tools/list must expose qxqy_live_control');

    const liveStatus = await callRouter('tools/call', { name: 'qxqy_live_control', arguments: { action: 'status' } });
    assert.equal(liveStatus.structuredContent.ok, true);
    assert.equal(liveStatus.structuredContent.live.activeSession.sessionId, 'live_test_session_01');

    const liveEditor = await callRouter('tools/call', { name: 'qxqy_live_control', arguments: { action: 'editor_get', section: 'summary' } });
    assert.equal(liveEditor.structuredContent.ok, true);
    assert.equal(liveEditor.structuredContent.sessionId, 'live_test_session_01');

    const livePlayBefore = await callRouter('tools/call', { name: 'qxqy_live_control', arguments: { action: 'play_get' } });
    assert.equal(livePlayBefore.structuredContent.ok, true);
    assert.equal(livePlayBefore.structuredContent.running, false);

    const livePlayStart = await callRouter('tools/call', {
      name: 'qxqy_live_control',
      arguments: { action: 'play_control', playAction: 'start', playArgs: { clockMode: 'manual' } },
    });
    assert.equal(livePlayStart.structuredContent.ok, true);
    assert.equal(livePlayStart.structuredContent.play.running, true);

    const livePlayDuring = await callRouter('tools/call', { name: 'qxqy_live_control', arguments: { action: 'play_get' } });
    assert.equal(livePlayDuring.structuredContent.ok, true);
    assert.equal(livePlayDuring.structuredContent.running, true);
    assert.equal(livePlayDuring.structuredContent.play.running, true);

    const livePlayStop = await callRouter('tools/call', {
      name: 'qxqy_live_control',
      arguments: { action: 'play_control', playAction: 'stop' },
    });
    assert.equal(livePlayStop.structuredContent.ok, true);
  } finally {
    if (routerProc) killProcessTree(routerProc);
    killProcessTree(sidecarProc);
    await new Promise(r => setTimeout(r, 300));
    rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
  }
});

test('13. Upstream 1.1.2 parity: changelog lock, zero-paste annotations, mods apply cleanly, review/video shim guard & Gate B', async () => {
  const lock = JSON.parse(readFileSync(join(repoRoot, 'RUNTIME_LOCK.json'), 'utf8'));
  assert.equal(lock.upstreamChangelogUrl, 'https://docs.qq.com/doc/DQ0N2dHpnSktIUmpu');
  assert.equal(lock.packages['beyond-simulator-mcp'].version, '1.1.2');
  assert.equal(lock.packages['beyond-simulator-web'].version, '1.1.2');

  const skillsLock = JSON.parse(readFileSync(join(repoRoot, 'skills', 'UPSTREAM_LOCK.json'), 'utf8'));
  assert.equal(skillsLock.changelogUrl, 'https://docs.qq.com/doc/DQ0N2dHpnSktIUmpu');

  // Verify SESSION_SHIM_JS guards both ?review=1 and ?video=1 against sessionStorage pollution
  const mainSrc = readFileSync(join(repoRoot, 'sidecars', 'web', 'main.mjs'), 'utf8');
  assert.ok(mainSrc.includes("var isReviewMode = location.pathname === '/editor/play' && (params.get('review') === '1' || params.get('video') === '1');"));
  assert.ok(mainSrc.includes("/__qxqy_live/annotation_event"), 'sidecar must expose annotation_event endpoint');
  assert.ok(mainSrc.includes("/__qxqy_live/annotations"), 'sidecar must expose annotations endpoint');
  assert.ok(mainSrc.includes("broadcastLiveEvent('annotation_updated'"), 'sidecar must broadcast annotation_updated SSE');
  assert.ok(mainSrc.includes("reqPath === '/editor/api/review' || reqPath === '/editor/api/video'"), 'sidecar must intercept review and video API posts');
  assert.ok(mainSrc.includes('let ownsFixedPort = false;'), 'sidecar must guard proxyToken writes with ownsFixedPort');
  assert.ok(mainSrc.includes("req.method === 'OPTIONS' && reqPath === '/__qxqy_mods/toggle'"), 'sidecar must handle CORS preflight for mod toggle fallback');

  // Verify tool-definitions exposes annotation_get, play_screenshot, play_annotate and script_sync_from_disk in qxqy_live_control
  const toolDefSrc = readFileSync(join(repoRoot, 'lib', 'router', 'tool-definitions.mjs'), 'utf8');
  assert.ok(toolDefSrc.includes("'annotation_get'"), 'qxqy_live_control schema must include annotation_get');
  assert.ok(toolDefSrc.includes("'play_screenshot'"), 'qxqy_live_control schema must include play_screenshot');
  assert.ok(toolDefSrc.includes("'play_annotate'"), 'qxqy_live_control schema must include play_annotate');
  assert.ok(toolDefSrc.includes("'script_sync_from_disk'"), 'qxqy_live_control schema must include script_sync_from_disk');

  // Verify studio-app-html.mjs places btn-attach-ctx to the left of btn-toggle-gil in toolbar .right, keeps btn-sync-guid in inst-panel, and handles annotation_updated + review/video views
  const studioHtmlSrc = readFileSync(join(repoRoot, 'lib', 'gil-workbench', 'studio-app-html.mjs'), 'utf8');
  assert.ok(studioHtmlSrc.includes("fetch(PROXY + '/__qxqy_mods/toggle'"), 'studio UI must retain direct mod toggle fallback');
  assert.ok(!studioHtmlSrc.includes('id="btn-reload-editor"'), 'studio UI must remove redundant btn-reload-editor');
  assert.ok(studioHtmlSrc.includes("es.addEventListener('annotation_updated'"), 'studio UI must listen for annotation_updated SSE');
  assert.ok(studioHtmlSrc.includes("data.view === 'review' && data.reviewId"), 'studio UI switch_view must handle review view');
  assert.ok(studioHtmlSrc.includes("data.view === 'video' && data.videoId"), 'studio UI switch_view must handle video view');
  const rightBarStart = studioHtmlSrc.indexOf('<div class="right">');
  const rightBarEnd = studioHtmlSrc.indexOf('id="inst-panel"');
  assert.ok(rightBarStart > 0 && rightBarEnd > rightBarStart, 'studio UI must contain toolbar .right before #inst-panel');
  const rightBarHtml = studioHtmlSrc.slice(rightBarStart, rightBarEnd);
  const attachIdx = rightBarHtml.indexOf('id="btn-attach-ctx"');
  const gilToggleIdx = rightBarHtml.indexOf('id="btn-toggle-gil"');
  assert.ok(attachIdx > 0 && gilToggleIdx > attachIdx, 'btn-attach-ctx must sit to the left of btn-toggle-gil inside toolbar .right');
  const instPanelStart = studioHtmlSrc.indexOf('id="inst-panel"');
  const instPanelEnd = studioHtmlSrc.indexOf('id="new-instance-bar"');
  assert.ok(instPanelStart > 0 && instPanelEnd > instPanelStart, 'studio UI must contain #inst-panel before #new-instance-bar');
  const instPanelHtml = studioHtmlSrc.slice(instPanelStart, instPanelEnd);
  assert.ok(!instPanelHtml.includes('id="btn-attach-ctx"'), 'btn-attach-ctx must no longer live inside #inst-panel');
  assert.ok(instPanelHtml.includes('id="btn-sync-guid"'), 'btn-sync-guid must live inside #inst-panel');
  assert.ok(!instPanelHtml.includes('class="primary"'), 'btn-sync-guid must be a normal button without primary class');
  assert.ok(studioHtmlSrc.includes('script_sync_from_disk'), 'btn-attach-ctx prompt must guide AI to use script_sync_from_disk');
  assert.ok(!studioHtmlSrc.includes("btnAttachCtx.textContent = '💬 分屏指引'"), 'btn-attach-ctx must keep its label and copy to clipboard even without chat caps');

  // Verify Gate B blocks qxqy_studio_play_annotate during Steps 1-4
  const tmp = mkdtempSync(join(tmpdir(), 'qxqy-gate-b-annotate-'));
  try {
    mkdirSync(join(tmp, 'docs'), { recursive: true });
    writeFileSync(join(tmp, 'docs', 'production-plan.md'), 'current_step: 2\nstatus: in_progress\n', 'utf8');
    for (const blockedTool of ['qxqy_studio_play_annotate', 'qxqy_studio_query', 'qxqy_studio_batch']) {
      const hookRes = execFileSync(process.execPath, [join(repoRoot, 'scripts', 'qxqy-hook-engine.mjs')], {
        input: JSON.stringify({
          hookEventName: 'PreToolUse',
          workspacePaths: [tmp],
          toolCall: {
            name: 'call_mcp_tool',
            args: { ServerName: 'miliastra-simulator', ToolName: blockedTool, Arguments: { action: 'show' } },
          },
        }),
        env: { ...process.env, PLUGIN_DATA: join(tmp, 'plugin-data') },
        encoding: 'utf8',
      });
      assert.equal(JSON.parse(hookRes).decision, 'deny', `Gate B must block ${blockedTool} in Steps 1-4`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  // Verify obsolete fix-sibling-order mod is removed and remaining 2 mods patch 1.1.2 cleanly
  assert.equal(existsSync(join(repoRoot, 'mods', 'fix-sibling-order.mod.mjs')), false, 'fix-sibling-order mod should be removed');
  const appData = process.env.APPDATA || '';
  const globalModules = appData ? join(appData, 'npm', 'node_modules') : '';
  const webPkgPath = join(globalModules, 'beyond-simulator-web', 'package.json');
  const mcpPkgPath = join(globalModules, 'beyond-simulator-mcp', 'package.json');
  if (existsSync(webPkgPath) && existsSync(mcpPkgPath)) {
    const webVer = JSON.parse(readFileSync(webPkgPath, 'utf8')).version;
    const mcpVer = JSON.parse(readFileSync(mcpPkgPath, 'utf8')).version;
    if (webVer === '1.1.2' && mcpVer === '1.1.2') {
      const { default: maskFill } = await import('../mods/mask-enable-fill.mod.mjs');
      const { default: nonmaskR90 } = await import('../mods/nonmask-primitive-radial90.mod.mjs');

      const prPath = join(globalModules, 'beyond-simulator-web', 'dist', 'public', 'play-renderer.js');
      const prCode = readFileSync(prPath, 'utf8');
      const r1 = maskFill.apply(prCode);
      assert.equal(r1.applied, true, 'mask-enable-fill must patch 1.1.2 play-renderer.js');
      const r2 = nonmaskR90.apply(r1.code);
      assert.equal(r2.applied, true, 'nonmask-primitive-radial90 must patch 1.1.2 play-renderer.js');

      const syntaxCheck = join(tmp, 'play-renderer-patched.mjs');
      mkdirSync(tmp, { recursive: true });
      writeFileSync(syntaxCheck, r2.code, 'utf8');
      try {
        execFileSync(process.execPath, ['--check', syntaxCheck], { stdio: 'pipe' });
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    }
  }
});

test('workbench clearTargetGil prevents auto-reselect and switches to create-new-gil mode', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'qxqy-clear-mount-'));
  try {
    const dataDir = join(tmp, 'data');
    const wsDir = join(tmp, 'ws');
    const gilDir = join(tmp, 'gils');
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(wsDir, { recursive: true });
    mkdirSync(gilDir, { recursive: true });

    const { buildBlankGil } = await import('../lib/gil-parser/index.mjs');
    const blank = buildBlankGil({ gameVersion: '7.3.0', mode: 'overlimit', levelName: '测试母版' });
    writeFileSync(join(gilDir, 'sample.gil'), blank.buffer);
    writeFileSync(
      join(wsDir, 'project.save.json'),
      JSON.stringify({ meta: { name: '新建测试工程' }, assets: { server: { root: { children: [] } }, client: { root: { children: [] } }, scripts: [] } }),
      'utf8'
    );

    rememberTargetDir(dataDir, wsDir, gilDir);
    const before = await buildGilWorkbenchState({ dataDir, workspace: wsDir, defaultWorkspace: wsDir });
    assert.ok(before.activeTargetGilPath, 'initial mount should select the .gil in dir');
    assert.equal(before.targetGilCleared, false);

    clearTargetGil(dataDir, wsDir);
    const after = await buildGilWorkbenchState({ dataDir, workspace: wsDir, defaultWorkspace: wsDir });
    assert.equal(after.activeTargetGilPath, null, 'cleared mount must not auto-reselect first .gil');
    assert.equal(after.targetGilCleared, true);
    assert.equal(after.placementIntent.kind, 'create-new-gil');
    assert.equal(after.placementIntent.mode, 'create-new');
    assert.ok(after.genshinVersionInfo?.gameVersion);

    const html = renderStudioAppHtml('http://127.0.0.1:4173', 'tok');
    assert.ok(html.includes('btn-clear-gil-mount'));
    assert.ok(html.includes('clear_target'));
    assert.ok(html.includes('export_new_gil'));
    assert.ok(html.includes('一键导出全新 .gil'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('14. Batch 1 review regressions: frame-guard PNG spill, app_gil_export_staged boundary, Hook gates A/B/D, and studio-app origin check', async () => {
  const { guardMcpToolResult } = await import('../lib/router/frame-guard.mjs');
  const { handleAppToolCall } = await import('../lib/router/app-handlers.mjs');
  const tmp = mkdtempSync(join(tmpdir(), 'qxqy-batch1-'));
  try {
    const wsDir = join(tmp, 'ws');
    const dataDir = join(tmp, 'data');
    mkdirSync(wsDir, { recursive: true });
    mkdirSync(dataDir, { recursive: true });

    // (a) frame-guard spills oversized image responses instead of dropping PNGs
    const fakePng = Buffer.alloc(1024 * 6, 0x89);
    const bigRes = guardMcpToolResult(
      'qxqy_live_control',
      {
        content: [
          { type: 'text', text: JSON.stringify({ ok: true, action: 'play_screenshot', width: 1280, height: 720 }) },
          { type: 'image', mimeType: 'image/png', data: fakePng.toString('base64') },
        ],
        structuredContent: { ok: true, action: 'play_screenshot', width: 1280, height: 720 },
      },
      wsDir,
      { maxBytes: 4096 }
    );
    assert.ok(Buffer.byteLength(JSON.stringify(bigRes), 'utf8') <= 4096, 'guarded result must stay within maxBytes');
    const parsedTrunc = JSON.parse(bigRes.content[0].text);
    assert.equal(parsedTrunc._truncated, true);
    assert.ok(parsedTrunc.imageFile, 'must persist imageFile when truncating');
    assert.ok(existsSync(parsedTrunc.imageFile), 'spilled PNG must exist on disk');
    assert.equal(readFileSync(parsedTrunc.imageFile).length, fakePng.length);

    // (b) app_gil_export_staged blocks paths outside staged-gil/
    const outsideGil = join(tmp, 'outside.gil');
    writeFileSync(outsideGil, Buffer.from('not-staged'));
    await assert.rejects(
      () => handleAppToolCall(
        'app_gil_export_staged',
        { stagedGilPath: outsideGil, outputGilPath: join(wsDir, 'out.gil') },
        {
          dataDir,
          getActiveWorkspaceInfo: () => ({ workspace: wsDir, source: 'test', raw: {} }),
          getBackendForWorkspace: async () => { throw new Error('unused'); },
          getProxyOrigin: () => 'http://127.0.0.1:4173',
          normalizeRelativeArg: (_w, p) => p,
          toolResult: x => ({ content: [{ type: 'text', text: JSON.stringify(x) }], structuredContent: x }),
        }
      ),
      /staged-gil/i
    );

    // (c) studio-app-html checks ev.source and validates studioUrl origin
    const html = renderStudioAppHtml('http://127.0.0.1:4173', 'secret-tok');
    assert.ok(html.includes('if (ev.source !== window.parent) return;'), 'must verify postMessage source');
    assert.ok(html.includes("u.origin !== proxyOrigin"), 'must verify studioUrl origin against PROXY');
    assert.ok(html.includes("?token=' + encodeURIComponent(PROXY_TOKEN)"), 'EventSource must pass PROXY_TOKEN');

    // (d) Hook gates A/B/D close bypasses for qxqy_live_control, app_gil_workbench, and spoofed mcp path
    const hookEngine = join(repoRoot, 'scripts', 'qxqy-hook-engine.mjs');
    const runHook = (payload) => {
      const out = execFileSync(process.execPath, [hookEngine], {
        input: JSON.stringify(payload),
        env: { ...process.env, PLUGIN_DATA: dataDir },
        encoding: 'utf8',
      });
      return JSON.parse(out);
    };
    mkdirSync(join(wsDir, 'docs'), { recursive: true });
    writeFileSync(join(wsDir, 'docs', 'production-plan.md'), 'current_step: 2\nstatus: in_progress\n', 'utf8');
    const gateBLive = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-b1',
      workspacePaths: [wsDir],
      toolCall: { name: 'call_mcp_tool', args: { ServerName: 'miliastra-simulator', ToolName: 'qxqy_live_control', Arguments: { action: 'editor_patch' } } },
    });
    assert.equal(gateBLive.decision, 'deny', 'Gate B must block qxqy_live_control in Step 2');

    const gateBDirectApp = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-b1',
      workspacePaths: [wsDir],
      toolCall: { name: 'mcp_miliastra-simulator_miliastra-simulator_app_gil_workbench', args: { action: 'inject_current' } },
    });
    assert.equal(gateBDirectApp.decision, 'deny', 'Gate B must block direct app_gil_workbench in Step 2');

    writeFileSync(join(wsDir, 'docs', 'production-plan.md'), 'current_step: 7\nstatus: in_progress\n', 'utf8');
    writeFileSync(join(wsDir, 'demo.save.json'), JSON.stringify({ controlGuidChanges: [{ oldId: 1, newId: 2 }] }), 'utf8');
    const gateDLive = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-b1',
      workspacePaths: [wsDir],
      toolCall: { name: 'call_mcp_tool', args: { ServerName: 'miliastra-simulator', ToolName: 'qxqy_live_control', Arguments: { action: 'gil_workbench', workbenchAction: 'export_new_gil' } } },
    });
    assert.equal(gateDLive.decision, 'deny', 'Gate D must block export_new_gil with pending controlGuidChanges');

    const gateDApp = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-b1',
      workspacePaths: [wsDir],
      toolCall: { name: 'call_mcp_tool', args: { ServerName: 'miliastra-simulator', ToolName: 'app_gil_workbench', Arguments: { action: 'inject_current' } } },
    });
    assert.equal(gateDApp.decision, 'deny', 'Gate D must block app_gil_workbench inject_current with pending controlGuidChanges');

    // Gate A spoofed /.gemini/antigravity/mcp/ subpath inside workspace
    const spoofPath = join(wsDir, '.gemini', 'antigravity', 'mcp', 'secret.lua');
    mkdirSync(join(wsDir, '.gemini', 'antigravity', 'mcp'), { recursive: true });
    writeFileSync(spoofPath, 'print("secret")', 'utf8');
    writeFileSync(
      join(dataDir, 'blind_sessions.json'),
      JSON.stringify({ 'blind-conv-1': { lockedAt: Date.now(), expiresAt: Date.now() + 60000 } }),
      'utf8'
    );
    const gateASpoof = runHook({
      hookEventName: 'PreToolUse',
      conversationId: 'blind-conv-1',
      workspacePaths: [wsDir],
      toolCall: { name: 'read_file', args: { Path: spoofPath } },
    });
    assert.equal(gateASpoof.decision, 'deny', 'Gate A must deny spoofed /.gemini/antigravity/mcp/ path inside workspace');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('15. Batch 1 sidecar security & POST /editor/api/review forwarding end-to-end', async () => {
  const { spawn } = await import('node:child_process');
  const { createServer } = await import('node:http');
  const tmp = mkdtempSync(join(tmpdir(), 'qxqy-sidecar-b1-'));
  const dataDir = join(tmp, 'data');
  const wsDir = join(tmp, 'ws');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(wsDir, { recursive: true });

  let sidecarProc = null;
  try {
    const proxyPort = await new Promise(r => {
      const s = createServer();
      s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); });
    });

    writeFileSync(
      join(dataDir, 'workspaces.json'),
      JSON.stringify({ activeWorkspace: wsDir }),
      'utf8'
    );

    sidecarProc = spawn(process.execPath, [join(repoRoot, 'sidecars', 'web', 'main.mjs')], {
      env: {
        ...process.env,
        PLUGIN_DATA: dataDir,
        QXQY_DEFAULT_SCRATCH: wsDir,
        QXQY_PROXY_PORT: String(proxyPort),
      },
      stdio: 'ignore',
    });

    const rawReq = (opts, body = null) => new Promise((resolveReq, rejectReq) => {
      const req = httpRequest({ host: '127.0.0.1', port: proxyPort, timeout: 18000, ...opts }, res => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', c => { data += c; });
        res.on('end', () => resolveReq({ status: res.statusCode, headers: res.headers, body: data }));
      });
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', rejectReq);
      if (body !== null) req.end(body);
      else req.end();
    });
    let token = '';
    for (let i = 0; i < 100; i++) {
      try {
        const wsJson = JSON.parse(readFileSync(join(dataDir, 'workspaces.json'), 'utf8'));
        if (wsJson.proxyToken) {
          token = wsJson.proxyToken;
          await rawReq({ path: '/__qxqy_live/status', method: 'GET' });
          break;
        }
      } catch {}
      await new Promise(r => setTimeout(r, 100));
    }
    assert.ok(token, 'sidecar must publish proxyToken');

    // (a) download shim blocks cross-site load and does not leak management token
    const shimCross = await rawReq({ path: '/__qxqy_download_shim.js', headers: { 'sec-fetch-site': 'cross-site' } });
    assert.equal(shimCross.status, 403);
    const shimOk = await rawReq({ path: '/__qxqy_download_shim.js', headers: { 'sec-fetch-site': 'same-origin' } });
    assert.equal(shimOk.status, 200);
    assert.ok(!shimOk.body.includes(token), 'download shim must never leak admin SIDECAR_CSRF_TOKEN');

    // (b) /__qxqy_mod/<id>.js blocks invalid encoding & comment breakout
    const modBadEnc = await rawReq({ path: '/__qxqy_mod/%E0%A4%A.js' });
    assert.equal(modBadEnc.status, 400);
    const modInject = await rawReq({ path: '/__qxqy_mod/a*alert(1)*.js' });
    assert.equal(modInject.status, 400);
    assert.ok(!modInject.body.includes('alert(1)'));

    // (c) clear=1 requires admin token; status has no wildcard CORS
    const statusRes = await rawReq({ path: '/__qxqy_live/status' });
    assert.equal(statusRes.headers['access-control-allow-origin'], undefined);
    const clearDenied = await rawReq({ path: '/__qxqy_live/client_logs?clear=1' });
    assert.equal(clearDenied.status, 403);
    const clearAllowed = await rawReq({ path: '/__qxqy_live/client_logs?clear=1', headers: { 'x-qxqy-token': token } });
    assert.equal(clearAllowed.status, 200);

    // (d) SSE blocks untrusted browser Origin without token, allows with token
    const sseDenied = await rawReq({ path: '/__qxqy_live/events', headers: { origin: 'https://evil.example' } });
    assert.equal(sseDenied.status, 403);
    await new Promise((resolveSse, rejectSse) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port: proxyPort,
          path: `/__qxqy_live/events?token=${encodeURIComponent(token)}`,
          headers: { origin: 'null' },
        },
        res => {
          try {
            assert.equal(res.statusCode, 200);
            assert.equal(res.headers['access-control-allow-origin'], '*');
            res.destroy();
            resolveSse();
          } catch (e) {
            rejectSse(e);
          }
        }
      );
      req.on('error', rejectSse);
      req.end();
    });

    // (e) POST /editor/api/review and /editor/api/video forward buffered JSON bodies without hanging
    const reviewPayload = JSON.stringify({ action: 'submit', reviewId: 'rev-1', annotations: [{ text: 'fix btn' }] });
    const revRes = await rawReq(
      {
        path: '/editor/api/review',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(reviewPayload),
        },
      },
      reviewPayload
    );
    const revJson = JSON.parse(revRes.body);
    assert.ok(
      revRes.status === 200 || (revRes.status === 400 && typeof revJson.error === 'string'),
      `expected upstream JSON response (200 or 400 with error), got ${revRes.status}: ${revRes.body}`
    );

    const videoPayload = JSON.stringify({ op: 'get', videoId: 'vid-missing' });
    const vidRes = await rawReq(
      {
        path: '/editor/api/video',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(videoPayload),
        },
      },
      videoPayload
    );
    const vidJson = JSON.parse(vidRes.body);
    assert.ok(
      vidRes.status === 200 || (vidRes.status === 400 && typeof vidJson.error === 'string'),
      `expected upstream JSON response (200 or 400 with error), got ${vidRes.status}: ${vidRes.body}`
    );
  } finally {
    if (sidecarProc) {
      killProcessTree(sidecarProc);
      await new Promise(r => {
        if (sidecarProc.exitCode !== null || sidecarProc.killed) return r();
        const t = setTimeout(r, 1500);
        sidecarProc.once('exit', () => { clearTimeout(t); r(); });
      });
      await new Promise(r => setTimeout(r, 300));
    }
    rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
  }
});

test('16. Batch 2 regressions: oversized RPC error frame, script JSON XSS escaping, runtime-lock CLI casing & scanFilesByExt cap', async () => {
  const { serializeSafeRpcMessage } = await import('../lib/router/frame-guard.mjs');
  const { scanFilesByExt } = await import('../lib/gil-workbench/state.mjs');

  // (a) serializeSafeRpcMessage preserves JSON-RPC error shape when oversized
  const longErr = serializeSafeRpcMessage(
    { jsonrpc: '2.0', id: 7, error: { code: -32000, message: 'E'.repeat(20000) } },
    8192
  );
  const parsedErr = JSON.parse(longErr);
  assert.equal(parsedErr.id, 7);
  assert.equal(parsedErr.result, undefined, 'oversized error must never turn into result');
  assert.equal(parsedErr.error?.code, -32000);
  assert.ok(Buffer.byteLength(longErr, 'utf8') <= 8192);

  // (b) renderStudioAppHtml escapes </script> sequences in inline PROXY / PROXY_TOKEN
  const xssHtml = renderStudioAppHtml('http://127.0.0.1:4173', '</script><script>alert(1)</script>');
  assert.ok(!xssHtml.includes('</script><script>alert(1)</script>'), 'must escape closing script tag in token');
  assert.ok(xssHtml.includes('\\u003c/script\\u003e'), 'must emit unicode-escaped < and >');

  // (c) runtime-lock.mjs CLI works even with lowercase drive letter on Windows
  const lockPath = join(repoRoot, 'lib', 'runtime-lock.mjs');
  const altLockPath = process.platform === 'win32'
    ? lockPath[0].toLowerCase() + lockPath.slice(1)
    : lockPath;
  const specsOut = execFileSync(process.execPath, [altLockPath, '--specs'], { encoding: 'utf8' }).trim();
  assert.ok(specsOut.includes('beyond-simulator-mcp@'), `expected specs output, got: ${specsOut}`);

  // (d) scanFilesByExt enforces maxVisitedDirs cap
  const tmp = mkdtempSync(join(tmpdir(), 'qxqy-scan-cap-'));
  try {
    for (let i = 0; i < 12; i++) {
      const sub = join(tmp, `d${i}`);
      mkdirSync(sub, { recursive: true });
      writeFileSync(join(sub, 'a.gil'), 'x');
    }
    const capped = scanFilesByExt(tmp, n => n.endsWith('.gil'), 3, 120, 4);
    assert.ok(capped.length <= 3, `expected <= 3 files when maxVisitedDirs=4 (root + 3 subdirs), got ${capped.length}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('internal env-overrides redirects only when configured and stays hidden from UI mod list', async () => {
  const { hasActiveEnvOverrides, applyEnvOverrides } = await import('../mods/env-overrides.mjs');
  const { createModManager } = await import('../mods/index.mjs');

  assert.equal(hasActiveEnvOverrides({}), false);
  const sample = 'const a="https://oss.070077.xyz/images/";const Ov=`https://api.github.com/repos/${ps}/releases?per_page=100`;';
  const webUrl = 'file:///C:/Users/demo/AppData/Roaming/npm/node_modules/beyond-simulator-web/dist/server.js';
  const mcpUrl = 'file:///C:/Users/demo/AppData/Roaming/npm/node_modules/beyond-simulator-mcp/dist/index.js';
  const otherUrl = 'file:///C:/Users/demo/other.js';

  const noop = applyEnvOverrides(webUrl, sample, {});
  assert.equal(noop.applied, false);
  assert.equal(noop.code, sample);

  const env = { QXQY_ASSET_MIRROR_URL: 'http://127.0.0.1:4180', QXQY_OFFLINE_MODE: '1' };
  assert.equal(hasActiveEnvOverrides(env), true);
  assert.equal(applyEnvOverrides(otherUrl, sample, env).applied, false);

  const webPatched = applyEnvOverrides(webUrl, sample, env);
  assert.equal(webPatched.applied, true);
  assert.ok(webPatched.code.includes('http://127.0.0.1:4180/images/'));
  assert.ok(webPatched.code.includes('Ov=""'));

  const webAgain = applyEnvOverrides(webUrl, webPatched.code, env);
  assert.equal(webAgain.applied, false);

  const mcpPatched = applyEnvOverrides(mcpUrl, sample, { QXQY_ASSET_MIRROR_URL: 'http://127.0.0.1:4180/' });
  assert.equal(mcpPatched.applied, true);
  assert.ok(mcpPatched.code.includes('http://127.0.0.1:4180/images/'));

  const mgr = await createModManager();
  assert.equal(mgr.getStatus().mods.some(m => String(m.file || '').includes('env-overrides')), false);
});

test('resolveSaveScriptDiskMapping and qxqy_live_control script_sync_from_disk preserve compat shims', async () => {
  const { resolveSaveScriptDiskMapping } = await import('../lib/gil-workbench/state.mjs');
  const { handleLiveControlCall } = await import('../lib/router/live-control.mjs');
  const tmp = mkdtempSync(join(tmpdir(), 'qxqy-script-sync-disk-'));
  try {
    const extractDir = join(tmp, 'gil-extracted', 'sample-ui');
    const luaDir = join(extractDir, 'lua');
    mkdirSync(luaDir, { recursive: true });
    const savePath = join(extractDir, 'sample-ui.save.json');
    const luaPath = join(luaDir, 'main.lua');

    const initialCleanLua = 'local img = {}\nimg.imageType = Enum.ImageType.Basic\nprint("v1")\n';
    writeFileSync(luaPath, initialCleanLua, 'utf8');
    writeFileSync(savePath, JSON.stringify({
      format: 'qxqy-simulator-save',
      meta: { name: 'sample-ui' },
      assets: {
        server: { root: { children: [] } },
        client: { root: { children: [] } },
        scripts: [{
          id: 'script-1',
          guid: 1073741826,
          path: 'main.lua',
          source: 'local img = {}\npcall(function() img.imageType = Enum.ImageType.Basic end) --[[qxqy-sim-compat]]\nprint("v1")\n',
        }],
      },
    }, null, 2), 'utf8');

    const saveObj = JSON.parse(readFileSync(savePath, 'utf8'));
    const mapped = resolveSaveScriptDiskMapping(tmp, savePath, saveObj.assets.scripts);
    assert.equal(mapped.length, 1);
    assert.equal(mapped[0].diskPath, luaPath);
    assert.equal(mapped[0].hasCompatShim, true);
    assert.equal(mapped[0].compatShimCount, 1);

    // Edit plaintext lua on disk and run script_sync_from_disk
    const updatedCleanLua = 'local img = {}\nimg.imageType = Enum.ImageType.Basic\nimg.horizontalAlignment = 1\nprint("v2")\n';
    writeFileSync(luaPath, updatedCleanLua, 'utf8');

    const res = await handleLiveControlCall(
      { action: 'script_sync_from_disk', savePath: 'gil-extracted/sample-ui/sample-ui.save.json' },
      {
        dataDir: join(tmp, 'data'),
        getActiveWorkspaceInfo: () => ({ workspace: tmp, raw: tmp }),
        getProxyOrigin: () => 'http://127.0.0.1:1',
        resetBackendForWorkspace: async () => ({}),
        handleAppToolCall: async () => ({}),
        appCtx: {},
        toolResult: payload => payload,
      }
    );
    assert.equal(res.ok, true);
    assert.equal(res.syncedCount, 1);
    assert.equal(res.synced[0].compatShimCount, 2);

    const updatedSave = JSON.parse(readFileSync(savePath, 'utf8'));
    const inlined = updatedSave.assets.scripts[0].source;
    assert.ok(inlined.includes('print("v2")'), 'updated Lua code must be written into .save.json');
    assert.ok(inlined.includes('pcall(function() img.imageType = Enum.ImageType.Basic end) --[[qxqy-sim-compat]]'), 'imageType compat shim must be reapplied');
    assert.ok(inlined.includes('Enum.TextHorizontalAlignment.Middle--[[qxqy-sim-compat:1]]'), 'alignment compat shim must be reapplied');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('buildGilWorkbenchState prefers /api/state activePath and falls back to newest save by mtime', async () => {
  const { createServer } = await import('node:http');
  const { utimesSync } = await import('node:fs');
  const tmp = mkdtempSync(join(tmpdir(), 'qxqy-active-path-'));
  let server = null;
  try {
    const oldDir = join(tmp, 'gil-extracted', '00-older');
    const newDir = join(tmp, 'gil-extracted', 'zz-newer');
    const targetDir = join(tmp, 'gil-extracted', 'mm-active');
    mkdirSync(oldDir, { recursive: true });
    mkdirSync(newDir, { recursive: true });
    mkdirSync(targetDir, { recursive: true });
    const oldSave = join(oldDir, 'old.save.json');
    const newSave = join(newDir, 'new.save.json');
    const targetSave = join(targetDir, 'active.save.json');
    const mkSave = name => JSON.stringify({ format: 'qxqy-simulator-save', meta: { name }, assets: { scripts: [] } });
    writeFileSync(oldSave, mkSave('old'), 'utf8');
    writeFileSync(targetSave, mkSave('active'), 'utf8');
    writeFileSync(newSave, mkSave('new'), 'utf8');
    const tOld = new Date('2026-01-01T00:00:00Z');
    const tMid = new Date('2026-06-01T00:00:00Z');
    const tNew = new Date('2026-12-01T00:00:00Z');
    utimesSync(oldSave, tOld, tOld);
    utimesSync(targetSave, tMid, tMid);
    utimesSync(newSave, tNew, tNew);

    // 1. Without webOrigin, must pick newest save by mtime (zz-newer), not alphabetical first (00-older)
    const fallbackState = await buildGilWorkbenchState({
      dataDir: join(tmp, 'data'),
      workspace: tmp,
      defaultWorkspace: tmp,
      webOrigin: '',
    });
    assert.equal(fallbackState.currentSave?.relPath, 'gil-extracted/zz-newer/new.save.json');

    // 2. With /api/state returning value.activePath, must prefer activePath (mm-active)
    server = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        value: { activePath: 'gil-extracted/mm-active/active.save.json' },
      }));
    });
    await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
    const { port } = server.address();
    const liveState = await buildGilWorkbenchState({
      dataDir: join(tmp, 'data'),
      workspace: tmp,
      defaultWorkspace: tmp,
      webOrigin: `http://127.0.0.1:${port}`,
    });
    assert.equal(liveState.currentSave?.relPath, 'gil-extracted/mm-active/active.save.json');
  } finally {
    if (server) await new Promise(resolveClose => server.close(resolveClose));
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('14. Settings button & plugin self-updater: GitHub link, version check, runtimeChanged, endpoints & UI controls', async () => {
  const { checkPluginUpdate, getLocalPluginMeta, PLUGIN_GITHUB_URL } = await import('../lib/router/plugin-updater.mjs');
  const local = getLocalPluginMeta(repoRoot);
  assert.equal(local.githubUrl, PLUGIN_GITHUB_URL);
  assert.ok(/^\d+\.\d+\.\d+/.test(local.version), 'local plugin version should be semver');

  const upToDate = await checkPluginUpdate({
    pluginRoot: repoRoot,
    fetchJson: async (url) => {
      if (url.includes('package.json')) return { version: local.version };
      return { packages: { 'beyond-simulator-mcp': { version: local.runtimePackages.mcp }, 'beyond-simulator-web': { version: local.runtimePackages.web } } };
    },
  });
  assert.equal(upToDate.ok, true);
  assert.equal(upToDate.updateAvailable, false);
  assert.equal(upToDate.runtimeChanged, false);

  const newer = await checkPluginUpdate({
    pluginRoot: repoRoot,
    fetchJson: async (url) => {
      if (url.includes('package.json')) return { version: '99.0.0' };
      return { packages: { 'beyond-simulator-mcp': { version: '9.9.9' }, 'beyond-simulator-web': { version: '9.9.9' } } };
    },
  });
  assert.equal(newer.ok, true);
  assert.equal(newer.updateAvailable, true);
  assert.equal(newer.runtimeChanged, true);

  // Verify settings button & panel UI
  const html = renderStudioAppHtml('http://127.0.0.1:4173', 'tok-123');
  assert.ok(html.includes('⚙ 设置'), 'Mod button must be upgraded to Settings button');
  assert.ok(html.includes('id="btn-open-github"'), 'Settings panel must include GitHub button');
  assert.ok(html.includes("rpcCall('ui/open-link'"), 'GitHub button must use rpcCall ui/open-link');
  assert.ok(!html.includes("rpc('ui/open-link'"), 'GitHub button must not call undefined rpc helper');
  assert.ok(html.includes('id="btn-check-update"'), 'Settings panel must include Check Update button');
  assert.ok(html.includes('id="btn-pull-update"'), 'Settings panel must include Pull Update button');
  assert.ok(html.includes("callWorkbench('check_plugin_update'"), 'UI must invoke check_plugin_update');
  assert.ok(html.includes("callWorkbench('update_plugin'"), 'UI must invoke update_plugin');
  assert.ok(html.includes('/__qxqy_plugin/update'), 'UI must include direct sidecar fallback for update');

  // Verify sidecar and app-handlers expose plugin update routes with CSRF guard
  const mainSrc = readFileSync(join(repoRoot, 'sidecars', 'web', 'main.mjs'), 'utf8');
  assert.ok(mainSrc.includes("reqPath === '/__qxqy_plugin/status'"));
  assert.ok(mainSrc.includes("reqPath === '/__qxqy_plugin/update'"));
  assert.ok(mainSrc.includes("reqPath === '/__qxqy_toolbox/status'"));
  assert.ok(mainSrc.includes("reqPath === '/__qxqy_toolbox/update'"));
  const appHandlerSrc = readFileSync(join(repoRoot, 'lib', 'router', 'app-handlers.mjs'), 'utf8');
  assert.ok(appHandlerSrc.includes("'/__qxqy_proxy_reset_instance'"));
  assert.ok(appHandlerSrc.includes("app_check_toolbox_update"));
  assert.ok(appHandlerSrc.includes("app_update_toolbox"));

  // Verify pull-update buttons stay hidden until updateAvailable is true
  assert.ok(/id="btn-pull-update"[^>]*display:none;/.test(html), 'Plugin Pull Update button must be hidden by default');
  assert.ok(/id="btn-pull-toolbox-update"[^>]*display:none;/.test(html), 'Toolbox Pull Update button must be hidden by default');
  assert.ok(html.includes('id="btn-open-toolbox-github"'), 'Settings panel must include Toolbox GitHub button');
  assert.ok(html.includes('id="btn-check-toolbox-update"'), 'Settings panel must include Toolbox Check Update button');
  assert.ok(html.includes("callWorkbench('check_toolbox_update'"), 'UI must invoke check_toolbox_update');
  assert.ok(html.includes("callWorkbench('update_toolbox'"), 'UI must invoke update_toolbox');
  assert.ok(html.includes('/__qxqy_toolbox/update'), 'UI must include direct sidecar fallback for toolbox update');

  // Verify companion toolbox updater behavior (not installed / up-to-date / newer)
  const { checkToolboxUpdate, TOOLBOX_GITHUB_URL } = await import('../lib/router/plugin-updater.mjs');
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const tbTmp = mkdtempSync(join(tmpdir(), 'qxqy-tb-test-'));
  try {
    const missing = await checkToolboxUpdate({
      toolboxDir: tbTmp,
      fetchJson: async () => ({ version: '1.2.0' }),
    });
    assert.equal(missing.ok, true);
    assert.equal(missing.installed, false);
    assert.equal(missing.updateAvailable, false);
    assert.equal(missing.githubUrl, TOOLBOX_GITHUB_URL);

    writeFileSync(join(tbTmp, 'plugin.json'), JSON.stringify({ name: 'miliastra-toolbox', version: '1.2.0' }));
    const tbSame = await checkToolboxUpdate({
      toolboxDir: tbTmp,
      fetchJson: async () => ({ version: '1.2.0' }),
    });
    assert.equal(tbSame.ok, true);
    assert.equal(tbSame.installed, true);
    assert.equal(tbSame.updateAvailable, false);

    const tbNewer = await checkToolboxUpdate({
      toolboxDir: tbTmp,
      fetchJson: async () => ({ version: '1.3.0' }),
    });
    assert.equal(tbNewer.ok, true);
    assert.equal(tbNewer.installed, true);
    assert.equal(tbNewer.updateAvailable, true);

    const tbErr = await checkToolboxUpdate({
      toolboxDir: tbTmp,
      fetchJson: async () => { throw new Error('network down'); },
    });
    assert.equal(tbErr.ok, false);
    assert.equal(tbErr.installed, true);
    assert.equal(tbErr.updateAvailable, false);
  } finally {
    rmSync(tbTmp, { recursive: true, force: true });
  }
});

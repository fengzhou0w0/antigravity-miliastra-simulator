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

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');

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
  for (const rel of ['plugin.json', 'mcp_config.json', 'hooks.json', 'sidecars/web/sidecar.json', 'package.json']) {
    const parsed = JSON.parse(readFileSync(join(repoRoot, rel), 'utf8'));
    assert.ok(parsed && typeof parsed === 'object', `${rel} must be valid JSON`);
  }
  const plugin = JSON.parse(readFileSync(join(repoRoot, 'plugin.json'), 'utf8'));
  assert.equal(plugin.name, 'miliastra-simulator');
  assert.equal(plugin.suggestedPrompts.length, 3);
  assert.ok(existsSync(join(repoRoot, 'LICENSE')), 'LICENSE must exist');
  assert.ok(readFileSync(join(repoRoot, 'LICENSE'), 'utf8').includes('GNU GENERAL PUBLIC LICENSE'));
  assert.ok(existsSync(join(repoRoot, 'THIRD_PARTY_NOTICES.md')));

  // Ensure no hardcoded local user paths leaked into manifests
  const mcpRaw = readFileSync(join(repoRoot, 'mcp_config.json'), 'utf8');
  assert.ok(!mcpRaw.includes('Administrator'), 'mcp_config.json must not hardcode username');
  assert.ok(!mcpRaw.includes('"variables"'), 'mcp_config.json must omit variables for auto-enable');

  // Ensure no private local gir-to-gil references remain anywhere in tracked files
  const trackedFiles = execFileSync('git', ['ls-files'], { cwd: repoRoot, encoding: 'utf8' })
    .split(/\r?\n/)
    .filter(Boolean);
  for (const rel of trackedFiles) {
    if (rel.endsWith('.png') || rel.endsWith('.svg') || rel === 'tests/smoke.test.mjs') continue;
    const text = readFileSync(join(repoRoot, rel), 'utf8');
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
    assert.ok(names.includes('app_gil_workbench_state'), 'must expose app_gil_workbench_state');

    const resRead = await rpc('resources/read', { uri: 'ui://miliastra-simulator/studio.html' });
    assert.equal(resRead.contents[0].mimeType, 'text/html;profile=mcp-app');
    assert.ok(resRead.contents[0].text.includes('一键推送 GUID 账本给 AI'));
    assert.ok(resRead.contents[0].text.includes('gil-drawer'), 'MCP App must include visual .gil workbench drawer');
    assert.ok(resRead.contents[0].text.includes('app_gil_extract_and_open'), 'MCP App must wire one-click extract');
    assert.ok(resRead.contents[0].text.includes('app_gil_inject_current'), 'MCP App must wire one-click inject');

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
        exportFormat: 'gia',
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

    // Verify visual .gil workbench app-only tools: target switch, provenance detection (in-place vs cross-stage), readonly context
    const setTargetRes = await rpc('tools/call', {
      name: 'app_gil_set_target',
      arguments: { gilPath: injRes.structuredContent.outputGilPath },
    });
    assert.equal(setTargetRes.structuredContent.targetGil.fileName, 'target.patched.gil');
    assert.equal(setTargetRes.structuredContent.targetGil.units.length, 1);

    const wbSameSource = await rpc('tools/call', {
      name: 'app_gil_workbench_state',
      arguments: { saveRelPath: extRes.structuredContent.saveRelPath },
    });
    assert.equal(wbSameSource.structuredContent.provenance.originType, 'gil-extracted');
    assert.equal(wbSameSource.structuredContent.placementIntent.kind, 'in-place-replace');

    // Switch target to the original target.gil (different SHA/path) -> intent must flip to cross-stage-add
    await rpc('tools/call', {
      name: 'app_gil_set_target',
      arguments: { gilPath: targetGilPath },
    });
    const wbCrossStage = await rpc('tools/call', {
      name: 'app_gil_workbench_state',
      arguments: { saveRelPath: extRes.structuredContent.saveRelPath },
    });
    assert.equal(wbCrossStage.structuredContent.placementIntent.kind, 'cross-stage-add');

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
      const t = setTimeout(() => { try { child.kill(); } catch {} r(); }, 1500);
      child.once('exit', () => { clearTimeout(t); r(); });
    });
    await new Promise(r => setTimeout(r, 250));
    rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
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
    assert.ok(!/frame-ancestors\s+'none'/i.test(csp), `CSP must strip frame-ancestors 'none', got: ${csp}`);

    const forbidden = await httpGet(proxyPort, '/health', { host: 'evil.example.com' });
    assert.equal(forbidden.status, 403, 'Non-loopback Host header must be rejected');
  } finally {
    proc.kill();
    await new Promise(r => setTimeout(r, 400));
    rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

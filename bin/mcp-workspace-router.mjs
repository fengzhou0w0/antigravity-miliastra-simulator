#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Antigravity Dynamic Multi-Workspace Stdio Router & MCP App for beyond-simulator-mcp
import { spawn, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';

const STUDIO_RESOURCE_URI = 'ui://miliastra-simulator/studio.html';
const SUPPORTED_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const IDLE_TTL_MS = 30 * 60 * 1000; // Reclaim idle workspace backends with no active handles after 30 min

function argValue(flag, fallback = '') {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const dataDir = resolve(
  argValue('--data-dir', process.env.PLUGIN_DATA || join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'miliastra-simulator'))
);
const defaultScratch = resolve(
  process.env.QXQY_DEFAULT_SCRATCH || join(homedir(), '.gemini', 'antigravity', 'scratch')
);
const sidecarProxyDefault = process.env.QXQY_SIDECAR_PROXY_URL || 'http://127.0.0.1:4173';

mkdirSync(dataDir, { recursive: true });
mkdirSync(defaultScratch, { recursive: true });

function resolveBackendEntry() {
  if (process.env.QXQY_MCP_ENTRY && existsSync(process.env.QXQY_MCP_ENTRY)) {
    return { command: process.execPath, prefixArgs: [process.env.QXQY_MCP_ENTRY], shell: false };
  }
  const candidates = [];
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
    candidates.push(
      join(appData, 'npm', 'node_modules', 'beyond-simulator-mcp', 'dist', 'index.js'),
      join(appData, 'npm', 'node_modules', 'beyond-simulator-mcp', 'index.js')
    );
  } else {
    candidates.push(
      '/usr/local/lib/node_modules/beyond-simulator-mcp/dist/index.js',
      '/usr/lib/node_modules/beyond-simulator-mcp/dist/index.js',
      join(homedir(), '.npm-global', 'lib', 'node_modules', 'beyond-simulator-mcp', 'dist', 'index.js')
    );
  }
  for (const entry of candidates) {
    if (existsSync(entry)) {
      return { command: process.execPath, prefixArgs: [entry], shell: false };
    }
  }
  return {
    command: process.platform === 'win32' ? 'beyond-simulator-mcp.cmd' : 'beyond-simulator-mcp',
    prefixArgs: [],
    shell: process.platform === 'win32',
  };
}

function readWorkspaceState() {
  const stateFile = join(dataDir, 'workspaces.json');
  try {
    if (existsSync(stateFile)) {
      const parsed = JSON.parse(readFileSync(stateFile, 'utf8'));
      const candidate = parsed.activeWorkspace || defaultScratch;
      if (existsSync(candidate)) {
        return { workspace: realpathSync(candidate), raw: parsed };
      }
    }
  } catch {}
  return { workspace: realpathSync(defaultScratch), raw: {} };
}

function getProxyOrigin(rawState = {}) {
  return rawState.proxyOrigin || sidecarProxyDefault;
}

function wsKeyFor(wsPath) {
  const norm = process.platform === 'win32' ? wsPath.toLowerCase() : wsPath;
  return 'ws-' + createHash('sha1').update(norm).digest('hex').slice(0, 8);
}

function normalizeRelativeArg(wsPath, maybePath) {
  if (typeof maybePath !== 'string' || !maybePath.trim()) return maybePath;
  const trimmed = maybePath.trim();
  if (!isAbsolute(trimmed)) return trimmed.replaceAll('\\', '/');
  const rel = relative(wsPath, resolve(trimmed));
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return trimmed;
  return rel.replaceAll('\\', '/');
}

function scanPendingGuidLedger(wsPath) {
  const ledgers = [];
  try {
    const files = readdirSync(wsPath).filter(f => f.endsWith('.save.json'));
    for (const file of files) {
      try {
        const parsed = JSON.parse(readFileSync(join(wsPath, file), 'utf8'));
        if (Array.isArray(parsed?.controlGuidChanges) && parsed.controlGuidChanges.length > 0) {
          ledgers.push({
            archivePath: file,
            changeCount: parsed.controlGuidChanges.length,
            changes: parsed.controlGuidChanges,
            scripts: (parsed?.assets?.scripts || []).map(s => ({
              id: s.id,
              name: s.name,
              path: s.path,
              hasInlineSource: Boolean(s.source && s.source.trim()),
            })),
          });
        }
      } catch {}
    }
  } catch {}
  return ledgers;
}

function readGateConfigSummary(wsPath) {
  const defaults = {
    strictWorkflowGates: true,
    gateA_blindPlaytest: true,
    gateB_lockSimSteps1to4: true,
    gateC_isolate2d3dKnowledge: true,
    gateD_requireGuidAckBeforeSync: true,
    gateE_requirePlaytestEvidenceOnStop: true,
  };
  let merged = { ...defaults };
  for (const cfgPath of [join(dataDir, 'gates.json'), join(wsPath, '.qxqy-gates.json')]) {
    try {
      if (existsSync(cfgPath)) {
        merged = { ...merged, ...JSON.parse(readFileSync(cfgPath, 'utf8')) };
      }
    } catch {}
  }
  return merged;
}

const backends = new Map();     // wsKey -> BackendProcess
const handleTable = new Map();  // publicHandle -> { wsKey, rawHandle, workspace }
let negotiatedProtocol = '2025-11-25';
let overrideWorkspace = '';

class BackendProcess {
  constructor(wsKey, workspace, webUrl) {
    this.wsKey = wsKey;
    this.workspace = workspace;
    this.webUrl = webUrl;
    this.nextRpcId = 1;
    this.pending = new Map();
    this.lastUsedAt = Date.now();
    this.readyPromise = null;
    this.stderrTail = '';

    const entry = resolveBackendEntry();
    const args = [...entry.prefixArgs, '--workspace', workspace];
    if (webUrl) args.push('--web-url', webUrl);

    this.child = spawn(entry.command, args, {
      cwd: workspace,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: Boolean(entry.shell),
      env: { ...process.env, QXQY_WORKSPACE: workspace, ...(webUrl ? { QXQY_WEB_URL: webUrl } : {}) },
    });

    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', chunk => {
      this.stderrTail = (this.stderrTail + chunk).slice(-2000);
    });

    let stdoutBuf = '';
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', chunk => {
      stdoutBuf += chunk;
      let nl;
      while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id !== undefined && this.pending.has(msg.id)) {
            const { resolve: res, reject: rej } = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            if (msg.error) rej(Object.assign(new Error(msg.error.message || 'Backend RPC error'), { code: msg.error.code }));
            else res(msg.result);
          }
        } catch {}
      }
    });

    this.child.on('error', err => {
      const hint = `Failed to start beyond-simulator-mcp (${err.message}). Please run: npm install -g beyond-simulator-mcp beyond-simulator-web`;
      for (const [, pendingReq] of this.pending) pendingReq.reject(new Error(hint));
      this.pending.clear();
      backends.delete(this.wsKey);
    });

    this.child.on('exit', code => {
      backends.delete(this.wsKey);
      for (const [h, info] of handleTable.entries()) {
        if (info.wsKey === this.wsKey) handleTable.delete(h);
      }
      const detail = this.stderrTail.trim() ? ` | stderr: ${this.stderrTail.trim()}` : '';
      for (const [, pendingReq] of this.pending) {
        pendingReq.reject(new Error(`beyond-simulator-mcp (${this.workspace}) exited with code ${code}${detail}`));
      }
      this.pending.clear();
    });
  }

  async ensureInitialized() {
    if (!this.readyPromise) {
      this.readyPromise = this.request('initialize', {
        protocolVersion: negotiatedProtocol,
        capabilities: {},
        clientInfo: { name: 'antigravity-miliastra-simulator-router', version: '1.0.0' },
      }).then(res => {
        this.notify('notifications/initialized', {});
        return res;
      });
    }
    return this.readyPromise;
  }

  notify(method, params) {
    if (this.child.stdin.writable) {
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
    }
  }

  request(method, params) {
    this.lastUsedAt = Date.now();
    const id = this.nextRpcId++;
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej });
      try {
        this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      } catch (err) {
        this.pending.delete(id);
        rej(err);
      }
    });
  }

  kill() {
    if (!this.child.pid) return;
    if (process.platform === 'win32') {
      execFile('taskkill.exe', ['/PID', String(this.child.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }, () => {});
    } else {
      try { this.child.kill('SIGTERM'); } catch {}
    }
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [wsKey, backend] of backends.entries()) {
    const hasHandles = [...handleTable.values()].some(h => h.wsKey === wsKey);
    if (!hasHandles && now - backend.lastUsedAt > IDLE_TTL_MS) {
      backend.kill();
      backends.delete(wsKey);
    }
  }
}, 5 * 60 * 1000).unref();

async function getBackendForWorkspace(wsPath, rawState = {}) {
  const realWs = realpathSync(wsPath);
  const wsKey = wsKeyFor(realWs);
  const webPorts = rawState.webPorts || {};
  const expectedPort = webPorts[realWs] || webPorts[wsKey];
  const expectedWebUrl = expectedPort
    ? `http://127.0.0.1:${expectedPort}`
    : (process.env.QXQY_WEB_URL || sidecarProxyDefault);

  let backend = backends.get(wsKey);
  if (!backend) {
    backend = new BackendProcess(wsKey, realWs, expectedWebUrl);
    backends.set(wsKey, backend);
  }
  await backend.ensureInitialized();
  return backend;
}

function getActiveWorkspaceInfo() {
  if (overrideWorkspace && existsSync(overrideWorkspace)) {
    const state = readWorkspaceState();
    return { workspace: realpathSync(overrideWorkspace), source: 'manual_override', raw: state.raw };
  }
  const state = readWorkspaceState();
  return {
    workspace: state.workspace,
    source: state.raw.activeWorkspace ? 'hook_sync' : 'default_scratch',
    raw: state.raw,
  };
}

const routerExtraTools = [
  {
    name: 'qxqy_workspace_status',
    description: '查询或手动覆盖 miliastra-simulator 动态路由网关当前绑定的工作区目录、活跃句柄池、门禁开关状态、待同步 GUID 账本与本地 Web 服务地址。',
    inputSchema: {
      type: 'object',
      properties: {
        setWorkspace: {
          type: 'string',
          description: '可选：临时强制指定工作区绝对路径；传空字符串恢复自动跟随当前项目工作区。',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'open_qxqy_studio',
    title: '千星模拟器',
    description: '在 Antigravity 右侧辅助面板打开当前工作区的千星奇域 2D+Lua 可视化模拟器（含一键向当前对话推送待同步 GUID 变更账本工具栏）。',
    inputSchema: {
      type: 'object',
      properties: {
        view: {
          type: 'string',
          enum: ['editor', 'preview'],
          description: '默认 editor（完整编辑器），可选 preview（700ms 磁盘实时监听只读预览页）。',
        },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { resourceUri: STUDIO_RESOURCE_URI, prefersBorder: false },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: '千星模拟器', hideFloatingComposer: true },
          { type: 'global', title: '千星模拟器' },
        ],
      },
    },
  },
  {
    name: 'app_read_guid_ledger',
    description: 'App-only helper for MCP App toolbar to inspect pending controlGuidChanges in the active workspace.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: { ui: { visibility: ['app'] } },
  },
];

function renderMcpAppHtml(proxyOrigin) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>千星奇域 2D+Lua 模拟器</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 0; display: flex; flex-direction: column; height: 100vh; background: var(--color-background-primary, #18181b); color: var(--color-text-primary, #f4f4f5); font-family: var(--font-sans, system-ui, sans-serif); overflow: hidden; }
  .toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 10px; background: var(--color-background-secondary, #27272a); border-bottom: 1px solid var(--color-border-primary, #3f3f46); font-size: 12px; flex-shrink: 0; }
  .left, .right { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .ws { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 280px; opacity: 0.85; font-family: monospace; }
  button { cursor: pointer; border: 1px solid var(--color-border-primary, #52525b); background: var(--color-background-primary, #18181b); color: var(--color-text-primary, #f4f4f5); border-radius: 6px; padding: 4px 8px; font-size: 12px; }
  button.primary { background: #4f46e5; border-color: #6366f1; color: #fff; font-weight: 500; }
  button:hover { opacity: 0.92; }
  .status { font-size: 11px; opacity: 0.8; }
  iframe { flex: 1; width: 100%; border: 0; background: #09090b; }
</style>
</head>
<body>
  <div class="toolbar">
    <div class="left">
      <strong>千星模拟器</strong>
      <span id="ws-path" class="ws">加载工作区中...</span>
      <button id="btn-mode-editor" type="button">编辑器 (/editor)</button>
      <button id="btn-mode-preview" type="button">实时预览 (/)</button>
    </div>
    <div class="right">
      <span id="status-msg" class="status"></span>
      <button id="btn-sync-guid" class="primary" type="button" title="读取当前已保存存档中的 controlGuidChanges 并一键发给当前对话 AI 完成语义级 Lua 索引同步">一键推送 GUID 账本给 AI</button>
    </div>
  </div>
  <iframe id="sim-frame" src="${proxyOrigin}/editor" allow="autoplay; clipboard-read; clipboard-write"></iframe>
  <script>
    (function() {
      const PROXY = ${JSON.stringify(proxyOrigin)};
      const frame = document.getElementById('sim-frame');
      const wsEl = document.getElementById('ws-path');
      const statusEl = document.getElementById('status-msg');
      const btnGuid = document.getElementById('btn-sync-guid');
      let nextId = 1;
      const pending = new Map();
      let hostCaps = {};

      function rpcCall(method, params) {
        const id = nextId++;
        return new Promise((resolve, reject) => {
          pending.set(id, { resolve, reject });
          window.parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*');
        });
      }
      function rpcNotify(method, params) {
        window.parent.postMessage({ jsonrpc: '2.0', method, params }, '*');
      }

      window.addEventListener('message', (ev) => {
        const msg = ev.data;
        if (!msg || msg.jsonrpc !== '2.0') return;
        if (msg.id !== undefined && pending.has(msg.id)) {
          const p = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) p.reject(msg.error); else p.resolve(msg.result);
          return;
        }
        if (msg.method === 'ui/notifications/tool-result') {
          const sc = msg.params?.structuredContent;
          if (sc?.activeWorkspace) wsEl.textContent = sc.activeWorkspace;
          if (sc?.studioUrl) frame.src = sc.studioUrl;
        }
        if (msg.method === 'ui/notifications/host-context-changed') {
          const vars = msg.params?.styles?.variables || {};
          for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);
        }
      });

      document.getElementById('btn-mode-editor').onclick = () => { frame.src = PROXY + '/editor'; };
      document.getElementById('btn-mode-preview').onclick = () => { frame.src = PROXY + '/'; };

      btnGuid.onclick = async () => {
        statusEl.textContent = '检查账本...';
        try {
          const res = await rpcCall('tools/call', { name: 'app_read_guid_ledger', arguments: {} });
          const sc = res?.structuredContent || {};
          if (sc.activeWorkspace) wsEl.textContent = sc.activeWorkspace;
          const ledgers = sc.ledgers || [];
          if (!ledgers.length) {
            statusEl.textContent = '未发现待同步 GUID（请先在编辑器点保存存档）';
            return;
          }
          const summary = ledgers.map(l => l.archivePath + ' (' + l.changeCount + ' 项索引变更)').join(', ');
          const promptText = '我已在模拟器修改并保存了客户端控件索引（' + summary + '）。请重新从磁盘加载该存档，读取顶层 controlGuidChanges，按 qxqy-simulator 规范语义同步存档内联 scripts[].source 与工作区 .lua 源文件中的模板索引引用，核验无残留后执行 acknowledgeControlGuidChanges、保存存档并调用 qxqy_preview_open 刷新预览。';
          if (hostCaps.message) {
            await rpcCall('ui/message', { role: 'user', content: [{ type: 'text', text: promptText }] });
            statusEl.textContent = '已发送同步指令到对话！';
          } else if (hostCaps.updateModelContext) {
            await rpcCall('ui/update-model-context', {
              content: [{ type: 'text', text: promptText, _meta: { 'com.google.antigravity/ui': { label: '待同步 GUID 账本: ' + summary } } }]
            });
            statusEl.textContent = '已挂载上下文胶囊到输入框！';
          } else {
            await navigator.clipboard.writeText(promptText);
            statusEl.textContent = '已复制同步提示词到剪贴板';
          }
        } catch (e) {
          statusEl.textContent = '读取失败: ' + (e?.message || e);
        }
      };

      rpcCall('ui/initialize', {
        protocolVersion: '2025-06-18',
        appInfo: { name: 'qxqy-studio-mcp-app', version: '1.0.0' },
        appCapabilities: {}
      }).then((init) => {
        hostCaps = init?.hostCapabilities || {};
        if (!hostCaps.message && !hostCaps.updateModelContext) btnGuid.style.display = 'none';
        const vars = init?.hostContext?.styles?.variables || {};
        for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);
        rpcNotify('ui/notifications/initialized', {});
        return rpcCall('tools/call', { name: 'app_read_guid_ledger', arguments: {} });
      }).then((res) => {
        if (res?.structuredContent?.activeWorkspace) wsEl.textContent = res.structuredContent.activeWorkspace;
      }).catch(() => {});
    })();
  </script>
</body>
</html>`;
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function toolResult(value) {
  return {
    content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    structuredContent: value,
  };
}

async function handleRpc(req) {
  const { method, params = {} } = req;
  if (method === 'initialize') {
    if (SUPPORTED_PROTOCOLS.includes(params.protocolVersion)) {
      negotiatedProtocol = params.protocolVersion;
    }
    return {
      protocolVersion: negotiatedProtocol,
      capabilities: {
        tools: { listChanged: false },
        resources: { listChanged: false },
      },
      serverInfo: { name: 'miliastra-simulator-router', version: '1.0.0' },
      instructions:
        'Dynamic multi-workspace router for beyond-simulator-mcp. Automatically binds to the active Antigravity workspace via hooks.json. Handles are namespaced as ws-<hash>:project-<n>. Always call qxqy_project_save + qxqy_preview_open after patching to refresh the Web preview.',
    };
  }
  if (method === 'ping') return {};

  if (method === 'resources/list') {
    const info = getActiveWorkspaceInfo();
    const proxyOrigin = getProxyOrigin(info.raw);
    return {
      resources: [
        {
          uri: STUDIO_RESOURCE_URI,
          name: '千星奇域 2D+Lua 模拟器工作台',
          mimeType: 'text/html;profile=mcp-app',
          _meta: {
            ui: {
              prefersBorder: false,
              csp: { frameDomains: [proxyOrigin], connectDomains: [proxyOrigin] },
            },
          },
        },
      ],
    };
  }

  if (method === 'resources/read') {
    if (params.uri !== STUDIO_RESOURCE_URI) {
      throw Object.assign(new Error(`Resource not found: ${params.uri}`), { code: -32602 });
    }
    const info = getActiveWorkspaceInfo();
    const proxyOrigin = getProxyOrigin(info.raw);
    return {
      contents: [
        {
          uri: STUDIO_RESOURCE_URI,
          mimeType: 'text/html;profile=mcp-app',
          text: renderMcpAppHtml(proxyOrigin),
          _meta: {
            ui: {
              prefersBorder: false,
              csp: { frameDomains: [proxyOrigin], connectDomains: [proxyOrigin] },
            },
          },
        },
      ],
    };
  }

  if (method === 'tools/list') {
    const info = getActiveWorkspaceInfo();
    const backend = await getBackendForWorkspace(info.workspace, info.raw);
    const upstream = await backend.request('tools/list', {});
    return { tools: [...(upstream.tools || []), ...routerExtraTools] };
  }

  if (method === 'tools/call') {
    const name = String(params.name || '');
    const args = { ...(params.arguments || {}) };

    if (name === 'qxqy_workspace_status') {
      if (typeof args.setWorkspace === 'string') {
        if (!args.setWorkspace.trim()) {
          overrideWorkspace = '';
        } else {
          if (!existsSync(args.setWorkspace)) throw new Error(`Directory does not exist: ${args.setWorkspace}`);
          overrideWorkspace = realpathSync(args.setWorkspace);
        }
      }
      const info = getActiveWorkspaceInfo();
      return toolResult({
        activeWorkspace: info.workspace,
        source: info.source,
        sidecarProxyOrigin: getProxyOrigin(info.raw),
        gates: readGateConfigSummary(info.workspace),
        pendingGuidLedgers: scanPendingGuidLedger(info.workspace).map(l => ({
          archivePath: l.archivePath,
          changeCount: l.changeCount,
        })),
        pooledBackends: [...backends.values()].map(b => ({ wsKey: b.wsKey, workspace: b.workspace, webUrl: b.webUrl })),
        activeHandles: [...handleTable.entries()].map(([h, v]) => ({
          handle: h,
          workspace: v.workspace,
          rawHandle: v.rawHandle,
        })),
      });
    }

    if (name === 'app_read_guid_ledger') {
      const info = getActiveWorkspaceInfo();
      return toolResult({
        activeWorkspace: info.workspace,
        ledgers: scanPendingGuidLedger(info.workspace),
      });
    }

    if (name === 'open_qxqy_studio') {
      const info = getActiveWorkspaceInfo();
      const proxyOrigin = getProxyOrigin(info.raw);
      const viewPath = args.view === 'preview' ? '/' : '/editor';
      return toolResult({
        ok: true,
        activeWorkspace: info.workspace,
        studioUrl: `${proxyOrigin}${viewPath}`,
      });
    }

    // 1. Handle-bound tool call: route strictly by Handle Affinity to the owning workspace backend
    if (typeof args.handle === 'string' && args.handle.trim()) {
      const incomingHandle = args.handle.trim();
      const info = getActiveWorkspaceInfo();
      let route = handleTable.get(incomingHandle);
      if (!route && incomingHandle.includes(':')) {
        const [wsKey, rawHandle] = incomingHandle.split(':', 2);
        const existing = backends.get(wsKey);
        if (existing) route = { wsKey, rawHandle, workspace: existing.workspace };
      }
      if (!route) {
        route = { wsKey: wsKeyFor(info.workspace), rawHandle: incomingHandle, workspace: info.workspace };
      }
      const backend = backends.get(route.wsKey) || await getBackendForWorkspace(route.workspace, info.raw);
      const forwardedArgs = { ...args, handle: route.rawHandle };
      if (forwardedArgs.path) forwardedArgs.path = normalizeRelativeArg(backend.workspace, forwardedArgs.path);
      if (forwardedArgs.args?.path) {
        forwardedArgs.args = {
          ...forwardedArgs.args,
          path: normalizeRelativeArg(backend.workspace, forwardedArgs.args.path),
        };
      }
      return await backend.request('tools/call', { name, arguments: forwardedArgs });
    }

    // 2. Workspace-level call without handle: qxqy_project_open / qxqy_studio_load(list) / qxqy_preview_*
    const info = getActiveWorkspaceInfo();
    const backend = await getBackendForWorkspace(info.workspace, info.raw);
    const forwardedArgs = { ...args };
    if (forwardedArgs.path) forwardedArgs.path = normalizeRelativeArg(backend.workspace, forwardedArgs.path);

    const res = await backend.request('tools/call', { name, arguments: forwardedArgs });
    if (name === 'qxqy_project_open' && !res?.isError && res?.structuredContent?.handle) {
      const rawHandle = res.structuredContent.handle;
      const publicHandle = `${backend.wsKey}:${rawHandle}`;
      handleTable.set(publicHandle, { wsKey: backend.wsKey, rawHandle, workspace: backend.workspace });
      const patched = { ...res.structuredContent, handle: publicHandle };
      return {
        ...res,
        structuredContent: patched,
        content: [{ type: 'text', text: JSON.stringify(patched, null, 2) }],
      };
    }
    return res;
  }

  throw Object.assign(new Error(`method not found: ${method}`), { code: -32601 });
}

let inBuf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  inBuf += chunk;
  let nl;
  while ((nl = inBuf.indexOf('\n')) >= 0) {
    const line = inBuf.slice(0, nl).trim();
    inBuf = inBuf.slice(nl + 1);
    if (!line) continue;
    let req;
    try {
      req = JSON.parse(line);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } });
      continue;
    }
    if (req.method === 'notifications/initialized' || req.method === 'notifications/cancelled') {
      for (const b of backends.values()) b.notify(req.method, req.params || {});
      continue;
    }
    if (req.id === undefined || req.id === null) continue;
    handleRpc(req).then(
      result => send({ jsonrpc: '2.0', id: req.id, result }),
      err => send({ jsonrpc: '2.0', id: req.id, error: { code: err?.code || -32603, message: err?.message || String(err) } })
    );
  }
});

function shutdown() {
  for (const b of backends.values()) b.kill();
  backends.clear();
}
process.once('SIGINT', () => { shutdown(); process.exit(0); });
process.once('SIGTERM', () => { shutdown(); process.exit(0); });
process.stdin.on('end', () => {
  shutdown();
  setTimeout(() => process.exit(0), 200).unref();
});

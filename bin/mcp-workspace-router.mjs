#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Antigravity Dynamic Multi-Workspace Stdio Router & MCP App for beyond-simulator-mcp
import { spawn, execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import {
  auditGilLuaReferences,
  buildBlankGil,
  catalogGilUiUnits,
  computeGilUiInjectDiff,
  exportGilReadonlyContext,
  extractGilUiBundle,
  injectGiaIntoGil,
} from '../lib/gil-parser/index.mjs';
import { renderStudioAppHtml } from '../lib/gil-workbench/studio-app-html.mjs';
import { checkRuntimeCompatibility } from '../lib/runtime-lock.mjs';
import { buildRouterExtraTools } from '../lib/router/tool-definitions.mjs';
import { handleAppToolCall } from '../lib/router/app-handlers.mjs';
import { handleLiveControlCall } from '../lib/router/live-control.mjs';
import { guardMcpToolResult, serializeSafeRpcMessage } from '../lib/router/frame-guard.mjs';
import { getBackendModSpawnConfig } from '../mods/index.mjs';

const STUDIO_RESOURCE_URI = 'ui://miliastra-simulator/studio.html';
const SUPPORTED_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const IDLE_TTL_MS = 30 * 60 * 1000; // Reclaim idle workspace backends with no active handles after 30 min
const RPC_TIMEOUT_MS = Math.max(5000, Number(process.env.QXQY_RPC_TIMEOUT_MS) || 60000);
const MAX_STDIO_BUF_CHARS = 64 * 1024 * 1024;
const PKG_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version || '0.0.0';
  } catch {
    return '0.0.0';
  }
})();

function isSameFilePath(a, b) {
  if (!a || !b) return false;
  const norm = p => {
    const abs = resolve(p);
    let finalPath = abs;
    if (existsSync(abs)) {
      try { finalPath = realpathSync(abs); } catch {}
    }
    return process.platform === 'win32' ? finalPath.toLowerCase() : finalPath;
  };
  return norm(a) === norm(b);
}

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

const SKIP_SCAN_DIRS = new Set(['node_modules', '.git', '.gemini', 'dist', 'build', '.cache']);

function collectSaveFilesRecursive(wsPath, maxDepth = 3) {
  const found = [];
  function walk(dir, depth) {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isFile() && e.name.endsWith('.save.json')) {
        found.push(relative(wsPath, join(dir, e.name)).replaceAll('\\', '/'));
      } else if (e.isDirectory() && depth < maxDepth && !SKIP_SCAN_DIRS.has(e.name)) {
        walk(join(dir, e.name), depth + 1);
      }
    }
  }
  walk(wsPath, 0);
  found.sort();
  return found;
}

function scanPendingGuidLedger(wsPath) {
  const ledgers = [];
  try {
    const files = collectSaveFilesRecursive(wsPath, 3);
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
    if (entry.shell && (/[&|<>^%\r\n]/.test(workspace) || (webUrl && /[&|<>^%\r\n]/.test(webUrl)))) {
      throw new Error('Workspace path or webUrl contains unsafe shell characters for .cmd fallback');
    }
    const backendModCfg = entry.command === process.execPath ? getBackendModSpawnConfig() : { nodeArgs: [], env: {} };
    const args = [...backendModCfg.nodeArgs, ...entry.prefixArgs, '--workspace', workspace];
    if (webUrl) args.push('--web-url', webUrl);

    this.child = spawn(entry.command, args, {
      cwd: workspace,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: Boolean(entry.shell),
      env: { ...process.env, ...backendModCfg.env, QXQY_WORKSPACE: workspace, ...(webUrl ? { QXQY_WEB_URL: webUrl } : {}) },
    });

    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', chunk => {
      this.stderrTail = (this.stderrTail + chunk).slice(-2000);
    });

    let stdoutBuf = '';
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', chunk => {
      stdoutBuf += chunk;
      if (stdoutBuf.length > MAX_STDIO_BUF_CHARS) {
        stdoutBuf = '';
        for (const [, pendingReq] of this.pending) {
          if (pendingReq.timer) clearTimeout(pendingReq.timer);
          pendingReq.reject(new Error('Backend stdout buffer exceeded 64MB limit'));
        }
        this.pending.clear();
        this.kill();
        return;
      }
      let nl;
      while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id !== undefined && this.pending.has(msg.id)) {
            const { resolve: res, reject: rej, timer } = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            if (timer) clearTimeout(timer);
            if (msg.error) rej(Object.assign(new Error(msg.error.message || 'Backend RPC error'), { code: msg.error.code }));
            else res(msg.result);
          }
        } catch {}
      }
    });

    this.child.on('error', err => {
      const hint = `Failed to start beyond-simulator-mcp (${err.message}). Please run: npm install -g beyond-simulator-mcp beyond-simulator-web`;
      for (const [, pendingReq] of this.pending) {
        if (pendingReq.timer) clearTimeout(pendingReq.timer);
        pendingReq.reject(new Error(hint));
      }
      this.pending.clear();
      if (backends.get(this.wsKey) === this) {
        backends.delete(this.wsKey);
      }
    });

    this.child.on('exit', code => {
      if (backends.get(this.wsKey) === this) {
        backends.delete(this.wsKey);
        for (const [h, info] of handleTable.entries()) {
          if (info.wsKey === this.wsKey) handleTable.delete(h);
        }
      }
      const detail = this.stderrTail.trim() ? ` | stderr: ${this.stderrTail.trim()}` : '';
      for (const [, pendingReq] of this.pending) {
        if (pendingReq.timer) clearTimeout(pendingReq.timer);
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
        clientInfo: { name: 'antigravity-miliastra-simulator-router', version: PKG_VERSION },
      })
        .then(res => {
          this.notify('notifications/initialized', {});
          return res;
        })
        .catch(err => {
          this.readyPromise = null;
          if (backends.get(this.wsKey) === this) {
            evictBackend(this.wsKey);
          }
          throw err;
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
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          rej(new Error(`Backend RPC timeout (${method}) after ${RPC_TIMEOUT_MS}ms`));
        }
      }, RPC_TIMEOUT_MS);
      timer.unref?.();
      this.pending.set(id, { resolve: res, reject: rej, timer });
      try {
        this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        rej(err);
      }
    });
  }

  isAlive() {
    return Boolean(this.child && this.child.exitCode === null && !this.child.killed && this.child.stdin?.writable);
  }

  kill(sync = false) {
    if (!this.child?.pid) return;
    if (process.platform === 'win32') {
      if (sync) {
        try {
          execFileSync('taskkill.exe', ['/PID', String(this.child.pid), '/T', '/F'], { windowsHide: true, timeout: 3000 });
        } catch {}
      } else {
        execFile('taskkill.exe', ['/PID', String(this.child.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }, () => {});
      }
    } else {
      try { this.child.kill('SIGTERM'); } catch {}
    }
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [wsKey, backend] of backends.entries()) {
    const hasHandles = [...handleTable.values()].some(h => h.wsKey === wsKey);
    if (!backend.isAlive() || (!hasHandles && now - backend.lastUsedAt > IDLE_TTL_MS)) {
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
  if (backend && !backend.isAlive()) {
    backend.kill();
    backends.delete(wsKey);
    for (const [h, info] of handleTable.entries()) {
      if (info.wsKey === wsKey) handleTable.delete(h);
    }
    backend = null;
  }
  if (!backend) {
    backend = new BackendProcess(wsKey, realWs, expectedWebUrl);
    backends.set(wsKey, backend);
  }
  await backend.ensureInitialized();
  return backend;
}

function evictBackend(wsKey) {
  const existing = backends.get(wsKey);
  if (existing) {
    existing.kill();
    backends.delete(wsKey);
  }
  for (const [h, info] of handleTable.entries()) {
    if (info.wsKey === wsKey) handleTable.delete(h);
  }
}

async function resetBackendForWorkspace(wsPath) {
  const realWs = realpathSync(wsPath);
  const wsKey = wsKeyFor(realWs);
  evictBackend(wsKey);
  const info = getActiveWorkspaceInfo();
  const fresh = await getBackendForWorkspace(realWs, info.raw);
  return { ok: true, workspace: realWs, wsKey: fresh.wsKey };
}

function isRecoverableBackendError(err) {
  const msg = String(err?.message || err || '');
  return (
    msg.includes('exited with code') ||
    msg.includes('Backend RPC timeout') ||
    msg.includes('EPIPE') ||
    msg.includes('ERR_STREAM_DESTROYED') ||
    msg.includes('write after end')
  );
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

function resolveHandleRoute(incomingHandle, info) {
  let route = handleTable.get(incomingHandle);
  if (!route && typeof incomingHandle === 'string' && incomingHandle.startsWith('ws-')) {
    const colonIdx = incomingHandle.indexOf(':');
    if (colonIdx > 0) {
      const wsKey = incomingHandle.slice(0, colonIdx);
      const rawHandle = incomingHandle.slice(colonIdx + 1);
      const existing = backends.get(wsKey);
      if (existing) {
        route = { wsKey, rawHandle, workspace: existing.workspace };
      } else {
        throw new Error(`句柄 ${incomingHandle} 所属工作区后端已失效或不存在，请重新打开工程`);
      }
    }
  }
  if (!route) {
    route = { wsKey: wsKeyFor(info.workspace), rawHandle: incomingHandle, workspace: info.workspace };
  }
  return route;
}

const routerExtraTools = buildRouterExtraTools(STUDIO_RESOURCE_URI);

function send(msg) {
  try {
    process.stdout.write(serializeSafeRpcMessage(msg));
  } catch {}
}

process.stdout.on('error', () => {});
process.on('uncaughtException', err => {
  try {
    process.stderr.write(`[qxqy-router] uncaughtException: ${err?.stack || err}\n`);
  } catch {}
});
process.on('unhandledRejection', err => {
  try {
    process.stderr.write(`[qxqy-router] unhandledRejection: ${err?.stack || err}\n`);
  } catch {}
});

function toolResult(value, customText = null) {
  return {
    content: [{ type: 'text', text: customText ?? JSON.stringify(value, null, 2) }],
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
      serverInfo: { name: 'miliastra-simulator-router', version: PKG_VERSION },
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
          text: renderStudioAppHtml(proxyOrigin, info.raw?.proxyToken || ''),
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
    const wsKey = wsKeyFor(realpathSync(info.workspace));
    let upstream;
    try {
      const backend = await getBackendForWorkspace(info.workspace, info.raw);
      upstream = await backend.request('tools/list', {});
    } catch (err) {
      if (!isRecoverableBackendError(err)) throw err;
      evictBackend(wsKey);
      const backend = await getBackendForWorkspace(info.workspace, info.raw);
      upstream = await backend.request('tools/list', {});
    }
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
          if (!existsSync(args.setWorkspace) || !statSync(args.setWorkspace).isDirectory()) {
            throw new Error(`Directory does not exist or is not a directory: ${args.setWorkspace}`);
          }
          overrideWorkspace = realpathSync(args.setWorkspace);
        }
      }
      const info = getActiveWorkspaceInfo();
      const runtimeCompatibility = checkRuntimeCompatibility();
      const payload = {
        activeWorkspace: info.workspace,
        source: info.source,
        sidecarProxyOrigin: getProxyOrigin(info.raw),
        runtimeCompatibility,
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
      };
      const warningBanner = runtimeCompatibility.warnings.length > 0
        ? `[RUNTIME COMPATIBILITY WARNING]\n${runtimeCompatibility.warnings.map(w => `- ${w}`).join('\n')}${runtimeCompatibility.installCommand ? `\nSuggested command: ${runtimeCompatibility.installCommand}` : ''}\n\n`
        : '';
      return toolResult(payload, warningBanner + JSON.stringify(payload, null, 2));
    }

    const appCtx = {
      dataDir,
      getActiveWorkspaceInfo,
      getProxyOrigin,
      getBackendForWorkspace,
      normalizeRelativeArg,
      scanPendingGuidLedger,
      toolResult,
      computeUiInjectDiff: computeGilUiInjectDiff,
    };

    if (name === 'qxqy_live_control') {
      const info = getActiveWorkspaceInfo();
      const liveRes = await handleLiveControlCall(args, {
        dataDir,
        getActiveWorkspaceInfo,
        getProxyOrigin,
        resetBackendForWorkspace,
        handleAppToolCall,
        appCtx,
        toolResult,
      });
      return guardMcpToolResult(name, liveRes, info.workspace);
    }

    const appResult = await handleAppToolCall(name, args, appCtx);
    if (appResult !== null) {
      return appResult;
    }

    if (name === 'qxqy_gil_readonly_context') {
      const info = getActiveWorkspaceInfo();
      const absGil = isAbsolute(args.gilPath) ? resolve(args.gilPath) : resolve(info.workspace, args.gilPath);
      if (!existsSync(absGil)) throw new Error(`.gil file not found: ${absGil}`);
      const jsonOut = args.jsonOutPath
        ? (isAbsolute(args.jsonOutPath) ? resolve(args.jsonOutPath) : resolve(info.workspace, args.jsonOutPath))
        : null;
      const luaOut = args.luaOutPath
        ? (isAbsolute(args.luaOutPath) ? resolve(args.luaOutPath) : resolve(info.workspace, args.luaOutPath))
        : null;
      const exported = exportGilReadonlyContext(absGil, {
        jsonOutPath: jsonOut,
        luaOutPath: luaOut,
      });
      let luaAudit = null;
      if (args.auditLua || args.savePath || args.luaDir) {
        const absSave = args.savePath
          ? (isAbsolute(args.savePath) ? resolve(args.savePath) : resolve(info.workspace, args.savePath))
          : null;
        const absLuaDir = args.luaDir
          ? (isAbsolute(args.luaDir) ? resolve(args.luaDir) : resolve(info.workspace, args.luaDir))
          : null;
        luaAudit = auditGilLuaReferences(absGil, {
          savePath: absSave,
          luaDir: absLuaDir,
          includeGilEmbeddedScripts: !absSave && !absLuaDir,
        });
      }
      return toolResult({
        ok: true,
        gilPath: absGil,
        writtenJsonPath: exported.writtenJsonPath,
        writtenLuaPath: exported.writtenLuaPath,
        context: exported.context,
        ...(args.includeLuaTemplate !== false ? { luaTemplate: exported.luaTemplate } : {}),
        ...(luaAudit ? { luaAudit } : {}),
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

    if (name === 'qxqy_gil_inspect_ui') {
      const info = getActiveWorkspaceInfo();
      const absGil = isAbsolute(args.gilPath) ? resolve(args.gilPath) : resolve(info.workspace, args.gilPath);
      if (!existsSync(absGil)) throw new Error(`.gil file not found: ${absGil}`);
      const catalog = catalogGilUiUnits(readFileSync(absGil));
      const { _internal, scripts, ...publicCatalog } = catalog;
      return toolResult({
        gilPath: absGil,
        ...publicCatalog,
        scripts: scripts.map(s => ({
          id: s.id,
          displayName: s.displayName,
          relPath: s.relPath,
          lineCount: s.lineCount,
          sizeBytes: s.sizeBytes,
        })),
      });
    }

    if (name === 'qxqy_gil_extract_ui') {
      const info = getActiveWorkspaceInfo();
      const absGil = isAbsolute(args.gilPath) ? resolve(args.gilPath) : resolve(info.workspace, args.gilPath);
      if (!existsSync(absGil)) throw new Error(`.gil file not found: ${absGil}`);
      const defaultDirName = (args.baseName || basename(absGil, extname(absGil))).replace(/[\\/:*?"<>|]/g, '-');
      const outDir = args.outputDir
        ? (isAbsolute(args.outputDir) ? resolve(args.outputDir) : resolve(info.workspace, args.outputDir))
        : resolve(info.workspace, 'gil-extracted', defaultDirName);

      const bundle = extractGilUiBundle(absGil, outDir, {
        unitIds: Array.isArray(args.unitIds) && args.unitIds.length ? args.unitIds : null,
        rootIds: Array.isArray(args.rootIds) && args.rootIds.length ? args.rootIds.map(Number) : null,
        names: Array.isArray(args.names) && args.names.length ? args.names : null,
        types: Array.isArray(args.types) && args.types.length ? args.types : null,
        all: Boolean(args.all),
        includeReferencedTemplates: args.includeReferencedTemplates !== false,
        includeAllScripts: Boolean(args.includeAllScripts),
        includeRequireClosure: args.includeRequireClosure !== false,
        includeServerLogic: args.includeServerLogic !== false,
        playerCount: Number.isInteger(args.playerCount) ? args.playerCount : null,
        forceShowCursor: args.forceShowCursor !== false,
        baseName: args.baseName || null,
      });

      const saveRelPath = bundle.savePath ? normalizeRelativeArg(info.workspace, bundle.savePath) : null;
      const giaRelPath = bundle.giaPath ? normalizeRelativeArg(info.workspace, bundle.giaPath) : null;
      const bridgeRelPath = bundle.bridgePath ? normalizeRelativeArg(info.workspace, bundle.bridgePath) : null;
      return toolResult({
        ok: true,
        activeWorkspace: info.workspace,
        ...bundle,
        saveRelPath,
        giaRelPath,
        bridgeRelPath,
        nextStepHint: saveRelPath
          ? `已同时生成 .gia、.save.json、gil-ui-bridge.json 与 lua/。可直接调用 qxqy_project_open({ path: "${saveRelPath}" }) + qxqy_preview_open({ path: "${saveRelPath}" }) 在模拟器中迭代，完成后调用 qxqy_gil_inject_ui 原位回写。`
          : undefined,
      });
    }

    if (name === 'qxqy_gil_inject_ui') {
      const info = getActiveWorkspaceInfo();
      const rawTargetGilPath = typeof args.targetGilPath === 'string' ? args.targetGilPath.trim() : '';
      const createBlank = Boolean(args.createBlank) || !rawTargetGilPath;
      const absTargetGil = createBlank
        ? null
        : (isAbsolute(rawTargetGilPath) ? resolve(rawTargetGilPath) : resolve(info.workspace, rawTargetGilPath));
      if (!createBlank && !existsSync(absTargetGil)) throw new Error(`Target .gil file not found: ${absTargetGil}`);

      const bridgeManifest = !createBlank && args.bridgePath
        ? JSON.parse(
            readFileSync(
              isAbsolute(args.bridgePath) ? resolve(args.bridgePath) : resolve(info.workspace, args.bridgePath),
              'utf8'
            )
          )
        : null;

      let giaBuf = null;
      let resolvedGiaSource = null;
      let upstreamExportWarnings = [];

      if (typeof args.handle === 'string' && args.handle.trim()) {
        const incomingHandle = args.handle.trim();
        const route = resolveHandleRoute(incomingHandle, info);
        const backend = backends.get(route.wsKey) || await getBackendForWorkspace(route.workspace, info.raw);

        const getRes = await backend.request('tools/call', {
          name: 'qxqy_studio_get',
          arguments: { handle: route.rawHandle, fields: ['version'] },
        });
        if (getRes?.isError) {
          throw new Error(`Upstream qxqy_studio_get failed: ${JSON.stringify(getRes)}`);
        }
        const expectedRevision = getRes?.structuredContent?.version ?? getRes?.structuredContent?.revision;
        const hasControlIds = Array.isArray(args.controlIds) && args.controlIds.length > 0;
        const fmt = args.exportFormat || (hasControlIds ? 'gia-partial' : 'gia-combined');

        const tmpExportRel = `.qxqy-gil-bridge-tmp-${process.pid}-${Date.now()}.gia`;
        const tmpExportAbs = resolve(backend.workspace, tmpExportRel);
        try {
          const exportArgs = {
            format: fmt,
            includeScripts: args.includeScripts !== false,
            ...(hasControlIds ? { controlIds: args.controlIds } : {}),
            ...(Number.isInteger(expectedRevision) ? { expectedRevision } : {}),
            path: tmpExportRel,
          };
          const expRes = await backend.request('tools/call', {
            name: 'qxqy_studio_export',
            arguments: { handle: route.rawHandle, action: 'export', args: exportArgs },
          });
          if (expRes?.isError) {
            throw new Error(`Upstream qxqy_studio_export (${fmt}) failed: ${JSON.stringify(expRes)}`);
          }
          upstreamExportWarnings = expRes?.structuredContent?.warnings || [];
          if (existsSync(tmpExportAbs)) {
            giaBuf = readFileSync(tmpExportAbs);
          } else if (typeof expRes?.structuredContent?.base64 === 'string') {
            giaBuf = Buffer.from(expRes.structuredContent.base64, 'base64');
          } else {
            throw new Error('Upstream qxqy_studio_export succeeded but returned neither file nor base64 payload');
          }
          resolvedGiaSource = `simulator:${incomingHandle} (${fmt})`;
        } finally {
          if (existsSync(tmpExportAbs)) {
            try { rmSync(tmpExportAbs, { force: true }); } catch {}
          }
        }
      } else if (typeof args.giaPath === 'string' && args.giaPath.trim()) {
        const absGia = isAbsolute(args.giaPath) ? resolve(args.giaPath) : resolve(info.workspace, args.giaPath);
        if (!existsSync(absGia)) throw new Error(`.gia file not found: ${absGia}`);
        giaBuf = readFileSync(absGia);
        resolvedGiaSource = absGia;
      } else {
        throw new Error('qxqy_gil_inject_ui requires either handle (active simulator project) or giaPath (.gia file)');
      }

      const defaultLevelName = (typeof args.levelName === 'string' && args.levelName.trim())
        || (resolvedGiaSource && resolvedGiaSource.startsWith('simulator:') ? '新建奇域' : basename(resolvedGiaSource, extname(resolvedGiaSource)))
        || '新建奇域';
      const safeStem = defaultLevelName.replace(/[\\/:*?"<>|]/g, '-').trim() || 'new-stage';

      const blankRes = createBlank
        ? buildBlankGil({
            gameDir: args.gameDir,
            gameVersion: args.gameVersion,
            mode: args.blankMode || 'overlimit',
            levelName: defaultLevelName,
          })
        : null;

      const defaultOut = createBlank
        ? resolve(info.workspace, 'gil-exported', `${safeStem}.gil`)
        : (() => {
            const ext = extname(absTargetGil) || '.gil';
            const stem = basename(absTargetGil, ext);
            return join(dirname(absTargetGil), `${stem}.patched${ext}`);
          })();
      const absOut = args.outputGilPath
        ? (isAbsolute(args.outputGilPath)
            ? resolve(args.outputGilPath)
            : resolve(createBlank ? resolve(info.workspace, 'gil-exported') : info.workspace, args.outputGilPath))
        : defaultOut;

      if (!createBlank && isSameFilePath(absOut, absTargetGil) && !args.allowOverwrite) {
        throw new Error(
          `Refusing to overwrite target .gil (${absTargetGil}) by default. Pass a distinct outputGilPath or set allowOverwrite: true.`
        );
      }

      const origGilBuf = createBlank ? blankRes.buffer : readFileSync(absTargetGil);
      const injRes = injectGiaIntoGil(origGilBuf, giaBuf, {
        mode: createBlank ? 'add' : (args.mode || 'auto'),
        conflictPolicy: args.conflictPolicy || 'preserve-or-remap',
        bridgeManifest,
        replaceRootIds: !createBlank && Array.isArray(args.replaceRootIds) && args.replaceRootIds.length ? args.replaceRootIds.map(Number) : null,
        layoutParentId: args.layoutParentId !== undefined ? Number(args.layoutParentId) : null,
        mountUnderWidgetId: args.mountUnderWidgetId !== undefined ? Number(args.mountUnderWidgetId) : null,
        syncScripts: args.syncScripts !== false,
        autoCalibrateLua: args.autoCalibrateLua || 'safe',
        preserveUnknownComponents: !createBlank && args.preserveUnknownComponents !== false,
        strictMounts: args.strictMounts !== false,
        verify: true,
      });

      let backupPath = null;
      let ledgerPath = null;
      if (!args.dryRun) {
        mkdirSync(dirname(absOut), { recursive: true });
        if (!createBlank && isSameFilePath(absOut, absTargetGil) && existsSync(absTargetGil)) {
          backupPath = `${absTargetGil}.bak.${Date.now()}`;
          writeFileSync(backupPath, origGilBuf);
        }
        writeFileSync(absOut, injRes.buffer);
        if (args.writeRemapLedger !== false && injRes.report?.guidRemapLedger?.hasRemaps) {
          const ext = extname(absOut) || '.gil';
          const stem = basename(absOut, ext);
          ledgerPath = join(dirname(absOut), `${stem}.guid-remap-ledger.json`);
          writeFileSync(ledgerPath, JSON.stringify(injRes.report.guidRemapLedger, null, 2) + '\n', 'utf8');
        }
      }

      return toolResult({
        ok: injRes.verification?.ok ?? true,
        dryRun: Boolean(args.dryRun),
        createdFromBlank: createBlank,
        blankMetadata: blankRes?.metadata || null,
        targetGilPath: absTargetGil,
        giaSource: resolvedGiaSource,
        outputGilPath: args.dryRun ? null : absOut,
        backupPath,
        ledgerPath,
        upstreamExportWarnings,
        report: injRes.report,
        verification: injRes.verification,
      });
    }

    // 1. Handle-bound tool call: route strictly by Handle Affinity to the owning workspace backend
    if (typeof args.handle === 'string' && args.handle.trim()) {
      const incomingHandle = args.handle.trim();
      const info = getActiveWorkspaceInfo();
      const route = resolveHandleRoute(incomingHandle, info);
      const backend = backends.get(route.wsKey) || await getBackendForWorkspace(route.workspace, info.raw);
      const forwardedArgs = { ...args, handle: route.rawHandle };
      if (forwardedArgs.path) forwardedArgs.path = normalizeRelativeArg(backend.workspace, forwardedArgs.path);
      if (forwardedArgs.args?.path) {
        forwardedArgs.args = {
          ...forwardedArgs.args,
          path: normalizeRelativeArg(backend.workspace, forwardedArgs.args.path),
        };
      }
      try {
        const res = await backend.request('tools/call', { name, arguments: forwardedArgs });
        return guardMcpToolResult(name, res, backend.workspace);
      } catch (err) {
        if (isRecoverableBackendError(err)) {
          evictBackend(route.wsKey);
        }
        throw err;
      }
    }

    // 2. Workspace-level call without handle: qxqy_project_open / qxqy_studio_load(list) / qxqy_preview_*
    const info = getActiveWorkspaceInfo();
    const retryableTools = new Set([
      'qxqy_project_open',
      'qxqy_studio_load',
      'qxqy_preview_status',
      'qxqy_preview_open',
    ]);
    let backend = await getBackendForWorkspace(info.workspace, info.raw);
    const buildForwarded = ws => {
      const out = { ...args };
      if (out.path) out.path = normalizeRelativeArg(ws, out.path);
      return out;
    };

    let res;
    try {
      res = await backend.request('tools/call', { name, arguments: buildForwarded(backend.workspace) });
    } catch (err) {
      if (!isRecoverableBackendError(err)) throw err;
      evictBackend(backend.wsKey);
      if (!retryableTools.has(name)) throw err;
      backend = await getBackendForWorkspace(info.workspace, info.raw);
      res = await backend.request('tools/call', { name, arguments: buildForwarded(backend.workspace) });
    }

    if (name === 'qxqy_project_open' && !res?.isError && res?.structuredContent?.handle) {
      const rawHandle = res.structuredContent.handle;
      const publicHandle = `${backend.wsKey}:${rawHandle}`;
      handleTable.set(publicHandle, { wsKey: backend.wsKey, rawHandle, workspace: backend.workspace });
      const patched = { ...res.structuredContent, handle: publicHandle };
      return guardMcpToolResult(name, {
        ...res,
        structuredContent: patched,
        content: [{ type: 'text', text: JSON.stringify(patched, null, 2) }],
      }, backend.workspace);
    }
    return guardMcpToolResult(name, res, backend.workspace);
  }

  throw Object.assign(new Error(`method not found: ${method}`), { code: -32601 });
}

let inBuf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  inBuf += chunk;
  if (inBuf.length > MAX_STDIO_BUF_CHARS) {
    inBuf = '';
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Input frame buffer exceeded 64MB limit' } });
    return;
  }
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
      err => send({
        jsonrpc: '2.0',
        id: req.id,
        error: { code: Number.isInteger(err?.code) ? err.code : -32603, message: err?.message || String(err) },
      })
    );
  }
});

function shutdown() {
  for (const b of backends.values()) b.kill(true);
  backends.clear();
}
process.once('SIGINT', () => { shutdown(); process.exit(0); });
process.once('SIGTERM', () => { shutdown(); process.exit(0); });
process.stdin.on('end', () => {
  shutdown();
  setTimeout(() => process.exit(0), 200).unref();
});

#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Antigravity Sidecar & Loopback Same-Origin CSP Proxy for beyond-simulator-web
import { spawn, execFile } from 'node:child_process';
import { createServer, request as httpRequest } from 'node:http';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const dataDir = resolve(
  process.env.PLUGIN_DATA || join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'miliastra-simulator')
);
const defaultScratch = resolve(
  process.env.QXQY_DEFAULT_SCRATCH || join(homedir(), '.gemini', 'antigravity', 'scratch')
);
mkdirSync(dataDir, { recursive: true });
mkdirSync(defaultScratch, { recursive: true });

const wsStateFile = join(dataDir, 'workspaces.json');
const webInstances = new Map(); // realWsPath -> { port, proc }
let nextBackendPort = Number(process.env.QXQY_BACKEND_BASE_PORT || 4181);

function resolveWebEntry() {
  if (process.env.QXQY_WEB_ENTRY && existsSync(process.env.QXQY_WEB_ENTRY)) {
    return { command: process.execPath, prefixArgs: [process.env.QXQY_WEB_ENTRY], shell: false };
  }
  const candidates = [];
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
    candidates.push(
      join(appData, 'npm', 'node_modules', 'beyond-simulator-web', 'dist', 'server.js'),
      join(appData, 'npm', 'node_modules', 'beyond-simulator-web', 'server.js')
    );
  } else {
    candidates.push(
      '/usr/local/lib/node_modules/beyond-simulator-web/dist/server.js',
      '/usr/lib/node_modules/beyond-simulator-web/dist/server.js',
      join(homedir(), '.npm-global', 'lib', 'node_modules', 'beyond-simulator-web', 'dist', 'server.js')
    );
  }
  for (const entry of candidates) {
    if (existsSync(entry)) return { command: process.execPath, prefixArgs: [entry], shell: false };
  }
  return {
    command: process.platform === 'win32' ? 'beyond-simulator-web.cmd' : 'beyond-simulator-web',
    prefixArgs: [],
    shell: process.platform === 'win32',
  };
}

function readState() {
  try {
    if (existsSync(wsStateFile)) return JSON.parse(readFileSync(wsStateFile, 'utf8'));
  } catch {}
  return { activeWorkspace: defaultScratch, byConversation: {}, webPorts: {} };
}

function writeState(mutator) {
  const state = readState();
  mutator(state);
  const text = JSON.stringify(state, null, 2);
  const tmp = `${wsStateFile}.web.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, text, 'utf8');
  for (let i = 0; i < 3; i++) {
    try {
      renameSync(tmp, wsStateFile);
      return;
    } catch {
      if (i === 2) writeFileSync(wsStateFile, text, 'utf8');
    }
  }
}

function waitHealth(port, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise(resolveOk => {
    const probe = () => {
      const req = httpRequest({ host: '127.0.0.1', port, path: '/health', method: 'GET', timeout: 800 }, res => {
        res.resume();
        if (res.statusCode === 200) resolveOk(true);
        else if (Date.now() < deadline) setTimeout(probe, 150);
        else resolveOk(false);
      });
      req.on('error', () => {
        if (Date.now() < deadline) setTimeout(probe, 150);
        else resolveOk(false);
      });
      req.end();
    };
    probe();
  });
}

async function ensureWebBackendForActiveWorkspace() {
  const state = readState();
  const candidate = state.activeWorkspace && existsSync(state.activeWorkspace) ? state.activeWorkspace : defaultScratch;
  const realWs = realpathSync(candidate);
  const existing = webInstances.get(realWs);
  if (existing) return existing.port;

  const port = nextBackendPort++;
  const entry = resolveWebEntry();
  const proc = spawn(
    entry.command,
    [...entry.prefixArgs, '--workspace', realWs, '--host', '127.0.0.1', '--port', String(port)],
    { cwd: realWs, stdio: 'ignore', windowsHide: true, shell: Boolean(entry.shell) }
  );
  const record = { port, proc };
  webInstances.set(realWs, record);
  proc.on('exit', () => {
    if (webInstances.get(realWs) === record) webInstances.delete(realWs);
  });

  writeState(s => {
    s.webPorts = s.webPorts || {};
    s.webPorts[realWs] = port;
  });
  await waitHealth(port);
  return port;
}

function isAllowedLoopbackRequest(req) {
  const hostHeader = String(req.headers.host || '');
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(hostHeader)) return false;
  if (req.method === 'POST' && req.headers.origin) {
    const origin = String(req.headers.origin);
    if (origin !== 'null' && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) {
      return false;
    }
  }
  return true;
}

function createProxyServer() {
  return createServer(async (req, res) => {
    if (!isAllowedLoopbackRequest(req)) {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Loopback access only' }));
      return;
    }
    try {
      const targetPort = await ensureWebBackendForActiveWorkspace();
      const targetHost = `127.0.0.1:${targetPort}`;
      const outHeaders = { ...req.headers, host: targetHost };
      if (outHeaders.origin) outHeaders.origin = `http://${targetHost}`;
      if (outHeaders.referer) outHeaders.referer = `http://${targetHost}/editor`;

      const upstreamReq = httpRequest(
        { host: '127.0.0.1', port: targetPort, method: req.method, path: req.url, headers: outHeaders },
        upstreamRes => {
          const cleanHeaders = { ...upstreamRes.headers };
          // Precisely strip frame-ancestors 'none' so Antigravity Aux Pane / MCP App can frame /editor
          if (typeof cleanHeaders['content-security-policy'] === 'string') {
            cleanHeaders['content-security-policy'] = cleanHeaders['content-security-policy']
              .replace(/;\s*frame-ancestors\s+'none'/gi, '')
              .replace(/frame-ancestors\s+'none'\s*;?/gi, '');
          }
          res.writeHead(upstreamRes.statusCode || 502, cleanHeaders);
          upstreamRes.pipe(res);
        }
      );
      upstreamReq.on('error', err => {
        res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
        res.end(`beyond-simulator-web 正在启动或未安装（请运行 npm i -g beyond-simulator-web）：${err.message}`);
      });
      req.pipe(upstreamReq);
    } catch (err) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(String(err?.message || err));
    }
  });
}

// 1. Fixed loopback proxy port (default 4173, for MCP App iframe & direct browser access)
const fixedPort = Number(process.env.QXQY_PROXY_PORT || 4173);
const fixedServer = createProxyServer();
fixedServer.on('error', () => {}); // Yield silently if 4173 is already occupied
fixedServer.listen(fixedPort, '127.0.0.1', () => {
  writeState(s => { s.proxyOrigin = `http://127.0.0.1:${fixedPort}`; });
});

// 2. Antigravity Sidecar managed port (for sidecar://beyond-simulator/web/)
const sidecarPort = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || 0);
if (sidecarPort > 0 && sidecarPort !== fixedPort) {
  const sidecarServer = createProxyServer();
  sidecarServer.listen(sidecarPort, '127.0.0.1');
}

function cleanup() {
  for (const { proc } of webInstances.values()) {
    if (!proc.pid) continue;
    if (process.platform === 'win32') {
      execFile('taskkill.exe', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {});
    } else {
      try { proc.kill('SIGTERM'); } catch {}
    }
  }
  webInstances.clear();
}
process.once('SIGINT', () => { cleanup(); process.exit(0); });
process.once('SIGTERM', () => { cleanup(); process.exit(0); });

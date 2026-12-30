#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Antigravity Sidecar & Loopback Same-Origin CSP Proxy for beyond-simulator-web
import { spawn, execFile, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createModManager, getBackendModSpawnConfig } from '../../mods/index.mjs';
import { checkPluginUpdate, checkToolboxUpdate, runPluginUpdate, runToolboxUpdate } from '../../lib/router/plugin-updater.mjs';

const dataDir = resolve(
  process.env.PLUGIN_DATA || join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'miliastra-simulator')
);
const modManager = await createModManager({ stateFile: join(dataDir, 'mods-state.json') });
const defaultScratch = resolve(
  process.env.QXQY_DEFAULT_SCRATCH || join(homedir(), '.gemini', 'antigravity', 'scratch')
);
mkdirSync(dataDir, { recursive: true });
mkdirSync(defaultScratch, { recursive: true });

const wsStateFile = join(dataDir, 'workspaces.json');
const wbStateFile = join(dataDir, 'gil-workbench.json');
const webInstances = new Map(); // realWsPath -> { port, proc, ready, readyPromise, lastUsedAt }
const activeEditorSessions = new Map(); // realWsPath -> { sessionId, mode, updatedAt, port }
const sseClients = new Set(); // Set<ServerResponse>
const clientLogs = []; // Ring buffer of browser runtime/console errors (max 200)
const MAX_CLIENT_LOGS = 200;
const liveAnnotations = []; // Ring buffer of intercepted review/video/clipboard annotations (max 30)
const MAX_LIVE_ANNOTATIONS = 30;
let nextAnnotationSeq = 1;
const VALID_SESSION_ID_RE = /^[a-zA-Z0-9_-]{1,100}$/;
let nextBackendPort = Number(process.env.QXQY_BACKEND_BASE_PORT || 4181);
const MAX_SSE_CLIENTS = 32;
const SIDECAR_CSRF_TOKEN = randomBytes(16).toString('hex');
const SIDECAR_DOWNLOAD_TOKEN = randomBytes(16).toString('hex');
const WEB_IDLE_TTL_MS = 30 * 60 * 1000;
let lastSessionPersistAt = 0;

function recordActiveSession(realWs, sessionId, mode = 'editor', port = null) {
  if (!realWs || typeof sessionId !== 'string' || !VALID_SESSION_ID_RE.test(sessionId)) return;
  const prev = activeEditorSessions.get(realWs);
  const now = Date.now();
  const next = {
    sessionId,
    mode: mode === 'play' ? 'play' : 'editor',
    updatedAt: now,
    port: port ?? prev?.port ?? null,
  };
  activeEditorSessions.set(realWs, next);
  if (!prev || prev.sessionId !== next.sessionId || prev.mode !== next.mode || now - lastSessionPersistAt > 5000) {
    lastSessionPersistAt = now;
    try {
      writeState(s => {
        s.activeEditorSessions = s.activeEditorSessions || {};
        s.activeEditorSessions[realWs] = next;
      });
    } catch {}
  }
}

function pushClientLog(entry) {
  const item = {
    ts: Date.now(),
    level: String(entry?.level || 'error').slice(0, 20),
    source: String(entry?.source || 'browser').slice(0, 40),
    message: String(entry?.message || '').slice(0, 2000),
    stack: entry?.stack ? String(entry.stack).slice(0, 2000) : '',
    url: entry?.url ? String(entry.url).slice(0, 500) : '',
    sessionId: entry?.sessionId && VALID_SESSION_ID_RE.test(String(entry.sessionId)) ? String(entry.sessionId) : '',
  };
  clientLogs.push(item);
  if (clientLogs.length > MAX_CLIENT_LOGS) {
    clientLogs.splice(0, clientLogs.length - MAX_CLIENT_LOGS);
  }
  return item;
}

function summarizeAnnotation(entry) {
  if (!entry) return null;
  return {
    id: entry.id,
    ts: entry.ts,
    workspace: entry.workspace,
    kind: entry.kind,
    op: entry.op,
    reviewId: entry.reviewId,
    videoId: entry.videoId,
    at: entry.at,
    revision: entry.revision,
    count: entry.count,
    previewText: entry.previewText,
    url: entry.url,
    sessionId: entry.sessionId,
  };
}

function extractAnnotationPreview(annotations, fallback = '') {
  if (Array.isArray(annotations) && annotations.length > 0) {
    const texts = annotations
      .map(a => String(a?.text || a?.note || a?.label || '').trim())
      .filter(Boolean)
      .slice(0, 3);
    if (texts.length > 0) return texts.join(' | ').slice(0, 300);
  }
  return String(fallback || '').replace(/\s+/g, ' ').trim().slice(0, 300);
}

function recordLiveAnnotation(rawEntry = {}) {
  const entry = {
    id: `ann-${Date.now()}-${nextAnnotationSeq++}`,
    ts: Date.now(),
    workspace: String(rawEntry.workspace || resolveActiveInstanceWorkspace()),
    kind: String(rawEntry.kind || 'review').slice(0, 32),
    op: String(rawEntry.op || '').slice(0, 32),
    reviewId: String(rawEntry.reviewId || '').slice(0, 128),
    videoId: String(rawEntry.videoId || '').slice(0, 128),
    at: rawEntry.at !== undefined && rawEntry.at !== null && Number.isFinite(Number(rawEntry.at)) ? Number(rawEntry.at) : null,
    revision: rawEntry.revision !== undefined && rawEntry.revision !== null && Number.isFinite(Number(rawEntry.revision)) ? Number(rawEntry.revision) : null,
    count: rawEntry.count !== undefined && rawEntry.count !== null && Number.isFinite(Number(rawEntry.count)) ? Number(rawEntry.count) : null,
    previewText: String(rawEntry.previewText || '').slice(0, 400),
    promptText: typeof rawEntry.promptText === 'string' ? rawEntry.promptText.slice(0, 200000) : '',
    url: String(rawEntry.url || '').slice(0, 500),
    sessionId: rawEntry.sessionId && VALID_SESSION_ID_RE.test(String(rawEntry.sessionId)) ? String(rawEntry.sessionId) : '',
  };
  liveAnnotations.push(entry);
  if (liveAnnotations.length > MAX_LIVE_ANNOTATIONS) {
    liveAnnotations.splice(0, liveAnnotations.length - MAX_LIVE_ANNOTATIONS);
  }
  broadcastLiveEvent('annotation_updated', summarizeAnnotation(entry));
  return entry;
}

function broadcastLiveEvent(eventName, payload = {}) {
  const safeName = String(eventName || 'command').replace(/[^a-zA-Z0-9_.-]/g, '_');
  const frame = `event: ${safeName}\ndata: ${JSON.stringify(payload)}\n\n`;
  let delivered = 0;
  for (const client of sseClients) {
    try {
      if (!client.writableEnded && !client.destroyed) {
        client.write(frame);
        delivered++;
      } else {
        sseClients.delete(client);
      }
    } catch {
      sseClients.delete(client);
    }
  }
  return delivered;
}

setInterval(() => {
  for (const client of sseClients) {
    try {
      if (!client.writableEnded && !client.destroyed) {
        client.write(': ping\n\n');
      } else {
        sseClients.delete(client);
      }
    } catch {
      sseClients.delete(client);
    }
  }
}, 25000).unref();

const SESSION_SHIM_JS = `(function(){
  try {
    var KEY = 'qxqy-editor-session';
    var VALID = /^[a-zA-Z0-9_-]{1,100}$/;
    var params = new URLSearchParams(location.search);
    var qsSid = params.get('sessionId');
    var isReviewMode = location.pathname === '/editor/play' && (params.get('review') === '1' || params.get('video') === '1');
    var stored = isReviewMode ? '' : ((qsSid && VALID.test(qsSid)) ? qsSid : sessionStorage.getItem(KEY));
    if (!isReviewMode) {
      if (qsSid && VALID.test(qsSid)) {
        sessionStorage.setItem(KEY, qsSid);
      }
      if (location.pathname === '/editor/play') {
        var hashSid = '';
        try { hashSid = decodeURIComponent(location.hash.slice(1)); } catch {}
        if (hashSid && VALID.test(hashSid)) {
          stored = hashSid;
          sessionStorage.setItem(KEY, stored);
        } else {
          if (!stored || !VALID.test(stored)) {
            var bytes = new Uint8Array(16);
            crypto.getRandomValues(bytes);
            stored = Array.from(bytes, function(b){ return b.toString(16).padStart(2, '0'); }).join('');
            sessionStorage.setItem(KEY, stored);
          }
          history.replaceState(null, '', location.pathname + location.search + '#' + encodeURIComponent(stored));
        }
      } else if (!stored || !VALID.test(stored)) {
        var ebytes = new Uint8Array(16);
        crypto.getRandomValues(ebytes);
        stored = Array.from(ebytes, function(b){ return b.toString(16).padStart(2, '0'); }).join('');
        sessionStorage.setItem(KEY, stored);
      }

      var mode = location.pathname.indexOf('/editor/play') === 0 ? 'play' : 'editor';
      try {
        fetch('/__qxqy_live/register_session', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: stored, mode: mode, url: location.href })
        }).catch(function(){});
      } catch {}
    }

    if (!window.__qxqyLiveHooked) {
      window.__qxqyLiveHooked = true;
      function sendClientLog(level, source, message, stack) {
        try {
          fetch('/__qxqy_live/client_log', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              level: level,
              source: source,
              message: String(message || '').slice(0, 2000),
              stack: stack ? String(stack).slice(0, 2000) : '',
              url: location.href,
              sessionId: sessionStorage.getItem(KEY) || stored || ''
            })
          }).catch(function(){});
        } catch {}
      }
      window.addEventListener('error', function(ev) {
        sendClientLog('error', 'window.onerror', ev && ev.message ? ev.message : 'Script error', ev && ev.error && ev.error.stack ? ev.error.stack : '');
      });
      window.addEventListener('unhandledrejection', function(ev) {
        var r = ev && ev.reason;
        sendClientLog('error', 'unhandledrejection', r && r.message ? r.message : String(r || 'Unhandled rejection'), r && r.stack ? r.stack : '');
      });
      if (typeof console !== 'undefined' && typeof console.error === 'function') {
        var origConsoleError = console.error.bind(console);
        console.error = function() {
          try {
            var parts = [];
            for (var i = 0; i < arguments.length; i++) {
              var a = arguments[i];
              parts.push(typeof a === 'string' ? a : (a && a.message ? a.message : String(a)));
            }
            sendClientLog('error', 'console.error', parts.join(' '), '');
          } catch {}
          return origConsoleError.apply(console, arguments);
        };
      }
      if (location.pathname.indexOf('/editor/play') === 0 && navigator && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        var origWriteText = navigator.clipboard.writeText.bind(navigator.clipboard);
        navigator.clipboard.writeText = function(text) {
          try {
            var s = typeof text === 'string' ? text : String(text || '');
            if (s && (s.indexOf('qxqy-play-annotation-v1') !== -1 || s.indexOf('reviewId') !== -1 || s.indexOf('videoId') !== -1)) {
              fetch('/__qxqy_live/annotation_event', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  kind: 'clipboard_prompt',
                  op: 'copy',
                  promptText: s.slice(0, 200000),
                  previewText: s.replace(/\\s+/g, ' ').trim().slice(0, 240),
                  url: location.href,
                  sessionId: sessionStorage.getItem(KEY) || stored || ''
                })
              }).catch(function(){});
            }
          } catch {}
          return origWriteText(text);
        };
      }
      try {
        var es = new EventSource('/__qxqy_live/events');
        es.addEventListener('reload_editor', function(ev) {
          try {
            var data = ev && ev.data ? JSON.parse(ev.data) : {};
            if (data && data.sessionId && VALID.test(data.sessionId)) {
              sessionStorage.setItem(KEY, data.sessionId);
            }
            if (location.pathname === '/editor' || location.pathname === '/editor/' || location.pathname === '/editor/index.html') {
              location.reload();
            }
          } catch {}
        });
        es.addEventListener('reload_page', function() {
          location.reload();
        });
      } catch {}
    }
  } catch {}
})();`;

const DOWNLOAD_SHIM_JS = `(function(){
  if (window.__qxqyDownloadShimInstalled) return;
  window.__qxqyDownloadShimInstalled = true;
  function showToast(msg, isErr) {
    try {
      var el = document.getElementById('__qxqy-export-toast');
      if (!el) {
        el = document.createElement('div');
        el.id = '__qxqy-export-toast';
        el.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:999999;max-width:460px;padding:9px 12px;border-radius:8px;font:12px/1.45 system-ui,-apple-system,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.45);word-break:break-all;transition:opacity .25s;';
        document.body.appendChild(el);
      }
      el.style.background = isErr ? 'rgba(153,27,27,.95)' : 'rgba(6,95,70,.95)';
      el.style.color = '#fff';
      el.style.border = isErr ? '1px solid rgba(248,113,113,.6)' : '1px solid rgba(52,211,153,.6)';
      el.textContent = msg;
      el.style.opacity = '1';
      clearTimeout(el.__t);
      el.__t = setTimeout(function(){ el.style.opacity = '0'; }, 6000);
    } catch {}
  }
  function bufToBase64(buf) {
    var bytes = new Uint8Array(buf);
    var bin = '';
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }
  function dataUrlToBuffer(dataUrl) {
    var comma = dataUrl.indexOf(',');
    if (comma < 0) throw new Error('Invalid data URL');
    var meta = dataUrl.slice(0, comma);
    var raw = dataUrl.slice(comma + 1);
    if (/;base64$/i.test(meta)) {
      var bin = atob(raw);
      var out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out.buffer;
    }
    var text = decodeURIComponent(raw);
    return new TextEncoder().encode(text).buffer;
  }
  var blobCache = new Map();
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    var origCreateObjectURL = URL.createObjectURL.bind(URL);
    var origRevokeObjectURL = typeof URL.revokeObjectURL === 'function' ? URL.revokeObjectURL.bind(URL) : null;
    URL.createObjectURL = function(obj) {
      var url = origCreateObjectURL(obj);
      try {
        if (obj && typeof obj.arrayBuffer === 'function') {
          blobCache.set(url, obj);
        }
      } catch {}
      return url;
    };
    if (origRevokeObjectURL) {
      URL.revokeObjectURL = function(url) {
        setTimeout(function() {
          blobCache.delete(url);
          try { origRevokeObjectURL(url); } catch {}
        }, 15000);
      };
    }
  }
  function readExportArrayBuffer(href) {
    var cached = blobCache.get(href);
    if (cached && typeof cached.arrayBuffer === 'function') {
      return cached.arrayBuffer();
    }
    if (href.indexOf('data:') === 0) {
      return Promise.resolve().then(function(){ return dataUrlToBuffer(href); });
    }
    return fetch(href).then(function(r){ return r.arrayBuffer(); });
  }
  var origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function() {
    try {
      var dl = this.getAttribute('download') || this.download;
      var href = this.getAttribute('href') || this.href || '';
      if (dl && (href.indexOf('blob:') === 0 || href.indexOf('data:') === 0)) {
        var filename = typeof dl === 'string' && dl.trim() ? dl.trim() : 'qxqy-export.bin';
        readExportArrayBuffer(href)
          .then(function(ab){
            return fetch('/__qxqy_proxy_save_download', {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                'x-qxqy-token': ${JSON.stringify(SIDECAR_DOWNLOAD_TOKEN)}
              },
              body: JSON.stringify({ filename: filename, base64: bufToBase64(ab) })
            });
          })
          .then(function(r){ return r.json(); })
          .then(function(res){
            if (res && res.ok) {
              showToast('✅ 导出已自动保存至：' + (res.savedPath || res.relPath), false);
            } else {
              showToast('⚠️ 导出落盘失败：' + (res && res.error ? res.error : '未知错误'), true);
            }
          })
          .catch(function(err){
            showToast('⚠️ 导出落盘失败：' + (err && err.message ? err.message : String(err)), true);
          });
      }
    } catch {}
    return origClick.apply(this, arguments);
  };
})();`;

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
      if (i === 2) {
        writeFileSync(wsStateFile, text, 'utf8');
        try { rmSync(tmp, { force: true }); } catch {}
      }
    }
  }
}

function isPortFree(port) {
  return new Promise(resolveFree => {
    const tester = createNetServer();
    tester.once('error', () => resolveFree(false));
    tester.once('listening', () => {
      tester.close(() => resolveFree(true));
    });
    tester.listen(port, '127.0.0.1');
  });
}

async function allocateFreePort() {
  for (let i = 0; i < 64; i++) {
    const candidate = nextBackendPort++;
    if (await isPortFree(candidate)) return candidate;
  }
  return new Promise((resolvePort, rejectPort) => {
    const srv = createNetServer();
    srv.once('error', rejectPort);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : nextBackendPort++;
      srv.close(() => resolvePort(port));
    });
  });
}

function waitHealth(port, timeoutMs = 15000, proc = null) {
  const deadline = Date.now() + timeoutMs;
  return new Promise(resolveOk => {
    let settled = false;
    const finish = ok => {
      if (settled) return;
      settled = true;
      if (proc) proc.off('exit', onProcExit);
      resolveOk(ok);
    };
    const onProcExit = () => finish(false);
    if (proc) {
      if (proc.exitCode !== null || proc.killed) {
        finish(false);
        return;
      }
      proc.once('exit', onProcExit);
    }
    const probe = () => {
      if (settled) return;
      const req = httpRequest({ host: '127.0.0.1', port, path: '/health', method: 'GET', timeout: 800 }, res => {
        res.resume();
        if (res.statusCode === 200) finish(true);
        else if (Date.now() < deadline) setTimeout(probe, 120);
        else finish(false);
      });
      req.on('timeout', () => {
        req.destroy(new Error('health probe timeout'));
      });
      req.on('error', () => {
        if (settled) return;
        if (Date.now() < deadline) setTimeout(probe, 120);
        else finish(false);
      });
      req.end();
    };
    probe();
  });
}

function resolveActiveInstanceWorkspace() {
  try {
    if (existsSync(wbStateFile)) {
      const wb = JSON.parse(readFileSync(wbStateFile, 'utf8'));
      const activeId = wb?.activeInstanceId;
      if (activeId && activeId !== 'default' && Array.isArray(wb.instances)) {
        const inst = wb.instances.find(i => i && i.id === activeId && typeof i.workspace === 'string' && i.workspace.trim());
        if (inst) {
          mkdirSync(inst.workspace, { recursive: true });
          return realpathSync(inst.workspace);
        }
      }
    }
  } catch {}
  const state = readState();
  const candidate = state.activeWorkspace && existsSync(state.activeWorkspace) ? state.activeWorkspace : defaultScratch;
  return realpathSync(candidate);
}

function killWebProc(proc) {
  if (!proc || !proc.pid || proc.exitCode !== null) return Promise.resolve();
  return new Promise(resolveKill => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveKill();
    };
    const timer = setTimeout(done, 1500);
    proc.once('exit', done);
    if (process.platform === 'win32') {
      execFile('taskkill.exe', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {
        if (proc.exitCode !== null) done();
      });
    } else {
      try {
        proc.kill('SIGTERM');
      } catch {
        done();
      }
    }
  });
}

async function ensureWebBackendForWorkspace(realWs) {
  const existing = webInstances.get(realWs);
  if (existing) {
    const alive = existing.proc === null
      ? (!existing.ready && Boolean(existing.readyPromise))
      : (existing.proc.exitCode === null && !existing.proc.killed);
    if (alive) {
      existing.lastUsedAt = Date.now();
      if (!existing.ready && existing.readyPromise) {
        const ok = await existing.readyPromise;
        if (ok && webInstances.get(realWs) === existing) return existing.port;
      } else if (existing.ready) {
        return existing.port;
      }
    }
    if (webInstances.get(realWs) === existing) {
      webInstances.delete(realWs);
    }
  }

  let resolveReady;
  const readyPromise = new Promise(r => { resolveReady = r; });
  const record = { port: 0, proc: null, ready: false, readyPromise, lastUsedAt: Date.now() };
  webInstances.set(realWs, record);

  try {
    const port = await allocateFreePort();
    if (webInstances.get(realWs) !== record) {
      resolveReady(false);
      throw new Error('Web backend startup superseded');
    }
    record.port = port;
    const entry = resolveWebEntry();
    if (entry.shell && /[&|<>^%\r\n]/.test(realWs)) {
      throw new Error('Workspace path contains unsafe shell characters for .cmd fallback');
    }
    const backendModCfg = entry.command === process.execPath ? getBackendModSpawnConfig(join(dataDir, 'mods-state.json')) : { nodeArgs: [], env: {} };
    const proc = spawn(
      entry.command,
      [...backendModCfg.nodeArgs, ...entry.prefixArgs, '--workspace', realWs, '--host', '127.0.0.1', '--port', String(port)],
      { cwd: realWs, stdio: 'ignore', windowsHide: true, shell: Boolean(entry.shell), env: { ...process.env, ...backendModCfg.env } }
    );
    record.proc = proc;
    proc.on('exit', () => {
      if (webInstances.get(realWs) === record) webInstances.delete(realWs);
    });

    const healthy = await waitHealth(port, 15000, proc);
    if (!healthy) {
      if (webInstances.get(realWs) === record) webInstances.delete(realWs);
      await killWebProc(proc);
      resolveReady(false);
      throw new Error(`beyond-simulator-web 启动超时或退出（port ${port}）`);
    }

    record.ready = true;
    writeState(s => {
      s.webPorts = s.webPorts || {};
      s.webPorts[realWs] = port;
    });
    resolveReady(true);
    return port;
  } catch (err) {
    if (webInstances.get(realWs) === record) webInstances.delete(realWs);
    resolveReady(false);
    throw err;
  }
}

async function ensureWebBackendForActiveWorkspace() {
  const realWs = resolveActiveInstanceWorkspace();
  return ensureWebBackendForWorkspace(realWs);
}

function normalizeKnownWorkspacePath(p) {
  let resolved = resolve(p);
  try {
    if (existsSync(resolved)) resolved = realpathSync(resolved);
  } catch {}
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function getKnownWorkspacesSet() {
  const known = new Set();
  known.add(normalizeKnownWorkspacePath(defaultScratch));
  const state = readState();
  if (typeof state.activeWorkspace === 'string' && state.activeWorkspace.trim()) {
    known.add(normalizeKnownWorkspacePath(state.activeWorkspace));
  }
  if (state.byConversation && typeof state.byConversation === 'object') {
    for (const ws of Object.values(state.byConversation)) {
      if (typeof ws === 'string' && ws.trim()) {
        known.add(normalizeKnownWorkspacePath(ws));
      }
    }
  }
  try {
    if (existsSync(wbStateFile)) {
      const wb = JSON.parse(readFileSync(wbStateFile, 'utf8'));
      if (Array.isArray(wb?.instances)) {
        for (const inst of wb.instances) {
          if (inst && typeof inst.workspace === 'string' && inst.workspace.trim()) {
            known.add(normalizeKnownWorkspacePath(inst.workspace));
          }
        }
      }
    }
  } catch {}
  return known;
}

async function resetWebBackendForWorkspace(targetWorkspace = null) {
  let realWs = resolveActiveInstanceWorkspace();
  if (typeof targetWorkspace === 'string' && targetWorkspace.trim()) {
    const absTarget = resolve(targetWorkspace.trim());
    const known = getKnownWorkspacesSet();
    if (!known.has(normalizeKnownWorkspacePath(absTarget))) {
      throw Object.assign(new Error(`Forbidden: unknown workspace ${absTarget}`), { statusCode: 403 });
    }
    mkdirSync(absTarget, { recursive: true });
    realWs = realpathSync(absTarget);
  }
  const existing = webInstances.get(realWs);
  if (existing) {
    webInstances.delete(realWs);
    writeState(s => {
      if (s.webPorts && typeof s.webPorts === 'object') {
        delete s.webPorts[realWs];
      }
    });
    await killWebProc(existing.proc);
  }
  const port = await ensureWebBackendForWorkspace(realWs);
  return {
    ok: true,
    workspace: realWs,
    restarted: Boolean(existing),
    port,
  };
}

function isSameOriginLoopbackAssetRequest(req) {
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (secFetchSite && secFetchSite !== 'same-origin') return false;
  const referer = String(req.headers.referer || '');
  if (referer && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(referer)) return false;
  return true;
}

function isAllowedLoopbackRequest(req) {
  const hostHeader = String(req.headers.host || '');
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(hostHeader)) return false;
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
    if (req.headers['x-qxqy-token'] === SIDECAR_CSRF_TOKEN) return true;
    if (req.headers.origin) {
      const origin = String(req.headers.origin);
      if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) {
        return false;
      }
    }
    const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (secFetchSite === 'cross-site') return false;
  }
  return true;
}

function readRequestBody(req, maxBytes = 64 * 1024 * 1024) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total = 0;
    req.on('data', c => {
      total += c.length;
      if (total > maxBytes) {
        req.destroy();
        rejectBody(new Error('Payload too large'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks)));
    req.on('error', rejectBody);
  });
}

function forwardJsonPost(port, path, payload, timeoutMs = 30000) {
  return new Promise((resolvePost, rejectPost) => {
    const bodyStr = JSON.stringify(payload || {});
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(bodyStr, 'utf8'),
          host: `127.0.0.1:${port}`,
        },
        timeout: timeoutMs,
      },
      res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try {
            parsed = JSON.parse(text);
          } catch {
            parsed = { raw: text };
          }
          resolvePost({ statusCode: res.statusCode || 200, data: parsed });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error(`Upstream POST ${path} timed out`)));
    req.on('error', rejectPost);
    req.end(bodyStr);
  });
}

function createProxyServer() {
  return createServer(async (req, res) => {
    if (!isAllowedLoopbackRequest(req)) {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Loopback access only' }));
      return;
    }

    const reqPath = String(req.url || '/').split('?')[0];

    // Serve same-origin session sync shim JS (runs in <head> before editor.js / play.js)
    if (req.method === 'GET' && reqPath === '/__qxqy_session_shim.js') {
      if (!isSameOriginLoopbackAssetRequest(req)) {
        res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: cross-site shim access denied' }));
        return;
      }
      res.writeHead(200, {
        'content-type': 'application/javascript; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(SESSION_SHIM_JS);
      return;
    }

    // Serve same-origin download shim JS (satisfies upstream script-src 'self' CSP)
    if (req.method === 'GET' && reqPath === '/__qxqy_download_shim.js') {
      if (!isSameOriginLoopbackAssetRequest(req)) {
        res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: cross-site shim access denied' }));
        return;
      }
      res.writeHead(200, {
        'content-type': 'application/javascript; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(DOWNLOAD_SHIM_JS);
      return;
    }

    // Inspect loaded simulator mods & their live patch status
    if (req.method === 'GET' && reqPath === '/__qxqy_mods') {
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(JSON.stringify(modManager.getStatus(), null, 2));
      return;
    }

    // Toggle a simulator mod enabled/disabled state at runtime & persist to mods-state.json
    const modCorsHeaders = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type, x-qxqy-token',
    };
    if (req.method === 'OPTIONS' && reqPath === '/__qxqy_mods/toggle') {
      res.writeHead(204, modCorsHeaders);
      res.end();
      return;
    }
    if (req.method === 'POST' && reqPath === '/__qxqy_mods/toggle') {
      if (req.headers['x-qxqy-token'] !== SIDECAR_CSRF_TOKEN) {
        res.writeHead(403, { ...modCorsHeaders, 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: invalid x-qxqy-token' }));
        return;
      }
      try {
        const raw = await readRequestBody(req, 256 * 1024);
        const body = raw.length > 0 ? JSON.parse(raw.toString('utf8')) : {};
        const modId = String(body?.id || '').trim();
        if (!modId) {
          res.writeHead(400, { ...modCorsHeaders, 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'Missing mod id' }));
          return;
        }
        const result = modManager.setModEnabled(modId, Boolean(body?.enabled));
        if (result.ok && result.requiresBackendRestart && webInstances.size > 0) {
          const running = [...webInstances.values()];
          webInstances.clear();
          await Promise.all(running.map(r => killWebProc(r.proc).catch(() => {})));
        }
        const status = result.ok ? 200 : (result.statusCode || 400);
        res.writeHead(status, {
          ...modCorsHeaders,
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(400, { ...modCorsHeaders, 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
      }
      return;
    }

    // Inspect plugin version & latest GitHub release status
    if (req.method === 'GET' && reqPath === '/__qxqy_plugin/status') {
      const status = await checkPluginUpdate();
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(JSON.stringify(status, null, 2));
      return;
    }

    // Pull latest plugin update from GitHub, reinstall, and restart Web backend / MCP server
    if (req.method === 'OPTIONS' && reqPath === '/__qxqy_plugin/update') {
      res.writeHead(204, modCorsHeaders);
      res.end();
      return;
    }
    if (req.method === 'POST' && reqPath === '/__qxqy_plugin/update') {
      if (req.headers['x-qxqy-token'] !== SIDECAR_CSRF_TOKEN) {
        res.writeHead(403, { ...modCorsHeaders, 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: invalid x-qxqy-token' }));
        return;
      }
      try {
        const raw = await readRequestBody(req, 64 * 1024);
        const body = raw.length > 0 ? JSON.parse(raw.toString('utf8')) : {};
        const result = await runPluginUpdate({
          forceFull: Boolean(body?.forceFull),
          onRestart: async () => {
            if (webInstances.size > 0) {
              const running = [...webInstances.values()];
              webInstances.clear();
              await Promise.all(running.map(r => killWebProc(r.proc).catch(() => {})));
            }
          },
        });
        res.writeHead(result.ok ? 200 : 500, {
          ...modCorsHeaders,
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(500, { ...modCorsHeaders, 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
      }
      return;
    }

    // Inspect companion toolbox plugin version & latest GitHub status
    if (req.method === 'GET' && reqPath === '/__qxqy_toolbox/status') {
      const status = await checkToolboxUpdate();
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(JSON.stringify(status, null, 2));
      return;
    }

    // Pull latest companion toolbox update from GitHub, reinstall, and refresh its MCP server
    if (req.method === 'OPTIONS' && reqPath === '/__qxqy_toolbox/update') {
      res.writeHead(204, modCorsHeaders);
      res.end();
      return;
    }
    if (req.method === 'POST' && reqPath === '/__qxqy_toolbox/update') {
      if (req.headers['x-qxqy-token'] !== SIDECAR_CSRF_TOKEN) {
        res.writeHead(403, { ...modCorsHeaders, 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: invalid x-qxqy-token' }));
        return;
      }
      try {
        await readRequestBody(req, 64 * 1024);
        const result = await runToolboxUpdate();
        res.writeHead(result.ok ? 200 : 500, {
          ...modCorsHeaders,
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(500, { ...modCorsHeaders, 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
      }
      return;
    }

    // Serve client-script mods from same-origin /__qxqy_mod/<id>.js
    if (req.method === 'GET' && reqPath.startsWith('/__qxqy_mod/') && reqPath.endsWith('.js')) {
      let modId = '';
      try {
        modId = decodeURIComponent(reqPath.slice('/__qxqy_mod/'.length, -'.js'.length));
      } catch {
        res.writeHead(400, { 'content-type': 'application/javascript; charset=utf-8' });
        res.end('/* qxqy-mod invalid encoding */');
        return;
      }
      if (!/^[a-zA-Z0-9._-]{1,100}$/.test(modId)) {
        res.writeHead(400, { 'content-type': 'application/javascript; charset=utf-8' });
        res.end('/* qxqy-mod invalid id */');
        return;
      }
      const body = modManager.getClientScriptBody(modId);
      if (body === null) {
        res.writeHead(404, { 'content-type': 'application/javascript; charset=utf-8' });
        res.end('/* qxqy-mod not found or disabled */');
        return;
      }
      res.writeHead(200, {
        'content-type': 'application/javascript; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(body);
      return;
    }

    // Live bidirectional control & observability endpoints
    if (req.method === 'GET' && reqPath === '/__qxqy_live/status') {
      const activeWs = resolveActiveInstanceWorkspace();
      const webRec = webInstances.get(activeWs);
      const stateSnapshot = readState();
      const activeSession =
        activeEditorSessions.get(activeWs) ||
        stateSnapshot?.activeEditorSessions?.[activeWs] ||
        null;
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(
        JSON.stringify(
          {
            ok: true,
            activeWorkspace: activeWs,
            proxyOrigin: stateSnapshot?.proxyOrigin || `http://127.0.0.1:${Number(process.env.QXQY_PROXY_PORT || 4173)}`,
            webPort: webRec?.port || stateSnapshot?.webPorts?.[activeWs] || null,
            webReady: Boolean(webRec?.ready),
            activeSession,
            allSessions: Object.fromEntries(activeEditorSessions.entries()),
            sseClientCount: sseClients.size,
            clientLogCount: clientLogs.length,
            annotationCount: liveAnnotations.length,
            latestAnnotation: liveAnnotations.length > 0 ? summarizeAnnotation(liveAnnotations[liveAnnotations.length - 1]) : null,
            mods: modManager.getStatus(),
          },
          null,
          2
        )
      );
      return;
    }

    if (req.method === 'GET' && reqPath === '/__qxqy_live/events') {
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
      const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
      const hasBrowserCrossOrigin = Boolean(req.headers.origin) || secFetchSite === 'cross-site';
      const sseToken = urlObj.searchParams.get('token');
      const sseHeaders = {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
      };
      if (hasBrowserCrossOrigin) {
        if (sseToken !== SIDECAR_CSRF_TOKEN) {
          res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'Forbidden: invalid SSE token' }));
          return;
        }
        sseHeaders['access-control-allow-origin'] = '*';
      }
      if (sseClients.size >= MAX_SSE_CLIENTS) {
        res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Too many SSE clients' }));
        return;
      }
      res.writeHead(200, sseHeaders);
      res.write(`event: hello\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
      sseClients.add(res);
      res.on('error', () => {
        sseClients.delete(res);
      });
      req.on('close', () => {
        sseClients.delete(res);
      });
      return;
    }

    if (req.method === 'POST' && reqPath === '/__qxqy_live/register_session') {
      try {
        const raw = await readRequestBody(req, 16 * 1024);
        const body = raw.length > 0 ? JSON.parse(raw.toString('utf8')) : {};
        const sid = String(body?.sessionId || '').trim();
        if (!VALID_SESSION_ID_RE.test(sid)) {
          res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'Invalid sessionId' }));
          return;
        }
        const activeWs = resolveActiveInstanceWorkspace();
        recordActiveSession(activeWs, sid, body?.mode, webInstances.get(activeWs)?.port || null);
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ ok: true, sessionId: sid, workspace: activeWs }));
      } catch (err) {
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
      }
      return;
    }

    if (req.method === 'POST' && reqPath === '/__qxqy_live/client_log') {
      try {
        const raw = await readRequestBody(req, 32 * 1024);
        const body = raw.length > 0 ? JSON.parse(raw.toString('utf8')) : {};
        pushClientLog(body);
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ ok: true, count: clientLogs.length }));
      } catch (err) {
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
      }
      return;
    }

    if (req.method === 'GET' && reqPath === '/__qxqy_live/client_logs') {
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
      const limit = Math.max(1, Math.min(200, Number(urlObj.searchParams.get('limit')) || 50));
      const clear = urlObj.searchParams.get('clear') === '1';
      if (clear && req.headers['x-qxqy-token'] !== SIDECAR_CSRF_TOKEN) {
        res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: invalid x-qxqy-token' }));
        return;
      }
      const slice = clientLogs.slice(-limit);
      if (clear) clientLogs.length = 0;
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(JSON.stringify({ ok: true, count: slice.length, logs: slice }, null, 2));
      return;
    }

    if (req.method === 'POST' && reqPath === '/__qxqy_live/annotation_event') {
      try {
        const raw = await readRequestBody(req, 512 * 1024);
        const body = raw.length > 0 ? JSON.parse(raw.toString('utf8')) : {};
        const saved = recordLiveAnnotation({
          workspace: resolveActiveInstanceWorkspace(),
          kind: body?.kind || 'clipboard_prompt',
          op: body?.op || '',
          reviewId: body?.reviewId || '',
          videoId: body?.videoId || '',
          at: body?.at ?? null,
          revision: body?.revision ?? null,
          count: body?.count ?? null,
          previewText: body?.previewText || extractAnnotationPreview(body?.annotations, body?.promptText || ''),
          promptText: typeof body?.promptText === 'string' ? body.promptText : '',
          url: body?.url || '',
          sessionId: body?.sessionId || '',
        });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ ok: true, id: saved.id, count: liveAnnotations.length }));
      } catch (err) {
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
      }
      return;
    }

    if (req.method === 'GET' && reqPath === '/__qxqy_live/annotations') {
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
      const limit = Math.max(1, Math.min(MAX_LIVE_ANNOTATIONS, Number(urlObj.searchParams.get('limit')) || 20));
      const clear = urlObj.searchParams.get('clear') === '1';
      if (clear && req.headers['x-qxqy-token'] !== SIDECAR_CSRF_TOKEN) {
        res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: invalid x-qxqy-token' }));
        return;
      }
      const slice = liveAnnotations.slice(-limit);
      const latest = slice.length > 0 ? slice[slice.length - 1] : null;
      if (clear) liveAnnotations.length = 0;
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(JSON.stringify({ ok: true, count: slice.length, latest, annotations: slice }, null, 2));
      return;
    }

    if (req.method === 'POST' && reqPath === '/__qxqy_live/command') {
      if (req.headers['x-qxqy-token'] !== SIDECAR_CSRF_TOKEN) {
        res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: invalid x-qxqy-token' }));
        return;
      }
      try {
        const raw = await readRequestBody(req, 256 * 1024);
        const body = raw.length > 0 ? JSON.parse(raw.toString('utf8')) : {};
        const delivered = broadcastLiveEvent(body?.event || 'command', body?.payload || {});
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ ok: true, delivered }));
      } catch (err) {
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
      }
      return;
    }

    if (req.method === 'POST' && reqPath === '/__qxqy_live/editor_api') {
      if (req.headers['x-qxqy-token'] !== SIDECAR_CSRF_TOKEN) {
        res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: invalid x-qxqy-token' }));
        return;
      }
      try {
        const raw = await readRequestBody(req, 16 * 1024 * 1024);
        const body = raw.length > 0 ? JSON.parse(raw.toString('utf8')) : {};
        const action = String(body?.action || '').trim();
        if (!action || !/^[a-zA-Z0-9_-]+$/.test(action)) {
          res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'Invalid editor action' }));
          return;
        }
        let targetWs = resolveActiveInstanceWorkspace();
        if (typeof body?.workspace === 'string' && body.workspace.trim()) {
          const absTarget = resolve(body.workspace.trim());
          const known = getKnownWorkspacesSet();
          if (!known.has(normalizeKnownWorkspacePath(absTarget))) {
            res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: `Forbidden: unknown workspace ${absTarget}` }));
            return;
          }
          mkdirSync(absTarget, { recursive: true });
          targetWs = realpathSync(absTarget);
        }
        const targetPort = await ensureWebBackendForWorkspace(targetWs);
        const stateSnapshot = readState();
        const reqSid = typeof body?.sessionId === 'string' ? body.sessionId.trim() : '';
        const payloadSid = typeof body?.payload?.sessionId === 'string' ? body.payload.sessionId.trim() : '';
        const trackedSid =
          activeEditorSessions.get(targetWs)?.sessionId ||
          stateSnapshot?.activeEditorSessions?.[targetWs]?.sessionId ||
          '';
        const effectiveSessionId = [reqSid, payloadSid, trackedSid].find(s => s && VALID_SESSION_ID_RE.test(s)) || 'qxqy-default-live-session';
        recordActiveSession(targetWs, effectiveSessionId, 'editor', targetPort);

        const upstreamPayload = {
          ...(body?.payload && typeof body.payload === 'object' ? body.payload : {}),
          sessionId: effectiveSessionId,
        };
        const upstreamRes = await forwardJsonPost(
          targetPort,
          `/editor/api/${encodeURIComponent(action)}`,
          upstreamPayload,
          Number(body?.timeoutMs) || 30000
        );
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(
          JSON.stringify({
            ok: upstreamRes.statusCode >= 200 && upstreamRes.statusCode < 300 && upstreamRes.data?.ok !== false,
            sessionId: effectiveSessionId,
            workspace: targetWs,
            webPort: targetPort,
            statusCode: upstreamRes.statusCode,
            data: upstreamRes.data,
          })
        );
      } catch (err) {
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
      }
      return;
    }

    // Reset & restart the beyond-simulator-web backend for the specified (or active) instance workspace
    if (req.method === 'POST' && reqPath === '/__qxqy_proxy_reset_instance') {
      if (req.headers['x-qxqy-token'] !== SIDECAR_CSRF_TOKEN) {
        res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: invalid x-qxqy-token' }));
        return;
      }
      try {
        const raw = await readRequestBody(req, 1024 * 1024);
        const body = raw.length > 0 ? JSON.parse(raw.toString('utf8')) : {};
        const result = await resetWebBackendForWorkspace(body?.workspace || null);
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
      } catch (err) {
        const status = err?.statusCode || 500;
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
      }
      return;
    }

    // Receive blob/data downloads intercepted from sandboxed MCP App iframe and persist to <activeWorkspace>/exports/
    if (req.method === 'POST' && reqPath === '/__qxqy_proxy_save_download') {
      const dlToken = req.headers['x-qxqy-token'];
      if (dlToken !== SIDECAR_DOWNLOAD_TOKEN && dlToken !== SIDECAR_CSRF_TOKEN) {
        res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: invalid x-qxqy-token' }));
        return;
      }
      try {
        const raw = await readRequestBody(req);
        const body = JSON.parse(raw.toString('utf8'));
        let safeName = basename(String(body?.filename || 'qxqy-export.bin'))
          .replace(/[\\/:*?"<>|]/g, '_')
          .trim();
        if (!safeName || safeName === '.' || safeName === '..') {
          safeName = 'qxqy-export.bin';
        }
        const dataBuf = Buffer.from(String(body?.base64 || ''), 'base64');
        const activeWs = resolveActiveInstanceWorkspace();
        const exportsDir = join(activeWs, 'exports');
        mkdirSync(exportsDir, { recursive: true });
        const savedPath = join(exportsDir, safeName);
        writeFileSync(savedPath, dataBuf);
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
          ok: true,
          savedPath,
          relPath: `exports/${safeName}`,
          bytes: dataBuf.length,
        }));
      } catch (err) {
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
      }
      return;
    }

    const isEditorHtmlReq = req.method === 'GET' && (reqPath === '/editor' || reqPath === '/editor/' || reqPath === '/editor/index.html');
    const isPlayHtmlReq = req.method === 'GET' && (reqPath === '/editor/play' || reqPath === '/editor/play/');
    const shouldInjectHtml = isEditorHtmlReq || isPlayHtmlReq;
    const shouldTransformAsset = req.method === 'GET' && modManager.needsAssetTransform(reqPath);

    const forwardOnce = async (retried) => {
      const activeWs = resolveActiveInstanceWorkspace();
      const targetPort = await ensureWebBackendForWorkspace(activeWs);
      if (isEditorHtmlReq || isPlayHtmlReq) {
        try {
          const u = new URL(req.url || '/', 'http://127.0.0.1');
          const qsSid = u.searchParams.get('sessionId');
          if (qsSid && VALID_SESSION_ID_RE.test(qsSid)) {
            recordActiveSession(activeWs, qsSid, isPlayHtmlReq ? 'play' : 'editor', targetPort);
          }
        } catch {}
      }
      const targetHost = `127.0.0.1:${targetPort}`;
      const outHeaders = { ...req.headers, host: targetHost };
      if (shouldInjectHtml || shouldTransformAsset) outHeaders['accept-encoding'] = 'identity';
      if (shouldTransformAsset) {
        delete outHeaders['if-none-match'];
        delete outHeaders['if-modified-since'];
      }
      if (outHeaders.origin) outHeaders.origin = `http://${targetHost}`;
      if (outHeaders.referer) outHeaders.referer = `http://${targetHost}/editor`;

      const isInterceptedAnnotationPost =
        req.method === 'POST' && (reqPath === '/editor/api/review' || reqPath === '/editor/api/video');
      let bufferedBody = null;
      if (isInterceptedAnnotationPost) {
        const limitBytes = reqPath === '/editor/api/video' ? 48 * 1024 * 1024 : 32 * 1024 * 1024;
        bufferedBody = await readRequestBody(req, limitBytes);
        outHeaders['content-length'] = String(bufferedBody.length);
        delete outHeaders['transfer-encoding'];
      }

      const upstreamReq = httpRequest(
        { host: '127.0.0.1', port: targetPort, method: req.method, path: req.url, headers: outHeaders },
        upstreamRes => {
          const cleanHeaders = { ...upstreamRes.headers };
          // Strip ALL frame-ancestors directives ('none', 'self', etc.) so Antigravity MCP App
          // can frame /editor AND /editor's nested /editor/play iframe without cross-origin blocks.
          if (typeof cleanHeaders['content-security-policy'] === 'string') {
            cleanHeaders['content-security-policy'] = cleanHeaders['content-security-policy']
              .replace(/;\s*frame-ancestors\s+[^;]+/gi, '')
              .replace(/frame-ancestors\s+[^;]+;?/gi, '');
          }
          delete cleanHeaders['x-frame-options'];

          if (isInterceptedAnnotationPost) {
            const respChunks = [];
            upstreamRes.on('data', c => respChunks.push(c));
            upstreamRes.on('end', () => {
              const respBuf = Buffer.concat(respChunks);
              const statusCode = upstreamRes.statusCode || 502;
              res.writeHead(statusCode, cleanHeaders);
              res.end(respBuf);
              if (statusCode >= 200 && statusCode < 300) {
                try {
                  const reqJson = bufferedBody && bufferedBody.length > 0 ? JSON.parse(bufferedBody.toString('utf8')) : {};
                  const respJson = respBuf.length > 0 ? JSON.parse(respBuf.toString('utf8')) : {};
                  if (respJson && respJson.ok !== false) {
                    const val = respJson.value && typeof respJson.value === 'object' ? respJson.value : {};
                    if (reqPath === '/editor/api/review' && (reqJson.action === 'submit' || reqJson.action === 'show')) {
                      recordLiveAnnotation({
                        workspace: activeWs,
                        kind: 'review',
                        op: reqJson.action,
                        reviewId: reqJson.reviewId || val.reviewId || '',
                        revision: val.revision ?? reqJson.revision ?? null,
                        count: Array.isArray(reqJson.annotations) ? reqJson.annotations.length : (val.count ?? null),
                        previewText: extractAnnotationPreview(reqJson.annotations),
                        sessionId: reqJson.sessionId || '',
                      });
                    } else if (reqPath === '/editor/api/video' && (reqJson.op === 'annotate' || reqJson.op === 'publish')) {
                      recordLiveAnnotation({
                        workspace: activeWs,
                        kind: 'video',
                        op: reqJson.op,
                        videoId: reqJson.videoId || val.videoId || '',
                        at: reqJson.at ?? null,
                        revision: val.revision ?? reqJson.revision ?? null,
                        count: Array.isArray(reqJson.annotations) ? reqJson.annotations.length : null,
                        previewText: extractAnnotationPreview(reqJson.annotations),
                        sessionId: reqJson.sessionId || '',
                      });
                    }
                  }
                } catch {}
              }
            });
            return;
          }

          const ct = String(cleanHeaders['content-type'] || '');
          if (shouldInjectHtml && ct.includes('text/html') && (upstreamRes.statusCode || 200) === 200) {
            const htmlChunks = [];
            upstreamRes.on('data', c => htmlChunks.push(c));
            upstreamRes.on('end', () => {
              let html = Buffer.concat(htmlChunks).toString('utf8');
              const sessionShimTag = '<script src="/__qxqy_session_shim.js"></script>';
              if (!html.includes('__qxqy_session_shim.js')) {
                html = html.includes('</head>')
                  ? html.replace('</head>', `${sessionShimTag}</head>`)
                  : `${sessionShimTag}${html}`;
              }
              if (isEditorHtmlReq) {
                const shimTag = '<script src="/__qxqy_download_shim.js"></script>';
                if (!html.includes('__qxqy_download_shim.js')) {
                  html = html.includes('</body>')
                    ? html.replace('</body>', `${shimTag}</body>`)
                    : `${html}${shimTag}`;
                }
              }
              const modTags = modManager.getClientScriptTags(isEditorHtmlReq ? 'editor' : 'play');
              if (modTags.length > 0) {
                const joinedTags = modTags.join('');
                html = html.includes('</body>')
                  ? html.replace('</body>', `${joinedTags}</body>`)
                  : `${html}${joinedTags}`;
              }
              const outBuf = Buffer.from(html, 'utf8');
              delete cleanHeaders['content-encoding'];
              delete cleanHeaders['transfer-encoding'];
              cleanHeaders['content-length'] = String(outBuf.length);
              res.writeHead(200, cleanHeaders);
              res.end(outBuf);
            });
            return;
          }

          if (shouldTransformAsset && (upstreamRes.statusCode || 200) === 200) {
            const assetChunks = [];
            upstreamRes.on('data', c => assetChunks.push(c));
            upstreamRes.on('end', () => {
              const rawCode = Buffer.concat(assetChunks).toString('utf8');
              const { code: patchedCode, appliedIds } = modManager.applyAssetMods(reqPath, rawCode, {
                contentType: ct,
              });
              const outBuf = Buffer.from(patchedCode, 'utf8');
              delete cleanHeaders['content-encoding'];
              delete cleanHeaders['transfer-encoding'];
              delete cleanHeaders['etag'];
              cleanHeaders['cache-control'] = 'no-store';
              cleanHeaders['x-qxqy-mods'] = appliedIds.join(', ') || 'none';
              cleanHeaders['content-length'] = String(outBuf.length);
              res.writeHead(200, cleanHeaders);
              res.end(outBuf);
            });
            return;
          }

          res.writeHead(upstreamRes.statusCode || 502, cleanHeaders);
          upstreamRes.pipe(res);
        }
      );
      upstreamReq.on('error', async err => {
        if (!retried && (req.method === 'GET' || req.method === 'HEAD') && !res.headersSent) {
          const dead = webInstances.get(activeWs);
          if (dead && dead.port === targetPort) {
            webInstances.delete(activeWs);
            try { await killWebProc(dead.proc); } catch {}
          }
          try {
            await forwardOnce(true);
            return;
          } catch {}
        }
        if (res.headersSent) return;
        if (shouldInjectHtml) {
          res.writeHead(503, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
          res.end(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="refresh" content="2"><title>千星模拟器启动中</title><style>body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#09090b;color:#e4e4e7;font:13px/1.6 system-ui,sans-serif}.box{max-width:460px;padding:18px 22px;border-radius:10px;background:#18181b;border:1px solid #3f3f46;text-align:center}code{color:#a5b4fc}</style></head><body><div class="box"><div style="font-size:15px;font-weight:600;margin-bottom:6px;">千星模拟器正在启动...</div><div style="opacity:.8;">页面将在 2 秒后自动重试连接。若持续失败请确认已安装 <code>npm i -g beyond-simulator-web</code>。</div><div style="margin-top:8px;font-size:11px;opacity:.55;">${String(err.message || err).replace(/[<>&]/g, '')}</div></div></body></html>`);
          return;
        }
        res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
        res.end(`beyond-simulator-web 正在启动或未安装（请运行 npm i -g beyond-simulator-web）：${err.message}`);
      });
      res.once('close', () => {
        if (!res.writableEnded) upstreamReq.destroy();
      });
      if (bufferedBody !== null) upstreamReq.end(bufferedBody);
      else req.pipe(upstreamReq);
    };

    try {
      await forwardOnce(false);
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
        res.end(String(err?.message || err));
      }
    }
  });
}

// 1. Fixed loopback proxy port (default 4173, for MCP App iframe & direct browser access)
const fixedPort = Number(process.env.QXQY_PROXY_PORT || 4173);
let ownsFixedPort = false;
const fixedServer = createProxyServer();
fixedServer.on('error', () => {}); // Yield silently if 4173 is already occupied
fixedServer.listen(fixedPort, '127.0.0.1', () => {
  ownsFixedPort = true;
  writeState(s => {
    s.proxyOrigin = `http://127.0.0.1:${fixedPort}`;
    s.proxyToken = SIDECAR_CSRF_TOKEN;
  });
});

// 2. Antigravity Sidecar managed port (for sidecar://beyond-simulator/web/)
const sidecarPort = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || 0);
if (sidecarPort > 0 && sidecarPort !== fixedPort) {
  const sidecarServer = createProxyServer();
  sidecarServer.on('error', err => {
    console.error('[qxqy-sidecar] sidecarServer error:', err?.message || err);
  });
  sidecarServer.listen(sidecarPort, '127.0.0.1', () => {
    // Only the process that owns fixedPort (4173) may publish proxyToken
    if (ownsFixedPort) {
      writeState(s => { s.proxyToken = SIDECAR_CSRF_TOKEN; });
    }
  });
}

setInterval(() => {
  const now = Date.now();
  let activeWs = '';
  try { activeWs = resolveActiveInstanceWorkspace(); } catch {}
  for (const [ws, record] of webInstances.entries()) {
    if (ws === activeWs) continue;
    if (now - (record.lastUsedAt || 0) > WEB_IDLE_TTL_MS) {
      webInstances.delete(ws);
      killWebProc(record.proc).catch(() => {});
    }
  }
}, 5 * 60 * 1000).unref();

function cleanup() {
  for (const { proc } of webInstances.values()) {
    if (!proc?.pid) continue;
    if (process.platform === 'win32') {
      try {
        execFileSync('taskkill.exe', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true, timeout: 3000 });
      } catch {}
    } else {
      try { proc.kill('SIGTERM'); } catch {}
    }
  }
  webInstances.clear();
}
process.once('SIGINT', () => { cleanup(); process.exit(0); });
process.once('SIGTERM', () => { cleanup(); process.exit(0); });

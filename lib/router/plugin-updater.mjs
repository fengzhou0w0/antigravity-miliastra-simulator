// SPDX-License-Identifier: GPL-3.0-or-later
// Self-update checker, GitHub pull/installer, and graceful restart helper for antigravity-miliastra-simulator

import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { compareSemver } from '../runtime-lock.mjs';

const execFileAsync = promisify(execFile);

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PLUGIN_ROOT = resolve(__dirname, '..', '..');

export const PLUGIN_GITHUB_URL = 'https://github.com/fengzhou0w0/antigravity-miliastra-simulator';
export const PLUGIN_GITHUB_GIT_URL = `${PLUGIN_GITHUB_URL}.git`;
export const PLUGIN_API_CONTENTS_URL = 'https://api.github.com/repos/fengzhou0w0/antigravity-miliastra-simulator/contents';
export const PLUGIN_RAW_BASE_URL = 'https://raw.githubusercontent.com/fengzhou0w0/antigravity-miliastra-simulator/main';

let updateInFlight = null;

function readJsonIfExists(filePath) {
  try {
    if (!existsSync(filePath)) return null;
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export function getLocalPluginMeta(pluginRoot = DEFAULT_PLUGIN_ROOT) {
  const pkg = readJsonIfExists(join(pluginRoot, 'package.json'));
  const lock = readJsonIfExists(join(pluginRoot, 'RUNTIME_LOCK.json'));
  return {
    version: String(pkg?.version || '0.0.0'),
    runtimePackages: {
      mcp: String(lock?.packages?.['beyond-simulator-mcp']?.version || ''),
      web: String(lock?.packages?.['beyond-simulator-web']?.version || ''),
    },
    githubUrl: PLUGIN_GITHUB_URL,
  };
}

async function fetchJsonWithTimeout(url, timeoutMs = 6000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: {
        accept: url.includes('api.github.com') ? 'application/vnd.github.raw+json' : 'application/json',
        'cache-control': 'no-cache',
        'user-agent': 'antigravity-miliastra-simulator-updater',
      },
      signal: ctrl.signal,
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} fetching ${url}`);
    }
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRepoJson(fileName, timeoutMs, fetchJson) {
  // Prefer GitHub Contents API (60s cache) over raw.githubusercontent.com (300s CDN cache),
  // falling back to raw URL with cache-busting query if API rate-limits or fails.
  try {
    return await fetchJson(`${PLUGIN_API_CONTENTS_URL}/${fileName}?ref=main`, timeoutMs);
  } catch {
    return await fetchJson(`${PLUGIN_RAW_BASE_URL}/${fileName}?t=${Date.now()}`, timeoutMs);
  }
}

export async function checkPluginUpdate({
  pluginRoot = DEFAULT_PLUGIN_ROOT,
  timeoutMs = 6000,
  fetchJson = fetchJsonWithTimeout,
} = {}) {
  const local = getLocalPluginMeta(pluginRoot);
  const checkedAt = new Date().toISOString();
  try {
    const [remotePkg, remoteLock] = await Promise.all([
      fetchRepoJson('package.json', timeoutMs, fetchJson),
      fetchRepoJson('RUNTIME_LOCK.json', timeoutMs, fetchJson).catch(() => null),
    ]);
    const latestVersion = String(remotePkg?.version || '');
    if (!latestVersion) {
      throw new Error('远端 package.json 缺少 version 字段');
    }
    const cmp = compareSemver(latestVersion, local.version);
    const remoteRuntime = {
      mcp: String(remoteLock?.packages?.['beyond-simulator-mcp']?.version || ''),
      web: String(remoteLock?.packages?.['beyond-simulator-web']?.version || ''),
    };
    const runtimeChanged = Boolean(
      (remoteRuntime.mcp && remoteRuntime.mcp !== local.runtimePackages.mcp) ||
      (remoteRuntime.web && remoteRuntime.web !== local.runtimePackages.web)
    );
    return {
      ok: true,
      githubUrl: PLUGIN_GITHUB_URL,
      currentVersion: local.version,
      latestVersion,
      updateAvailable: cmp > 0 || runtimeChanged,
      versionAhead: cmp > 0,
      runtimeChanged,
      localRuntimePackages: local.runtimePackages,
      remoteRuntimePackages: remoteRuntime,
      checkedAt,
    };
  } catch (err) {
    return {
      ok: false,
      githubUrl: PLUGIN_GITHUB_URL,
      currentVersion: local.version,
      latestVersion: null,
      updateAvailable: false,
      runtimeChanged: false,
      localRuntimePackages: local.runtimePackages,
      remoteRuntimePackages: null,
      checkedAt,
      error: String(err?.message || err),
    };
  }
}

export async function triggerAntigravityMcpRefresh({
  lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS || 'localhost:5387',
  csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN || '',
  serverName = 'miliastra-simulator_miliastra-simulator',
  timeoutMs = 5000,
} = {}) {
  if (!csrfToken) {
    return { ok: false, skipped: true, reason: 'missing_csrf_token' };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(`http://${lsAddress}/exa.language_server_pb.LanguageServerService/RefreshMcpServers`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-codeium-csrf-token': csrfToken,
      },
      body: JSON.stringify({ serverName }),
      signal: ctrl.signal,
    });
    return { ok: resp.ok, status: resp.status };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

export function schedulePluginRestart({
  delayMs = 500,
  onRestart = null,
} = {}) {
  const timer = setTimeout(async () => {
    try {
      await triggerAntigravityMcpRefresh();
    } catch {}
    if (typeof onRestart === 'function') {
      try {
        await onRestart();
      } catch {}
    }
  }, Math.max(100, Number(delayMs) || 500));
  if (typeof timer.unref === 'function') timer.unref();
}

export async function runPluginUpdate({
  pluginRoot = DEFAULT_PLUGIN_ROOT,
  targetDir = process.env.QXQY_PLUGIN_INSTALL_DIR || DEFAULT_PLUGIN_ROOT,
  forceFull = false,
  skipToolbox = true,
  onRestart = null,
} = {}) {
  if (updateInFlight) {
    return updateInFlight;
  }

  updateInFlight = (async () => {
    const localBefore = getLocalPluginMeta(pluginRoot);
    const tmpBase = mkdtempSync(join(tmpdir(), 'qxqy-plugin-update-'));
    const cloneDir = join(tmpBase, 'repo');
    try {
      // 1. Shallow-clone latest main from GitHub so local dev workspaces are never clobbered
      await execFileAsync('git', ['clone', '--depth', '1', PLUGIN_GITHUB_GIT_URL, cloneDir], {
        timeout: 120_000,
        windowsHide: true,
      });

      const remoteMeta = getLocalPluginMeta(cloneDir);
      const runtimeChanged = Boolean(
        forceFull ||
        (remoteMeta.runtimePackages.mcp && remoteMeta.runtimePackages.mcp !== localBefore.runtimePackages.mcp) ||
        (remoteMeta.runtimePackages.web && remoteMeta.runtimePackages.web !== localBefore.runtimePackages.web)
      );

      // 2. Run platform installer into target plugin directory
      if (process.platform === 'win32') {
        const psArgs = [
          '-NoProfile',
          '-ExecutionPolicy', 'Bypass',
          '-File', join(cloneDir, 'scripts', 'install.ps1'),
          '-TargetDir', targetDir,
        ];
        if (!runtimeChanged) {
          psArgs.push('-SkipNpmInstall', '-SkipUpstreamSync');
        }
        if (skipToolbox) {
          psArgs.push('-SkipToolbox');
        }
        await execFileAsync('pwsh', psArgs, {
          cwd: cloneDir,
          timeout: 240_000,
          windowsHide: true,
        });
      } else {
        const env = { ...process.env };
        if (!runtimeChanged) {
          env.SKIP_NPM_INSTALL = '1';
          env.SKIP_UPSTREAM_SYNC = '1';
        }
        if (skipToolbox) {
          env.SKIP_TOOLBOX = '1';
        }
        env.TARGET_DIR = targetDir;
        await execFileAsync('bash', [join(cloneDir, 'scripts', 'install.sh'), targetDir], {
          cwd: cloneDir,
          env,
          timeout: 240_000,
        });
      }

      const { stdout: commitShaRaw } = await execFileAsync('git', ['rev-parse', '--short', 'HEAD'], {
        cwd: cloneDir,
        timeout: 10_000,
        windowsHide: true,
      });
      const commitSha = String(commitShaRaw || '').trim();

      // 3. Schedule delayed restart so the response reaches the UI cleanly first
      schedulePluginRestart({ delayMs: 600, onRestart });

      return {
        ok: true,
        updated: true,
        githubUrl: PLUGIN_GITHUB_URL,
        previousVersion: localBefore.version,
        newVersion: remoteMeta.version,
        commit: commitSha,
        runtimeChanged,
        localRuntimePackages: localBefore.runtimePackages,
        remoteRuntimePackages: remoteMeta.runtimePackages,
        restarting: true,
        updatedAt: new Date().toISOString(),
      };
    } catch (err) {
      return {
        ok: false,
        updated: false,
        githubUrl: PLUGIN_GITHUB_URL,
        previousVersion: localBefore.version,
        error: String(err?.stderr || err?.message || err).trim(),
      };
    } finally {
      try {
        rmSync(tmpBase, { recursive: true, force: true });
      } catch {}
      updateInFlight = null;
    }
  })();

  return updateInFlight;
}

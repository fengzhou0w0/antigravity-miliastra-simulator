// SPDX-License-Identifier: GPL-3.0-or-later
// Runtime version lock & compatibility checker for beyond-simulator-mcp / beyond-simulator-web
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = resolve(__dirname, '..');

let cachedNpmGlobalRoot;

export function parseSemver(ver) {
  if (typeof ver !== 'string') return null;
  const m = ver.trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] || '',
    raw: `${m[1]}.${m[2]}.${m[3]}${m[4] ? `-${m[4]}` : ''}`,
  };
}

export function compareSemver(a, b) {
  const pa = typeof a === 'string' ? parseSemver(a) : a;
  const pb = typeof b === 'string' ? parseSemver(b) : b;
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  if (pa.prerelease && !pb.prerelease) return -1;
  if (!pa.prerelease && pb.prerelease) return 1;
  return pa.prerelease.localeCompare(pb.prerelease);
}

/**
 * Evaluates a space-separated comparator range like ">=0.7.0 <0.8.0" or "==0.7.2".
 */
export function satisfiesRange(version, range) {
  const parsed = parseSemver(version);
  if (!parsed) return false;
  if (!range || typeof range !== 'string' || range.trim() === '*') return true;
  const tokens = range.trim().split(/\s+/);
  for (const token of tokens) {
    const m = token.match(/^(>=|<=|>|<|==|=)?(.+)$/);
    if (!m) return false;
    const op = m[1] || '=';
    const target = parseSemver(m[2]);
    if (!target) return false;
    const cmp = compareSemver(parsed, target);
    if (op === '>=' && cmp < 0) return false;
    if (op === '<=' && cmp > 0) return false;
    if (op === '>' && cmp <= 0) return false;
    if (op === '<' && cmp >= 0) return false;
    if ((op === '=' || op === '==') && cmp !== 0) return false;
  }
  return true;
}

export function loadRuntimeLock(repoRoot = DEFAULT_REPO_ROOT) {
  const lockPath = join(repoRoot, 'RUNTIME_LOCK.json');
  if (!existsSync(lockPath)) {
    return null;
  }
  return JSON.parse(readFileSync(lockPath, 'utf8'));
}

export function getNpmGlobalRoot() {
  if (cachedNpmGlobalRoot !== undefined) return cachedNpmGlobalRoot;
  if (process.env.QXQY_NPM_GLOBAL_ROOT) {
    cachedNpmGlobalRoot = process.env.QXQY_NPM_GLOBAL_ROOT;
    return cachedNpmGlobalRoot;
  }
  try {
    const out = process.platform === 'win32'
      ? execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm root -g'], {
          encoding: 'utf8',
          timeout: 5000,
          windowsHide: true,
        })
      : execFileSync('npm', ['root', '-g'], {
          encoding: 'utf8',
          timeout: 5000,
          windowsHide: true,
        });
    cachedNpmGlobalRoot = out.trim() || null;
  } catch {
    cachedNpmGlobalRoot = null;
  }
  return cachedNpmGlobalRoot;
}

export function detectInstalledPackageVersion(pkgName, { globalRoot = getNpmGlobalRoot(), searchDirs = [] } = {}) {
  const dirs = [...searchDirs];
  if (globalRoot) dirs.push(globalRoot);
  if (process.env.APPDATA) {
    dirs.push(join(process.env.APPDATA, 'npm', 'node_modules'));
  }
  for (const base of dirs) {
    if (!base) continue;
    const pkgPath = join(base, pkgName, 'package.json');
    if (existsSync(pkgPath)) {
      try {
        const parsed = JSON.parse(readFileSync(pkgPath, 'utf8'));
        if (parsed?.version) {
          return { version: String(parsed.version), path: pkgPath };
        }
      } catch {}
    }
  }
  return { version: null, path: null };
}

export function checkRuntimeCompatibility(repoRoot = DEFAULT_REPO_ROOT, options = {}) {
  const lock = options.lock ?? loadRuntimeLock(repoRoot);
  if (!lock || !lock.packages || typeof lock.packages !== 'object') {
    return {
      ok: true,
      lockMissing: true,
      packages: {},
      warnings: ['RUNTIME_LOCK.json 未找到，已跳过上游运行时版本兼容性检查。'],
      installCommand: '',
    };
  }

  const packages = {};
  const warnings = [];
  const specs = [];
  let ok = true;

  for (const [pkgName, spec] of Object.entries(lock.packages)) {
    const lockedVersion = String(spec?.version || '');
    const compatibleRange = String(spec?.compatibleRange || `=${lockedVersion}`);
    specs.push(`${pkgName}@${lockedVersion}`);

    const overrideInstalled = options.installedVersions?.[pkgName];
    const detected = overrideInstalled !== undefined
      ? { version: overrideInstalled, path: null }
      : detectInstalledPackageVersion(pkgName, options);

    const installedVersion = detected.version;
    let status = 'exact';
    let compatible = true;

    if (!installedVersion) {
      status = 'missing';
      compatible = false;
      ok = false;
      warnings.push(
        `运行时依赖 ${pkgName} 未安装（锁定版本 ${lockedVersion}，兼容区间 ${compatibleRange}）。`
      );
    } else if (installedVersion === lockedVersion) {
      status = 'exact';
      compatible = true;
    } else if (satisfiesRange(installedVersion, compatibleRange)) {
      status = 'compatible-drift';
      compatible = true;
      warnings.push(
        `运行时依赖 ${pkgName} 当前为 ${installedVersion}（锁定版本 ${lockedVersion}，仍在兼容区间 ${compatibleRange} 内）。`
      );
    } else {
      status = 'mismatch';
      compatible = false;
      ok = false;
      warnings.push(
        `运行时依赖 ${pkgName} 版本不兼容：当前 ${installedVersion}，要求 ${compatibleRange}（推荐锁定版本 ${lockedVersion}）。`
      );
    }

    packages[pkgName] = {
      lockedVersion,
      compatibleRange,
      installedVersion,
      packagePath: detected.path,
      status,
      compatible,
    };
  }

  const installCommand = specs.length > 0 ? `npm install -g ${specs.join(' ')}` : '';
  return {
    ok,
    lockMissing: false,
    lockedAt: lock.lockedAt || null,
    packages,
    warnings,
    installCommand,
  };
}

// CLI entrypoint:
//   node lib/runtime-lock.mjs --specs   -> outputs "beyond-simulator-mcp@1.1.0 beyond-simulator-web@1.1.0"
//   node lib/runtime-lock.mjs --check   -> prints human-readable compatibility check (exit 0 with warnings, --strict exits 1 on mismatch)
const isDirectCli = Boolean(
  process.argv[1] &&
  (process.platform === 'win32'
    ? resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
    : resolve(process.argv[1]) === fileURLToPath(import.meta.url))
);
if (isDirectCli) {
  const args = new Set(process.argv.slice(2));
  if (args.has('--specs')) {
    const lock = loadRuntimeLock();
    const specs = Object.entries(lock?.packages || {}).map(([k, v]) => `${k}@${v.version}`);
    process.stdout.write(specs.join(' ') + '\n');
    process.exit(0);
  }
  const report = checkRuntimeCompatibility();
  if (args.has('--json')) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    for (const [name, info] of Object.entries(report.packages)) {
      console.log(`  - ${name}: installed=${info.installedVersion || 'MISSING'}, locked=${info.lockedVersion}, range=${info.compatibleRange} [${info.status}]`);
    }
    for (const w of report.warnings) {
      console.warn(`  [WARN] ${w}`);
    }
    if (!report.ok && report.installCommand) {
      console.warn(`  Suggested fix: ${report.installCommand}`);
    }
  }
  if (args.has('--strict') && !report.ok) {
    process.exit(1);
  }
}

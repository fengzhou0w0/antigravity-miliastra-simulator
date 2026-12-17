// SPDX-License-Identifier: GPL-3.0-or-later
// Static Lua auditor for serverGet / serverSend (and game.* custom variable / signal APIs)
// against a .gil archive's read-only server context.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseGil } from './gil.mjs';
import { extractGilReadonlyContext } from './readonly-context.mjs';

/**
 * Strip Lua line comments (-- ...) and block comments (--[[ ... ]], --[=[ ... ]=])
 * while preserving exact newline positions so line/column numbers stay accurate.
 */
export function stripLuaCommentsPreserveLines(source) {
  const text = String(source || '');
  const out = [];
  let i = 0;
  const n = text.length;

  while (i < n) {
    const ch = text[i];

    // Quoted strings: copy verbatim so "--" inside strings is not treated as a comment
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out.push(ch);
      i++;
      while (i < n) {
        const c = text[i];
        out.push(c);
        i++;
        if (c === '\\' && i < n) {
          out.push(text[i]);
          i++;
        } else if (c === quote) {
          break;
        }
      }
      continue;
    }

    // Long string literal [[ ... ]] or [=[ ... ]=]
    if (ch === '[') {
      const longStart = text.slice(i).match(/^\[(=*)\[/);
      if (longStart) {
        const eq = longStart[1];
        const closeToken = `]${eq}]`;
        const closeIdx = text.indexOf(closeToken, i + longStart[0].length);
        const endIdx = closeIdx >= 0 ? closeIdx + closeToken.length : n;
        out.push(text.slice(i, endIdx));
        i = endIdx;
        continue;
      }
    }

    // Comment start --
    if (ch === '-' && text[i + 1] === '-') {
      const longComment = text.slice(i + 2).match(/^\[(=*)\[/);
      if (longComment) {
        const eq = longComment[1];
        const closeToken = `]${eq}]`;
        const closeIdx = text.indexOf(closeToken, i + 2 + longComment[0].length);
        const endIdx = closeIdx >= 0 ? closeIdx + closeToken.length : n;
        const segment = text.slice(i, endIdx);
        out.push(segment.replace(/[^\r\n]/g, ' '));
        i = endIdx;
        continue;
      }
      // Single-line comment until newline
      const nlIdx = text.indexOf('\n', i);
      const endIdx = nlIdx >= 0 ? nlIdx : n;
      out.push(' '.repeat(endIdx - i));
      i = endIdx;
      continue;
    }

    out.push(ch);
    i++;
  }

  return out.join('');
}

function indexToLineCol(text, offset) {
  let line = 1;
  let lastNl = -1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === '\n') {
      line++;
      lastNl = i;
    }
  }
  return { line, column: offset - lastNl };
}

function unescapeLuaString(raw) {
  return raw.replace(/\\(['"\\nrt])/g, (_, ch) => {
    if (ch === 'n') return '\n';
    if (ch === 'r') return '\r';
    if (ch === 't') return '\t';
    return ch;
  });
}

function levenshtein(a, b) {
  const la = a.length;
  const lb = b.length;
  if (la === 0) return lb;
  if (lb === 0) return la;
  const dp = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) dp[j] = j;
  for (let i = 1; i <= la; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= lb; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[lb];
}

function suggestClosestNames(target, candidates, limit = 3) {
  if (!candidates || candidates.length === 0) return [];
  const lowerTarget = target.toLowerCase();
  const maxDist = Math.max(2, Math.min(4, Math.ceil(target.length * 0.45)));
  const scored = [];
  for (const cand of candidates) {
    const lowerCand = cand.toLowerCase();
    const dist = levenshtein(lowerTarget, lowerCand);
    const containsBonus = lowerCand.includes(lowerTarget) || lowerTarget.includes(lowerCand) ? -1 : 0;
    if (dist <= maxDist || containsBonus < 0) {
      scored.push({ name: cand, score: dist + containsBonus, dist });
    }
  }
  scored.sort((x, y) => x.score - y.score || x.dist - y.dist || x.name.localeCompare(y.name));
  return scored.slice(0, limit).map(s => s.name);
}

const CALL_PATTERNS = [
  // Direct simulator / bridge helpers
  {
    kind: 'variable',
    callName: 'serverGet',
    regex: /\bserverGet\s*\(\s*([^)]*?)\)/g,
    argMode: 'first',
  },
  {
    kind: 'signal',
    callName: 'serverSend',
    regex: /\bserverSend\s*\(\s*([^)]*?)\)/g,
    argMode: 'first',
  },
  // Common game.* custom variable & signal helpers
  {
    kind: 'variable',
    callName: 'GetCustomVariable',
    regex: /\b(?:game\s*[.:]\s*)?(?:GetCustomVariable|GetServerCustomVariable|GetStageCustomVariable|GetPlayerCustomVariable)\s*\(\s*([^)]*?)\)/g,
    argMode: 'firstOrSecondString',
  },
  {
    kind: 'signal',
    callName: 'SendSignal',
    regex: /\b(?:game\s*[.:]\s*)?(?:SendSignal|SendServerSignal|BroadcastSignal|ListenSignal|RegisterSignal)\s*\(\s*([^)]*?)\)/g,
    argMode: 'first',
  },
];

function parseStringLiteralArg(argListText, argMode) {
  const trimmed = argListText.trim();
  if (!trimmed) return { literal: null, dynamicExpr: '' };

  const firstLit = trimmed.match(/^(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/);
  if (firstLit) {
    const raw = firstLit[1] !== undefined ? firstLit[1] : firstLit[2];
    return { literal: unescapeLuaString(raw), dynamicExpr: null };
  }

  if (argMode === 'firstOrSecondString') {
    const secondLit = trimmed.match(/^[^,]+,\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/);
    if (secondLit) {
      const raw = secondLit[1] !== undefined ? secondLit[1] : secondLit[2];
      return { literal: unescapeLuaString(raw), dynamicExpr: null };
    }
  }

  return { literal: null, dynamicExpr: trimmed.slice(0, 80) };
}

/**
 * Extract all static and dynamic server variable/signal references from a single Lua file.
 */
export function extractLuaServerRefs(source, fileLabel = '<inline>') {
  const cleaned = stripLuaCommentsPreserveLines(source);
  const refs = [];
  const dynamicRefs = [];

  for (const pat of CALL_PATTERNS) {
    const re = new RegExp(pat.regex.source, pat.regex.flags);
    let m;
    while ((m = re.exec(cleaned)) !== null) {
      const pos = indexToLineCol(cleaned, m.index);
      const argText = m[1] || '';
      const parsed = parseStringLiteralArg(argText, pat.argMode);
      if (parsed.literal !== null) {
        refs.push({
          kind: pat.kind,
          callName: pat.callName,
          name: parsed.literal,
          file: fileLabel,
          line: pos.line,
          column: pos.column,
        });
      } else if (parsed.dynamicExpr) {
        dynamicRefs.push({
          kind: pat.kind,
          callName: pat.callName,
          expression: parsed.dynamicExpr,
          file: fileLabel,
          line: pos.line,
          column: pos.column,
        });
      }
    }
  }

  refs.sort((a, b) => a.line - b.line || a.column - b.column);
  dynamicRefs.sort((a, b) => a.line - b.line || a.column - b.column);
  return { refs, dynamicRefs };
}

/**
 * Audit a collection of Lua scripts against a read-only .gil context.
 * @param {Array<{ path?: string, relPath?: string, name?: string, source: string }>} luaItems
 * @param {object} readonlyContext Output of extractGilReadonlyContext(...)
 */
export function auditLuaAgainstReadonlyContext(luaItems, readonlyContext) {
  const knownVarNames = readonlyContext?.customVariables?.uniqueNames || [];
  const knownSignalNames = readonlyContext?.signals?.uniqueNames || [];
  const varSet = new Set(knownVarNames);
  const signalSet = new Set(knownSignalNames);

  const allRefs = [];
  const dynamicReferences = [];
  const issues = [];
  const matchedVariables = new Set();
  const matchedSignals = new Set();

  for (const item of luaItems || []) {
    const label = item?.relPath || item?.path || item?.name || '<inline>';
    const source = String(item?.source ?? '');
    const { refs, dynamicRefs } = extractLuaServerRefs(source, label);
    allRefs.push(...refs);
    dynamicReferences.push(...dynamicRefs);

    for (const ref of refs) {
      if (ref.kind === 'variable') {
        if (varSet.has(ref.name)) {
          matchedVariables.add(ref.name);
        } else {
          const suggestions = suggestClosestNames(ref.name, knownVarNames);
          issues.push({
            severity: 'error',
            code: 'UNKNOWN_SERVER_VARIABLE',
            kind: 'variable',
            callName: ref.callName,
            name: ref.name,
            file: ref.file,
            line: ref.line,
            column: ref.column,
            suggestions,
            message: suggestions.length > 0
              ? `未在目标 .gil 服务端自定义变量中找到 "${ref.name}"（可能拼写有误，最接近：${suggestions.join(' / ')}）`
              : `未在目标 .gil 服务端自定义变量中找到 "${ref.name}"`,
          });
        }
      } else if (ref.kind === 'signal') {
        if (signalSet.has(ref.name)) {
          matchedSignals.add(ref.name);
        } else {
          const suggestions = suggestClosestNames(ref.name, knownSignalNames);
          issues.push({
            severity: 'error',
            code: 'UNKNOWN_SERVER_SIGNAL',
            kind: 'signal',
            callName: ref.callName,
            name: ref.name,
            file: ref.file,
            line: ref.line,
            column: ref.column,
            suggestions,
            message: suggestions.length > 0
              ? `未在目标 .gil 服务端信号表中找到 "${ref.name}"（可能拼写有误，最接近：${suggestions.join(' / ')}）`
              : `未在目标 .gil 服务端信号表中找到 "${ref.name}"`,
          });
        }
      }
    }
  }

  return {
    ok: issues.length === 0,
    summary: {
      filesScanned: (luaItems || []).length,
      totalStaticReferences: allRefs.length,
      variableReferences: allRefs.filter(r => r.kind === 'variable').length,
      signalReferences: allRefs.filter(r => r.kind === 'signal').length,
      dynamicReferenceCount: dynamicReferences.length,
      issueCount: issues.length,
      knownVariableCount: knownVarNames.length,
      knownSignalCount: knownSignalNames.length,
      matchedVariables: [...matchedVariables].sort(),
      matchedSignals: [...matchedSignals].sort(),
    },
    issues,
    dynamicReferences,
    references: allRefs,
  };
}

function collectLuaFilesFromDir(dirPath, rootBase = dirPath) {
  const out = [];
  if (!existsSync(dirPath)) return out;
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const full = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', '.git', 'dist', 'build'].includes(entry.name)) continue;
      out.push(...collectLuaFilesFromDir(full, rootBase));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.lua')) {
      out.push({
        path: relative(rootBase, full).replaceAll('\\', '/'),
        source: readFileSync(full, 'utf8'),
      });
    }
  }
  return out;
}

/**
 * High-level helper: audit Lua scripts (from .gil embedded scripts, a .save.json,
 * a lua directory, or explicit inline script objects) against a target .gil's read-only context.
 */
export function auditGilLuaReferences(gilInput, options = {}) {
  const {
    savePath = null,
    luaDir = null,
    scripts = null,
    includeGilEmbeddedScripts = !savePath && !luaDir && !scripts,
  } = options;

  const gilBuf = typeof gilInput === 'string' ? readFileSync(resolve(gilInput)) : gilInput;
  const readonlyContext = extractGilReadonlyContext(gilBuf);
  const luaItems = [];

  if (includeGilEmbeddedScripts) {
    const parsed = parseGil(gilBuf);
    for (const s of parsed.scripts || []) {
      luaItems.push({
        path: s.relPath || s.displayName || `script_${s.id}.lua`,
        source: s.source || '',
      });
    }
  }

  if (savePath && existsSync(savePath)) {
    const save = JSON.parse(readFileSync(savePath, 'utf8'));
    const saveScripts = Array.isArray(save?.assets?.scripts)
      ? save.assets.scripts
      : (Array.isArray(save?.scripts) ? save.scripts : []);
    for (const s of saveScripts) {
      if (typeof s?.source === 'string') {
        luaItems.push({
          path: s.path || s.name || s.id || 'save-script.lua',
          source: s.source,
        });
      }
    }
  }

  if (luaDir && existsSync(luaDir) && statSync(luaDir).isDirectory()) {
    luaItems.push(...collectLuaFilesFromDir(luaDir));
  }

  if (Array.isArray(scripts)) {
    for (const s of scripts) {
      if (s && typeof s.source === 'string') {
        luaItems.push({
          path: s.path || s.relPath || s.name || '<inline>',
          source: s.source,
        });
      }
    }
  }

  const audit = auditLuaAgainstReadonlyContext(luaItems, readonlyContext);
  return {
    levelName: readonlyContext.levelName,
    stageId: readonlyContext.stageId,
    readonlyContextSummary: {
      customVariables: readonlyContext.customVariables.uniqueNames.length,
      signals: readonlyContext.signals.uniqueNames.length,
    },
    ...audit,
  };
}

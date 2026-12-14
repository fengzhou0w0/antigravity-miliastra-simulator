// SPDX-License-Identifier: GPL-3.0-or-later
// Semantic Lua GUID calibrator & structured remap ledger for .gil UI injection.

const GIL_GUID_MIN = 0x40000000;
const GIL_GUID_MAX = 0x403fffff;

export const GUID_REMAP_LEDGER_SCHEMA_VERSION = 1;

const RUNTIME_ID_HINT_RE =
  /\b(?:instance_?id|inst_?id|runtime_?id|entity_?id|player_?id|actor_?id|unit_?id|obj_?id|target_?inst|spawned_?id|created_?id)\b|\bself\.id\b/i;

const TEMPLATE_API_HINT_RE =
  /\b(?:InstantiateClientUIControl|CreateClientUIControl|GetClientUIControl|GetUIControl|FindClientUIControl|SetTemplate|GetTemplate|InstantiateTemplate|CreateFromTemplate|MountScript|AttachScript)\b/;

const TEMPLATE_CONST_HINT_RE =
  /\b[A-Za-z_][A-Za-z0-9_]*(?:TEMPLATE|TPL|PREFAB|GUID|INDEX|WIDGET|CTRL|CONTROL|PANEL|ITEM|CARD|BTN|BUTTON|SCRIPT|ROOT|NODE|CELL|SLOT|POPUP|HUD|DIALOG|MODAL|VIEW|LIST|GRID|ICON|BAR)[A-Za-z0-9_]*\b|\bUI_[A-Za-z0-9_]+\b/i;

function normalizeRemapMap(remapInput) {
  const map = new Map();
  if (!remapInput) return map;
  const entries = remapInput instanceof Map ? remapInput.entries() : Object.entries(remapInput);
  for (const [k, v] of entries) {
    const oldId = Number(k);
    const newId = Number(v);
    if (
      Number.isSafeInteger(oldId) &&
      Number.isSafeInteger(newId) &&
      oldId !== newId &&
      oldId >= GIL_GUID_MIN &&
      oldId <= GIL_GUID_MAX
    ) {
      map.set(oldId, newId);
    }
  }
  return map;
}

/**
 * Build a structured GUID remap ledger consistent with beyond-simulator's
 * controlGuidChanges semantics, covering both remapped UI widgets/templates and scripts.
 */
export function buildGuidRemapLedger({
  widgetChanges = [],
  scriptChanges = [],
  sourceGilPath = null,
  targetGilPath = null,
  giaSource = null,
  mode = null,
} = {}) {
  const normalizedControls = [];
  for (const item of widgetChanges) {
    const oldGuid = Number(item.oldGuid ?? item.oldId);
    const newGuid = Number(item.newGuid ?? item.newId);
    if (!Number.isSafeInteger(oldGuid) || !Number.isSafeInteger(newGuid) || oldGuid === newGuid) {
      continue;
    }
    normalizedControls.push({
      controlName: item.controlName || item.name || `#${oldGuid}`,
      role: item.role || 'child',
      kind: item.kind || null,
      isTemplate: Boolean(item.isTemplate || item.role === 'client-template'),
      oldGuid,
      newGuid,
    });
  }

  const normalizedScripts = [];
  for (const item of scriptChanges) {
    const oldGuid = Number(item.oldGuid ?? item.oldId);
    const newGuid = Number(item.newGuid ?? item.newId);
    if (!Number.isSafeInteger(oldGuid) || !Number.isSafeInteger(newGuid) || oldGuid === newGuid) {
      continue;
    }
    normalizedScripts.push({
      relPath: item.relPath || null,
      oldGuid,
      newGuid,
    });
  }

  return {
    schemaVersion: GUID_REMAP_LEDGER_SCHEMA_VERSION,
    format: 'qxqy-gil-guid-remap-ledger',
    createdAt: new Date().toISOString(),
    mode,
    sourceGilPath,
    targetGilPath,
    giaSource,
    hasRemaps: normalizedControls.length > 0 || normalizedScripts.length > 0,
    controlChangeCount: normalizedControls.length,
    scriptChangeCount: normalizedScripts.length,
    controlChanges: normalizedControls,
    scriptChanges: normalizedScripts,
  };
}

/**
 * Compute byte/char offsets of Lua code tokens, skipping comments (-- / --[[ ]])
 * and string literals ('...', "...", [[...]]).
 * Returns numeric integer literal tokens with their [start, end, line, col, text].
 */
function tokenizeLuaIntegerLiterals(source) {
  const tokens = [];
  const len = source.length;
  let i = 0;
  let line = 1;
  let lineStart = 0;

  const matchLongBracket = pos => {
    if (source[pos] !== '[') return -1;
    let j = pos + 1;
    while (j < len && source[j] === '=') j++;
    return source[j] === '[' ? j - pos - 1 : -1;
  };

  const skipLongBracket = (pos, eqCount) => {
    const closeSeq = `]${'='.repeat(eqCount)}]`;
    const endIdx = source.indexOf(closeSeq, pos);
    const stopAt = endIdx >= 0 ? endIdx + closeSeq.length : len;
    while (i < stopAt) {
      if (source[i] === '\n') {
        line++;
        lineStart = i + 1;
      }
      i++;
    }
  };

  while (i < len) {
    const ch = source[i];

    if (ch === '\n') {
      i++;
      line++;
      lineStart = i;
      continue;
    }

    // Comments: -- or --[=[ ... ]=]
    if (ch === '-' && source[i + 1] === '-') {
      const eqCount = matchLongBracket(i + 2);
      if (eqCount >= 0) {
        i += 2 + eqCount + 2;
        skipLongBracket(i, eqCount);
      } else {
        while (i < len && source[i] !== '\n') i++;
      }
      continue;
    }

    // Long string literal: [=[ ... ]=]
    if (ch === '[') {
      const eqCount = matchLongBracket(i);
      if (eqCount >= 0) {
        i += eqCount + 2;
        skipLongBracket(i, eqCount);
        continue;
      }
    }

    // Quoted strings: '...' or "..."
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      while (i < len) {
        if (source[i] === '\\') {
          if (source[i + 1] === '\n') {
            line++;
            lineStart = i + 2;
          }
          i += 2;
          continue;
        }
        if (source[i] === '\n') {
          line++;
          lineStart = i + 1;
          i++;
          break;
        }
        if (source[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Identifiers (skip so numbers embedded in names like ui1073741854 are ignored)
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      i++;
      while (i < len && /[A-Za-z0-9_]/.test(source[i])) i++;
      continue;
    }

    // Decimal integer literal (not preceded or followed by '.' or hex/ident)
    if (ch >= '0' && ch <= '9') {
      const start = i;
      const col = start - lineStart + 1;
      if (ch === '0' && (source[i + 1] === 'x' || source[i + 1] === 'X')) {
        i += 2;
        while (i < len && /[0-9a-fA-F]/.test(source[i])) i++;
        const raw = source.slice(start, i);
        const value = Number.parseInt(raw, 16);
        if (Number.isSafeInteger(value)) {
          tokens.push({ start, end: i, line, col, raw, value, isHex: true });
        }
        continue;
      }
      while (i < len && source[i] >= '0' && source[i] <= '9') i++;
      // Skip floats (e.g. 1073741854.5)
      if (source[i] === '.' && source[i + 1] >= '0' && source[i + 1] <= '9') {
        i++;
        while (i < len && source[i] >= '0' && source[i] <= '9') i++;
        continue;
      }
      const raw = source.slice(start, i);
      const value = Number(raw);
      if (Number.isSafeInteger(value)) {
        tokens.push({ start, end: i, line, col, raw, value, isHex: false });
      }
      continue;
    }

    i++;
  }

  return tokens;
}

function hasUnclosedParen(line) {
  const code = line.replace(/--.*$/, '');
  const opens = (code.match(/\(/g) || []).length;
  const closes = (code.match(/\)/g) || []).length;
  return opens > closes;
}

function classifyReferenceContext(source, token, lines) {
  const lineText = lines[token.line - 1] || '';
  const prevLine = lines[token.line - 2] || '';
  const prev2Line = lines[token.line - 3] || '';
  const tableWindow = `${prev2Line}\n${prevLine}\n${lineText}`;

  // 1. Explicit runtime instance ID guard -> never auto-modify
  const beforeOnLine = lineText.slice(0, Math.max(0, token.col - 1));
  if (RUNTIME_ID_HINT_RE.test(beforeOnLine)) {
    return { confidence: 'skip', reason: 'runtime-instance-id-context' };
  }

  // 2. Direct Miliastra client UI template API call (same line, or unclosed multi-line call on prev line)
  if (
    TEMPLATE_API_HINT_RE.test(lineText) ||
    (hasUnclosedParen(prevLine) && TEMPLATE_API_HINT_RE.test(prevLine))
  ) {
    return { confidence: 'high', reason: 'client-ui-api-call' };
  }

  // 3. Explicit template/control/guid constant or table field
  if (TEMPLATE_CONST_HINT_RE.test(lineText)) {
    return { confidence: 'high', reason: 'template-constant-context' };
  }

  // 4. Inside a multi-line constant table whose header mentions template/guid/ui
  if (/^\s*(?:\[[^\]]+\]\s*=\s*)?(?:0x[0-9a-fA-F]+|\d+)\s*,?/.test(lineText) && TEMPLATE_CONST_HINT_RE.test(tableWindow)) {
    return { confidence: 'high', reason: 'template-table-entry' };
  }

  // 5. Bare exact Miliastra GUID literal without clear template context -> warn/review
  return { confidence: 'medium', reason: 'bare-exact-guid-literal' };
}

/**
 * Scan Lua source code for references to remapped GUIDs without modifying the source.
 */
export function scanLuaGuidReferences(source, remapInput, options = {}) {
  const { relPath = null } = options;
  const remapMap = normalizeRemapMap(remapInput);
  if (!source || remapMap.size === 0) return [];

  const lines = source.split(/\r?\n/);
  const tokens = tokenizeLuaIntegerLiterals(source);
  const refs = [];

  for (const tok of tokens) {
    if (!remapMap.has(tok.value)) continue;
    const newGuid = remapMap.get(tok.value);
    const { confidence, reason } = classifyReferenceContext(source, tok, lines);
    refs.push({
      relPath,
      line: tok.line,
      column: tok.col,
      start: tok.start,
      end: tok.end,
      raw: tok.raw,
      isHex: tok.isHex,
      oldGuid: tok.value,
      newGuid,
      confidence,
      reason,
      snippet: (lines[tok.line - 1] || '').trim(),
    });
  }

  return refs;
}

/**
 * Calibrate Lua source code references to remapped GUIDs.
 * Modes:
 *   - 'safe' (default): auto-replace high-confidence template/UI/script GUID constants & API args;
 *                       leave medium-confidence bare literals & runtime-id contexts untouched and report them.
 *   - 'all':            auto-replace both high- and medium-confidence exact GUID literals; still skip runtime-id contexts.
 *   - 'none':           scan only, report all references as uncalibrated.
 */
export function calibrateLuaSourceGuids(source, remapInput, options = {}) {
  const {
    mode = 'safe',
    relPath = null,
  } = options;

  const refs = scanLuaGuidReferences(source, remapInput, { relPath });
  if (refs.length === 0) {
    return {
      source,
      changed: false,
      replaced: [],
      uncalibrated: [],
      skipped: [],
    };
  }

  const replaced = [];
  const uncalibrated = [];
  const skipped = [];

  for (const ref of refs) {
    if (ref.confidence === 'skip') {
      skipped.push(ref);
      continue;
    }
    const shouldReplace =
      (mode === 'safe' && ref.confidence === 'high') ||
      (mode === 'all' && (ref.confidence === 'high' || ref.confidence === 'medium'));

    if (shouldReplace) {
      replaced.push(ref);
    } else {
      uncalibrated.push(ref);
    }
  }

  if (replaced.length === 0) {
    return {
      source,
      changed: false,
      replaced,
      uncalibrated,
      skipped,
    };
  }

  // Apply replacements from end to start so char offsets remain valid
  let nextSource = source;
  const sorted = [...replaced].sort((a, b) => b.start - a.start);
  for (const ref of sorted) {
    const replacementText = ref.isHex
      ? `0x${ref.newGuid.toString(16).toUpperCase()}`
      : String(ref.newGuid);
    nextSource = nextSource.slice(0, ref.start) + replacementText + nextSource.slice(ref.end);
  }

  return {
    source: nextSource,
    changed: nextSource !== source,
    replaced,
    uncalibrated,
    skipped,
  };
}

/**
 * Batch-calibrate a list of script objects ({ id, relPath, source }) against a GUID remap map.
 */
export function calibrateLuaScriptList(scripts = [], remapInput, options = {}) {
  const { mode = 'safe' } = options;
  const remapMap = normalizeRemapMap(remapInput);
  const results = [];
  const allReplaced = [];
  const allUncalibrated = [];
  const allSkipped = [];

  for (const sc of scripts) {
    const cal = calibrateLuaSourceGuids(sc.source || '', remapMap, {
      mode,
      relPath: sc.relPath || sc.path || null,
    });
    results.push({
      id: sc.id ?? null,
      relPath: sc.relPath || sc.path || null,
      changed: cal.changed,
      source: cal.source,
      replacedCount: cal.replaced.length,
      uncalibratedCount: cal.uncalibrated.length,
      skippedCount: cal.skipped.length,
      replaced: cal.replaced,
      uncalibrated: cal.uncalibrated,
      skipped: cal.skipped,
    });
    allReplaced.push(...cal.replaced);
    allUncalibrated.push(...cal.uncalibrated);
    allSkipped.push(...cal.skipped);
  }

  return {
    mode,
    scriptResults: results,
    changedScriptCount: results.filter(r => r.changed).length,
    totalReplaced: allReplaced.length,
    totalUncalibrated: allUncalibrated.length,
    totalSkipped: allSkipped.length,
    replaced: allReplaced,
    uncalibrated: allUncalibrated,
    skipped: allSkipped,
  };
}

/**
 * Build an AI handoff prompt when uncalibrated GUID references remain after .gil injection,
 * matching the existing controlGuidChanges semantic sync convention.
 */
export function formatGuidCalibrationPrompt(ledger, uncalibratedRefs = [], context = {}) {
  const controlLines = (ledger?.controlChanges || []).map(
    c => `- ${c.controlName} (${c.role}): ${c.oldGuid} -> ${c.newGuid}`
  );
  const scriptLines = (ledger?.scriptChanges || []).map(
    s => `- ${s.relPath || 'script'}: ${s.oldGuid} -> ${s.newGuid}`
  );
  const refLines = uncalibratedRefs.slice(0, 20).map(
    r => `- ${r.relPath || 'unknown.lua'}:${r.line} (${r.oldGuid} -> ${r.newGuid}) | ${r.snippet}`
  );

  const parts = [
    `我在将客户端 UI 置入目标 .gil（${context.outputGilPath || ledger?.targetGilPath || '目标存档'}）时发生了 GUID 碰撞重映射。`,
  ];
  if (controlLines.length > 0) {
    parts.push('控件/模板 GUID 映射账本：\n' + controlLines.join('\n'));
  }
  if (scriptLines.length > 0) {
    parts.push('脚本 GUID 映射账本：\n' + scriptLines.join('\n'));
  }
  if (refLines.length > 0) {
    parts.push('以下 Lua 源码位置存在尚未自动校准的旧 GUID 引用，请按语义核验并同步（注意区分模板索引与运行时实例 ID），确认无残留后重新回写：');
    parts.push(refLines.join('\n'));
  } else {
    parts.push('请核对相关 Lua 源码中的模板索引常量是否已完全对齐到新 GUID（注意避免误改运行时实例 ID）。');
  }
  return parts.join('\n\n');
}

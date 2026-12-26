// SPDX-License-Identifier: GPL-3.0-or-later
// Shared lossless Lua compatibility shims applied when exporting .gil scripts to simulator .save.json
// and reversed when writing scripts back into .gil.

const SIM_COMPAT_MARKER_INLINE = ' --[[qxqy-sim-compat]]';
const ALIGN_ENUM_BY_FIELD = Object.freeze({
  horizontalAlignment: {
    0: 'Enum.TextHorizontalAlignment.Left',
    1: 'Enum.TextHorizontalAlignment.Middle',
    2: 'Enum.TextHorizontalAlignment.Right',
  },
  verticalAlignment: {
    0: 'Enum.TextVerticalAlignment.Top',
    1: 'Enum.TextVerticalAlignment.Middle',
    2: 'Enum.TextVerticalAlignment.Bottom',
  },
});

function matchLuaLongBracket(src, idx) {
  if (src[idx] !== '[') return -1;
  let eq = 0;
  let j = idx + 1;
  while (src[j] === '=') { eq++; j++; }
  if (src[j] !== '[') return -1;
  const close = `]${'='.repeat(eq)}]`;
  const end = src.indexOf(close, j + 1);
  return end === -1 ? src.length : end + close.length;
}

function skipLuaStringOrComment(src, idx) {
  const ch = src[idx];
  if (ch === "'" || ch === '"') {
    let j = idx + 1;
    while (j < src.length) {
      if (src[j] === '\\') { j += 2; continue; }
      if (src[j] === ch) return j + 1;
      j++;
    }
    return src.length;
  }
  if (ch === '-' && src[idx + 1] === '-') {
    const longEnd = matchLuaLongBracket(src, idx + 2);
    if (longEnd !== -1) return longEnd;
    const nl = src.indexOf('\n', idx + 2);
    return nl === -1 ? src.length : nl;
  }
  if (ch === '[') {
    const longEnd = matchLuaLongBracket(src, idx);
    if (longEnd !== -1) return longEnd;
  }
  return -1;
}

function findLuaLhsStart(src, dotIdx) {
  let i = dotIdx - 1;
  while (i >= 0 && (src[i] === ' ' || src[i] === '\t')) i--;
  let depthParen = 0;
  let depthBracket = 0;
  while (i >= 0) {
    const ch = src[i];
    if (ch === ')') { depthParen++; i--; continue; }
    if (ch === '(') {
      if (depthParen > 0) { depthParen--; i--; continue; }
      break;
    }
    if (ch === ']') { depthBracket++; i--; continue; }
    if (ch === '[') {
      if (depthBracket > 0) { depthBracket--; i--; continue; }
      break;
    }
    if (depthParen > 0 || depthBracket > 0) { i--; continue; }
    if (/[A-Za-z0-9_.:]/.test(ch)) { i--; continue; }
    break;
  }
  const start = i + 1;
  const lhs = src.slice(start, dotIdx).trim();
  if (!lhs || !/^[A-Za-z_]/.test(lhs)) return -1;
  return start;
}

function findLuaRhsEnd(src, rhsStart) {
  let i = rhsStart;
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  while (i < src.length) {
    const skipped = skipLuaStringOrComment(src, i);
    if (skipped !== -1) {
      if (src[i] === '-' && src[i + 1] === '-' && depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
        break;
      }
      i = skipped;
      continue;
    }
    const ch = src[i];
    if (ch === '(') { depthParen++; i++; continue; }
    if (ch === ')') {
      if (depthParen === 0) break;
      depthParen--; i++; continue;
    }
    if (ch === '[') { depthBracket++; i++; continue; }
    if (ch === ']') {
      if (depthBracket === 0) break;
      depthBracket--; i++; continue;
    }
    if (ch === '{') { depthBrace++; i++; continue; }
    if (ch === '}') {
      if (depthBrace === 0) break;
      depthBrace--; i++; continue;
    }
    if (depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
      if (ch === ';' || ch === '\r' || ch === '\n') break;
      if (/[A-Za-z_]/.test(ch) && (i === rhsStart || !/[A-Za-z0-9_]/.test(src[i - 1]))) {
        const kw = src.slice(i).match(/^(end|else|elseif|until)(?![A-Za-z0-9_])/);
        if (kw) break;
      }
    }
    i++;
  }
  let end = i;
  while (end > rhsStart && (src[end - 1] === ' ' || src[end - 1] === '\t')) end--;
  return end;
}

/**
 * Apply lossless simulator-only Lua compatibility shims in .save.json copies:
 * 1) Wrap `<lhs>.imageType = <rhs>` statements (including inline `if ... then ... end`
 *    and semicolon-separated statements) with `pcall(function() ... end)--[[qxqy-sim-compat]]`
 *    so built-in primitive image IDs (100001..100006) don't crash on beyond-simulator's stricter
 *    `imageTypeAccess` guard.
 * 2) Convert numeric `<lhs>.horizontalAlignment = 0|1|2` and `<lhs>.verticalAlignment = 0|1|2`
 *    to `Enum.TextHorizontalAlignment.*` / `Enum.TextVerticalAlignment.*` with an inline marker
 *    so `scene.changed` never serializes `undefined` for alignment fields.
 * All edits carry `--[[qxqy-sim-compat...]]` markers and are losslessly stripped on write-back.
 */
export function applySimulatorLuaCompatShim(source) {
  if (!source || typeof source !== 'string') {
    return { source: source || '', count: 0 };
  }
  const hasImageType = source.includes('.imageType');
  const hasHAlign = source.includes('.horizontalAlignment');
  const hasVAlign = source.includes('.verticalAlignment');
  if (!hasImageType && !hasHAlign && !hasVAlign) {
    return { source, count: 0 };
  }

  let out = '';
  let lastEmit = 0;
  let count = 0;
  let i = 0;

  while (i < source.length) {
    const skipped = skipLuaStringOrComment(source, i);
    if (skipped !== -1) {
      i = skipped;
      continue;
    }

    if (source[i] === '.') {
      let prop = null;
      if (hasImageType && source.startsWith('.imageType', i) && !/[A-Za-z0-9_]/.test(source[i + 10] || '')) {
        prop = 'imageType';
      } else if (hasHAlign && source.startsWith('.horizontalAlignment', i) && !/[A-Za-z0-9_]/.test(source[i + 20] || '')) {
        prop = 'horizontalAlignment';
      } else if (hasVAlign && source.startsWith('.verticalAlignment', i) && !/[A-Za-z0-9_]/.test(source[i + 18] || '')) {
        prop = 'verticalAlignment';
      }

      if (prop) {
        const afterProp = i + 1 + prop.length;
        let eqIdx = afterProp;
        while (eqIdx < source.length && (source[eqIdx] === ' ' || source[eqIdx] === '\t')) eqIdx++;

        if (source[eqIdx] === '=' && source[eqIdx + 1] !== '=') {
          const lhsStart = findLuaLhsStart(source, i);
          if (lhsStart >= lastEmit) {
            let rhsStart = eqIdx + 1;
            while (rhsStart < source.length && (source[rhsStart] === ' ' || source[rhsStart] === '\t')) rhsStart++;
            const rhsEnd = findLuaRhsEnd(source, rhsStart);
            const rhsText = source.slice(rhsStart, rhsEnd).trim();

            if (prop === 'imageType' && rhsText) {
              // Skip if already wrapped in `pcall(function() ... end)`
              const beforeLhs = source.slice(Math.max(lastEmit, lhsStart - 32), lhsStart);
              const afterRhs = source.slice(rhsEnd, Math.min(source.length, rhsEnd + 36));
              const alreadyWrapped = /pcall\s*\(\s*function\s*\(\s*\)\s*$/.test(beforeLhs)
                && /^\s*end\s*\)/.test(afterRhs);
              if (!alreadyWrapped) {
                const origStmt = source.slice(lhsStart, rhsEnd);
                out += source.slice(lastEmit, lhsStart);
                out += `pcall(function() ${origStmt} end)${SIM_COMPAT_MARKER_INLINE}`;
                lastEmit = rhsEnd;
                i = rhsEnd;
                count++;
                continue;
              }
            } else if ((prop === 'horizontalAlignment' || prop === 'verticalAlignment') && /^[012]$/.test(rhsText)) {
              const enumExpr = ALIGN_ENUM_BY_FIELD[prop][Number(rhsText)];
              if (enumExpr) {
                out += source.slice(lastEmit, rhsStart);
                out += `${enumExpr}--[[qxqy-sim-compat:${rhsText}]]`;
                lastEmit = rhsEnd;
                i = rhsEnd;
                count++;
                continue;
              }
            }
          }
        }
      }
    }

    i++;
  }

  if (count === 0) return { source, count: 0 };
  out += source.slice(lastEmit);
  return { source: out, count };
}

/**
 * Losslessly reverse `applySimulatorLuaCompatShim` when writing scripts back to .gil.
 */
export function stripSimulatorLuaCompatShim(source) {
  if (!source || typeof source !== 'string' || !source.includes('qxqy-sim-compat')) {
    return source || '';
  }
  let res = source.replace(
    /pcall\(function\(\) ([^\r\n]*?\.imageType\s*=[^\r\n]*?) end\) ?--\[\[qxqy-sim-compat\]\]/g,
    '$1'
  );
  res = res.replace(
    /Enum\.Text(?:Horizontal|Vertical)Alignment\.(?:Left|Middle|Right|Top|Bottom)--\[\[qxqy-sim-compat:([012])\]\]/g,
    '$1'
  );
  return res;
}

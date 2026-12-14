// SPDX-License-Identifier: GPL-3.0-or-later
// Lossless partial patcher, repacker, simulator bridge loader, and verifier for 7.2.0 .gil archives.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, relative, resolve } from 'node:path';
import { CONTAINER_KIND, unwrapContainer, wrapContainer } from './container.mjs';
import {
  WIRE_TYPE,
  encodeField,
  parseProtobuf,
  patchProtobuf,
  tryParseProtobuf,
} from './protobuf.mjs';
import {
  GIL_TOP_LEVEL_FIELDS,
  normalizeRelLuaPath,
  parseGil,
  parseGilClientScripts,
  parseGilUIControlGroup,
} from './gil.mjs';

export const GIL_SCRIPT_GUID_MIN = 0x40000000; // 1073741824
export const GIL_SCRIPT_GUID_MAX = 0x403fffff; // 1077936127
export const DEFAULT_AUTO_ALLOCATE_ID_START = 1073741850;

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function toUtf8Buffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (typeof value === 'string') return Buffer.from(value, 'utf8');
  return Buffer.from(value);
}

/**
 * Normalize a Lua relative path for robust matching between .gil f50.f3,
 * extracted lua directories, and simulator .save.json script paths.
 */
export function normalizeMatchPath(rawPath) {
  let cleaned = String(rawPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  cleaned = cleaned.replace(/^(?:default_import_file|external_lua_file)\//i, '');
  const parts = cleaned
    .split('/')
    .filter(seg => seg && seg !== '.' && seg !== '..');
  if (parts.length === 0) return '';
  const joined = parts.join('/');
  return joined.toLowerCase().endsWith('.lua') ? joined : `${joined}.lua`;
}

function stripLuaExt(name) {
  return String(name || '').replace(/\.lua$/i, '');
}

function normalizeDisplayName(rawName, relPath) {
  const trimmed = String(rawName || '').trim();
  if (trimmed) return trimmed;
  const norm = normalizeMatchPath(relPath);
  return norm ? posix.basename(norm, '.lua') : 'script';
}

function allocateNextScriptId(usedIds, startAt = DEFAULT_AUTO_ALLOCATE_ID_START) {
  let maxInRange = startAt - 1;
  for (const id of usedIds) {
    if (Number.isInteger(id) && id >= GIL_SCRIPT_GUID_MIN && id <= GIL_SCRIPT_GUID_MAX) {
      if (id > maxInRange) maxInRange = id;
    }
  }
  let candidate = Math.max(startAt, maxInRange + 1);
  while (usedIds.has(candidate) && candidate <= GIL_SCRIPT_GUID_MAX) {
    candidate++;
  }
  if (candidate > GIL_SCRIPT_GUID_MAX) {
    // Fallback scan from startAt for any free slot
    for (let id = startAt; id <= GIL_SCRIPT_GUID_MAX; id++) {
      if (!usedIds.has(id)) {
        usedIds.add(id);
        return id;
      }
    }
    throw new Error(
      `Unable to allocate script GUID within official range [${GIL_SCRIPT_GUID_MIN}, ${GIL_SCRIPT_GUID_MAX}]`
    );
  }
  usedIds.add(candidate);
  return candidate;
}

/**
 * Parse raw f50 entries with full metadata and exact raw slices.
 */
function inspectRawF50Entries(f50Bytes) {
  if (!f50Bytes || f50Bytes.length === 0) {
    return { rawEntries: [], scriptRecords: [] };
  }
  const rawEntries = parseProtobuf(f50Bytes);
  const scriptRecords = [];
  let scriptIdx = 0;

  for (let entryIndex = 0; entryIndex < rawEntries.length; entryIndex++) {
    const entry = rawEntries[entryIndex];
    if (entry.fieldNum !== 1 || entry.wireType !== WIRE_TYPE.LEN) continue;
    scriptIdx++;
    const sub = parseProtobuf(entry.value);
    let id = null;
    let displayName = '';
    let rawRelPath = '';
    let sourceBuf = Buffer.alloc(0);
    let hasF5 = false;

    for (const sf of sub) {
      if (sf.fieldNum === 1 && sf.wireType === WIRE_TYPE.VARINT) {
        id = Number(sf.value);
      } else if (sf.fieldNum === 2 && sf.wireType === WIRE_TYPE.LEN) {
        displayName = sf.value.toString('utf8');
      } else if (sf.fieldNum === 3 && sf.wireType === WIRE_TYPE.LEN) {
        rawRelPath = sf.value.toString('utf8');
      } else if (sf.fieldNum === 5 && sf.wireType === WIRE_TYPE.LEN) {
        sourceBuf = sf.value;
        hasF5 = true;
      }
    }

    const relPath = normalizeRelLuaPath(rawRelPath || displayName, scriptIdx);
    const matchPath = normalizeMatchPath(rawRelPath || displayName);
    scriptRecords.push({
      entryIndex,
      id,
      displayName: displayName || posix.basename(relPath, '.lua'),
      rawDisplayName: displayName,
      rawRelPath,
      relPath,
      matchPath,
      sourceBuf,
      sha256: sha256Hex(sourceBuf),
      hasF5,
      raw: entry.raw,
      value: entry.value,
      subFields: sub,
    });
  }

  return { rawEntries, scriptRecords };
}

function matchScriptRecord(patchItem, scriptRecords, options = {}) {
  const { allowAmbiguous = false } = options;

  // 1. Exact numeric ID match (highest priority)
  if (patchItem.id !== undefined && patchItem.id !== null && patchItem.id !== '') {
    const targetId = Number(patchItem.id);
    if (Number.isFinite(targetId)) {
      const byId = scriptRecords.filter(r => r.id === targetId);
      if (byId.length === 1) return { match: byId[0], matchedBy: 'id' };
      if (byId.length > 1) {
        if (allowAmbiguous) return { match: byId[0], matchedBy: 'id' };
        throw new Error(`Ambiguous script patch target id=${targetId}: matched ${byId.length} f50 entries`);
      }
      // If patch explicitly passed id + no fallback keys, do not accidentally match wrong script
      if (!patchItem.relPath && !patchItem.displayName && !patchItem.matchCandidates?.length) {
        return { match: null, matchedBy: null };
      }
    }
  }

  // 2. Normalized path match (exact, then case-insensitive, then optional alternate path candidates)
  const pathCandidates = [];
  if (patchItem.relPath) pathCandidates.push(patchItem.relPath);
  if (Array.isArray(patchItem.matchCandidates)) {
    pathCandidates.push(...patchItem.matchCandidates);
  }
  const normalizedCandidates = [...new Set(pathCandidates.map(normalizeMatchPath).filter(Boolean))];

  for (const cand of normalizedCandidates) {
    const exact = scriptRecords.filter(r => r.matchPath === cand || r.relPath === cand);
    if (exact.length === 1) return { match: exact[0], matchedBy: 'relPath' };
    if (exact.length > 1) {
      if (allowAmbiguous) return { match: exact[0], matchedBy: 'relPath' };
      throw new Error(`Ambiguous script patch target relPath="${cand}": matched ${exact.length} f50 entries`);
    }
  }

  for (const cand of normalizedCandidates) {
    const lower = cand.toLowerCase();
    const ci = scriptRecords.filter(
      r => r.matchPath.toLowerCase() === lower || r.relPath.toLowerCase() === lower
    );
    if (ci.length === 1) return { match: ci[0], matchedBy: 'relPath(ci)' };
    if (ci.length > 1) {
      if (allowAmbiguous) return { match: ci[0], matchedBy: 'relPath(ci)' };
      throw new Error(`Ambiguous script patch target relPath="${cand}" (case-insensitive): matched ${ci.length} f50 entries`);
    }
  }

  // 3. Display name / basename match (only when unambiguous)
  const nameKey = patchItem.displayName || patchItem.name;
  if (nameKey) {
    const cleanName = stripLuaExt(String(nameKey).trim());
    const byDisplay = scriptRecords.filter(
      r =>
        r.displayName === nameKey ||
        stripLuaExt(r.displayName) === cleanName ||
        stripLuaExt(posix.basename(r.relPath)) === cleanName
    );
    if (byDisplay.length === 1) return { match: byDisplay[0], matchedBy: 'displayName' };
    if (byDisplay.length > 1) {
      if (allowAmbiguous) return { match: byDisplay[0], matchedBy: 'displayName' };
      throw new Error(
        `Ambiguous script patch target displayName="${nameKey}": matched ${byDisplay
          .map(r => `[${r.id}] ${r.relPath}`)
          .join(', ')}`
      );
    }
  }

  return { match: null, matchedBy: null };
}

/**
 * Losslessly patch a single f50.f1 script entry's inner Protobuf fields.
 * Preserves f1 (id), f4, f6, f7, f8 (script vars) and any unknown subfields byte-for-byte.
 */
function patchSingleScriptEntry(record, changes) {
  const { newSourceBuf, newDisplayName, newRelPath } = changes;
  let seenF2 = false;
  let seenF3 = false;
  let seenF5 = false;

  const { buffer: patchedValue, changed: subChanged } = patchProtobuf(record.value, sf => {
    if (sf.fieldNum === 2 && sf.wireType === WIRE_TYPE.LEN && newDisplayName !== undefined) {
      seenF2 = true;
      const buf = Buffer.from(String(newDisplayName), 'utf8');
      if (buf.equals(sf.value)) return sf;
      return encodeField(2, WIRE_TYPE.LEN, buf);
    }
    if (sf.fieldNum === 3 && sf.wireType === WIRE_TYPE.LEN && newRelPath !== undefined) {
      seenF3 = true;
      const buf = Buffer.from(String(newRelPath), 'utf8');
      if (buf.equals(sf.value)) return sf;
      return encodeField(3, WIRE_TYPE.LEN, buf);
    }
    if (sf.fieldNum === 5 && sf.wireType === WIRE_TYPE.LEN && newSourceBuf !== undefined) {
      seenF5 = true;
      if (newSourceBuf.equals(sf.value)) return sf;
      return encodeField(5, WIRE_TYPE.LEN, newSourceBuf);
    }
    // Preserve f1, f4, f6, f7, f8 and any unknown fields byte-for-byte
    return sf;
  });

  // Handle missing f2 / f3 / f5 fields cleanly (inserting before f7/f8 extra fields if possible)
  const missingFields = [];
  if (newDisplayName !== undefined && !seenF2) {
    missingFields.push({ fieldNum: 2, encoded: encodeField(2, WIRE_TYPE.LEN, String(newDisplayName)) });
  }
  if (newRelPath !== undefined && !seenF3) {
    missingFields.push({ fieldNum: 3, encoded: encodeField(3, WIRE_TYPE.LEN, String(newRelPath)) });
  }
  if (newSourceBuf !== undefined && !seenF5) {
    missingFields.push({ fieldNum: 5, encoded: encodeField(5, WIRE_TYPE.LEN, newSourceBuf) });
  }

  let finalValue = patchedValue;
  let changed = subChanged;
  if (missingFields.length > 0) {
    changed = true;
    const currentFields = parseProtobuf(patchedValue);
    const chunks = [];
    let inserted = false;
    for (const sf of currentFields) {
      if (!inserted && sf.fieldNum > 5) {
        for (const mf of missingFields) chunks.push(mf.encoded);
        inserted = true;
      }
      chunks.push(sf.raw);
    }
    if (!inserted) {
      for (const mf of missingFields) chunks.push(mf.encoded);
    }
    finalValue = Buffer.concat(chunks);
  }

  if (!changed) {
    return { raw: record.raw, changed: false };
  }
  const encodedEntry = encodeField(1, WIRE_TYPE.LEN, finalValue);
  return {
    raw: encodedEntry,
    changed: !encodedEntry.equals(record.raw),
  };
}

/**
 * Losslessly patch the f50 (ClientScripts) section bytes.
 */
function patchF50Bytes(f50Bytes, scriptPatches, usedIds, options = {}) {
  const {
    allowUnmatched = false,
    allowAmbiguous = false,
    autoAllocateIdStart = DEFAULT_AUTO_ALLOCATE_ID_START,
  } = options;

  const { rawEntries, scriptRecords } = inspectRawF50Entries(f50Bytes);
  const actionsByEntryIndex = new Map(); // entryIndex -> { type: 'replace'|'remove', ... }
  const addedEntries = [];
  const applied = [];
  const unmatched = [];
  const removedScriptIds = new Set();

  for (const rawItem of scriptPatches) {
    const op = String(rawItem.op || 'replace').toLowerCase();
    if (!['replace', 'upsert', 'add', 'remove'].includes(op)) {
      throw new Error(`Unsupported script patch op "${rawItem.op}" (expected replace|upsert|add|remove)`);
    }

    if (op === 'add') {
      const relPath = normalizeRelLuaPath(rawItem.newRelPath || rawItem.relPath || rawItem.displayName, addedEntries.length + 1);
      const displayName = normalizeDisplayName(rawItem.newDisplayName || rawItem.displayName || rawItem.name, relPath);
      const sourceBuf = toUtf8Buffer(rawItem.source ?? '');
      let assignedId;
      if (rawItem.id !== undefined && rawItem.id !== null && rawItem.id !== '') {
        assignedId = Number(rawItem.id);
        if (!Number.isInteger(assignedId) || assignedId <= 0) {
          throw new Error(`Invalid script id for add op: ${rawItem.id}`);
        }
        if (usedIds.has(assignedId)) {
          throw new Error(`Duplicate script id ${assignedId} when adding "${relPath}"`);
        }
        usedIds.add(assignedId);
      } else {
        assignedId = allocateNextScriptId(usedIds, autoAllocateIdStart);
      }

      const entryBody = Buffer.concat([
        encodeField(1, WIRE_TYPE.VARINT, assignedId),
        encodeField(2, WIRE_TYPE.LEN, displayName),
        encodeField(3, WIRE_TYPE.LEN, relPath),
        encodeField(5, WIRE_TYPE.LEN, sourceBuf),
      ]);
      const encoded = encodeField(1, WIRE_TYPE.LEN, entryBody);
      addedEntries.push({
        id: assignedId,
        displayName,
        relPath,
        sourceBuf,
        sha256: sha256Hex(sourceBuf),
        encoded,
      });
      applied.push({
        op: 'add',
        id: assignedId,
        displayName,
        relPath,
        matchedBy: 'new',
        changed: true,
        beforeSha256: null,
        afterSha256: sha256Hex(sourceBuf),
        beforeSizeBytes: 0,
        afterSizeBytes: sourceBuf.length,
      });
      continue;
    }

    const { match, matchedBy } = matchScriptRecord(rawItem, scriptRecords, { allowAmbiguous });
    if (!match) {
      if (op === 'upsert') {
        const relPath = normalizeRelLuaPath(rawItem.newRelPath || rawItem.relPath || rawItem.displayName, addedEntries.length + 1);
        const displayName = normalizeDisplayName(rawItem.newDisplayName || rawItem.displayName || rawItem.name, relPath);
        const sourceBuf = toUtf8Buffer(rawItem.source ?? '');
        let assignedId;
        if (rawItem.id !== undefined && rawItem.id !== null && rawItem.id !== '') {
          assignedId = Number(rawItem.id);
          if (!Number.isInteger(assignedId) || assignedId <= 0 || usedIds.has(assignedId)) {
            assignedId = allocateNextScriptId(usedIds, autoAllocateIdStart);
          } else {
            usedIds.add(assignedId);
          }
        } else {
          assignedId = allocateNextScriptId(usedIds, autoAllocateIdStart);
        }
        const entryBody = Buffer.concat([
          encodeField(1, WIRE_TYPE.VARINT, assignedId),
          encodeField(2, WIRE_TYPE.LEN, displayName),
          encodeField(3, WIRE_TYPE.LEN, relPath),
          encodeField(5, WIRE_TYPE.LEN, sourceBuf),
        ]);
        const encoded = encodeField(1, WIRE_TYPE.LEN, entryBody);
        addedEntries.push({
          id: assignedId,
          displayName,
          relPath,
          sourceBuf,
          sha256: sha256Hex(sourceBuf),
          encoded,
        });
        applied.push({
          op: 'upsert(add)',
          id: assignedId,
          displayName,
          relPath,
          matchedBy: 'new',
          changed: true,
          beforeSha256: null,
          afterSha256: sha256Hex(sourceBuf),
          beforeSizeBytes: 0,
          afterSizeBytes: sourceBuf.length,
        });
        continue;
      }

      const targetLabel = [
        rawItem.id != null ? `id=${rawItem.id}` : null,
        rawItem.relPath ? `relPath="${rawItem.relPath}"` : null,
        rawItem.displayName ? `displayName="${rawItem.displayName}"` : null,
      ]
        .filter(Boolean)
        .join(', ');

      if (allowUnmatched) {
        unmatched.push({ op, target: targetLabel || '(unspecified)', item: rawItem });
        continue;
      }
      const available = scriptRecords.map(r => `[${r.id}] ${r.relPath}`).join(', ') || '(none)';
      throw new Error(`Script patch (${op}) matched no f50 entry for ${targetLabel}. Available scripts: ${available}`);
    }

    if (op === 'remove') {
      actionsByEntryIndex.set(match.entryIndex, { type: 'remove', record: match });
      if (match.id !== null) {
        removedScriptIds.add(match.id);
      }
      applied.push({
        op: 'remove',
        id: match.id,
        displayName: match.displayName,
        relPath: match.relPath,
        matchedBy,
        changed: true,
        beforeSha256: match.sha256,
        afterSha256: null,
        beforeSizeBytes: match.sourceBuf.length,
        afterSizeBytes: 0,
      });
      continue;
    }

    // replace / upsert(matched)
    const prevAction = actionsByEntryIndex.get(match.entryIndex);
    if (prevAction && prevAction.type === 'remove') {
      throw new Error(`Conflicting patches for script [${match.id}] ${match.relPath}: both remove and replace requested`);
    }

    const newSourceBuf = rawItem.source !== undefined ? toUtf8Buffer(rawItem.source) : undefined;
    const newDisplayName = rawItem.newDisplayName !== undefined ? String(rawItem.newDisplayName) : undefined;
    const newRelPath =
      rawItem.newRelPath !== undefined ? normalizeRelLuaPath(rawItem.newRelPath, match.entryIndex + 1) : undefined;

    const mergedChanges = {
      newSourceBuf: newSourceBuf !== undefined ? newSourceBuf : prevAction?.changes?.newSourceBuf,
      newDisplayName: newDisplayName !== undefined ? newDisplayName : prevAction?.changes?.newDisplayName,
      newRelPath: newRelPath !== undefined ? newRelPath : prevAction?.changes?.newRelPath,
    };

    actionsByEntryIndex.set(match.entryIndex, {
      type: 'replace',
      record: match,
      changes: mergedChanges,
      matchedBy,
      op,
    });
  }

  // Reconstruct f50 preserving untouched entries & non-f1 fields byte-for-byte
  const chunks = [];
  let changed = false;
  let lastScriptChunkIdx = -1;
  let hasF2Varint = false;
  const modifiedEntryIndices = new Set();
  const removedEntryIndices = new Set();

  for (let i = 0; i < rawEntries.length; i++) {
    const entry = rawEntries[i];
    if (entry.fieldNum === 2 && entry.wireType === WIRE_TYPE.VARINT) {
      hasF2Varint = true;
    }

    const action = actionsByEntryIndex.get(i);
    if (!action) {
      chunks.push(entry.raw);
      if (entry.fieldNum === 1 && entry.wireType === WIRE_TYPE.LEN) {
        lastScriptChunkIdx = chunks.length - 1;
      }
      continue;
    }

    if (action.type === 'remove') {
      changed = true;
      removedEntryIndices.add(i);
      continue;
    }

    const patched = patchSingleScriptEntry(action.record, action.changes);
    chunks.push(patched.raw);
    lastScriptChunkIdx = chunks.length - 1;
    if (patched.changed) {
      changed = true;
      modifiedEntryIndices.add(i);
    }

    const afterSourceBuf = action.changes.newSourceBuf ?? action.record.sourceBuf;
    const afterDisplayName = action.changes.newDisplayName ?? action.record.displayName;
    const afterRelPath = action.changes.newRelPath ?? action.record.relPath;
    applied.push({
      op: action.op === 'upsert' ? 'upsert(replace)' : 'replace',
      id: action.record.id,
      displayName: afterDisplayName,
      relPath: afterRelPath,
      matchedBy: action.matchedBy,
      changed: patched.changed,
      beforeSha256: action.record.sha256,
      afterSha256: sha256Hex(afterSourceBuf),
      beforeSizeBytes: action.record.sourceBuf.length,
      afterSizeBytes: afterSourceBuf.length,
    });
  }

  // Insert newly added script entries right after the last f1 script entry (before f50.f2 varint)
  if (addedEntries.length > 0) {
    changed = true;
    const addBufs = addedEntries.map(a => a.encoded);
    if (lastScriptChunkIdx >= 0) {
      chunks.splice(lastScriptChunkIdx + 1, 0, ...addBufs);
    } else {
      // No existing f1 entries: put new f1 entries at the front before f2 varint
      chunks.unshift(...addBufs);
    }
    if (!hasF2Varint) {
      chunks.push(encodeField(2, WIRE_TYPE.VARINT, 1));
    }
  }

  const newF50Bytes = changed ? Buffer.concat(chunks) : (f50Bytes || Buffer.alloc(0));

  // Compute expected post-patch script specs for strict verification
  const expectedScripts = [];
  for (const rec of scriptRecords) {
    if (removedEntryIndices.has(rec.entryIndex)) continue;
    const act = actionsByEntryIndex.get(rec.entryIndex);
    if (act && act.type === 'replace') {
      const srcBuf = act.changes.newSourceBuf ?? rec.sourceBuf;
      expectedScripts.push({
        id: rec.id,
        displayName: act.changes.newDisplayName ?? rec.displayName,
        relPath: act.changes.newRelPath ?? rec.relPath,
        sha256: sha256Hex(srcBuf),
        status: modifiedEntryIndices.has(rec.entryIndex) ? 'modified' : 'untouched',
        originalEntryIndex: rec.entryIndex,
      });
    } else {
      expectedScripts.push({
        id: rec.id,
        displayName: rec.displayName,
        relPath: rec.relPath,
        sha256: rec.sha256,
        status: 'untouched',
        originalEntryIndex: rec.entryIndex,
      });
    }
  }
  for (const added of addedEntries) {
    expectedScripts.push({
      id: added.id,
      displayName: added.displayName,
      relPath: added.relPath,
      sha256: added.sha256,
      status: 'added',
      originalEntryIndex: null,
    });
  }

  return {
    buffer: newF50Bytes,
    changed,
    applied,
    unmatched,
    removedScriptIds: [...removedScriptIds],
    modifiedEntryIndices: [...modifiedEntryIndices],
    removedEntryIndices: [...removedEntryIndices],
    expectedScripts,
  };
}

/**
 * Remap varint script IDs inside an f74 (or f574) script mount block,
 * preserving exact wire nesting and untouched fields byte-for-byte.
 */
function remapScriptIdsInF74Bytes(f74Bytes, remapMap) {
  let remapCount = 0;

  function patchInnerRef(buf) {
    return patchProtobuf(buf, inf => {
      if ((inf.fieldNum === 1 || inf.fieldNum === 501) && inf.wireType === WIRE_TYPE.VARINT) {
        const oldId = Number(inf.value);
        if (remapMap.has(oldId)) {
          const newId = remapMap.get(oldId);
          if (newId !== oldId) {
            remapCount++;
            return encodeField(inf.fieldNum, WIRE_TYPE.VARINT, newId);
          }
        }
      }
      return inf;
    });
  }

  const res = patchProtobuf(f74Bytes, field => {
    if ((field.fieldNum === 502 || field.fieldNum === 2) && field.wireType === WIRE_TYPE.VARINT) {
      const oldId = Number(field.value);
      if (remapMap.has(oldId)) {
        const newId = remapMap.get(oldId);
        if (newId !== oldId) {
          remapCount++;
          return encodeField(field.fieldNum, WIRE_TYPE.VARINT, newId);
        }
      }
      return field;
    }

    if ((field.fieldNum === 502 || field.fieldNum === 2) && field.wireType === WIRE_TYPE.LEN) {
      if (!tryParseProtobuf(field.value)) return field;
      const refRes = patchProtobuf(field.value, rf => {
        if ((rf.fieldNum === 1 || rf.fieldNum === 501) && rf.wireType === WIRE_TYPE.VARINT) {
          const oldId = Number(rf.value);
          if (remapMap.has(oldId)) {
            const newId = remapMap.get(oldId);
            if (newId !== oldId) {
              remapCount++;
              return encodeField(rf.fieldNum, WIRE_TYPE.VARINT, newId);
            }
          }
          return rf;
        }
        if (rf.wireType === WIRE_TYPE.LEN && tryParseProtobuf(rf.value)) {
          const innerRes = patchInnerRef(rf.value);
          if (innerRes.changed) {
            return encodeField(rf.fieldNum, WIRE_TYPE.LEN, innerRes.buffer);
          }
        }
        return rf;
      });
      if (refRes.changed) {
        return encodeField(field.fieldNum, WIRE_TYPE.LEN, refRes.buffer);
      }
    }
    return field;
  });

  return { buffer: res.buffer, changed: res.changed, remapCount };
}

function buildF74MountPayload(scriptIds, existingF74Bytes = null) {
  const uniqueIds = [...new Set(scriptIds.map(Number))];
  const mountFields = uniqueIds.map(sid =>
    encodeField(
      502,
      WIRE_TYPE.LEN,
      encodeField(1, WIRE_TYPE.LEN, encodeField(1, WIRE_TYPE.VARINT, sid))
    )
  );

  if (!existingF74Bytes || existingF74Bytes.length === 0) {
    return Buffer.concat([encodeField(501, WIRE_TYPE.VARINT, 1), ...mountFields]);
  }

  const parsed = tryParseProtobuf(existingF74Bytes);
  if (!parsed) {
    return Buffer.concat([encodeField(501, WIRE_TYPE.VARINT, 1), ...mountFields]);
  }

  const kept = [];
  let hasF501 = false;
  for (const f of parsed) {
    if (f.fieldNum === 502 || f.fieldNum === 2) continue;
    if (f.fieldNum === 501 && f.wireType === WIRE_TYPE.VARINT) hasF501 = true;
    kept.push(f.raw);
  }
  if (!hasF501) {
    kept.unshift(encodeField(501, WIRE_TYPE.VARINT, 1));
  }
  return Buffer.concat([...kept, ...mountFields]);
}

/**
 * Surgically and losslessly patch f9 (UIControlGroup):
 *   - remapMountScriptIds: Map/object oldScriptId -> newScriptId in f74/f574
 *   - widgetMounts: [{ widgetId, scriptIds }]
 *   - widgetNames: [{ widgetId, name }]
 * Untouched widgets and untouched components remain byte-for-byte identical.
 */
function patchF9Bytes(f9Bytes, uiSpec, options = {}) {
  const { allowUnmatched = false } = options;
  if (!f9Bytes || f9Bytes.length === 0 || !uiSpec) {
    return { buffer: f9Bytes, changed: false, applied: [], modifiedEntryIndices: [] };
  }

  const remapMap = new Map();
  if (uiSpec.remapMountScriptIds) {
    const entries =
      uiSpec.remapMountScriptIds instanceof Map
        ? [...uiSpec.remapMountScriptIds.entries()]
        : Object.entries(uiSpec.remapMountScriptIds);
    for (const [k, v] of entries) {
      const oldId = Number(k);
      const newId = Number(v);
      if (Number.isInteger(oldId) && Number.isInteger(newId)) {
        remapMap.set(oldId, newId);
      }
    }
  }

  const mountsByWidgetId = new Map();
  for (const wm of uiSpec.widgetMounts || []) {
    mountsByWidgetId.set(Number(wm.widgetId), (wm.scriptIds || []).map(Number));
  }

  const namesByWidgetId = new Map();
  for (const wn of uiSpec.widgetNames || []) {
    namesByWidgetId.set(Number(wn.widgetId), String(wn.name));
  }

  if (remapMap.size === 0 && mountsByWidgetId.size === 0 && namesByWidgetId.size === 0) {
    return { buffer: f9Bytes, changed: false, applied: [], modifiedEntryIndices: [] };
  }

  const seenMountWidgets = new Set();
  const seenNameWidgets = new Set();
  const applied = [];
  const modifiedEntryIndices = [];

  const f9Res = patchProtobuf(f9Bytes, (entry, entryIdx) => {
    if (entry.fieldNum !== 502 || entry.wireType !== WIRE_TYPE.LEN) return entry;
    const wf = tryParseProtobuf(entry.value);
    if (!wf) return entry;

    const idField = wf.find(f => f.fieldNum === 501 && f.wireType === WIRE_TYPE.VARINT);
    const widgetId = idField ? Number(idField.value) : null;
    const wantMounts = widgetId !== null && mountsByWidgetId.has(widgetId);
    const wantName = widgetId !== null && namesByWidgetId.has(widgetId);

    if (wantMounts) seenMountWidgets.add(widgetId);
    if (wantName) seenNameWidgets.add(widgetId);

    // Quick skip if neither remap nor targeted widget edit applies
    if (!wantMounts && !wantName && remapMap.size === 0) {
      return entry;
    }

    let handledF74 = false;
    let handledName = false;
    let remappedOnWidget = 0;

    const widgetRes = patchProtobuf(entry.value, f => {
      if (f.fieldNum !== 505 || f.wireType !== WIRE_TYPE.LEN) return f;
      if (!tryParseProtobuf(f.value)) return f;

      const compRes = patchProtobuf(f.value, cf => {
        if (wantName && cf.fieldNum === 12 && cf.wireType === WIRE_TYPE.LEN && tryParseProtobuf(cf.value)) {
          const targetName = namesByWidgetId.get(widgetId);
          const nameRes = patchProtobuf(cf.value, nf => {
            if ((nf.fieldNum === 501 || nf.fieldNum === 1) && nf.wireType === WIRE_TYPE.LEN) {
              handledName = true;
              const newBuf = Buffer.from(targetName, 'utf8');
              if (newBuf.equals(nf.value)) return nf;
              return encodeField(nf.fieldNum, WIRE_TYPE.LEN, newBuf);
            }
            return nf;
          });
          if (nameRes.changed) {
            return encodeField(12, WIRE_TYPE.LEN, nameRes.buffer);
          }
          return cf;
        }

        if (cf.fieldNum === 503 && cf.wireType === WIRE_TYPE.LEN && tryParseProtobuf(cf.value)) {
          const detailRes = patchProtobuf(cf.value, df => {
            if ((df.fieldNum === 74 || df.fieldNum === 574) && df.wireType === WIRE_TYPE.LEN) {
              if (wantMounts) {
                handledF74 = true;
                const newF74 = buildF74MountPayload(mountsByWidgetId.get(widgetId), df.value);
                if (newF74.equals(df.value)) return df;
                return encodeField(df.fieldNum, WIRE_TYPE.LEN, newF74);
              }
              if (remapMap.size > 0) {
                const rmRes = remapScriptIdsInF74Bytes(df.value, remapMap);
                if (rmRes.changed) {
                  remappedOnWidget += rmRes.remapCount;
                  return encodeField(df.fieldNum, WIRE_TYPE.LEN, rmRes.buffer);
                }
              }
            }
            return df;
          });
          if (detailRes.changed) {
            return encodeField(503, WIRE_TYPE.LEN, detailRes.buffer);
          }
        }

        return cf;
      });

      if (compRes.changed) {
        return encodeField(505, WIRE_TYPE.LEN, compRes.buffer);
      }
      return f;
    });

    const extraComponents = [];
    if (wantMounts && !handledF74) {
      const targetIds = mountsByWidgetId.get(widgetId);
      if (targetIds.length > 0) {
        const newF74 = buildF74MountPayload(targetIds, null);
        extraComponents.push(
          encodeField(505, WIRE_TYPE.LEN, encodeField(503, WIRE_TYPE.LEN, encodeField(74, WIRE_TYPE.LEN, newF74)))
        );
      }
    }
    if (wantName && !handledName) {
      const targetName = namesByWidgetId.get(widgetId);
      extraComponents.push(
        encodeField(505, WIRE_TYPE.LEN, encodeField(12, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.LEN, targetName)))
      );
    }

    const finalWidgetBuf =
      extraComponents.length > 0
        ? Buffer.concat([widgetRes.buffer, ...extraComponents])
        : widgetRes.buffer;

    const encodedWidget = encodeField(502, WIRE_TYPE.LEN, finalWidgetBuf);
    if (!encodedWidget.equals(entry.raw)) {
      modifiedEntryIndices.push(entryIdx);
      if (wantMounts) {
        applied.push({ kind: 'widgetMounts', widgetId, scriptIds: mountsByWidgetId.get(widgetId), changed: true });
      }
      if (wantName) {
        applied.push({ kind: 'widgetName', widgetId, name: namesByWidgetId.get(widgetId), changed: true });
      }
      if (remappedOnWidget > 0) {
        applied.push({ kind: 'remapMountScriptIds', widgetId, remapCount: remappedOnWidget, changed: true });
      }
      return encodedWidget;
    }

    if (wantMounts) {
      applied.push({ kind: 'widgetMounts', widgetId, scriptIds: mountsByWidgetId.get(widgetId), changed: false });
    }
    if (wantName) {
      applied.push({ kind: 'widgetName', widgetId, name: namesByWidgetId.get(widgetId), changed: false });
    }
    return entry;
  });

  if (!allowUnmatched) {
    for (const wid of mountsByWidgetId.keys()) {
      if (!seenMountWidgets.has(wid)) {
        throw new Error(`UI widgetMounts patch target widgetId=${wid} not found in f9`);
      }
    }
    for (const wid of namesByWidgetId.keys()) {
      if (!seenNameWidgets.has(wid)) {
        throw new Error(`UI widgetNames patch target widgetId=${wid} not found in f9`);
      }
    }
  }

  return {
    buffer: f9Res.buffer,
    changed: f9Res.changed,
    applied,
    modifiedEntryIndices,
  };
}

/**
 * Verify a repacked .gil archive against the original .gil archive and patch expectations.
 * Checks container framing, lossless Protobuf roundtrip, byte-level identity of all untouched
 * top-level sections, f50 sub-entry/sub-field byte preservation & SHA-256 parity, f9 untouched
 * widget byte preservation, and cross-table f9->f50 mount integrity.
 */
export function verifyPatchedGil(originalInput, patchedInput, context = {}) {
  const {
    modifiedTopFields = [],
    expectedScripts = null,
    modifiedF50EntryIndices = null,
    removedF50EntryIndices = null,
    modifiedF9EntryIndices = null,
    removedScriptIds = [],
    strictMounts = false,
    throwOnError = false,
  } = context;

  const origBuf = Buffer.isBuffer(originalInput) ? originalInput : Buffer.from(originalInput);
  const patchedBuf = Buffer.isBuffer(patchedInput) ? patchedInput : Buffer.from(patchedInput);
  const modifiedSet = new Set(modifiedTopFields.map(Number));
  const errors = [];
  const warnings = [];

  let origUnwrapped;
  let patchedUnwrapped;
  let containerValid = true;
  let headerPreserved = true;
  let protobufRoundtripValid = true;
  let untouchedTopFieldsValid = true;
  let f50Valid = true;
  let f9Valid = true;
  let mountIntegrityValid = true;

  try {
    origUnwrapped = unwrapContainer(origBuf, { expectedKind: CONTAINER_KIND.GIL, strict: true });
  } catch (err) {
    errors.push(`Original container invalid: ${err.message}`);
  }

  try {
    patchedUnwrapped = unwrapContainer(patchedBuf, { expectedKind: CONTAINER_KIND.GIL, strict: true });
  } catch (err) {
    containerValid = false;
    errors.push(`Patched container invalid: ${err.message}`);
  }

  if (origUnwrapped && patchedUnwrapped) {
    if (
      origUnwrapped.header.u1 !== patchedUnwrapped.header.u1 ||
      origUnwrapped.header.u2 !== patchedUnwrapped.header.u2 ||
      origUnwrapped.header.kind !== patchedUnwrapped.header.kind
    ) {
      headerPreserved = false;
      errors.push('Container header metadata (u1/u2/kind) mutated during repacking');
    }
  }

  let origFields = [];
  let patchedFields = [];
  if (origUnwrapped && patchedUnwrapped) {
    try {
      origFields = parseProtobuf(origUnwrapped.body);
      patchedFields = parseProtobuf(patchedUnwrapped.body);
      if (!Buffer.concat(patchedFields.map(f => f.raw)).equals(patchedUnwrapped.body)) {
        protobufRoundtripValid = false;
        errors.push('Patched Protobuf body failed lossless roundtrip concatenation check');
      }
    } catch (err) {
      protobufRoundtripValid = false;
      errors.push(`Protobuf parse failed: ${err.message}`);
    }
  }

  // Verify every untouched top-level field matches original raw bytes in exact original order
  const untouchedTopFields = [];
  if (origFields.length > 0 && patchedFields.length > 0) {
    const origUntouched = origFields.filter(f => !modifiedSet.has(f.fieldNum));
    const patchedUntouched = patchedFields.filter(f => !modifiedSet.has(f.fieldNum));

    if (origUntouched.length !== patchedUntouched.length) {
      untouchedTopFieldsValid = false;
      errors.push(
        `Untouched top-level field count mismatch: original ${origUntouched.length}, patched ${patchedUntouched.length}`
      );
    } else {
      for (let i = 0; i < origUntouched.length; i++) {
        const of = origUntouched[i];
        const pf = patchedUntouched[i];
        if (of.fieldNum !== pf.fieldNum) {
          untouchedTopFieldsValid = false;
          errors.push(`Untouched top-level field order drift at #${i}: f${of.fieldNum} vs f${pf.fieldNum}`);
          break;
        }
        if (!of.raw.equals(pf.raw)) {
          untouchedTopFieldsValid = false;
          const label = GIL_TOP_LEVEL_FIELDS[of.fieldNum] || `Field${of.fieldNum}`;
          errors.push(`Untouched top-level section f${of.fieldNum} (${label}) mutated unexpectedly`);
        } else {
          untouchedTopFields.push(of.fieldNum);
        }
      }
    }
  }

  // Verify f50 internal losslessness & script SHA-256 parity
  const scriptChecks = [];
  if (patchedFields.length > 0) {
    const origF50 = origFields.find(f => f.fieldNum === 50 && f.wireType === WIRE_TYPE.LEN)?.value || null;
    const patchedF50 = patchedFields.find(f => f.fieldNum === 50 && f.wireType === WIRE_TYPE.LEN)?.value || null;

    if (patchedF50) {
      const parsedScripts = parseGilClientScripts(patchedF50);
      const seenIds = new Set();
      for (const sc of parsedScripts) {
        if (sc.id !== null) {
          if (seenIds.has(sc.id)) {
            f50Valid = false;
            errors.push(`Duplicate script id ${sc.id} detected in repacked f50`);
          }
          seenIds.add(sc.id);
        }
      }

      if (modifiedSet.has(50)) {
        const origEntries = origF50 ? parseProtobuf(origF50) : [];
        const patchedEntries = parseProtobuf(patchedF50);
        const modIdxSet = new Set(modifiedF50EntryIndices || []);
        const remIdxSet = new Set(removedF50EntryIndices || []);

        // Verify untouched original non-f1 metadata (e.g. f2=1) is preserved byte-for-byte
        const origUntouchedNonF1 = origEntries.filter(e => e.fieldNum !== 1);
        const patchedNonF1 = patchedEntries.filter(e => e.fieldNum !== 1);
        if (origUntouchedNonF1.length > 0) {
          const origHadF2 = origUntouchedNonF1.some(e => e.fieldNum === 2 && e.wireType === WIRE_TYPE.VARINT);
          const extraAutoF2 = !origHadF2 && patchedNonF1.length === origUntouchedNonF1.length + 1
            && patchedNonF1[patchedNonF1.length - 1].fieldNum === 2
            && patchedNonF1[patchedNonF1.length - 1].wireType === WIRE_TYPE.VARINT;
          if (!extraAutoF2 && origUntouchedNonF1.length !== patchedNonF1.length) {
            f50Valid = false;
            errors.push(`f50 non-script field count mismatch: ${origUntouchedNonF1.length} vs ${patchedNonF1.length}`);
          } else {
            for (let i = 0; i < origUntouchedNonF1.length; i++) {
              if (!origUntouchedNonF1[i].raw.equals(patchedNonF1[i].raw)) {
                f50Valid = false;
                errors.push(`f50 non-script field f${origUntouchedNonF1[i].fieldNum} mutated unexpectedly`);
              }
            }
          }
        }

        // Verify untouched subfields (f1, f4, f6, f7, f8, unknown) inside modified f50.f1 entries
        const patchedF1ById = new Map();
        for (const pe of patchedEntries) {
          if (pe.fieldNum !== 1 || pe.wireType !== WIRE_TYPE.LEN) continue;
          const sub = parseProtobuf(pe.value);
          const idf = sub.find(s => s.fieldNum === 1 && s.wireType === WIRE_TYPE.VARINT);
          if (idf) patchedF1ById.set(Number(idf.value), { entry: pe, sub });
        }

        for (let i = 0; i < origEntries.length; i++) {
          const oe = origEntries[i];
          if (oe.fieldNum !== 1 || oe.wireType !== WIRE_TYPE.LEN) continue;
          if (remIdxSet.has(i)) continue;
          const origSub = parseProtobuf(oe.value);
          const idf = origSub.find(s => s.fieldNum === 1 && s.wireType === WIRE_TYPE.VARINT);
          const sid = idf ? Number(idf.value) : null;
          if (sid === null) continue;
          const matchedPatched = patchedF1ById.get(sid);

          if (!matchedPatched) {
            f50Valid = false;
            errors.push(`Original f50 script id=${sid} missing after repack`);
            continue;
          }

          if (!modIdxSet.has(i)) {
            if (!oe.raw.equals(matchedPatched.entry.raw)) {
              f50Valid = false;
              errors.push(`Untouched f50 script entry id=${sid} mutated unexpectedly`);
            }
          } else {
            // Every subfield other than f2/f3/f5 must remain byte-for-byte identical
            const origExtra = origSub.filter(s => ![2, 3, 5].includes(s.fieldNum));
            const patchedExtra = matchedPatched.sub.filter(s => ![2, 3, 5].includes(s.fieldNum));
            if (origExtra.length !== patchedExtra.length) {
              f50Valid = false;
              errors.push(`Extra/variable subfield count changed in modified script id=${sid}`);
            } else {
              for (let j = 0; j < origExtra.length; j++) {
                if (!origExtra[j].raw.equals(patchedExtra[j].raw)) {
                  f50Valid = false;
                  errors.push(
                    `Untouched subfield f${origExtra[j].fieldNum} mutated inside modified script id=${sid}`
                  );
                }
              }
            }
          }
        }

        if (Array.isArray(expectedScripts)) {
          if (parsedScripts.length !== expectedScripts.length) {
            f50Valid = false;
            errors.push(
              `Repacked f50 script count mismatch: got ${parsedScripts.length}, expected ${expectedScripts.length}`
            );
          } else {
            for (let i = 0; i < expectedScripts.length; i++) {
              const exp = expectedScripts[i];
              const act = parsedScripts[i];
              const ok =
                act.id === exp.id &&
                act.displayName === exp.displayName &&
                act.relPath === exp.relPath &&
                act.sha256 === exp.sha256;
              if (!ok) {
                f50Valid = false;
                errors.push(
                  `Repacked f50 script mismatch at #${i}: expected [${exp.id}] ${exp.relPath} (${exp.sha256.slice(0, 12)}), got [${act.id}] ${act.relPath} (${act.sha256.slice(0, 12)})`
                );
              }
              scriptChecks.push({
                id: act.id,
                displayName: act.displayName,
                relPath: act.relPath,
                sha256: act.sha256,
                status: exp.status,
                verified: ok,
              });
            }
          }
        }
      }
    } else if (Array.isArray(expectedScripts) && expectedScripts.length > 0) {
      f50Valid = false;
      errors.push(`Expected ${expectedScripts.length} scripts in f50, but f50 section is absent`);
    }
  }

  // Verify f9 untouched entries byte-level identity when f9 was patched
  if (modifiedSet.has(9) && origFields.length > 0 && patchedFields.length > 0) {
    const origF9 = origFields.find(f => f.fieldNum === 9 && f.wireType === WIRE_TYPE.LEN)?.value || null;
    const patchedF9 = patchedFields.find(f => f.fieldNum === 9 && f.wireType === WIRE_TYPE.LEN)?.value || null;
    if (origF9 && patchedF9) {
      const origF9Entries = parseProtobuf(origF9);
      const patchedF9Entries = parseProtobuf(patchedF9);
      const modF9Set = new Set(modifiedF9EntryIndices || []);
      if (origF9Entries.length !== patchedF9Entries.length) {
        f9Valid = false;
        errors.push(`f9 entry count changed unexpectedly: ${origF9Entries.length} vs ${patchedF9Entries.length}`);
      } else {
        for (let i = 0; i < origF9Entries.length; i++) {
          if (!modF9Set.has(i) && !origF9Entries[i].raw.equals(patchedF9Entries[i].raw)) {
            f9Valid = false;
            errors.push(`Untouched f9 entry #${i} (f${origF9Entries[i].fieldNum}) mutated unexpectedly`);
          }
        }
      }
    }
  }

  // High-level re-parse + cross-table f9->f50 mount integrity check
  const danglingMounts = [];
  if (containerValid && protobufRoundtripValid) {
    try {
      const reparsed = parseGil(patchedBuf, { strict: true });
      const validScriptIds = new Set(reparsed.scripts.map(s => s.id).filter(id => id !== null));
      const removedSet = new Set(removedScriptIds);
      for (const m of reparsed.ui.mounts) {
        if (!validScriptIds.has(m.scriptId)) {
          danglingMounts.push({
            widgetId: m.widgetId,
            widgetPath: m.widgetPath,
            scriptId: m.scriptId,
            causedByRemoval: removedSet.has(m.scriptId),
          });
        }
      }
      if (danglingMounts.length > 0) {
        const msg = `Detected ${danglingMounts.length} UI f74 mount(s) referencing missing f50 script IDs: ${danglingMounts
          .map(d => `widget[${d.widgetId}]->script[${d.scriptId}]`)
          .join(', ')}`;
        if (strictMounts) {
          mountIntegrityValid = false;
          errors.push(msg);
        } else {
          warnings.push(msg);
        }
      }
    } catch (err) {
      errors.push(`High-level parseGil re-parse failed: ${err.message}`);
    }
  }

  const report = {
    ok: errors.length === 0,
    containerValid,
    headerPreserved,
    protobufRoundtripValid,
    untouchedTopFieldsValid,
    f50Valid,
    f9Valid,
    mountIntegrityValid,
    originalSize: origBuf.length,
    patchedSize: patchedBuf.length,
    deltaBytes: patchedBuf.length - origBuf.length,
    byteIdentical: origBuf.equals(patchedBuf),
    modifiedTopFields: [...modifiedSet].sort((a, b) => a - b),
    untouchedTopFields,
    untouchedTopFieldCount: untouchedTopFields.length,
    scriptChecks,
    danglingMounts,
    warnings,
    errors,
  };

  if (throwOnError && !report.ok) {
    throw new Error(`Patched .gil verification failed:\n  - ${errors.join('\n  - ')}`);
  }

  return report;
}

/**
 * Losslessly patch a .gil buffer in memory, repack its 24-byte container, and verify output integrity.
 *
 * patchSpec:
 *   - scripts?: Array<{ op?: 'replace'|'upsert'|'add'|'remove', id?, relPath?, displayName?, source?, newRelPath?, newDisplayName? }>
 *   - ui?: { remapMountScriptIds?, widgetMounts?: [{ widgetId, scriptIds }], widgetNames?: [{ widgetId, name }] }
 *   - metadata?: { levelName?, levelDescription?, updatedTimestamp?, savedTimestamp?, touchTimestamps? }
 *   - rawSections?: Record<number, Buffer | { wireType, value }> | Map
 */
export function patchGil(input, patchSpec = {}, options = {}) {
  const {
    strict = true,
    verify = true,
    strictMounts = false,
    allowUnmatched = false,
    allowAmbiguous = false,
    autoAllocateIdStart = DEFAULT_AUTO_ALLOCATE_ID_START,
  } = options;

  const origBuf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const { header, body } = unwrapContainer(origBuf, { expectedKind: CONTAINER_KIND.GIL, strict });
  const topFields = parseProtobuf(body);

  const origF9Field = topFields.find(f => f.fieldNum === 9 && f.wireType === WIRE_TYPE.LEN);
  const origF50Field = topFields.find(f => f.fieldNum === 50 && f.wireType === WIRE_TYPE.LEN);

  // Build global used ID set (f50 scripts + f9 widgets) for collision-free GUID allocation
  const usedIds = new Set();
  for (const s of parseGilClientScripts(origF50Field?.value)) {
    if (s.id !== null) usedIds.add(s.id);
  }
  for (const w of parseGilUIControlGroup(origF9Field?.value).widgets) {
    if (w.id !== null) usedIds.add(w.id);
  }

  // Collect section replacements: fieldNum -> { wireType, value } (encoded only if actually changed)
  const topReplacements = new Map();
  const modifiedTopFields = new Set();

  // 1. Metadata patches (f2, f3, f40, f53)
  const meta = patchSpec.metadata || {};
  const metaApplied = [];
  if (meta.levelName !== undefined) {
    topReplacements.set(2, { wireType: WIRE_TYPE.LEN, value: Buffer.from(String(meta.levelName), 'utf8') });
    metaApplied.push({ fieldNum: 2, name: 'LevelName', value: String(meta.levelName) });
  }
  if (meta.levelDescription !== undefined) {
    topReplacements.set(3, { wireType: WIRE_TYPE.LEN, value: Buffer.from(String(meta.levelDescription), 'utf8') });
    metaApplied.push({ fieldNum: 3, name: 'LevelDescription', value: String(meta.levelDescription) });
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const updatedTs = meta.updatedTimestamp !== undefined ? Number(meta.updatedTimestamp) : (meta.touchTimestamps ? nowSec : undefined);
  const savedTs = meta.savedTimestamp !== undefined ? Number(meta.savedTimestamp) : (meta.touchTimestamps ? nowSec : undefined);
  if (updatedTs !== undefined) {
    topReplacements.set(40, { wireType: WIRE_TYPE.VARINT, value: updatedTs });
    metaApplied.push({ fieldNum: 40, name: 'UpdatedTimestamp', value: updatedTs });
  }
  if (savedTs !== undefined) {
    topReplacements.set(53, { wireType: WIRE_TYPE.VARINT, value: savedTs });
    metaApplied.push({ fieldNum: 53, name: 'SavedTimestamp', value: savedTs });
  }

  // 2. f50 ClientScripts patch
  let f50Result = null;
  if (Array.isArray(patchSpec.scripts) && patchSpec.scripts.length > 0) {
    f50Result = patchF50Bytes(origF50Field?.value || null, patchSpec.scripts, usedIds, {
      allowUnmatched,
      allowAmbiguous,
      autoAllocateIdStart,
    });
    if (f50Result.changed) {
      topReplacements.set(50, { wireType: WIRE_TYPE.LEN, value: f50Result.buffer });
    }
  }

  // 3. f9 UIControlGroup surgical patch
  let f9Result = null;
  if (patchSpec.ui) {
    f9Result = patchF9Bytes(origF9Field?.value || null, patchSpec.ui, { allowUnmatched });
    if (f9Result.changed) {
      topReplacements.set(9, { wireType: WIRE_TYPE.LEN, value: f9Result.buffer });
    }
  }

  // 4. Raw top-level section replacements (escape hatch)
  if (patchSpec.rawSections) {
    const rawEntries =
      patchSpec.rawSections instanceof Map
        ? [...patchSpec.rawSections.entries()]
        : Object.entries(patchSpec.rawSections);
    for (const [fnKey, payload] of rawEntries) {
      const fn = Number(fnKey);
      if (!Number.isInteger(fn) || fn <= 0) {
        throw new Error(`Invalid rawSections field number: ${fnKey}`);
      }
      if (Buffer.isBuffer(payload) || payload instanceof Uint8Array) {
        topReplacements.set(fn, { wireType: WIRE_TYPE.LEN, value: Buffer.from(payload) });
      } else if (payload && typeof payload === 'object' && payload.wireType !== undefined) {
        topReplacements.set(fn, { wireType: payload.wireType, value: payload.value });
      } else {
        throw new Error(`Invalid rawSections payload for f${fn}`);
      }
    }
  }

  // Reassemble top-level Protobuf preserving exact original field order & raw bytes for untouched sections
  const seenReplaced = new Set();
  const bodyRes = patchProtobuf(body, field => {
    if (!topReplacements.has(field.fieldNum) || seenReplaced.has(field.fieldNum)) {
      return field;
    }
    seenReplaced.add(field.fieldNum);
    const rep = topReplacements.get(field.fieldNum);
    const encoded = encodeField(field.fieldNum, rep.wireType, rep.value);
    if (encoded.equals(field.raw)) {
      return field;
    }
    modifiedTopFields.add(field.fieldNum);
    return encoded;
  });

  // Append any genuinely new top-level sections not present in original .gil (in ascending fieldNum order)
  const newTopFieldChunks = [];
  const missingFieldNums = [...topReplacements.keys()]
    .filter(fn => !seenReplaced.has(fn))
    .sort((a, b) => a - b);

  for (const fn of missingFieldNums) {
    const rep = topReplacements.get(fn);
    newTopFieldChunks.push(encodeField(fn, rep.wireType, rep.value));
    modifiedTopFields.add(fn);
  }

  const finalBody =
    newTopFieldChunks.length > 0
      ? Buffer.concat([bodyRes.buffer, ...newTopFieldChunks])
      : bodyRes.buffer;

  const changed = bodyRes.changed || newTopFieldChunks.length > 0;
  const outputBuffer = changed
    ? wrapContainer(finalBody, { kind: header.kind, u1: header.u1, u2: header.u2 })
    : Buffer.from(origBuf);

  const verification = verify
    ? verifyPatchedGil(origBuf, outputBuffer, {
        modifiedTopFields: [...modifiedTopFields],
        expectedScripts: f50Result?.expectedScripts ?? null,
        modifiedF50EntryIndices: f50Result?.modifiedEntryIndices ?? null,
        removedF50EntryIndices: f50Result?.removedEntryIndices ?? null,
        modifiedF9EntryIndices: f9Result?.modifiedEntryIndices ?? null,
        removedScriptIds: f50Result?.removedScriptIds ?? [],
        strictMounts,
        throwOnError: true,
      })
    : null;

  return {
    buffer: outputBuffer,
    changed,
    report: {
      changed,
      modifiedTopFields: [...modifiedTopFields].sort((a, b) => a - b),
      scripts: {
        applied: f50Result?.applied || [],
        unmatched: f50Result?.unmatched || [],
        removedScriptIds: f50Result?.removedScriptIds || [],
      },
      ui: {
        applied: f9Result?.applied || [],
      },
      metadata: metaApplied,
      originalSize: origBuf.length,
      patchedSize: outputBuffer.length,
      deltaBytes: outputBuffer.length - origBuf.length,
    },
    verification,
  };
}

function collectLuaFilesRecursive(rootDir, currentDir = rootDir, acc = []) {
  const entries = readdirSync(currentDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    const full = join(currentDir, ent.name);
    if (ent.isDirectory()) {
      collectLuaFilesRecursive(rootDir, full, acc);
    } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.lua')) {
      const rel = relative(rootDir, full).replace(/\\/g, '/');
      acc.push({ relPath: rel, fullPath: full });
    }
  }
  return acc;
}

/**
 * Load Lua script patch entries from a directory (e.g. output of extract-lua or a workspace lua dir).
 * Automatically uses gil-manifest.json in that directory (if present) to preserve script IDs.
 */
export function loadLuaDirPatches(luaDir, options = {}) {
  const {
    op = 'replace',
    useManifest = true,
    manifestPath = null,
  } = options;

  const absDir = resolve(luaDir);
  if (!existsSync(absDir)) {
    throw new Error(`Lua directory does not exist: ${absDir}`);
  }

  const manifestByPath = new Map();
  const resolvedManifest = manifestPath ? resolve(manifestPath) : join(absDir, 'gil-manifest.json');
  if (useManifest && existsSync(resolvedManifest)) {
    const manifest = JSON.parse(readFileSync(resolvedManifest, 'utf8'));
    for (const s of manifest.scripts || []) {
      const key = normalizeMatchPath(s.relPath);
      if (key) {
        manifestByPath.set(key.toLowerCase(), s);
      }
    }
  }

  const luaFiles = collectLuaFilesRecursive(absDir);
  const scripts = luaFiles.map(file => {
    const norm = normalizeMatchPath(file.relPath);
    const meta = manifestByPath.get(norm.toLowerCase()) || null;
    const source = readFileSync(file.fullPath, 'utf8');
    return {
      op,
      ...(meta?.id != null ? { id: meta.id } : {}),
      relPath: meta?.relPath || file.relPath,
      ...(meta?.displayName ? { displayName: meta.displayName } : {}),
      source,
      sourceFile: file.fullPath,
    };
  });

  return {
    patchSpec: { scripts },
    summary: {
      luaDir: absDir,
      usedManifest: manifestByPath.size > 0 ? resolvedManifest : null,
      fileCount: scripts.length,
    },
  };
}

/**
 * Load Lua script patches from a Miliastra Simulator .save.json archive (qxqy-simulator-save).
 * Follows simulator resolution contract: non-empty inline source takes precedence;
 * otherwise reads the referenced workspace path file. Also audits pending controlGuidChanges
 * and inline-vs-disk source mismatches.
 */
export function loadSimulatorSavePatches(savePathOrObject, options = {}) {
  const {
    op = 'replace',
    workspaceDir = null,
    strictGuidCheck = false,
  } = options;

  let saveObj;
  let resolvedSavePath = null;
  let baseWorkspace = workspaceDir ? resolve(workspaceDir) : null;

  if (typeof savePathOrObject === 'string') {
    resolvedSavePath = resolve(savePathOrObject);
    saveObj = JSON.parse(readFileSync(resolvedSavePath, 'utf8'));
    if (!baseWorkspace) {
      baseWorkspace = dirname(resolvedSavePath);
    }
  } else if (savePathOrObject && typeof savePathOrObject === 'object') {
    saveObj = savePathOrObject;
  } else {
    throw new Error('loadSimulatorSavePatches requires a .save.json file path or parsed object');
  }

  const warnings = [];
  const pendingChanges = Array.isArray(saveObj.controlGuidChanges) ? saveObj.controlGuidChanges : [];
  if (pendingChanges.length > 0) {
    const msg = `Simulator save has ${pendingChanges.length} unacknowledged controlGuidChanges; verify Lua GUID references before deploying .gil`;
    if (strictGuidCheck) {
      throw new Error(msg);
    }
    warnings.push(msg);
  }

  const rawScripts = Array.isArray(saveObj.assets?.scripts)
    ? saveObj.assets.scripts
    : Array.isArray(saveObj.scripts)
      ? saveObj.scripts
      : [];

  const scriptSyncCfg = saveObj.scriptSync || null;
  const syncWorkspaceSubdir = scriptSyncCfg?.workspaceDir ? String(scriptSyncCfg.workspaceDir).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : '';
  const syncClientSubdir = scriptSyncCfg?.clientSubdir ? String(scriptSyncCfg.clientSubdir).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : '';

  const scripts = [];
  const skipped = [];

  for (const s of rawScripts) {
    if (!s || typeof s !== 'object') continue;
    const rawPath = String(s.path || s.relPath || '').trim();
    const displayName = String(s.name || s.displayName || '').trim();
    const hasInline = typeof s.source === 'string' && s.source.trim().length > 0;

    // Resolve external file path if workspace is known
    let diskPath = null;
    let diskSource = null;
    if (rawPath) {
      if (isAbsolute(rawPath) && existsSync(rawPath)) {
        diskPath = rawPath;
      } else if (baseWorkspace) {
        const direct = resolve(baseWorkspace, rawPath);
        if (existsSync(direct)) {
          diskPath = direct;
        } else if (syncWorkspaceSubdir) {
          const underSub = resolve(baseWorkspace, syncWorkspaceSubdir, rawPath);
          if (existsSync(underSub)) diskPath = underSub;
        }
      }
      if (diskPath) {
        diskSource = readFileSync(diskPath, 'utf8');
      }
    }

    let resolvedSource = null;
    let sourceOrigin = 'empty';
    if (hasInline) {
      resolvedSource = s.source;
      sourceOrigin = 'inline';
      if (diskSource !== null && diskSource !== s.source) {
        warnings.push(
          `Script "${rawPath || displayName}" has different inline source vs disk file (${diskPath}); used inline source per simulator precedence`
        );
      }
    } else if (diskSource !== null) {
      resolvedSource = diskSource;
      sourceOrigin = 'file';
    } else if (typeof s.source === 'string') {
      resolvedSource = s.source;
      sourceOrigin = 'empty';
    }

    if (resolvedSource === null) {
      skipped.push({ name: displayName, path: rawPath, reason: 'No inline source and disk file not found' });
      continue;
    }

    // Build path match candidates respecting scriptSync mapping
    const matchCandidates = [];
    if (rawPath) {
      const normRaw = normalizeMatchPath(rawPath);
      if (normRaw) matchCandidates.push(normRaw);
      if (syncWorkspaceSubdir && normRaw.toLowerCase().startsWith(`${syncWorkspaceSubdir.toLowerCase()}/`)) {
        const stripped = normRaw.slice(syncWorkspaceSubdir.length + 1);
        if (stripped) {
          matchCandidates.push(stripped);
          if (syncClientSubdir) {
            matchCandidates.push(`${syncClientSubdir}/${stripped}`);
          }
        }
      } else if (syncClientSubdir && !normRaw.toLowerCase().startsWith(`${syncClientSubdir.toLowerCase()}/`)) {
        matchCandidates.push(`${syncClientSubdir}/${normRaw}`);
      }
    }

    // Numeric GUID if present on simulator script
    let numericId = undefined;
    for (const candidateId of [s.guid, s.scriptGuid, s.id]) {
      if (typeof candidateId === 'number' && Number.isInteger(candidateId) && candidateId > 0) {
        numericId = candidateId;
        break;
      }
      if (typeof candidateId === 'string' && /^\d+$/.test(candidateId.trim())) {
        numericId = Number(candidateId.trim());
        break;
      }
    }

    scripts.push({
      op,
      ...(numericId !== undefined ? { id: numericId } : {}),
      relPath: rawPath || (displayName ? `${stripLuaExt(displayName)}.lua` : ''),
      ...(displayName ? { displayName } : {}),
      ...(matchCandidates.length > 0 ? { matchCandidates: [...new Set(matchCandidates)] } : {}),
      source: resolvedSource,
      sourceOrigin,
    });
  }

  return {
    patchSpec: { scripts },
    summary: {
      savePath: resolvedSavePath,
      workspaceDir: baseWorkspace,
      scriptCount: scripts.length,
      skippedCount: skipped.length,
      skipped,
      pendingControlGuidChangeCount: pendingChanges.length,
    },
    warnings,
  };
}

/**
 * High-level file-to-file .gil patcher with safe write semantics.
 * Refuses accidental in-place overwrite unless options.inPlace === true (in which case writes atomically).
 */
export function patchGilFile(inputPath, outputPath, patchSpec = {}, options = {}) {
  const { dryRun = false, inPlace = false, ...patchOptions } = options;
  const absIn = resolve(inputPath);
  const absOut = outputPath ? resolve(outputPath) : null;

  if (!dryRun && !absOut) {
    throw new Error('patchGilFile requires outputPath unless dryRun is true');
  }
  if (!dryRun && absOut === absIn && !inPlace) {
    throw new Error(`Refusing to overwrite input .gil in-place without inPlace=true: ${absIn}`);
  }

  const origBuf = readFileSync(absIn);
  const result = patchGil(origBuf, patchSpec, patchOptions);

  let written = false;
  if (!dryRun && absOut) {
    mkdirSync(dirname(absOut), { recursive: true });
    if (absOut === absIn) {
      const tmpOut = `${absOut}.tmp-${process.pid}-${Date.now()}`;
      try {
        writeFileSync(tmpOut, result.buffer);
        renameSync(tmpOut, absOut);
      } catch (err) {
        try {
          if (existsSync(tmpOut)) unlinkSync(tmpOut);
        } catch {}
        throw err;
      }
    } else {
      writeFileSync(absOut, result.buffer);
    }
    written = true;
  }

  return {
    inputPath: absIn,
    outputPath: absOut,
    dryRun,
    written,
    changed: result.changed,
    report: result.report,
    verification: result.verification,
  };
}

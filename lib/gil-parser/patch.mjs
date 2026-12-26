// SPDX-License-Identifier: GPL-3.0-or-later
// Lossless partial patcher, repacker, simulator bridge loader, and verifier for 7.2.0 .gil archives.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import { CONTAINER_KIND, unwrapContainer, wrapContainer } from './container.mjs';
import {
  WIRE_TYPE,
  encodeField,
  parseProtobuf,
  patchProtobuf,
  tryParseProtobuf,
} from './protobuf.mjs';
import {
  normalizeRelLuaPath,
  parseGilClientScripts,
  parseGilUIControlGroup,
} from './gil.mjs';
import { verifyPatchedGil } from './patch-verify.mjs';
import {
  loadLuaDirPatches,
  loadSimulatorSavePatches,
  normalizeMatchPath,
} from './patch-loaders.mjs';

export {
  loadLuaDirPatches,
  loadSimulatorSavePatches,
  normalizeMatchPath,
  verifyPatchedGil,
};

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
      const prev = actionsByEntryIndex.get(match.entryIndex);
      if (prev) {
        if (prev.type === 'remove') {
          continue;
        }
        throw new Error(`Conflicting script patches targeting entry #${match.entryIndex} (${match.relPath}): ${prev.type} vs remove`);
      }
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

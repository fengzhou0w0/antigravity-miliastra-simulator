// SPDX-License-Identifier: GPL-3.0-or-later
// Lossless integrity verifier for patched 7.2.0 .gil archives.

import { CONTAINER_KIND, unwrapContainer } from './container.mjs';
import { WIRE_TYPE, parseProtobuf } from './protobuf.mjs';
import { GIL_TOP_LEVEL_FIELDS, parseGil, parseGilClientScripts } from './gil.mjs';

/**
 * Verify a patched .gil buffer against its original buffer.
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

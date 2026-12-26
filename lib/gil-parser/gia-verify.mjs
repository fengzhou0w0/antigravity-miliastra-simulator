// SPDX-License-Identifier: GPL-3.0-or-later
// Structural & byte-level integrity verifier for .gia-injected .gil archives.

import { CONTAINER_KIND, unwrapContainer } from './container.mjs';
import { parseGil } from './gil.mjs';
import { WIRE_TYPE, parseProtobuf } from './protobuf.mjs';
import { parseRawF9 } from './ui-catalog.mjs';

/**
 * Verify an injected .gil archive against the original .gil archive:
 *   - Valid container framing & header metadata
 *   - 100% lossless Protobuf body roundtrip
 *   - 100% byte-identical untouched top-level sections
 *   - 100% byte-identical untouched f9 widgets
 *   - Zero duplicate widget IDs, zero dangling rootIds / parent / children / rootChildRef / f9->f50 mounts
 */
export function verifyInjectedGil(originalInput, patchedInput, context = {}) {
  const {
    untouchedWidgetIds = null,
    injectedWidgetIds = null,
    allowedModifiedTopFields = [9, 50],
    strictMounts = true,
    strictTemplateRefs = true,
    throwOnError = false,
  } = context;

  const origBuf = Buffer.isBuffer(originalInput) ? originalInput : Buffer.from(originalInput);
  const patchedBuf = Buffer.isBuffer(patchedInput) ? patchedInput : Buffer.from(patchedInput);
  const allowedSet = new Set(allowedModifiedTopFields.map(Number));
  const errors = [];
  const warnings = [];

  let origUnwrapped;
  let patchedUnwrapped;
  try {
    origUnwrapped = unwrapContainer(origBuf, { expectedKind: CONTAINER_KIND.GIL, strict: true });
    patchedUnwrapped = unwrapContainer(patchedBuf, { expectedKind: CONTAINER_KIND.GIL, strict: true });
  } catch (err) {
    errors.push(`Container validation failed: ${err.message}`);
  }

  if (origUnwrapped && patchedUnwrapped) {
    if (
      origUnwrapped.header.u1 !== patchedUnwrapped.header.u1 ||
      origUnwrapped.header.u2 !== patchedUnwrapped.header.u2 ||
      origUnwrapped.header.kind !== patchedUnwrapped.header.kind
    ) {
      errors.push('Container header metadata (u1/u2/kind) changed');
    }
  }

  let untouchedTopFieldCount = 0;
  let untouchedWidgetCount = 0;

  if (origUnwrapped && patchedUnwrapped) {
    const origTop = parseProtobuf(origUnwrapped.body);
    const patchedTop = parseProtobuf(patchedUnwrapped.body);
    if (!Buffer.concat(patchedTop.map(f => f.raw)).equals(patchedUnwrapped.body)) {
      errors.push('Patched .gil Protobuf body failed lossless roundtrip concatenation');
    }

    const origByNum = new Map();
    for (const f of origTop) {
      if (!origByNum.has(f.fieldNum)) origByNum.set(f.fieldNum, []);
      origByNum.get(f.fieldNum).push(f.raw);
    }
    const patchedByNum = new Map();
    for (const f of patchedTop) {
      if (!patchedByNum.has(f.fieldNum)) patchedByNum.set(f.fieldNum, []);
      patchedByNum.get(f.fieldNum).push(f.raw);
    }

    for (const [fnum, origRaws] of origByNum.entries()) {
      if (allowedSet.has(fnum)) continue;
      const patchedRaws = patchedByNum.get(fnum) || [];
      if (origRaws.length !== patchedRaws.length || origRaws.some((b, i) => !b.equals(patchedRaws[i]))) {
        errors.push(`Untouched top-level field f${fnum} changed unexpectedly`);
      } else {
        untouchedTopFieldCount += origRaws.length;
      }
    }
    for (const fnum of patchedByNum.keys()) {
      if (!allowedSet.has(fnum) && !origByNum.has(fnum)) {
        errors.push(`Unexpected new top-level field f${fnum} added`);
      }
    }

    // f9 structural & byte-preservation verification
    const origF9Field = origTop.find(f => f.fieldNum === 9 && f.wireType === WIRE_TYPE.LEN);
    const patchedF9Field = patchedTop.find(f => f.fieldNum === 9 && f.wireType === WIRE_TYPE.LEN);
    const origRawF9 = parseRawF9(origF9Field ? origF9Field.value : Buffer.alloc(0));
    const patchedRawF9 = parseRawF9(patchedF9Field ? patchedF9Field.value : Buffer.alloc(0));

    // Check duplicate widget IDs
    const seenIds = new Set();
    for (const w of patchedRawF9.widgets) {
      if (w.id === null) continue;
      if (seenIds.has(w.id)) {
        errors.push(`Duplicate widget ID in patched f9: ${w.id}`);
      }
      seenIds.add(w.id);
    }

    // Check untouched widgets byte identity
    if (untouchedWidgetIds) {
      for (const wid of untouchedWidgetIds) {
        const origW = origRawF9.widgetById.get(wid);
        const patchedW = patchedRawF9.widgetById.get(wid);
        if (!origW) continue;
        if (!patchedW) {
          errors.push(`Untouched widget ${wid} disappeared from patched f9`);
        } else if (!origW.rawBytes.equals(patchedW.rawBytes)) {
          errors.push(`Untouched widget ${wid} bytes changed unexpectedly`);
        } else {
          untouchedWidgetCount++;
        }
      }
    }

    // Check dangling rootIds, parent, children, rootChildRef
    for (const rid of patchedRawF9.rootIds) {
      if (!patchedRawF9.widgetById.has(rid)) {
        errors.push(`Dangling rootId=${rid} in patched f9.f501`);
      }
    }
    for (const w of patchedRawF9.widgets) {
      if (w.parentId !== null && !patchedRawF9.widgetById.has(w.parentId)) {
        errors.push(`Widget ${w.id} (${w.name}) has dangling parentId=${w.parentId}`);
      }
      for (const cid of w.children) {
        if (!patchedRawF9.widgetById.has(cid)) {
          errors.push(`Widget ${w.id} (${w.name}) has dangling childId=${cid}`);
        }
      }
      if (w.rootChildRef !== null && !patchedRawF9.widgetById.has(w.rootChildRef)) {
        errors.push(`Server container ${w.id} (${w.name}) has dangling rootChildRef=${w.rootChildRef}`);
      }
      const isInjected = injectedWidgetIds ? injectedWidgetIds.has(w.id) : true;
      for (const refId of w.templateRefIds || []) {
        if (!patchedRawF9.widgetById.has(refId)) {
          const msg = `Widget ${w.id} (${w.name}) has dangling template reference target=${refId}`;
          if (strictTemplateRefs && isInjected) errors.push(msg);
          else warnings.push(msg);
        }
      }
      for (const itemTplId of w.gridItemTemplateIds || []) {
        if (!patchedRawF9.widgetById.has(itemTplId)) {
          const msg = `Grid widget ${w.id} (${w.name}) has dangling grid item template target=${itemTplId}`;
          if (strictTemplateRefs && isInjected) errors.push(msg);
          else warnings.push(msg);
        }
      }
    }

    // Check f9 -> f50 script mount integrity
    const parsedPatched = parseGil(patchedBuf);
    const validScriptIds = new Set(parsedPatched.scripts.map(s => s.id).filter(id => id !== null));
    for (const m of parsedPatched.ui.mounts) {
      if (!validScriptIds.has(m.scriptId)) {
        const msg = `Dangling script mount on widget ${m.widgetId} (${m.widgetName}): scriptId=${m.scriptId} not found in f50`;
        if (strictMounts) errors.push(msg);
        else warnings.push(msg);
      }
    }
  }

  const result = {
    ok: errors.length === 0,
    untouchedTopFieldCount,
    untouchedWidgetCount,
    errors,
    warnings,
  };

  if (throwOnError && !result.ok) {
    throw new Error(`Injected .gil verification failed:\n- ${errors.join('\n- ')}`);
  }

  return result;
}

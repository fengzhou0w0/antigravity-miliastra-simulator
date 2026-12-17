// SPDX-License-Identifier: GPL-3.0-or-later
// UI widget tree & script diff preview calculator for .gil injection dry-run confirmation.

import { parseGil } from './gil.mjs';
import { parseRawF9 } from './ui-catalog.mjs';
import { CONTAINER_KIND, unwrapContainer } from './container.mjs';
import { WIRE_TYPE, parseProtobuf } from './protobuf.mjs';

function extractRawF9Map(gilBuf) {
  const { body } = unwrapContainer(gilBuf, { expectedKind: CONTAINER_KIND.GIL, strict: false });
  const top = parseProtobuf(body);
  const f9Field = top.find(f => f.fieldNum === 9 && f.wireType === WIRE_TYPE.LEN);
  const rawF9 = parseRawF9(f9Field ? f9Field.value : Buffer.alloc(0));
  return rawF9.widgetById;
}

function buildWidgetPathMap(widgets) {
  const byId = new Map();
  for (const w of widgets || []) {
    if (w.id != null) byId.set(w.id, w);
  }
  const cache = new Map();
  function resolvePath(id, depth = 0) {
    if (cache.has(id)) return cache.get(id);
    if (depth > 32) return `#${id}`;
    const w = byId.get(id);
    if (!w) return `#${id}`;
    const label = w.name || w.primaryKind || w.kindName || `#${id}`;
    const p = w.parentId != null && byId.has(w.parentId)
      ? `${resolvePath(w.parentId, depth + 1)} / ${label}`
      : label;
    cache.set(id, p);
    return p;
  }
  for (const id of byId.keys()) resolvePath(id);
  return { byId, paths: cache };
}

/**
 * Compute a structured before/after UI tree & script diff between an original .gil buffer
 * and the candidate injected .gil buffer.
 */
export function computeGilUiInjectDiff(origGilBuf, patchedGilBuf, injectReport = null) {
  const before = parseGil(origGilBuf);
  const after = parseGil(patchedGilBuf);

  const beforeRawById = extractRawF9Map(origGilBuf);
  const afterRawById = extractRawF9Map(patchedGilBuf);

  const beforeMap = buildWidgetPathMap(before.ui?.widgets || []);
  const afterMap = buildWidgetPathMap(after.ui?.widgets || []);

  const addedWidgets = [];
  const removedWidgets = [];
  const modifiedWidgets = [];
  let untouchedCount = 0;

  for (const [id, aw] of afterMap.byId.entries()) {
    const bw = beforeMap.byId.get(id);
    const awKindName = aw.primaryKind || aw.kindName || String(aw.primaryKindCode ?? aw.kind ?? '');
    const awMounts = aw.mountedScriptIds || aw.scriptIds || [];
    if (!bw) {
      addedWidgets.push({
        id,
        name: aw.name || '',
        kindName: awKindName,
        parentId: aw.parentId ?? null,
        path: afterMap.paths.get(id) || aw.name || `#${id}`,
        mountCount: awMounts.length,
      });
    } else {
      const bRaw = beforeRawById.get(id)?.rawBytes;
      const aRaw = afterRawById.get(id)?.rawBytes;
      const rawChanged = bRaw && aRaw ? !bRaw.equals(aRaw) : (bw.name !== aw.name || bw.parentId !== aw.parentId);
      if (rawChanged) {
        const bwKindName = bw.primaryKind || bw.kindName || String(bw.primaryKindCode ?? bw.kind ?? '');
        const bwMounts = bw.mountedScriptIds || bw.scriptIds || [];
        modifiedWidgets.push({
          id,
          beforeName: bw.name || '',
          afterName: aw.name || '',
          kindName: awKindName || bwKindName,
          beforeParentId: bw.parentId ?? null,
          afterParentId: aw.parentId ?? null,
          beforeMountCount: bwMounts.length,
          afterMountCount: awMounts.length,
          path: afterMap.paths.get(id) || aw.name || `#${id}`,
        });
      } else {
        untouchedCount++;
      }
    }
  }

  for (const [id, bw] of beforeMap.byId.entries()) {
    if (!afterMap.byId.has(id)) {
      removedWidgets.push({
        id,
        name: bw.name || '',
        kindName: bw.primaryKind || bw.kindName || String(bw.primaryKindCode ?? bw.kind ?? ''),
        parentId: bw.parentId ?? null,
        path: beforeMap.paths.get(id) || bw.name || `#${id}`,
      });
    }
  }

  // Script diff
  const beforeScripts = new Map((before.scripts || []).map(s => [s.id, s]));
  const afterScripts = new Map((after.scripts || []).map(s => [s.id, s]));
  const addedScripts = [];
  const updatedScripts = [];
  const removedScripts = [];

  for (const [id, as] of afterScripts.entries()) {
    const bs = beforeScripts.get(id);
    if (!bs) {
      addedScripts.push({ id, displayName: as.displayName, relPath: as.relPath });
    } else if (bs.sha256 !== as.sha256 || bs.relPath !== as.relPath || bs.displayName !== as.displayName) {
      updatedScripts.push({ id, displayName: as.displayName, relPath: as.relPath });
    }
  }
  for (const [id, bs] of beforeScripts.entries()) {
    if (!afterScripts.has(id)) {
      removedScripts.push({ id, displayName: bs.displayName, relPath: bs.relPath });
    }
  }

  const ledger = injectReport?.guidRemapLedger;
  const guidRemaps = [];
  if (Array.isArray(ledger?.controlChanges)) {
    for (const c of ledger.controlChanges) {
      guidRemaps.push({
        kind: c.kind || 'widget',
        oldGuid: c.oldGuid,
        newGuid: c.newGuid,
        name: c.controlName || '',
      });
    }
  }
  if (Array.isArray(ledger?.scriptChanges)) {
    for (const s of ledger.scriptChanges) {
      guidRemaps.push({
        kind: 'script',
        oldGuid: s.oldGuid,
        newGuid: s.newGuid,
        name: s.relPath || '',
      });
    }
  }
  if (guidRemaps.length === 0 && Array.isArray(ledger?.entries)) {
    for (const e of ledger.entries) {
      guidRemaps.push({
        kind: e.kind || 'widget',
        oldGuid: e.oldGuid,
        newGuid: e.newGuid,
        name: e.name || '',
      });
    }
  }

  return {
    summary: {
      beforeWidgetCount: beforeMap.byId.size,
      afterWidgetCount: afterMap.byId.size,
      addedCount: addedWidgets.length,
      removedCount: removedWidgets.length,
      modifiedCount: modifiedWidgets.length,
      untouchedCount,
      beforeScriptCount: beforeScripts.size,
      afterScriptCount: afterScripts.size,
      addedScriptCount: addedScripts.length,
      updatedScriptCount: updatedScripts.length,
      removedScriptCount: removedScripts.length,
      guidRemapCount: guidRemaps.length,
    },
    addedWidgets,
    modifiedWidgets,
    removedWidgets,
    scripts: {
      added: addedScripts,
      updated: updatedScripts,
      removed: removedScripts,
    },
    guidRemaps,
  };
}

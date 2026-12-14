// SPDX-License-Identifier: GPL-3.0-or-later
// Lossless bidirectional bridge between Miliastra Wonderland .gil (f9/f50) and standard .gia packages.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { CONTAINER_KIND, unwrapContainer, wrapContainer } from './container.mjs';
import { normalizeRelLuaPath, parseGil } from './gil.mjs';
import {
  DEFAULT_AUTO_ALLOCATE_ID_START,
  GIL_SCRIPT_GUID_MAX,
  GIL_SCRIPT_GUID_MIN,
  normalizeMatchPath,
  patchGil,
} from './patch.mjs';
import {
  WIRE_TYPE,
  decodePackedVarints,
  encodeField,
  encodePackedVarints,
  parseProtobuf,
  patchProtobuf,
  tryParseProtobuf,
} from './protobuf.mjs';
import {
  catalogGilUiUnits,
  inspectRawUiWidget,
  parseRawF9,
  resolveUnitDependencyClosure,
  selectGilUiUnits,
} from './ui-catalog.mjs';
import {
  buildGuidRemapLedger,
  calibrateLuaScriptList,
  formatGuidCalibrationPrompt,
} from './lua-guid-calibrator.mjs';

export const GIA_UNIT_WHICH = Object.freeze({
  CHILD_WIDGET: 15,
  SERVER_CONTAINER: 21,
  SCRIPT_MAPPING: 69,
  CLIENT_TEMPLATE: 70,
});

export const BRIDGE_SCHEMA_VERSION = 1;
export const DEFAULT_GIA_GAME_VERSION = '7.1.0';

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function encodeGraphId(id, cls = 1, type = 8) {
  const parts = [];
  if (cls !== null && cls !== undefined && cls !== 0) {
    parts.push(encodeField(2, WIRE_TYPE.VARINT, cls));
  }
  if (type !== null && type !== undefined && type !== 0) {
    parts.push(encodeField(3, WIRE_TYPE.VARINT, type));
  }
  parts.push(encodeField(4, WIRE_TYPE.VARINT, id));
  return Buffer.concat(parts);
}

function buildInfoGuidEntry(guid) {
  return Buffer.concat([
    encodeField(11, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.VARINT, guid)),
    encodeField(501, WIRE_TYPE.VARINT, 1),
    encodeField(502, WIRE_TYPE.VARINT, 5),
  ]);
}

function buildInfoIndexEntry(indexVal) {
  return Buffer.concat([
    encodeField(12, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.VARINT, indexVal)),
    encodeField(501, WIRE_TYPE.VARINT, 2),
    encodeField(502, WIRE_TYPE.VARINT, 6),
  ]);
}

function buildInfoRelatedEntry(relatedGuids = []) {
  const inner = relatedGuids.length > 0
    ? encodeField(501, WIRE_TYPE.LEN, encodePackedVarints(relatedGuids))
    : Buffer.alloc(0);
  return Buffer.concat([
    encodeField(14, WIRE_TYPE.LEN, inner),
    encodeField(501, WIRE_TYPE.VARINT, 4),
    encodeField(502, WIRE_TYPE.VARINT, 4),
  ]);
}

function buildScriptGraphUnit(script) {
  const mappingParts = [
    encodeField(1, WIRE_TYPE.VARINT, script.id),
    encodeField(2, WIRE_TYPE.LEN, script.displayName || basename(script.relPath || `script_${script.id}`, '.lua')),
    encodeField(3, WIRE_TYPE.LEN, script.relPath || `script_${script.id}.lua`),
  ];
  if (script.source && script.source.length > 0) {
    mappingParts.push(encodeField(5, WIRE_TYPE.LEN, script.source));
  }
  const mappingBytes = Buffer.concat(mappingParts);
  const scriptWrapper = encodeField(1, WIRE_TYPE.LEN, mappingBytes);

  return Buffer.concat([
    encodeField(1, WIRE_TYPE.LEN, encodeGraphId(script.id, 30, 0)),
    encodeField(3, WIRE_TYPE.LEN, script.displayName || `script_${script.id}`),
    encodeField(5, WIRE_TYPE.VARINT, GIA_UNIT_WHICH.SCRIPT_MAPPING),
    encodeField(35, WIRE_TYPE.LEN, scriptWrapper),
  ]);
}

function buildUiGraphUnit({ guid, name, which, relatedIds = [], contentBytes }) {
  const parts = [
    encodeField(1, WIRE_TYPE.LEN, encodeGraphId(guid, 1, 8)),
  ];
  for (const rid of relatedIds) {
    parts.push(encodeField(2, WIRE_TYPE.LEN, encodeGraphId(rid, 1, 8)));
  }
  if (name) {
    parts.push(encodeField(3, WIRE_TYPE.LEN, name));
  }
  parts.push(encodeField(5, WIRE_TYPE.VARINT, which));
  parts.push(encodeField(19, WIRE_TYPE.LEN, encodeField(1, WIRE_TYPE.LEN, contentBytes)));
  return Buffer.concat(parts);
}

function allocateNextSafeId(usedIds, startAt = DEFAULT_AUTO_ALLOCATE_ID_START) {
  let candidate = Math.max(GIL_SCRIPT_GUID_MIN, Number(startAt) || DEFAULT_AUTO_ALLOCATE_ID_START);
  while (usedIds.has(candidate) && candidate <= GIL_SCRIPT_GUID_MAX) {
    candidate++;
  }
  if (candidate > GIL_SCRIPT_GUID_MAX) {
    throw new Error(`No available GUID in range ${GIL_SCRIPT_GUID_MIN}..${GIL_SCRIPT_GUID_MAX}`);
  }
  usedIds.add(candidate);
  return candidate;
}

function allocateNextInfoIndex(usedIndices, preferred = null) {
  if (Number.isInteger(preferred) && preferred > 0 && !usedIndices.has(preferred)) {
    usedIndices.add(preferred);
    return preferred;
  }
  let idx = 1;
  while (usedIndices.has(idx)) idx++;
  usedIndices.add(idx);
  return idx;
}

/**
 * Prepare a raw .gil widget buffer for export into .gia ContentWrapper.
 * - For server container (which=21): strips layout parent (f504) and ensures standard .gia info entries (guid, index=1, related=[]).
 * - For client template root (which=70): strips parent (f504) if any, preserves info entries (ensuring guid/index/related).
 * - For child widgets (which=15): preserves raw bytes verbatim.
 */
function normalizeWidgetBytesForGia(widget, role, options = {}) {
  const { templateIndexFallback = 1 } = options;
  if (role === 'child') {
    return widget.rawBytes;
  }

  const fields = parseProtobuf(widget.rawBytes);
  const kept = [];
  let hasInfoGuid = false;
  let hasInfoIndex = false;
  let hasInfoRelated = false;

  for (const f of fields) {
    // Top-level .gia graph units (which=21 or which=70) have no outer layout parent
    if (f.fieldNum === 504 && f.wireType === WIRE_TYPE.VARINT) continue;
    if (role === 'server-container' && f.fieldNum === 503 && f.wireType === WIRE_TYPE.LEN) {
      // Server container in .gia keeps empty children; client root is linked via rootChildRef (f73)
      continue;
    }
    if (f.fieldNum === 502 && f.wireType === WIRE_TYPE.LEN) {
      const sub = tryParseProtobuf(f.value);
      const t = sub?.find(x => x.fieldNum === 501 && x.wireType === WIRE_TYPE.VARINT);
      const typeNum = t ? Number(t.value) : null;
      if (typeNum === 1) hasInfoGuid = true;
      if (typeNum === 2) hasInfoIndex = true;
      if (typeNum === 4) hasInfoRelated = true;
    }
    kept.push(f.raw);
  }

  const extraInfos = [];
  if (!hasInfoGuid && widget.id !== null) {
    extraInfos.push(encodeField(502, WIRE_TYPE.LEN, buildInfoGuidEntry(widget.id)));
  }
  if (!hasInfoIndex) {
    const idx = role === 'server-container' ? 1 : (widget.infoIndex || templateIndexFallback);
    extraInfos.push(encodeField(502, WIRE_TYPE.LEN, buildInfoIndexEntry(idx)));
  }
  if (!hasInfoRelated) {
    extraInfos.push(encodeField(502, WIRE_TYPE.LEN, buildInfoRelatedEntry([])));
  }

  if (extraInfos.length === 0) {
    return Buffer.concat(kept);
  }

  // Insert extra 502 info entries right after 501 (guid) / existing 502 entries
  const rebuilt = [];
  let inserted = false;
  for (const rawSlice of kept) {
    const first = parseProtobuf(rawSlice)[0];
    if (!inserted && first && first.fieldNum > 502) {
      rebuilt.push(...extraInfos);
      inserted = true;
    }
    rebuilt.push(rawSlice);
  }
  if (!inserted) rebuilt.push(...extraInfos);
  return Buffer.concat(rebuilt);
}

/**
 * Extract selected functional UI units from a .gil archive into a standard .gia buffer
 * plus a provenance bridge manifest (gil-ui-bridge.json) for lossless in-place write-back.
 */
export function buildGiaFromGilUnits(gilInput, options = {}) {
  const {
    unitIds = null,
    rootIds = null,
    names = null,
    types = null,
    all = false,
    includeReferencedTemplates = true,
    includeScripts = true,
    includeAllScripts = false,
    includeSnapshots = true,
    sourceGilPath = null,
    fileName = null,
    gameVersion = DEFAULT_GIA_GAME_VERSION,
  } = options;

  const gilBuf = Buffer.isBuffer(gilInput) ? gilInput : Buffer.from(gilInput);
  const catalog = catalogGilUiUnits(gilBuf);
  const { rawF9 } = catalog._internal;
  const { widgetById } = rawF9;
  const directUnits = selectGilUiUnits(catalog, {
    unitIds,
    rootIds,
    names,
    types,
    all,
    includeReferencedTemplates: false,
  });

  if (directUnits.length === 0) {
    throw new Error('No matching extractable client UI units found in .gil');
  }

  const closure = includeReferencedTemplates
    ? resolveUnitDependencyClosure(catalog, directUnits)
    : {
        units: directUnits,
        directUnitIds: directUnits.map(u => u.unitId),
        autoIncludedUnitIds: [],
        edges: [],
        unresolvedTemplateIds: [],
      };
  const selectedUnits = closure.units;
  const autoIncludedSet = new Set(closure.autoIncludedUnitIds);

  const graphUnits = [];
  const accessoryUnits = [];
  const emittedGraphIds = new Set();
  const emittedAccessoryIds = new Set();
  const referencedScriptIds = new Set();
  const snapshotsBase64 = {};
  const manifestUnits = [];
  let nextTemplateIndex = 1;

  for (const unit of selectedUnits) {
    if (unit.unitType === 'server-container') {
      const containerWidget = widgetById.get(unit.rootId);
      if (!containerWidget) continue;

      const clientWidgets = unit.clientSubtreeWidgetIds
        .map(id => widgetById.get(id))
        .filter(Boolean);

      const contentBytes = normalizeWidgetBytesForGia(containerWidget, 'server-container');
      const relatedIds = clientWidgets.map(w => w.id);

      if (!emittedGraphIds.has(containerWidget.id)) {
        emittedGraphIds.add(containerWidget.id);
        graphUnits.push(
          buildUiGraphUnit({
            guid: containerWidget.id,
            name: containerWidget.name || unit.name,
            which: GIA_UNIT_WHICH.SERVER_CONTAINER,
            relatedIds,
            contentBytes,
          })
        );
      }

      for (const cw of clientWidgets) {
        if (!emittedAccessoryIds.has(cw.id)) {
          emittedAccessoryIds.add(cw.id);
          accessoryUnits.push(
            buildUiGraphUnit({
              guid: cw.id,
              name: cw.name,
              which: GIA_UNIT_WHICH.CHILD_WIDGET,
              relatedIds: cw.children,
              contentBytes: normalizeWidgetBytesForGia(cw, 'child'),
            })
          );
        }
      }

      if (includeSnapshots) {
        for (const wid of unit.subtreeWidgetIds) {
          const w = widgetById.get(wid);
          if (w) snapshotsBase64[String(wid)] = w.rawBytes.toString('base64');
        }
      }

      for (const sid of unit.mountedScriptIds) referencedScriptIds.add(sid);

      manifestUnits.push({
        unitId: unit.unitId,
        unitType: 'server-container',
        rootId: unit.rootId,
        name: unit.name,
        autoIncluded: autoIncludedSet.has(unit.unitId),
        layoutParentId: unit.layoutParentId,
        layoutParentName: unit.layoutParentName,
        layoutSlotIndex: unit.layoutSlotIndex,
        clientRootId: unit.clientRootId,
        clientRootName: unit.clientRootName,
        subtreeWidgetIds: [...unit.subtreeWidgetIds],
        clientSubtreeWidgetIds: [...unit.clientSubtreeWidgetIds],
        mountedScriptIds: [...unit.mountedScriptIds],
        referencedTemplateIds: [...(unit.referencedTemplateIds || [])],
        gridItemTemplateIds: [...(unit.gridItemTemplateIds || [])],
      });
    } else if (unit.unitType === 'client-template') {
      const tplRoot = widgetById.get(unit.rootId);
      if (!tplRoot) continue;

      const descendants = unit.subtreeWidgetIds
        .slice(1)
        .map(id => widgetById.get(id))
        .filter(Boolean);

      const tplContent = normalizeWidgetBytesForGia(tplRoot, 'client-template', {
        templateIndexFallback: nextTemplateIndex++,
      });

      if (!emittedGraphIds.has(tplRoot.id)) {
        emittedGraphIds.add(tplRoot.id);
        graphUnits.push(
          buildUiGraphUnit({
            guid: tplRoot.id,
            name: tplRoot.name || unit.name,
            which: GIA_UNIT_WHICH.CLIENT_TEMPLATE,
            relatedIds: tplRoot.children,
            contentBytes: tplContent,
          })
        );
      }

      for (const dw of descendants) {
        if (!emittedAccessoryIds.has(dw.id)) {
          emittedAccessoryIds.add(dw.id);
          accessoryUnits.push(
            buildUiGraphUnit({
              guid: dw.id,
              name: dw.name,
              which: GIA_UNIT_WHICH.CHILD_WIDGET,
              relatedIds: dw.children,
              contentBytes: normalizeWidgetBytesForGia(dw, 'child'),
            })
          );
        }
      }

      if (includeSnapshots) {
        for (const wid of unit.subtreeWidgetIds) {
          const w = widgetById.get(wid);
          if (w) snapshotsBase64[String(wid)] = w.rawBytes.toString('base64');
        }
      }

      for (const sid of unit.mountedScriptIds) referencedScriptIds.add(sid);

      manifestUnits.push({
        unitId: unit.unitId,
        unitType: 'client-template',
        rootId: unit.rootId,
        name: unit.name,
        autoIncluded: autoIncludedSet.has(unit.unitId),
        infoIndex: unit.infoIndex,
        subtreeWidgetIds: [...unit.subtreeWidgetIds],
        mountedScriptIds: [...unit.mountedScriptIds],
        referencedTemplateIds: [...(unit.referencedTemplateIds || [])],
        gridItemTemplateIds: [...(unit.gridItemTemplateIds || [])],
      });
    }
  }

  // Include scripts
  const extractedScripts = [];
  if (includeScripts) {
    const scriptsToEmit = includeAllScripts
      ? catalog.scripts
      : catalog.scripts.filter(s => referencedScriptIds.has(s.id));

    for (const script of scriptsToEmit) {
      if (script.id === null) continue;
      graphUnits.push(buildScriptGraphUnit(script));
      extractedScripts.push({
        id: script.id,
        displayName: script.displayName,
        relPath: script.relPath,
        source: script.source,
        sha256: script.sha256,
      });
    }
  }

  const safeBaseName = String(
    fileName ||
    (selectedUnits.length === 1 ? selectedUnits[0].name : `${catalog.levelName || 'stage'}-ui`)
  )
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\.gia$/i, '')
    .trim() || 'extracted-ui';

  const nowSec = Math.floor(Date.now() / 1000);
  const giaFilePath = `114514-${nowSec}-${catalog.stageId || 1073741830}-\\${safeBaseName}.gia`;

  const rootParts = [];
  for (const gu of graphUnits) {
    rootParts.push(encodeField(1, WIRE_TYPE.LEN, gu));
  }
  for (const au of accessoryUnits) {
    rootParts.push(encodeField(2, WIRE_TYPE.LEN, au));
  }
  rootParts.push(encodeField(3, WIRE_TYPE.LEN, giaFilePath));
  rootParts.push(encodeField(5, WIRE_TYPE.LEN, gameVersion));

  const giaBody = Buffer.concat(rootParts);
  const giaBuffer = wrapContainer(giaBody, { kind: CONTAINER_KIND.GIA });

  const bridgeManifest = {
    schemaVersion: BRIDGE_SCHEMA_VERSION,
    format: 'qxqy-gil-ui-bridge',
    createdAt: new Date().toISOString(),
    sourceGil: {
      path: sourceGilPath || null,
      sha256: sha256Hex(gilBuf),
      stageId: catalog.stageId,
      levelName: catalog.levelName,
      defaultLayoutId: catalog.defaultLayoutId,
    },
    extractedGiaFilePath: giaFilePath,
    dependencyClosure: {
      directUnitIds: closure.directUnitIds,
      autoIncludedUnitIds: closure.autoIncludedUnitIds,
      edges: closure.edges,
      unresolvedTemplateIds: closure.unresolvedTemplateIds,
    },
    units: manifestUnits,
    scripts: extractedScripts.map(s => ({
      id: s.id,
      displayName: s.displayName,
      relPath: s.relPath,
      sha256: s.sha256,
    })),
    ...(includeSnapshots ? { originalWidgetSnapshotsBase64: snapshotsBase64 } : {}),
  };

  return {
    giaBuffer,
    bridgeManifest,
    selectedUnits: manifestUnits,
    dependencyClosure: bridgeManifest.dependencyClosure,
    scripts: extractedScripts,
    stats: {
      graphUnitCount: graphUnits.length,
      accessoryUnitCount: accessoryUnits.length,
      widgetCount: emittedGraphIds.size + emittedAccessoryIds.size,
      scriptCount: extractedScripts.length,
      autoIncludedTemplateCount: closure.autoIncludedUnitIds.length,
      giaBytes: giaBuffer.length,
    },
  };
}

function parseGraphUnit(unitBytes, sourceList) {
  const fields = parseProtobuf(unitBytes);
  let idObj = { class: 0, type: 0, id: null };
  const relatedIds = [];
  let name = '';
  let which = null;
  let uiContentBytes = null;
  let scriptMapping = null;

  for (const f of fields) {
    if (f.fieldNum === 1 && f.wireType === WIRE_TYPE.LEN) {
      const idFields = tryParseProtobuf(f.value) || [];
      for (const idf of idFields) {
        if (idf.wireType !== WIRE_TYPE.VARINT) continue;
        if (idf.fieldNum === 2) idObj.class = Number(idf.value);
        else if (idf.fieldNum === 3) idObj.type = Number(idf.value);
        else if (idf.fieldNum === 4) idObj.id = Number(idf.value);
      }
    } else if (f.fieldNum === 2 && f.wireType === WIRE_TYPE.LEN) {
      const ridFields = tryParseProtobuf(f.value) || [];
      const ridField = ridFields.find(x => x.fieldNum === 4 && x.wireType === WIRE_TYPE.VARINT);
      if (ridField) relatedIds.push(Number(ridField.value));
    } else if (f.fieldNum === 3 && f.wireType === WIRE_TYPE.LEN) {
      name = f.value.toString('utf8');
    } else if (f.fieldNum === 5 && f.wireType === WIRE_TYPE.VARINT) {
      which = Number(f.value);
    } else if (f.fieldNum === 19 && f.wireType === WIRE_TYPE.LEN) {
      const uiFields = tryParseProtobuf(f.value) || [];
      const contentField = uiFields.find(x => x.fieldNum === 1 && x.wireType === WIRE_TYPE.LEN);
      if (contentField) uiContentBytes = contentField.value;
    } else if (f.fieldNum === 35 && f.wireType === WIRE_TYPE.LEN) {
      const swFields = tryParseProtobuf(f.value) || [];
      const mapField = swFields.find(x => x.fieldNum === 1 && x.wireType === WIRE_TYPE.LEN);
      if (mapField) {
        const mf = tryParseProtobuf(mapField.value) || [];
        let sid = null;
        let sName = '';
        let sPath = '';
        let sSource = '';
        for (const x of mf) {
          if (x.fieldNum === 1 && x.wireType === WIRE_TYPE.VARINT) sid = Number(x.value);
          else if (x.fieldNum === 2 && x.wireType === WIRE_TYPE.LEN) sName = x.value.toString('utf8');
          else if (x.fieldNum === 3 && x.wireType === WIRE_TYPE.LEN) sPath = x.value.toString('utf8');
          else if (x.fieldNum === 5 && x.wireType === WIRE_TYPE.LEN) sSource = x.value.toString('utf8');
        }
        scriptMapping = {
          id: sid ?? idObj.id,
          displayName: sName || name || (sPath ? basename(sPath, '.lua') : `script_${sid ?? idObj.id}`),
          relPath: normalizeRelLuaPath(sPath || sName || `script_${sid ?? idObj.id}`),
          source: sSource,
        };
      }
    }
  }

  const widget = uiContentBytes ? inspectRawUiWidget(uiContentBytes) : null;
  return {
    sourceList,
    id: idObj.id ?? widget?.id ?? scriptMapping?.id ?? null,
    idClass: idObj.class,
    idType: idObj.type,
    relatedIds,
    name: name || widget?.name || scriptMapping?.displayName || '',
    which,
    widget,
    script: scriptMapping,
  };
}

/**
 * Parse a standard Miliastra Wonderland .gia (kind=3) UI / Script package.
 */
export function parseGiaUiPackage(giaInput, options = {}) {
  const { strict = true } = options;
  const { header, body } = unwrapContainer(giaInput, { expectedKind: CONTAINER_KIND.GIA, strict });
  const topFields = parseProtobuf(body);

  const graphUnits = [];
  const accessoryUnits = [];
  let filePath = '';
  let modeFlag = null;
  let gameVersion = '';

  for (const f of topFields) {
    if (f.fieldNum === 1 && f.wireType === WIRE_TYPE.LEN) {
      graphUnits.push(parseGraphUnit(f.value, 'graph'));
    } else if (f.fieldNum === 2 && f.wireType === WIRE_TYPE.LEN) {
      accessoryUnits.push(parseGraphUnit(f.value, 'accessories'));
    } else if (f.fieldNum === 3 && f.wireType === WIRE_TYPE.LEN) {
      filePath = f.value.toString('utf8');
    } else if (f.fieldNum === 4 && f.wireType === WIRE_TYPE.VARINT) {
      modeFlag = Number(f.value);
    } else if (f.fieldNum === 5 && f.wireType === WIRE_TYPE.LEN) {
      gameVersion = f.value.toString('utf8');
    }
  }

  const allUnits = [...graphUnits, ...accessoryUnits];
  const serverContainers = allUnits.filter(
    u => u.widget && (u.which === GIA_UNIT_WHICH.SERVER_CONTAINER || u.widget.isServerContainer)
  );
  const clientTemplates = allUnits.filter(
    u => u.widget && u.which === GIA_UNIT_WHICH.CLIENT_TEMPLATE && !u.widget.isServerContainer
  );
  const childWidgets = allUnits.filter(
    u => u.widget && u.which !== GIA_UNIT_WHICH.SERVER_CONTAINER && u.which !== GIA_UNIT_WHICH.CLIENT_TEMPLATE && !u.widget.isServerContainer
  );
  const scripts = allUnits
    .filter(u => u.script && (u.which === GIA_UNIT_WHICH.SCRIPT_MAPPING || !u.widget))
    .map(u => u.script);

  const widgetUnitsById = new Map();
  for (const u of allUnits) {
    if (u.widget && u.widget.id !== null) {
      widgetUnitsById.set(u.widget.id, u);
    }
  }

  return {
    format: 'gia',
    header,
    filePath,
    modeFlag,
    gameVersion,
    graphUnits,
    accessoryUnits,
    serverContainers,
    clientTemplates,
    childWidgets,
    scripts,
    widgetUnitsById,
  };
}

function remapGuidsInRawPayload(rawBytes, widgetRemap, depth = 0, maxDepth = 4) {
  if (!rawBytes || rawBytes.length === 0 || !widgetRemap || widgetRemap.size === 0 || depth > maxDepth) {
    return { buffer: rawBytes, changed: false };
  }
  const buf = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes);

  // Case 1: plain ASCII decimal GUID string (e.g. "1073741854")
  if (buf.length >= 9 && buf.length <= 12) {
    const text = buf.toString('utf8');
    const trimmed = text.trim();
    if (/^\d{9,10}$/.test(trimmed)) {
      const oldId = Number(trimmed);
      if (widgetRemap.has(oldId)) {
        const newId = widgetRemap.get(oldId);
        if (newId !== oldId) {
          return { buffer: Buffer.from(text.replace(trimmed, String(newId)), 'utf8'), changed: true };
        }
      }
      return { buffer: buf, changed: false };
    }
  }

  // Case 2: Protobuf payload (recursive varint / packed varint / nested message)
  const parsed = tryParseProtobuf(buf);
  if (!parsed) return { buffer: buf, changed: false };

  return patchProtobuf(buf, f => {
    if (f.wireType === WIRE_TYPE.VARINT) {
      const oldId = Number(f.value);
      if (oldId >= 0x40000000 && oldId <= 0x403fffff && widgetRemap.has(oldId)) {
        const newId = widgetRemap.get(oldId);
        if (newId !== oldId) {
          return encodeField(f.fieldNum, WIRE_TYPE.VARINT, newId);
        }
      }
      return f;
    }
    if (f.wireType === WIRE_TYPE.LEN && f.value.length > 0) {
      if (f.value.length >= 4 && f.value.length <= 4096) {
        try {
          const packed = decodePackedVarints(f.value);
          if (packed.length > 0 && packed.every(v => v >= 0x40000000 && v <= 0x403fffff)) {
            let changed = false;
            const mapped = packed.map(v => {
              const next = widgetRemap.get(v) ?? v;
              if (next !== v) changed = true;
              return next;
            });
            if (changed) {
              return encodeField(f.fieldNum, WIRE_TYPE.LEN, encodePackedVarints(mapped));
            }
            return f;
          }
        } catch {}
      }
      const subRes = remapGuidsInRawPayload(f.value, widgetRemap, depth + 1, maxDepth);
      if (subRes.changed) {
        return encodeField(f.fieldNum, WIRE_TYPE.LEN, subRes.buffer);
      }
    }
    return f;
  });
}

function remapF74Bytes(f74Bytes, scriptRemap) {
  if (!scriptRemap || scriptRemap.size === 0) return { buffer: f74Bytes, changed: false };
  const parsed = tryParseProtobuf(f74Bytes);
  if (!parsed) return { buffer: f74Bytes, changed: false };

  return patchProtobuf(f74Bytes, f => {
    if ((f.fieldNum === 502 || f.fieldNum === 2) && f.wireType === WIRE_TYPE.LEN) {
      const subRes = patchProtobuf(f.value, rf => {
        if ((rf.fieldNum === 1 || rf.fieldNum === 501) && rf.wireType === WIRE_TYPE.VARINT) {
          const oldId = Number(rf.value);
          if (scriptRemap.has(oldId)) {
            return encodeField(rf.fieldNum, WIRE_TYPE.VARINT, scriptRemap.get(oldId));
          }
          return rf;
        }
        if (rf.wireType === WIRE_TYPE.LEN && tryParseProtobuf(rf.value)) {
          const innerRes = patchProtobuf(rf.value, inf => {
            if ((inf.fieldNum === 1 || inf.fieldNum === 501) && inf.wireType === WIRE_TYPE.VARINT) {
              const oldId = Number(inf.value);
              if (scriptRemap.has(oldId)) {
                return encodeField(inf.fieldNum, WIRE_TYPE.VARINT, scriptRemap.get(oldId));
              }
            }
            return inf;
          });
          if (innerRes.changed) return encodeField(rf.fieldNum, WIRE_TYPE.LEN, innerRes.buffer);
        }
        return rf;
      });
      if (subRes.changed) return encodeField(f.fieldNum, WIRE_TYPE.LEN, subRes.buffer);
    } else if ((f.fieldNum === 502 || f.fieldNum === 2) && f.wireType === WIRE_TYPE.VARINT) {
      const oldId = Number(f.value);
      if (scriptRemap.has(oldId)) {
        return encodeField(f.fieldNum, WIRE_TYPE.VARINT, scriptRemap.get(oldId));
      }
    }
    return f;
  });
}

function getDataComponentSignature(dataBytes) {
  const fields = tryParseProtobuf(dataBytes);
  if (!fields) return null;
  let f501 = null;
  let f502 = null;
  for (const f of fields) {
    if (f.fieldNum === 501 && f.wireType === WIRE_TYPE.VARINT) f501 = Number(f.value);
    else if (f.fieldNum === 502 && f.wireType === WIRE_TYPE.VARINT) f502 = Number(f.value);
  }
  if (f501 === null && f502 === null) return null;
  return `${f501 ?? ''}/${f502 ?? ''}`;
}

/**
 * Rewrite a raw UiControlGroup.ContentWrapper buffer for placement into .gil f9.f502:
 *   - Remaps widget guid (f501), info.guid (f502), children (f503), parent (f504),
 *     details.nodeRef.id (f505.f503.f504.f4), rootChildRef (f73.f501),
 *     buttonPreset 4-state children (f81.f501..f504), and genericSlot script mounts (f74/f574).
 *   - Normalizes server-container info & parent for .gil placement.
 *   - Optionally merges unknown f505 components from originalSnapshotBytes when doing in-place update.
 */
function rewriteWidgetBytesForGil(rawWidgetBytes, opts) {
  const {
    newGuid,
    targetParentId, // number | null (null means omit f504)
    role, // 'server-container' | 'client-root' | 'client-template' | 'child'
    widgetRemap,
    scriptRemap,
    templateInfoIndex = null,
    originalSnapshotBytes = null,
    preserveUnknownComponents = false,
  } = opts;

  const topFields = parseProtobuf(rawWidgetBytes);
  const rebuilt = [];
  let sawGuid = false;
  let sawParent = false;
  let sawInfoGuid = false;
  let sawInfoIndex = false;
  let sawInfoRelated = false;
  const presentComponentSigs = new Set();

  for (const f of topFields) {
    if (f.fieldNum === 501 && f.wireType === WIRE_TYPE.VARINT) {
      sawGuid = true;
      rebuilt.push(encodeField(501, WIRE_TYPE.VARINT, newGuid));
      continue;
    }

    if (f.fieldNum === 502 && f.wireType === WIRE_TYPE.LEN) {
      const inf = tryParseProtobuf(f.value);
      const tField = inf?.find(x => x.fieldNum === 501 && x.wireType === WIRE_TYPE.VARINT);
      const infoType = tField ? Number(tField.value) : null;

      // In real 7.2.0 .gil, server-container (82) and client-root only carry info type 1 (guid)
      if ((role === 'server-container' || role === 'client-root') && infoType !== 1) {
        continue;
      }

      if (infoType === 1) {
        sawInfoGuid = true;
        const patchedInfo = patchProtobuf(f.value, x => {
          if (x.fieldNum === 11 && x.wireType === WIRE_TYPE.LEN && tryParseProtobuf(x.value)) {
            const inner = patchProtobuf(x.value, y =>
              y.fieldNum === 501 && y.wireType === WIRE_TYPE.VARINT
                ? encodeField(501, WIRE_TYPE.VARINT, newGuid)
                : y
            );
            return inner.changed ? encodeField(11, WIRE_TYPE.LEN, inner.buffer) : x;
          }
          return x;
        });
        rebuilt.push(encodeField(502, WIRE_TYPE.LEN, patchedInfo.buffer));
        continue;
      }

      if (infoType === 2) {
        sawInfoIndex = true;
        if (role === 'client-template' && Number.isInteger(templateInfoIndex) && templateInfoIndex > 0) {
          const patchedInfo = patchProtobuf(f.value, x => {
            if (x.fieldNum === 12 && x.wireType === WIRE_TYPE.LEN && tryParseProtobuf(x.value)) {
              const inner = patchProtobuf(x.value, y =>
                y.fieldNum === 501 && y.wireType === WIRE_TYPE.VARINT
                  ? encodeField(501, WIRE_TYPE.VARINT, templateInfoIndex)
                  : y
              );
              return inner.changed ? encodeField(12, WIRE_TYPE.LEN, inner.buffer) : x;
            }
            return x;
          });
          rebuilt.push(encodeField(502, WIRE_TYPE.LEN, patchedInfo.buffer));
          continue;
        }
      }

      if (infoType === 4) {
        sawInfoRelated = true;
        if (widgetRemap && widgetRemap.size > 0) {
          const patchedRel = patchProtobuf(f.value, x => {
            if (x.fieldNum === 14 && x.wireType === WIRE_TYPE.LEN && x.value.length > 0) {
              const inner = remapGuidsInRawPayload(x.value, widgetRemap, 0, 2);
              return inner.changed ? encodeField(14, WIRE_TYPE.LEN, inner.buffer) : x;
            }
            return x;
          });
          if (patchedRel.changed) {
            rebuilt.push(encodeField(502, WIRE_TYPE.LEN, patchedRel.buffer));
            continue;
          }
        }
      }

      rebuilt.push(f.raw);
      continue;
    }

    if (f.fieldNum === 503 && f.wireType === WIRE_TYPE.LEN) {
      if (role === 'server-container') {
        // Server container does not store client children in f503; it points via rootChildRef (f73)
        continue;
      }
      try {
        const oldChildren = decodePackedVarints(f.value);
        const mappedChildren = oldChildren.map(cid => widgetRemap.get(cid) ?? cid);
        if (mappedChildren.length > 0) {
          rebuilt.push(encodeField(503, WIRE_TYPE.LEN, encodePackedVarints(mappedChildren)));
        }
      } catch {
        rebuilt.push(f.raw);
      }
      continue;
    }

    if (f.fieldNum === 504 && f.wireType === WIRE_TYPE.VARINT) {
      sawParent = true;
      if (targetParentId !== null && targetParentId !== undefined && targetParentId > 0) {
        rebuilt.push(encodeField(504, WIRE_TYPE.VARINT, targetParentId));
      }
      continue;
    }

    if (f.fieldNum === 505 && f.wireType === WIRE_TYPE.LEN) {
      const sig = getDataComponentSignature(f.value);
      if (sig) presentComponentSigs.add(sig);

      const compRes = patchProtobuf(f.value, cf => {
        if ((cf.fieldNum === 76 || cf.fieldNum === 79) && cf.wireType === WIRE_TYPE.LEN && cf.value.length > 0) {
          const outerRes = remapGuidsInRawPayload(cf.value, widgetRemap, 0, 4);
          return outerRes.changed ? encodeField(cf.fieldNum, WIRE_TYPE.LEN, outerRes.buffer) : cf;
        }
        if (cf.fieldNum === 503 && cf.wireType === WIRE_TYPE.LEN && tryParseProtobuf(cf.value)) {
          const detailRes = patchProtobuf(cf.value, df => {
            // details.nodeRef (f504) -> update f4 to newGuid
            if (df.fieldNum === 504 && df.wireType === WIRE_TYPE.LEN && tryParseProtobuf(df.value)) {
              const nrRes = patchProtobuf(df.value, nf =>
                nf.fieldNum === 4 && nf.wireType === WIRE_TYPE.VARINT
                  ? encodeField(4, WIRE_TYPE.VARINT, newGuid)
                  : nf
              );
              return nrRes.changed ? encodeField(504, WIRE_TYPE.LEN, nrRes.buffer) : df;
            }
            // rootChildRef (f73) -> remap f501
            if (df.fieldNum === 73 && df.wireType === WIRE_TYPE.LEN && tryParseProtobuf(df.value)) {
              const rcRes = patchProtobuf(df.value, rf => {
                if (rf.fieldNum === 501 && rf.wireType === WIRE_TYPE.VARINT) {
                  const oldTarget = Number(rf.value);
                  const mapped = widgetRemap.get(oldTarget) ?? oldTarget;
                  return mapped !== oldTarget ? encodeField(501, WIRE_TYPE.VARINT, mapped) : rf;
                }
                return rf;
              });
              return rcRes.changed ? encodeField(73, WIRE_TYPE.LEN, rcRes.buffer) : df;
            }
            // genericSlot script mounts (f74 / f574) -> remap script IDs
            if ((df.fieldNum === 74 || df.fieldNum === 574) && df.wireType === WIRE_TYPE.LEN) {
              const mRes = remapF74Bytes(df.value, scriptRemap);
              return mRes.changed ? encodeField(df.fieldNum, WIRE_TYPE.LEN, mRes.buffer) : df;
            }
            // templateRefSlot (f77) & gridView item template refs (f80) -> remap referenced template GUIDs
            if ((df.fieldNum === 77 || df.fieldNum === 80) && df.wireType === WIRE_TYPE.LEN && df.value.length > 0) {
              const refRes = remapGuidsInRawPayload(df.value, widgetRemap, 0, 4);
              return refRes.changed ? encodeField(df.fieldNum, WIRE_TYPE.LEN, refRes.buffer) : df;
            }
            // buttonPreset 4-state child IDs (f81.f501..f504) -> remap child widget IDs
            if (df.fieldNum === 81 && df.wireType === WIRE_TYPE.LEN && tryParseProtobuf(df.value)) {
              const bRes = patchProtobuf(df.value, bf => {
                if ([501, 502, 503, 504].includes(bf.fieldNum) && bf.wireType === WIRE_TYPE.VARINT) {
                  const oldCid = Number(bf.value);
                  const mapped = widgetRemap.get(oldCid) ?? oldCid;
                  return mapped !== oldCid ? encodeField(bf.fieldNum, WIRE_TYPE.VARINT, mapped) : bf;
                }
                return bf;
              });
              return bRes.changed ? encodeField(81, WIRE_TYPE.LEN, bRes.buffer) : df;
            }
            return df;
          });
          return detailRes.changed ? encodeField(503, WIRE_TYPE.LEN, detailRes.buffer) : cf;
        }
        return cf;
      });

      rebuilt.push(compRes.changed ? encodeField(505, WIRE_TYPE.LEN, compRes.buffer) : f.raw);
      continue;
    }

    rebuilt.push(f.raw);
  }

  // Ensure mandatory fields are present
  const prefix = [];
  if (!sawGuid) prefix.push(encodeField(501, WIRE_TYPE.VARINT, newGuid));
  if (!sawInfoGuid) prefix.push(encodeField(502, WIRE_TYPE.LEN, buildInfoGuidEntry(newGuid)));
  if (role === 'client-template') {
    if (!sawInfoIndex && Number.isInteger(templateInfoIndex) && templateInfoIndex > 0) {
      prefix.push(encodeField(502, WIRE_TYPE.LEN, buildInfoIndexEntry(templateInfoIndex)));
    }
    if (!sawInfoRelated) {
      prefix.push(encodeField(502, WIRE_TYPE.LEN, buildInfoRelatedEntry([])));
    }
  }
  if (!sawParent && targetParentId !== null && targetParentId !== undefined && targetParentId > 0) {
    prefix.push(encodeField(504, WIRE_TYPE.VARINT, targetParentId));
  }

  // Optional unknown-component preservation from original .gil snapshot during in-place update
  const preservedComponents = [];
  if (preserveUnknownComponents && originalSnapshotBytes) {
    const snapFields = tryParseProtobuf(originalSnapshotBytes) || [];
    for (const sf of snapFields) {
      if (sf.fieldNum !== 505 || sf.wireType !== WIRE_TYPE.LEN) continue;
      const sig = getDataComponentSignature(sf.value);
      if (sig && !presentComponentSigs.has(sig)) {
        preservedComponents.push(sf.raw);
      }
    }
  }

  return Buffer.concat([...prefix, ...rebuilt, ...preservedComponents]);
}

/**
 * Update a parent widget's f503 (children) packed varint list losslessly without altering any other field.
 */
function patchWidgetChildrenList(rawWidgetBytes, mutateChildrenFn) {
  const fields = parseProtobuf(rawWidgetBytes);
  let oldChildren = [];
  let hasF503 = false;
  for (const f of fields) {
    if (f.fieldNum === 503 && f.wireType === WIRE_TYPE.LEN) {
      hasF503 = true;
      try {
        oldChildren = decodePackedVarints(f.value);
      } catch {
        oldChildren = [];
      }
      break;
    }
  }

  const nextChildren = mutateChildrenFn([...oldChildren]);
  const same =
    nextChildren.length === oldChildren.length &&
    nextChildren.every((v, idx) => v === oldChildren[idx]);
  if (same) return { buffer: rawWidgetBytes, changed: false };

  const rebuilt = [];
  let inserted = false;
  for (const f of fields) {
    if (f.fieldNum === 503 && f.wireType === WIRE_TYPE.LEN) {
      inserted = true;
      if (nextChildren.length > 0) {
        rebuilt.push(encodeField(503, WIRE_TYPE.LEN, encodePackedVarints(nextChildren)));
      }
      continue;
    }
    if (!hasF503 && !inserted && f.fieldNum > 503 && nextChildren.length > 0) {
      rebuilt.push(encodeField(503, WIRE_TYPE.LEN, encodePackedVarints(nextChildren)));
      inserted = true;
    }
    rebuilt.push(f.raw);
  }
  if (!inserted && nextChildren.length > 0) {
    rebuilt.push(encodeField(503, WIRE_TYPE.LEN, encodePackedVarints(nextChildren)));
  }

  return { buffer: Buffer.concat(rebuilt), changed: true };
}

/**
 * Verify integrity of a .gil buffer after UI + script injection:
 *   - Container header/footer & u1/u2/kind preserved
 *   - Lossless Protobuf body roundtrip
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

/**
 * Losslessly inject a standard .gia UI/Script package into a target .gil archive.
 * Supports:
 *   - mode='add': add new single-function client UI (server container, client templates, or subtree fragment)
 *   - mode='replace': in-place replace units recorded in bridgeManifest or explicit replaceRootIds
 *   - mode='auto' (default): replace if bridgeManifest is provided, otherwise add
 */
export function injectGiaIntoGil(gilInput, giaInput, options = {}) {
  const {
    mode = 'auto',
    conflictPolicy = 'preserve-or-remap', // 'preserve-or-remap' | 'remap-all' | 'error'
    bridgeManifest = null,
    replaceRootIds = null,
    layoutParentId = null,
    mountUnderWidgetId = null,
    syncScripts = true,
    autoCalibrateLua = 'safe', // 'safe' | 'all' | 'none'
    preserveUnknownComponents = true,
    strictMounts = true,
    verify = true,
    updateTimestamps = false,
  } = options;

  const origGilBuf = Buffer.isBuffer(gilInput) ? gilInput : Buffer.from(gilInput);
  const giaBuf = Buffer.isBuffer(giaInput) ? giaInput : Buffer.from(giaInput);

  const effectiveMode = mode === 'auto'
    ? (bridgeManifest || (Array.isArray(replaceRootIds) && replaceRootIds.length > 0) ? 'replace' : 'add')
    : mode;

  if (!['add', 'replace'].includes(effectiveMode)) {
    throw new Error(`Unsupported inject mode: ${mode}`);
  }

  const catalog = catalogGilUiUnits(origGilBuf);
  const giaPkg = parseGiaUiPackage(giaBuf);

  const incomingWidgetUnits = [
    ...giaPkg.serverContainers,
    ...giaPkg.clientTemplates,
    ...giaPkg.childWidgets,
  ];
  if (incomingWidgetUnits.length === 0 && giaPkg.scripts.length === 0) {
    throw new Error('Incoming .gia package contains neither UI widgets nor Lua scripts');
  }

  const origRawF9 = catalog._internal.rawF9;
  const targetLayoutId = layoutParentId !== null && layoutParentId !== undefined
    ? Number(layoutParentId)
    : catalog.defaultLayoutId;

  if (mountUnderWidgetId !== null && mountUnderWidgetId !== undefined) {
    if (!origRawF9.widgetById.has(Number(mountUnderWidgetId))) {
      throw new Error(`mountUnderWidgetId=${mountUnderWidgetId} not found in target .gil f9`);
    }
  }

  const warnings = [];
  if (bridgeManifest?.sourceGil?.sha256) {
    const curSha = sha256Hex(origGilBuf);
    if (curSha !== bridgeManifest.sourceGil.sha256) {
      warnings.push(
        `Target .gil SHA-256 differs from bridgeManifest snapshot (target may have been modified since extraction); proceeding safely by GUID matching.`
      );
    }
  }

  // 1. Determine which existing widgets in target .gil will be replaced/removed
  const replacedOldWidgetIds = new Set();
  const replacedLayoutSlots = new Map(); // oldServerContainerId -> { layoutParentId, slotIndex }
  const replacedRootIdOrder = new Map(); // oldRootId -> index in f9.f501

  origRawF9.rootIds.forEach((rid, idx) => replacedRootIdOrder.set(rid, idx));

  if (effectiveMode === 'replace') {
    if (bridgeManifest?.units?.length) {
      for (const u of bridgeManifest.units) {
        for (const wid of u.subtreeWidgetIds || []) {
          if (origRawF9.widgetById.has(wid)) replacedOldWidgetIds.add(wid);
        }
        // Also collect any current descendants in target .gil under that rootId in case it changed
        if (origRawF9.widgetById.has(u.rootId)) {
          const curUnit = catalog.units.find(cu => cu.rootId === u.rootId);
          if (curUnit) {
            for (const wid of curUnit.subtreeWidgetIds) replacedOldWidgetIds.add(wid);
            if (curUnit.unitType === 'server-container') {
              replacedLayoutSlots.set(curUnit.rootId, {
                layoutParentId: curUnit.layoutParentId,
                slotIndex: curUnit.layoutSlotIndex,
              });
            }
          }
        }
        if (u.unitType === 'server-container' && !replacedLayoutSlots.has(u.rootId) && u.layoutParentId) {
          replacedLayoutSlots.set(u.rootId, {
            layoutParentId: u.layoutParentId,
            slotIndex: u.layoutSlotIndex ?? -1,
          });
        }
      }
    }
    for (const rid of replaceRootIds || []) {
      const targetRoot = Number(rid);
      const curUnit = catalog.units.find(cu => cu.rootId === targetRoot || cu.clientRootId === targetRoot);
      if (curUnit) {
        for (const wid of curUnit.subtreeWidgetIds) replacedOldWidgetIds.add(wid);
        if (curUnit.unitType === 'server-container') {
          replacedLayoutSlots.set(curUnit.rootId, {
            layoutParentId: curUnit.layoutParentId,
            slotIndex: curUnit.layoutSlotIndex,
          });
        }
      } else if (origRawF9.widgetById.has(targetRoot)) {
        replacedOldWidgetIds.add(targetRoot);
      }
    }
  }

  // 2. Sync incoming scripts (f50) first so we know final script IDs for f74 remapping
  let workingGilBuf = origGilBuf;
  const scriptRemap = new Map();
  const scriptChanges = [];

  if (syncScripts && giaPkg.scripts.length > 0) {
    const existingById = new Map(catalog.scripts.filter(s => s.id !== null).map(s => [s.id, s]));
    const existingByPath = new Map(catalog.scripts.map(s => [normalizeMatchPath(s.relPath), s]));
    const bridgeScriptPathById = new Map(
      (bridgeManifest?.scripts || []).filter(s => s.id !== null && s.relPath).map(s => [Number(s.id), s.relPath])
    );
    const occupiedForScripts = new Set([
      ...catalog._internal.allWidgetIds,
      ...existingById.keys(),
    ]);
    const scriptPatches = [];

    for (const sc of giaPkg.scripts) {
      const bridgeOrigRel = sc.id !== null ? bridgeScriptPathById.get(sc.id) : null;
      const effectiveRelPath =
        bridgeOrigRel &&
        (normalizeMatchPath(sc.relPath) === normalizeMatchPath(`lua/${bridgeOrigRel}`) ||
          normalizeMatchPath(sc.relPath) === normalizeMatchPath(bridgeOrigRel))
          ? bridgeOrigRel
          : sc.relPath;
      const normPath = normalizeMatchPath(effectiveRelPath);
      const matchById = sc.id !== null ? existingById.get(sc.id) : null;
      const matchByPath = existingByPath.get(normPath) || null;

      if (matchById && normalizeMatchPath(matchById.relPath) === normPath) {
        scriptPatches.push({
          op: 'replace',
          id: matchById.id,
          relPath: effectiveRelPath,
          displayName: sc.displayName,
          source: sc.source,
        });
        scriptChanges.push({ op: 'replace', oldId: sc.id, newId: matchById.id, relPath: effectiveRelPath });
      } else if (matchByPath) {
        scriptPatches.push({
          op: 'replace',
          id: matchByPath.id,
          relPath: effectiveRelPath,
          displayName: sc.displayName,
          source: sc.source,
        });
        if (sc.id !== null && sc.id !== matchByPath.id) {
          scriptRemap.set(sc.id, matchByPath.id);
        }
        scriptChanges.push({ op: 'replace', oldId: sc.id, newId: matchByPath.id, relPath: effectiveRelPath });
      } else {
        const canKeepId =
          sc.id !== null &&
          sc.id >= GIL_SCRIPT_GUID_MIN &&
          sc.id <= GIL_SCRIPT_GUID_MAX &&
          !occupiedForScripts.has(sc.id);
        if (canKeepId) {
          occupiedForScripts.add(sc.id);
        } else if (sc.id !== null && occupiedForScripts.has(sc.id)) {
          warnings.push(`Script GUID ${sc.id} (${effectiveRelPath}) collided with existing .gil ID; auto-allocating new GUID`);
        }
        scriptPatches.push({
          op: 'add',
          ...(canKeepId ? { id: sc.id } : {}),
          relPath: effectiveRelPath,
          displayName: sc.displayName,
          source: sc.source,
          _incomingOldId: sc.id,
        });
      }
    }

    const patchRes = patchGil(workingGilBuf, {
      scripts: scriptPatches.map(({ _incomingOldId, ...rest }) => rest),
    }, {
      verify: false,
      strictMounts: false,
      updateTimestamps: false,
    });
    workingGilBuf = patchRes.buffer;

    // Record any newly allocated script IDs into scriptRemap
    for (const item of patchRes.report?.scripts?.applied || []) {
      if (item.op === 'add') {
        const origSpec = scriptPatches.find(p => normalizeMatchPath(p.relPath) === normalizeMatchPath(item.relPath));
        if (origSpec && origSpec._incomingOldId !== null && origSpec._incomingOldId !== undefined && origSpec._incomingOldId !== item.id) {
          scriptRemap.set(origSpec._incomingOldId, item.id);
        }
        scriptChanges.push({ op: 'add', oldId: origSpec?._incomingOldId ?? null, newId: item.id, relPath: item.relPath });
      }
    }
  }

  // 3. Plan widget GUID allocation & roles for all incoming UI widgets
  const remainingExistingIds = new Set();
  for (const wid of catalog._internal.allWidgetIds) {
    if (!replacedOldWidgetIds.has(wid)) remainingExistingIds.add(wid);
  }
  // Also reserve all script IDs in f50 so widget GUIDs never collide with scripts
  const parsedAfterScripts = parseGil(workingGilBuf);
  for (const s of parsedAfterScripts.scripts) {
    if (s.id !== null) remainingExistingIds.add(s.id);
  }

  const usedTemplateIndices = new Set();
  for (const t of catalog.clientTemplates) {
    if (!replacedOldWidgetIds.has(t.rootId) && Number.isInteger(t.infoIndex) && t.infoIndex > 0) {
      usedTemplateIndices.add(t.infoIndex);
    }
  }

  // Identify client roots pointed to by incoming server containers
  const incomingServerContainerIds = new Set(giaPkg.serverContainers.map(u => u.widget.id));
  const incomingClientRootIds = new Set();
  for (const sc of giaPkg.serverContainers) {
    if (sc.widget.rootChildRef !== null) {
      incomingClientRootIds.add(sc.widget.rootChildRef);
    }
  }
  const incomingClientTemplateIds = new Set(giaPkg.clientTemplates.map(u => u.widget.id));

  // Detect any standalone top-level client widgets in accessories/graph not claimed by a parent
  const incomingIdsSet = new Set(incomingWidgetUnits.map(u => u.widget.id));
  const standaloneTopClientIds = new Set();
  for (const u of incomingWidgetUnits) {
    const w = u.widget;
    if (incomingServerContainerIds.has(w.id) || incomingClientRootIds.has(w.id) || incomingClientTemplateIds.has(w.id)) {
      continue;
    }
    if (w.parentId === null || w.parentId === 0 || !incomingIdsSet.has(w.parentId)) {
      standaloneTopClientIds.add(w.id);
    }
  }

  const widgetRemap = new Map();
  const allocatedIds = new Set(remainingExistingIds);

  for (const u of incomingWidgetUnits) {
    const oldId = u.widget.id;
    let newId;
    if (conflictPolicy === 'remap-all') {
      newId = allocateNextSafeId(allocatedIds);
    } else if (!allocatedIds.has(oldId)) {
      allocatedIds.add(oldId);
      newId = oldId;
    } else if (conflictPolicy === 'error') {
      throw new Error(`Widget GUID collision on widgetId=${oldId} (${u.name})`);
    } else {
      newId = allocateNextSafeId(allocatedIds);
      warnings.push(`Widget GUID ${oldId} (${u.name}) collided with existing .gil ID; remapped to ${newId}`);
    }
    widgetRemap.set(oldId, newId);
  }

  const snapshotsByOldId = new Map();
  if (bridgeManifest?.originalWidgetSnapshotsBase64) {
    for (const [k, b64] of Object.entries(bridgeManifest.originalWidgetSnapshotsBase64)) {
      try {
        snapshotsByOldId.set(Number(k), Buffer.from(b64, 'base64'));
      } catch {}
    }
  }

  // 4. Rewrite all incoming widgets for .gil f9 placement
  const newWidgetEntries = []; // { oldId, newId, role, bytes, name }
  const addedRootIds = [];
  const serverContainersToAttach = []; // { oldId, newId, layoutParentId, slotIndex }
  const mountUnderChildrenToAdd = [];

  for (const u of incomingWidgetUnits) {
    const w = u.widget;
    const oldId = w.id;
    const newId = widgetRemap.get(oldId);

    let role = 'child';
    let targetParentId = null;
    let tplInfoIndex = null;

    if (incomingServerContainerIds.has(oldId)) {
      role = 'server-container';
      const prevSlot = replacedLayoutSlots.get(oldId);
      const resolvedLayout = prevSlot?.layoutParentId || targetLayoutId;
      if (!resolvedLayout || !origRawF9.widgetById.has(resolvedLayout)) {
        throw new Error(
          `Cannot attach server container "${w.name}" (${oldId}): no layout root found in target .gil (pass layoutParentId explicitly)`
        );
      }
      targetParentId = resolvedLayout;
      serverContainersToAttach.push({
        oldId,
        newId,
        layoutParentId: resolvedLayout,
        slotIndex: prevSlot?.slotIndex ?? -1,
      });
    } else if (incomingClientRootIds.has(oldId)) {
      role = 'client-root';
      targetParentId = null;
      addedRootIds.push({ oldId, newId });
    } else if (incomingClientTemplateIds.has(oldId) || standaloneTopClientIds.has(oldId)) {
      if (mountUnderWidgetId !== null && mountUnderWidgetId !== undefined) {
        role = 'child';
        targetParentId = Number(mountUnderWidgetId);
        mountUnderChildrenToAdd.push(newId);
      } else {
        role = 'client-template';
        targetParentId = null;
        tplInfoIndex = allocateNextInfoIndex(usedTemplateIndices, w.infoIndex);
        addedRootIds.push({ oldId, newId });
      }
    } else {
      role = 'child';
      targetParentId = w.parentId !== null ? (widgetRemap.get(w.parentId) ?? w.parentId) : null;
    }

    const origSnap = snapshotsByOldId.get(oldId) || (replacedOldWidgetIds.has(oldId) ? origRawF9.widgetById.get(oldId)?.rawBytes : null);
    const rewrittenBytes = rewriteWidgetBytesForGil(w.rawBytes, {
      newGuid: newId,
      targetParentId,
      role,
      widgetRemap,
      scriptRemap,
      templateInfoIndex: tplInfoIndex,
      originalSnapshotBytes: origSnap,
      preserveUnknownComponents,
    });

    newWidgetEntries.push({
      oldId,
      newId,
      role,
      kind: w.primaryKind || null,
      isTemplate: Boolean(w.isClientTemplateMarker || role === 'client-template'),
      name: w.name,
      bytes: rewrittenBytes,
    });
  }

  // 4.5 Build structured GUID remap ledger & perform semantic Lua calibration on injected scripts
  const guidRemapLedger = buildGuidRemapLedger({
    widgetChanges: newWidgetEntries
      .filter(e => e.oldId !== e.newId)
      .map(e => ({
        controlName: e.name,
        role: e.role,
        kind: e.kind,
        isTemplate: e.isTemplate,
        oldGuid: e.oldId,
        newGuid: e.newId,
      })),
    scriptChanges: scriptChanges
      .filter(sc => sc.oldId !== null && sc.oldId !== undefined && sc.oldId !== sc.newId)
      .map(sc => ({
        relPath: sc.relPath,
        oldGuid: sc.oldId,
        newGuid: sc.newId,
      })),
    sourceGilPath: bridgeManifest?.sourceGil?.path || null,
    mode: effectiveMode,
  });

  const combinedGuidRemap = new Map();
  for (const [oldId, newId] of widgetRemap.entries()) {
    if (oldId !== newId) combinedGuidRemap.set(oldId, newId);
  }
  for (const [oldId, newId] of scriptRemap.entries()) {
    if (oldId !== newId) combinedGuidRemap.set(oldId, newId);
  }

  let luaCalibration = {
    mode: autoCalibrateLua,
    changedScriptCount: 0,
    totalReplaced: 0,
    totalUncalibrated: 0,
    totalSkipped: 0,
    replaced: [],
    uncalibrated: [],
    skipped: [],
    calibrationPrompt: null,
  };

  if (syncScripts && scriptChanges.length > 0 && combinedGuidRemap.size > 0) {
    const parsedCurrentScripts = parseGil(workingGilBuf).scripts;
    const injectedScriptIds = new Set(scriptChanges.map(sc => sc.newId).filter(id => id !== null && id !== undefined));
    const targetScripts = parsedCurrentScripts.filter(s => injectedScriptIds.has(s.id));

    const cal = calibrateLuaScriptList(targetScripts, combinedGuidRemap, {
      mode: autoCalibrateLua,
    });

    if (cal.changedScriptCount > 0) {
      const calPatches = cal.scriptResults
        .filter(r => r.changed)
        .map(r => ({
          op: 'replace',
          id: r.id,
          relPath: r.relPath,
          source: r.source,
        }));
      const calPatchRes = patchGil(workingGilBuf, { scripts: calPatches }, {
        verify: false,
        strictMounts: false,
        updateTimestamps: false,
      });
      workingGilBuf = calPatchRes.buffer;
    }

    const calibrationPrompt = cal.totalUncalibrated > 0
      ? formatGuidCalibrationPrompt(guidRemapLedger, cal.uncalibrated)
      : null;

    if (cal.totalUncalibrated > 0) {
      warnings.push(
        `GUID 重映射后仍有 ${cal.totalUncalibrated} 处 Lua 源码引用尚未自动校准（已记录于 report.luaCalibration.uncalibrated），请核验区分模板索引与运行时实例 ID 后再真机使用。`
      );
    }

    luaCalibration = {
      mode: autoCalibrateLua,
      changedScriptCount: cal.changedScriptCount,
      totalReplaced: cal.totalReplaced,
      totalUncalibrated: cal.totalUncalibrated,
      totalSkipped: cal.totalSkipped,
      replaced: cal.replaced,
      uncalibrated: cal.uncalibrated,
      skipped: cal.skipped,
      calibrationPrompt,
    };
  }

  // 5. Rebuild f9 losslessly (preserving untouched widgets & non-501/502 fields verbatim)
  const { header, body: workingBody } = unwrapContainer(workingGilBuf, { expectedKind: CONTAINER_KIND.GIL, strict: true });
  const topFields = parseProtobuf(workingBody);
  const f9TopField = topFields.find(f => f.fieldNum === 9 && f.wireType === WIRE_TYPE.LEN);
  const f9RawEntries = f9TopField ? parseProtobuf(f9TopField.value) : [];

  // Track which existing widgets need parent children mutation
  const parentMutations = new Map(); // parentId -> { remove: Set, insert: [{ id, slotIndex }] }
  const ensureParentMut = pid => {
    if (!parentMutations.has(pid)) parentMutations.set(pid, { remove: new Set(), insert: [] });
    return parentMutations.get(pid);
  };

  // Remove replaced server containers from their old layout parents
  for (const oldWid of replacedOldWidgetIds) {
    const oldW = origRawF9.widgetById.get(oldWid);
    if (oldW?.parentId !== null && !replacedOldWidgetIds.has(oldW.parentId)) {
      ensureParentMut(oldW.parentId).remove.add(oldWid);
    }
  }
  for (const attach of serverContainersToAttach) {
    ensureParentMut(attach.layoutParentId).insert.push({ id: attach.newId, slotIndex: attach.slotIndex });
  }
  if (mountUnderWidgetId !== null && mountUnderWidgetId !== undefined && mountUnderChildrenToAdd.length > 0) {
    const m = ensureParentMut(Number(mountUnderWidgetId));
    for (const cid of mountUnderChildrenToAdd) {
      m.insert.push({ id: cid, slotIndex: -1 });
    }
  }

  // Compute new f9.f501 rootIds list preserving original order for untouched/in-place roots
  const nextRootIds = [];
  const addedRootByOldId = new Map(addedRootIds.map(x => [x.oldId, x.newId]));
  const insertedRootIds = new Set();

  for (const rid of origRawF9.rootIds) {
    if (replacedOldWidgetIds.has(rid)) {
      if (addedRootByOldId.has(rid)) {
        const replacementId = addedRootByOldId.get(rid);
        nextRootIds.push(replacementId);
        insertedRootIds.add(replacementId);
      }
      continue;
    }
    nextRootIds.push(rid);
    insertedRootIds.add(rid);
  }
  for (const { newId } of addedRootIds) {
    if (!insertedRootIds.has(newId)) {
      nextRootIds.push(newId);
      insertedRootIds.add(newId);
    }
  }

  // Build new f9 bytes
  const rebuiltF9Parts = [];
  let wroteF501 = false;
  const untouchedWidgetIds = [];

  for (const entry of f9RawEntries) {
    if (entry.fieldNum === 501 && entry.wireType === WIRE_TYPE.LEN) {
      if (!wroteF501 && nextRootIds.length > 0) {
        rebuiltF9Parts.push(encodeField(501, WIRE_TYPE.LEN, encodePackedVarints(nextRootIds)));
        wroteF501 = true;
      }
      continue;
    }

    if (entry.fieldNum === 502 && entry.wireType === WIRE_TYPE.LEN) {
      const w = inspectRawUiWidget(entry.value);
      const wid = w?.id ?? null;

      if (wid !== null && replacedOldWidgetIds.has(wid)) {
        // Dropped; replaced version will be appended below
        continue;
      }

      if (wid !== null && parentMutations.has(wid)) {
        const mut = parentMutations.get(wid);
        const patchedParent = patchWidgetChildrenList(entry.value, children => {
          const filtered = children.filter(cid => !mut.remove.has(cid));
          // Insert in slot order if specified, otherwise append
          const sortedIns = [...mut.insert].sort((a, b) => a.slotIndex - b.slotIndex);
          for (const ins of sortedIns) {
            if (filtered.includes(ins.id)) continue;
            if (ins.slotIndex >= 0 && ins.slotIndex <= filtered.length) {
              filtered.splice(ins.slotIndex, 0, ins.id);
            } else {
              filtered.push(ins.id);
            }
          }
          return filtered;
        });
        rebuiltF9Parts.push(
          patchedParent.changed ? encodeField(502, WIRE_TYPE.LEN, patchedParent.buffer) : entry.raw
        );
        if (!patchedParent.changed) untouchedWidgetIds.push(wid);
        continue;
      }

      if (wid !== null) untouchedWidgetIds.push(wid);
      rebuiltF9Parts.push(entry.raw);
      continue;
    }

    // Preserve f9.f503 and any unknown top-level f9 fields verbatim
    rebuiltF9Parts.push(entry.raw);
  }

  if (!wroteF501 && nextRootIds.length > 0) {
    rebuiltF9Parts.unshift(encodeField(501, WIRE_TYPE.LEN, encodePackedVarints(nextRootIds)));
  }

  // Append all newly prepared UI widgets
  for (const nw of newWidgetEntries) {
    rebuiltF9Parts.push(encodeField(502, WIRE_TYPE.LEN, nw.bytes));
  }

  const newF9Bytes = Buffer.concat(rebuiltF9Parts);

  // 6. Patch f9 (and optional timestamps) back into top-level .gil Protobuf body
  const allowedModifiedTopFields = [9];
  if (scriptChanges.length > 0) allowedModifiedTopFields.push(50);
  const nowSec = Math.floor(Date.now() / 1000);
  if (updateTimestamps) {
    allowedModifiedTopFields.push(40, 53);
  }

  let hasTopF9 = false;
  const finalTopParts = [];
  for (const tf of topFields) {
    if (tf.fieldNum === 9 && tf.wireType === WIRE_TYPE.LEN) {
      hasTopF9 = true;
      finalTopParts.push(encodeField(9, WIRE_TYPE.LEN, newF9Bytes));
    } else if (updateTimestamps && (tf.fieldNum === 40 || tf.fieldNum === 53) && tf.wireType === WIRE_TYPE.VARINT) {
      finalTopParts.push(encodeField(tf.fieldNum, WIRE_TYPE.VARINT, nowSec));
    } else {
      finalTopParts.push(tf.raw);
    }
  }
  if (!hasTopF9) {
    finalTopParts.push(encodeField(9, WIRE_TYPE.LEN, newF9Bytes));
  }

  const finalBody = Buffer.concat(finalTopParts);
  const finalGilBuf = wrapContainer(finalBody, {
    u1: header.u1,
    u2: header.u2,
    kind: header.kind,
  });

  const newWidgetIdSet = new Set(newWidgetEntries.map(x => x.newId));

  const verification = verify
    ? verifyInjectedGil(origGilBuf, finalGilBuf, {
        untouchedWidgetIds,
        injectedWidgetIds: newWidgetIdSet,
        allowedModifiedTopFields,
        strictMounts,
        strictTemplateRefs: options.strictTemplateRefs !== false,
        throwOnError: true,
      })
    : null;

  const widgetGuidRemap = {};
  for (const [oldId, newId] of widgetRemap.entries()) {
    if (oldId !== newId) widgetGuidRemap[String(oldId)] = newId;
  }
  const scriptGuidRemap = {};
  for (const [oldId, newId] of scriptRemap.entries()) {
    if (oldId !== newId) scriptGuidRemap[String(oldId)] = newId;
  }

  const removedWidgetIds = [...replacedOldWidgetIds].filter(id => !newWidgetIdSet.has(id));
  const replacedWidgetIds = [...replacedOldWidgetIds].filter(id => newWidgetIdSet.has(id));
  const addedWidgetIds = newWidgetEntries.map(x => x.newId).filter(id => !replacedOldWidgetIds.has(id));

  return {
    buffer: finalGilBuf,
    report: {
      mode: effectiveMode,
      conflictPolicy,
      originalSizeBytes: origGilBuf.length,
      patchedSizeBytes: finalGilBuf.length,
      deltaBytes: finalGilBuf.length - origGilBuf.length,
      addedWidgetIds,
      replacedWidgetIds,
      removedWidgetIds,
      attachedServerContainers: serverContainersToAttach,
      widgetGuidRemap,
      scriptGuidRemap,
      guidRemapLedger,
      luaCalibration,
      scriptChanges,
      warnings,
    },
    verification,
  };
}

/**
 * Convenience file-to-file wrapper for injectGiaIntoGil().
 * Never overwrites inputGilPath unless explicitly passed the same outputGilPath (with optional backup).
 */
export function injectGiaFileIntoGil(inputGilPath, giaPath, outputGilPath, options = {}) {
  const absIn = resolve(inputGilPath);
  const absGia = resolve(giaPath);
  const defaultOut = (() => {
    const ext = extname(absIn) || '.gil';
    const stem = basename(absIn, ext);
    return join(dirname(absIn), `${stem}.patched${ext}`);
  })();
  const absOut = resolve(outputGilPath || defaultOut);

  if (absOut === absIn && !options.allowOverwrite) {
    throw new Error(
      `Refusing to overwrite input .gil (${absIn}) by default. Specify a new outputGilPath or pass allowOverwrite: true.`
    );
  }

  const gilBuf = readFileSync(absIn);
  const giaBuf = readFileSync(absGia);
  const result = injectGiaIntoGil(gilBuf, giaBuf, options);

  if (!options.dryRun) {
    mkdirSync(dirname(absOut), { recursive: true });
    if (absOut === absIn && options.backup !== false && existsSync(absIn)) {
      const backupPath = `${absIn}.bak.${Date.now()}`;
      writeFileSync(backupPath, gilBuf);
      result.backupPath = backupPath;
    }
    writeFileSync(absOut, result.buffer);
  }

  return {
    ...result,
    inputGilPath: absIn,
    giaPath: absGia,
    outputGilPath: absOut,
  };
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Miliastra Wonderland 7.2.0 .gil f9 UI widget raw inspector & functional unit catalog.

import { CONTAINER_KIND, unwrapContainer } from './container.mjs';
import { WIDGET_KIND_MAP, parseGil } from './gil.mjs';
import {
  WIRE_TYPE,
  decodePackedVarints,
  parseProtobuf,
  tryParseProtobuf,
} from './protobuf.mjs';

export const SYSTEM_HIERARCHY_ROOT_NAMES = new Set([
  'HierarchyRoot',
  'ExclusiveEleGroupHierarchyRoot',
  'ClientUIRootHierarchyRoot',
  'ClientUIPrototypeHierarchyRoot',
]);

export const DEFAULT_LAYOUT_NAMES = new Set([
  '默认布局',
  'DefaultLayout',
]);

const GIL_WIDGET_GUID_MIN = 0x40000000;
const GIL_WIDGET_GUID_MAX = 0x403fffff;

function isPlausibleWidgetGuid(val) {
  return Number.isSafeInteger(val) && val >= GIL_WIDGET_GUID_MIN && val <= GIL_WIDGET_GUID_MAX;
}

/**
 * Recursively extract plausible Miliastra UI widget GUIDs (0x40000000..0x403FFFFF)
 * from an opaque protobuf or ASCII-decimal payload (used by f77 templateRefSlot,
 * f76 templateRefOuter, f80 gridView item template refs, and f79 grid outer slot).
 */
export function extractGuidsFromRawBytes(rawBytes, maxDepth = 4) {
  if (!rawBytes || rawBytes.length === 0) return [];
  const buf = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes);
  const found = new Set();

  function walk(slice, depth) {
    if (!slice || slice.length === 0 || depth > maxDepth) return;
    // Check plain ASCII decimal GUID string (e.g. "1073741854")
    if (slice.length >= 9 && slice.length <= 12) {
      const text = slice.toString('utf8').trim();
      if (/^\d{9,10}$/.test(text)) {
        const n = Number(text);
        if (isPlausibleWidgetGuid(n)) {
          found.add(n);
          return;
        }
      }
    }
    const parsed = tryParseProtobuf(slice);
    if (!parsed) return;
    for (const f of parsed) {
      if (f.wireType === WIRE_TYPE.VARINT) {
        const v = Number(f.value);
        if (isPlausibleWidgetGuid(v)) found.add(v);
      } else if (f.wireType === WIRE_TYPE.LEN && f.value.length > 0) {
        // Check if it is packed varints of GUIDs
        if (f.value.length >= 4 && f.value.length <= 4096) {
          try {
            const packed = decodePackedVarints(f.value);
            if (packed.length > 0 && packed.every(v => isPlausibleWidgetGuid(v))) {
              for (const v of packed) found.add(v);
              continue;
            }
          } catch {}
        }
        walk(f.value, depth + 1);
      }
    }
  }

  walk(buf, 0);
  return [...found];
}

function extractScriptIdsFromF74(f74Bytes) {
  const scriptIds = new Set();
  const f74Fields = tryParseProtobuf(f74Bytes);
  if (!f74Fields) return [];

  for (const field of f74Fields) {
    if ((field.fieldNum === 502 || field.fieldNum === 2) && field.wireType === WIRE_TYPE.LEN) {
      const refFields = tryParseProtobuf(field.value);
      if (!refFields) continue;
      for (const rf of refFields) {
        if ((rf.fieldNum === 1 || rf.fieldNum === 501) && rf.wireType === WIRE_TYPE.VARINT) {
          scriptIds.add(Number(rf.value));
        } else if (rf.wireType === WIRE_TYPE.LEN) {
          const inner = tryParseProtobuf(rf.value);
          if (!inner) continue;
          for (const inf of inner) {
            if ((inf.fieldNum === 1 || inf.fieldNum === 501) && inf.wireType === WIRE_TYPE.VARINT) {
              scriptIds.add(Number(inf.value));
            }
          }
        }
      }
    } else if ((field.fieldNum === 502 || field.fieldNum === 2) && field.wireType === WIRE_TYPE.VARINT) {
      scriptIds.add(Number(field.value));
    }
  }

  return [...scriptIds];
}

/**
 * Inspect a single raw UiControlGroup.ContentWrapper (f9.f502 value bytes or .gia ui.content bytes).
 * Preserves the raw buffer alongside decoded structural metadata.
 */
export function inspectRawUiWidget(widgetBytes) {
  const buf = Buffer.isBuffer(widgetBytes) ? widgetBytes : Buffer.from(widgetBytes);
  const fields = tryParseProtobuf(buf);
  if (!fields) {
    return null;
  }

  let id = null;
  let parentId = null;
  let children = [];
  let name = '';
  let infoGuid = null;
  let infoIndex = null;
  let hasInfoRelated = false;
  let infoRelatedGuids = [];
  let rootChildRef = null;
  let templateRefSlotBytes = null;
  let templateRefOuterBytes = null;
  let gridViewBytes = null;
  let gridOuterBytes = null;
  let buttonChildRefs = {
    defaultChild: null,
    hoverChild: null,
    pressedChild: null,
    disabledChild: null,
  };
  const kindCodes = [];
  const mountedScriptIds = new Set();

  for (const f of fields) {
    if (f.fieldNum === 501 && f.wireType === WIRE_TYPE.VARINT) {
      id = Number(f.value);
    } else if (f.fieldNum === 504 && f.wireType === WIRE_TYPE.VARINT) {
      parentId = Number(f.value);
    } else if (f.fieldNum === 503 && f.wireType === WIRE_TYPE.LEN) {
      try {
        children = decodePackedVarints(f.value);
      } catch {
        children = [];
      }
    } else if (f.fieldNum === 502 && f.wireType === WIRE_TYPE.LEN) {
      const infoFields = tryParseProtobuf(f.value);
      if (!infoFields) continue;
      let infoType = null;
      for (const inf of infoFields) {
        if (inf.fieldNum === 501 && inf.wireType === WIRE_TYPE.VARINT) {
          infoType = Number(inf.value);
        }
      }
      for (const inf of infoFields) {
        if (inf.fieldNum === 11 && inf.wireType === WIRE_TYPE.LEN) {
          const sub = tryParseProtobuf(inf.value);
          const vf = sub?.find(x => x.fieldNum === 501 && x.wireType === WIRE_TYPE.VARINT);
          if (vf) infoGuid = Number(vf.value);
        } else if (inf.fieldNum === 12 && inf.wireType === WIRE_TYPE.LEN) {
          const sub = tryParseProtobuf(inf.value);
          const vf = sub?.find(x => x.fieldNum === 501 && x.wireType === WIRE_TYPE.VARINT);
          if (vf) infoIndex = Number(vf.value);
        } else if (inf.fieldNum === 14 && inf.wireType === WIRE_TYPE.LEN) {
          hasInfoRelated = true;
          const sub = tryParseProtobuf(inf.value);
          if (sub) {
            for (const x of sub) {
              if (x.fieldNum === 501 && x.wireType === WIRE_TYPE.VARINT) {
                infoRelatedGuids.push(Number(x.value));
              } else if (x.fieldNum === 501 && x.wireType === WIRE_TYPE.LEN) {
                try {
                  infoRelatedGuids.push(...decodePackedVarints(x.value));
                } catch {}
              }
            }
          }
        }
      }
      if (infoType === 4) hasInfoRelated = true;
    } else if (f.fieldNum === 505 && f.wireType === WIRE_TYPE.LEN) {
      const dataFields = tryParseProtobuf(f.value);
      if (!dataFields) continue;
      for (const cf of dataFields) {
        if (cf.fieldNum === 76 && cf.wireType === WIRE_TYPE.LEN && cf.value.length > 0) {
          templateRefOuterBytes = cf.value;
        } else if (cf.fieldNum === 79 && cf.wireType === WIRE_TYPE.LEN && cf.value.length > 0) {
          gridOuterBytes = cf.value;
        } else if (cf.fieldNum === 12 && cf.wireType === WIRE_TYPE.LEN) {
          const nameSub = tryParseProtobuf(cf.value);
          const nameField = nameSub?.find(
            x => (x.fieldNum === 501 || x.fieldNum === 1) && x.wireType === WIRE_TYPE.LEN
          );
          if (nameField) name = nameField.value.toString('utf8');
        } else if (cf.fieldNum === 503 && cf.wireType === WIRE_TYPE.LEN) {
          const detailSub = tryParseProtobuf(cf.value);
          if (!detailSub) continue;
          for (const df of detailSub) {
            if (df.fieldNum === 502 && df.wireType === WIRE_TYPE.VARINT) {
              kindCodes.push(Number(df.value));
            } else if (df.fieldNum === 73 && df.wireType === WIRE_TYPE.LEN) {
              const rcSub = tryParseProtobuf(df.value);
              const rcField = rcSub?.find(x => x.fieldNum === 501 && x.wireType === WIRE_TYPE.VARINT);
              if (rcField) rootChildRef = Number(rcField.value);
            } else if ((df.fieldNum === 74 || df.fieldNum === 574) && df.wireType === WIRE_TYPE.LEN) {
              for (const sid of extractScriptIdsFromF74(df.value)) {
                mountedScriptIds.add(sid);
              }
            } else if (df.fieldNum === 77 && df.wireType === WIRE_TYPE.LEN) {
              templateRefSlotBytes = df.value;
            } else if (df.fieldNum === 80 && df.wireType === WIRE_TYPE.LEN) {
              gridViewBytes = df.value;
            } else if (df.fieldNum === 81 && df.wireType === WIRE_TYPE.LEN) {
              const btnSub = tryParseProtobuf(df.value);
              if (btnSub) {
                for (const bf of btnSub) {
                  if (bf.wireType !== WIRE_TYPE.VARINT) continue;
                  const val = Number(bf.value);
                  if (bf.fieldNum === 501) buttonChildRefs.defaultChild = val;
                  else if (bf.fieldNum === 502) buttonChildRefs.hoverChild = val;
                  else if (bf.fieldNum === 503) buttonChildRefs.pressedChild = val;
                  else if (bf.fieldNum === 504) buttonChildRefs.disabledChild = val;
                }
              }
            }
          }
        }
      }
    }
  }

  const matchedKindCode = kindCodes.find(code => Object.prototype.hasOwnProperty.call(WIDGET_KIND_MAP, code));
  const isServerContainer = kindCodes.includes(82);
  const isClientNode = kindCodes.includes(86);
  const isSystemRoot = SYSTEM_HIERARCHY_ROOT_NAMES.has(name);
  const isBuiltinHud = !isServerContainer && !isClientNode && (kindCodes.includes(11) || kindCodes.includes(23));

  const excludeSelfAndLocal = new Set([id, parentId, rootChildRef, ...children, ...mountedScriptIds].filter(v => v !== null));
  const templateRefIds = [
    ...new Set([
      ...extractGuidsFromRawBytes(templateRefSlotBytes),
      ...extractGuidsFromRawBytes(templateRefOuterBytes),
    ].filter(v => !excludeSelfAndLocal.has(v))),
  ];
  const gridItemTemplateIds = kindCodes.includes(92)
    ? [
        ...new Set([
          ...extractGuidsFromRawBytes(gridViewBytes),
          ...extractGuidsFromRawBytes(gridOuterBytes),
        ].filter(v => !excludeSelfAndLocal.has(v))),
      ]
    : [];
  const referencedTemplateIds = [...new Set([...templateRefIds, ...gridItemTemplateIds])];

  return {
    id,
    parentId,
    children,
    name,
    infoGuid,
    infoIndex,
    hasInfoRelated,
    infoRelatedGuids,
    rootChildRef,
    templateRefSlotBytes,
    templateRefOuterBytes,
    gridViewBytes,
    gridOuterBytes,
    templateRefIds,
    gridItemTemplateIds,
    referencedTemplateIds,
    buttonChildRefs,
    kindCodes,
    primaryKindCode: matchedKindCode ?? (kindCodes[0] ?? null),
    primaryKind: matchedKindCode
      ? WIDGET_KIND_MAP[matchedKindCode]
      : (kindCodes.includes(11) ? '内置布局节点(hudLayout)' : '控件节点(widget)'),
    isServerContainer,
    isClientNode,
    isSystemRoot,
    isBuiltinHud,
    isClientTemplateMarker: isClientNode && (infoIndex !== null || hasInfoRelated),
    mountedScriptIds: [...mountedScriptIds],
    rawBytes: buf,
  };
}

/**
 * Parse raw f9 (UIControlGroup) bytes into indexed raw widget records.
 */
export function parseRawF9(f9Bytes) {
  if (!f9Bytes || f9Bytes.length === 0) {
    return {
      rootIds: [],
      widgets: [],
      widgetById: new Map(),
      entries: [],
    };
  }

  const entries = parseProtobuf(f9Bytes);
  const rootIds = [];
  const widgets = [];
  const widgetById = new Map();

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.fieldNum === 501 && entry.wireType === WIRE_TYPE.LEN) {
      try {
        rootIds.push(...decodePackedVarints(entry.value));
      } catch {}
    } else if (entry.fieldNum === 502 && entry.wireType === WIRE_TYPE.LEN) {
      const inspected = inspectRawUiWidget(entry.value);
      if (inspected) {
        inspected.entryIndex = i;
        widgets.push(inspected);
        if (inspected.id !== null) {
          widgetById.set(inspected.id, inspected);
        }
      }
    }
  }

  return { rootIds, widgets, widgetById, entries };
}

/**
 * Recursively collect all widget IDs in a subtree starting at rootId (pre-order, cycle-safe).
 */
export function collectSubtreeWidgetIds(rootId, widgetById, options = {}) {
  const { followRootChildRef = false } = options;
  const result = [];
  const visited = new Set();

  function visit(wid) {
    if (wid === null || wid === undefined || visited.has(wid)) return;
    const w = widgetById.get(wid);
    if (!w) return;
    visited.add(wid);
    result.push(wid);
    if (followRootChildRef && w.rootChildRef !== null && widgetById.has(w.rootChildRef)) {
      visit(w.rootChildRef);
    }
    for (const cid of w.children) {
      visit(cid);
    }
  }

  visit(rootId);
  return result;
}

function extractReferencedTemplateIds(widget) {
  if (!widget) return [];
  if (Array.isArray(widget.referencedTemplateIds)) {
    return widget.referencedTemplateIds;
  }
  return [
    ...new Set([
      ...extractGuidsFromRawBytes(widget.templateRefSlotBytes),
      ...extractGuidsFromRawBytes(widget.templateRefOuterBytes),
      ...(widget.kindCodes?.includes(92)
        ? [
            ...extractGuidsFromRawBytes(widget.gridViewBytes),
            ...extractGuidsFromRawBytes(widget.gridOuterBytes),
          ]
        : []),
    ]),
  ];
}

/**
 * Catalog all functional UI units inside a .gil archive into:
 *   - builtinLayouts: protected built-in HUD layout roots (e.g. 默认布局) & system hierarchy roots
 *   - serverContainers: each kindCode=82 客户端控件容器 + its rootChildRef client UI tree
 *   - clientTemplates: each independent client UI template root in f9.f501
 *   - orphanRoots: any remaining custom non-builtin roots
 */
export function catalogGilUiUnits(gilInput) {
  let gilBuf = null;
  let parsedGil = null;
  if (Buffer.isBuffer(gilInput) || gilInput instanceof Uint8Array) {
    gilBuf = Buffer.isBuffer(gilInput) ? gilInput : Buffer.from(gilInput);
    parsedGil = parseGil(gilBuf);
  } else if (gilInput && typeof gilInput === 'object' && gilInput.format === 'gil' && gilInput.rawBody) {
    parsedGil = gilInput;
  } else {
    throw new Error('catalogGilUiUnits expects a .gil Buffer or parseGil() result');
  }

  const body = gilBuf
    ? unwrapContainer(gilBuf, { expectedKind: CONTAINER_KIND.GIL, strict: true }).body
    : parsedGil.rawBody;
  const topFields = parseProtobuf(body);
  const f9Field = topFields.find(f => f.fieldNum === 9 && f.wireType === WIRE_TYPE.LEN);
  const rawF9 = parseRawF9(f9Field ? f9Field.value : Buffer.alloc(0));
  const { rootIds, widgets, widgetById } = rawF9;
  const scriptsById = new Map(parsedGil.scripts.filter(s => s.id !== null).map(s => [s.id, s]));

  // 1. Identify default/builtin layout roots and system hierarchy roots
  const builtinLayouts = [];
  const systemRoots = [];
  const layoutRootIds = new Set();

  for (const rid of rootIds) {
    const w = widgetById.get(rid);
    if (!w) continue;
    if (w.isSystemRoot) {
      systemRoots.push({
        id: w.id,
        name: w.name,
        children: w.children,
      });
    } else if (!w.isClientNode && !w.isServerContainer && (w.kindCodes.includes(11) || DEFAULT_LAYOUT_NAMES.has(w.name))) {
      layoutRootIds.add(w.id);
      builtinLayouts.push({
        id: w.id,
        name: w.name || `#${w.id}`,
        children: w.children,
        serverContainerIds: w.children.filter(cid => widgetById.get(cid)?.isServerContainer),
        builtinChildCount: w.children.filter(cid => !widgetById.get(cid)?.isServerContainer).length,
      });
    }
  }

  const defaultLayoutId =
    builtinLayouts.find(l => DEFAULT_LAYOUT_NAMES.has(l.name))?.id ??
    builtinLayouts[0]?.id ??
    null;

  // 2. Identify all server containers (kindCode=82) and their pointed client roots
  const clientRootOwnedByContainer = new Map(); // clientRootId -> serverContainerId
  const serverContainers = [];

  for (const w of widgets) {
    if (!w.isServerContainer) continue;
    const layoutParent = w.parentId !== null ? widgetById.get(w.parentId) : null;
    const layoutSlotIndex = layoutParent ? layoutParent.children.indexOf(w.id) : -1;
    const clientRootId = w.rootChildRef !== null && widgetById.has(w.rootChildRef) ? w.rootChildRef : null;
    if (clientRootId !== null) {
      clientRootOwnedByContainer.set(clientRootId, w.id);
    }

    const clientSubtreeIds = clientRootId !== null ? collectSubtreeWidgetIds(clientRootId, widgetById) : [];
    const directChildIds = w.children.flatMap(cid => collectSubtreeWidgetIds(cid, widgetById));
    const allSubtreeIds = [...new Set([w.id, ...clientSubtreeIds, ...directChildIds])];

    const mountedScriptIds = new Set();
    const referencedTemplateIds = new Set();
    const gridItemTemplateIds = new Set();
    const referenceEdges = [];
    for (const sid of allSubtreeIds) {
      const node = widgetById.get(sid);
      if (!node) continue;
      for (const mId of node.mountedScriptIds) mountedScriptIds.add(mId);
      for (const refId of node.templateRefIds || []) {
        referencedTemplateIds.add(refId);
        referenceEdges.push({
          fromWidgetId: node.id,
          fromWidgetName: node.name || `#${node.id}`,
          fromWidgetKind: node.primaryKind,
          toTemplateId: refId,
          reason: 'template-ref',
        });
      }
      for (const refId of node.gridItemTemplateIds || []) {
        referencedTemplateIds.add(refId);
        gridItemTemplateIds.add(refId);
        referenceEdges.push({
          fromWidgetId: node.id,
          fromWidgetName: node.name || `#${node.id}`,
          fromWidgetKind: node.primaryKind,
          toTemplateId: refId,
          reason: 'grid-item',
        });
      }
    }

    const clientRoot = clientRootId !== null ? widgetById.get(clientRootId) : null;
    serverContainers.push({
      unitId: `server-container:${w.id}`,
      unitType: 'server-container',
      rootId: w.id,
      name: w.name || `客户端控件容器_${w.id}`,
      layoutParentId: w.parentId,
      layoutParentName: layoutParent?.name || null,
      layoutSlotIndex,
      clientRootId,
      clientRootName: clientRoot?.name || null,
      widgetCount: allSubtreeIds.length,
      clientWidgetCount: clientSubtreeIds.length,
      subtreeWidgetIds: allSubtreeIds,
      clientSubtreeWidgetIds: clientSubtreeIds,
      mountedScriptIds: [...mountedScriptIds],
      mountedScripts: [...mountedScriptIds].map(id => {
        const s = scriptsById.get(id);
        return { id, displayName: s?.displayName ?? null, relPath: s?.relPath ?? null };
      }),
      referencedTemplateIds: [...referencedTemplateIds],
      gridItemTemplateIds: [...gridItemTemplateIds],
      referenceEdges,
      transitiveTemplateIds: [],
    });
  }

  // 3. Identify all client templates & any orphan custom roots in f9.f501
  const clientTemplates = [];
  const orphanRoots = [];
  const systemRootIds = new Set(systemRoots.map(r => r.id));

  for (const rid of rootIds) {
    if (layoutRootIds.has(rid) || systemRootIds.has(rid)) continue;
    if (clientRootOwnedByContainer.has(rid)) continue;
    const w = widgetById.get(rid);
    if (!w) continue;

    const subtreeIds = collectSubtreeWidgetIds(w.id, widgetById);
    const mountedScriptIds = new Set();
    const referencedTemplateIds = new Set();
    const gridItemTemplateIds = new Set();
    const referenceEdges = [];
    for (const sid of subtreeIds) {
      const node = widgetById.get(sid);
      if (!node) continue;
      for (const mId of node.mountedScriptIds) mountedScriptIds.add(mId);
      for (const refId of node.templateRefIds || []) {
        if (refId !== w.id) {
          referencedTemplateIds.add(refId);
          referenceEdges.push({
            fromWidgetId: node.id,
            fromWidgetName: node.name || `#${node.id}`,
            fromWidgetKind: node.primaryKind,
            toTemplateId: refId,
            reason: 'template-ref',
          });
        }
      }
      for (const refId of node.gridItemTemplateIds || []) {
        if (refId !== w.id) {
          referencedTemplateIds.add(refId);
          gridItemTemplateIds.add(refId);
          referenceEdges.push({
            fromWidgetId: node.id,
            fromWidgetName: node.name || `#${node.id}`,
            fromWidgetKind: node.primaryKind,
            toTemplateId: refId,
            reason: 'grid-item',
          });
        }
      }
    }

    const mountedScripts = [...mountedScriptIds].map(id => {
      const s = scriptsById.get(id);
      return { id, displayName: s?.displayName ?? null, relPath: s?.relPath ?? null };
    });

    if (w.isClientNode) {
      clientTemplates.push({
        unitId: `client-template:${w.id}`,
        unitType: 'client-template',
        rootId: w.id,
        name: w.name || `客户端模板_${w.id}`,
        primaryKind: w.primaryKind,
        primaryKindCode: w.primaryKindCode,
        infoIndex: w.infoIndex,
        hasInfoRelated: w.hasInfoRelated,
        widgetCount: subtreeIds.length,
        subtreeWidgetIds: subtreeIds,
        mountedScriptIds: [...mountedScriptIds],
        mountedScripts,
        referencedTemplateIds: [...referencedTemplateIds],
        gridItemTemplateIds: [...gridItemTemplateIds],
        referenceEdges,
        transitiveTemplateIds: [],
      });
    } else {
      orphanRoots.push({
        unitId: `orphan-root:${w.id}`,
        unitType: 'orphan-root',
        rootId: w.id,
        name: w.name || `自定义根节点_${w.id}`,
        primaryKind: w.primaryKind,
        primaryKindCode: w.primaryKindCode,
        widgetCount: subtreeIds.length,
        subtreeWidgetIds: subtreeIds,
        mountedScriptIds: [...mountedScriptIds],
        mountedScripts,
      });
    }
  }

  const allExtractableUnits = [...serverContainers, ...clientTemplates];
  const clientTemplateByRootId = new Map(clientTemplates.map(t => [t.rootId, t]));

  // Compute transitive template dependencies (BFS with cycle protection) for every unit
  for (const unit of allExtractableUnits) {
    const visited = new Set();
    const queue = [...(unit.referencedTemplateIds || [])];
    while (queue.length > 0) {
      const tid = queue.shift();
      if (tid === unit.rootId || visited.has(tid)) continue;
      const tpl = clientTemplateByRootId.get(tid);
      if (!tpl) continue;
      visited.add(tid);
      for (const nextId of tpl.referencedTemplateIds || []) {
        if (!visited.has(nextId)) queue.push(nextId);
      }
    }
    unit.transitiveTemplateIds = [...visited];
  }

  const allWidgetIds = new Set(widgets.map(w => w.id).filter(id => id !== null));
  const usedTemplateInfoIndices = new Set(
    clientTemplates.map(t => t.infoIndex).filter(v => Number.isInteger(v) && v > 0)
  );

  return {
    stageId: parsedGil.stageId,
    levelName: parsedGil.levelName,
    defaultLayoutId,
    summary: {
      totalWidgets: widgets.length,
      rootIdCount: rootIds.length,
      builtinLayoutCount: builtinLayouts.length,
      systemRootCount: systemRoots.length,
      serverContainerCount: serverContainers.length,
      clientTemplateCount: clientTemplates.length,
      orphanRootCount: orphanRoots.length,
      scriptCount: parsedGil.scripts.length,
      mountCount: parsedGil.ui.mounts.length,
    },
    builtinLayouts,
    systemRoots,
    serverContainers,
    clientTemplates,
    orphanRoots,
    units: allExtractableUnits,
    scripts: parsedGil.scripts,
    _internal: {
      rawF9,
      allWidgetIds,
      usedTemplateInfoIndices,
      scriptsById,
    },
  };
}

/**
 * Resolve transitive dependency closure for an initial list of selected UI units.
 * Follows both template-reference widgets (kind=89, f77/f76) and grid-view item
 * template references (kind=92, f80/f79) recursively with cycle protection.
 */
export function resolveUnitDependencyClosure(catalog, initialUnits = []) {
  const clientTemplateByRootId = new Map((catalog.clientTemplates || []).map(t => [t.rootId, t]));
  const result = [];
  const seenUnitIds = new Set();
  const directUnitIds = [];
  const autoIncludedUnitIds = [];
  const edges = [];
  const unresolvedTemplateIds = new Set();
  const queue = [];

  for (const unit of initialUnits) {
    if (!unit || seenUnitIds.has(unit.unitId)) continue;
    seenUnitIds.add(unit.unitId);
    directUnitIds.push(unit.unitId);
    result.push(unit);
    queue.push(unit);
  }

  while (queue.length > 0) {
    const curr = queue.shift();
    const currEdges = curr.referenceEdges || [];
    const fallbackRefIds = curr.referencedTemplateIds || [];
    const refEntries = currEdges.length > 0
      ? currEdges
      : fallbackRefIds.map(tid => ({
          fromWidgetId: curr.rootId,
          fromWidgetName: curr.name,
          fromWidgetKind: curr.primaryKind || curr.unitType,
          toTemplateId: tid,
          reason: 'template-ref',
        }));

    for (const edge of refEntries) {
      const targetId = edge.toTemplateId;
      const targetTpl = clientTemplateByRootId.get(targetId);
      if (!targetTpl) {
        if (!catalog._internal?.rawF9?.widgetById?.has(targetId)) {
          unresolvedTemplateIds.add(targetId);
        }
        continue;
      }
      edges.push({
        fromUnitId: curr.unitId,
        fromWidgetId: edge.fromWidgetId,
        fromWidgetName: edge.fromWidgetName,
        fromWidgetKind: edge.fromWidgetKind,
        toUnitId: targetTpl.unitId,
        toTemplateId: targetTpl.rootId,
        toTemplateName: targetTpl.name,
        reason: edge.reason || 'template-ref',
      });
      if (!seenUnitIds.has(targetTpl.unitId)) {
        seenUnitIds.add(targetTpl.unitId);
        autoIncludedUnitIds.push(targetTpl.unitId);
        result.push(targetTpl);
        queue.push(targetTpl);
      }
    }
  }

  return {
    units: result,
    directUnitIds,
    autoIncludedUnitIds,
    edges,
    unresolvedTemplateIds: [...unresolvedTemplateIds],
  };
}

/**
 * Select extractable UI units from a catalog by unitIds, rootIds, names, or types.
 * By default (includeReferencedTemplates=true), automatically expands the recursive
 * dependency closure of referenced sub-templates (template-ref + grid item templates).
 */
export function selectGilUiUnits(catalog, selector = {}) {
  const {
    unitIds = null,
    rootIds = null,
    names = null,
    types = null,
    all = false,
    includeReferencedTemplates = true,
  } = selector;

  const available = catalog.units || [];
  let initial;
  if (all || (!unitIds?.length && !rootIds?.length && !names?.length && !types?.length)) {
    initial = [...available];
  } else {
    const unitIdSet = new Set((unitIds || []).map(String));
    const rootIdSet = new Set((rootIds || []).map(Number));
    const nameSet = new Set((names || []).map(s => String(s).trim().toLowerCase()));
    const typeSet = new Set((types || []).map(String));

    initial = [];
    const seen = new Set();

    for (const unit of available) {
      const matchUnitId = unitIdSet.size > 0 && unitIdSet.has(unit.unitId);
      const matchRootId = rootIdSet.size > 0 && (rootIdSet.has(unit.rootId) || (unit.clientRootId && rootIdSet.has(unit.clientRootId)));
      const matchName = nameSet.size > 0 && (
        nameSet.has(unit.name.trim().toLowerCase()) ||
        (unit.clientRootName && nameSet.has(unit.clientRootName.trim().toLowerCase()))
      );
      const matchType = typeSet.size > 0 && typeSet.has(unit.unitType);

      if (matchUnitId || matchRootId || matchName || matchType) {
        if (!seen.has(unit.unitId)) {
          seen.add(unit.unitId);
          initial.push(unit);
        }
      }
    }
  }

  if (!includeReferencedTemplates) {
    return initial;
  }
  return resolveUnitDependencyClosure(catalog, initial).units;
}

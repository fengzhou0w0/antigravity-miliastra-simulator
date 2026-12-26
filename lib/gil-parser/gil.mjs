// SPDX-License-Identifier: GPL-3.0-or-later
// High-level Miliastra Wonderland 7.2.0 .gil level archive & .gia asset package parser.

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, posix, relative, resolve } from 'node:path';
import { CONTAINER_KIND, unwrapContainer } from './container.mjs';
import {
  WIRE_TYPE,
  decodePackedVarints,
  parseProtobuf,
  tryParseProtobuf,
} from './protobuf.mjs';

/**
 * Known Miliastra Wonderland 7.2.0 .gil top-level Protobuf field names.
 */
export const GIL_TOP_LEVEL_FIELDS = Object.freeze({
  1: 'StageId',
  2: 'LevelName',
  3: 'LevelDescription',
  4: 'Prefabs',
  5: 'SceneEntities',
  6: 'Outliner',
  7: 'Terrains',
  8: 'Reserved8',
  9: 'UIControlGroup',
  10: 'ServerNodeGraphs',
  11: 'LevelSettings',
  12: 'GlobalTimers',
  14: 'Config14',
  15: 'CombatAndEnvConfigs',
  16: 'CombatAndEnvConfigsMirror',
  18: 'CameraTemplates',
  20: 'ProjectileMirrors',
  23: 'GlobalAudio',
  25: 'AssetPacks',
  27: 'Decorations',
  29: 'Config29',
  30: 'ObjectPools',
  33: 'DeployGroups',
  34: 'ArchiveFormatFlag',
  35: 'Localization',
  36: 'ChatChannels',
  37: 'BakedNavMesh',
  38: 'NavMeshFlag',
  39: 'CreatedTimestamp',
  40: 'UpdatedTimestamp',
  41: 'SchemaVersion',
  43: 'EditorVersion',
  48: 'MinimapConfigs',
  49: 'MinimapTextures',
  50: 'ClientScripts',
  52: 'StageIdMirror',
  53: 'SavedTimestamp',
});

/**
 * Known Miliastra Wonderland client UI widget kind codes in f9.f502 -> f505.f503.f502.
 */
export const WIDGET_KIND_MAP = Object.freeze({
  82: '客户端控件容器(rootHolder)',
  84: '文本框(text)',
  85: '光标检测区(cursorArea)',
  89: '模板引用(reference)',
  91: '容器(container)',
  92: '网格视窗(grid)',
  93: '预设按钮(presetButton)',
  94: '文本视窗(textWindow)',
  95: '按键提示(keyHint)',
  96: '图片(image)',
  98: '界面动效(animation)',
  99: '全屏动效(fullscreenAnimation)',
});

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export function normalizeRelLuaPath(rawPath, fallbackIndex = 1) {
  const cleaned = String(rawPath || '')
    .replace(/\\/g, '/')
    .split('/')
    .filter(seg => seg && seg !== '.' && seg !== '..')
    .join('/');
  const base = cleaned || `script_${fallbackIndex}`;
  return base.toLowerCase().endsWith('.lua') ? base : `${base}.lua`;
}

/**
 * Parse .gil top-level f50 (ClientScripts).
 * Each f50.f1 entry contains:
 *   f1 (varint): script GUID / ID
 *   f2 (bytes/utf8): display name
 *   f3 (bytes/utf8): relative Lua path
 *   f5 (bytes/utf8): inline Lua source code
 */
export function parseGilClientScripts(f50Bytes) {
  if (!f50Bytes || f50Bytes.length === 0) return [];
  const entries = parseProtobuf(f50Bytes);
  const scripts = [];
  let idx = 0;

  for (const entry of entries) {
    if (entry.fieldNum !== 1 || entry.wireType !== WIRE_TYPE.LEN) continue;
    idx++;
    const sub = parseProtobuf(entry.value);
    let id = null;
    let displayName = '';
    let rawRelPath = '';
    let sourceBuf = Buffer.alloc(0);

    for (const sf of sub) {
      if (sf.fieldNum === 1 && sf.wireType === WIRE_TYPE.VARINT) {
        id = Number(sf.value);
      } else if (sf.fieldNum === 2 && sf.wireType === WIRE_TYPE.LEN) {
        displayName = sf.value.toString('utf8');
      } else if (sf.fieldNum === 3 && sf.wireType === WIRE_TYPE.LEN) {
        rawRelPath = sf.value.toString('utf8');
      } else if (sf.fieldNum === 5 && sf.wireType === WIRE_TYPE.LEN) {
        sourceBuf = sf.value;
      }
    }

    const relPath = normalizeRelLuaPath(rawRelPath || displayName, idx);
    const source = sourceBuf.toString('utf8');
    scripts.push({
      id,
      displayName: displayName || posix.basename(relPath, '.lua'),
      relPath,
      source,
      sizeBytes: sourceBuf.length,
      lineCount: source.length === 0 ? 0 : source.split(/\r?\n/).length,
      sha256: sha256Hex(sourceBuf),
    });
  }

  return scripts;
}

function extractScriptIdsFromF74(f74Bytes) {
  const scriptIds = new Set();
  const f74Fields = tryParseProtobuf(f74Bytes);
  if (!f74Fields) return [];

  for (const field of f74Fields) {
    // 7.2.0 editor schema uses f502 (or unshifted f2) to hold mounted script ref messages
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
 * Parse .gil top-level f9 (UIControlGroup, 7.2.0 editor +500 schema).
 * Extracts root IDs (f501), widget records (f502), hierarchy paths, and f74 script mounts.
 */
export function parseGilUIControlGroup(f9Bytes, scriptsById = new Map()) {
  if (!f9Bytes || f9Bytes.length === 0) {
    return { rootIds: [], widgets: [], mounts: [] };
  }

  const entries = parseProtobuf(f9Bytes);
  const rootIds = [];
  const widgets = [];
  const widgetById = new Map();

  for (const entry of entries) {
    if (entry.fieldNum === 501 && entry.wireType === WIRE_TYPE.LEN) {
      try {
        rootIds.push(...decodePackedVarints(entry.value));
      } catch {
        // Ignore non-packed unexpected payloads gracefully
      }
      continue;
    }

    if (entry.fieldNum !== 502 || entry.wireType !== WIRE_TYPE.LEN) continue;
    const wf = tryParseProtobuf(entry.value);
    if (!wf) continue;

    let id = null;
    let parentId = null;
    let children = [];
    let name = '';
    const kindCodes = [];
    const mountedScriptIds = new Set();

    for (const f of wf) {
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
      } else if (f.fieldNum === 505 && f.wireType === WIRE_TYPE.LEN) {
        const compFields = tryParseProtobuf(f.value);
        if (!compFields) continue;
        for (const cf of compFields) {
          if (cf.fieldNum === 12 && cf.wireType === WIRE_TYPE.LEN) {
            const nameSub = tryParseProtobuf(cf.value);
            const nameField = nameSub?.find(
              x => (x.fieldNum === 501 || x.fieldNum === 1) && x.wireType === WIRE_TYPE.LEN
            );
            if (nameField) {
              name = nameField.value.toString('utf8');
            }
          } else if (cf.fieldNum === 503 && cf.wireType === WIRE_TYPE.LEN) {
            const detailSub = tryParseProtobuf(cf.value);
            if (!detailSub) continue;
            for (const df of detailSub) {
              if (df.fieldNum === 502 && df.wireType === WIRE_TYPE.VARINT) {
                kindCodes.push(Number(df.value));
              } else if ((df.fieldNum === 74 || df.fieldNum === 574) && df.wireType === WIRE_TYPE.LEN) {
                for (const sid of extractScriptIdsFromF74(df.value)) {
                  mountedScriptIds.add(sid);
                }
              }
            }
          }
        }
      }
    }

    const matchedKindCode = kindCodes.find(code => Object.prototype.hasOwnProperty.call(WIDGET_KIND_MAP, code));
    const widget = {
      id,
      name,
      parentId,
      children,
      kindCodes,
      primaryKindCode: matchedKindCode ?? (kindCodes[0] ?? null),
      primaryKind: matchedKindCode ? WIDGET_KIND_MAP[matchedKindCode] : (kindCodes.includes(11) ? '内置布局节点(hudLayout)' : '控件节点(widget)'),
      isTemplate: kindCodes.includes(86),
      mountedScriptIds: [...mountedScriptIds],
      hierarchyPath: '',
    };

    widgets.push(widget);
    if (id !== null) {
      widgetById.set(id, widget);
    }
  }

  // Reconstruct hierarchy paths safely with cycle protection
  for (const widget of widgets) {
    const segments = [];
    const seen = new Set();
    let curr = widget;
    while (curr && !seen.has(curr.id)) {
      seen.add(curr.id);
      segments.unshift(curr.name || `#${curr.id}`);
      curr = curr.parentId !== null ? widgetById.get(curr.parentId) : null;
    }
    widget.hierarchyPath = segments.join(' / ');
  }

  // Build flat script mount table
  const mounts = [];
  for (const widget of widgets) {
    for (const scriptId of widget.mountedScriptIds) {
      const script = scriptsById.get(scriptId) || null;
      mounts.push({
        widgetId: widget.id,
        widgetName: widget.name || `#${widget.id}`,
        widgetPath: widget.hierarchyPath,
        widgetKind: widget.primaryKind,
        isTemplate: widget.isTemplate,
        scriptId,
        scriptName: script?.displayName ?? null,
        scriptRelPath: script?.relPath ?? null,
      });
    }
  }

  return { rootIds, widgets, mounts };
}

/**
 * Parse a complete Miliastra Wonderland 7.2.0 .gil level archive.
 */
export function parseGil(input, options = {}) {
  const { strict = true } = options;
  const { header, body } = unwrapContainer(input, { expectedKind: CONTAINER_KIND.GIL, strict });
  const topFields = parseProtobuf(body);

  let stageId = null;
  let levelName = '';
  let levelDescription = '';
  let archiveFormatFlag = null;
  let updatedTimestamp = null;
  let schemaVersion = null;
  let savedTimestamp = null;
  let f9Bytes = null;
  let f50Bytes = null;
  const sections = [];

  for (const f of topFields) {
    const name = GIL_TOP_LEVEL_FIELDS[f.fieldNum] || `Field${f.fieldNum}`;
    const sizeBytes = f.wireType === WIRE_TYPE.LEN ? f.value.length : f.raw.length;
    sections.push({
      fieldNum: f.fieldNum,
      name,
      wireType: f.wireType,
      sizeBytes,
      nonEmpty: f.wireType !== WIRE_TYPE.LEN || f.value.length > 0,
      ...(f.wireType === WIRE_TYPE.VARINT ? { value: Number(f.value) } : {}),
    });

    if (f.fieldNum === 1 && f.wireType === WIRE_TYPE.VARINT) {
      stageId = Number(f.value);
    } else if (f.fieldNum === 2 && f.wireType === WIRE_TYPE.LEN) {
      levelName = f.value.toString('utf8');
    } else if (f.fieldNum === 3 && f.wireType === WIRE_TYPE.LEN) {
      levelDescription = f.value.toString('utf8');
    } else if (f.fieldNum === 9 && f.wireType === WIRE_TYPE.LEN) {
      f9Bytes = f.value;
    } else if (f.fieldNum === 34 && f.wireType === WIRE_TYPE.VARINT) {
      archiveFormatFlag = Number(f.value);
    } else if (f.fieldNum === 40 && f.wireType === WIRE_TYPE.VARINT) {
      updatedTimestamp = Number(f.value);
    } else if (f.fieldNum === 41 && f.wireType === WIRE_TYPE.VARINT) {
      schemaVersion = Number(f.value);
    } else if (f.fieldNum === 50 && f.wireType === WIRE_TYPE.LEN) {
      f50Bytes = f.value;
    } else if (f.fieldNum === 53 && f.wireType === WIRE_TYPE.VARINT) {
      savedTimestamp = Number(f.value);
    }
  }

  const scripts = parseGilClientScripts(f50Bytes);
  const scriptsById = new Map(scripts.filter(s => s.id !== null).map(s => [s.id, s]));
  const ui = parseGilUIControlGroup(f9Bytes, scriptsById);

  return {
    format: 'gil',
    header,
    stageId,
    levelName,
    levelDescription,
    schemaVersion,
    archiveFormatFlag,
    isSparseArchive: Boolean(archiveFormatFlag !== null && !f9Bytes && !f50Bytes),
    updatedTimestamp,
    savedTimestamp,
    sections,
    scripts,
    ui,
    rawBody: body,
  };
}

/**
 * Parse a Miliastra Wonderland .gia asset package container (kind=3).
 */
export function parseGia(input, options = {}) {
  const { strict = true } = options;
  const { header, body } = unwrapContainer(input, { expectedKind: CONTAINER_KIND.GIA, strict });
  const topFields = parseProtobuf(body);

  const sections = topFields.map(f => ({
    fieldNum: f.fieldNum,
    wireType: f.wireType,
    sizeBytes: f.wireType === WIRE_TYPE.LEN ? f.value.length : f.raw.length,
    ...(f.wireType === WIRE_TYPE.VARINT ? { value: Number(f.value) } : {}),
  }));

  return {
    format: 'gia',
    header,
    sections,
    rawBody: body,
  };
}

/**
 * Build a simulator-facing bridge manifest from a parsed .gil archive.
 * Useful for auditing GUIDs against .save.json / controlGuidChanges and aligning
 * external_lua_file/default_import_file scripts with beyond-simulator.
 */
export function buildSimulatorBridgeManifest(parsedGil) {
  const controlsByGuid = {};
  for (const w of parsedGil.ui.widgets) {
    if (w.id === null) continue;
    controlsByGuid[String(w.id)] = {
      id: w.id,
      name: w.name,
      parentId: w.parentId,
      children: w.children,
      kind: w.primaryKind,
      kindCode: w.primaryKindCode,
      isTemplate: w.isTemplate,
      hierarchyPath: w.hierarchyPath,
      mountedScriptIds: w.mountedScriptIds,
    };
  }

  return {
    schemaVersion: 1,
    sourceFormat: 'gil',
    stageId: parsedGil.stageId,
    levelName: parsedGil.levelName,
    gilSchemaVersion: parsedGil.schemaVersion ?? null,
    archiveFormatFlag: parsedGil.archiveFormatFlag ?? null,
    recommendedRequirePrefix: 'default_import_file/',
    summary: {
      widgetCount: parsedGil.ui.widgets.length,
      templateCount: parsedGil.ui.widgets.filter(w => w.isTemplate).length,
      scriptCount: parsedGil.scripts.length,
      mountCount: parsedGil.ui.mounts.length,
    },
    mounts: parsedGil.ui.mounts,
    scripts: parsedGil.scripts.map(s => ({
      id: s.id,
      displayName: s.displayName,
      relPath: s.relPath,
      sizeBytes: s.sizeBytes,
      lineCount: s.lineCount,
      sha256: s.sha256,
    })),
    controlsByGuid,
  };
}

/**
 * Extract all inline f50 Lua scripts and a bridge manifest from a parsed .gil into outputDir.
 */
export function extractGilLuaFiles(parsedGil, outputDir, options = {}) {
  const { writeManifest = true } = options;
  const absOut = resolve(outputDir);
  mkdirSync(absOut, { recursive: true });

  const written = [];
  for (const script of parsedGil.scripts) {
    const safeRel = normalizeRelLuaPath(script.relPath, written.length + 1);
    const targetPath = resolve(absOut, safeRel);
    const relTarget = relative(absOut, targetPath);
    if (!relTarget || relTarget.startsWith('..') || isAbsolute(relTarget)) {
      throw new Error(`Refusing to write outside target directory: ${script.relPath}`);
    }
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, script.source, 'utf8');
    written.push({
      id: script.id,
      relPath: safeRel,
      outputPath: targetPath,
      sizeBytes: script.sizeBytes,
      sha256: script.sha256,
    });
  }

  let manifestPath = null;
  if (writeManifest) {
    manifestPath = resolve(absOut, 'gil-manifest.json');
    const manifest = buildSimulatorBridgeManifest(parsedGil);
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  }

  return { outputDir: absOut, written, manifestPath };
}

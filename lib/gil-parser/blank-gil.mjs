// SPDX-License-Identifier: GPL-3.0-or-later
// Construct fresh blank .gil archives aligned to the local Genshin Impact version,
// supporting both overlimit (16-slot, default) and classic (8-slot) modes.

import { randomInt } from 'node:crypto';
import { getBlankSkeletonBuffer } from './blank-skeleton-data.mjs';
import { CONTAINER_KIND, unwrapContainer, wrapContainer } from './container.mjs';
import { readGenshinVersionInfo } from './game-dir.mjs';
import { computeGilUiInjectDiff } from './gia-diff.mjs';
import { injectGiaIntoGil } from './gia-bridge.mjs';
import { parseGil } from './gil.mjs';
import {
  WIRE_TYPE,
  encodeField,
  encodeProtobuf,
  encodeVarint,
  parseProtobuf,
} from './protobuf.mjs';

export const BLANK_GIL_MODES = Object.freeze(['overlimit', 'classic']);
export const DEFAULT_BLANK_GIL_MODE = 'overlimit';

const BASE_PLAYER_SLOT_TEMPLATE_ID = 1086324738;
const PLAYER_8_ENTITY_ID = 1086324745;
const RANDOM_STAGE_ID_MIN = 0x40000001;
const RANDOM_STAGE_ID_MAX = 0x4000ffff;

const FACTION_RELATION_BYTES = Object.freeze({
  1: Buffer.from([0x02, 0x03]),
  2: Buffer.from([0x01, 0x03]),
  3: Buffer.from([0x01, 0x02]),
});

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').split('.').map(x => Number.parseInt(x, 10) || 0);
  const pb = String(b || '0.0.0').split('.').map(x => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da < db ? -1 : 1;
  }
  return 0;
}

function patchF11FactionRelations(f11Bytes) {
  const topFields = parseProtobuf(f11Bytes);
  const out = [];
  for (const field of topFields) {
    if (field.fieldNum !== 2 || field.wireType !== WIRE_TYPE.LEN) {
      out.push(field.raw);
      continue;
    }
    const f2Sub = parseProtobuf(field.value);
    const patchedF2 = [];
    for (const sf of f2Sub) {
      if (sf.fieldNum !== 1 || sf.wireType !== WIRE_TYPE.LEN) {
        patchedF2.push(sf.raw);
        continue;
      }
      const factionFields = parseProtobuf(sf.value);
      const hasF13 = factionFields.some(x => x.fieldNum === 13);
      if (hasF13) {
        patchedF2.push(sf.raw);
        continue;
      }
      const factionIdField = factionFields.find(x => x.fieldNum === 2 && x.wireType === WIRE_TYPE.VARINT);
      const factionId = factionIdField ? Number(factionIdField.value) : null;
      const relBytes = factionId ? FACTION_RELATION_BYTES[factionId] : null;
      if (!relBytes) {
        patchedF2.push(sf.raw);
        continue;
      }
      const rebuilt = Buffer.concat([
        ...factionFields.map(x => x.raw),
        encodeField(13, WIRE_TYPE.LEN, relBytes),
      ]);
      patchedF2.push(encodeField(1, WIRE_TYPE.LEN, rebuilt));
    }
    out.push(encodeField(2, WIRE_TYPE.LEN, Buffer.concat(patchedF2)));
  }
  return Buffer.concat(out);
}

function buildOverlimitF14() {
  const entries = [];
  for (let i = 0; i < 16; i++) {
    const parts = [];
    if (i > 0) {
      parts.push(encodeField(1, WIRE_TYPE.VARINT, i));
    }
    parts.push(encodeField(2, WIRE_TYPE.VARINT, BASE_PLAYER_SLOT_TEMPLATE_ID + i));
    entries.push(encodeField(1, WIRE_TYPE.LEN, Buffer.concat(parts)));
  }
  return Buffer.concat(entries);
}

function expandF5ForOverlimit(f5Bytes) {
  const entries = parseProtobuf(f5Bytes);
  const existingIds = new Set();
  let player8Fields = null;

  for (const entry of entries) {
    if (entry.fieldNum !== 1 || entry.wireType !== WIRE_TYPE.LEN) continue;
    const sub = parseProtobuf(entry.value);
    const idField = sub.find(x => x.fieldNum === 1 && x.wireType === WIRE_TYPE.VARINT);
    if (!idField) continue;
    const id = Number(idField.value);
    existingIds.add(id);
    if (id === PLAYER_8_ENTITY_ID) {
      player8Fields = sub;
    }
  }

  if (!player8Fields) {
    throw new Error(`Blank skeleton f5 missing template player entity ${PLAYER_8_ENTITY_ID}`);
  }

  const out = entries.map(e => e.raw);
  for (let slot = 8; slot < 16; slot++) {
    const newId = BASE_PLAYER_SLOT_TEMPLATE_ID + slot;
    if (existingIds.has(newId)) continue;
    const clonedFields = player8Fields.map(f =>
      f.fieldNum === 1 && f.wireType === WIRE_TYPE.VARINT
        ? encodeField(1, WIRE_TYPE.VARINT, newId)
        : f.raw
    );
    out.push(encodeField(1, WIRE_TYPE.LEN, Buffer.concat(clonedFields)));
  }

  return Buffer.concat(out);
}

/**
 * Build a fresh, self-contained blank .gil buffer aligned with the local Genshin Impact version.
 * Defaults to overlimit mode (16 player slots) and reads game_version from config.ini when present.
 */
export function buildBlankGil(options = {}) {
  const mode = String(options.mode || DEFAULT_BLANK_GIL_MODE).trim().toLowerCase();
  if (!BLANK_GIL_MODES.includes(mode)) {
    throw new Error(`Unsupported blank .gil mode "${mode}". Expected one of: ${BLANK_GIL_MODES.join(', ')}`);
  }

  const explicitVersion = typeof options.gameVersion === 'string' && options.gameVersion.trim()
    ? options.gameVersion.trim()
    : null;
  const verInfo = readGenshinVersionInfo(options.gameDir || null);
  const gameVersion = explicitVersion || verInfo.gameVersion;
  const versionSource = explicitVersion ? 'explicit' : verInfo.versionSource;

  const rawLevelName = typeof options.levelName === 'string' && options.levelName.trim()
    ? options.levelName.trim()
    : '新建奇域';
  const stageId = Number.isInteger(options.stageId) && options.stageId > 0
    ? options.stageId
    : randomInt(RANDOM_STAGE_ID_MIN, RANDOM_STAGE_ID_MAX + 1);
  const tsBigInt = options.timestamp !== undefined && options.timestamp !== null
    ? BigInt(options.timestamp)
    : BigInt(Math.floor(Date.now() / 1000));

  const skelBuf = getBlankSkeletonBuffer();
  const { header, body } = unwrapContainer(skelBuf);
  const topFields = parseProtobuf(body);

  const shouldAddFactionRelations = mode === 'overlimit' || compareSemver(gameVersion, '7.3.0') >= 0;

  const nextTopRaws = [];
  const seenFields = new Set();

  for (const field of topFields) {
    seenFields.add(field.fieldNum);
    if (field.fieldNum === 1) {
      nextTopRaws.push(encodeField(1, WIRE_TYPE.VARINT, stageId));
    } else if (field.fieldNum === 2) {
      nextTopRaws.push(encodeField(2, WIRE_TYPE.LEN, Buffer.from(rawLevelName, 'utf8')));
    } else if (field.fieldNum === 5 && mode === 'overlimit' && field.wireType === WIRE_TYPE.LEN) {
      nextTopRaws.push(encodeField(5, WIRE_TYPE.LEN, expandF5ForOverlimit(field.value)));
    } else if (field.fieldNum === 11 && shouldAddFactionRelations && field.wireType === WIRE_TYPE.LEN) {
      nextTopRaws.push(encodeField(11, WIRE_TYPE.LEN, patchF11FactionRelations(field.value)));
    } else if (field.fieldNum === 14 && mode === 'overlimit' && field.wireType === WIRE_TYPE.LEN) {
      nextTopRaws.push(encodeField(14, WIRE_TYPE.LEN, buildOverlimitF14()));
    } else if (field.fieldNum === 39) {
      nextTopRaws.push(encodeField(39, WIRE_TYPE.VARINT, tsBigInt));
    } else if (field.fieldNum === 40) {
      nextTopRaws.push(encodeField(40, WIRE_TYPE.VARINT, tsBigInt));
    } else if (field.fieldNum === 41) {
      nextTopRaws.push(encodeField(41, WIRE_TYPE.VARINT, 5));
    } else if (field.fieldNum === 43) {
      nextTopRaws.push(encodeField(43, WIRE_TYPE.LEN, Buffer.from(gameVersion, 'utf8')));
    } else if (field.fieldNum === 52) {
      nextTopRaws.push(encodeField(52, WIRE_TYPE.LEN, encodeVarint(stageId)));
    } else if (field.fieldNum === 53) {
      nextTopRaws.push(encodeField(53, WIRE_TYPE.VARINT, tsBigInt));
    } else {
      nextTopRaws.push(field.raw);
    }
  }

  if (!seenFields.has(43)) {
    nextTopRaws.push(encodeField(43, WIRE_TYPE.LEN, Buffer.from(gameVersion, 'utf8')));
  }
  if (!seenFields.has(52)) {
    nextTopRaws.push(encodeField(52, WIRE_TYPE.LEN, encodeVarint(stageId)));
  }

  const outBody = Buffer.concat(nextTopRaws);
  const buffer = wrapContainer(outBody, {
    kind: CONTAINER_KIND.GIL,
    u1: header.u1,
    u2: header.u2,
  });

  // Self-verify container & Protobuf roundtrip
  parseGil(buffer);

  return {
    buffer,
    metadata: {
      stageId,
      levelName: rawLevelName,
      gameVersion,
      wpfVersion: verInfo.wpfVersion,
      mode,
      schemaVersion: 5,
      versionSource,
      gameDir: verInfo.gameDir,
      hasBeyondEditor: verInfo.hasBeyondEditor,
      playerSlotCount: mode === 'overlimit' ? 16 : 8,
      timestamp: Number(tsBigInt),
    },
  };
}

/**
 * Create a brand new .gil archive from a standard .gia UI+Lua package using a freshly built blank .gil.
 */
export function createGilFromGia(giaBuffer, options = {}) {
  const blank = buildBlankGil({
    gameDir: options.gameDir,
    gameVersion: options.gameVersion,
    mode: options.mode || DEFAULT_BLANK_GIL_MODE,
    levelName: options.levelName,
    stageId: options.stageId,
    timestamp: options.timestamp,
  });

  const inj = injectGiaIntoGil(blank.buffer, giaBuffer, {
    mode: 'add',
    conflictPolicy: options.conflictPolicy || 'preserve-or-remap',
    layoutParentId: options.layoutParentId ?? null,
    mountUnderWidgetId: options.mountUnderWidgetId ?? null,
    syncScripts: options.syncScripts !== false,
    autoCalibrateLua: options.autoCalibrateLua || 'safe',
    preserveUnknownComponents: false,
    strictMounts: options.strictMounts !== false,
    verify: options.verify !== false,
  });

  const uiDiff = computeGilUiInjectDiff(blank.buffer, inj.buffer, inj.report);

  return {
    buffer: inj.buffer,
    blankMetadata: blank.metadata,
    report: inj.report,
    verification: inj.verification,
    uiDiff,
  };
}

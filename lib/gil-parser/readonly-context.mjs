// SPDX-License-Identifier: GPL-3.0-or-later
// Read-only inspector for .gil server custom variables, signals, localization keys,
// global audio, and global timers — helping client UI & Lua scripts align with target stages.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { CONTAINER_KIND, unwrapContainer } from './container.mjs';
import { parseGil } from './gil.mjs';
import {
  WIRE_TYPE,
  decodePackedVarints,
  isRealUtf8Leaf,
  parseProtobuf,
  tryParseProtobuf,
} from './protobuf.mjs';

export const READONLY_CONTEXT_SCHEMA_VERSION = 1;

export const CUSTOM_VAR_TYPE_MAP = Object.freeze({
  1: 'Entity',
  2: 'GUID',
  3: 'Int',
  4: 'Bool',
  5: 'Float',
  6: 'String',
  7: 'IntList',
  8: 'FloatList',
  9: 'StringList',
  10: 'BoolList',
  11: 'EntityList',
  12: 'Vector3',
  13: 'Faction',
  14: 'ConfigId',
  15: 'PrefabId',
  16: 'Vector3List',
  17: 'GUIDList',
  18: 'ConfigIdList',
  19: 'PrefabIdList',
  20: 'Dict',
  21: 'FactionList',
  25: 'Struct',
  26: 'StructList',
});

function readUtf8IfValid(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return null;
  if (!isRealUtf8Leaf(buf)) return null;
  return buf.toString('utf8');
}

function readVarint(fields, fieldNum, fallback = null) {
  const f = fields?.find(x => x.fieldNum === fieldNum && x.wireType === WIRE_TYPE.VARINT);
  return f ? Number(f.value) : fallback;
}

function readFloatLE(field, fallback = null) {
  if (!field) return fallback;
  if (field.wireType === WIRE_TYPE.FIXED32 && field.value.length === 4) {
    const v = field.value.readFloatLE(0);
    return Number.isFinite(v) ? Number(v.toFixed(4)) : fallback;
  }
  if (field.wireType === WIRE_TYPE.VARINT) return Number(field.value);
  return fallback;
}

function extractEntityOrPrefabName(fields) {
  // Check common editor name locations: f5/f6 property blocks or direct f2/f3 string
  for (const f of fields) {
    if ((f.fieldNum === 2 || f.fieldNum === 3) && f.wireType === WIRE_TYPE.LEN) {
      const s = readUtf8IfValid(f.value);
      if (s && s.trim()) return s.trim();
    }
  }
  for (const f of fields) {
    if ((f.fieldNum === 5 || f.fieldNum === 6) && f.wireType === WIRE_TYPE.LEN) {
      const sub = tryParseProtobuf(f.value);
      if (!sub) continue;
      for (const sf of sub) {
        if (sf.fieldNum === 11 && sf.wireType === WIRE_TYPE.LEN) {
          const nSub = tryParseProtobuf(sf.value);
          const nField = nSub?.find(x => x.fieldNum === 1 && x.wireType === WIRE_TYPE.LEN);
          const s = nField ? readUtf8IfValid(nField.value) : null;
          if (s && s.trim()) return s.trim();
        }
      }
    }
  }
  return null;
}

function decodeVector3Bytes(buf) {
  const fields = tryParseProtobuf(buf);
  if (!fields) return null;
  let x = 0;
  let y = 0;
  let z = 0;
  let sawAny = false;
  for (const f of fields) {
    if (f.fieldNum === 1 || f.fieldNum === 501) { x = readFloatLE(f, 0); sawAny = true; }
    else if (f.fieldNum === 2 || f.fieldNum === 502) { y = readFloatLE(f, 0); sawAny = true; }
    else if (f.fieldNum === 3 || f.fieldNum === 503) { z = readFloatLE(f, 0); sawAny = true; }
  }
  return sawAny ? { x, y, z } : { x: 0, y: 0, z: 0 };
}

function decodeCustomVarDefaultPreview(f6Bytes, varType) {
  if (!f6Bytes || f6Bytes.length === 0) return null;
  const sub = tryParseProtobuf(f6Bytes);
  if (!sub) return null;

  // Vector3 (varType = 12)
  if (varType === 12) {
    for (const f of sub) {
      if (f.fieldNum === 1 && f.wireType === WIRE_TYPE.VARINT) continue;
      if (f.wireType === WIRE_TYPE.LEN && f.value.length > 0) {
        const inner = tryParseProtobuf(f.value);
        if (inner) {
          const vecField = inner.find(x => x.fieldNum === 1 && x.wireType === WIRE_TYPE.LEN);
          const vec = decodeVector3Bytes(vecField ? vecField.value : f.value);
          if (vec) return vec;
        }
      }
    }
    return { x: 0, y: 0, z: 0 };
  }

  // List types: IntList(7), FloatList(8), StringList(9), BoolList(10), EntityList(11),
  // Vector3List(16), GUIDList(17), ConfigIdList(18), PrefabIdList(19), FactionList(21)
  if ([7, 8, 9, 10, 11, 16, 17, 18, 19, 21].includes(varType)) {
    const items = [];
    for (const f of sub) {
      if (f.fieldNum === 1 && f.wireType === WIRE_TYPE.VARINT) continue;
      if (f.wireType !== WIRE_TYPE.LEN || f.value.length === 0) continue;
      const inner = tryParseProtobuf(f.value);
      if (!inner) continue;
      for (const inf of inner) {
        if (varType === 9 && inf.wireType === WIRE_TYPE.LEN) {
          const s = readUtf8IfValid(inf.value);
          if (s !== null) items.push(s);
        } else if (varType === 16 && inf.wireType === WIRE_TYPE.LEN) {
          const v = decodeVector3Bytes(inf.value);
          if (v) items.push(v);
        } else if (varType === 8) {
          if (inf.wireType === WIRE_TYPE.FIXED32 && inf.value.length === 4) {
            items.push(readFloatLE(inf, 0));
          } else if (inf.wireType === WIRE_TYPE.LEN && inf.value.length >= 4 && inf.value.length % 4 === 0) {
            for (let off = 0; off < inf.value.length; off += 4) {
              const v = inf.value.readFloatLE(off);
              if (Number.isFinite(v)) items.push(Number(v.toFixed(4)));
            }
          }
        } else if (inf.wireType === WIRE_TYPE.VARINT) {
          items.push(varType === 10 ? Number(inf.value) !== 0 : Number(inf.value));
        } else if (inf.wireType === WIRE_TYPE.LEN) {
          try {
            const packed = decodePackedVarints(inf.value);
            for (const pv of packed) {
              items.push(varType === 10 ? pv !== 0 : pv);
            }
          } catch {
            // ignore non-packed nested payloads
          }
        }
      }
    }
    return items;
  }

  // Common scalar value wrappers in Miliastra custom variable value messages
  for (const f of sub) {
    if (f.fieldNum === 1 && f.wireType === WIRE_TYPE.VARINT) continue; // varType tag
    if (f.wireType === WIRE_TYPE.VARINT) {
      if (varType === 4) return Number(f.value) !== 0;
      return Number(f.value);
    }
    if (f.wireType === WIRE_TYPE.FIXED32 && f.value.length === 4) {
      return Number(f.value.readFloatLE(0).toFixed(4));
    }
    if (f.wireType === WIRE_TYPE.LEN && f.value.length > 0) {
      const str = readUtf8IfValid(f.value);
      if (str !== null && varType === 6) return str;
      const inner = tryParseProtobuf(f.value);
      if (inner) {
        const innerVal = inner.find(x => x.fieldNum === 1);
        if (innerVal) {
          if (innerVal.wireType === WIRE_TYPE.VARINT) {
            return varType === 4 ? Number(innerVal.value) !== 0 : Number(innerVal.value);
          }
          if (innerVal.wireType === WIRE_TYPE.FIXED32 && innerVal.value.length === 4) {
            return Number(innerVal.value.readFloatLE(0).toFixed(4));
          }
          if (innerVal.wireType === WIRE_TYPE.LEN) {
            const innerStr = readUtf8IfValid(innerVal.value);
            if (innerStr !== null) return innerStr;
          }
        }
      }
    }
  }
  return null;
}

function decodeCustomVarDictTypes(f6Bytes, varType) {
  if (varType !== 20 || !f6Bytes || f6Bytes.length === 0) return null;
  const sub = tryParseProtobuf(f6Bytes);
  if (!sub) return null;
  let keyTypeCode = null;
  let valueTypeCode = null;
  for (const f of sub) {
    if (f.fieldNum === 2 && f.wireType === WIRE_TYPE.VARINT) keyTypeCode = Number(f.value);
    else if (f.fieldNum === 3 && f.wireType === WIRE_TYPE.VARINT) valueTypeCode = Number(f.value);
    else if (f.wireType === WIRE_TYPE.LEN && f.value.length > 0 && (keyTypeCode === null || valueTypeCode === null)) {
      const inner = tryParseProtobuf(f.value);
      if (!inner) continue;
      const k = readVarint(inner, 1, null);
      const v = readVarint(inner, 2, null);
      if (k !== null && v !== null && CUSTOM_VAR_TYPE_MAP[k] && CUSTOM_VAR_TYPE_MAP[v]) {
        keyTypeCode = k;
        valueTypeCode = v;
      }
    }
  }
  if (keyTypeCode === null || valueTypeCode === null) return null;
  return {
    keyType: CUSTOM_VAR_TYPE_MAP[keyTypeCode] || null,
    valueType: CUSTOM_VAR_TYPE_MAP[valueTypeCode] || null,
  };
}

function extractCustomVarsFromBehavior(behBytes, scope, ownerId, ownerName, outList) {
  const bp = tryParseProtobuf(behBytes);
  if (!bp) return;
  const behType = readVarint(bp, 1, null);
  if (behType !== 1) return;
  const f11 = bp.find(x => x.fieldNum === 11 && x.wireType === WIRE_TYPE.LEN);
  if (!f11) return;
  const varEntries = tryParseProtobuf(f11.value);
  if (!varEntries) return;

  for (const ve of varEntries) {
    if (ve.fieldNum !== 1 || ve.wireType !== WIRE_TYPE.LEN) continue;
    const vp = tryParseProtobuf(ve.value);
    if (!vp) continue;

    let name = null;
    let varType = readVarint(vp, 3, null);
    let f6Bytes = null;

    for (const sf of vp) {
      if (sf.fieldNum === 2 && sf.wireType === WIRE_TYPE.LEN) {
        name = readUtf8IfValid(sf.value);
      } else if (sf.fieldNum === 6 && sf.wireType === WIRE_TYPE.LEN) {
        f6Bytes = sf.value;
      }
    }

    if (varType === null && f6Bytes) {
      const f6p = tryParseProtobuf(f6Bytes);
      varType = readVarint(f6p, 1, null);
    }

    if (!name || !name.trim()) continue;
    const dictTypes = decodeCustomVarDictTypes(f6Bytes, varType);
    outList.push({
      scope,
      ownerId,
      ownerName: ownerName || `${scope}#${ownerId ?? '?'}`,
      name: name.trim(),
      varType,
      varTypeName: CUSTOM_VAR_TYPE_MAP[varType] || (varType !== null ? `Type#${varType}` : 'Unknown'),
      defaultValue: decodeCustomVarDefaultPreview(f6Bytes, varType),
      ...(dictTypes ? { dictKeyType: dictTypes.keyType, dictValueType: dictTypes.valueType } : {}),
    });
  }
}

/**
 * Parse custom variables from .gil f4 (Prefabs) and f5 (SceneEntities).
 */
export function parseGilCustomVariables(f4Bytes, f5Bytes) {
  const variables = [];

  const scanContainer = (rawBytes, scope) => {
    if (!rawBytes || rawBytes.length === 0) return;
    const top = tryParseProtobuf(rawBytes);
    if (!top) return;

    for (const entry of top) {
      if (entry.wireType !== WIRE_TYPE.LEN) continue;
      const rec = tryParseProtobuf(entry.value);
      if (!rec) continue;
      const ownerId = readVarint(rec, 1, null);
      const ownerName = extractEntityOrPrefabName(rec);

      for (const rf of rec) {
        if (rf.wireType !== WIRE_TYPE.LEN) continue;
        // Behavior blocks commonly sit in f7 or f8 (repeated behavior component)
        if (rf.fieldNum === 7 || rf.fieldNum === 8) {
          extractCustomVarsFromBehavior(rf.value, scope, ownerId, ownerName, variables);
          // Some variants wrap behaviors in a container message
          const inner = tryParseProtobuf(rf.value);
          if (inner) {
            for (const inf of inner) {
              if (inf.wireType === WIRE_TYPE.LEN) {
                extractCustomVarsFromBehavior(inf.value, scope, ownerId, ownerName, variables);
              }
            }
          }
        }
      }
    }
  };

  scanContainer(f4Bytes, 'prefab');
  scanContainer(f5Bytes, 'entity');

  const uniqueByName = new Map();
  for (const v of variables) {
    if (!uniqueByName.has(v.name)) {
      uniqueByName.set(v.name, {
        name: v.name,
        varType: v.varType,
        varTypeName: v.varTypeName,
        ...(v.dictKeyType ? { dictKeyType: v.dictKeyType } : {}),
        ...(v.dictValueType ? { dictValueType: v.dictValueType } : {}),
        owners: [],
      });
    } else if (v.dictKeyType && !uniqueByName.get(v.name).dictKeyType) {
      uniqueByName.get(v.name).dictKeyType = v.dictKeyType;
      uniqueByName.get(v.name).dictValueType = v.dictValueType;
    }
    uniqueByName.get(v.name).owners.push({
      scope: v.scope,
      ownerId: v.ownerId,
      ownerName: v.ownerName,
      defaultValue: v.defaultValue,
    });
  }

  return {
    count: variables.length,
    uniqueCount: uniqueByName.size,
    uniqueNames: [...uniqueByName.keys()],
    summary: [...uniqueByName.values()],
    entries: variables,
  };
}

/**
 * Parse server signal definitions from .gil f10 (ServerNodeGraphs).
 * Supports both structured signal registry records (f10.f5 / f10.f2) and
 * signal metadata entries carrying signalId + signalName + typed params.
 */
export function parseGilSignals(f10Bytes) {
  if (!f10Bytes || f10Bytes.length === 0) {
    return { count: 0, uniqueNames: [], entries: [] };
  }
  const top = tryParseProtobuf(f10Bytes);
  if (!top) {
    return { count: 0, uniqueNames: [], entries: [] };
  }

  const byKey = new Map();

  const tryExtractSignalRecord = (buf, sourceHint) => {
    const fields = tryParseProtobuf(buf);
    if (!fields || fields.length === 0) return;

    let signalId = null;
    let name = null;
    const params = [];

    for (const f of fields) {
      if ((f.fieldNum === 1 || f.fieldNum === 501) && f.wireType === WIRE_TYPE.VARINT && signalId === null) {
        signalId = Number(f.value);
      } else if ((f.fieldNum === 2 || f.fieldNum === 3 || f.fieldNum === 502) && f.wireType === WIRE_TYPE.LEN && !name) {
        const s = readUtf8IfValid(f.value);
        if (s && s.trim() && s.trim().length <= 128 && !s.includes('\n')) {
          name = s.trim();
        }
      } else if ((f.fieldNum === 4 || f.fieldNum === 5 || f.fieldNum === 6) && f.wireType === WIRE_TYPE.LEN) {
        const pSub = tryParseProtobuf(f.value);
        if (!pSub) continue;
        let pName = null;
        let pType = null;
        for (const pf of pSub) {
          if ((pf.fieldNum === 1 || pf.fieldNum === 2) && pf.wireType === WIRE_TYPE.LEN && !pName) {
            const ps = readUtf8IfValid(pf.value);
            if (ps && ps.trim() && ps.trim().length <= 64) pName = ps.trim();
          } else if ((pf.fieldNum === 2 || pf.fieldNum === 3) && pf.wireType === WIRE_TYPE.VARINT && pType === null) {
            pType = Number(pf.value);
          }
        }
        if (pName) {
          params.push({
            name: pName,
            varType: pType,
            varTypeName: CUSTOM_VAR_TYPE_MAP[pType] || (pType !== null ? `Type#${pType}` : 'Unknown'),
          });
        }
      }
    }

    if (name) {
      const dedupeKey = `${signalId ?? ''}:${name}`;
      if (!byKey.has(dedupeKey)) {
        byKey.set(dedupeKey, {
          id: signalId,
          name,
          params,
          source: sourceHint,
        });
      }
    }
  };

  for (const tf of top) {
    if (tf.wireType !== WIRE_TYPE.LEN) continue;
    // Known signal registry tables in f10 (commonly f5 or f2 or f3)
    if (tf.fieldNum === 5 || tf.fieldNum === 2 || tf.fieldNum === 3) {
      const sub = tryParseProtobuf(tf.value);
      if (!sub) continue;
      // Direct signal record or list of signal records under repeated f1 / f2
      let foundNested = false;
      for (const sf of sub) {
        if ((sf.fieldNum === 1 || sf.fieldNum === 2) && sf.wireType === WIRE_TYPE.LEN) {
          const maybeRec = tryParseProtobuf(sf.value);
          if (maybeRec && maybeRec.some(x => x.wireType === WIRE_TYPE.LEN && readUtf8IfValid(x.value))) {
            foundNested = true;
            tryExtractSignalRecord(sf.value, `f10.f${tf.fieldNum}.f${sf.fieldNum}`);
          }
        }
      }
      if (!foundNested) {
        tryExtractSignalRecord(tf.value, `f10.f${tf.fieldNum}`);
      }
    }
  }

  const entries = [...byKey.values()];
  const uniqueNames = [...new Set(entries.map(e => e.name))];
  return {
    count: entries.length,
    uniqueNames,
    entries,
  };
}

/**
 * Parse .gil top-level f35 (Localization dictionary).
 * Verified 7.2.0 editor layout:
 *   f35 = { f1: { f1: { repeated f1: entry, f2: lang_ver, f3: enabled_langs }, f2: { f2: lang_ver } } }
 */
export function parseGilLocalization(f35Bytes) {
  if (!f35Bytes || f35Bytes.length === 0) {
    return {
      languageVersion: null,
      enabledLanguages: [],
      count: 0,
      keys: [],
      entries: [],
    };
  }

  const top = tryParseProtobuf(f35Bytes);
  if (!top) {
    return { languageVersion: null, enabledLanguages: [], count: 0, keys: [], entries: [] };
  }

  // Unwrap f35.f1.f1 if present, else fall back to f35.f1 or top
  let dictFields = top;
  const outerF1 = top.find(f => f.fieldNum === 1 && f.wireType === WIRE_TYPE.LEN);
  if (outerF1) {
    const outerSub = tryParseProtobuf(outerF1.value);
    const innerF1 = outerSub?.find(f => f.fieldNum === 1 && f.wireType === WIRE_TYPE.LEN);
    if (innerF1) {
      dictFields = tryParseProtobuf(innerF1.value) || top;
    } else if (outerSub) {
      dictFields = outerSub;
    }
  }

  let languageVersion = null;
  const enabledLanguages = [];
  const entries = [];

  for (const f of dictFields) {
    if (f.fieldNum === 2 && f.wireType === WIRE_TYPE.VARINT) {
      languageVersion = Number(f.value);
    } else if (f.fieldNum === 3 && f.wireType === WIRE_TYPE.LEN) {
      try {
        enabledLanguages.push(...decodePackedVarints(f.value));
      } catch {}
    } else if (f.fieldNum === 1 && f.wireType === WIRE_TYPE.LEN) {
      const ep = tryParseProtobuf(f.value);
      if (!ep) continue;

      let keyId = null;
      let keyText = null;
      const texts = [];

      for (const ef of ep) {
        if (ef.fieldNum === 1 && ef.wireType === WIRE_TYPE.VARINT) {
          keyId = Number(ef.value);
        } else if (ef.fieldNum === 1 && ef.wireType === WIRE_TYPE.LEN) {
          const s = readUtf8IfValid(ef.value);
          if (s !== null) keyText = s;
        } else if (ef.fieldNum === 2 && ef.wireType === WIRE_TYPE.LEN) {
          const s = readUtf8IfValid(ef.value);
          if (s !== null) {
            if (!keyText) keyText = s;
            else texts.push(s);
          } else {
            const tSub = tryParseProtobuf(ef.value);
            if (tSub) {
              for (const tf of tSub) {
                if (tf.wireType === WIRE_TYPE.LEN) {
                  const ts = readUtf8IfValid(tf.value);
                  if (ts !== null && ts.length > 0) texts.push(ts);
                }
              }
            }
          }
        } else if (ef.fieldNum >= 3 && ef.fieldNum < 500 && ef.wireType === WIRE_TYPE.LEN) {
          const s = readUtf8IfValid(ef.value);
          if (s !== null && s.length > 0) {
            texts.push(s);
          } else {
            const tSub = tryParseProtobuf(ef.value);
            if (tSub) {
              for (const tf of tSub) {
                if (tf.wireType === WIRE_TYPE.LEN) {
                  const ts = readUtf8IfValid(tf.value);
                  if (ts !== null && ts.length > 0) texts.push(ts);
                }
              }
            }
          }
        }
      }

      const resolvedKey = keyText || (keyId !== null ? String(keyId) : null);
      if (resolvedKey !== null) {
        entries.push({
          key: resolvedKey,
          keyId,
          previewText: texts[0] ?? (keyText && keyId !== null ? keyText : ''),
          texts,
        });
      }
    }
  }

  return {
    languageVersion,
    enabledLanguages: [...new Set(enabledLanguages)],
    count: entries.length,
    keys: entries.map(e => e.key),
    entries,
  };
}

/**
 * Parse .gil top-level f23 (GlobalAudio).
 */
export function parseGilGlobalAudio(f23Bytes) {
  if (!f23Bytes || f23Bytes.length === 0) {
    return { count: 0, audioIds: [], entries: [] };
  }
  const fields = tryParseProtobuf(f23Bytes);
  if (!fields) {
    return { count: 0, audioIds: [], entries: [] };
  }

  const entries = [];
  let topAudioId = null;
  let topVolume = null;
  let topFadeMs = null;

  for (const f of fields) {
    if (f.fieldNum === 1 && f.wireType === WIRE_TYPE.VARINT) {
      topAudioId = Number(f.value);
    } else if (f.fieldNum === 2 && (f.wireType === WIRE_TYPE.FIXED32 || f.wireType === WIRE_TYPE.VARINT)) {
      topVolume = readFloatLE(f, null);
    } else if (f.fieldNum === 3 && (f.wireType === WIRE_TYPE.FIXED32 || f.wireType === WIRE_TYPE.VARINT)) {
      topFadeMs = readFloatLE(f, null);
    } else if (f.wireType === WIRE_TYPE.LEN) {
      const sub = tryParseProtobuf(f.value);
      if (!sub) continue;
      let id = null;
      let name = null;
      let volume = null;
      let fadeMs = null;
      for (const sf of sub) {
        if (sf.fieldNum === 1 && sf.wireType === WIRE_TYPE.VARINT) id = Number(sf.value);
        else if (sf.fieldNum === 2 && sf.wireType === WIRE_TYPE.LEN) name = readUtf8IfValid(sf.value);
        else if (sf.fieldNum === 2 && (sf.wireType === WIRE_TYPE.FIXED32 || sf.wireType === WIRE_TYPE.VARINT)) {
          volume = readFloatLE(sf, null);
        } else if (sf.fieldNum === 3 && (sf.wireType === WIRE_TYPE.FIXED32 || sf.wireType === WIRE_TYPE.VARINT)) {
          fadeMs = readFloatLE(sf, null);
        } else if (sf.fieldNum === 4 && sf.wireType === WIRE_TYPE.LEN && !name) {
          name = readUtf8IfValid(sf.value);
        }
      }
      if (id !== null || name) {
        entries.push({ id, name: name || (id !== null ? `audio_${id}` : null), volume, fadeMs });
      }
    }
  }

  if (topAudioId !== null && !entries.some(e => e.id === topAudioId)) {
    entries.unshift({
      id: topAudioId,
      name: `bgm_${topAudioId}`,
      volume: topVolume,
      fadeMs: topFadeMs,
    });
  }

  const audioIds = [...new Set(entries.map(e => e.id).filter(id => id !== null))];
  return {
    count: entries.length,
    audioIds,
    entries,
  };
}

/**
 * Parse .gil top-level f12 (GlobalTimers).
 */
export function parseGilGlobalTimers(f12Bytes) {
  if (!f12Bytes || f12Bytes.length === 0) {
    return { count: 0, names: [], entries: [] };
  }
  const fields = tryParseProtobuf(f12Bytes);
  if (!fields) return { count: 0, names: [], entries: [] };

  const entries = [];
  for (const f of fields) {
    if (f.wireType !== WIRE_TYPE.LEN) continue;
    const sub = tryParseProtobuf(f.value);
    if (!sub) continue;
    let id = null;
    let name = null;
    for (const sf of sub) {
      if (sf.fieldNum === 1 && sf.wireType === WIRE_TYPE.VARINT) id = Number(sf.value);
      else if ((sf.fieldNum === 2 || sf.fieldNum === 1) && sf.wireType === WIRE_TYPE.LEN && !name) {
        const s = readUtf8IfValid(sf.value);
        if (s && s.trim()) name = s.trim();
      }
    }
    if (id !== null || name) {
      entries.push({ id, name: name || `timer_${id}` });
    }
  }

  return {
    count: entries.length,
    names: [...new Set(entries.map(e => e.name).filter(Boolean))],
    entries,
  };
}

/**
 * Parse .gil top-level f11 (LevelSettings) for multiplayer player count (1..16) and
 * basic stage configuration metadata.
 */
export function parseGilLevelSettings(f11Bytes) {
  if (!f11Bytes || f11Bytes.length === 0) {
    return { playerCount: null, factionCount: 0, present: false };
  }
  const fields = tryParseProtobuf(f11Bytes);
  if (!fields) {
    return { playerCount: null, factionCount: 0, present: false };
  }

  let playerCount = null;
  let factionCount = 0;

  const tryPickPlayerCount = val => {
    if (Number.isInteger(val) && val >= 1 && val <= 16) {
      playerCount = playerCount === null ? val : Math.max(playerCount, val);
    }
  };

  for (const f of fields) {
    // Common Miliastra f11 multiplayer/team config slots
    if ((f.fieldNum === 2 || f.fieldNum === 3 || f.fieldNum === 4) && f.wireType === WIRE_TYPE.VARINT) {
      const v = Number(f.value);
      if (f.fieldNum === 2 || f.fieldNum === 3) tryPickPlayerCount(v);
    } else if (f.wireType === WIRE_TYPE.LEN && f.value.length > 0) {
      const sub = tryParseProtobuf(f.value);
      if (!sub) continue;
      if (f.fieldNum === 1 || f.fieldNum === 2 || f.fieldNum === 5) {
        const maybeMax = readVarint(sub, 2, null) ?? readVarint(sub, 1, null);
        if (maybeMax !== null && maybeMax >= 1 && maybeMax <= 16 && f.fieldNum === 1) {
          tryPickPlayerCount(maybeMax);
        }
      }
      if (f.fieldNum === 6 || f.fieldNum === 7) {
        factionCount++;
      }
    }
  }

  return {
    playerCount,
    factionCount,
    present: true,
  };
}

/**
 * Read-only high-level context extractor for a .gil level archive.
 * Extracts server custom variables, signals, localization keys, global audio,
 * global timers, level settings, plus UI template/script summaries for client Lua development.
 */
export function extractGilReadonlyContext(gilInput) {
  const gilBuf = Buffer.isBuffer(gilInput) ? gilInput : Buffer.from(gilInput);
  const parsed = parseGil(gilBuf);
  const { body } = unwrapContainer(gilBuf, { expectedKind: CONTAINER_KIND.GIL, strict: true });
  const topFields = parseProtobuf(body);

  const getSection = num => topFields.find(f => f.fieldNum === num && f.wireType === WIRE_TYPE.LEN)?.value || null;

  const customVariables = parseGilCustomVariables(getSection(4), getSection(5));
  const signals = parseGilSignals(getSection(10));
  const levelSettings = parseGilLevelSettings(getSection(11));
  const localization = parseGilLocalization(getSection(35));
  const globalAudio = parseGilGlobalAudio(getSection(23));
  const globalTimers = parseGilGlobalTimers(getSection(12));

  return {
    schemaVersion: READONLY_CONTEXT_SCHEMA_VERSION,
    format: 'qxqy-gil-readonly-context',
    stageId: parsed.stageId,
    levelName: parsed.levelName,
    levelDescription: parsed.levelDescription,
    summary: {
      customVariableCount: customVariables.count,
      uniqueCustomVariableCount: customVariables.uniqueCount,
      signalCount: signals.count,
      playerCount: levelSettings.playerCount,
      localizationKeyCount: localization.count,
      globalAudioCount: globalAudio.count,
      globalTimerCount: globalTimers.count,
      uiWidgetCount: parsed.ui.widgets.length,
      clientScriptCount: parsed.scripts.length,
    },
    levelSettings,
    customVariables,
    signals,
    localization,
    globalAudio,
    globalTimers,
  };
}

function luaQuote(str) {
  return JSON.stringify(String(str ?? ''));
}

function toLuaIdent(raw, fallbackPrefix = 'ITEM', idx = 1) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^A-Za-z0-9_]/g, '_')
    .replace(/^(\d)/, '_$1');
  return cleaned || `${fallbackPrefix}_${idx}`;
}

/**
 * Format a read-only Lua reference template from extractGilReadonlyContext()
 * so client Lua scripts can copy or require exact server variable names, signal names,
 * localization keys, and audio IDs without guessing.
 */
export function formatReadonlyContextLuaTemplate(ctx) {
  const lines = [
    '-- Auto-generated read-only stage reference from .gil (do not edit manually)',
    `-- Level: ${ctx.levelName || '(unnamed)'} (StageId: ${ctx.stageId ?? 'unknown'})`,
    'local StageRef = {',
    '  SIGNALS = {',
  ];

  ctx.signals.entries.forEach((sig, i) => {
    const key = toLuaIdent(sig.name, 'SIGNAL', i + 1);
    const paramNote = sig.params?.length
      ? ` -- params: ${sig.params.map(p => `${p.name}:${p.varTypeName}`).join(', ')}`
      : '';
    lines.push(`    ${key} = ${luaQuote(sig.name)},${paramNote}`);
  });
  lines.push('  },');

  lines.push('  CUSTOM_VARS = {');
  ctx.customVariables.summary.forEach((v, i) => {
    const key = toLuaIdent(v.name, 'VAR', i + 1);
    lines.push(`    ${key} = ${luaQuote(v.name)}, -- ${v.varTypeName}`);
  });
  lines.push('  },');

  lines.push('  LOCALIZATION_KEYS = {');
  ctx.localization.entries.forEach((loc, i) => {
    const key = toLuaIdent(loc.key, 'I18N', i + 1);
    const preview = loc.previewText ? ` -- ${loc.previewText.replace(/\r?\n/g, ' ').slice(0, 40)}` : '';
    lines.push(`    ${key} = ${luaQuote(loc.key)},${preview}`);
  });
  lines.push('  },');

  lines.push('  AUDIO_IDS = {');
  ctx.globalAudio.entries.forEach((a, i) => {
    if (a.id === null) return;
    const key = toLuaIdent(a.name, 'AUDIO', i + 1);
    lines.push(`    ${key} = ${a.id},`);
  });
  lines.push('  },');

  lines.push('  GLOBAL_TIMERS = {');
  ctx.globalTimers.entries.forEach((t, i) => {
    const key = toLuaIdent(t.name, 'TIMER', i + 1);
    lines.push(`    ${key} = ${luaQuote(t.name)},`);
  });
  lines.push('  },');

  lines.push('}');
  lines.push('return StageRef');
  lines.push('');
  return lines.join('\n');
}

/**
 * Convenience file helper: extract read-only context from a .gil file and optionally
 * write JSON manifest and/or Lua reference template to disk.
 */
export function exportGilReadonlyContext(gilPath, options = {}) {
  const {
    jsonOutPath = null,
    luaOutPath = null,
  } = options;

  const absGil = resolve(gilPath);
  const ctx = extractGilReadonlyContext(readFileSync(absGil));
  const luaTemplate = formatReadonlyContextLuaTemplate(ctx);

  let writtenJsonPath = null;
  let writtenLuaPath = null;

  if (jsonOutPath) {
    writtenJsonPath = resolve(jsonOutPath);
    mkdirSync(dirname(writtenJsonPath), { recursive: true });
    writeFileSync(writtenJsonPath, JSON.stringify(ctx, null, 2) + '\n', 'utf8');
  }
  if (luaOutPath) {
    writtenLuaPath = resolve(luaOutPath);
    mkdirSync(dirname(writtenLuaPath), { recursive: true });
    writeFileSync(writtenLuaPath, luaTemplate, 'utf8');
  }

  return {
    gilPath: absGil,
    context: ctx,
    luaTemplate,
    writtenJsonPath,
    writtenLuaPath,
  };
}

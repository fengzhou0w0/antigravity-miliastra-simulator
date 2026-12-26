// SPDX-License-Identifier: GPL-3.0-or-later
// Zero-dependency lossless Protobuf wire codec and raw tree dumper.
// Raw decoding presentation inspired by luern0313/UGC-File-Generate-Utils (Apache-2.0).

export const WIRE_TYPE = Object.freeze({
  VARINT: 0,
  FIXED64: 1,
  LEN: 2,
  FIXED32: 5,
});

export function readVarint(buf, pos = 0) {
  let result = 0n;
  let shift = 0n;
  const start = pos;
  while (true) {
    if (pos >= buf.length) {
      throw new Error(`Truncated varint at offset ${start}`);
    }
    const byte = buf[pos++];
    if (shift === 63n && (byte & 0x7f) > 1) {
      throw new Error(`Varint overflow at offset ${start}`);
    }
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: result, nextPos: pos };
    }
    shift += 7n;
    if (shift >= 70n) {
      throw new Error(`Varint overflow at offset ${start}`);
    }
  }
}

export function encodeVarint(val) {
  let v = typeof val === 'bigint' ? val : BigInt(val);
  if (v < 0n) {
    // 64-bit two's complement varint encoding
    v = BigInt.asUintN(64, v);
  }
  const bytes = [];
  while (true) {
    const low = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) {
      bytes.push(low | 0x80);
    } else {
      bytes.push(low);
      break;
    }
  }
  return Buffer.from(bytes);
}

/**
 * Losslessly parse a Protobuf wire buffer into an ordered array of fields.
 * Each field preserves its original raw slice so re-concatenating yields byte-identical output.
 */
export function parseProtobuf(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const fields = [];
  let pos = 0;

  while (pos < buf.length) {
    const start = pos;
    const tagRes = readVarint(buf, pos);
    pos = tagRes.nextPos;
    const fieldNumBig = tagRes.value >> 3n;
    const wireType = Number(tagRes.value & 7n);

    if (fieldNumBig <= 0n || fieldNumBig > 0x1fffffffn) {
      throw new Error(`Invalid protobuf field number ${fieldNumBig} at offset ${start}`);
    }
    const fieldNum = Number(fieldNumBig);

    let value;
    if (wireType === WIRE_TYPE.VARINT) {
      const valRes = readVarint(buf, pos);
      value = valRes.value;
      pos = valRes.nextPos;
    } else if (wireType === WIRE_TYPE.FIXED64) {
      if (pos + 8 > buf.length) {
        throw new Error(`Truncated fixed64 at offset ${start}`);
      }
      value = buf.subarray(pos, pos + 8);
      pos += 8;
    } else if (wireType === WIRE_TYPE.LEN) {
      const lenRes = readVarint(buf, pos);
      const len = Number(lenRes.value);
      pos = lenRes.nextPos;
      if (len < 0 || pos + len > buf.length) {
        throw new Error(`Truncated length-delimited field (${len} bytes) at offset ${start}`);
      }
      value = buf.subarray(pos, pos + len);
      pos += len;
    } else if (wireType === WIRE_TYPE.FIXED32) {
      if (pos + 4 > buf.length) {
        throw new Error(`Truncated fixed32 at offset ${start}`);
      }
      value = buf.subarray(pos, pos + 4);
      pos += 4;
    } else {
      throw new Error(`Unsupported protobuf wire type ${wireType} at offset ${start}`);
    }

    fields.push({
      fieldNum,
      wireType,
      value,
      raw: buf.subarray(start, pos),
    });
  }

  return fields;
}

export function encodeField(fieldNum, wireType, value) {
  if (!Number.isInteger(fieldNum) || fieldNum < 1 || fieldNum > 0x1fffffff) {
    throw new Error(`Invalid protobuf field number: ${fieldNum}`);
  }
  const tag = encodeVarint((BigInt(fieldNum) << 3n) | BigInt(wireType));
  if (wireType === WIRE_TYPE.VARINT) {
    return Buffer.concat([tag, encodeVarint(value)]);
  }
  if (wireType === WIRE_TYPE.LEN) {
    const payload = typeof value === 'string'
      ? Buffer.from(value, 'utf8')
      : Buffer.isBuffer(value)
        ? value
        : Buffer.from(value);
    return Buffer.concat([tag, encodeVarint(payload.length), payload]);
  }
  if (wireType === WIRE_TYPE.FIXED32 || wireType === WIRE_TYPE.FIXED64) {
    const payload = Buffer.isBuffer(value) ? value : Buffer.from(value);
    const expectedLen = wireType === WIRE_TYPE.FIXED32 ? 4 : 8;
    if (payload.length !== expectedLen) {
      throw new Error(`Invalid FIXED${expectedLen * 8} payload length for f${fieldNum}: expected ${expectedLen}, got ${payload.length}`);
    }
    return Buffer.concat([tag, payload]);
  }
  throw new Error(`Unsupported wire type for encoding: ${wireType}`);
}

export function encodeProtobuf(fields) {
  const chunks = [];
  for (const field of fields) {
    if (field.raw && field.value === undefined) {
      chunks.push(field.raw);
    } else {
      chunks.push(encodeField(field.fieldNum, field.wireType, field.value));
    }
  }
  return Buffer.concat(chunks);
}

/**
 * Losslessly patch a Protobuf wire buffer by visiting each field in order.
 * Visitor return semantics:
 *   - undefined or the original field object: preserve field.raw verbatim (byte-identical)
 *   - null: remove the field
 *   - Buffer: emit the raw encoded field bytes directly
 *   - { fieldNum, wireType, value } (or { raw }): encode and emit
 *   - Array of the above: emit each replacement item in order
 * Returns { buffer, changed, originalFieldCount, patchedFieldCount }.
 */
export function patchProtobuf(input, visitor, options = {}) {
  const { append = [] } = options;
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const fields = parseProtobuf(buf);
  const chunks = [];
  let changed = false;
  let patchedFieldCount = 0;

  function emitItem(item) {
    if (Buffer.isBuffer(item)) {
      chunks.push(item);
      patchedFieldCount++;
    } else if (item && typeof item === 'object') {
      if (Buffer.isBuffer(item.raw) && item.value === undefined) {
        chunks.push(item.raw);
      } else {
        chunks.push(encodeField(item.fieldNum, item.wireType, item.value));
      }
      patchedFieldCount++;
    } else {
      throw new Error(`Invalid patchProtobuf replacement item: ${typeof item}`);
    }
  }

  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    const res = visitor(field, i, fields);
    if (res === undefined || res === field) {
      chunks.push(field.raw);
      patchedFieldCount++;
    } else if (res === null) {
      changed = true;
    } else if (Array.isArray(res)) {
      changed = true;
      for (const item of res) {
        if (item !== null && item !== undefined) {
          emitItem(item);
        }
      }
    } else if (Buffer.isBuffer(res)) {
      if (!res.equals(field.raw)) changed = true;
      chunks.push(res);
      patchedFieldCount++;
    } else if (typeof res === 'object') {
      const encoded =
        Buffer.isBuffer(res.raw) && res.value === undefined
          ? res.raw
          : encodeField(res.fieldNum, res.wireType, res.value);
      if (!encoded.equals(field.raw)) changed = true;
      chunks.push(encoded);
      patchedFieldCount++;
    } else {
      throw new Error(`Invalid patchProtobuf visitor result at field #${field.fieldNum}: ${typeof res}`);
    }
  }

  for (const extra of append) {
    if (extra !== null && extra !== undefined) {
      changed = true;
      emitItem(extra);
    }
  }

  return {
    buffer: changed ? Buffer.concat(chunks) : buf,
    changed,
    originalFieldCount: fields.length,
    patchedFieldCount,
  };
}

export function groupFields(fields) {
  const map = new Map();
  for (const f of fields) {
    if (!map.has(f.fieldNum)) {
      map.set(f.fieldNum, []);
    }
    map.get(f.fieldNum).push(f);
  }
  return map;
}

export function tryParseProtobuf(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.length === 0) return null;
  try {
    const fields = parseProtobuf(buf);
    if (fields.length === 0) return null;
    if (fields.some(f => f.fieldNum > 100000)) return null;
    return fields;
  } catch {
    return null;
  }
}

export function decodePackedVarints(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const values = [];
  let pos = 0;
  while (pos < buf.length) {
    const res = readVarint(buf, pos);
    values.push(res.value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(res.value) : res.value);
    pos = res.nextPos;
  }
  return values;
}

export function encodePackedVarints(values) {
  return Buffer.concat(values.map(v => encodeVarint(v)));
}

export function isPrintableUtf8(buf) {
  if (!buf || buf.length === 0) return false;
  const text = buf.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(buf)) return false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      return false;
    }
    if (code === 0x7f) return false;
  }
  return /[\p{L}\p{N}_./:\\-]/u.test(text);
}

/**
 * Distinguish true UTF-8 strings from nested Protobuf messages whose leading tag byte
 * happens to be a control whitespace byte (e.g. 0x0a = field 1 LEN, 0x0d = field 1 FIXED32).
 */
export function isRealUtf8Leaf(buf) {
  if (!buf || buf.length === 0) return true;
  if (buf[0] < 0x20 && tryParseProtobuf(buf) !== null) {
    return false;
  }
  return isPrintableUtf8(buf);
}

/**
 * Produce a human-readable raw Protobuf dump (similar to protoc --decode_raw / parser_with_raw_data).
 */
export function formatRawProtobuf(input, options = {}) {
  const { maxDepth = 6, maxLines = 400, maxStringPreview = 120 } = options;
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const lines = [];
  let truncated = false;

  function emit(line) {
    if (lines.length >= maxLines) {
      truncated = true;
      return false;
    }
    lines.push(line);
    return true;
  }

  function walk(slice, depth) {
    const pad = '  '.repeat(depth);
    let fields;
    try {
      fields = parseProtobuf(slice);
    } catch (err) {
      emit(`${pad}# <raw bytes (${slice.length}B): ${err.message}>`);
      return;
    }

    for (const f of fields) {
      if (truncated) return;
      if (f.wireType === WIRE_TYPE.VARINT) {
        emit(`${pad}${f.fieldNum}: ${f.value.toString()}`);
      } else if (f.wireType === WIRE_TYPE.FIXED32) {
        const u32 = f.value.readUInt32LE(0);
        const f32 = f.value.readFloatLE(0);
        emit(`${pad}${f.fieldNum}: 0x${f.value.toString('hex')} (u32=${u32}, f32=${Number.isFinite(f32) ? f32.toFixed(4) : f32})`);
      } else if (f.wireType === WIRE_TYPE.FIXED64) {
        const u64 = f.value.readBigUInt64LE(0);
        const f64 = f.value.readDoubleLE(0);
        emit(`${pad}${f.fieldNum}: 0x${f.value.toString('hex')} (u64=${u64}, f64=${Number.isFinite(f64) ? f64.toFixed(4) : f64})`);
      } else if (f.wireType === WIRE_TYPE.LEN) {
        if (f.value.length === 0) {
          emit(`${pad}${f.fieldNum}: ""`);
        } else if (isRealUtf8Leaf(f.value)) {
          const str = f.value.toString('utf8');
          const preview = str.length > maxStringPreview ? `${str.slice(0, maxStringPreview)}... (${str.length} chars)` : str;
          emit(`${pad}${f.fieldNum}: ${JSON.stringify(preview)}`);
        } else if (depth < maxDepth && tryParseProtobuf(f.value) !== null) {
          if (!emit(`${pad}${f.fieldNum} {`)) return;
          walk(f.value, depth + 1);
          emit(`${pad}}`);
        } else {
          const hexPreview = f.value.subarray(0, 24).toString('hex');
          const suffix = f.value.length > 24 ? '...' : '';
          emit(`${pad}${f.fieldNum}: <${f.value.length} bytes: 0x${hexPreview}${suffix}>`);
        }
      }
    }
  }

  walk(buf, 0);
  if (truncated) {
    lines.push(`# ... truncated at ${maxLines} lines`);
  }
  return lines.join('\n');
}

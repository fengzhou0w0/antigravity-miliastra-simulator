// SPDX-License-Identifier: GPL-3.0-or-later
// Binary container codec for Miliastra Wonderland .gil (kind=2) and .gia (kind=3) archives.
// Container framing reference: luern0313/UGC-File-Generate-Utils (Apache-2.0) & 7.2.0 binary spec.

export const HEADER_SIZE = 20;
export const FOOTER_SIZE = 4;
export const MIN_CONTAINER_SIZE = HEADER_SIZE + FOOTER_SIZE;

export const DEFAULT_U1 = 0x00000001;
export const DEFAULT_U2 = 0x00000326;
export const FOOTER_MAGIC = Buffer.from([0x00, 0x00, 0x06, 0x79]);

export const CONTAINER_KIND = Object.freeze({
  GIL: 2,
  GIA: 3,
});

export const KIND_NAMES = Object.freeze({
  [CONTAINER_KIND.GIL]: 'gil',
  [CONTAINER_KIND.GIA]: 'gia',
});

/**
 * Inspect the 20-byte big-endian header and 4-byte footer of a .gil/.gia buffer.
 * Layout:
 *   [0..3]   uint32 BE: fileSize - 4
 *   [4..7]   uint32 BE: 0x00000001
 *   [8..11]  uint32 BE: 0x00000326
 *   [12..15] uint32 BE: kind (2 = .gil level archive, 3 = .gia asset package)
 *   [16..19] uint32 BE: bodyLength (fileSize - 24)
 *   [20..N]  Protobuf payload bytes
 *   [N..N+4] Footer magic: 00 00 06 79
 */
export function inspectContainerHeader(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.length < MIN_CONTAINER_SIZE) {
    throw new Error(`Archive too small (${buf.length} bytes); minimum is ${MIN_CONTAINER_SIZE} bytes`);
  }

  const declaredSizeMinus4 = buf.readUInt32BE(0);
  const u1 = buf.readUInt32BE(4);
  const u2 = buf.readUInt32BE(8);
  const kind = buf.readUInt32BE(12);
  const declaredBodyLength = buf.readUInt32BE(16);
  const footer = buf.subarray(buf.length - FOOTER_SIZE);

  return {
    fileSize: buf.length,
    declaredSizeMinus4,
    u1,
    u2,
    kind,
    kindName: KIND_NAMES[kind] || `unknown(${kind})`,
    declaredBodyLength,
    actualBodyLength: buf.length - MIN_CONTAINER_SIZE,
    footerHex: footer.toString('hex'),
    footerValid: footer.equals(FOOTER_MAGIC),
  };
}

/**
 * Detect whether a buffer is a valid .gil or .gia container.
 */
export function detectFileKind(input) {
  const header = inspectContainerHeader(input);
  return header.kindName;
}

/**
 * Validate and unwrap a .gil or .gia container, returning { header, body }.
 */
export function unwrapContainer(input, options = {}) {
  const { expectedKind = null, strict = true } = options;
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const header = inspectContainerHeader(buf);

  if (strict) {
    if (header.declaredSizeMinus4 !== buf.length - 4) {
      throw new Error(
        `Header size-4 mismatch: declared ${header.declaredSizeMinus4}, actual ${buf.length - 4}`
      );
    }
    if (header.u1 !== DEFAULT_U1) {
      throw new Error(`Unexpected header field u1: 0x${header.u1.toString(16)} (expected 0x1)`);
    }
    if (header.u2 !== DEFAULT_U2) {
      throw new Error(`Unexpected header field u2: 0x${header.u2.toString(16)} (expected 0x326)`);
    }
    if (header.declaredBodyLength !== header.actualBodyLength) {
      throw new Error(
        `Header body length mismatch: declared ${header.declaredBodyLength}, actual ${header.actualBodyLength}`
      );
    }
    if (!header.footerValid) {
      throw new Error(`Footer magic mismatch: got 0x${header.footerHex}, expected 0x00000679`);
    }
  }

  if (expectedKind !== null && header.kind !== expectedKind) {
    throw new Error(
      `Container kind mismatch: got ${header.kind} (${header.kindName}), expected ${expectedKind} (${KIND_NAMES[expectedKind] || expectedKind})`
    );
  }

  const body = buf.subarray(HEADER_SIZE, buf.length - FOOTER_SIZE);
  return { header, body };
}

/**
 * Wrap a Protobuf payload buffer with the 20-byte header and 4-byte footer.
 */
export function wrapContainer(bodyInput, options = {}) {
  const { kind = CONTAINER_KIND.GIL, u1 = DEFAULT_U1, u2 = DEFAULT_U2 } = options;
  const body = Buffer.isBuffer(bodyInput) ? bodyInput : Buffer.from(bodyInput);
  const fileSize = HEADER_SIZE + body.length + FOOTER_SIZE;

  const header = Buffer.alloc(HEADER_SIZE);
  header.writeUInt32BE(fileSize - 4, 0);
  header.writeUInt32BE(u1 >>> 0, 4);
  header.writeUInt32BE(u2 >>> 0, 8);
  header.writeUInt32BE(kind >>> 0, 12);
  header.writeUInt32BE(body.length >>> 0, 16);

  return Buffer.concat([header, body, FOOTER_MAGIC]);
}

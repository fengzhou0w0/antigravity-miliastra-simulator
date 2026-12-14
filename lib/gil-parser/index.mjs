// SPDX-License-Identifier: GPL-3.0-or-later
// Standalone Miliastra Wonderland .gil / .gia binary parser module.

export {
  CONTAINER_KIND,
  DEFAULT_U1,
  DEFAULT_U2,
  FOOTER_MAGIC,
  FOOTER_SIZE,
  HEADER_SIZE,
  KIND_NAMES,
  MIN_CONTAINER_SIZE,
  detectFileKind,
  inspectContainerHeader,
  unwrapContainer,
  wrapContainer,
} from './container.mjs';

export {
  WIRE_TYPE,
  decodePackedVarints,
  encodeField,
  encodePackedVarints,
  encodeProtobuf,
  encodeVarint,
  formatRawProtobuf,
  groupFields,
  isPrintableUtf8,
  isRealUtf8Leaf,
  parseProtobuf,
  patchProtobuf,
  readVarint,
  tryParseProtobuf,
} from './protobuf.mjs';

export {
  GIL_TOP_LEVEL_FIELDS,
  WIDGET_KIND_MAP,
  buildSimulatorBridgeManifest,
  extractGilLuaFiles,
  normalizeRelLuaPath,
  parseGia,
  parseGil,
  parseGilClientScripts,
  parseGilUIControlGroup,
} from './gil.mjs';

export {
  DEFAULT_AUTO_ALLOCATE_ID_START,
  GIL_SCRIPT_GUID_MAX,
  GIL_SCRIPT_GUID_MIN,
  loadLuaDirPatches,
  loadSimulatorSavePatches,
  normalizeMatchPath,
  patchGil,
  patchGilFile,
  verifyPatchedGil,
} from './patch.mjs';

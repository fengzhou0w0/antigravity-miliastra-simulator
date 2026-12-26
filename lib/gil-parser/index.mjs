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

export {
  DEFAULT_LAYOUT_NAMES,
  SYSTEM_HIERARCHY_ROOT_NAMES,
  catalogGilUiUnits,
  collectSubtreeWidgetIds,
  extractGuidsFromRawBytes,
  inspectRawUiWidget,
  parseRawF9,
  resolveUnitDependencyClosure,
  selectGilUiUnits,
} from './ui-catalog.mjs';

export {
  BRIDGE_SCHEMA_VERSION,
  DEFAULT_BUILTIN_LAYOUT_ID,
  DEFAULT_GIA_GAME_VERSION,
  GIA_UNIT_WHICH,
  buildDefaultBuiltinLayoutWidget,
  buildGiaFromGilUnits,
  extractLuaRequireTargets,
  injectGiaFileIntoGil,
  injectGiaIntoGil,
  normalizeLuaRequireTarget,
  parseGiaUiPackage,
  resolveScriptRequireClosure,
  verifyInjectedGil,
} from './gia-bridge.mjs';

export {
  computeGilUiInjectDiff,
} from './gia-diff.mjs';

export {
  SIMULATOR_SIGNAL_TYPES,
  SIMULATOR_SUPPORTED_VAR_TYPES,
  applySimulatorLuaCompatShim,
  buildServerLogicFromGilContext,
  convertGiaToSimulatorSave,
  extractGilUiBundle,
  normalizeSimulatorVarType,
  stripSimulatorLuaCompatShim,
} from './save-bridge.mjs';

export {
  GUID_REMAP_LEDGER_SCHEMA_VERSION,
  buildGuidRemapLedger,
  calibrateLuaScriptList,
  calibrateLuaSourceGuids,
  formatGuidCalibrationPrompt,
  scanLuaGuidReferences,
} from './lua-guid-calibrator.mjs';

export {
  CUSTOM_VAR_TYPE_MAP,
  READONLY_CONTEXT_SCHEMA_VERSION,
  exportGilReadonlyContext,
  extractGilReadonlyContext,
  formatReadonlyContextLuaTemplate,
  parseGilCustomVariables,
  parseGilGlobalAudio,
  parseGilGlobalTimers,
  parseGilLevelSettings,
  parseGilLocalization,
  parseGilSignals,
} from './readonly-context.mjs';

export {
  auditGilLuaReferences,
  auditLuaAgainstReadonlyContext,
  extractLuaServerRefs,
  stripLuaCommentsPreserveLines,
} from './lua-readonly-audit.mjs';

export {
  DEFAULT_BLANK_GAME_VERSION,
  detectGenshinGameDir,
  readGenshinVersionInfo,
} from './game-dir.mjs';

export {
  BLANK_GIL_MODES,
  DEFAULT_BLANK_GIL_MODE,
  buildBlankGil,
  createGilFromGia,
} from './blank-gil.mjs';

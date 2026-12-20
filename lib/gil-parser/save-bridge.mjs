// SPDX-License-Identifier: GPL-3.0-or-later
// Convert Miliastra Wonderland .gia / .gil UI packages into upstream-compatible
// qxqy-simulator-save (v4) JSON archives for immediate editing & playtesting in beyond-simulator.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { normalizeRelLuaPath } from './gil.mjs';
import {
  DEFAULT_GIA_GAME_VERSION,
  buildGiaFromGilUnits,
  parseGiaUiPackage,
} from './gia-bridge.mjs';
import {
  WIRE_TYPE,
  encodeField,
  parseProtobuf,
  tryParseProtobuf,
} from './protobuf.mjs';
import { extractGilReadonlyContext } from './readonly-context.mjs';

const PLATFORMS = ['KEYBOARD', 'TOUCHSCREEN', 'CONTROLLER_CONSOLE', 'CONTROLLER_MOBILE'];
const PLATFORM_BY_CODE = Object.freeze({
  0: 'KEYBOARD',
  1: 'TOUCHSCREEN',
  2: 'CONTROLLER_CONSOLE',
  3: 'CONTROLLER_MOBILE',
});

const KIND_BY_CODE = Object.freeze({
  82: 'server-container',
  84: 'textbox',
  85: 'cursor',
  89: 'reference',
  91: 'container',
  92: 'grid',
  93: 'button',
  94: 'textwindow',
  95: 'keyhint',
  96: 'image',
  97: 'image',
  98: 'animation',
  99: 'fullscreen',
});

const HORIZONTAL_ALIGN_BY_CODE = Object.freeze({ 0: 'Left', 1: 'Middle', 2: 'Right' });
const VERTICAL_ALIGN_BY_CODE = Object.freeze({ 0: 'Top', 1: 'Middle', 2: 'Bottom' });
const FILL_TYPE_BY_CODE = Object.freeze({
  1: 'Horizontal',
  2: 'Vertical',
  3: 'Radial90',
  4: 'Radial180',
  5: 'Radial360',
});
const FILL_HORIZ_BY_CODE = ['Left', 'Right'];
const FILL_VERT_BY_CODE = ['Bottom', 'Top'];
const FILL_RADIAL90_BY_CODE = ['BottomLeft', 'TopLeft', 'TopRight', 'BottomRight'];
const FILL_RADIAL_BY_CODE = ['Bottom', 'Left', 'Top', 'Right'];

function readFloatField(field, fallback = 0) {
  if (!field) return fallback;
  if (field.wireType === WIRE_TYPE.FIXED32 && Buffer.isBuffer(field.value) && field.value.length === 4) {
    const v = field.value.readFloatLE(0);
    return Number.isFinite(v) ? v : fallback;
  }
  if (field.wireType === WIRE_TYPE.FIXED64 && Buffer.isBuffer(field.value) && field.value.length === 8) {
    const v = field.value.readDoubleLE(0);
    return Number.isFinite(v) ? v : fallback;
  }
  if (field.wireType === WIRE_TYPE.VARINT) {
    const v = Number(field.value);
    return Number.isFinite(v) ? v : fallback;
  }
  return fallback;
}

function readVarint(fields, fieldNum, fallback = undefined) {
  const f = fields?.find(x => x.fieldNum === fieldNum && x.wireType === WIRE_TYPE.VARINT);
  return f ? Number(f.value) : fallback;
}

function readUint32(fields, fieldNum, fallback = undefined) {
  const v = readVarint(fields, fieldNum, undefined);
  return v === undefined ? fallback : (v >>> 0);
}

function defaultRectTransform(isFullScreen = false) {
  return {
    scale: { x: 1, y: 1, z: 1 },
    rotation: { x: 0, y: 0, z: 0 },
    anchorMin: { x: 0, y: 0 },
    anchorMax: isFullScreen ? { x: 1, y: 1 } : { x: 0, y: 0 },
    offset: { x: 0, y: 0 },
    size: isFullScreen ? { x: 0, y: 0 } : { x: 100, y: 100 },
    pivot: { x: 0.5, y: 0.5 },
  };
}

function cloneRectTransform(rt) {
  return {
    scale: { ...rt.scale },
    rotation: { ...rt.rotation },
    anchorMin: { ...rt.anchorMin },
    anchorMax: { ...rt.anchorMax },
    offset: { ...rt.offset },
    size: { ...rt.size },
    pivot: { ...rt.pivot },
  };
}

function defaultTransformByPlatform(isFullScreen = false) {
  const base = defaultRectTransform(isFullScreen);
  return {
    KEYBOARD: cloneRectTransform(base),
    TOUCHSCREEN: cloneRectTransform(base),
    CONTROLLER_CONSOLE: cloneRectTransform(base),
    CONTROLLER_MOBILE: cloneRectTransform(base),
  };
}

function decodeVector2(buf, defaults = { x: 0, y: 0 }) {
  const fields = tryParseProtobuf(buf) || [];
  let x = defaults.x;
  let y = defaults.y;
  for (const f of fields) {
    if (f.fieldNum === 501 || f.fieldNum === 1) x = readFloatField(f, x);
    else if (f.fieldNum === 502 || f.fieldNum === 2) y = readFloatField(f, y);
  }
  return { x, y };
}

function decodeVector3(buf, defaults = { x: 0, y: 0, z: 0 }) {
  const fields = tryParseProtobuf(buf) || [];
  let x = defaults.x;
  let y = defaults.y;
  let z = defaults.z;
  for (const f of fields) {
    if (f.fieldNum === 1 || f.fieldNum === 501) x = readFloatField(f, x);
    else if (f.fieldNum === 2 || f.fieldNum === 502) y = readFloatField(f, y);
    else if (f.fieldNum === 3 || f.fieldNum === 503) z = readFloatField(f, z);
  }
  return { x, y, z };
}

function decodeRectTransform(buf) {
  const rt = defaultRectTransform(false);
  const fields = tryParseProtobuf(buf) || [];
  for (const f of fields) {
    if (f.wireType !== WIRE_TYPE.LEN) continue;
    // Present protobuf vectors omit zero-valued scalar components; defaults
    // for a missing vector must not turn an encoded zero into 1 or 0.5.
    if (f.fieldNum === 501) rt.scale = decodeVector3(f.value, { x: 0, y: 0, z: 0 });
    else if (f.fieldNum === 502) rt.anchorMin = decodeVector2(f.value, { x: 0, y: 0 });
    else if (f.fieldNum === 503) rt.anchorMax = decodeVector2(f.value, { x: 0, y: 0 });
    else if (f.fieldNum === 504) rt.offset = decodeVector2(f.value, { x: 0, y: 0 });
    else if (f.fieldNum === 505) rt.size = decodeVector2(f.value, { x: 0, y: 0 });
    else if (f.fieldNum === 506) rt.pivot = decodeVector2(f.value, { x: 0, y: 0 });
    else if (f.fieldNum === 508) rt.rotation = decodeVector3(f.value, { x: 0, y: 0, z: 0 });
  }
  return rt;
}

const VALID_GUID_MIN = 0x40000000;
const VALID_GUID_MAX = 0x403fffff;

function isValidSimulatorGuid(value) {
  return Number.isSafeInteger(value) && value >= VALID_GUID_MIN && value <= VALID_GUID_MAX;
}

/**
 * Decode upstream 1.0.x native 7-byte WrapperGuid (`message WrapperGuid { uint32 value = 501; }`).
 * Returns canonical decimal string when bytes match exact roundtrip encoding, else ''.
 */
function decodeNativeTemplateGuid(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length !== 7) return '';
  const fields = tryParseProtobuf(bytes);
  if (!fields || fields.length !== 1) return '';
  const f = fields[0];
  if (f.fieldNum !== 501 || f.wireType !== WIRE_TYPE.VARINT) return '';
  const value = Number(f.value);
  if (!isValidSimulatorGuid(value)) return '';
  const canonical = encodeField(501, WIRE_TYPE.VARINT, value);
  return bytes.equals(canonical) ? String(value) : '';
}

function decodeAnimationLayer(value) {
  if (!value) return 'AboveAllControls';
  return value === 1 ? 'BelowAllControls' : null;
}

function decodeTransformData(transformBytes) {
  const fields = tryParseProtobuf(transformBytes) || [];
  const mpField = fields.find(f => f.fieldNum === 12 && f.wireType === WIRE_TYPE.LEN);
  if (!mpField) {
    return { transformByPlatform: defaultTransformByPlatform(false), syncAllDevices: true };
  }
  const mpFields = tryParseProtobuf(mpField.value) || [];
  const parsedPlatforms = {};
  let firstRect = null;
  let syncAllDevices = false;

  for (const f of mpFields) {
    if (f.fieldNum === 501 && f.wireType === WIRE_TYPE.LEN) {
      const pf = tryParseProtobuf(f.value) || [];
      const pCode = readVarint(pf, 501, 0);
      const pName = PLATFORM_BY_CODE[pCode];
      const rtField = pf.find(x => x.fieldNum === 502 && x.wireType === WIRE_TYPE.LEN);
      if (pName && rtField) {
        const rt = decodeRectTransform(rtField.value);
        parsedPlatforms[pName] = rt;
        if (!firstRect) firstRect = rt;
      }
    } else if (f.fieldNum === 504 && f.wireType === WIRE_TYPE.VARINT) {
      syncAllDevices = Number(f.value) === 1;
    }
  }

  const fallbackRect = parsedPlatforms.KEYBOARD || firstRect || defaultRectTransform(false);
  const transformByPlatform = {};
  for (const p of PLATFORMS) {
    transformByPlatform[p] = cloneRectTransform(parsedPlatforms[p] || fallbackRect);
  }
  return { transformByPlatform, syncAllDevices };
}

function resolveAuthoringKind(widget) {
  if (widget.isServerContainer) return 'server-container';
  for (const code of widget.kindCodes) {
    if (Object.prototype.hasOwnProperty.call(KIND_BY_CODE, code)) {
      return KIND_BY_CODE[code];
    }
  }
  return 'container';
}

/**
 * Decode a single raw inspected UI widget into a qxqy-simulator-save Authoring node.
 */
function decodeWidgetToAuthoringNode(widget, idByGuid, nextNodeId, options = {}) {
  const { isClientTemplateRoot = false, fallbackInfoIndex = null } = options;
  const kind = resolveAuthoringKind(widget);
  const nodeId = idByGuid.get(widget.id) || nextNodeId();
  idByGuid.set(widget.id, nodeId);

  const giaRaw = {};
  let transformByPlatform = defaultTransformByPlatform(kind === 'server-container');
  let syncAllDevices = true;
  let visible = true;
  let active = true;
  let canControllerFocus = false;

  // Component payload holders
  let containerCfg = null;
  let textCfg = null;
  let cursorCfg = null;
  let templateRefOuter = null;
  let templateRefSlot = null;
  let gridCfg = null;
  let buttonCfg = null;
  let keyHintCfg = null;
  let imageSlotCfg = null;
  let imageCfg = null;
  let effectOuter = null;
  let effectSlot = null;
  let fullscreenSlot = null;

  const topFields = tryParseProtobuf(widget.rawBytes) || [];
  for (const f of topFields) {
    if (f.fieldNum !== 505 || f.wireType !== WIRE_TYPE.LEN) continue;
    const dataFields = tryParseProtobuf(f.value) || [];
    const outer76 = dataFields.find(x => x.fieldNum === 76 && x.wireType === WIRE_TYPE.LEN);
    if (outer76 && outer76.value.length > 0) templateRefOuter = outer76.value;
    const outer85 = dataFields.find(x => x.fieldNum === 85 && x.wireType === WIRE_TYPE.LEN);
    if (outer85 && outer85.value.length > 0) effectOuter = outer85.value;

    const detailsField = dataFields.find(x => x.fieldNum === 503 && x.wireType === WIRE_TYPE.LEN);
    if (!detailsField) continue;
    const detailFields = tryParseProtobuf(detailsField.value) || [];

    for (const df of detailFields) {
      if (df.wireType !== WIRE_TYPE.LEN) continue;
      if (df.fieldNum === 13) {
        const tr = decodeTransformData(df.value);
        transformByPlatform = tr.transformByPlatform;
        syncAllDevices = tr.syncAllDevices;
      } else if (df.fieldNum === 14) {
        const f14 = tryParseProtobuf(df.value) || [];
        if (readVarint(f14, 502, 0) === 1) active = false;
        const f17Field = f14.find(x => x.fieldNum === 17 && x.wireType === WIRE_TYPE.LEN);
        if (f17Field) {
          const f17 = tryParseProtobuf(f17Field.value) || [];
          if (readVarint(f17, 503, 0) === 1) visible = false;
        }
      } else if (df.fieldNum === 74) {
        const gs = tryParseProtobuf(df.value) || [];
        const f501 = readVarint(gs, 501, undefined);
        if (f501 !== undefined) giaRaw.genericField501 = f501;
      } else if (df.fieldNum === 75) {
        textCfg = tryParseProtobuf(df.value) || [];
      } else if (df.fieldNum === 76) {
        cursorCfg = tryParseProtobuf(df.value) || [];
      } else if (df.fieldNum === 77) {
        templateRefSlot = df.value;
      } else if (df.fieldNum === 78) {
        const ft = tryParseProtobuf(df.value) || [];
        const f505 = readVarint(ft, 505, undefined);
        if (f505 !== undefined) {
          giaRaw.footerField505 = f505;
          canControllerFocus = f505 === 1;
        }
      } else if (df.fieldNum === 79) {
        containerCfg = tryParseProtobuf(df.value) || [];
      } else if (df.fieldNum === 80) {
        gridCfg = tryParseProtobuf(df.value) || [];
      } else if (df.fieldNum === 81) {
        buttonCfg = tryParseProtobuf(df.value) || [];
      } else if (df.fieldNum === 83) {
        keyHintCfg = tryParseProtobuf(df.value) || [];
      } else if (df.fieldNum === 84) {
        imageSlotCfg = tryParseProtobuf(df.value) || [];
      } else if (df.fieldNum === 85) {
        imageCfg = tryParseProtobuf(df.value) || [];
      } else if (df.fieldNum === 86) {
        effectSlot = df.value;
      } else if (df.fieldNum === 87) {
        fullscreenSlot = df.value.toString('utf8');
      }
    }
  }

  const node = {
    id: nodeId,
    kind,
    name: widget.name || kind,
    guid: widget.id,
    visible,
    active,
    syncAllDevices,
    canControllerFocus,
    transformByPlatform,
    children: [],
  };

  if (widget.infoIndex !== null && widget.infoIndex > 0) {
    node.giaInfoIndex = widget.infoIndex;
  } else if (isClientTemplateRoot && fallbackInfoIndex) {
    node.giaInfoIndex = fallbackInfoIndex;
  }
  if (widget.hasInfoRelated && widget.infoRelatedGuids.length > 0) {
    node.giaRelatedGuids = [...widget.infoRelatedGuids];
  }

  // Kind-specific fields
  if (kind === 'container') {
    node.isolateNavigation = readVarint(containerCfg, 501, 0) === 1;
    node.disableKeyEventPassthrough = readVarint(containerCfg, 502, 0) === 1;
    node.disableCursorEventPassthrough = readVarint(containerCfg, 503, 0) === 1;
    node.showCursor = readVarint(containerCfg, 504, 0) === 1;
  } else if (kind === 'textbox' || kind === 'textwindow') {
    const textWrap = textCfg?.find(x => x.fieldNum === 510 && x.wireType === WIRE_TYPE.LEN);
    const textInner = textWrap ? (tryParseProtobuf(textWrap.value) || []) : [];
    const textStrField = textInner.find(x => x.fieldNum === 501 && x.wireType === WIRE_TYPE.LEN);

    const alignCode = readVarint(textCfg, 508, 0);
    const vAlignCode = readVarint(textCfg, 509, 0);
    const f501 = readVarint(textCfg, 501, undefined);
    const f503 = readVarint(textCfg, 503, undefined);
    if (f501 !== undefined) giaRaw.textField501 = f501;
    if (f503 !== undefined) giaRaw.textField503 = f503;
    giaRaw.textAlign = alignCode;
    if (![0, 1, 2].includes(vAlignCode)) giaRaw.textVerticalAlign = vAlignCode;

    node.text = textStrField ? textStrField.value.toString('utf8') : '';
    node.fontSize = readVarint(textCfg, 512, 24);
    node.minimumFontSize = readVarint(textCfg, 513, 12);
    node.adaptiveFontSize = readVarint(textCfg, 502, 0) === 1;
    node.fontColor = readUint32(textCfg, 504, 0xffffffff);
    node.bgColor = readUint32(textCfg, 505, 0x00000000);
    node.enableOutline = readVarint(textCfg, 506, 0) !== 1;
    node.outlineColor = readUint32(textCfg, 507, 0xff000000);
    node.horizontalAlignment = HORIZONTAL_ALIGN_BY_CODE[alignCode] || 'Left';
    node.verticalAlignment = VERTICAL_ALIGN_BY_CODE[vAlignCode] || 'Top';

    if (kind === 'textwindow') {
      const f511 = readVarint(textCfg, 511, undefined);
      if (f511 !== undefined) giaRaw.textField511 = f511;
      const vfField = textCfg?.find(x => x.fieldNum === 62 && x.wireType === WIRE_TYPE.LEN);
      if (vfField) {
        const vf = tryParseProtobuf(vfField.value) || [];
        const vf502 = readVarint(vf, 502, undefined);
        const vf503 = readVarint(vf, 503, undefined);
        if (vf502 !== undefined) giaRaw.textViewField502 = vf502;
        if (vf503 !== undefined) giaRaw.textViewField503 = vf503;
      }
      node.interactable = true;
      node.showScrollBar = true;
    }
  } else if (kind === 'image') {
    const imgTypeCode = readVarint(imageSlotCfg, 504, 0);
    giaRaw.imageSlotType = imgTypeCode;
    node.imageSource = 'StaticReference';
    node.imageId = readUint32(imageSlotCfg, 503, 100001);
    node.imageColor = readUint32(imageSlotCfg, 502, 0xffffffff);
    node.imageType = imgTypeCode === 1 ? 'Stretch' : 'Basic';

    const fillCode = readVarint(imageCfg, 515, 1);
    const fillPct = readVarint(imageCfg, 508, 100);
    const borderField = imageCfg?.find(x => x.fieldNum === 511 && x.wireType === WIRE_TYPE.LEN);
    const borderVec = borderField ? decodeVector2(borderField.value, { x: 8, y: 8 }) : { x: 8, y: 8 };
    const f512 = imageCfg?.find(x => x.fieldNum === 512);
    const f513 = imageCfg?.find(x => x.fieldNum === 513);

    for (const [k, fnum] of [
      ['imageField502', 502],
      ['imageField503', 503],
      ['imageField504', 504],
      ['imageField505', 505],
      ['imageField506', 506],
      ['imageField507', 507],
    ]) {
      const val = readVarint(imageCfg, fnum, undefined);
      if (val !== undefined) giaRaw[k] = val;
    }
    giaRaw.imageFillType = fillCode;

    node.enableMask = readVarint(imageCfg, 501, 0) === 1;
    node.enableSoftEdge = readVarint(imageCfg, 509, 0) === 1;
    node.softEdgeMode = readVarint(imageCfg, 510, 0) === 1 ? 'Pixel' : 'Percentage';
    node.softEdgeWidthX = borderVec.x;
    node.softEdgeWidthY = borderVec.y;
    node.horizontalSoftRange = readFloatField(f512, 85);
    node.verticalSoftRange = readFloatField(f513, 85);
    node.enableFill = readVarint(imageCfg, 514, 0) === 1;
    node.fillType = FILL_TYPE_BY_CODE[fillCode] || 'Horizontal';
    node.fillHorizontalType = FILL_HORIZ_BY_CODE[readVarint(imageCfg, 503, 0)] || 'Left';
    node.fillVerticalType = FILL_VERT_BY_CODE[readVarint(imageCfg, 504, 1)] || 'Bottom';
    node.fillRadial90Type = FILL_RADIAL90_BY_CODE[readVarint(imageCfg, 506, 0)] || 'BottomLeft';
    node.fillRadialType = FILL_RADIAL_BY_CODE[readVarint(imageCfg, 507, 2)] || 'Bottom';
    node.fillAmount = Math.max(0, Math.min(1, fillPct / 100));
    node.reverseMaskArea = readVarint(imageCfg, 516, 0) === 1;
  } else if (kind === 'button') {
    node.interactable = readVarint(buttonCfg, 505, 1) !== 0;
    node.raycastTarget = readVarint(buttonCfg, 507, 1) !== 0;
    node.clickAudioId = readVarint(buttonCfg, 506, 0);
    // Will be resolved to Authoring child IDs after all nodes have IDs
    node._rawButtonChildGuids = {
      defaultChild: readVarint(buttonCfg, 501, 0),
      hoverChild: readVarint(buttonCfg, 502, 0),
      pressedChild: readVarint(buttonCfg, 503, 0),
      disabledChild: readVarint(buttonCfg, 504, 0),
    };
    node.defaultChildId = null;
    node.hoverChildId = null;
    node.pressedChildId = null;
    node.unavailableChildId = null;
  } else if (kind === 'cursor') {
    const f501 = readVarint(cursorCfg, 501, 1);
    giaRaw.cursorField501 = f501;
    node.raycastTarget = f501 !== 0;
  } else if (kind === 'reference') {
    const hasOuter = Boolean(templateRefOuter && templateRefOuter.length > 0);
    const nativeTarget = !hasOuter && templateRefSlot ? decodeNativeTemplateGuid(templateRefSlot) : '';
    if (nativeTarget) {
      node.referencedPrefabId = nativeTarget;
      giaRaw.templateRefSlot = nativeTarget;
    } else if (templateRefSlot && templateRefSlot.length > 0) {
      const asText = templateRefSlot.toString('utf8');
      const isPlainText = Buffer.from(asText, 'utf8').equals(templateRefSlot)
        && !/[\u0000-\u001f\u007f-\u009f]/u.test(asText);
      node.referencedPrefabId = isPlainText ? asText : '';
      giaRaw.templateRefSlot = isPlainText ? asText : '';
      if (!isPlainText) {
        giaRaw.templateRefSlotBase64 = templateRefSlot.toString('base64');
      }
      if (hasOuter) {
        giaRaw.templateRefOuterBase64 = templateRefOuter.toString('base64');
      }
    } else {
      node.referencedPrefabId = '';
      giaRaw.templateRefSlot = '';
      if (hasOuter) {
        giaRaw.templateRefOuterBase64 = templateRefOuter.toString('base64');
      }
    }
    if (Array.isArray(widget.templateRefIds) && widget.templateRefIds.length > 0) {
      node._rawReferencedTemplateGuid = widget.templateRefIds[0];
    }
  } else if (kind === 'grid') {
    const cellField = gridCfg?.find(x => x.fieldNum === 502 && x.wireType === WIRE_TYPE.LEN);
    const gapField = gridCfg?.find(x => x.fieldNum === 503 && x.wireType === WIRE_TYPE.LEN);
    const p1Field = gridCfg?.find(x => x.fieldNum === 504 && x.wireType === WIRE_TYPE.LEN);
    const p2Field = gridCfg?.find(x => x.fieldNum === 505 && x.wireType === WIRE_TYPE.LEN);
    const cell = cellField ? decodeVector2(cellField.value, { x: 100, y: 100 }) : { x: 100, y: 100 };
    const gap = gapField ? decodeVector2(gapField.value, { x: 0, y: 0 }) : { x: 0, y: 0 };
    const p1 = p1Field ? decodeVector2(p1Field.value, { x: 0, y: 0 }) : { x: 0, y: 0 };
    const p2 = p2Field ? decodeVector2(p2Field.value, { x: 0, y: 0 }) : { x: 0, y: 0 };
    for (const [k, fnum] of [
      ['gridField501', 501],
      ['gridField507', 507],
      ['gridField508', 508],
      ['gridField509', 509],
      ['gridField511', 511],
      ['gridField512', 512],
    ]) {
      const val = readVarint(gridCfg, fnum, undefined);
      if (val !== undefined) giaRaw[k] = val;
    }
    node.itemPrefabId = null;
    if (Array.isArray(widget.gridItemTemplateIds) && widget.gridItemTemplateIds.length > 0) {
      node._rawGridItemTemplateGuid = widget.gridItemTemplateIds[0];
    }
    node.raycastTarget = true;
    node.interactable = true;
    node.showScrollBar = true;
    node.scrollDirection = 'Vertical';
    node.layoutConstraint = 'AutoWrap';
    node.cellSizeX = cell.x;
    node.cellSizeY = cell.y;
    node.spacingX = gap.x;
    node.spacingY = gap.y;
    node.padding1X = p1.x;
    node.padding1Y = p1.y;
    node.padding2X = p2.x;
    node.padding2Y = p2.y;
  } else if (kind === 'keyhint') {
    const f501 = readVarint(keyHintCfg, 501, undefined);
    const f502 = readVarint(keyHintCfg, 502, undefined);
    if (f501 !== undefined) {
      giaRaw.keyHintField501 = f501;
      node.keyboardKeyCode = f501;
    }
    if (f502 !== undefined) {
      giaRaw.keyHintField502 = f502;
      node.controllerKeyCode = f502;
    }
  } else if (kind === 'animation') {
    if (effectSlot && effectSlot.length > 0) {
      const asText = effectSlot.toString('utf8');
      if (/^\d+$/.test(asText)) {
        node.animationId = asText;
        giaRaw.effectSlot = asText;
      } else {
        const ef = tryParseProtobuf(effectSlot);
        if (ef && ef.length > 0) {
          giaRaw.effectConfigBase64 = effectSlot.toString('base64');
          const animId = readUint32(ef, 501, undefined);
          const playSfx = readVarint(ef, 502, 0);
          const layer = readUint32(ef, 503, 0);
          node.animationId = animId !== undefined ? String(animId) : '';
          node.playSoundEffect = playSfx === 1;
          node.layer = decodeAnimationLayer(layer);
          giaRaw.effectSlot = node.animationId;
        } else {
          node.animationId = asText;
          giaRaw.effectSlot = asText;
        }
      }
    } else {
      node.animationId = '';
      giaRaw.effectSlot = '';
    }
    if (effectOuter && effectOuter.length > 0) {
      giaRaw.effectOuterBase64 = effectOuter.toString('base64');
    }
  } else if (kind === 'fullscreen') {
    node.animationId = fullscreenSlot ?? '';
    giaRaw.fullscreenEffectSlot = fullscreenSlot ?? '';
  }

  if (Object.keys(giaRaw).length > 0) {
    node.giaRaw = giaRaw;
  }

  return node;
}

export const SIMULATOR_SUPPORTED_VAR_TYPES = new Set([
  'Int', 'Float', 'String', 'Bool', 'Vector3',
  'Entity', 'Guid', 'PrefabId', 'ConfigId', 'Faction',
  'IntList', 'FloatList', 'StringList', 'BoolList', 'Vector3List',
  'EntityList', 'GuidList', 'PrefabIdList', 'ConfigIdList', 'FactionList',
  'Dict', 'Struct', 'StructList',
]);

export const SIMULATOR_SIGNAL_TYPES = new Set([
  'Int', 'Float', 'Bool', 'String', 'Vector3',
  'Entity', 'Guid', 'ConfigId', 'PrefabId',
  'IntList', 'FloatList', 'BoolList', 'StringList', 'Vector3List',
  'EntityList', 'GuidList', 'ConfigIdList', 'PrefabIdList',
]);

const SIMULATOR_DICT_KEY_TYPES = new Set([
  'Entity', 'Guid', 'Int', 'String', 'Faction', 'PrefabId', 'ConfigId',
]);

const SIMULATOR_DECLARABLE_SIMPLE_TYPES = new Set([
  'Int', 'Float', 'String', 'Bool', 'Vector3',
  'Entity', 'Guid', 'PrefabId', 'ConfigId', 'Faction',
  'IntList', 'FloatList', 'StringList', 'BoolList', 'Vector3List',
  'EntityList', 'GuidList', 'PrefabIdList', 'ConfigIdList', 'FactionList',
]);

const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;
const MAX_SIM_STRING_BYTES = 1000;
const MAX_SIM_LIST_LENGTH = 1000;
const MAX_SIM_PLAYERS = 16;

function clampInt32(n) {
  const v = Number.isFinite(Number(n)) ? Math.trunc(Number(n)) : 0;
  return Math.max(INT32_MIN, Math.min(INT32_MAX, v));
}

function clampNonNegativeId(n) {
  const v = Number.isFinite(Number(n)) ? Math.trunc(Number(n)) : 0;
  if (!Number.isSafeInteger(v) || v < 0) return 0;
  return v;
}

function truncateUtf8Bytes(str, maxBytes = MAX_SIM_STRING_BYTES) {
  const s = String(str ?? '');
  if (Buffer.byteLength(s, 'utf8') <= maxBytes) return s;
  let end = s.length;
  while (end > 0 && Buffer.byteLength(s.slice(0, end), 'utf8') > maxBytes) {
    end -= Math.max(1, Math.floor((Buffer.byteLength(s.slice(0, end), 'utf8') - maxBytes) / 3));
  }
  return s.slice(0, end);
}

function isReservedPlayerVarName(name) {
  if (/^2_mirror_\d+$/.test(name)) return 'mirror';
  const m = /^([1-9]\d*)_chip_\d+$/.exec(name);
  if (m && Number(m[1]) <= 10) return 'save';
  return null;
}

export function normalizeSimulatorVarType(varTypeName) {
  if (!varTypeName || typeof varTypeName !== 'string') return null;
  if (varTypeName === 'GUID') return 'Guid';
  if (varTypeName === 'GUIDList') return 'GuidList';
  if (SIMULATOR_SUPPORTED_VAR_TYPES.has(varTypeName)) return varTypeName;
  return null;
}

function coerceServerLogicValue(varTypeName, rawDefault) {
  const normalized = normalizeSimulatorVarType(varTypeName) || varTypeName;
  switch (normalized) {
    case 'Bool':
      return typeof rawDefault === 'boolean' ? rawDefault : Boolean(rawDefault);
    case 'Int':
      return clampInt32(rawDefault);
    case 'Guid':
    case 'Entity':
    case 'PrefabId':
    case 'ConfigId':
    case 'Faction':
      return clampNonNegativeId(rawDefault);
    case 'Float':
      return Number.isFinite(Number(rawDefault)) ? Number(rawDefault) : 0;
    case 'String':
      return rawDefault === null || rawDefault === undefined ? '' : truncateUtf8Bytes(String(rawDefault));
    case 'Vector3':
      if (rawDefault && typeof rawDefault === 'object' && ('x' in rawDefault || 'y' in rawDefault || 'z' in rawDefault)) {
        return {
          x: Number(rawDefault.x) || 0,
          y: Number(rawDefault.y) || 0,
          z: Number(rawDefault.z) || 0,
        };
      }
      return { x: 0, y: 0, z: 0 };
    case 'IntList':
      return Array.isArray(rawDefault) ? rawDefault.slice(0, MAX_SIM_LIST_LENGTH).map(clampInt32) : [];
    case 'FloatList':
      return Array.isArray(rawDefault)
        ? rawDefault.slice(0, MAX_SIM_LIST_LENGTH).map(v => (Number.isFinite(Number(v)) ? Number(v) : 0))
        : [];
    case 'StringList':
      return Array.isArray(rawDefault)
        ? rawDefault.slice(0, MAX_SIM_LIST_LENGTH).map(v => truncateUtf8Bytes(v))
        : [];
    case 'BoolList':
      return Array.isArray(rawDefault) ? rawDefault.slice(0, MAX_SIM_LIST_LENGTH).map(Boolean) : [];
    case 'Vector3List':
      return Array.isArray(rawDefault)
        ? rawDefault.slice(0, MAX_SIM_LIST_LENGTH).map(v => coerceServerLogicValue('Vector3', v))
        : [];
    case 'EntityList':
    case 'GuidList':
    case 'PrefabIdList':
    case 'ConfigIdList':
    case 'FactionList':
      return Array.isArray(rawDefault) ? rawDefault.slice(0, MAX_SIM_LIST_LENGTH).map(clampNonNegativeId) : [];
    case 'StructList':
      return Array.isArray(rawDefault) ? rawDefault.slice(0, MAX_SIM_LIST_LENGTH) : [];
    case 'Dict':
    case 'Struct':
      return rawDefault && typeof rawDefault === 'object' && !Array.isArray(rawDefault) ? rawDefault : {};
    default:
      if (typeof rawDefault === 'boolean' || typeof rawDefault === 'number' || typeof rawDefault === 'string') {
        return rawDefault;
      }
      return 0;
  }
}

function scanLuaServerInteractions(scripts = []) {
  const varScopesByName = new Map(); // name -> Set<'Level' | 'PlayerSelf'>
  const sentSignals = new Set();
  const listenedSignals = new Set();
  const saveTemplateIndices = new Set();
  let usesMirrorCenter = false;
  let maxSeatIndex = 0;

  const addVarScope = (name, scope) => {
    if (!name) return;
    if (!varScopesByName.has(name)) varScopesByName.set(name, new Set());
    varScopesByName.get(name).add(scope);
    const chipMatch = /^([1-9]\d*)_chip_\d+$/.exec(name);
    if (chipMatch && Number(chipMatch[1]) <= 10) {
      saveTemplateIndices.add(Number(chipMatch[1]));
    }
    if (/^2_mirror_\d+$/.test(name)) {
      usesMirrorCenter = true;
    }
  };

  for (const sc of scripts || []) {
    const src = typeof sc?.source === 'string' ? sc.source : '';
    if (!src) continue;
    const stripped = src
      .replace(/--\[(=*)\[[\s\S]*?\]\1\]/g, ' ')
      .replace(/--[^\r\n]*/g, ' ');

    // game.GetGlobalCustomVariableValue / GetCustomVariable / RegisterCustomVariableChangedHandler
    const cvRe = /\b(?:GetGlobalCustomVariableValue|GetCustomVariable|RegisterCustomVariableChangedHandler)\s*\(\s*(?:Enum\.CustomVariableEntityType\.)?(Level|PlayerSelf|AvatarSelf|Player(?:1[0-6]|[1-9])|Avatar(?:1[0-6]|[1-9]))\s*,\s*["']([^"']+)["']/g;
    let m;
    while ((m = cvRe.exec(stripped)) !== null) {
      const rawEnt = m[1];
      const seatMatch = /^(?:Player|Avatar)(\d+)$/.exec(rawEnt);
      if (seatMatch) {
        const seat = Number(seatMatch[1]);
        if (seat >= 1 && seat <= MAX_SIM_PLAYERS) maxSeatIndex = Math.max(maxSeatIndex, seat);
      }
      const ent = rawEnt === 'Level' ? 'Level' : 'PlayerSelf';
      addVarScope(m[2], ent);
    }

    // Also detect explicit PlayerN / AvatarN references (1..16) for playerCount inference
    const seatRe = /\b(?:Player|Avatar)(1[0-6]|[2-9])\b/g;
    while ((m = seatRe.exec(stripped)) !== null) {
      const seat = Number(m[1]);
      if (seat >= 2 && seat <= MAX_SIM_PLAYERS) {
        maxSeatIndex = Math.max(maxSeatIndex, seat);
      }
    }

    // game.SendSignal("sigName", ...) / SendClientScriptSignal / serverSend
    const sendRe = /\b(?:SendSignal|SendClientScriptSignal|SendServerSignal|serverSend)\s*\(\s*["']([^"']+)["']/g;
    while ((m = sendRe.exec(stripped)) !== null) {
      if (m[1]) sentSignals.add(m[1]);
    }

    // game.RegisterServerSignalHandler("sigName", ...) / AddServerSignalListener / ListenServerSignal
    const listenRe = /\b(?:RegisterServerSignalHandler|AddServerSignalListener|ListenServerSignal|AddClientScriptSignalListener)\s*\(\s*["']([^"']+)["']/g;
    while ((m = listenRe.exec(stripped)) !== null) {
      if (m[1]) listenedSignals.add(m[1]);
    }
  }

  return {
    varScopesByName,
    sentSignals,
    listenedSignals,
    saveTemplateIndices,
    usesMirrorCenter,
    maxSeatIndex,
  };
}

function sanitizeSignalParamName(rawName, idx, usedNames) {
  let candidate = String(rawName || '').trim();
  if (!candidate || /^\d+$/.test(candidate)) {
    candidate = `param_${idx + 1}`;
  }
  let finalName = candidate;
  let suffix = 2;
  while (usedNames.has(finalName)) {
    finalName = `${candidate}_${suffix++}`;
  }
  usedNames.add(finalName);
  return finalName;
}

/**
 * Convert .gil read-only server context (f4/f5 custom variables + f10 signals + f11 level settings)
 * and Lua script server interactions into an upstream beyond-simulator 1.1.0 (1.0.x compatible)
 * `serverLogic` object (`version: 1`, with `playerCount`, `signalSchemas`, `variables`, `mirrorCenter`, and `rules`).
 */
export function buildServerLogicFromGilContext(readonlyContext, scripts = [], options = {}) {
  const { playerCount: explicitPlayerCount = null } = options || {};
  const rules = [];
  const luaHints = scanLuaServerInteractions(scripts);
  const levelActions = [];
  const playerActions = [];
  const seenLevel = new Set();
  const seenPlayer = new Set();

  const variableDefs = [];
  const seenDefKeys = new Set();
  const detectedSaveTemplates = new Set(luaHints.saveTemplateIndices);
  let detectedMirrorCenter = luaHints.usesMirrorCenter;

  const pushVarDef = (entityType, name, simType, defaultValue, extra = null) => {
    if (!name || (entityType !== 'Level' && entityType !== 'PlayerSelf')) return false;
    if (entityType === 'PlayerSelf') {
      const reserved = isReservedPlayerVarName(name);
      if (reserved === 'save') {
        const m = /^([1-9]\d*)_chip_\d+$/.exec(name);
        if (m) detectedSaveTemplates.add(Number(m[1]));
        return false;
      }
      if (reserved === 'mirror') {
        detectedMirrorCenter = true;
        return false;
      }
    }
    const key = `${entityType}.${name}`;
    if (seenDefKeys.has(key)) return true;

    if (SIMULATOR_DECLARABLE_SIMPLE_TYPES.has(simType)) {
      seenDefKeys.add(key);
      variableDefs.push({
        entityType,
        name,
        type: simType,
        default: defaultValue,
      });
      return true;
    }

    if (simType === 'Dict' && extra?.dictKeyType && extra?.dictValueType) {
      const kType = normalizeSimulatorVarType(extra.dictKeyType);
      const vType = normalizeSimulatorVarType(extra.dictValueType);
      if (
        kType && SIMULATOR_DICT_KEY_TYPES.has(kType)
        && vType && SIMULATOR_DECLARABLE_SIMPLE_TYPES.has(vType)
      ) {
        seenDefKeys.add(key);
        variableDefs.push({
          entityType,
          name,
          type: 'Dict',
          keyType: kType,
          valueType: vType,
          default: {},
        });
        return true;
      }
    }
    return false;
  };

  const cvSummary = readonlyContext?.customVariables?.summary || [];
  for (const cv of cvSummary) {
    if (!cv || !cv.name) continue;
    const owners = Array.isArray(cv.owners) ? cv.owners : [];
    const firstDefault = owners.find(o => o.defaultValue !== null && o.defaultValue !== undefined)?.defaultValue ?? null;
    const value = coerceServerLogicValue(cv.varTypeName, firstDefault);
    const luaScopes = luaHints.varScopesByName.get(cv.name);
    const hasPlayerOwner = owners.some(o => /玩家|player|角色|avatar/i.test(String(o.ownerName || '')));

    const targetScopes = new Set();
    if (luaScopes && luaScopes.size > 0) {
      for (const s of luaScopes) targetScopes.add(s);
    } else if (hasPlayerOwner) {
      targetScopes.add('PlayerSelf');
    } else {
      targetScopes.add('Level');
    }

    const simVarType = normalizeSimulatorVarType(cv.varTypeName);

    if (targetScopes.has('Level') && !seenLevel.has(cv.name)) {
      seenLevel.add(cv.name);
      pushVarDef('Level', cv.name, simVarType, value, cv);
      levelActions.push({
        kind: 'setCustomVariable',
        entityType: 'Level',
        name: cv.name,
        value,
        ...(simVarType ? { variableType: simVarType } : {}),
      });
    }
    if (targetScopes.has('PlayerSelf') && !seenPlayer.has(cv.name)) {
      seenPlayer.add(cv.name);
      const reserved = isReservedPlayerVarName(cv.name);
      pushVarDef('PlayerSelf', cv.name, simVarType, value, cv);
      if (!reserved) {
        playerActions.push({
          kind: 'setCustomVariable',
          entityType: 'PlayerSelf',
          name: cv.name,
          value,
          ...(simVarType ? { variableType: simVarType } : {}),
        });
      }
    }
  }

  // Also ensure any variable referenced by Lua GetCustomVariable that wasn't found in f4/f5 gets a safe default
  for (const [varName, scopes] of luaHints.varScopesByName.entries()) {
    if (scopes.has('Level') && !seenLevel.has(varName)) {
      seenLevel.add(varName);
      pushVarDef('Level', varName, 'Int', 0);
      levelActions.push({
        kind: 'setCustomVariable',
        entityType: 'Level',
        name: varName,
        value: 0,
      });
    }
    if (scopes.has('PlayerSelf') && !seenPlayer.has(varName)) {
      seenPlayer.add(varName);
      const reserved = isReservedPlayerVarName(varName);
      pushVarDef('PlayerSelf', varName, 'Int', 0);
      if (!reserved) {
        playerActions.push({
          kind: 'setCustomVariable',
          entityType: 'PlayerSelf',
          name: varName,
          value: 0,
        });
      }
    }
  }

  if (levelActions.length > 0) {
    rules.push({
      id: 'gil-init-level',
      enabled: true,
      event: 'entityCreated',
      entityType: 'Level',
      actions: levelActions,
    });
  }
  if (playerActions.length > 0) {
    rules.push({
      id: 'gil-init-player',
      enabled: true,
      event: 'entityCreated',
      entityType: 'PlayerSelf',
      actions: playerActions,
    });
  }

  // Build upstream 1.0.x signalSchemas from f10 signal registry + disabled-by-default signal listener stubs
  const signalSchemas = [];
  const signalSchemaByName = new Map();
  const signalMap = new Map();
  for (const sig of readonlyContext?.signals?.entries || []) {
    if (!sig?.name || signalMap.has(sig.name)) continue;
    const rawParams = Array.isArray(sig.params) ? sig.params : [];
    signalMap.set(sig.name, rawParams);

    const usedParamNames = new Set();
    const typedParams = [];
    let allParamsValid = true;
    for (let i = 0; i < rawParams.length; i++) {
      const p = rawParams[i];
      const normType = normalizeSimulatorVarType(p?.varTypeName);
      if (!normType || !SIMULATOR_SIGNAL_TYPES.has(normType)) {
        allParamsValid = false;
        break;
      }
      typedParams.push({
        name: sanitizeSignalParamName(p?.name, i, usedParamNames),
        type: normType,
      });
    }
    if (allParamsValid) {
      const schemaEntry = { name: sig.name, params: typedParams };
      signalSchemas.push(schemaEntry);
      signalSchemaByName.set(sig.name, schemaEntry);
    }
  }
  for (const sigName of luaHints.sentSignals) {
    if (sigName && !signalMap.has(sigName)) {
      signalMap.set(sigName, []);
    }
  }

  let sigIdx = 1;
  for (const [sigName, params] of signalMap.entries()) {
    const schema = signalSchemaByName.get(sigName);
    rules.push({
      id: `gil-signal-${sigIdx++}`,
      enabled: false,
      event: 'signal',
      entityType: 'PlayerSelf',
      signalName: sigName,
      actions: [
        {
          kind: 'sendClientScriptSignal',
          target: 'PlayerSelf',
          signalName: sigName,
          params: schema
            ? schema.params.map(p => ({ fromSignalParam: p.name }))
            : (params || []).map((_, idx) => ({ fromSignalParam: idx })),
        },
      ],
    });
  }

  // Scaffold minimal valid saveStructs + saveTemplates if Lua or .gil references N_chip_1
  const saveStructs = [];
  const saveTemplates = [];
  if (detectedSaveTemplates.size > 0) {
    const sortedIndices = [...detectedSaveTemplates].filter(n => n >= 1 && n <= 10).sort((a, b) => a - b);
    if (sortedIndices.length > 0) {
      saveStructs.push({
        name: 'GilSaveRow',
        fields: [{ name: 'Value', type: 'Int', default: 0 }],
      });
      for (const tIdx of sortedIndices) {
        saveTemplates.push({
          index: tIdx,
          name: `局内存档_${tIdx}`,
          entries: [{ index: 1, struct: 'GilSaveRow', maxRows: 1 }],
        });
      }
    }
  }

  // Infer playerCount (1..16) from explicit override > .gil f11 LevelSettings > Lua PlayerN/AvatarN
  let resolvedPlayerCount = null;
  if (Number.isInteger(explicitPlayerCount) && explicitPlayerCount >= 1 && explicitPlayerCount <= MAX_SIM_PLAYERS) {
    resolvedPlayerCount = explicitPlayerCount;
  } else {
    const f11Count = readonlyContext?.levelSettings?.playerCount;
    const candidates = [f11Count, luaHints.maxSeatIndex].filter(
      n => Number.isInteger(n) && n >= 1 && n <= MAX_SIM_PLAYERS
    );
    if (candidates.length > 0) {
      resolvedPlayerCount = Math.max(...candidates);
    }
  }

  const variables = (variableDefs.length > 0 || saveTemplates.length > 0)
    ? {
      version: 1,
      ...(saveStructs.length > 0 ? { saveStructs } : {}),
      defs: variableDefs,
      saveTemplates,
      activeTemplateIndex: saveTemplates.length > 0 ? saveTemplates[0].index : 0,
      saveSlot: 1,
    }
    : undefined;

  const mirrorCenter = detectedMirrorCenter
    ? {
      players: [{ credential: 'A', nickname: 'Player1', seat: 1 }],
      templates: [],
      activeTemplateId: 0,
      notificationTemplates: [],
      notifications: [],
    }
    : undefined;

  return {
    version: 1,
    enabled: true,
    ...(resolvedPlayerCount !== null ? { playerCount: resolvedPlayerCount } : {}),
    ...(signalSchemas.length > 0 ? { signalSchemas } : {}),
    ...(variables ? { variables } : {}),
    ...(mirrorCenter ? { mirrorCenter } : {}),
    rules,
  };
}

const SIM_COMPAT_MARKER_INLINE = ' --[[qxqy-sim-compat]]';
const ALIGN_ENUM_BY_FIELD = Object.freeze({
  horizontalAlignment: {
    0: 'Enum.TextHorizontalAlignment.Left',
    1: 'Enum.TextHorizontalAlignment.Middle',
    2: 'Enum.TextHorizontalAlignment.Right',
  },
  verticalAlignment: {
    0: 'Enum.TextVerticalAlignment.Top',
    1: 'Enum.TextVerticalAlignment.Middle',
    2: 'Enum.TextVerticalAlignment.Bottom',
  },
});

function matchLuaLongBracket(src, idx) {
  if (src[idx] !== '[') return -1;
  let eq = 0;
  let j = idx + 1;
  while (src[j] === '=') { eq++; j++; }
  if (src[j] !== '[') return -1;
  const close = `]${'='.repeat(eq)}]`;
  const end = src.indexOf(close, j + 1);
  return end === -1 ? src.length : end + close.length;
}

function skipLuaStringOrComment(src, idx) {
  const ch = src[idx];
  if (ch === "'" || ch === '"') {
    let j = idx + 1;
    while (j < src.length) {
      if (src[j] === '\\') { j += 2; continue; }
      if (src[j] === ch) return j + 1;
      j++;
    }
    return src.length;
  }
  if (ch === '-' && src[idx + 1] === '-') {
    const longEnd = matchLuaLongBracket(src, idx + 2);
    if (longEnd !== -1) return longEnd;
    const nl = src.indexOf('\n', idx + 2);
    return nl === -1 ? src.length : nl;
  }
  if (ch === '[') {
    const longEnd = matchLuaLongBracket(src, idx);
    if (longEnd !== -1) return longEnd;
  }
  return -1;
}

function findLuaLhsStart(src, dotIdx) {
  let i = dotIdx - 1;
  while (i >= 0 && (src[i] === ' ' || src[i] === '\t')) i--;
  let depthParen = 0;
  let depthBracket = 0;
  while (i >= 0) {
    const ch = src[i];
    if (ch === ')') { depthParen++; i--; continue; }
    if (ch === '(') {
      if (depthParen > 0) { depthParen--; i--; continue; }
      break;
    }
    if (ch === ']') { depthBracket++; i--; continue; }
    if (ch === '[') {
      if (depthBracket > 0) { depthBracket--; i--; continue; }
      break;
    }
    if (depthParen > 0 || depthBracket > 0) { i--; continue; }
    if (/[A-Za-z0-9_.:]/.test(ch)) { i--; continue; }
    break;
  }
  const start = i + 1;
  const lhs = src.slice(start, dotIdx).trim();
  if (!lhs || !/^[A-Za-z_]/.test(lhs)) return -1;
  return start;
}

function findLuaRhsEnd(src, rhsStart) {
  let i = rhsStart;
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  while (i < src.length) {
    const skipped = skipLuaStringOrComment(src, i);
    if (skipped !== -1) {
      if (src[i] === '-' && src[i + 1] === '-' && depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
        break;
      }
      i = skipped;
      continue;
    }
    const ch = src[i];
    if (ch === '(') { depthParen++; i++; continue; }
    if (ch === ')') {
      if (depthParen === 0) break;
      depthParen--; i++; continue;
    }
    if (ch === '[') { depthBracket++; i++; continue; }
    if (ch === ']') {
      if (depthBracket === 0) break;
      depthBracket--; i++; continue;
    }
    if (ch === '{') { depthBrace++; i++; continue; }
    if (ch === '}') {
      if (depthBrace === 0) break;
      depthBrace--; i++; continue;
    }
    if (depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
      if (ch === ';' || ch === '\r' || ch === '\n') break;
      if (/[A-Za-z_]/.test(ch) && (i === rhsStart || !/[A-Za-z0-9_]/.test(src[i - 1]))) {
        const kw = src.slice(i).match(/^(end|else|elseif|until)(?![A-Za-z0-9_])/);
        if (kw) break;
      }
    }
    i++;
  }
  let end = i;
  while (end > rhsStart && (src[end - 1] === ' ' || src[end - 1] === '\t')) end--;
  return end;
}

/**
 * Apply lossless simulator-only Lua compatibility shims in .save.json copies:
 * 1) Wrap `<lhs>.imageType = <rhs>` statements (including inline `if ... then ... end`
 *    and semicolon-separated statements) with `pcall(function() ... end)--[[qxqy-sim-compat]]`
 *    so built-in primitive image IDs (100001..100006) don't crash on beyond-simulator's stricter
 *    `imageTypeAccess` guard.
 * 2) Convert numeric `<lhs>.horizontalAlignment = 0|1|2` and `<lhs>.verticalAlignment = 0|1|2`
 *    to `Enum.TextHorizontalAlignment.*` / `Enum.TextVerticalAlignment.*` with an inline marker
 *    so `scene.changed` never serializes `undefined` for alignment fields.
 * All edits carry `--[[qxqy-sim-compat...]]` markers and are losslessly stripped on write-back.
 */
export function applySimulatorLuaCompatShim(source) {
  if (!source || typeof source !== 'string') {
    return { source: source || '', count: 0 };
  }
  const hasImageType = source.includes('.imageType');
  const hasHAlign = source.includes('.horizontalAlignment');
  const hasVAlign = source.includes('.verticalAlignment');
  if (!hasImageType && !hasHAlign && !hasVAlign) {
    return { source, count: 0 };
  }

  let out = '';
  let lastEmit = 0;
  let count = 0;
  let i = 0;

  while (i < source.length) {
    const skipped = skipLuaStringOrComment(source, i);
    if (skipped !== -1) {
      i = skipped;
      continue;
    }

    if (source[i] === '.') {
      let prop = null;
      if (hasImageType && source.startsWith('.imageType', i) && !/[A-Za-z0-9_]/.test(source[i + 10] || '')) {
        prop = 'imageType';
      } else if (hasHAlign && source.startsWith('.horizontalAlignment', i) && !/[A-Za-z0-9_]/.test(source[i + 20] || '')) {
        prop = 'horizontalAlignment';
      } else if (hasVAlign && source.startsWith('.verticalAlignment', i) && !/[A-Za-z0-9_]/.test(source[i + 18] || '')) {
        prop = 'verticalAlignment';
      }

      if (prop) {
        const afterProp = i + 1 + prop.length;
        let eqIdx = afterProp;
        while (eqIdx < source.length && (source[eqIdx] === ' ' || source[eqIdx] === '\t')) eqIdx++;

        if (source[eqIdx] === '=' && source[eqIdx + 1] !== '=') {
          const lhsStart = findLuaLhsStart(source, i);
          if (lhsStart >= lastEmit) {
            let rhsStart = eqIdx + 1;
            while (rhsStart < source.length && (source[rhsStart] === ' ' || source[rhsStart] === '\t')) rhsStart++;
            const rhsEnd = findLuaRhsEnd(source, rhsStart);
            const rhsText = source.slice(rhsStart, rhsEnd).trim();

            if (prop === 'imageType' && rhsText) {
              // Skip if already wrapped in `pcall(function() ... end)`
              const beforeLhs = source.slice(Math.max(lastEmit, lhsStart - 32), lhsStart);
              const afterRhs = source.slice(rhsEnd, Math.min(source.length, rhsEnd + 36));
              const alreadyWrapped = /pcall\s*\(\s*function\s*\(\s*\)\s*$/.test(beforeLhs)
                && /^\s*end\s*\)/.test(afterRhs);
              if (!alreadyWrapped) {
                const origStmt = source.slice(lhsStart, rhsEnd);
                out += source.slice(lastEmit, lhsStart);
                out += `pcall(function() ${origStmt} end)${SIM_COMPAT_MARKER_INLINE}`;
                lastEmit = rhsEnd;
                i = rhsEnd;
                count++;
                continue;
              }
            } else if ((prop === 'horizontalAlignment' || prop === 'verticalAlignment') && /^[012]$/.test(rhsText)) {
              const enumExpr = ALIGN_ENUM_BY_FIELD[prop][Number(rhsText)];
              if (enumExpr) {
                out += source.slice(lastEmit, rhsStart);
                out += `${enumExpr}--[[qxqy-sim-compat:${rhsText}]]`;
                lastEmit = rhsEnd;
                i = rhsEnd;
                count++;
                continue;
              }
            }
          }
        }
      }
    }

    i++;
  }

  if (count === 0) return { source, count: 0 };
  out += source.slice(lastEmit);
  return { source: out, count };
}

/**
 * Losslessly reverse `applySimulatorLuaCompatShim` when writing scripts back to .gil.
 */
export function stripSimulatorLuaCompatShim(source) {
  if (!source || typeof source !== 'string' || !source.includes('qxqy-sim-compat')) {
    return source || '';
  }
  let res = source.replace(
    /pcall\(function\(\) ([^\r\n]*?\.imageType\s*=[^\r\n]*?) end\) ?--\[\[qxqy-sim-compat\]\]/g,
    '$1'
  );
  res = res.replace(
    /Enum\.Text(?:Horizontal|Vertical)Alignment\.(?:Left|Middle|Right|Top|Bottom)--\[\[qxqy-sim-compat:([012])\]\]/g,
    '$1'
  );
  return res;
}

/**
 * Convert a parsed (or raw Buffer) .gia package into an upstream-compatible
 * qxqy-simulator-save v4 JSON object.
 */
export function convertGiaToSimulatorSave(giaInput, options = {}) {
  const {
    projectName = null,
    luaPathPrefix = '',
    serverLogic = null,
    scriptSync = null,
    applySimulatorCompatShim = true,
    forceShowCursor = true,
  } = options;

  const pkg = Buffer.isBuffer(giaInput) || giaInput instanceof Uint8Array
    ? parseGiaUiPackage(giaInput)
    : giaInput;

  let nodeSeq = 1;
  const nextNodeId = () => `node-${nodeSeq++}`;
  const idByGuid = new Map();
  const widgetById = new Map();
  for (const [wid, unit] of pkg.widgetUnitsById.entries()) {
    if (unit.widget) widgetById.set(wid, unit.widget);
  }

  function buildTree(guid, opts = {}, visited = new Set()) {
    if (visited.has(guid)) return null;
    const w = widgetById.get(guid);
    if (!w) return null;
    visited.add(guid);

    const node = decodeWidgetToAuthoringNode(w, idByGuid, nextNodeId, opts);
    if (forceShowCursor && node.kind === 'container') {
      node.showCursor = true;
    }

    // Note: upstream beyond-simulator reverses children order when exporting .gia,
    // so we reverse f503 children here so re-exporting restores the exact original .gil order!
    let childGuids = [];
    if (w.isServerContainer) {
      if (w.rootChildRef !== null && widgetById.has(w.rootChildRef)) {
        childGuids = [w.rootChildRef];
      }
    } else {
      childGuids = [...w.children].reverse();
    }

    for (const cid of childGuids) {
      const childNode = buildTree(cid, {}, visited);
      if (childNode) node.children.push(childNode);
    }

    // Resolve button 4-state child GUIDs -> Authoring IDs
    if (node._rawButtonChildGuids) {
      const bg = node._rawButtonChildGuids;
      node.defaultChildId = bg.defaultChild ? (idByGuid.get(bg.defaultChild) || null) : null;
      node.hoverChildId = bg.hoverChild ? (idByGuid.get(bg.hoverChild) || null) : null;
      node.pressedChildId = bg.pressedChild ? (idByGuid.get(bg.pressedChild) || null) : null;
      node.unavailableChildId = bg.disabledChild ? (idByGuid.get(bg.disabledChild) || null) : null;
      delete node._rawButtonChildGuids;
    }

    return node;
  }

  // 1. Build server-control-template asset (merge additional selected server containers under one root container)
  let serverRoot;
  let hasServerUi = false;
  if (pkg.serverContainers.length > 0) {
    hasServerUi = true;
    serverRoot = buildTree(pkg.serverContainers[0].widget.id);
    const extraNodes = [];
    for (let i = 1; i < pkg.serverContainers.length; i++) {
      const extraSc = pkg.serverContainers[i];
      const extraNode = buildTree(extraSc.widget.id);
      if (extraNode) {
        // Upstream server asset root cannot nest another 'server-container', wrap as 'container'
        extraNode.kind = 'container';
        extraNode.isolateNavigation = false;
        extraNode.disableKeyEventPassthrough = false;
        extraNode.disableCursorEventPassthrough = false;
        extraNode.showCursor = Boolean(forceShowCursor);
        extraNodes.push(extraNode);
      }
    }
    if (extraNodes.length > 0 && serverRoot) {
      // Upstream beyond-simulator Va() only instantiates the first 'container' child under serverRoot.
      // Wrap existing children and all extra containers under a single full-screen container so none are dropped.
      const wrapperNode = {
        id: nextNodeId(),
        kind: 'container',
        name: '合并容器',
        visible: true,
        active: true,
        syncAllDevices: true,
        canControllerFocus: false,
        isolateNavigation: false,
        disableKeyEventPassthrough: false,
        disableCursorEventPassthrough: false,
        showCursor: Boolean(forceShowCursor),
        transformByPlatform: defaultTransformByPlatform(true),
        children: [...(serverRoot.children || []), ...extraNodes],
      };
      serverRoot.children = [wrapperNode];
    }
  } else {
    serverRoot = {
      id: nextNodeId(),
      kind: 'server-container',
      name: '客户端控件容器',
      visible: true,
      active: true,
      syncAllDevices: true,
      canControllerFocus: false,
      transformByPlatform: defaultTransformByPlatform(true),
      children: [],
    };
  }

  // 2. Build client-control-template asset (synthetic root whose direct children are templates)
  const clientTemplateNodes = [];
  let nextTplIdx = 1;
  const assignedTplIdx = new Set();
  const allocUniqueTplIdx = preferred => {
    if (Number.isSafeInteger(preferred) && preferred > 0 && !assignedTplIdx.has(preferred)) {
      assignedTplIdx.add(preferred);
      return preferred;
    }
    while (assignedTplIdx.has(nextTplIdx)) nextTplIdx++;
    const chosen = nextTplIdx++;
    assignedTplIdx.add(chosen);
    return chosen;
  };

  for (const tplUnit of pkg.clientTemplates) {
    const tplNode = buildTree(tplUnit.widget.id, {
      isClientTemplateRoot: true,
    });
    if (tplNode) clientTemplateNodes.push(tplNode);
  }

  // Ensure every node inside client-control-template has a globally unique positive giaInfoIndex
  // (upstream beyond-simulator enforces uniqueness across all client templates and descendants)
  const assignClientIndices = node => {
    node.giaInfoIndex = allocUniqueTplIdx(node.giaInfoIndex);
    for (const c of node.children || []) assignClientIndices(c);
  };
  for (const t of clientTemplateNodes) assignClientIndices(t);

  const clientSyntheticRoot = {
    id: nextNodeId(),
    kind: 'server-container',
    name: '客户端控件模板列表',
    visible: true,
    active: true,
    syncAllDevices: true,
    canControllerFocus: false,
    transformByPlatform: defaultTransformByPlatform(true),
    children: clientTemplateNodes,
  };

  // 2.5 Resolve cross-template references:
  // Upstream 1.0.x stores native template GUID decimal string in reference.referencedPrefabId
  // (so Lua `ref.referencedPrefabIndex` resolves directly), and Authoring ID in grid.itemPrefabId.
  const resolveCrossTemplateRefs = node => {
    if (!node) return;
    if (node._rawReferencedTemplateGuid !== undefined) {
      const guidStr = String(node._rawReferencedTemplateGuid);
      if (!node.referencedPrefabId) {
        node.referencedPrefabId = guidStr;
      }
      if (node.giaRaw && !node.giaRaw.templateRefSlotBase64 && !node.giaRaw.templateRefOuterBase64 && !node.giaRaw.templateRefSlot) {
        node.giaRaw.templateRefSlot = guidStr;
      }
      delete node._rawReferencedTemplateGuid;
    }
    if (node._rawGridItemTemplateGuid !== undefined) {
      const targetAuthorId = idByGuid.get(node._rawGridItemTemplateGuid);
      node.itemPrefabId = targetAuthorId || null;
      delete node._rawGridItemTemplateGuid;
    }
    for (const c of node.children || []) resolveCrossTemplateRefs(c);
  };
  resolveCrossTemplateRefs(serverRoot);
  resolveCrossTemplateRefs(clientSyntheticRoot);

  // 3. Map mounted scripts to Authoring controls & assets
  const serverNodeIds = new Set();
  const clientNodeIds = new Set();
  const collectIds = (node, set) => {
    if (!node) return;
    set.add(node.id);
    for (const c of node.children || []) collectIds(c, set);
  };
  collectIds(serverRoot, serverNodeIds);
  collectIds(clientSyntheticRoot, clientNodeIds);

  // Build map scriptId -> list of { controlId, controlAsset }
  const mountsByScriptId = new Map();
  for (const [wid, w] of widgetById.entries()) {
    const authorId = idByGuid.get(wid);
    if (!authorId) continue;
    const assetType = clientNodeIds.has(authorId)
      ? 'client-control-template'
      : (serverNodeIds.has(authorId) ? 'server-control-template' : '');
    for (const sid of w.mountedScriptIds || []) {
      if (!mountsByScriptId.has(sid)) mountsByScriptId.set(sid, []);
      mountsByScriptId.get(sid).push({ controlId: authorId, controlAsset: assetType });
    }
  }

  const normalizedPrefix = luaPathPrefix
    ? String(luaPathPrefix).replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/?$/, '/')
    : '';

  const scripts = [];
  let scriptSeq = 1;
  for (const sc of pkg.scripts || []) {
    const rel = normalizeRelLuaPath(sc.relPath || sc.displayName, scriptSeq);
    const savePath = `${normalizedPrefix}${rel}`;
    const rawSource = sc.source || '';
    const finalSource = applySimulatorCompatShim
      ? applySimulatorLuaCompatShim(rawSource).source
      : rawSource;
    const mountList = mountsByScriptId.get(sc.id) || [];
    if (mountList.length <= 1) {
      const primaryMount = mountList[0] || { controlId: '', controlAsset: '' };
      scripts.push({
        id: `script-${scriptSeq++}`,
        guid: sc.id || 0,
        path: savePath,
        source: finalSource,
        controlId: primaryMount.controlId,
        controlAsset: primaryMount.controlAsset,
      });
    } else {
      // Preserve every mount point when the same f50 script is attached to multiple controls
      for (let mi = 0; mi < mountList.length; mi++) {
        const m = mountList[mi];
        scripts.push({
          id: `script-${scriptSeq++}`,
          guid: sc.id || 0,
          path: savePath,
          source: finalSource,
          controlId: m.controlId,
          controlAsset: m.controlAsset,
        });
      }
    }
  }

  const resolvedName =
    projectName ||
    (hasServerUi ? serverRoot.name : (clientTemplateNodes[0]?.name || 'extracted-ui'));

  const gameVersion = pkg.gameVersion || DEFAULT_GIA_GAME_VERSION;
  const activeAssetType = hasServerUi ? 'server-control-template' : 'client-control-template';

  const resolvedServerLogic = serverLogic && typeof serverLogic === 'object'
    ? serverLogic
    : { version: 1, enabled: true, rules: [] };

  return {
    format: 'qxqy-simulator-save',
    version: 4,
    meta: {
      name: resolvedName,
    },
    activeAssetType,
    serverLogic: resolvedServerLogic,
    controlGuidChanges: [],
    ...(scriptSync ? { scriptSync } : {}),
    assets: {
      server: {
        version: 2,
        meta: {
          assetType: 'server-control-template',
          name: `${resolvedName}-服务端容器`,
          gameVersion,
        },
        root: serverRoot,
      },
      client: {
        version: 2,
        meta: {
          assetType: 'client-control-template',
          name: `${resolvedName}-客户端模板`,
          gameVersion,
          giaAssetIndexSchemaVersion: 1,
        },
        root: clientSyntheticRoot,
      },
      scripts,
    },
  };
}

/**
 * High-level one-shot extractor from a .gil file to a simulator-ready output directory.
 * By default generates ALL artifacts together:
 *   - <baseName>.gia            (100% lossless official standard .gia)
 *   - <baseName>.save.json      (directly openable in beyond-simulator)
 *   - gil-ui-bridge.json        (provenance + original bytes snapshot for in-place write-back)
 *   - lua/<relPath>             (extracted Lua source files matching .save.json script paths)
 */
export function extractGilUiBundle(gilInputPath, outputDir, options = {}) {
  const {
    unitIds = null,
    rootIds = null,
    names = null,
    types = null,
    all = false,
    includeReferencedTemplates = true,
    includeScripts = true,
    includeAllScripts = false,
    includeRequireClosure = true,
    includeServerLogic = true,
    playerCount = null,
    forceShowCursor = true,
    luaPathPrefix = '',
    scriptSync = null,
    writeGia = true,
    writeSave = true,
    writeBridge = true,
    writeLuaFiles = true,
    baseName = null,
    gameVersion = DEFAULT_GIA_GAME_VERSION,
  } = options;

  const absGil = resolve(gilInputPath);
  const absOut = resolve(outputDir);
  mkdirSync(absOut, { recursive: true });

  const gilBuf = readFileSync(absGil);
  const extracted = buildGiaFromGilUnits(gilBuf, {
    unitIds,
    rootIds,
    names,
    types,
    all,
    includeReferencedTemplates,
    includeScripts,
    includeAllScripts,
    includeRequireClosure,
    includeSnapshots: true,
    sourceGilPath: absGil,
    fileName: baseName,
    gameVersion,
  });

  let readonlyContext = null;
  let serverLogic = null;
  if (includeServerLogic) {
    try {
      readonlyContext = extractGilReadonlyContext(gilBuf);
      serverLogic = buildServerLogicFromGilContext(readonlyContext, extracted.scripts, { playerCount });
    } catch {
      serverLogic = { version: 1, enabled: true, rules: [] };
    }
  }

  const safeStem = String(
    baseName ||
    (extracted.selectedUnits.length === 1
      ? extracted.selectedUnits[0].name
      : `${extracted.bridgeManifest.sourceGil.levelName || basename(absGil, '.gil')}-ui`)
  )
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\.(gia|save\.json|json)$/i, '')
    .trim() || 'extracted-ui';

  let giaPath = null;
  if (writeGia) {
    giaPath = resolve(absOut, `${safeStem}.gia`);
    writeFileSync(giaPath, extracted.giaBuffer);
  }

  let savePath = null;
  let saveObject = null;
  if (writeSave) {
    saveObject = convertGiaToSimulatorSave(extracted.giaBuffer, {
      projectName: safeStem,
      luaPathPrefix,
      serverLogic,
      scriptSync,
      forceShowCursor,
    });
    savePath = resolve(absOut, `${safeStem}.save.json`);
    writeFileSync(savePath, JSON.stringify(saveObject, null, 2) + '\n', 'utf8');
  }

  const writtenLuaFiles = [];
  if (writeLuaFiles && extracted.scripts.length > 0) {
    const luaRoot = resolve(absOut, 'lua');
    mkdirSync(luaRoot, { recursive: true });
    for (const sc of extracted.scripts) {
      const safeRel = normalizeRelLuaPath(sc.relPath, writtenLuaFiles.length + 1);
      const target = resolve(luaRoot, safeRel);
      if (target !== luaRoot && !target.startsWith(luaRoot + sep)) {
        throw new Error(`Refusing to write Lua outside output dir: ${sc.relPath}`);
      }
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, sc.source || '', 'utf8');
      writtenLuaFiles.push({ id: sc.id, relPath: safeRel, outputPath: target });
    }
  }

  let bridgePath = null;
  if (writeBridge) {
    bridgePath = resolve(absOut, 'gil-ui-bridge.json');
    const enrichedBridge = {
      ...extracted.bridgeManifest,
      artifacts: {
        giaPath,
        savePath,
        luaDir: writtenLuaFiles.length > 0 ? resolve(absOut, 'lua') : null,
      },
    };
    writeFileSync(bridgePath, JSON.stringify(enrichedBridge, null, 2) + '\n', 'utf8');
  }

  const serverLogicRules = serverLogic?.rules || [];
  const serverLogicSummary = {
    enabled: Boolean(serverLogic?.enabled),
    playerCount: serverLogic?.playerCount ?? null,
    variableDefCount: serverLogic?.variables?.defs?.length || 0,
    signalSchemaCount: serverLogic?.signalSchemas?.length || 0,
    saveTemplateCount: serverLogic?.variables?.saveTemplates?.length || 0,
    hasMirrorCenter: Boolean(serverLogic?.mirrorCenter),
    ruleCount: serverLogicRules.length,
    entityCreatedRuleCount: serverLogicRules.filter(r => r.event === 'entityCreated').length,
    customVarInitCount: serverLogicRules
      .filter(r => r.event === 'entityCreated')
      .reduce((sum, r) => sum + (r.actions?.length || 0), 0),
    signalRuleCount: serverLogicRules.filter(r => r.event === 'signal').length,
  };

  return {
    outputDir: absOut,
    baseName: safeStem,
    giaPath,
    savePath,
    bridgePath,
    luaFiles: writtenLuaFiles,
    selectedUnits: extracted.selectedUnits,
    dependencyClosure: extracted.dependencyClosure,
    scriptClosure: extracted.scriptClosure,
    serverLogicSummary,
    readonlySummary: readonlyContext?.summary || null,
    stats: extracted.stats,
  };
}

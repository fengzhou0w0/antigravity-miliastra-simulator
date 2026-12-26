// SPDX-License-Identifier: GPL-3.0-or-later
// Unit & CLI tests for the standalone lib/gil-parser module.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CONTAINER_KIND,
  GIL_SCRIPT_GUID_MAX,
  GIL_SCRIPT_GUID_MIN,
  WIRE_TYPE,
  auditGilLuaReferences,
  auditLuaAgainstReadonlyContext,
  applySimulatorLuaCompatShim,
  buildBlankGil,
  buildGiaFromGilUnits,
  buildGuidRemapLedger,
  buildServerLogicFromGilContext,
  buildSimulatorBridgeManifest,
  calibrateLuaSourceGuids,
  catalogGilUiUnits,
  computeGilUiInjectDiff,
  convertGiaToSimulatorSave,
  createGilFromGia,
  encodeField,
  encodePackedVarints,
  exportGilReadonlyContext,
  extractGilLuaFiles,
  extractGilReadonlyContext,
  extractGilUiBundle,
  extractLuaRequireTargets,
  formatRawProtobuf,
  formatReadonlyContextLuaTemplate,
  injectGiaFileIntoGil,
  injectGiaIntoGil,
  inspectContainerHeader,
  loadLuaDirPatches,
  loadSimulatorSavePatches,
  parseGia,
  parseGiaUiPackage,
  parseGil,
  parseProtobuf,
  parseRawF9,
  patchGil,
  patchGilFile,
  readGenshinVersionInfo,
  resolveScriptRequireClosure,
  resolveUnitDependencyClosure,
  stripSimulatorLuaCompatShim,
  unwrapContainer,
  verifyInjectedGil,
  verifyPatchedGil,
  wrapContainer,
} from '../lib/gil-parser/index.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');

function buildSyntheticGil() {
  const luaMain = 'local M = {}\nfunction M.onInit()\n  print("hello gil")\nend\nreturn M\n';
  const luaHelper = 'return { version = 1 }\n';

  // f50 ClientScripts
  const scriptEntry1 = Buffer.concat([
    encodeField(1, WIRE_TYPE.VARINT, 1073741826),
    encodeField(2, WIRE_TYPE.LEN, 'main'),
    encodeField(3, WIRE_TYPE.LEN, 'src/main.lua'),
    encodeField(5, WIRE_TYPE.LEN, luaMain),
  ]);
  const scriptEntry2 = Buffer.concat([
    encodeField(1, WIRE_TYPE.VARINT, 1073741827),
    encodeField(2, WIRE_TYPE.LEN, 'helper'),
    encodeField(3, WIRE_TYPE.LEN, '../escape/helper.lua'),
    encodeField(5, WIRE_TYPE.LEN, luaHelper),
  ]);
  const f50Body = Buffer.concat([
    encodeField(1, WIRE_TYPE.LEN, scriptEntry1),
    encodeField(1, WIRE_TYPE.LEN, scriptEntry2),
    encodeField(2, WIRE_TYPE.VARINT, 1),
  ]);

  // f9 UIControlGroup (+500 editor schema)
  const rootWidget = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 1073741825),
    encodeField(503, WIRE_TYPE.LEN, encodePackedVarints([1073741846])),
    encodeField(
      505,
      WIRE_TYPE.LEN,
      encodeField(12, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.LEN, '默认布局'))
    ),
    encodeField(
      505,
      WIRE_TYPE.LEN,
      encodeField(503, WIRE_TYPE.LEN, encodeField(502, WIRE_TYPE.VARINT, 11))
    ),
  ]);

  const f74Mount = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 1),
    encodeField(502, WIRE_TYPE.LEN, encodeField(1, WIRE_TYPE.LEN, encodeField(1, WIRE_TYPE.VARINT, 1073741826))),
  ]);

  const childWidget = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 1073741846),
    encodeField(504, WIRE_TYPE.VARINT, 1073741825),
    encodeField(
      505,
      WIRE_TYPE.LEN,
      encodeField(12, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.LEN, '主界面容器'))
    ),
    encodeField(
      505,
      WIRE_TYPE.LEN,
      encodeField(503, WIRE_TYPE.LEN, encodeField(502, WIRE_TYPE.VARINT, 86))
    ),
    encodeField(
      505,
      WIRE_TYPE.LEN,
      encodeField(503, WIRE_TYPE.LEN, encodeField(502, WIRE_TYPE.VARINT, 82))
    ),
    encodeField(
      505,
      WIRE_TYPE.LEN,
      encodeField(503, WIRE_TYPE.LEN, encodeField(74, WIRE_TYPE.LEN, f74Mount))
    ),
  ]);

  const f9Body = Buffer.concat([
    encodeField(501, WIRE_TYPE.LEN, encodePackedVarints([1073741825])),
    encodeField(502, WIRE_TYPE.LEN, rootWidget),
    encodeField(502, WIRE_TYPE.LEN, childWidget),
  ]);

  const topBody = Buffer.concat([
    encodeField(1, WIRE_TYPE.VARINT, 1073741920),
    encodeField(2, WIRE_TYPE.LEN, '测试关卡'),
    encodeField(9, WIRE_TYPE.LEN, f9Body),
    encodeField(50, WIRE_TYPE.LEN, f50Body),
  ]);

  return {
    buffer: wrapContainer(topBody, { kind: CONTAINER_KIND.GIL }),
    luaMain,
    luaHelper,
  };
}

test('1. Container wrap/unwrap supports .gil (kind=2) and .gia (kind=3) and catches corruption', () => {
  const payload = encodeField(1, WIRE_TYPE.VARINT, 42);
  const gilBuf = wrapContainer(payload, { kind: CONTAINER_KIND.GIL });
  const giaBuf = wrapContainer(payload, { kind: CONTAINER_KIND.GIA });

  const gilHdr = inspectContainerHeader(gilBuf);
  assert.equal(gilHdr.kind, CONTAINER_KIND.GIL);
  assert.equal(gilHdr.kindName, 'gil');
  assert.equal(gilHdr.footerValid, true);
  assert.equal(gilHdr.declaredBodyLength, payload.length);

  const unwrappedGil = unwrapContainer(gilBuf, { expectedKind: CONTAINER_KIND.GIL });
  assert.deepEqual(unwrappedGil.body, payload);

  const parsedGia = parseGia(giaBuf);
  assert.equal(parsedGia.format, 'gia');
  assert.equal(parsedGia.sections.length, 1);
  assert.equal(parsedGia.sections[0].value, 42);

  // Kind mismatch rejected
  assert.throws(() => unwrapContainer(giaBuf, { expectedKind: CONTAINER_KIND.GIL }), /kind mismatch/i);

  // Corrupted footer rejected
  const badFooter = Buffer.from(gilBuf);
  badFooter[badFooter.length - 1] ^= 0xff;
  assert.throws(() => unwrapContainer(badFooter), /Footer magic mismatch/);

  // Corrupted declared body length rejected
  const badLen = Buffer.from(gilBuf);
  badLen.writeUInt32BE(999, 16);
  assert.throws(() => unwrapContainer(badLen), /body length mismatch/i);
});

test('2. parseGil extracts levelName, f50 scripts, f9 UI hierarchy, f74 mounts, and bridge manifest', () => {
  const { buffer, luaMain } = buildSyntheticGil();
  const parsed = parseGil(buffer);

  assert.equal(parsed.format, 'gil');
  assert.equal(parsed.stageId, 1073741920);
  assert.equal(parsed.levelName, '测试关卡');
  assert.equal(parsed.scripts.length, 2);
  assert.equal(parsed.scripts[0].id, 1073741826);
  assert.equal(parsed.scripts[0].relPath, 'src/main.lua');
  assert.equal(parsed.scripts[0].source, luaMain);
  // Path traversal segments like ".." are sanitized out
  assert.equal(parsed.scripts[1].relPath, 'escape/helper.lua');

  assert.deepEqual(parsed.ui.rootIds, [1073741825]);
  assert.equal(parsed.ui.widgets.length, 2);
  assert.equal(parsed.ui.mounts.length, 1);
  assert.deepEqual(parsed.ui.mounts[0], {
    widgetId: 1073741846,
    widgetName: '主界面容器',
    widgetPath: '默认布局 / 主界面容器',
    widgetKind: '客户端控件容器(rootHolder)',
    isTemplate: true,
    scriptId: 1073741826,
    scriptName: 'main',
    scriptRelPath: 'src/main.lua',
  });

  // Lossless protobuf roundtrip check
  const topFields = parseProtobuf(parsed.rawBody);
  assert.ok(Buffer.concat(topFields.map(f => f.raw)).equals(parsed.rawBody));

  // Bridge manifest check
  const manifest = buildSimulatorBridgeManifest(parsed);
  assert.equal(manifest.summary.scriptCount, 2);
  assert.equal(manifest.summary.mountCount, 1);
  assert.equal(manifest.controlsByGuid['1073741846'].hierarchyPath, '默认布局 / 主界面容器');

  // Raw dumper check
  const rawDump = formatRawProtobuf(parsed.rawBody, { maxDepth: 4, maxLines: 100 });
  assert.match(rawDump, /测试关卡/);
});

test('3. extractGilLuaFiles and CLI commands work end-to-end', () => {
  const { buffer, luaMain } = buildSyntheticGil();
  const tmp = mkdtempSync(join(tmpdir(), 'qxqy-gil-test-'));
  const gilPath = join(tmp, 'sample.gil');
  const outDir = join(tmp, 'extracted');
  writeFileSync(gilPath, buffer);

  try {
    const parsed = parseGil(buffer);
    const res = extractGilLuaFiles(parsed, outDir);
    assert.equal(res.written.length, 2);
    assert.equal(readFileSync(join(outDir, 'src', 'main.lua'), 'utf8'), luaMain);
    assert.ok(existsSync(join(outDir, 'escape', 'helper.lua')));
    assert.ok(existsSync(res.manifestPath));

    const cliPath = join(repoRoot, 'lib', 'gil-parser', 'cli.mjs');
    const verifyOut = JSON.parse(execFileSync(process.execPath, [cliPath, 'verify', gilPath], { encoding: 'utf8' }));
    assert.equal(verifyOut.ok, true);
    assert.equal(verifyOut.kind, 'gil');

    const inspectOut = JSON.parse(execFileSync(process.execPath, [cliPath, 'inspect', gilPath, '--json'], { encoding: 'utf8' }));
    assert.equal(inspectOut.levelName, '测试关卡');
    assert.equal(inspectOut.ui.mounts.length, 1);

    const manifestOut = JSON.parse(execFileSync(process.execPath, [cliPath, 'bridge-manifest', gilPath], { encoding: 'utf8' }));
    assert.equal(manifestOut.summary.mountCount, 1);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

function buildRichSyntheticGil(options = {}) {
  const { omitF50 = false } = options;
  const luaMain = 'local M = {}\nfunction M.onInit()\n  print("v1")\nend\nreturn M\n';
  const luaHelper = 'return { version = 1 }\n';

  // Script 1 has extra f7/f8 script variable fields + unknown f99 field that MUST stay byte-identical
  const script1VarF7 = encodeField(7, WIRE_TYPE.LEN, Buffer.from([0x08, 0x2a, 0x12, 0x03, 0x66, 0x6f, 0x6f]));
  const script1VarF8 = encodeField(8, WIRE_TYPE.LEN, Buffer.from([0x08, 0x01]));
  const script1UnknownF99 = encodeField(99, WIRE_TYPE.FIXED32, Buffer.from([0xde, 0xad, 0xbe, 0xef]));

  const scriptEntry1 = Buffer.concat([
    encodeField(1, WIRE_TYPE.VARINT, 1073741826),
    encodeField(2, WIRE_TYPE.LEN, 'main'),
    encodeField(3, WIRE_TYPE.LEN, 'src/main.lua'),
    encodeField(5, WIRE_TYPE.LEN, luaMain),
    script1VarF7,
    script1VarF8,
    script1UnknownF99,
  ]);
  const scriptEntry2 = Buffer.concat([
    encodeField(1, WIRE_TYPE.VARINT, 1073741827),
    encodeField(2, WIRE_TYPE.LEN, 'helper'),
    encodeField(3, WIRE_TYPE.LEN, 'src/utils/helper.lua'),
    encodeField(5, WIRE_TYPE.LEN, luaHelper),
  ]);
  const f50Body = Buffer.concat([
    encodeField(1, WIRE_TYPE.LEN, scriptEntry1),
    encodeField(1, WIRE_TYPE.LEN, scriptEntry2),
    encodeField(2, WIRE_TYPE.VARINT, 1),
  ]);

  const rootWidget = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 1073741825),
    encodeField(503, WIRE_TYPE.LEN, encodePackedVarints([1073741846, 1073741850])),
    encodeField(505, WIRE_TYPE.LEN, encodeField(12, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.LEN, '默认布局'))),
    encodeField(505, WIRE_TYPE.LEN, encodeField(503, WIRE_TYPE.LEN, encodeField(502, WIRE_TYPE.VARINT, 11))),
  ]);

  const f74Mount = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 1),
    encodeField(502, WIRE_TYPE.LEN, encodeField(1, WIRE_TYPE.LEN, encodeField(1, WIRE_TYPE.VARINT, 1073741826))),
  ]);

  const childWidget1 = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 1073741846),
    encodeField(504, WIRE_TYPE.VARINT, 1073741825),
    encodeField(505, WIRE_TYPE.LEN, encodeField(12, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.LEN, '主界面容器'))),
    encodeField(505, WIRE_TYPE.LEN, encodeField(503, WIRE_TYPE.LEN, encodeField(502, WIRE_TYPE.VARINT, 86))),
    encodeField(505, WIRE_TYPE.LEN, encodeField(503, WIRE_TYPE.LEN, encodeField(502, WIRE_TYPE.VARINT, 82))),
    encodeField(505, WIRE_TYPE.LEN, encodeField(503, WIRE_TYPE.LEN, encodeField(74, WIRE_TYPE.LEN, f74Mount))),
  ]);

  // Occupies 1073741850 to verify auto-GUID allocator skips widget IDs too
  const childWidget2 = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 1073741850),
    encodeField(504, WIRE_TYPE.VARINT, 1073741825),
    encodeField(505, WIRE_TYPE.LEN, encodeField(12, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.LEN, '静态按钮'))),
    encodeField(505, WIRE_TYPE.LEN, encodeField(503, WIRE_TYPE.LEN, encodeField(502, WIRE_TYPE.VARINT, 93))),
  ]);

  const f9Body = Buffer.concat([
    encodeField(501, WIRE_TYPE.LEN, encodePackedVarints([1073741825])),
    encodeField(502, WIRE_TYPE.LEN, rootWidget),
    encodeField(502, WIRE_TYPE.LEN, childWidget1),
    encodeField(502, WIRE_TYPE.LEN, childWidget2),
  ]);

  // Opaque untouched sections representing 3D prefabs, terrains, server graphs, settings, and unknown fields
  const opaqueF4 = Buffer.from([0x0a, 0x04, 0x10, 0x01, 0x18, 0x02, 0x25, 0x00, 0x00, 0x80, 0x3f]);
  const opaqueF7 = Buffer.from([0x12, 0x06, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]);
  const opaqueF10 = Buffer.from([0x0a, 0x05, 0x08, 0xa0, 0x9c, 0x01, 0x00]);
  const opaqueF11 = Buffer.from([0x08, 0x04, 0x10, 0x10]);
  const opaqueF77 = Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05]);

  const topChunks = [
    encodeField(1, WIRE_TYPE.VARINT, 1073741999),
    encodeField(2, WIRE_TYPE.LEN, '复杂测试关卡'),
    encodeField(3, WIRE_TYPE.LEN, '初始关卡说明'),
    encodeField(4, WIRE_TYPE.LEN, opaqueF4),
    encodeField(7, WIRE_TYPE.LEN, opaqueF7),
    encodeField(9, WIRE_TYPE.LEN, f9Body),
    encodeField(10, WIRE_TYPE.LEN, opaqueF10),
    encodeField(11, WIRE_TYPE.LEN, opaqueF11),
    encodeField(40, WIRE_TYPE.VARINT, 1730000000),
    ...(omitF50 ? [] : [encodeField(50, WIRE_TYPE.LEN, f50Body)]),
    encodeField(53, WIRE_TYPE.VARINT, 1730000000),
    encodeField(77, WIRE_TYPE.LEN, opaqueF77),
  ];

  return {
    buffer: wrapContainer(Buffer.concat(topChunks), { kind: CONTAINER_KIND.GIL }),
    luaMain,
    luaHelper,
  };
}

test('4. patchGil replaces f50 Lua source losslessly, preserves extra subfields & untouched sections byte-for-byte, and supports no-op byte identity', () => {
  const { buffer: origBuf, luaMain, luaHelper } = buildRichSyntheticGil();

  // 4a. No-op patch yields 100% byte-identical .gil output
  const noop = patchGil(origBuf, {
    scripts: [{ op: 'replace', relPath: 'src/main.lua', source: luaMain }],
  });
  assert.equal(noop.changed, false);
  assert.equal(noop.verification.ok, true);
  assert.equal(noop.verification.byteIdentical, true);
  assert.ok(noop.buffer.equals(origBuf));

  // 4b. Replace src/main.lua (even using simulator default_import_file/ prefix)
  const newMain = 'local M = {}\nfunction M.onInit()\n  print("patched v2 中文测试")\nend\nreturn M\n';
  const res = patchGil(origBuf, {
    scripts: [
      { op: 'replace', relPath: 'default_import_file/src/main.lua', source: newMain },
    ],
  });

  assert.equal(res.changed, true);
  assert.equal(res.verification.ok, true);
  assert.deepEqual(res.verification.modifiedTopFields, [50]);
  assert.equal(res.verification.untouchedTopFieldsValid, true);
  assert.equal(res.verification.f50Valid, true);
  assert.equal(res.verification.untouchedTopFieldCount, 11); // all 11 other top-level fields untouched

  // Verify reparsed .gil content
  const reparsed = parseGil(res.buffer);
  assert.equal(reparsed.levelName, '复杂测试关卡');
  assert.equal(reparsed.levelDescription, '初始关卡说明');
  assert.equal(reparsed.scripts.length, 2);
  assert.equal(reparsed.scripts[0].id, 1073741826);
  assert.equal(reparsed.scripts[0].source, newMain);
  assert.equal(reparsed.scripts[1].source, luaHelper);

  // Verify raw bytes of untouched top-level sections & untouched f50 subfields (f7/f8/f99) are identical
  const origTop = parseProtobuf(unwrapContainer(origBuf).body);
  const patchedTop = parseProtobuf(unwrapContainer(res.buffer).body);
  assert.equal(origTop.length, patchedTop.length);
  for (let i = 0; i < origTop.length; i++) {
    assert.equal(origTop[i].fieldNum, patchedTop[i].fieldNum);
    if (origTop[i].fieldNum !== 50) {
      assert.ok(origTop[i].raw.equals(patchedTop[i].raw), `Section f${origTop[i].fieldNum} must be byte-identical`);
    }
  }

  const origF50 = parseProtobuf(origTop.find(f => f.fieldNum === 50).value);
  const patchedF50 = parseProtobuf(patchedTop.find(f => f.fieldNum === 50).value);
  // Second script entry & f50.f2=1 varint byte-identical
  assert.ok(origF50[1].raw.equals(patchedF50[1].raw));
  assert.ok(origF50[2].raw.equals(patchedF50[2].raw));
  // First script entry preserves f1, f2, f3, f7, f8, f99 byte-for-byte
  const origSub1 = parseProtobuf(origF50[0].value);
  const patchedSub1 = parseProtobuf(patchedF50[0].value);
  assert.equal(origSub1.length, patchedSub1.length);
  for (let i = 0; i < origSub1.length; i++) {
    if (origSub1[i].fieldNum !== 5) {
      assert.ok(origSub1[i].raw.equals(patchedSub1[i].raw), `f50.f1 subfield f${origSub1[i].fieldNum} must stay byte-identical`);
    }
  }
});

test('5. patchGil supports add/upsert/remove with collision-free GUID allocation, empty-f50 creation, and dangling mount detection', () => {
  const { buffer: origBuf } = buildRichSyntheticGil();

  // 5a. Add new script without explicit id -> must skip widget ID 1073741850 and allocate 1073741851
  const addedLua = 'return { added = true }\n';
  const addRes = patchGil(origBuf, {
    scripts: [
      { op: 'add', relPath: 'src/extra.lua', source: addedLua },
      { op: 'upsert', relPath: 'src/utils/helper.lua', source: 'return { version = 2 }\n' },
      { op: 'upsert', relPath: 'src/extra2.lua', source: 'return { extra2 = true }\n' },
    ],
  });
  assert.equal(addRes.verification.ok, true);
  const reparsedAdd = parseGil(addRes.buffer);
  assert.equal(reparsedAdd.scripts.length, 4);
  assert.equal(reparsedAdd.scripts[1].source, 'return { version = 2 }\n');
  assert.equal(reparsedAdd.scripts[2].id, 1073741851);
  assert.equal(reparsedAdd.scripts[3].id, 1073741852);
  assert.ok(reparsedAdd.scripts[2].id >= GIL_SCRIPT_GUID_MIN && reparsedAdd.scripts[2].id <= GIL_SCRIPT_GUID_MAX);

  // Confirm f50.f2=1 remains at the tail after all f1 script entries
  const f50Fields = parseProtobuf(parseProtobuf(unwrapContainer(addRes.buffer).body).find(f => f.fieldNum === 50).value);
  assert.equal(f50Fields[f50Fields.length - 1].fieldNum, 2);
  assert.equal(Number(f50Fields[f50Fields.length - 1].value), 1);

  // 5b. Removing a mounted script warns by default and fails under strictMounts: true
  const rmWarn = patchGil(origBuf, {
    scripts: [{ op: 'remove', id: 1073741826 }],
  });
  assert.equal(rmWarn.verification.ok, true);
  assert.equal(rmWarn.verification.danglingMounts.length, 1);
  assert.equal(rmWarn.verification.danglingMounts[0].causedByRemoval, true);
  assert.ok(rmWarn.verification.warnings.length >= 1);

  assert.throws(
    () => patchGil(origBuf, { scripts: [{ op: 'remove', id: 1073741826 }] }, { strictMounts: true }),
    /dangling|missing f50 script IDs/i
  );

  // 5c. Adding script to a .gil with no f50 section creates f50 cleanly with f2=1
  const { buffer: noF50Buf } = buildRichSyntheticGil({ omitF50: true });
  const createdRes = patchGil(noF50Buf, {
    scripts: [{ op: 'add', id: 1073741826, relPath: 'src/boot.lua', source: 'print("boot")\n' }],
  });
  assert.equal(createdRes.verification.ok, true);
  assert.deepEqual(createdRes.verification.modifiedTopFields, [50]);
  const reparsedCreated = parseGil(createdRes.buffer);
  assert.equal(reparsedCreated.scripts.length, 1);
  assert.equal(reparsedCreated.scripts[0].relPath, 'src/boot.lua');
});

test('6. patchGil supports surgical lossless f9 UI mount/name patching and top-level metadata updates', () => {
  const { buffer: origBuf } = buildRichSyntheticGil();

  const res = patchGil(
    origBuf,
    {
      ui: {
        remapMountScriptIds: { 1073741826: 1073741827 },
        widgetMounts: [{ widgetId: 1073741850, scriptIds: [1073741826] }],
        widgetNames: [{ widgetId: 1073741846, name: '新主界面容器' }],
      },
      metadata: {
        levelName: '修改后关卡名',
        levelDescription: '修改后简介',
        updatedTimestamp: 1735000000,
      },
    },
    { strictMounts: true }
  );

  assert.equal(res.verification.ok, true);
  assert.deepEqual(res.verification.modifiedTopFields, [2, 3, 9, 40]);
  assert.equal(res.verification.f9Valid, true);
  assert.equal(res.verification.mountIntegrityValid, true);

  const reparsed = parseGil(res.buffer);
  assert.equal(reparsed.levelName, '修改后关卡名');
  assert.equal(reparsed.levelDescription, '修改后简介');
  assert.equal(reparsed.updatedTimestamp, 1735000000);
  assert.equal(reparsed.savedTimestamp, 1730000000); // untouched

  const w1 = reparsed.ui.widgets.find(w => w.id === 1073741846);
  const w2 = reparsed.ui.widgets.find(w => w.id === 1073741850);
  assert.equal(w1.name, '新主界面容器');
  assert.deepEqual(w1.mountedScriptIds, [1073741827]);
  assert.deepEqual(w2.mountedScriptIds, [1073741826]);

  // Verify rootWidget (entry #1 in f9) and f501 rootIds (entry #0 in f9) remained byte-identical
  const origF9 = parseProtobuf(parseProtobuf(unwrapContainer(origBuf).body).find(f => f.fieldNum === 9).value);
  const patchedF9 = parseProtobuf(parseProtobuf(unwrapContainer(res.buffer).body).find(f => f.fieldNum === 9).value);
  assert.ok(origF9[0].raw.equals(patchedF9[0].raw));
  assert.ok(origF9[1].raw.equals(patchedF9[1].raw));
});

test('7. verifyPatchedGil catches tampered untouched sections and corrupted containers', () => {
  const { buffer: origBuf } = buildRichSyntheticGil();
  const res = patchGil(origBuf, {
    scripts: [{ op: 'replace', id: 1073741826, source: 'return 2\n' }],
  });

  // Tamper with an untouched section (f7 Terrains) in the repacked buffer
  const { header, body } = unwrapContainer(res.buffer);
  const topFields = parseProtobuf(body);
  const tamperedChunks = topFields.map(f => {
    if (f.fieldNum === 7) {
      const bad = Buffer.from(f.value);
      bad[0] ^= 0xff;
      return encodeField(7, WIRE_TYPE.LEN, bad);
    }
    return f.raw;
  });
  const tamperedGil = wrapContainer(Buffer.concat(tamperedChunks), { kind: header.kind });

  const check = verifyPatchedGil(origBuf, tamperedGil, { modifiedTopFields: [50] });
  assert.equal(check.ok, false);
  assert.equal(check.untouchedTopFieldsValid, false);
  assert.ok(check.errors.some(e => /f7 \(Terrains\)/.test(e)));

  // Tamper with footer
  const badFooter = Buffer.from(res.buffer);
  badFooter[badFooter.length - 1] ^= 0x01;
  const footerCheck = verifyPatchedGil(origBuf, badFooter, { modifiedTopFields: [50] });
  assert.equal(footerCheck.ok, false);
  assert.equal(footerCheck.containerValid, false);
});

test('8. Simulator .save.json loader, extract-lua -> edit -> patch roundtrip, and CLI patch work end-to-end', () => {
  const { buffer: origBuf } = buildRichSyntheticGil();
  const tmp = mkdtempSync(join(tmpdir(), 'qxqy-gil-patch-test-'));
  const gilPath = join(tmp, 'stage.gil');
  const extractedDir = join(tmp, 'extracted');
  const patchedFromDirPath = join(tmp, 'stage.from-dir.gil');
  const patchedFromSavePath = join(tmp, 'stage.from-save.gil');
  const wsDir = join(tmp, 'sim-ws');
  const cliPath = join(repoRoot, 'lib', 'gil-parser', 'cli.mjs');

  writeFileSync(gilPath, origBuf);

  try {
    // 8a. Extract Lua -> modify on disk -> loadLuaDirPatches & CLI patch --from-lua-dir
    const parsedOrig = parseGil(origBuf);
    extractGilLuaFiles(parsedOrig, extractedDir);
    const editedMain = 'local M = {}\nfunction M.onInit()\n  print("edited from dir")\nend\nreturn M\n';
    writeFileSync(join(extractedDir, 'src', 'main.lua'), editedMain, 'utf8');

    const loadedDir = loadLuaDirPatches(extractedDir);
    assert.equal(loadedDir.summary.fileCount, 2);
    assert.ok(loadedDir.summary.usedManifest);

    const cliDirOut = JSON.parse(
      execFileSync(
        process.execPath,
        [cliPath, 'patch', gilPath, '--from-lua-dir', extractedDir, '--out', patchedFromDirPath],
        { encoding: 'utf8' }
      )
    );
    assert.equal(cliDirOut.ok, true);
    assert.equal(cliDirOut.written, true);
    assert.equal(cliDirOut.changed, true);
    assert.deepEqual(cliDirOut.verification.modifiedTopFields, [50]);
    const reparsedDir = parseGil(readFileSync(patchedFromDirPath));
    assert.equal(reparsedDir.scripts[0].source, editedMain);

    // 8b. Simulator .save.json with inline-source precedence, disk fallback, scriptSync subdir, and pending GUID changes
    mkdirSync(join(wsDir, 'workspace', 'game', 'src', 'utils'), { recursive: true });
    writeFileSync(join(wsDir, 'workspace', 'game', 'src', 'main.lua'), '-- stale disk copy\n', 'utf8');
    const diskHelperSource = 'return { version = 99, fromDisk = true }\n';
    writeFileSync(join(wsDir, 'workspace', 'game', 'src', 'utils', 'helper.lua'), diskHelperSource, 'utf8');

    const saveInlineMain = 'return { fromInline = true }\n';
    const saveObj = {
      scriptSync: {
        version: 1,
        workspaceDir: 'workspace/game',
        clientSubdir: '',
      },
      controlGuidChanges: [
        { id: 'chg-1', controlName: '主界面容器', oldGuid: 1073741846, newGuid: 1073741900 },
      ],
      assets: {
        scripts: [
          { id: 'script-main', name: 'main', path: 'workspace/game/src/main.lua', source: saveInlineMain },
          { id: 'script-helper', name: 'helper', path: 'workspace/game/src/utils/helper.lua', source: '   ' },
          { id: 'script-new', name: 'bonus', path: 'workspace/game/src/bonus.lua', source: 'return { bonus = 1 }\n' },
        ],
      },
    };
    const savePath = join(wsDir, 'demo.save.json');
    writeFileSync(savePath, JSON.stringify(saveObj, null, 2), 'utf8');

    // Direct API check
    const saveLoaded = loadSimulatorSavePatches(savePath, { workspaceDir: wsDir, op: 'upsert' });
    assert.equal(saveLoaded.summary.scriptCount, 3);
    assert.equal(saveLoaded.summary.pendingControlGuidChangeCount, 1);
    assert.ok(saveLoaded.warnings.some(w => /controlGuidChanges/.test(w)));
    assert.ok(saveLoaded.warnings.some(w => /inline source vs disk file/i.test(w)));

    // Strict GUID check throws
    assert.throws(
      () => loadSimulatorSavePatches(savePath, { workspaceDir: wsDir, strictGuidCheck: true }),
      /controlGuidChanges/
    );

    // CLI --from-save --upsert end-to-end
    const cliSaveOut = JSON.parse(
      execFileSync(
        process.execPath,
        [
          cliPath,
          'patch',
          gilPath,
          '--from-save',
          savePath,
          '--workspace',
          wsDir,
          '--upsert',
          '--out',
          patchedFromSavePath,
        ],
        { encoding: 'utf8' }
      )
    );
    assert.equal(cliSaveOut.ok, true);
    assert.equal(cliSaveOut.written, true);
    assert.ok(cliSaveOut.warnings.some(w => /controlGuidChanges/.test(w)));

    const reparsedSave = parseGil(readFileSync(patchedFromSavePath));
    assert.equal(reparsedSave.scripts.length, 3);
    assert.equal(reparsedSave.scripts[0].source, saveInlineMain);
    assert.equal(reparsedSave.scripts[1].source, diskHelperSource);
    assert.equal(reparsedSave.scripts[2].source, 'return { bonus = 1 }\n');

    // 8c. CLI --dry-run does not write file, and in-place requires --in-place
    const singleLuaFile = join(tmp, 'override.lua');
    writeFileSync(singleLuaFile, 'return { dry = true }\n', 'utf8');
    const dryOut = JSON.parse(
      execFileSync(
        process.execPath,
        [cliPath, 'patch', gilPath, '--set-lua', `1073741826=${singleLuaFile}`, '--level-name', '预检名', '--dry-run'],
        { encoding: 'utf8' }
      )
    );
    assert.equal(dryOut.ok, true);
    assert.equal(dryOut.dryRun, true);
    assert.equal(dryOut.written, false);
    assert.deepEqual(dryOut.verification.modifiedTopFields, [2, 50]);

    // Refuses accidental in-place overwrite without inPlace=true
    assert.throws(
      () => patchGilFile(gilPath, gilPath, { metadata: { levelName: 'nope' } }),
      /inPlace=true/
    );
    // Allows atomic in-place overwrite when explicitly opted in
    const inPlaceCopy = join(tmp, 'inplace.gil');
    writeFileSync(inPlaceCopy, origBuf);
    const ipRes = patchGilFile(
      inPlaceCopy,
      inPlaceCopy,
      { metadata: { levelName: '原地更新' } },
      { inPlace: true }
    );
    assert.equal(ipRes.written, true);
    assert.equal(parseGil(readFileSync(inPlaceCopy)).levelName, '原地更新');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

function buildRichClientUiGil() {
  const f32 = val => {
    const b = Buffer.alloc(4);
    b.writeFloatLE(val, 0);
    return b;
  };
  const vec2 = (x, y) => Buffer.concat([encodeField(501, WIRE_TYPE.FIXED32, f32(x)), encodeField(502, WIRE_TYPE.FIXED32, f32(y))]);
  const vec3 = (x, y, z) => Buffer.concat([
    encodeField(1, WIRE_TYPE.FIXED32, f32(x)),
    encodeField(2, WIRE_TYPE.FIXED32, f32(y)),
    encodeField(3, WIRE_TYPE.FIXED32, f32(z)),
  ]);
  const rectTransform = (w, h, ox = 0, oy = 0) => Buffer.concat([
    encodeField(501, WIRE_TYPE.LEN, vec3(1, 1, 1)),
    encodeField(502, WIRE_TYPE.LEN, vec2(0.5, 0.5)),
    encodeField(503, WIRE_TYPE.LEN, vec2(0.5, 0.5)),
    encodeField(504, WIRE_TYPE.LEN, vec2(ox, oy)),
    encodeField(505, WIRE_TYPE.LEN, vec2(w, h)),
    encodeField(506, WIRE_TYPE.LEN, vec2(0.5, 0.5)),
  ]);
  const multiPlatformTransform = (kindType, w, h, ox = 0, oy = 0) => {
    const rt = rectTransform(w, h, ox, oy);
    const platforms = [0, 1, 2, 3].map(pt =>
      encodeField(501, WIRE_TYPE.LEN, Buffer.concat([
        ...(pt > 0 ? [encodeField(501, WIRE_TYPE.VARINT, pt)] : []),
        encodeField(502, WIRE_TYPE.LEN, rt),
      ]))
    );
    const mp = Buffer.concat([
      ...platforms,
      encodeField(502, WIRE_TYPE.VARINT, kindType),
      encodeField(504, WIRE_TYPE.VARINT, 1),
    ]);
    return encodeField(505, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(11, WIRE_TYPE.LEN, Buffer.concat([encodeField(501, WIRE_TYPE.VARINT, 2), encodeField(12, WIRE_TYPE.LEN, Buffer.alloc(0))])),
      encodeField(501, WIRE_TYPE.VARINT, 1),
      encodeField(502, WIRE_TYPE.VARINT, 12),
      encodeField(503, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(13, WIRE_TYPE.LEN, Buffer.concat([encodeField(501, WIRE_TYPE.VARINT, 2), encodeField(12, WIRE_TYPE.LEN, mp)])),
        encodeField(501, WIRE_TYPE.VARINT, 4),
        encodeField(502, WIRE_TYPE.VARINT, 12),
        encodeField(503, WIRE_TYPE.VARINT, 1),
      ])),
    ]));
  };
  const nodeRef = id => Buffer.concat([
    encodeField(2, WIRE_TYPE.VARINT, 1),
    encodeField(3, WIRE_TYPE.VARINT, 8),
    encodeField(4, WIRE_TYPE.VARINT, id),
  ]);
  const nameData = text => encodeField(505, WIRE_TYPE.LEN, Buffer.concat([
    encodeField(12, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.LEN, text)),
    encodeField(501, WIRE_TYPE.VARINT, 2),
    encodeField(502, WIRE_TYPE.VARINT, 15),
  ]));
  const initData = (id, isServer) => encodeField(505, WIRE_TYPE.LEN, Buffer.concat([
    encodeField(14, WIRE_TYPE.LEN, isServer
      ? Buffer.concat([encodeField(15, WIRE_TYPE.LEN, ''), encodeField(501, WIRE_TYPE.VARINT, 5)])
      : Buffer.concat([encodeField(17, WIRE_TYPE.LEN, Buffer.alloc(0)), encodeField(501, WIRE_TYPE.VARINT, 7)])),
    encodeField(501, WIRE_TYPE.VARINT, 4),
    encodeField(502, WIRE_TYPE.VARINT, isServer ? 23 : 86),
    encodeField(503, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(14, WIRE_TYPE.LEN, isServer
        ? Buffer.concat([encodeField(15, WIRE_TYPE.LEN, ''), encodeField(501, WIRE_TYPE.VARINT, 5)])
        : Buffer.concat([encodeField(17, WIRE_TYPE.LEN, Buffer.alloc(0)), encodeField(501, WIRE_TYPE.VARINT, 7)])),
      encodeField(501, WIRE_TYPE.VARINT, 5),
      encodeField(502, WIRE_TYPE.VARINT, isServer ? 23 : 86),
      encodeField(503, WIRE_TYPE.VARINT, 1),
      encodeField(504, WIRE_TYPE.LEN, nodeRef(id)),
    ])),
  ]));
  const genericData = (id, scriptIds = []) => {
    const mountEntries = scriptIds.map(sid =>
      encodeField(502, WIRE_TYPE.LEN, encodeField(1, WIRE_TYPE.LEN, encodeField(1, WIRE_TYPE.VARINT, sid)))
    );
    const f74 = Buffer.concat([encodeField(501, WIRE_TYPE.VARINT, scriptIds.length ? 1 : 0), ...mountEntries]);
    return encodeField(505, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(73, WIRE_TYPE.LEN, ''),
      encodeField(501, WIRE_TYPE.VARINT, 63),
      encodeField(502, WIRE_TYPE.VARINT, 83),
      encodeField(503, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(74, WIRE_TYPE.LEN, f74),
        encodeField(501, WIRE_TYPE.VARINT, 65),
        encodeField(502, WIRE_TYPE.VARINT, 83),
        encodeField(503, WIRE_TYPE.VARINT, 1),
        encodeField(504, WIRE_TYPE.LEN, nodeRef(id)),
      ])),
    ]));
  };
  const infoGuid = id => encodeField(502, WIRE_TYPE.LEN, Buffer.concat([
    encodeField(11, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.VARINT, id)),
    encodeField(501, WIRE_TYPE.VARINT, 1),
    encodeField(502, WIRE_TYPE.VARINT, 5),
  ]));
  const infoIndex = idx => encodeField(502, WIRE_TYPE.LEN, Buffer.concat([
    encodeField(12, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.VARINT, idx)),
    encodeField(501, WIRE_TYPE.VARINT, 2),
    encodeField(502, WIRE_TYPE.VARINT, 6),
  ]));
  const infoRelated = () => encodeField(502, WIRE_TYPE.LEN, Buffer.concat([
    encodeField(14, WIRE_TYPE.LEN, Buffer.alloc(0)),
    encodeField(501, WIRE_TYPE.VARINT, 4),
    encodeField(502, WIRE_TYPE.VARINT, 4),
  ]));

  // Builtin layout 1073741825 (默认布局) -> children [1073741826 (小地图), 1073741845 (客户端控件容器)]
  const defaultLayout = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 1073741825),
    infoGuid(1073741825),
    encodeField(503, WIRE_TYPE.LEN, encodePackedVarints([1073741826, 1073741845])),
    nameData('默认布局'),
    encodeField(505, WIRE_TYPE.LEN, encodeField(503, WIRE_TYPE.LEN, encodeField(502, WIRE_TYPE.VARINT, 11))),
  ]);
  const minimapHud = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 1073741826),
    infoGuid(1073741826),
    encodeField(504, WIRE_TYPE.VARINT, 1073741825),
    nameData('小地图'),
    encodeField(505, WIRE_TYPE.LEN, encodeField(503, WIRE_TYPE.LEN, encodeField(502, WIRE_TYPE.VARINT, 11))),
  ]);
  // Server container 1073741845 -> rootChildRef 1073741846
  const serverContainer = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 1073741845),
    infoGuid(1073741845),
    encodeField(504, WIRE_TYPE.VARINT, 1073741825),
    nameData('主界面容器'),
    initData(1073741845, true),
    multiPlatformTransform(24, 1280, 720),
    encodeField(505, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(72, WIRE_TYPE.LEN, ''),
      encodeField(501, WIRE_TYPE.VARINT, 62),
      encodeField(502, WIRE_TYPE.VARINT, 82),
      encodeField(503, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(73, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.VARINT, 1073741846)),
        encodeField(501, WIRE_TYPE.VARINT, 64),
        encodeField(502, WIRE_TYPE.VARINT, 82),
        encodeField(503, WIRE_TYPE.VARINT, 1),
        encodeField(504, WIRE_TYPE.LEN, nodeRef(1073741845)),
      ])),
    ])),
  ]);
  // Client root container 1073741846 (mounted script 1073741900, child 1073741847 button, plus an unknown custom component 99/999)
  const customUnknownComp = encodeField(505, WIRE_TYPE.LEN, Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 99),
    encodeField(502, WIRE_TYPE.VARINT, 999),
    encodeField(77, WIRE_TYPE.LEN, Buffer.from('PRESERVE_ME')),
  ]));
  const clientRoot = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 1073741846),
    infoGuid(1073741846),
    encodeField(503, WIRE_TYPE.LEN, encodePackedVarints([1073741847])),
    nameData('客户端主面板'),
    initData(1073741846, false),
    multiPlatformTransform(25, 1280, 720),
    genericData(1073741846, [1073741900]),
    encodeField(505, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(78, WIRE_TYPE.LEN, ''),
      encodeField(501, WIRE_TYPE.VARINT, 68),
      encodeField(502, WIRE_TYPE.VARINT, 91),
      encodeField(503, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(79, WIRE_TYPE.LEN, encodeField(504, WIRE_TYPE.VARINT, 1)),
        encodeField(501, WIRE_TYPE.VARINT, 70),
        encodeField(502, WIRE_TYPE.VARINT, 91),
        encodeField(503, WIRE_TYPE.VARINT, 1),
        encodeField(504, WIRE_TYPE.LEN, nodeRef(1073741846)),
      ])),
    ])),
    customUnknownComp,
  ]);
  // Button child 1073741847 -> state child 1073741848 (textbox)
  const btnWidget = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 1073741847),
    infoGuid(1073741847),
    encodeField(503, WIRE_TYPE.LEN, encodePackedVarints([1073741848])),
    encodeField(504, WIRE_TYPE.VARINT, 1073741846),
    nameData('开始按钮'),
    initData(1073741847, false),
    multiPlatformTransform(28, 220, 64, 0, -40),
    genericData(1073741847, []),
    encodeField(505, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(80, WIRE_TYPE.LEN, ''),
      encodeField(501, WIRE_TYPE.VARINT, 70),
      encodeField(502, WIRE_TYPE.VARINT, 93),
      encodeField(503, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(81, WIRE_TYPE.LEN, Buffer.concat([
          encodeField(501, WIRE_TYPE.VARINT, 1073741848),
          encodeField(505, WIRE_TYPE.VARINT, 1),
          encodeField(507, WIRE_TYPE.VARINT, 1),
        ])),
        encodeField(501, WIRE_TYPE.VARINT, 72),
        encodeField(502, WIRE_TYPE.VARINT, 93),
        encodeField(503, WIRE_TYPE.VARINT, 1),
        encodeField(504, WIRE_TYPE.LEN, nodeRef(1073741847)),
      ])),
    ])),
  ]);
  const btnLabel = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 1073741848),
    infoGuid(1073741848),
    encodeField(504, WIRE_TYPE.VARINT, 1073741847),
    nameData('按钮文字'),
    initData(1073741848, false),
    multiPlatformTransform(31, 200, 48),
    genericData(1073741848, []),
    encodeField(505, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(74, WIRE_TYPE.LEN, ''),
      encodeField(501, WIRE_TYPE.VARINT, 64),
      encodeField(502, WIRE_TYPE.VARINT, 84),
      encodeField(503, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(75, WIRE_TYPE.LEN, Buffer.concat([
          encodeField(504, WIRE_TYPE.VARINT, 0xffffffff),
          encodeField(510, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.LEN, '开始游戏')),
          encodeField(512, WIRE_TYPE.VARINT, 28),
        ])),
        encodeField(501, WIRE_TYPE.VARINT, 66),
        encodeField(502, WIRE_TYPE.VARINT, 84),
        encodeField(503, WIRE_TYPE.VARINT, 1),
        encodeField(504, WIRE_TYPE.LEN, nodeRef(1073741848)),
      ])),
    ])),
  ]);
  // Independent Client Template 1: 1073741850 (商店卡片模板)
  const tplCard = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 1073741850),
    infoGuid(1073741850),
    infoIndex(1),
    infoRelated(),
    nameData('商店卡片模板'),
    initData(1073741850, false),
    multiPlatformTransform(25, 180, 240),
    genericData(1073741850, []),
    encodeField(505, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(78, WIRE_TYPE.LEN, ''),
      encodeField(501, WIRE_TYPE.VARINT, 68),
      encodeField(502, WIRE_TYPE.VARINT, 91),
      encodeField(503, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(79, WIRE_TYPE.LEN, Buffer.alloc(0)),
        encodeField(501, WIRE_TYPE.VARINT, 70),
        encodeField(502, WIRE_TYPE.VARINT, 91),
        encodeField(503, WIRE_TYPE.VARINT, 1),
        encodeField(504, WIRE_TYPE.LEN, nodeRef(1073741850)),
      ])),
    ])),
  ]);
  // Independent Client Template 2: 1073741851 (血条模板 - stays untouched when only 商店卡片模板 is edited)
  const tplHpBar = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 1073741851),
    infoGuid(1073741851),
    infoIndex(2),
    infoRelated(),
    nameData('血条模板'),
    initData(1073741851, false),
    multiPlatformTransform(23, 160, 24),
    genericData(1073741851, []),
    encodeField(505, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(83, WIRE_TYPE.LEN, ''),
      encodeField(501, WIRE_TYPE.VARINT, 73),
      encodeField(502, WIRE_TYPE.VARINT, 96),
      encodeField(503, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(84, WIRE_TYPE.LEN, Buffer.concat([
          encodeField(502, WIRE_TYPE.VARINT, 0xffff3344),
          encodeField(503, WIRE_TYPE.VARINT, 100001),
        ])),
        encodeField(501, WIRE_TYPE.VARINT, 75),
        encodeField(502, WIRE_TYPE.VARINT, 96),
        encodeField(503, WIRE_TYPE.VARINT, 1),
        encodeField(504, WIRE_TYPE.LEN, nodeRef(1073741851)),
      ])),
    ])),
  ]);

  const f9 = Buffer.concat([
    encodeField(501, WIRE_TYPE.LEN, encodePackedVarints([1073741825, 1073741846, 1073741850, 1073741851])),
    encodeField(502, WIRE_TYPE.LEN, defaultLayout),
    encodeField(502, WIRE_TYPE.LEN, minimapHud),
    encodeField(502, WIRE_TYPE.LEN, serverContainer),
    encodeField(502, WIRE_TYPE.LEN, clientRoot),
    encodeField(502, WIRE_TYPE.LEN, btnWidget),
    encodeField(502, WIRE_TYPE.LEN, btnLabel),
    encodeField(502, WIRE_TYPE.LEN, tplCard),
    encodeField(502, WIRE_TYPE.LEN, tplHpBar),
    encodeField(503, WIRE_TYPE.VARINT, 1),
  ]);

  const f50 = Buffer.concat([
    encodeField(1, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(1, WIRE_TYPE.VARINT, 1073741900),
      encodeField(2, WIRE_TYPE.LEN, 'ui_main'),
      encodeField(3, WIRE_TYPE.LEN, 'src/ui_main.lua'),
      encodeField(5, WIRE_TYPE.LEN, 'return { ready = true }\n'),
    ])),
    encodeField(2, WIRE_TYPE.VARINT, 1),
  ]);

  const body = Buffer.concat([
    encodeField(1, WIRE_TYPE.VARINT, 1073741999),
    encodeField(2, WIRE_TYPE.LEN, '双向UI测试关'),
    encodeField(4, WIRE_TYPE.LEN, Buffer.from([0xde, 0xad, 0xbe, 0xef])),
    encodeField(7, WIRE_TYPE.LEN, Buffer.from([0x10, 0x20, 0x30, 0x40])),
    encodeField(9, WIRE_TYPE.LEN, f9),
    encodeField(10, WIRE_TYPE.LEN, Buffer.from([0xaa, 0xbb])),
    encodeField(50, WIRE_TYPE.LEN, f50),
  ]);

  return wrapContainer(body, { kind: CONTAINER_KIND.GIL });
}

test('9. catalogGilUiUnits, extractGilUiBundle (.gia + .save.json + bridge + lua), and injectGiaIntoGil (add + replace + mountUnder)', () => {
  const richGilBuf = buildRichClientUiGil();
  const catalog = catalogGilUiUnits(richGilBuf);
  assert.equal(catalog.defaultLayoutId, 1073741825);
  assert.equal(catalog.summary.builtinLayoutCount, 1);
  assert.equal(catalog.summary.serverContainerCount, 1);
  assert.equal(catalog.summary.clientTemplateCount, 2);
  assert.equal(catalog.serverContainers[0].clientRootId, 1073741846);
  assert.equal(catalog.serverContainers[0].widgetCount, 4);
  assert.deepEqual(catalog.serverContainers[0].mountedScriptIds, [1073741900]);

  const tmp = mkdtempSync(join(tmpdir(), 'qxqy-ui-bridge-test-'));
  try {
    const srcGilPath = join(tmp, 'rich.gil');
    writeFileSync(srcGilPath, richGilBuf);

    // 9a. Default extractGilUiBundle writes .gia + .save.json + gil-ui-bridge.json + lua/
    const outDir = join(tmp, 'extracted');
    const bundle = extractGilUiBundle(srcGilPath, outDir, {
      names: ['主界面容器', '商店卡片模板'],
    });
    assert.ok(existsSync(bundle.giaPath), 'must write .gia by default');
    assert.ok(existsSync(bundle.savePath), 'must write .save.json by default');
    assert.ok(existsSync(bundle.bridgePath), 'must write gil-ui-bridge.json by default');
    assert.equal(bundle.luaFiles.length, 1);
    assert.ok(existsSync(bundle.luaFiles[0].outputPath));

    const saveObj = JSON.parse(readFileSync(bundle.savePath, 'utf8'));
    assert.equal(saveObj.format, 'qxqy-simulator-save');
    assert.equal(saveObj.version, 4);
    assert.equal(saveObj.assets.server.root.kind, 'server-container');
    assert.equal(saveObj.assets.server.root.children[0].name, '客户端主面板');
    const btnNode = saveObj.assets.server.root.children[0].children[0];
    assert.equal(btnNode.kind, 'button');
    assert.equal(btnNode.transformByPlatform.KEYBOARD.size.x, 220);
    assert.equal(btnNode.transformByPlatform.KEYBOARD.size.y, 64);
    assert.equal(btnNode.transformByPlatform.KEYBOARD.offset.y, -40);
    assert.ok(btnNode.defaultChildId, 'button defaultChildId must map to child Authoring id');
    assert.equal(btnNode.children[0].kind, 'textbox');
    assert.equal(btnNode.children[0].text, '开始游戏');
    assert.equal(saveObj.assets.client.root.children.length, 1);
    assert.equal(saveObj.assets.client.root.children[0].name, '商店卡片模板');
    assert.equal(saveObj.assets.scripts.length, 1);
    assert.equal(saveObj.assets.scripts[0].guid, 1073741900);

    // 9b. Inject extracted single-function UI into a blank target .gil (mode=add, collision remap!)
    const targetBlankLayout = Buffer.concat([
      encodeField(501, WIRE_TYPE.VARINT, 1073741825),
      encodeField(502, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(11, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.VARINT, 1073741825)),
        encodeField(501, WIRE_TYPE.VARINT, 1),
        encodeField(502, WIRE_TYPE.VARINT, 5),
      ])),
      encodeField(505, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(12, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.LEN, '默认布局')),
        encodeField(501, WIRE_TYPE.VARINT, 2),
        encodeField(502, WIRE_TYPE.VARINT, 15),
      ])),
      encodeField(505, WIRE_TYPE.LEN, encodeField(503, WIRE_TYPE.LEN, encodeField(502, WIRE_TYPE.VARINT, 11))),
    ]);
    const targetBlankGil = wrapContainer(
      Buffer.concat([
        encodeField(1, WIRE_TYPE.VARINT, 1073741920),
        encodeField(2, WIRE_TYPE.LEN, '空白目标关'),
        encodeField(4, WIRE_TYPE.LEN, Buffer.from([1, 2, 3, 4])),
        encodeField(7, WIRE_TYPE.LEN, Buffer.from([5, 6, 7, 8])),
        encodeField(9, WIRE_TYPE.LEN, Buffer.concat([
          encodeField(501, WIRE_TYPE.LEN, encodePackedVarints([1073741825])),
          encodeField(502, WIRE_TYPE.LEN, targetBlankLayout),
          encodeField(503, WIRE_TYPE.VARINT, 1),
        ])),
      ]),
      { kind: CONTAINER_KIND.GIL }
    );
    const giaBuf = readFileSync(bundle.giaPath);
    const addRes = injectGiaIntoGil(targetBlankGil, giaBuf, { mode: 'add', strictMounts: true });
    assert.equal(addRes.verification.ok, true);
    assert.equal(addRes.report.addedWidgetIds.length, 5);
    assert.ok(addRes.verification.untouchedTopFieldCount >= 3);
    // Verify button 4-state reference & mount integrity in target .gil
    const parsedTargetAfter = parseGil(addRes.buffer);
    assert.ok(parsedTargetAfter.ui.widgets.some(w => w.name === '商店卡片模板'));
    assert.ok(parsedTargetAfter.ui.widgets.some(w => w.name === '开始按钮'));
    assert.ok(parsedTargetAfter.ui.mounts.some(m => m.scriptRelPath === 'src/ui_main.lua'));

    // 9c. In-place replace back into richGilBuf using bridgeManifest, verifying untouched 血条模板 & 3D fields stay byte-identical
    //     and unknown custom f505 component (99/999 PRESERVE_ME) is preserved even if missing from incoming GIA!
    const bridgeManifest = JSON.parse(readFileSync(bundle.bridgePath, 'utf8'));
    const repRes = injectGiaIntoGil(richGilBuf, giaBuf, {
      mode: 'replace',
      bridgeManifest,
      preserveUnknownComponents: true,
      strictMounts: true,
    });
    assert.equal(repRes.verification.ok, true);
    assert.equal(repRes.report.replacedWidgetIds.length, 5);
    assert.equal(repRes.report.addedWidgetIds.length, 0);
    assert.equal(Object.keys(repRes.report.widgetGuidRemap).length, 0);
    assert.ok(repRes.buffer.includes(Buffer.from('PRESERVE_ME')), 'unknown f505 component must be preserved');

    // 9d. mountUnderWidgetId: mount 商店卡片模板 directly under existing widget 1073741846
    const tplOnly = buildGiaFromGilUnits(richGilBuf, { names: ['商店卡片模板'], includeScripts: false });
    const mountRes = injectGiaIntoGil(richGilBuf, tplOnly.giaBuffer, {
      mode: 'add',
      mountUnderWidgetId: 1073741846,
      strictMounts: true,
    });
    assert.equal(mountRes.verification.ok, true);
    const parsedMount = parseGil(mountRes.buffer);
    const mountedCopies = parsedMount.ui.widgets.filter(w => w.name === '商店卡片模板' && w.parentId === 1073741846);
    assert.equal(mountedCopies.length, 1);

    // 9e. File-level default refuses overwrite & writes new <stem>.patched.gil by default
    assert.throws(
      () => injectGiaFileIntoGil(srcGilPath, bundle.giaPath, srcGilPath),
      /Refusing to overwrite/
    );
    const fileRes = injectGiaFileIntoGil(srcGilPath, bundle.giaPath, null, {
      mode: 'replace',
      bridgeManifest,
    });
    assert.ok(fileRes.outputGilPath.endsWith('rich.patched.gil'));
    assert.ok(existsSync(fileRes.outputGilPath));

    // 9f. CLI catalog-ui / extract-ui / inject-ui end-to-end
    const cliPath = join(repoRoot, 'lib', 'gil-parser', 'cli.mjs');
    const cliCat = JSON.parse(
      execFileSync(process.execPath, [cliPath, 'catalog-ui', srcGilPath, '--json'], { encoding: 'utf8' })
    );
    assert.equal(cliCat.summary.serverContainerCount, 1);
    assert.equal(cliCat.summary.clientTemplateCount, 2);

    const cliOutDir = join(tmp, 'cli-ext');
    const cliExt = JSON.parse(
      execFileSync(
        process.execPath,
        [cliPath, 'extract-ui', srcGilPath, '--name', '血条模板', '--out', cliOutDir],
        { encoding: 'utf8' }
      )
    );
    assert.ok(existsSync(cliExt.giaPath));
    assert.ok(existsSync(cliExt.savePath));
    assert.ok(existsSync(cliExt.bridgePath));

    const cliPatchedGil = join(tmp, 'cli-injected.gil');
    const cliInj = JSON.parse(
      execFileSync(
        process.execPath,
        [cliPath, 'inject-ui', srcGilPath, '--gia', cliExt.giaPath, '--bridge', cliExt.bridgePath, '--out', cliPatchedGil],
        { encoding: 'utf8' }
      )
    );
    assert.equal(cliInj.ok, true);
    assert.ok(existsSync(cliPatchedGil));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('10. Cross-template & grid-item recursive dependency closure + cross-.gil GUID remap fixup', () => {
  const mkInfoGuid = guid =>
    encodeField(502, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(11, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.VARINT, guid)),
      encodeField(501, WIRE_TYPE.VARINT, 1),
      encodeField(502, WIRE_TYPE.VARINT, 5),
    ]));
  const mkInfoIndex = idx =>
    encodeField(502, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(12, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.VARINT, idx)),
      encodeField(501, WIRE_TYPE.VARINT, 2),
      encodeField(502, WIRE_TYPE.VARINT, 6),
    ]));
  const mkInfoRelated = (ids = []) =>
    encodeField(502, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(14, WIRE_TYPE.LEN, ids.length ? encodeField(501, WIRE_TYPE.LEN, encodePackedVarints(ids)) : Buffer.alloc(0)),
      encodeField(501, WIRE_TYPE.VARINT, 4),
      encodeField(502, WIRE_TYPE.VARINT, 4),
    ]));
  const mkNameComp = name =>
    encodeField(505, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(12, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.LEN, name)),
      encodeField(501, WIRE_TYPE.VARINT, 2),
      encodeField(502, WIRE_TYPE.VARINT, 15),
    ]));
  const mkKindComp = (k1, k2, extraDetail = Buffer.alloc(0)) =>
    encodeField(505, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(501, WIRE_TYPE.VARINT, k1),
      encodeField(502, WIRE_TYPE.VARINT, k2),
      encodeField(503, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(502, WIRE_TYPE.VARINT, k2),
        extraDetail,
      ])),
    ]));

  const ID_LAYOUT = 1073741825;
  const ID_SERVER_CONTAINER = 1073741900;
  const ID_CLIENT_ROOT = 1073741901;
  const ID_GRID = 1073741902;
  const ID_TPL_A = 1073741910; // grid item template
  const ID_TPL_A_REF = 1073741911; // template-ref widget inside TPL_A -> TPL_B
  const ID_TPL_B = 1073741920; // leaf badge template
  const ID_UNRELATED_TPL = 1073741930;

  const wLayout = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, ID_LAYOUT),
    mkInfoGuid(ID_LAYOUT),
    encodeField(503, WIRE_TYPE.LEN, encodePackedVarints([ID_SERVER_CONTAINER])),
    mkNameComp('默认布局'),
    mkKindComp(1, 11),
  ]);
  const wServerContainer = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, ID_SERVER_CONTAINER),
    mkInfoGuid(ID_SERVER_CONTAINER),
    encodeField(504, WIRE_TYPE.VARINT, ID_LAYOUT),
    mkNameComp('背包面板容器'),
    mkKindComp(62, 82, encodeField(73, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.VARINT, ID_CLIENT_ROOT))),
  ]);
  const wClientRoot = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, ID_CLIENT_ROOT),
    mkInfoGuid(ID_CLIENT_ROOT),
    encodeField(503, WIRE_TYPE.LEN, encodePackedVarints([ID_GRID])),
    mkNameComp('背包根节点'),
    mkKindComp(4, 86),
    mkKindComp(68, 91),
  ]);
  // GridView (kind=92) whose f80 gridView config references ID_TPL_A via f506
  const gridViewPayload = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 1),
    encodeField(506, WIRE_TYPE.VARINT, ID_TPL_A),
  ]);
  const wGrid = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, ID_GRID),
    mkInfoGuid(ID_GRID),
    encodeField(504, WIRE_TYPE.VARINT, ID_CLIENT_ROOT),
    mkNameComp('道具网格'),
    mkKindComp(4, 86),
    mkKindComp(69, 92, encodeField(80, WIRE_TYPE.LEN, gridViewPayload)),
  ]);
  // Template A (item card) containing a TemplateRef widget (kind=89, f77) pointing to Template B
  const wTplA = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, ID_TPL_A),
    mkInfoGuid(ID_TPL_A),
    mkInfoIndex(1),
    mkInfoRelated([ID_TPL_B]),
    encodeField(503, WIRE_TYPE.LEN, encodePackedVarints([ID_TPL_A_REF])),
    mkNameComp('道具卡片模板A'),
    mkKindComp(4, 86),
    mkKindComp(68, 91),
  ]);
  const wTplARef = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, ID_TPL_A_REF),
    mkInfoGuid(ID_TPL_A_REF),
    encodeField(504, WIRE_TYPE.VARINT, ID_TPL_A),
    mkNameComp('角标引用控件'),
    mkKindComp(4, 86),
    mkKindComp(66, 89, encodeField(77, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.VARINT, ID_TPL_B))),
  ]);
  // Template B (leaf badge)
  const wTplB = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, ID_TPL_B),
    mkInfoGuid(ID_TPL_B),
    mkInfoIndex(2),
    mkInfoRelated([]),
    mkNameComp('角标子模板B'),
    mkKindComp(4, 86),
    mkKindComp(68, 91),
  ]);
  // Unrelated template (should NOT be pulled into closure)
  const wUnrelated = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, ID_UNRELATED_TPL),
    mkInfoGuid(ID_UNRELATED_TPL),
    mkInfoIndex(3),
    mkInfoRelated([]),
    mkNameComp('无关模板'),
    mkKindComp(4, 86),
    mkKindComp(68, 91),
  ]);

  const f9 = Buffer.concat([
    encodeField(501, WIRE_TYPE.LEN, encodePackedVarints([ID_LAYOUT, ID_CLIENT_ROOT, ID_TPL_A, ID_TPL_B, ID_UNRELATED_TPL])),
    encodeField(502, WIRE_TYPE.LEN, wLayout),
    encodeField(502, WIRE_TYPE.LEN, wServerContainer),
    encodeField(502, WIRE_TYPE.LEN, wClientRoot),
    encodeField(502, WIRE_TYPE.LEN, wGrid),
    encodeField(502, WIRE_TYPE.LEN, wTplA),
    encodeField(502, WIRE_TYPE.LEN, wTplARef),
    encodeField(502, WIRE_TYPE.LEN, wTplB),
    encodeField(502, WIRE_TYPE.LEN, wUnrelated),
  ]);
  const srcGil = wrapContainer(
    Buffer.concat([
      encodeField(1, WIRE_TYPE.VARINT, 1073742000),
      encodeField(2, WIRE_TYPE.LEN, '依赖闭包测试关'),
      encodeField(9, WIRE_TYPE.LEN, f9),
    ]),
    { kind: CONTAINER_KIND.GIL }
  );

  // 10a. Extract ONLY '背包面板容器' -> closure must auto-include TPL_A (grid-item) and TPL_B (template-ref), excluding unrelated
  const extracted = buildGiaFromGilUnits(srcGil, { names: ['背包面板容器'] });
  const extractedUnitIds = extracted.selectedUnits.map(u => u.unitId);
  assert.ok(extractedUnitIds.includes(`server-container:${ID_SERVER_CONTAINER}`));
  assert.ok(extractedUnitIds.includes(`client-template:${ID_TPL_A}`), 'must auto-include grid item template A');
  assert.ok(extractedUnitIds.includes(`client-template:${ID_TPL_B}`), 'must recursively auto-include nested template B');
  assert.ok(!extractedUnitIds.includes(`client-template:${ID_UNRELATED_TPL}`), 'must not include unrelated template');
  assert.equal(extracted.dependencyClosure.autoIncludedUnitIds.length, 2);

  // 10b. Verify .save.json links grid.itemPrefabId to Authoring node ID & reference.referencedPrefabId to native template GUID string (upstream 1.0.x)
  const saveObj = convertGiaToSimulatorSave(extracted.giaBuffer);
  const clientTpls = saveObj.assets.client.root.children;
  const saveTplA = clientTpls.find(n => n.name === '道具卡片模板A');
  const saveTplB = clientTpls.find(n => n.name === '角标子模板B');
  const saveGrid = saveObj.assets.server.root.children[0].children[0];
  const saveRef = saveTplA.children[0];
  assert.equal(saveGrid.itemPrefabId, saveTplA.id);
  assert.equal(saveRef.referencedPrefabId, String(saveTplB.guid));
  assert.equal(saveRef.giaRaw?.templateRefSlot, String(saveTplB.guid));
  assert.equal(saveRef.giaRaw?.templateRefSlotBase64, undefined);

  // 10c. Cross-.gil inject with forced remap-all -> grid f80 and ref f77 must remap to new GUIDs with zero dangling refs
  const inj = injectGiaIntoGil(srcGil, extracted.giaBuffer, {
    mode: 'add',
    conflictPolicy: 'remap-all',
  });
  assert.equal(inj.verification.ok, true);
  const newGridId = inj.report.widgetGuidRemap[String(ID_GRID)];
  const newTplAId = inj.report.widgetGuidRemap[String(ID_TPL_A)];
  const newTplARefId = inj.report.widgetGuidRemap[String(ID_TPL_A_REF)];
  const newTplBId = inj.report.widgetGuidRemap[String(ID_TPL_B)];
  assert.ok(newGridId && newTplAId && newTplARefId && newTplBId);

  const patchedTop = parseProtobuf(unwrapContainer(inj.buffer).body);
  const patchedF9 = parseRawF9(patchedTop.find(f => f.fieldNum === 9).value);
  assert.deepEqual(patchedF9.widgetById.get(newGridId).gridItemTemplateIds, [newTplAId]);
  assert.deepEqual(patchedF9.widgetById.get(newTplARefId).templateRefIds, [newTplBId]);
  assert.deepEqual(patchedF9.widgetById.get(newTplAId).infoRelatedGuids, [newTplBId]);
});

test('11. Post-remap structured GUID ledger & semantic Lua source calibration', () => {
  const oldTpl = 1073741854;
  const newTpl = 1073742111;
  const luaSrc = [
    '-- comment mentioning old guid 1073741854 must never change',
    'local CARD_TEMPLATE_GUID = 1073741854',
    'local instanceId = 1073741854 -- runtime instance id guard',
    'local width = 100',
    'local ctrl = game.InstantiateClientUIControl(1073741854, parent)',
    'local mystery = 1073741854',
  ].join('\n');

  // Safe mode: calibrates CARD_TEMPLATE_GUID & InstantiateClientUIControl, skips comment & instanceId, warns on bare mystery
  const safeRes = calibrateLuaSourceGuids(luaSrc, new Map([[oldTpl, newTpl]]), {
    mode: 'safe',
    relPath: 'src/shop.lua',
  });
  assert.equal(safeRes.changed, true);
  assert.equal(safeRes.replaced.length, 2);
  assert.equal(safeRes.skipped.length, 1);
  assert.equal(safeRes.uncalibrated.length, 1);
  assert.equal(safeRes.uncalibrated[0].line, 6);
  assert.ok(safeRes.source.includes('-- comment mentioning old guid 1073741854'));
  assert.ok(safeRes.source.includes(`local CARD_TEMPLATE_GUID = ${newTpl}`));
  assert.ok(safeRes.source.includes(`local instanceId = ${oldTpl}`));
  assert.ok(safeRes.source.includes(`game.InstantiateClientUIControl(${newTpl}, parent)`));
  assert.ok(safeRes.source.includes(`local mystery = ${oldTpl}`));

  // All mode: also calibrates bare exact GUID literal, still protects runtime instanceId & comment
  const allRes = calibrateLuaSourceGuids(luaSrc, new Map([[oldTpl, newTpl]]), {
    mode: 'all',
    relPath: 'src/shop.lua',
  });
  assert.equal(allRes.replaced.length, 3);
  assert.equal(allRes.uncalibrated.length, 0);
  assert.ok(allRes.source.includes(`local mystery = ${newTpl}`));
  assert.ok(allRes.source.includes(`local instanceId = ${oldTpl}`));

  // End-to-end inside injectGiaIntoGil with collision remap
  const mkInfoGuid = guid =>
    encodeField(502, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(11, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.VARINT, guid)),
      encodeField(501, WIRE_TYPE.VARINT, 1),
      encodeField(502, WIRE_TYPE.VARINT, 5),
    ]));
  const mkInfoIndex = idx =>
    encodeField(502, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(12, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.VARINT, idx)),
      encodeField(501, WIRE_TYPE.VARINT, 2),
      encodeField(502, WIRE_TYPE.VARINT, 6),
    ]));
  const mkName = n => encodeField(505, WIRE_TYPE.LEN, encodeField(12, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.LEN, n)));
  const f74Mount = encodeField(505, WIRE_TYPE.LEN, encodeField(503, WIRE_TYPE.LEN, encodeField(74, WIRE_TYPE.LEN, Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 1),
    encodeField(502, WIRE_TYPE.LEN, encodeField(1, WIRE_TYPE.LEN, encodeField(1, WIRE_TYPE.VARINT, 1073741860))),
  ]))));
  const wLayout = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 1073741825),
    mkInfoGuid(1073741825),
    mkName('默认布局'),
    encodeField(505, WIRE_TYPE.LEN, encodeField(503, WIRE_TYPE.LEN, encodeField(502, WIRE_TYPE.VARINT, 11))),
  ]);
  const wTpl = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, oldTpl),
    mkInfoGuid(oldTpl),
    mkInfoIndex(1),
    mkName('商品卡片'),
    encodeField(505, WIRE_TYPE.LEN, encodeField(503, WIRE_TYPE.LEN, encodeField(502, WIRE_TYPE.VARINT, 86))),
    encodeField(505, WIRE_TYPE.LEN, encodeField(503, WIRE_TYPE.LEN, encodeField(502, WIRE_TYPE.VARINT, 91))),
    f74Mount,
  ]);
  const scriptEntry = Buffer.concat([
    encodeField(1, WIRE_TYPE.VARINT, 1073741860),
    encodeField(2, WIRE_TYPE.LEN, 'shop'),
    encodeField(3, WIRE_TYPE.LEN, 'src/shop.lua'),
    encodeField(5, WIRE_TYPE.LEN, luaSrc),
  ]);
  const gilBuf = wrapContainer(
    Buffer.concat([
      encodeField(1, WIRE_TYPE.VARINT, 1073742001),
      encodeField(2, WIRE_TYPE.LEN, '校准测试关'),
      encodeField(9, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(501, WIRE_TYPE.LEN, encodePackedVarints([1073741825, oldTpl])),
        encodeField(502, WIRE_TYPE.LEN, wLayout),
        encodeField(502, WIRE_TYPE.LEN, wTpl),
      ])),
      encodeField(50, WIRE_TYPE.LEN, encodeField(1, WIRE_TYPE.LEN, scriptEntry)),
    ]),
    { kind: CONTAINER_KIND.GIL }
  );
  const gia = buildGiaFromGilUnits(gilBuf, { names: ['商品卡片'] });
  const inj = injectGiaIntoGil(gilBuf, gia.giaBuffer, {
    mode: 'add',
    conflictPolicy: 'remap-all',
    autoCalibrateLua: 'safe',
  });
  assert.equal(inj.verification.ok, true);
  assert.equal(inj.report.guidRemapLedger.hasRemaps, true);
  assert.equal(inj.report.guidRemapLedger.controlChanges.length, 1);
  assert.equal(inj.report.luaCalibration.totalReplaced, 2);
  assert.equal(inj.report.luaCalibration.totalUncalibrated, 1);
  assert.ok(inj.report.luaCalibration.calibrationPrompt.includes('1073741854'));
  const remappedTplId = inj.report.widgetGuidRemap[String(oldTpl)];
  const parsedOut = parseGil(inj.buffer);
  const outScript = parsedOut.scripts.find(s => s.relPath === 'src/shop.lua');
  assert.ok(outScript.source.includes(`local CARD_TEMPLATE_GUID = ${remappedTplId}`));
  assert.ok(outScript.source.includes(`local instanceId = ${oldTpl}`));
});

test('12. Read-only .gil server custom variables, signals, localization, global audio & CLI export', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'qxqy-readonly-ctx-'));
  try {
    // f5 SceneEntities with custom variable behavior (f1=1, f11 -> repeated f1 var)
    const varGold = Buffer.concat([
      encodeField(2, WIRE_TYPE.LEN, 'player_gold'),
      encodeField(3, WIRE_TYPE.VARINT, 3), // Int
      encodeField(6, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(1, WIRE_TYPE.VARINT, 3),
        encodeField(2, WIRE_TYPE.VARINT, 500),
      ])),
    ]);
    const varTitle = Buffer.concat([
      encodeField(2, WIRE_TYPE.LEN, 'stage_title'),
      encodeField(3, WIRE_TYPE.VARINT, 6), // String
      encodeField(6, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(1, WIRE_TYPE.VARINT, 6),
        encodeField(2, WIRE_TYPE.LEN, '试炼场'),
      ])),
    ]);
    const behCustomVars = Buffer.concat([
      encodeField(1, WIRE_TYPE.VARINT, 1),
      encodeField(2, WIRE_TYPE.VARINT, 1),
      encodeField(11, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(1, WIRE_TYPE.LEN, varGold),
        encodeField(1, WIRE_TYPE.LEN, varTitle),
      ])),
    ]);
    const entityRec = Buffer.concat([
      encodeField(1, WIRE_TYPE.VARINT, 10001),
      encodeField(2, WIRE_TYPE.LEN, '关卡实体'),
      encodeField(7, WIRE_TYPE.LEN, behCustomVars),
    ]);
    const f5Bytes = encodeField(1, WIRE_TYPE.LEN, entityRec);

    // f10 ServerNodeGraphs signal table (f5 -> repeated f1 signal record)
    const sigRec = Buffer.concat([
      encodeField(1, WIRE_TYPE.VARINT, 9001),
      encodeField(2, WIRE_TYPE.LEN, 'SIG_OPEN_SHOP'),
      encodeField(4, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(1, WIRE_TYPE.LEN, 'shopId'),
        encodeField(2, WIRE_TYPE.VARINT, 3),
      ])),
    ]);
    const f10Bytes = encodeField(5, WIRE_TYPE.LEN, encodeField(1, WIRE_TYPE.LEN, sigRec));

    // f35 Localization (7.2.0 editor layout f1.f1.{repeated f1: entry, f2: langVer, f3: enabledLangs})
    const locEntry = Buffer.concat([
      encodeField(1, WIRE_TYPE.LEN, 'UI_SHOP_TITLE'),
      encodeField(2, WIRE_TYPE.LEN, '星域商店'),
      encodeField(501, WIRE_TYPE.LEN, Buffer.from([2])),
    ]);
    const f35Inner = Buffer.concat([
      encodeField(1, WIRE_TYPE.LEN, locEntry),
      encodeField(2, WIRE_TYPE.VARINT, 2),
      encodeField(3, WIRE_TYPE.LEN, encodePackedVarints([1, 2])),
    ]);
    const f35Bytes = encodeField(1, WIRE_TYPE.LEN, encodeField(1, WIRE_TYPE.LEN, f35Inner));

    // f23 GlobalAudio
    const fadeBuf = Buffer.alloc(4);
    fadeBuf.writeFloatLE(1500, 0);
    const f23Bytes = Buffer.concat([
      encodeField(1, WIRE_TYPE.VARINT, 88001),
      encodeField(3, WIRE_TYPE.FIXED32, fadeBuf),
    ]);

    // f12 GlobalTimers
    const f12Bytes = encodeField(1, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(1, WIRE_TYPE.VARINT, 7701),
      encodeField(2, WIRE_TYPE.LEN, 'ROUND_COUNTDOWN'),
    ]));

    const gilBuf = wrapContainer(
      Buffer.concat([
        encodeField(1, WIRE_TYPE.VARINT, 1073742002),
        encodeField(2, WIRE_TYPE.LEN, '只读对账测试关'),
        encodeField(5, WIRE_TYPE.LEN, f5Bytes),
        encodeField(10, WIRE_TYPE.LEN, f10Bytes),
        encodeField(12, WIRE_TYPE.LEN, f12Bytes),
        encodeField(23, WIRE_TYPE.LEN, f23Bytes),
        encodeField(35, WIRE_TYPE.LEN, f35Bytes),
      ]),
      { kind: CONTAINER_KIND.GIL }
    );

    const ctx = extractGilReadonlyContext(gilBuf);
    assert.equal(ctx.summary.uniqueCustomVariableCount, 2);
    assert.deepEqual(ctx.customVariables.uniqueNames, ['player_gold', 'stage_title']);
    assert.equal(ctx.signals.count, 1);
    assert.equal(ctx.signals.entries[0].name, 'SIG_OPEN_SHOP');
    assert.equal(ctx.signals.entries[0].params[0].name, 'shopId');
    assert.equal(ctx.localization.count, 1);
    assert.equal(ctx.localization.entries[0].key, 'UI_SHOP_TITLE');
    assert.equal(ctx.localization.entries[0].previewText, '星域商店');
    assert.equal(ctx.globalAudio.count, 1);
    assert.equal(ctx.globalAudio.audioIds[0], 88001);
    assert.equal(ctx.globalTimers.names[0], 'ROUND_COUNTDOWN');

    const luaRef = formatReadonlyContextLuaTemplate(ctx);
    assert.ok(luaRef.includes('SIG_OPEN_SHOP'));
    assert.ok(luaRef.includes('player_gold'));
    assert.ok(luaRef.includes('UI_SHOP_TITLE'));
    assert.ok(luaRef.includes('88001'));

    // CLI readonly-context end-to-end
    const gilPath = join(tmp, 'ctx.gil');
    const jsonOut = join(tmp, 'ctx.json');
    const luaOut = join(tmp, 'stage-ref.lua');
    writeFileSync(gilPath, gilBuf);
    const cliPath = join(repoRoot, 'lib', 'gil-parser', 'cli.mjs');
    const cliRes = JSON.parse(
      execFileSync(
        process.execPath,
        [cliPath, 'readonly-context', gilPath, '--out', jsonOut, '--lua-out', luaOut],
        { encoding: 'utf8' }
      )
    );
    assert.equal(cliRes.ok, true);
    assert.ok(existsSync(jsonOut));
    assert.ok(existsSync(luaOut));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('13. Static Lua audit catches misspelled serverGet/serverSend names against gil-context', () => {
  const readonlyCtx = {
    customVariables: { uniqueNames: ['player_gold', 'stage_title', 'round_index'] },
    signals: { uniqueNames: ['SIG_OPEN_SHOP', 'SIG_BUY_ITEM'] },
  };
  const sampleLua = [
    '-- serverGet("ignored_comment_var")',
    '--[[',
    '  serverSend("IGNORED_BLOCK_SIGNAL")',
    ']]',
    'local gold = serverGet("player_gold")',
    'local badVar = serverGet("player_glod")',
    'local dyn = serverGet(dynamicKey)',
    'serverSend("SIG_OPEN_SHOP", { id = 1 })',
    'serverSend("SIG_OPNE_SHOP", { id = 2 })',
    'game.GetCustomVariable(self, "stage_title")',
    'game.SendSignal("SIG_BUY_ITME")',
  ].join('\n');

  const report = auditLuaAgainstReadonlyContext(
    [{ path: 'lua/shop.lua', source: sampleLua }],
    readonlyCtx
  );

  assert.equal(report.ok, false);
  assert.equal(report.summary.filesScanned, 1);
  assert.equal(report.summary.totalStaticReferences, 6);
  assert.equal(report.summary.dynamicReferenceCount, 1);
  assert.equal(report.summary.issueCount, 3);
  assert.deepEqual(report.summary.matchedVariables, ['player_gold', 'stage_title']);
  assert.deepEqual(report.summary.matchedSignals, ['SIG_OPEN_SHOP']);

  const badVarIssue = report.issues.find(i => i.name === 'player_glod');
  assert.ok(badVarIssue);
  assert.equal(badVarIssue.line, 6);
  assert.equal(badVarIssue.code, 'UNKNOWN_SERVER_VARIABLE');
  assert.ok(badVarIssue.suggestions.includes('player_gold'));

  const badSig1 = report.issues.find(i => i.name === 'SIG_OPNE_SHOP');
  assert.ok(badSig1);
  assert.equal(badSig1.line, 9);
  assert.ok(badSig1.suggestions.includes('SIG_OPEN_SHOP'));

  const badSig2 = report.issues.find(i => i.name === 'SIG_BUY_ITME');
  assert.ok(badSig2);
  assert.ok(badSig2.suggestions.includes('SIG_BUY_ITEM'));
});

test('14. Play-ready .gil -> simulator extraction: require closure, default_import_file paths, serverLogic & multi-server containers', () => {
  // 14a. Lua require closure resolves transitive default_import_file & dotted/slashed paths
  const mockScripts = [
    {
      id: 1073742100,
      displayName: 'main',
      relPath: 'main.lua',
      source: [
        '-- require("ignored_comment")',
        'local helper = require("default_import_file/helper")',
        'local score = game.GetCustomVariable(Enum.CustomVariableEntityType.Level, "stage_score")',
        'local hp = game.GetCustomVariable(Enum.CustomVariableEntityType.PlayerSelf, "player_hp")',
        'game.SendClientScriptSignal("OnDiceRoll", 6)',
      ].join('\n'),
    },
    {
      id: 1073742101,
      displayName: 'helper',
      relPath: 'helper.lua',
      source: 'local u = require("sub.util")\nreturn { add = u.add }\n',
    },
    {
      id: 1073742102,
      displayName: 'util',
      relPath: 'sub/util.lua',
      source: 'return { add = function(a, b) return a + b end }\n',
    },
    {
      id: 1073742103,
      displayName: 'unused',
      relPath: 'unused.lua',
      source: 'return {}\n',
    },
  ];
  assert.deepEqual(extractLuaRequireTargets(mockScripts[0].source), ['default_import_file/helper']);
  const closure = resolveScriptRequireClosure(mockScripts, [1073742100]);
  assert.deepEqual(closure.mountedScriptIds, [1073742100]);
  assert.deepEqual(closure.autoIncludedScriptIds, [1073742101, 1073742102]);
  assert.ok(!closure.includedScriptIds.includes(1073742103));

  // 14b. buildServerLogicFromGilContext maps f4/f5 custom vars & f10/Lua signals to valid v0.7.2 serverLogic
  const fakeReadonlyCtx = {
    customVariables: {
      summary: [
        {
          name: 'stage_score',
          varType: 3,
          varTypeName: 'Int',
          owners: [{ scope: 'entity', ownerId: 100, ownerName: '关卡实体', defaultValue: 42 }],
        },
        {
          name: 'player_hp',
          varType: 3,
          varTypeName: 'Int',
          owners: [{ scope: 'prefab', ownerId: 200, ownerName: '玩家实体', defaultValue: 100 }],
        },
      ],
    },
    signals: {
      entries: [
        { id: 1, name: 'OnDiceRoll', params: [{ name: 'face', varType: 3, varTypeName: 'Int' }] },
      ],
    },
  };
  const serverLogic = buildServerLogicFromGilContext(fakeReadonlyCtx, mockScripts);
  assert.equal(serverLogic.version, 1);
  assert.equal(serverLogic.enabled, true);
  const levelRule = serverLogic.rules.find(r => r.event === 'entityCreated' && r.entityType === 'Level');
  const playerRule = serverLogic.rules.find(r => r.event === 'entityCreated' && r.entityType === 'PlayerSelf');
  const sigRule = serverLogic.rules.find(r => r.event === 'signal' && r.signalName === 'OnDiceRoll');
  assert.ok(levelRule);
  assert.equal(levelRule.actions[0].name, 'stage_score');
  assert.equal(levelRule.actions[0].value, 42);
  assert.ok(playerRule);
  assert.equal(playerRule.actions[0].name, 'player_hp');
  assert.equal(playerRule.actions[0].value, 100);
  assert.ok(sigRule);
  assert.equal(sigRule.enabled, false);
  assert.equal(sigRule.entityType, 'PlayerSelf');
  assert.deepEqual(sigRule.actions[0].params, [{ fromSignalParam: 'face' }]);
  assert.deepEqual(serverLogic.signalSchemas, [
    { name: 'OnDiceRoll', params: [{ name: 'face', type: 'Int' }] },
  ]);
  assert.equal(serverLogic.variables?.version, 1);
  assert.ok(serverLogic.variables.defs.some(d => d.entityType === 'Level' && d.name === 'stage_score' && d.type === 'Int' && d.default === 42));
  assert.ok(serverLogic.variables.defs.some(d => d.entityType === 'PlayerSelf' && d.name === 'player_hp' && d.type === 'Int' && d.default === 100));

  // 14c. Full extractGilUiBundle with 2 server containers + transitive Lua require + serverLogic
  const tmpDir = mkdtempSync(join(tmpdir(), 'gil-play-ready-'));
  try {
    const makeWidget = ({ id, name, parentId = null, children = [], kindCodes = [], rootChildRef = null, mountedScriptIds = [] }) => {
      const parts = [encodeField(501, WIRE_TYPE.VARINT, id)];
      if (children.length > 0) parts.push(encodeField(503, WIRE_TYPE.LEN, encodePackedVarints(children)));
      if (parentId !== null) parts.push(encodeField(504, WIRE_TYPE.VARINT, parentId));
      parts.push(
        encodeField(505, WIRE_TYPE.LEN, encodeField(12, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.LEN, name)))
      );
      const detailParts = kindCodes.map(k => encodeField(502, WIRE_TYPE.VARINT, k));
      if (rootChildRef !== null) {
        detailParts.push(encodeField(73, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.VARINT, rootChildRef)));
      }
      if (mountedScriptIds.length > 0) {
        detailParts.push(
          encodeField(
            74,
            WIRE_TYPE.LEN,
            Buffer.concat(mountedScriptIds.map(sid => encodeField(502, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.VARINT, sid))))
          )
        );
      }
      parts.push(encodeField(505, WIRE_TYPE.LEN, encodeField(503, WIRE_TYPE.LEN, Buffer.concat(detailParts))));
      return Buffer.concat(parts);
    };

    const layout = makeWidget({ id: 1073741825, name: '默认布局', children: [1073741840, 1073741850], kindCodes: [11] });
    const sc1 = makeWidget({ id: 1073741840, name: '容器A', parentId: 1073741825, kindCodes: [82], rootChildRef: 1073741841 });
    const root1 = makeWidget({ id: 1073741841, name: 'RootA', parentId: 1073741840, kindCodes: [91], mountedScriptIds: [1073742100] });
    const sc2 = makeWidget({ id: 1073741850, name: '容器B', parentId: 1073741825, kindCodes: [82], rootChildRef: 1073741851 });
    const root2 = makeWidget({ id: 1073741851, name: 'RootB', parentId: 1073741850, kindCodes: [91] });

    const f9 = Buffer.concat([
      encodeField(501, WIRE_TYPE.LEN, encodePackedVarints([1073741825])),
      encodeField(502, WIRE_TYPE.LEN, layout),
      encodeField(502, WIRE_TYPE.LEN, sc1),
      encodeField(502, WIRE_TYPE.LEN, root1),
      encodeField(502, WIRE_TYPE.LEN, sc2),
      encodeField(502, WIRE_TYPE.LEN, root2),
    ]);
    const f50 = Buffer.concat(
      mockScripts.map(sc =>
        encodeField(
          1,
          WIRE_TYPE.LEN,
          Buffer.concat([
            encodeField(1, WIRE_TYPE.VARINT, sc.id),
            encodeField(2, WIRE_TYPE.LEN, sc.displayName),
            encodeField(3, WIRE_TYPE.LEN, sc.relPath),
            encodeField(5, WIRE_TYPE.LEN, sc.source),
          ])
        )
      )
    );
    const gilBuf = wrapContainer(
      Buffer.concat([
        encodeField(1, WIRE_TYPE.VARINT, 1073741830),
        encodeField(2, WIRE_TYPE.LEN, 'PlayReadyStage'),
        encodeField(9, WIRE_TYPE.LEN, f9),
        encodeField(50, WIRE_TYPE.LEN, f50),
      ]),
      { kind: CONTAINER_KIND.GIL }
    );
    const gilPath = join(tmpDir, 'playready.gil');
    writeFileSync(gilPath, gilBuf);

    const outDir = join(tmpDir, 'extracted');
    const bundle = extractGilUiBundle(gilPath, outDir, {
      all: true,
      includeAllScripts: false,
      includeRequireClosure: true,
      includeServerLogic: true,
    });

    const saveObj = JSON.parse(readFileSync(bundle.savePath, 'utf8'));
    // Paths keep original relPath without 'lua/' prefix so default_import_file/... works directly
    const scriptPaths = saveObj.assets.scripts.map(s => s.path).sort();
    assert.deepEqual(scriptPaths, ['helper.lua', 'main.lua', 'sub/util.lua']);
    // Both server containers are preserved under a single wrapper container (required by upstream Va()) & forceShowCursor enabled
    assert.equal(saveObj.assets.server.root.name, '容器A');
    assert.equal(saveObj.assets.server.root.children.length, 1);
    const mergedRoot = saveObj.assets.server.root.children[0];
    assert.equal(mergedRoot.kind, 'container');
    assert.equal(mergedRoot.showCursor, true);
    assert.ok(mergedRoot.children.some(c => c.name === 'RootA' && c.showCursor === true));
    assert.ok(mergedRoot.children.some(c => c.name === '容器B' && c.kind === 'container' && c.showCursor === true));
    // serverLogic is populated from Lua GetCustomVariable / SendClientScriptSignal
    assert.equal(saveObj.serverLogic.version, 1);
    assert.ok(saveObj.serverLogic.rules.some(r => r.event === 'entityCreated' && r.entityType === 'Level'));
    assert.ok(saveObj.serverLogic.rules.some(r => r.event === 'entityCreated' && r.entityType === 'PlayerSelf'));
    assert.ok(saveObj.serverLogic.rules.some(r => r.event === 'signal' && r.signalName === 'OnDiceRoll'));

    // 14d. Reversible simulator compat shims (inline/semicolon imageType + numeric alignment) round-trip losslessly
    const sampleImageLua = [
      '    c.imageType = mode',
      '    u.i.imageType = Enum.ImageType.Basic -- inline comment',
      '    d.c.imageType=Enum.ImageType.Basic;d.root:SetLocalScale(1,1,1)',
      "    if ok then fill:SetImage(Enum.ImageSource.StaticReference,id);fill.imageType=Enum.ImageType.Basic end",
      '    ctrl.horizontalAlignment = 1',
      '    ctrl.verticalAlignment = 2',
      '    -- c.imageType = commented_out',
    ].join('\n');
    const shimmed = applySimulatorLuaCompatShim(sampleImageLua);
    assert.equal(shimmed.count, 6);
    assert.ok(shimmed.source.includes('pcall(function() c.imageType = mode end) --[[qxqy-sim-compat]]'));
    assert.ok(shimmed.source.includes('pcall(function() u.i.imageType = Enum.ImageType.Basic end) --[[qxqy-sim-compat]] -- inline comment'));
    assert.ok(shimmed.source.includes('pcall(function() d.c.imageType=Enum.ImageType.Basic end) --[[qxqy-sim-compat]];d.root:SetLocalScale(1,1,1)'));
    assert.ok(shimmed.source.includes('fill:SetImage(Enum.ImageSource.StaticReference,id);pcall(function() fill.imageType=Enum.ImageType.Basic end) --[[qxqy-sim-compat]] end'));
    assert.ok(shimmed.source.includes('ctrl.horizontalAlignment = Enum.TextHorizontalAlignment.Middle--[[qxqy-sim-compat:1]]'));
    assert.ok(shimmed.source.includes('ctrl.verticalAlignment = Enum.TextVerticalAlignment.Bottom--[[qxqy-sim-compat:2]]'));
    assert.equal(stripSimulatorLuaCompatShim(shimmed.source), sampleImageLua);

    // 14e. Server custom variable types normalize GUID -> Guid, support 1.0.x Faction, and drop unknown types
    const slNormalized = buildServerLogicFromGilContext({
      customVariables: {
        summary: [
          { name: 'TargetGuid', varTypeName: 'GUID', owners: [{ ownerName: '关卡', defaultValue: 123 }] },
          { name: 'GuidArr', varTypeName: 'GUIDList', owners: [{ ownerName: '关卡', defaultValue: null }] },
          { name: 'Camp', varTypeName: 'Faction', owners: [{ ownerName: '关卡', defaultValue: 1 }] },
          { name: 'Mystery', varTypeName: 'Type#99', owners: [{ ownerName: '关卡', defaultValue: 0 }] },
        ],
      },
      signals: { entries: [] },
    }, []);
    const initActions = slNormalized.rules.find(r => r.id === 'gil-init-level')?.actions || [];
    assert.equal(initActions.find(a => a.name === 'TargetGuid')?.variableType, 'Guid');
    assert.equal(initActions.find(a => a.name === 'GuidArr')?.variableType, 'GuidList');
    assert.equal(initActions.find(a => a.name === 'Camp')?.variableType, 'Faction');
    assert.equal(initActions.find(a => a.name === 'Mystery')?.variableType, undefined);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('15. New-format sparse blank .gil (f34=1, f41=5, no f9/f50): parse, lossless no-op, script upsert, and auto-synthesized layout GIA inject', () => {
  // Construct an exact replica of a newly exported blank sparse .gil (78 bytes, f34=1, f41=5, no f9/f50)
  const sparseBody = Buffer.concat([
    encodeField(1, WIRE_TYPE.VARINT, 1073741941),
    encodeField(2, WIRE_TYPE.LEN, '测试_存档'),
    encodeField(34, WIRE_TYPE.VARINT, 1),
    encodeField(39, WIRE_TYPE.VARINT, 109928997),
    encodeField(40, WIRE_TYPE.VARINT, 1797397885),
    encodeField(41, WIRE_TYPE.VARINT, 5),
    encodeField(52, WIRE_TYPE.VARINT, 1073741941),
    encodeField(53, WIRE_TYPE.VARINT, 1797397851),
  ]);
  const sparseGil = wrapContainer(sparseBody, { kind: CONTAINER_KIND.GIL });
  assert.equal(sparseGil.length, 78);

  // 15a. Parse metadata & format flag
  const parsed = parseGil(sparseGil);
  assert.equal(parsed.stageId, 1073741941);
  assert.equal(parsed.levelName, '测试_存档');
  assert.equal(parsed.schemaVersion, 5);
  assert.equal(parsed.archiveFormatFlag, 1);
  assert.equal(parsed.isSparseArchive, true);
  assert.equal(parsed.sections.find(s => s.fieldNum === 34)?.name, 'ArchiveFormatFlag');
  assert.equal(parsed.scripts.length, 0);
  assert.equal(parsed.ui.widgets.length, 0);

  // 15b. No-op repack is 100% byte-for-byte identical
  const noop = patchGil(sparseGil, {}, { verify: true });
  assert.equal(noop.verification?.ok, true);
  assert.ok(noop.buffer.equals(sparseGil));

  // 15c. Upserting a Lua script creates f50 cleanly and preserves all 8 original top fields
  const withScript = patchGil(
    sparseGil,
    { scripts: [{ op: 'upsert', relPath: 'main.lua', displayName: 'main', source: 'print("ok")\n' }] },
    { verify: true }
  );
  assert.equal(withScript.verification?.ok, true);
  const parsedWithScript = parseGil(withScript.buffer);
  assert.equal(parsedWithScript.scripts.length, 1);
  assert.equal(parsedWithScript.scripts[0].relPath, 'main.lua');

  // 15d. Injecting a .gia with a server container into a sparse blank .gil auto-synthesizes 默认布局 (1073741825)
  const makeWidget = ({ id, name, parentId = null, children = [], kindCodes = [], rootChildRef = null }) => {
    const parts = [encodeField(501, WIRE_TYPE.VARINT, id)];
    if (children.length > 0) parts.push(encodeField(503, WIRE_TYPE.LEN, encodePackedVarints(children)));
    if (parentId !== null) parts.push(encodeField(504, WIRE_TYPE.VARINT, parentId));
    parts.push(
      encodeField(505, WIRE_TYPE.LEN, encodeField(12, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.LEN, name)))
    );
    const detailParts = kindCodes.map(k => encodeField(502, WIRE_TYPE.VARINT, k));
    if (rootChildRef !== null) {
      detailParts.push(encodeField(73, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.VARINT, rootChildRef)));
    }
    parts.push(encodeField(505, WIRE_TYPE.LEN, encodeField(503, WIRE_TYPE.LEN, Buffer.concat(detailParts))));
    return Buffer.concat(parts);
  };

  const srcLayout = makeWidget({ id: 1073741825, name: '默认布局', children: [1073741860], kindCodes: [11] });
  const srcSc = makeWidget({ id: 1073741860, name: '新面板容器', parentId: 1073741825, kindCodes: [82], rootChildRef: 1073741861 });
  const srcRoot = makeWidget({ id: 1073741861, name: 'PanelRoot', parentId: 1073741860, kindCodes: [91] });
  const srcGil = wrapContainer(
    Buffer.concat([
      encodeField(1, WIRE_TYPE.VARINT, 1073741830),
      encodeField(2, WIRE_TYPE.LEN, 'SourceStage'),
      encodeField(
        9,
        WIRE_TYPE.LEN,
        Buffer.concat([
          encodeField(501, WIRE_TYPE.LEN, encodePackedVarints([1073741825])),
          encodeField(502, WIRE_TYPE.LEN, srcLayout),
          encodeField(502, WIRE_TYPE.LEN, srcSc),
          encodeField(502, WIRE_TYPE.LEN, srcRoot),
        ])
      ),
    ]),
    { kind: CONTAINER_KIND.GIL }
  );

  const builtGia = buildGiaFromGilUnits(srcGil, { all: true });
  const injected = injectGiaIntoGil(sparseGil, builtGia.giaBuffer, { mode: 'add', verify: true });
  assert.equal(injected.verification?.ok, true);
  assert.deepEqual(injected.report.synthesizedDefaultLayout, { id: 1073741825, name: '默认布局' });

  const reparsedCatalog = catalogGilUiUnits(injected.buffer);
  assert.equal(reparsedCatalog.defaultLayoutId, 1073741825);
  assert.equal(reparsedCatalog.serverContainers.length, 1);
  assert.equal(reparsedCatalog.serverContainers[0].name, '新面板容器');
  assert.equal(reparsedCatalog.serverContainers[0].layoutParentId, 1073741825);
});

test('16. Upstream 1.0.x conversion upgrades: variables.defs, signalSchemas, playerCount, save/mirror guards, animation/fullscreen, and zero-omitted RectTransform', () => {
  // 16a. buildServerLogicFromGilContext: 1.0.x variables.defs + signalSchemas + playerCount + reserved player var guards
  const richCtx = {
    levelSettings: { playerCount: 4, factionCount: 2, present: true },
    customVariables: {
      summary: [
        {
          name: 'team_faction',
          varType: 13,
          varTypeName: 'Faction',
          owners: [{ scope: 'entity', ownerId: 1, ownerName: '关卡实体', defaultValue: 2 }],
        },
        {
          name: 'spawn_pos',
          varType: 12,
          varTypeName: 'Vector3',
          owners: [{ scope: 'entity', ownerId: 1, ownerName: '关卡实体', defaultValue: { x: 1.5, y: 2, z: -3 } }],
        },
        {
          name: 'bag_dict',
          varType: 20,
          varTypeName: 'Dict',
          dictKeyType: 'String',
          dictValueType: 'Int',
          owners: [{ scope: 'prefab', ownerId: 2, ownerName: '玩家实体', defaultValue: {} }],
        },
        {
          name: 'overflow_int',
          varType: 3,
          varTypeName: 'Int',
          owners: [{ scope: 'entity', ownerId: 1, ownerName: '关卡实体', defaultValue: 999999999999 }],
        },
        {
          name: '1_chip_1',
          varType: 26,
          varTypeName: 'StructList',
          owners: [{ scope: 'prefab', ownerId: 2, ownerName: '玩家实体', defaultValue: [] }],
        },
        {
          name: '2_mirror_1',
          varType: 25,
          varTypeName: 'Struct',
          owners: [{ scope: 'prefab', ownerId: 2, ownerName: '玩家实体', defaultValue: {} }],
        },
      ],
    },
    signals: {
      entries: [
        {
          id: 10,
          name: 'BuyItem',
          params: [
            { name: '0', varType: 3, varTypeName: 'Int' },
            { name: 'itemGuid', varType: 2, varTypeName: 'GUID' },
          ],
        },
      ],
    },
  };
  const luaScripts = [
    {
      source: `
        local p12 = game.GetGlobalCustomVariableValue(Enum.CustomVariableEntityType.Player12, "player_ready")
        local chip = game.GetGlobalCustomVariableValue(Enum.CustomVariableEntityType.PlayerSelf, "1_chip_1")
        game.SendClientScriptSignal("BuyItem", 1, 1073741825)
      `,
    },
  ];
  const sl = buildServerLogicFromGilContext(richCtx, luaScripts);
  assert.equal(sl.version, 1);
  assert.equal(sl.playerCount, 12, 'should infer max(f11=4, Lua Player12=12)');
  assert.deepEqual(sl.signalSchemas, [
    {
      name: 'BuyItem',
      params: [
        { name: 'param_1', type: 'Int' },
        { name: 'itemGuid', type: 'Guid' },
      ],
    },
  ]);
  // Reserved player vars 1_chip_1 & 2_mirror_1 must NOT appear in variables.defs
  assert.ok(!sl.variables.defs.some(d => d.name === '1_chip_1' || d.name === '2_mirror_1'));
  // Faction, Vector3, Dict, clamped Int32, and Lua Player12 var must be in variables.defs
  assert.ok(sl.variables.defs.some(d => d.name === 'team_faction' && d.type === 'Faction' && d.default === 2));
  assert.ok(sl.variables.defs.some(d => d.name === 'spawn_pos' && d.type === 'Vector3' && d.default.x === 1.5 && d.default.z === -3));
  assert.ok(sl.variables.defs.some(d => d.name === 'bag_dict' && d.type === 'Dict' && d.keyType === 'String' && d.valueType === 'Int'));
  assert.ok(sl.variables.defs.some(d => d.name === 'overflow_int' && d.type === 'Int' && d.default === 2147483647));
  assert.ok(sl.variables.defs.some(d => d.entityType === 'PlayerSelf' && d.name === 'player_ready' && d.type === 'Int'));
  // Auto-scaffolded saveStructs/saveTemplates & mirrorCenter
  assert.equal(sl.variables.activeTemplateIndex, 1);
  assert.equal(sl.variables.saveTemplates.length, 1);
  assert.equal(sl.variables.saveTemplates[0].index, 1);
  assert.ok(sl.mirrorCenter && sl.mirrorCenter.activeTemplateId === 0);
  assert.deepEqual(
    Object.keys(sl.mirrorCenter).sort(),
    ['activeTemplateId', 'notificationTemplates', 'notifications', 'players', 'templates']
  );
  assert.deepEqual(sl.mirrorCenter.notificationTemplates, []);
  assert.deepEqual(sl.mirrorCenter.notifications, []);

  // Explicit playerCount override
  const slOverride = buildServerLogicFromGilContext(richCtx, luaScripts, { playerCount: 8 });
  assert.equal(slOverride.playerCount, 8);

  // 16b. Widget conversion: animation (string ID + layer enum), fullscreen (animationId),
  // and RectTransform zero-omission (present pivot/scale submessage omits 0 component)
  const float32Buf = v => {
    const b = Buffer.alloc(4);
    b.writeFloatLE(v, 0);
    return b;
  };
  // Present scale with only y=1, z=1 (x=0 omitted) and present pivot with only y=0.5 (x=0 omitted)
  const rtMsg = Buffer.concat([
    encodeField(501, WIRE_TYPE.LEN, Buffer.concat([
      encodeField(2, WIRE_TYPE.FIXED32, float32Buf(1)),
      encodeField(3, WIRE_TYPE.FIXED32, float32Buf(1)),
    ])),
    encodeField(506, WIRE_TYPE.LEN, encodeField(502, WIRE_TYPE.FIXED32, float32Buf(0.5))),
  ]);
  const transformDetail = encodeField(
    13,
    WIRE_TYPE.LEN,
    encodeField(
      12,
      WIRE_TYPE.LEN,
      encodeField(501, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(501, WIRE_TYPE.VARINT, 0),
        encodeField(502, WIRE_TYPE.LEN, rtMsg),
      ]))
    )
  );
  const animEffectSlot = Buffer.concat([
    encodeField(501, WIRE_TYPE.VARINT, 200105),
    encodeField(502, WIRE_TYPE.VARINT, 1),
    encodeField(503, WIRE_TYPE.VARINT, 1),
  ]);
  const makeTestWidget = ({ id, name, parentId = null, children = [], kindCodes = [], extraDetails = [] }) => {
    const parts = [encodeField(501, WIRE_TYPE.VARINT, id)];
    if (children.length > 0) parts.push(encodeField(503, WIRE_TYPE.LEN, encodePackedVarints(children)));
    if (parentId !== null) parts.push(encodeField(504, WIRE_TYPE.VARINT, parentId));
    parts.push(encodeField(505, WIRE_TYPE.LEN, encodeField(12, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.LEN, name))));
    const details = [...kindCodes.map(k => encodeField(502, WIRE_TYPE.VARINT, k)), ...extraDetails];
    parts.push(encodeField(505, WIRE_TYPE.LEN, encodeField(503, WIRE_TYPE.LEN, Buffer.concat(details))));
    return Buffer.concat(parts);
  };

  const wLayout = makeTestWidget({ id: 1073741825, name: '默认布局', children: [1073741860], kindCodes: [11] });
  const wSc = makeTestWidget({
    id: 1073741860,
    name: '特效测试容器',
    parentId: 1073741825,
    kindCodes: [82],
    extraDetails: [encodeField(73, WIRE_TYPE.LEN, encodeField(501, WIRE_TYPE.VARINT, 1073741861))],
  });
  const wRoot = makeTestWidget({
    id: 1073741861,
    name: 'Root',
    parentId: 1073741860,
    children: [1073741862, 1073741863],
    kindCodes: [91],
    extraDetails: [transformDetail],
  });
  const wAnim = makeTestWidget({
    id: 1073741862,
    name: 'SpawnFx',
    parentId: 1073741861,
    kindCodes: [98],
    extraDetails: [encodeField(86, WIRE_TYPE.LEN, animEffectSlot)],
  });
  const wFull = makeTestWidget({
    id: 1073741863,
    name: 'ScreenFx',
    parentId: 1073741861,
    kindCodes: [99],
    extraDetails: [encodeField(87, WIRE_TYPE.LEN, '300201')],
  });

  // Also include f11 LevelSettings with playerCount=6 and f4 Vector3/IntList custom vars
  const vec3Val = encodeField(
    6,
    WIRE_TYPE.LEN,
    Buffer.concat([
      encodeField(1, WIRE_TYPE.VARINT, 12),
      encodeField(2, WIRE_TYPE.LEN, encodeField(1, WIRE_TYPE.LEN, Buffer.concat([
        encodeField(1, WIRE_TYPE.FIXED32, float32Buf(3.5)),
        encodeField(3, WIRE_TYPE.FIXED32, float32Buf(-1.25)),
      ]))),
    ])
  );
  const intListVal = encodeField(
    6,
    WIRE_TYPE.LEN,
    Buffer.concat([
      encodeField(1, WIRE_TYPE.VARINT, 7),
      encodeField(2, WIRE_TYPE.LEN, encodeField(1, WIRE_TYPE.LEN, encodePackedVarints([10, 20, 30]))),
    ])
  );
  const f4Prefabs = encodeField(
    1,
    WIRE_TYPE.LEN,
    Buffer.concat([
      encodeField(1, WIRE_TYPE.VARINT, 500),
      encodeField(2, WIRE_TYPE.LEN, '关卡实体'),
      encodeField(
        7,
        WIRE_TYPE.LEN,
        Buffer.concat([
          encodeField(1, WIRE_TYPE.VARINT, 1),
          encodeField(
            11,
            WIRE_TYPE.LEN,
            Buffer.concat([
              encodeField(1, WIRE_TYPE.LEN, Buffer.concat([
                encodeField(2, WIRE_TYPE.LEN, 'origin_vec'),
                encodeField(3, WIRE_TYPE.VARINT, 12),
                vec3Val,
              ])),
              encodeField(1, WIRE_TYPE.LEN, Buffer.concat([
                encodeField(2, WIRE_TYPE.LEN, 'wave_ids'),
                encodeField(3, WIRE_TYPE.VARINT, 7),
                intListVal,
              ])),
            ])
          ),
        ])
      ),
    ])
  );
  const f11Settings = encodeField(2, WIRE_TYPE.VARINT, 6);
  const gilBuf = wrapContainer(
    Buffer.concat([
      encodeField(1, WIRE_TYPE.VARINT, 1073741840),
      encodeField(2, WIRE_TYPE.LEN, 'Upgrade10xStage'),
      encodeField(4, WIRE_TYPE.LEN, f4Prefabs),
      encodeField(
        9,
        WIRE_TYPE.LEN,
        Buffer.concat([
          encodeField(501, WIRE_TYPE.LEN, encodePackedVarints([1073741825])),
          encodeField(502, WIRE_TYPE.LEN, wLayout),
          encodeField(502, WIRE_TYPE.LEN, wSc),
          encodeField(502, WIRE_TYPE.LEN, wRoot),
          encodeField(502, WIRE_TYPE.LEN, wAnim),
          encodeField(502, WIRE_TYPE.LEN, wFull),
        ])
      ),
      encodeField(11, WIRE_TYPE.LEN, f11Settings),
    ]),
    { kind: CONTAINER_KIND.GIL }
  );

  const ctx = extractGilReadonlyContext(gilBuf);
  assert.equal(ctx.levelSettings.playerCount, 6);
  assert.equal(ctx.summary.playerCount, 6);
  const vecVar = ctx.customVariables.entries.find(e => e.name === 'origin_vec');
  assert.deepEqual(vecVar.defaultValue, { x: 3.5, y: 0, z: -1.25 });
  const listVar = ctx.customVariables.entries.find(e => e.name === 'wave_ids');
  assert.deepEqual(listVar.defaultValue, [10, 20, 30]);

  const built = buildGiaFromGilUnits(gilBuf, { all: true });
  const save = convertGiaToSimulatorSave(built.giaBuffer, {
    serverLogic: buildServerLogicFromGilContext(ctx, built.scripts),
  });
  const rootNode = save.assets.server.root.children[0];
  assert.deepEqual(rootNode.transformByPlatform.KEYBOARD.scale, { x: 0, y: 1, z: 1 });
  assert.deepEqual(rootNode.transformByPlatform.KEYBOARD.pivot, { x: 0, y: 0.5 });

  const animNode = rootNode.children.find(c => c.name === 'SpawnFx');
  assert.equal(animNode.animationId, '200105');
  assert.equal(animNode.playSoundEffect, true);
  assert.equal(animNode.layer, 'BelowAllControls');

  const fullNode = rootNode.children.find(c => c.name === 'ScreenFx');
  assert.equal(fullNode.animationId, '300201');
  assert.equal(fullNode.giaRaw.fullscreenEffectSlot, '300201');

  assert.equal(save.serverLogic.playerCount, 6);
  assert.ok(save.serverLogic.variables.defs.some(d => d.name === 'origin_vec' && d.type === 'Vector3' && d.default.x === 3.5));
  assert.ok(save.serverLogic.variables.defs.some(d => d.name === 'wave_ids' && d.type === 'IntList' && d.default.length === 3));
});

test('17. v1.4.2 review regressions: auditGilLuaReferences reads assets.scripts & computeGilUiInjectDiff maps ledger/kinds', () => {
  const f4Prefabs = encodeField(
    1,
    WIRE_TYPE.LEN,
    Buffer.concat([
      encodeField(1, WIRE_TYPE.VARINT, 1001),
      encodeField(2, WIRE_TYPE.LEN, 'StagePrefab'),
      encodeField(
        7,
        WIRE_TYPE.LEN,
        Buffer.concat([
          encodeField(1, WIRE_TYPE.VARINT, 1),
          encodeField(
            11,
            WIRE_TYPE.LEN,
            encodeField(1, WIRE_TYPE.LEN, Buffer.concat([
              encodeField(2, WIRE_TYPE.LEN, 'gold_count'),
              encodeField(3, WIRE_TYPE.VARINT, 3),
            ]))
          ),
        ])
      ),
    ])
  );
  const gilBuf = wrapContainer(
    Buffer.concat([
      encodeField(1, WIRE_TYPE.VARINT, 1073741841),
      encodeField(2, WIRE_TYPE.LEN, 'AuditDiffStage'),
      encodeField(4, WIRE_TYPE.LEN, f4Prefabs),
    ]),
    { kind: CONTAINER_KIND.GIL }
  );

  const tmpDir = mkdtempSync(join(tmpdir(), 'qxqy-v142-reg-'));
  try {
    const savePath = join(tmpDir, 'demo.save.json');
    writeFileSync(
      savePath,
      JSON.stringify({
        assets: {
          scripts: [
            {
              id: 's1',
              name: 'main.lua',
              path: 'main.lua',
              source: 'local a = serverGet("gold_count")\nlocal b = serverGet("gold_cuont")\n',
            },
          ],
        },
      }),
      'utf8'
    );
    const audit = auditGilLuaReferences(gilBuf, { savePath });
    assert.equal(audit.summary.filesScanned, 1);
    assert.equal(audit.summary.issueCount, 1);
    assert.equal(audit.issues[0].name, 'gold_cuont');
    assert.ok(audit.issues[0].suggestions.includes('gold_count'));

    const ledger = buildGuidRemapLedger({
      widgetChanges: [{ controlName: 'PanelA', role: 'child', kind: 'container', oldGuid: 1073741850, newGuid: 1073741950 }],
      scriptChanges: [{ relPath: 'main.lua', oldGuid: 1073741860, newGuid: 1073741960 }],
    });
    const diff = computeGilUiInjectDiff(gilBuf, gilBuf, { guidRemapLedger: ledger });
    assert.equal(diff.summary.guidRemapCount, 2);
    assert.equal(diff.guidRemaps[0].oldGuid, 1073741850);
    assert.equal(diff.guidRemaps[1].kind, 'script');
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('readGenshinVersionInfo reads config.ini and falls back cleanly', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'qxqy-gamedir-'));
  try {
    const fakeGameDir = join(tmpDir, 'Genshin Impact Game');
    mkdirSync(fakeGameDir, { recursive: true });
    writeFileSync(
      join(fakeGameDir, 'config.ini'),
      '[General]\ngame_version=7.4.0\nwpf_version=7.4.0.12345678\n',
      'utf8'
    );
    const info = readGenshinVersionInfo(fakeGameDir);
    assert.equal(info.found, true);
    assert.equal(info.gameVersion, '7.4.0');
    assert.equal(info.wpfVersion, '7.4.0.12345678');
    assert.equal(info.versionSource, 'genshin-config-ini');

    const prevQxqy = process.env.QXQY_GENSHIN_GAME_DIR;
    const prevGenshin = process.env.GENSHIN_GAME_DIR;
    process.env.QXQY_GENSHIN_GAME_DIR = join(tmpDir, 'non-existent');
    delete process.env.GENSHIN_GAME_DIR;
    try {
      const fallback = readGenshinVersionInfo(join(tmpDir, 'also-missing'));
      assert.ok(fallback.gameVersion);
      assert.ok(['genshin-config-ini', 'default-fallback'].includes(fallback.versionSource));
    } finally {
      if (prevQxqy === undefined) delete process.env.QXQY_GENSHIN_GAME_DIR;
      else process.env.QXQY_GENSHIN_GAME_DIR = prevQxqy;
      if (prevGenshin !== undefined) process.env.GENSHIN_GAME_DIR = prevGenshin;
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildBlankGil generates valid overlimit (16-slot) and classic (8-slot) blank archives', () => {
  const overlimit = buildBlankGil({
    gameVersion: '7.3.0',
    mode: 'overlimit',
    levelName: '测试空白关卡',
    stageId: 0x40001234,
    timestamp: 1766700000,
  });
  assert.equal(overlimit.metadata.mode, 'overlimit');
  assert.equal(overlimit.metadata.gameVersion, '7.3.0');
  assert.equal(overlimit.metadata.playerSlotCount, 16);
  const parsedOl = parseGil(overlimit.buffer);
  assert.equal(parsedOl.levelName, '测试空白关卡');
  assert.equal(parsedOl.stageId, 0x40001234);
  assert.equal(parsedOl.schemaVersion, 5);
  assert.equal(parsedOl.scripts.length, 0);
  assert.equal(parsedOl.ui.widgets.length, 20);

  const olBody = unwrapContainer(overlimit.buffer).body;
  const olFields = parseProtobuf(olBody);
  const f43 = olFields.find(f => f.fieldNum === 43);
  assert.equal(f43.value.toString('utf8'), '7.3.0');
  const f14Entries = parseProtobuf(olFields.find(f => f.fieldNum === 14).value);
  assert.equal(f14Entries.length, 16);
  const f5Entries = parseProtobuf(olFields.find(f => f.fieldNum === 5).value);
  assert.equal(f5Entries.length, 19); // 3 system/template entities + 16 player slot entities
  const f11Sub = parseProtobuf(olFields.find(f => f.fieldNum === 11).value);
  const f11F2Sub = parseProtobuf(f11Sub.find(f => f.fieldNum === 2).value);
  const factionHasF13 = f11F2Sub.filter(x => x.fieldNum === 1).every(x =>
    parseProtobuf(x.value).some(y => y.fieldNum === 13)
  );
  assert.equal(factionHasF13, true);

  const classic = buildBlankGil({
    gameVersion: '7.3.0',
    mode: 'classic',
    levelName: '经典空白关卡',
  });
  assert.equal(classic.metadata.playerSlotCount, 8);
  const clFields = parseProtobuf(unwrapContainer(classic.buffer).body);
  assert.equal(parseProtobuf(clFields.find(f => f.fieldNum === 14).value).length, 8);
  assert.equal(parseProtobuf(clFields.find(f => f.fieldNum === 5).value).length, 11);
});

test('createGilFromGia builds a complete verified .gil from a .gia UI+script bundle', () => {
  const srcGilBuf = buildSyntheticGil().buffer;
  const sampleGia = buildGiaFromGilUnits(srcGilBuf, { all: true, includeAllScripts: true });
  const created = createGilFromGia(sampleGia.giaBuffer, {
    gameVersion: '7.3.0',
    mode: 'overlimit',
    levelName: '从零导出测试',
  });
  assert.equal(created.verification.ok, true);
  assert.equal(created.blankMetadata.mode, 'overlimit');
  assert.equal(created.blankMetadata.gameVersion, '7.3.0');
  const parsed = parseGil(created.buffer);
  assert.equal(parsed.levelName, '从零导出测试');
  assert.ok(parsed.ui.widgets.length > 20);
  assert.equal(created.verification.ok, true);
  assert.equal(created.verification.danglingMountCount || 0, 0);
});

test('18. Batch 1 regressions: shared stripSimulatorLuaCompatShim, save path sandbox, varint/encodeField bounds & verifyInjectedGil new top field', async () => {
  const { applySimulatorLuaCompatShim, stripSimulatorLuaCompatShim } = await import('../lib/gil-parser/lua-compat-shim.mjs');
  const { loadSimulatorSavePatches } = await import('../lib/gil-parser/patch-loaders.mjs');
  const { readVarint } = await import('../lib/gil-parser/protobuf.mjs');
  const { verifyInjectedGil } = await import('../lib/gil-parser/gia-verify.mjs');

  // (a) shared compat shim strips inline pcall & alignment enum markers identically
  const origLua = 'if cond then ui.imageType = 1 end\nui.horizontalAlignment = 1\nui.verticalAlignment = 2\n';
  const shimmed = applySimulatorLuaCompatShim(origLua);
  assert.ok(shimmed.count >= 3);
  assert.equal(stripSimulatorLuaCompatShim(shimmed.source), origLua);

  // (b) loadSimulatorSavePatches rejects path traversal and absolute paths by default
  const tmpDir = mkdtempSync(join(tmpdir(), 'qxqy-b1-save-'));
  try {
    const wsDir = join(tmpDir, 'ws');
    const outsideFile = join(tmpDir, 'secret.lua');
    mkdirSync(wsDir, { recursive: true });
    writeFileSync(outsideFile, 'print("outside")', 'utf8');

    const travSave = join(wsDir, 'trav.save.json');
    writeFileSync(travSave, JSON.stringify({ assets: { scripts: [{ name: 'x.lua', path: '../secret.lua' }] } }), 'utf8');
    assert.throws(() => loadSimulatorSavePatches(travSave, { workspaceDir: wsDir }), /Security rejection/i);

    const absSave = join(wsDir, 'abs.save.json');
    writeFileSync(absSave, JSON.stringify({ assets: { scripts: [{ name: 'x.lua', path: outsideFile }] } }), 'utf8');
    assert.throws(() => loadSimulatorSavePatches(absSave, { workspaceDir: wsDir }), /Security rejection/i);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }

  // (c) readVarint rejects 11-byte overflow and >1 10th byte; encodeField rejects bad fieldNum / FIXED32 length
  const overflow11 = Buffer.from([0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01]);
  assert.throws(() => readVarint(overflow11, 0), /overflow/i);
  const overflow10 = Buffer.from([0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x02]);
  assert.throws(() => readVarint(overflow10, 0), /overflow/i);
  assert.throws(() => encodeField(0, WIRE_TYPE.VARINT, 1), /Invalid protobuf field number/i);
  assert.throws(() => encodeField(1, WIRE_TYPE.FIXED32, Buffer.alloc(3)), /Invalid FIXED32/i);
  assert.throws(() => encodeField(1, WIRE_TYPE.FIXED64, Buffer.alloc(4)), /Invalid FIXED64/i);

  // (d) verifyInjectedGil detects unexpected new top-level fields
  const origBody = Buffer.concat([encodeField(1, WIRE_TYPE.VARINT, 100)]);
  const patchedBody = Buffer.concat([
    encodeField(1, WIRE_TYPE.VARINT, 100),
    encodeField(99, WIRE_TYPE.VARINT, 1),
  ]);
  const origGil = wrapContainer(origBody, { kind: CONTAINER_KIND.GIL });
  const patchedGil = wrapContainer(patchedBody, { kind: CONTAINER_KIND.GIL });
  const ver = verifyInjectedGil(origGil, patchedGil);
  assert.equal(ver.ok, false);
  assert.ok(ver.errors.some(e => e.includes('f99')), 'must report unexpected new top-level field f99');
});

test('19. Batch 2 regressions: game-dir detects GenshinImpact.exe and rejects unrelated config.ini', async () => {
  const { detectGenshinGameDir } = await import('../lib/gil-parser/game-dir.mjs');
  const tmpDir = mkdtempSync(join(tmpdir(), 'qxqy-b2-gdir-'));
  try {
    const fakeIniDir = join(tmpDir, 'not-genshin');
    mkdirSync(fakeIniDir, { recursive: true });
    writeFileSync(join(fakeIniDir, 'config.ini'), '[foo]\nbar=1\n', 'utf8');
    const prevQxqy = process.env.QXQY_GENSHIN_GAME_DIR;
    const prevGenshin = process.env.GENSHIN_GAME_DIR;
    process.env.QXQY_GENSHIN_GAME_DIR = fakeIniDir;
    delete process.env.GENSHIN_GAME_DIR;
    try {
      const detected = detectGenshinGameDir(fakeIniDir);
      assert.notEqual(detected, fakeIniDir, 'unrelated config.ini without game_version must be rejected');

      const intlDir = join(tmpDir, 'intl-genshin');
      mkdirSync(intlDir, { recursive: true });
      writeFileSync(join(intlDir, 'GenshinImpact.exe'), 'mz');
      assert.equal(detectGenshinGameDir(intlDir), intlDir, 'must recognize GenshinImpact.exe');
    } finally {
      if (prevQxqy === undefined) delete process.env.QXQY_GENSHIN_GAME_DIR;
      else process.env.QXQY_GENSHIN_GAME_DIR = prevQxqy;
      if (prevGenshin === undefined) delete process.env.GENSHIN_GAME_DIR;
      else process.env.GENSHIN_GAME_DIR = prevGenshin;
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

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
  buildSimulatorBridgeManifest,
  encodeField,
  encodePackedVarints,
  extractGilLuaFiles,
  formatRawProtobuf,
  inspectContainerHeader,
  loadLuaDirPatches,
  loadSimulatorSavePatches,
  parseGia,
  parseGil,
  parseProtobuf,
  patchGil,
  patchGilFile,
  unwrapContainer,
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

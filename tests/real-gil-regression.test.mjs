// SPDX-License-Identifier: GPL-3.0-or-later
// Real 7.2.0 .gil lossless regression test suite (uses external corpus via QXQY_REAL_GIL_DIR)
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  catalogGilUiUnits,
  extractGilReadonlyContext,
  extractGilUiBundle,
  injectGiaIntoGil,
  parseGil,
  patchGil,
  verifyPatchedGil,
} from '../lib/gil-parser/index.mjs';

const DEFAULT_CORPUS_DIR = 'D:\\Administrator\\Desktop\\UGC项目\\仅供测试完整gil样本';
const corpusDir = process.env.QXQY_REAL_GIL_DIR || (existsSync(DEFAULT_CORPUS_DIR) ? DEFAULT_CORPUS_DIR : '');

const gilFiles = corpusDir && existsSync(corpusDir)
  ? readdirSync(corpusDir).filter(f => f.toLowerCase().endsWith('.gil')).sort()
  : [];

test('Real .gil corpus lossless regression: parse -> no-op repack byte-identical -> catalog -> readonly -> extract/reinject', async t => {
  if (!corpusDir || gilFiles.length === 0) {
    t.skip('No real .gil corpus found (set QXQY_REAL_GIL_DIR to run real-archive lossless regression).');
    return;
  }

  let totalBytes = 0;
  let totalScripts = 0;
  let totalWidgets = 0;
  let roundtrippedBundles = 0;

  for (const fileName of gilFiles) {
    await t.test(`sample: ${fileName}`, () => {
      const fullPath = join(corpusDir, fileName);
      const raw = readFileSync(fullPath);
      totalBytes += raw.length;

      // 1. Parse without errors
      const parsed = parseGil(raw);
      assert.equal(parsed.format, 'gil', `${fileName}: format must be gil`);
      assert.equal(parsed.header?.kind, 2, `${fileName}: container kind must be GIL(2)`);
      totalScripts += parsed.scripts.length;
      totalWidgets += parsed.ui.widgets.length;

      // 2. No-op patchGil must be 100% byte-for-byte identical
      const noop = patchGil(raw, {});
      assert.equal(
        noop.buffer.length,
        raw.length,
        `${fileName}: no-op repack length mismatch (${noop.buffer.length} vs ${raw.length})`
      );
      assert.ok(
        noop.buffer.equals(raw),
        `${fileName}: no-op repack is NOT byte-identical to original .gil`
      );
      const noopVerify = verifyPatchedGil(raw, noop.buffer);
      assert.equal(noopVerify.ok, true, `${fileName}: verifyPatchedGil(noop) failed: ${JSON.stringify(noopVerify.errors)}`);

      // 3. Read-only server context extraction must succeed
      const readonlyCtx = extractGilReadonlyContext(raw);
      assert.ok(readonlyCtx && typeof readonlyCtx === 'object', `${fileName}: readonly context missing`);

      // 4. UI catalog must succeed
      const catalog = catalogGilUiUnits(raw);
      assert.ok(catalog && Array.isArray(catalog.units), `${fileName}: catalog units must be array`);

      // 5. For archives with server containers, test extractGilUiBundle -> injectGiaIntoGil (replace) lossless roundtrip
      const firstContainer = catalog.units.find(u => u.unitType === 'server-container');
      if (firstContainer) {
        const tmpOut = mkdtempSync(join(tmpdir(), 'qxqy-real-gil-'));
        try {
          const bundle = extractGilUiBundle(fullPath, tmpOut, {
            unitIds: [firstContainer.unitId],
          });
          assert.ok(existsSync(bundle.giaPath), `${fileName}: extracted .gia missing`);
          assert.ok(existsSync(bundle.savePath), `${fileName}: extracted .save.json missing`);

          const giaBuf = readFileSync(bundle.giaPath);
          const bridgeManifest = JSON.parse(readFileSync(bundle.bridgePath, 'utf8'));
          const reinjected = injectGiaIntoGil(raw, giaBuf, {
            mode: 'replace',
            bridgeManifest,
            replaceRootIds: [firstContainer.rootId],
            verify: true,
          });
          assert.equal(
            reinjected.verification?.ok,
            true,
            `${fileName}: reinject built-in verification failed: ${JSON.stringify(reinjected.verification?.errors)}`
          );
          const reparsed = parseGil(reinjected.buffer);
          assert.ok(reparsed.ui.widgets.length > 0, `${fileName}: reparsed UI widgets should be non-empty`);
          roundtrippedBundles++;
        } finally {
          rmSync(tmpOut, { recursive: true, force: true });
        }
      }
    });
  }

  console.log(
    `[real-gil-regression] verified ${gilFiles.length} real .gil archives (${(totalBytes / (1024 * 1024)).toFixed(2)} MB total, ${totalScripts} Lua scripts, ${totalWidgets} UI widgets, ${roundtrippedBundles} full extract->reinject roundtrips)`
  );
});

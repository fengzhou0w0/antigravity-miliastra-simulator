#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// CLI entry point for the standalone Miliastra Wonderland .gil / .gia parser & lossless patcher module.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  CONTAINER_KIND,
  buildSimulatorBridgeManifest,
  extractGilLuaFiles,
  formatRawProtobuf,
  inspectContainerHeader,
  loadLuaDirPatches,
  loadSimulatorSavePatches,
  parseGia,
  parseGil,
  parseProtobuf,
  patchGilFile,
  unwrapContainer,
} from './index.mjs';

function printUsage() {
  console.log(`Usage:
  node lib/gil-parser/cli.mjs inspect <file.gil|file.gia> [--json]
  node lib/gil-parser/cli.mjs extract-lua <file.gil> --out <dir> [--no-manifest]
  node lib/gil-parser/cli.mjs bridge-manifest <file.gil> [--out <manifest.json>]
  node lib/gil-parser/cli.mjs raw <file.gil|file.gia> [--max-depth <n>] [--max-lines <n>]
  node lib/gil-parser/cli.mjs verify <file.gil|file.gia>
  node lib/gil-parser/cli.mjs patch <file.gil> (--out <new.gil> | --dry-run) [options]

Patch options:
  --set-lua <id|relPath|name>=<file.lua>   Replace an existing f50 Lua script (repeatable)
  --add-lua [<id>:]<relPath>=<file.lua>    Add a new f50 Lua script (repeatable)
  --remove-lua <id|relPath|name>           Remove an f50 Lua script (repeatable)
  --from-lua-dir <dir>                     Load modified Lua scripts from a directory
  --from-save <file.save.json>             Load scripts from a Miliastra Simulator .save.json
  --workspace <dir>                        Workspace root for external paths in .save.json
  --patch-file <patch.json>                Apply a JSON patch specification
  --upsert                                 Allow --from-lua-dir / --from-save to add new scripts
  --allow-unmatched                        Skip unmatched replace/remove targets instead of failing
  --level-name <name>                      Patch top-level f2 LevelName
  --level-desc <desc>                      Patch top-level f3 LevelDescription
  --touch-timestamps                       Update top-level f40/f53 timestamps to now
  --remap-mount <oldId>=<newId>            Remap mounted script IDs inside f9/f74 (repeatable)
  --rename-widget <widgetId>=<name>        Rename a widget inside f9/f12 (repeatable)
  --strict-mounts                          Fail verification if any f9 mount references a missing script
  --strict-guid                            Fail if .save.json has unacknowledged controlGuidChanges
  --in-place                               Allow atomic overwrite when --out equals input .gil
  --dry-run                                Repack & verify in memory without writing output file`);
}

function parseKeyValue(raw, flagName) {
  const eq = raw.indexOf('=');
  if (eq <= 0 || eq === raw.length - 1) {
    throw new Error(`Invalid ${flagName} argument "${raw}": expected <key>=<value>`);
  }
  return [raw.slice(0, eq), raw.slice(eq + 1)];
}

function parseScriptTarget(rawTarget) {
  const trimmed = String(rawTarget || '').trim();
  if (/^\d+$/.test(trimmed)) {
    return { id: Number(trimmed) };
  }
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.toLowerCase().endsWith('.lua')) {
    return { relPath: trimmed };
  }
  return { relPath: trimmed, displayName: trimmed };
}

function parseArgs(argv) {
  const args = argv.slice(2);
  const command = args[0];
  const file = args[1];
  const opts = {
    json: false,
    out: null,
    noManifest: false,
    maxDepth: 6,
    maxLines: 400,
    setLua: [],
    addLua: [],
    removeLua: [],
    fromLuaDir: null,
    fromSave: null,
    workspace: null,
    patchFile: null,
    upsert: false,
    allowUnmatched: false,
    strictMounts: false,
    strictGuid: false,
    levelName: undefined,
    levelDesc: undefined,
    touchTimestamps: false,
    remapMounts: [],
    renameWidgets: [],
    inPlace: false,
    dryRun: false,
  };
  for (let i = 2; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') opts.json = true;
    else if (a === '--no-manifest') opts.noManifest = true;
    else if (a === '--out' && args[i + 1]) opts.out = args[++i];
    else if (a === '--max-depth' && args[i + 1]) opts.maxDepth = Number(args[++i]);
    else if (a === '--max-lines' && args[i + 1]) opts.maxLines = Number(args[++i]);
    else if (a === '--set-lua' && args[i + 1]) opts.setLua.push(args[++i]);
    else if (a === '--add-lua' && args[i + 1]) opts.addLua.push(args[++i]);
    else if (a === '--remove-lua' && args[i + 1]) opts.removeLua.push(args[++i]);
    else if (a === '--from-lua-dir' && args[i + 1]) opts.fromLuaDir = args[++i];
    else if (a === '--from-save' && args[i + 1]) opts.fromSave = args[++i];
    else if (a === '--workspace' && args[i + 1]) opts.workspace = args[++i];
    else if (a === '--patch-file' && args[i + 1]) opts.patchFile = args[++i];
    else if (a === '--upsert') opts.upsert = true;
    else if (a === '--allow-unmatched') opts.allowUnmatched = true;
    else if (a === '--strict-mounts') opts.strictMounts = true;
    else if (a === '--strict-guid') opts.strictGuid = true;
    else if (a === '--level-name' && args[i + 1] !== undefined) opts.levelName = args[++i];
    else if (a === '--level-desc' && args[i + 1] !== undefined) opts.levelDesc = args[++i];
    else if (a === '--touch-timestamps') opts.touchTimestamps = true;
    else if (a === '--remap-mount' && args[i + 1]) opts.remapMounts.push(args[++i]);
    else if (a === '--rename-widget' && args[i + 1]) opts.renameWidgets.push(args[++i]);
    else if (a === '--in-place') opts.inPlace = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else {
      throw new Error(`Unknown or incomplete option: ${a}`);
    }
  }
  return { command, file, opts };
}

function buildPatchSpecFromCli(opts) {
  const scripts = [];
  const metadata = {};
  const ui = {
    remapMountScriptIds: {},
    widgetMounts: [],
    widgetNames: [],
  };
  const warnings = [];
  const sources = [];

  if (opts.patchFile) {
    const absPatch = resolve(opts.patchFile);
    const patchDir = dirname(absPatch);
    const spec = JSON.parse(readFileSync(absPatch, 'utf8'));
    if (Array.isArray(spec.scripts)) {
      for (const s of spec.scripts) {
        if (s.sourceFile && s.source === undefined) {
          const srcPath = resolve(patchDir, s.sourceFile);
          scripts.push({ ...s, source: readFileSync(srcPath, 'utf8') });
        } else {
          scripts.push(s);
        }
      }
    }
    if (spec.metadata && typeof spec.metadata === 'object') {
      Object.assign(metadata, spec.metadata);
    }
    if (spec.ui && typeof spec.ui === 'object') {
      if (spec.ui.remapMountScriptIds) {
        Object.assign(ui.remapMountScriptIds, spec.ui.remapMountScriptIds);
      }
      if (Array.isArray(spec.ui.widgetMounts)) {
        ui.widgetMounts.push(...spec.ui.widgetMounts);
      }
      if (Array.isArray(spec.ui.widgetNames)) {
        ui.widgetNames.push(...spec.ui.widgetNames);
      }
    }
    sources.push({ kind: 'patchFile', path: absPatch });
  }

  if (opts.fromLuaDir) {
    const loaded = loadLuaDirPatches(opts.fromLuaDir, { op: opts.upsert ? 'upsert' : 'replace' });
    scripts.push(...loaded.patchSpec.scripts);
    sources.push({ kind: 'luaDir', ...loaded.summary });
  }

  if (opts.fromSave) {
    const loaded = loadSimulatorSavePatches(opts.fromSave, {
      op: opts.upsert ? 'upsert' : 'replace',
      workspaceDir: opts.workspace,
      strictGuidCheck: opts.strictGuid,
    });
    scripts.push(...loaded.patchSpec.scripts);
    warnings.push(...loaded.warnings);
    sources.push({ kind: 'simulatorSave', ...loaded.summary });
  }

  for (const raw of opts.setLua) {
    const [targetStr, srcFile] = parseKeyValue(raw, '--set-lua');
    const source = readFileSync(resolve(srcFile), 'utf8');
    scripts.push({
      op: 'replace',
      ...parseScriptTarget(targetStr),
      source,
    });
  }

  for (const raw of opts.addLua) {
    const [specStr, srcFile] = parseKeyValue(raw, '--add-lua');
    const source = readFileSync(resolve(srcFile), 'utf8');
    const colon = specStr.indexOf(':');
    if (colon > 0 && /^\d+$/.test(specStr.slice(0, colon))) {
      scripts.push({
        op: 'add',
        id: Number(specStr.slice(0, colon)),
        relPath: specStr.slice(colon + 1),
        source,
      });
    } else {
      scripts.push({
        op: 'add',
        relPath: specStr,
        source,
      });
    }
  }

  for (const raw of opts.removeLua) {
    scripts.push({
      op: 'remove',
      ...parseScriptTarget(raw),
    });
  }

  if (opts.levelName !== undefined) metadata.levelName = opts.levelName;
  if (opts.levelDesc !== undefined) metadata.levelDescription = opts.levelDesc;
  if (opts.touchTimestamps) metadata.touchTimestamps = true;

  for (const raw of opts.remapMounts) {
    const [oldStr, newStr] = parseKeyValue(raw, '--remap-mount');
    ui.remapMountScriptIds[oldStr.trim()] = Number(newStr.trim());
  }

  for (const raw of opts.renameWidgets) {
    const [widStr, newName] = parseKeyValue(raw, '--rename-widget');
    ui.widgetNames.push({ widgetId: Number(widStr.trim()), name: newName });
  }

  const hasUi =
    Object.keys(ui.remapMountScriptIds).length > 0 ||
    ui.widgetMounts.length > 0 ||
    ui.widgetNames.length > 0;

  return {
    patchSpec: {
      ...(scripts.length > 0 ? { scripts } : {}),
      ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
      ...(hasUi ? { ui } : {}),
    },
    warnings,
    sources,
  };
}

function main() {
  const { command, file, opts } = parseArgs(process.argv);
  if (!command || command === '-h' || command === '--help' || !file) {
    printUsage();
    process.exit(command === '-h' || command === '--help' ? 0 : 1);
  }

  const filePath = resolve(file);

  if (command === 'patch') {
    if (!opts.dryRun && !opts.out) {
      throw new Error('patch requires --out <new.gil> (or pass --dry-run)');
    }
    const { patchSpec, warnings, sources } = buildPatchSpecFromCli(opts);
    const result = patchGilFile(filePath, opts.out, patchSpec, {
      dryRun: opts.dryRun,
      inPlace: opts.inPlace,
      allowUnmatched: opts.allowUnmatched,
      strictMounts: opts.strictMounts,
    });
    const combinedWarnings = [...warnings, ...(result.verification?.warnings || [])];
    console.log(
      JSON.stringify(
        {
          ok: Boolean(result.verification?.ok),
          inputPath: result.inputPath,
          outputPath: result.outputPath,
          dryRun: result.dryRun,
          written: result.written,
          changed: result.changed,
          sources,
          report: result.report,
          verification: result.verification,
          warnings: combinedWarnings,
        },
        null,
        2
      )
    );
    return;
  }

  const buf = readFileSync(filePath);
  const header = inspectContainerHeader(buf);

  if (command === 'verify') {
    const { body } = unwrapContainer(buf, { strict: true });
    const fields = parseProtobuf(body);
    const roundtripOk = Buffer.concat(fields.map(f => f.raw)).equals(body);
    if (!roundtripOk) {
      throw new Error('Protobuf lossless roundtrip verification failed');
    }
    const summary = {
      ok: true,
      file: filePath,
      kind: header.kindName,
      fileSize: header.fileSize,
      bodyLength: body.length,
      topLevelFieldCount: fields.length,
      footerHex: header.footerHex,
    };
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  if (command === 'raw') {
    const { body } = unwrapContainer(buf, { strict: false });
    console.log(formatRawProtobuf(body, { maxDepth: opts.maxDepth, maxLines: opts.maxLines }));
    return;
  }

  if (command === 'inspect') {
    if (header.kind === CONTAINER_KIND.GIL) {
      const parsed = parseGil(buf);
      if (opts.json) {
        const { rawBody, ...rest } = parsed;
        console.log(JSON.stringify(rest, null, 2));
        return;
      }
      console.log(`Format: .gil (kind=${parsed.header.kind}, size=${parsed.header.fileSize}B)`);
      console.log(`LevelName: ${parsed.levelName || '(empty)'} | StageId: ${parsed.stageId ?? 'n/a'}`);
      console.log(`Non-empty sections (${parsed.sections.filter(s => s.nonEmpty).length}/${parsed.sections.length}):`);
      for (const s of parsed.sections.filter(x => x.nonEmpty)) {
        console.log(`  f${s.fieldNum} ${s.name}: ${s.sizeBytes}B`);
      }
      console.log(`ClientScripts (f50): ${parsed.scripts.length}`);
      for (const s of parsed.scripts) {
        console.log(`  [${s.id}] ${s.relPath} (${s.lineCount} lines, ${s.sizeBytes}B, sha256=${s.sha256.slice(0, 12)})`);
      }
      console.log(`UI Widgets (f9): ${parsed.ui.widgets.length} | Script Mounts: ${parsed.ui.mounts.length}`);
      for (const m of parsed.ui.mounts) {
        console.log(`  widget [${m.widgetId}] ${m.widgetPath} (${m.widgetKind}) -> script [${m.scriptId}] ${m.scriptRelPath || '(unresolved)'}`);
      }
      return;
    }

    if (header.kind === CONTAINER_KIND.GIA) {
      const parsed = parseGia(buf);
      const { rawBody, ...rest } = parsed;
      console.log(JSON.stringify(rest, null, 2));
      return;
    }

    throw new Error(`Unsupported container kind: ${header.kind}`);
  }

  if (command === 'bridge-manifest') {
    const parsed = parseGil(buf);
    const manifest = buildSimulatorBridgeManifest(parsed);
    const json = JSON.stringify(manifest, null, 2) + '\n';
    if (opts.out) {
      const outPath = resolve(opts.out);
      writeFileSync(outPath, json, 'utf8');
      console.log(`Wrote bridge manifest to ${outPath}`);
    } else {
      process.stdout.write(json);
    }
    return;
  }

  if (command === 'extract-lua') {
    if (!opts.out) {
      throw new Error('extract-lua requires --out <dir>');
    }
    const parsed = parseGil(buf);
    const result = extractGilLuaFiles(parsed, opts.out, { writeManifest: !opts.noManifest });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  printUsage();
  process.exit(1);
}

main();

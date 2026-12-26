#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// CLI entry point for the standalone Miliastra Wonderland .gil / .gia parser & lossless patcher module.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import {
  CONTAINER_KIND,
  auditGilLuaReferences,
  buildBlankGil,
  buildSimulatorBridgeManifest,
  catalogGilUiUnits,
  createGilFromGia,
  exportGilReadonlyContext,
  extractGilLuaFiles,
  extractGilReadonlyContext,
  extractGilUiBundle,
  formatRawProtobuf,
  injectGiaFileIntoGil,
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
  node lib/gil-parser/cli.mjs catalog-ui <file.gil> [--json]
  node lib/gil-parser/cli.mjs readonly-context <file.gil> [--out <context.json>] [--lua-out <ref.lua>] [--json]
  node lib/gil-parser/cli.mjs audit-lua <file.gil> [--from-save <project.save.json>] [--from-lua-dir <dir>] [--json]
  node lib/gil-parser/cli.mjs extract-ui <file.gil> --out <dir> [extract options]
  node lib/gil-parser/cli.mjs inject-ui <target.gil> --gia <ui.gia> [--out <new.gil>] [inject options]
  node lib/gil-parser/cli.mjs create-blank --out <new.gil> [--mode overlimit|classic] [--name <name>] [--game-dir <dir>] [--game-version <ver>]
  node lib/gil-parser/cli.mjs create-from-gia --gia <ui.gia> --out <new.gil> [--mode overlimit|classic] [--name <name>] [--game-dir <dir>] [--game-version <ver>]
  node lib/gil-parser/cli.mjs patch <file.gil> (--out <new.gil> | --dry-run) [options]

Extract-UI options (default generates .gia + .save.json + gil-ui-bridge.json + lua/):
  --unit <unitId>                          Select unit by unitId (repeatable)
  --root <widgetId>                        Select unit by root/clientRoot ID (repeatable)
  --name <unitName>                        Select unit by display name (repeatable)
  --type <server-container|client-template> Filter by unit type (repeatable)
  --all                                    Extract all extractable client UI units
  --no-referenced-templates                Disable recursive dependency closure for referenced sub-templates
  --all-scripts                            Include all f50 scripts (not just mounted ones)
  --player-count <1-16>                    Override inferred serverLogic.playerCount (1-16)
  --no-server-logic                        Skip generating serverLogic in .save.json
  --base-name <name>                       Custom output file stem for .gia / .save.json
  --no-gia / --no-save / --no-lua / --no-bridge  Skip specific output artifacts
  --json                                   Print structured JSON report

Inject-UI options (default writes a new <stem>.patched.gil without modifying source .gil):
  --gia <file.gia>                         Standard .gia UI/Script package to inject
  --out <new.gil>                          Output .gil path (default: <stem>.patched.gil)
  --mode <auto|add|replace>                Placement mode (auto: replace if --bridge, else add)
  --bridge <gil-ui-bridge.json>            Provenance bridge manifest for lossless in-place replace
  --replace-root <widgetId>                Explicit root widget ID to replace in-place (repeatable)
  --layout-id <widgetId>                   Target layout root ID for server containers (default: 默认布局)
  --mount-under <widgetId>                 Mount incoming client UI directly under an existing widget
  --conflict <preserve-or-remap|remap-all|error> GUID collision policy (default: preserve-or-remap)
  --auto-calibrate-lua <safe|all|none>     Semantic Lua GUID calibration after remap (default: safe)
  --ledger-out <ledger.json>               Write structured GUID remap ledger JSON if remaps occur
  --no-scripts                             Skip syncing ScriptMapping (which=69) into f50
  --no-preserve-unknown                    Disable unknown f505 component preservation from bridge snapshot
  --allow-dangling-mounts                  Warn instead of failing on unresolved f9->f50 script mounts
  --in-place                               Allow overwrite when --out equals input .gil (auto-creates .bak)
  --dry-run                                Inject & verify in memory without writing output file
  --json                                   Print structured JSON report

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
  const hasPositionalFile = args[1] && !args[1].startsWith('--');
  const file = hasPositionalFile ? args[1] : null;
  const startIdx = hasPositionalFile ? 2 : 1;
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
    // catalog-ui / extract-ui / inject-ui options
    units: [],
    roots: [],
    names: [],
    types: [],
    all: false,
    noReferencedTemplates: false,
    allScripts: false,
    playerCount: null,
    noServerLogic: false,
    baseName: null,
    noGia: false,
    noSave: false,
    noLua: false,
    noBridge: false,
    gia: null,
    mode: 'auto',
    bridge: null,
    replaceRoots: [],
    layoutId: null,
    mountUnder: null,
    conflict: 'preserve-or-remap',
    autoCalibrateLua: 'safe',
    ledgerOut: null,
    luaOut: null,
    noScripts: false,
    noPreserveUnknown: false,
    allowDanglingMounts: false,
    allowDanglingTemplateRefs: false,
    gameDir: null,
    gameVersion: null,
  };
  for (let i = startIdx; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') opts.json = true;
    else if (a === '--no-manifest') opts.noManifest = true;
    else if (a === '--out' && args[i + 1]) opts.out = args[++i];
    else if (a === '--lua-out' && args[i + 1]) opts.luaOut = args[++i];
    else if (a === '--ledger-out' && args[i + 1]) opts.ledgerOut = args[++i];
    else if (a === '--auto-calibrate-lua' && args[i + 1]) opts.autoCalibrateLua = args[++i];
    else if (a === '--no-referenced-templates') opts.noReferencedTemplates = true;
    else if (a === '--allow-dangling-template-refs') opts.allowDanglingTemplateRefs = true;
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
    else if (a === '--unit' && args[i + 1]) opts.units.push(args[++i]);
    else if (a === '--root' && args[i + 1]) opts.roots.push(Number(args[++i]));
    else if (a === '--name' && args[i + 1]) opts.names.push(args[++i]);
    else if (a === '--type' && args[i + 1]) opts.types.push(args[++i]);
    else if (a === '--all') opts.all = true;
    else if (a === '--all-scripts') opts.allScripts = true;
    else if (a === '--player-count' && args[i + 1]) opts.playerCount = Number(args[++i]);
    else if (a === '--no-server-logic') opts.noServerLogic = true;
    else if (a === '--base-name' && args[i + 1]) opts.baseName = args[++i];
    else if (a === '--no-gia') opts.noGia = true;
    else if (a === '--no-save') opts.noSave = true;
    else if (a === '--no-lua') opts.noLua = true;
    else if (a === '--no-bridge') opts.noBridge = true;
    else if (a === '--gia' && args[i + 1]) opts.gia = args[++i];
    else if (a === '--mode' && args[i + 1]) opts.mode = args[++i];
    else if (a === '--bridge' && args[i + 1]) opts.bridge = args[++i];
    else if (a === '--replace-root' && args[i + 1]) opts.replaceRoots.push(Number(args[++i]));
    else if (a === '--layout-id' && args[i + 1]) opts.layoutId = Number(args[++i]);
    else if (a === '--mount-under' && args[i + 1]) opts.mountUnder = Number(args[++i]);
    else if (a === '--conflict' && args[i + 1]) opts.conflict = args[++i];
    else if (a === '--no-scripts') opts.noScripts = true;
    else if (a === '--no-preserve-unknown') opts.noPreserveUnknown = true;
    else if (a === '--allow-dangling-mounts') opts.allowDanglingMounts = true;
    else if (a === '--allow-external-paths') opts.allowExternalPaths = true;
    else if (a === '--game-dir' && args[i + 1]) opts.gameDir = args[++i];
    else if (a === '--game-version' && args[i + 1]) opts.gameVersion = args[++i];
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
          if (!opts.allowExternalPaths && isAbsolute(s.sourceFile)) {
            throw new Error(`Security rejection: patch sourceFile "${s.sourceFile}" must be relative to patch directory`);
          }
          const srcPath = resolve(patchDir, s.sourceFile);
          const relToPatch = relative(patchDir, srcPath);
          if (!opts.allowExternalPaths && (!relToPatch || relToPatch.startsWith('..') || isAbsolute(relToPatch))) {
            throw new Error(`Security rejection: patch sourceFile "${s.sourceFile}" escapes patch directory`);
          }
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
  if (!command || command === '-h' || command === '--help') {
    printUsage();
    process.exit(command === '-h' || command === '--help' ? 0 : 1);
  }

  if (command === 'create-blank') {
    if (!opts.out) {
      throw new Error('create-blank requires --out <new.gil>');
    }
    const mode = opts.mode && opts.mode !== 'auto' ? opts.mode : 'overlimit';
    const result = buildBlankGil({
      gameDir: opts.gameDir,
      gameVersion: opts.gameVersion,
      mode,
      levelName: opts.levelName || opts.names[0] || undefined,
    });
    const outPath = resolve(opts.out);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, result.buffer);
    console.log(JSON.stringify({ ok: true, outputGilPath: outPath, sizeBytes: result.buffer.length, metadata: result.metadata }, null, 2));
    return;
  }

  if (command === 'create-from-gia') {
    if (!opts.gia || !opts.out) {
      throw new Error('create-from-gia requires --gia <ui.gia> and --out <new.gil>');
    }
    const giaBuf = readFileSync(resolve(opts.gia));
    const mode = opts.mode && opts.mode !== 'auto' ? opts.mode : 'overlimit';
    const result = createGilFromGia(giaBuf, {
      gameDir: opts.gameDir,
      gameVersion: opts.gameVersion,
      mode,
      levelName: opts.levelName || opts.names[0] || undefined,
      conflictPolicy: opts.conflict,
      syncScripts: !opts.noScripts,
      autoCalibrateLua: opts.autoCalibrateLua,
      strictMounts: !opts.allowDanglingMounts,
    });
    const outPath = resolve(opts.out);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, result.buffer);
    console.log(JSON.stringify({
      ok: result.verification?.ok ?? true,
      outputGilPath: outPath,
      sizeBytes: result.buffer.length,
      blankMetadata: result.blankMetadata,
      report: result.report,
      verification: result.verification,
    }, null, 2));
    return;
  }

  if (!file) {
    printUsage();
    process.exit(1);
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
      const schemaMeta = [
        parsed.schemaVersion !== null && parsed.schemaVersion !== undefined ? `SchemaVersion: ${parsed.schemaVersion}` : null,
        parsed.archiveFormatFlag !== null && parsed.archiveFormatFlag !== undefined ? `FormatFlag(f34): ${parsed.archiveFormatFlag}` : null,
      ].filter(Boolean).join(' | ');
      console.log(`LevelName: ${parsed.levelName || '(empty)'} | StageId: ${parsed.stageId ?? 'n/a'}${schemaMeta ? ` | ${schemaMeta}` : ''}`);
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
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, json, 'utf8');
      console.log(`Wrote bridge manifest to ${outPath}`);
    } else {
      process.stdout.write(json);
    }
    return;
  }

  if (command === 'catalog-ui') {
    const catalog = catalogGilUiUnits(buf);
    const { _internal, scripts, ...publicCatalog } = catalog;
    if (opts.json) {
      console.log(JSON.stringify(publicCatalog, null, 2));
      return;
    }
    console.log(`LevelName: ${catalog.levelName || '(empty)'} | StageId: ${catalog.stageId ?? 'n/a'} | DefaultLayout: ${catalog.defaultLayoutId ?? 'none'}`);
    console.log(
      `Summary: totalWidgets=${catalog.summary.totalWidgets}, serverContainers=${catalog.summary.serverContainerCount}, clientTemplates=${catalog.summary.clientTemplateCount}, scripts=${catalog.summary.scriptCount}`
    );
    if (catalog.serverContainers.length > 0) {
      console.log('Server Containers (客户端控件容器):');
      for (const sc of catalog.serverContainers) {
        console.log(
          `  [${sc.unitId}] ${sc.name} (layout=${sc.layoutParentId}, clientRoot=${sc.clientRootId}:${sc.clientRootName || ''}, widgets=${sc.widgetCount}, mountedScripts=${sc.mountedScriptIds.length})`
        );
      }
    }
    if (catalog.clientTemplates.length > 0) {
      console.log('Client Templates (客户端控件模板):');
      for (const ct of catalog.clientTemplates) {
        console.log(
          `  [${ct.unitId}] ${ct.name} (kind=${ct.primaryKind}, index=${ct.infoIndex ?? 'n/a'}, widgets=${ct.widgetCount}, mountedScripts=${ct.mountedScriptIds.length})`
        );
      }
    }
    return;
  }

  if (command === 'readonly-context') {
    if (opts.out || opts.luaOut) {
      const exported = exportGilReadonlyContext(filePath, {
        jsonOutPath: opts.out,
        luaOutPath: opts.luaOut,
      });
      console.log(JSON.stringify({
        ok: true,
        gilPath: exported.gilPath,
        writtenJsonPath: exported.writtenJsonPath,
        writtenLuaPath: exported.writtenLuaPath,
        summary: exported.context.summary,
      }, null, 2));
      return;
    }
    const ctx = extractGilReadonlyContext(buf);
    if (opts.json) {
      console.log(JSON.stringify(ctx, null, 2));
      return;
    }
    console.log(`LevelName: ${ctx.levelName || '(empty)'} | StageId: ${ctx.stageId ?? 'n/a'}`);
    console.log(
      `Summary: customVars=${ctx.summary.customVariableCount} (unique=${ctx.summary.uniqueCustomVariableCount}), signals=${ctx.summary.signalCount}, playerCount=${ctx.summary.playerCount ?? 'n/a'}, localizationKeys=${ctx.summary.localizationKeyCount}, globalAudio=${ctx.summary.globalAudioCount}, globalTimers=${ctx.summary.globalTimerCount}`
    );
    if (ctx.customVariables.summary.length > 0) {
      console.log('Custom Variables:');
      for (const v of ctx.customVariables.summary) {
        console.log(`  ${v.name} (${v.varTypeName}) — owners=${v.owners.length}`);
      }
    }
    if (ctx.signals.entries.length > 0) {
      console.log('Signals:');
      for (const s of ctx.signals.entries) {
        const ps = s.params.map(p => `${p.name}:${p.varTypeName}`).join(', ');
        console.log(`  [${s.id ?? 'n/a'}] ${s.name}(${ps})`);
      }
    }
    if (ctx.localization.entries.length > 0) {
      console.log(`Localization Keys (showing up to 20 of ${ctx.localization.count}):`);
      for (const e of ctx.localization.entries.slice(0, 20)) {
        console.log(`  ${e.key}${e.previewText ? ` => ${e.previewText.slice(0, 60)}` : ''}`);
      }
    }
    if (ctx.globalAudio.entries.length > 0) {
      console.log('Global Audio:');
      for (const a of ctx.globalAudio.entries) {
        console.log(`  [${a.id ?? 'n/a'}] ${a.name || ''} (volume=${a.volume ?? 'n/a'}, fadeMs=${a.fadeMs ?? 'n/a'})`);
      }
    }
    return;
  }

  if (command === 'extract-ui') {
    if (!opts.out) {
      throw new Error('extract-ui requires --out <dir>');
    }
    const result = extractGilUiBundle(filePath, opts.out, {
      unitIds: opts.units.length > 0 ? opts.units : null,
      rootIds: opts.roots.length > 0 ? opts.roots : null,
      names: opts.names.length > 0 ? opts.names : null,
      types: opts.types.length > 0 ? opts.types : null,
      all: opts.all,
      includeReferencedTemplates: !opts.noReferencedTemplates,
      includeAllScripts: opts.allScripts,
      includeServerLogic: !opts.noServerLogic,
      playerCount: opts.playerCount,
      baseName: opts.baseName,
      writeGia: !opts.noGia,
      writeSave: !opts.noSave,
      writeLuaFiles: !opts.noLua,
      writeBridge: !opts.noBridge,
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'inject-ui') {
    if (!opts.gia) {
      throw new Error('inject-ui requires --gia <ui.gia>');
    }
    const bridgeManifest = opts.bridge
      ? JSON.parse(readFileSync(resolve(opts.bridge), 'utf8'))
      : null;
    const result = injectGiaFileIntoGil(filePath, opts.gia, opts.out, {
      mode: opts.mode,
      conflictPolicy: opts.conflict,
      bridgeManifest,
      replaceRootIds: opts.replaceRoots.length > 0 ? opts.replaceRoots : null,
      layoutParentId: opts.layoutId,
      mountUnderWidgetId: opts.mountUnder,
      syncScripts: !opts.noScripts,
      autoCalibrateLua: opts.autoCalibrateLua,
      preserveUnknownComponents: !opts.noPreserveUnknown,
      strictMounts: !opts.allowDanglingMounts,
      strictTemplateRefs: !opts.allowDanglingTemplateRefs,
      allowOverwrite: opts.inPlace,
      dryRun: opts.dryRun,
      updateTimestamps: opts.touchTimestamps,
    });
    let writtenLedgerPath = null;
    if (opts.ledgerOut && result.report?.guidRemapLedger) {
      writtenLedgerPath = resolve(opts.ledgerOut);
      mkdirSync(dirname(writtenLedgerPath), { recursive: true });
      writeFileSync(writtenLedgerPath, JSON.stringify(result.report.guidRemapLedger, null, 2) + '\n', 'utf8');
    }
    const summary = {
      ok: result.verification?.ok ?? true,
      dryRun: opts.dryRun,
      inputGilPath: result.inputGilPath,
      giaPath: result.giaPath,
      outputGilPath: opts.dryRun ? null : result.outputGilPath,
      backupPath: result.backupPath || null,
      ledgerPath: writtenLedgerPath,
      report: result.report,
      verification: result.verification,
    };
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  if (command === 'audit-lua') {
    const result = auditGilLuaReferences(filePath, {
      savePath: opts.fromSave ? resolve(opts.fromSave) : null,
      luaDir: opts.fromLuaDir ? resolve(opts.fromLuaDir) : null,
      includeGilEmbeddedScripts: !opts.fromSave && !opts.fromLuaDir,
    });
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) {
      process.exitCode = 2;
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

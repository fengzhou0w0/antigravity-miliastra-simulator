# Changelog

All notable changes to **Antigravity Miliastra Simulator** (`antigravity-miliastra-simulator`) will be documented in this file.

## [Unreleased]

## [1.1.1] - 2026-12-15

### Added
- **Upstream Runtime Version Lock & Compatibility Check (`RUNTIME_LOCK.json`, `lib/runtime-lock.mjs`)**:
  - Pinned verified upstream simulator runtimes (`beyond-simulator-mcp@0.7.2`, `beyond-simulator-web@0.7.2`, compatible range `>=0.7.0 <0.8.0`).
  - Updated `scripts/install.ps1` and `scripts/install.sh` to install pinned runtime versions from `RUNTIME_LOCK.json` and verify compatibility automatically.
  - Integrated `runtimeCompatibility` reporting and mismatch warnings into `qxqy_workspace_status`.
- **Real 7.2.0 `.gil` Lossless Regression Suite (`tests/real-gil-regression.test.mjs`, `npm run test:real-gil`)**:
  - Added external-corpus regression harness (`QXQY_REAL_GIL_DIR`) verifying `parseGil`, byte-identical no-op `patchGil` repacking, `extractGilReadonlyContext`, `catalogGilUiUnits`, and full `extractGilUiBundle` → `injectGiaIntoGil(mode=replace)` roundtrips across real 7.2.0 `.gil` archives (verified on 16 real archives / 69.22 MB).
- **Static Lua `serverGet` / `serverSend` Reconciliation (`lib/gil-parser/lua-readonly-audit.mjs`)**:
  - Added comment-aware static auditor checking `serverGet`, `serverSend`, `game.Get*CustomVariable`, and `game.Send*Signal` literals against `.gil` read-only custom variable & signal tables with Levenshtein typo suggestions.
  - Exposed via `npm run gil-parse -- audit-lua` and `qxqy_gil_readonly_context(auditLua: true)`.
- **Workbench UI Tree Diff Preview (`lib/gil-parser/gia-diff.mjs`, `lib/gil-workbench/studio-app-html.mjs`)**:
  - Added `computeGilUiInjectDiff()` computing before/after added, modified, and removed UI widgets, script updates, and GUID remaps.
  - Upgraded the right-hand `.gil` workbench injection flow to preview the full UI tree diff in `dryRun` mode and require explicit confirmation before writing the new `.gil` file to disk.
- **GitHub Actions CI & Local Dev Log (`.github/workflows/ci.yml`, `docs/dev-log.md`)**:
  - Added cross-platform CI matrix covering `windows-latest` and `ubuntu-latest` on Node.js 22.
  - Established `docs/dev-log.md` to track cross-session engineering decisions and verification baselines.

### Fixed
- **Gate D Recursive Archive Detection (`scripts/qxqy-hook-engine.mjs`, `bin/mcp-workspace-router.mjs`)**:
  - Upgraded `detectProjectState()` and `scanPendingGuidLedger()` to recursively scan nested subdirectories (including `gil-extracted/<name>/*.save.json`) and explicit `savePath`/`sourcePath` arguments so unacknowledged `controlGuidChanges` cannot slip past Gate D.
- **Blind Playtest Lock Lifecycle (`scripts/qxqy-hook-engine.mjs`)**:
  - Added configurable TTL (`QXQY_BLIND_TTL_MS`, default 30 min) with automatic expired-entry pruning, automatic release on `Stop`, explicit `[QXQY_BLIND_PLAYTEST_UNLOCK]` tag & `--clear-blind` CLI cleanup, and automatic removal of empty `blind_sessions.json`.
- **Hook Overhead Reduction (`scripts/qxqy-hook-engine.mjs`)**:
  - Eliminated redundant `workspaces.json` writes during `PreToolUse` and added an O(1) fast-path for non-MCP local tools (`read_file`, `edit_file`, `write_file`, `run_command`) when no active blind-playtest lock file exists.

### Changed
- **Modular Refactoring (100% Backwards-Compatible Exports)**:
  - Split `bin/mcp-workspace-router.mjs` into `lib/router/tool-definitions.mjs` and `lib/router/app-handlers.mjs`.
  - Split `lib/gil-parser/patch.mjs` into `lib/gil-parser/patch-verify.mjs` and `lib/gil-parser/patch-loaders.mjs`.
  - Split `lib/gil-parser/gia-bridge.mjs` verification and diff concerns into `lib/gil-parser/gia-verify.mjs` and `lib/gil-parser/gia-diff.mjs`.

## [1.1.0] - 2026-12-15

### Added
- **Cross-Template & Grid-Item Dependency Closure (`lib/gil-parser/ui-catalog.mjs`, `gia-bridge.mjs`, `save-bridge.mjs`)**:
  - `resolveUnitDependencyClosure()` & `extractGuidsFromRawBytes()`: Automatically detects and recursively bundles referenced sub-templates from both Template Reference widgets (`kindCode=89`, `f77`/`f76`) and Grid View item templates (`kindCode=92`, `f80`/`f79`) with cycle protection.
  - Cross-`.gil` injection automatically remaps nested `f77`/`f76`/`f80`/`f79` and `infoRelatedGuids` targets on GUID collision, and `verifyInjectedGil()` validates against dangling template references.
  - `convertGiaToSimulatorSave()` automatically resolves `referencedPrefabId` and `itemPrefabId` to Authoring node IDs.
- **Post-Remap Lua Semantic Calibration (`lib/gil-parser/lua-guid-calibrator.mjs`)**:
  - `buildGuidRemapLedger()`: Generates structured `qxqy-gil-guid-remap-ledger` records (matching `controlGuidChanges` semantics) and optionally writes `<stem>.guid-remap-ledger.json` when GUID collisions occur.
  - `calibrateLuaSourceGuids()` / `calibrateLuaScriptList()`: Lexer-aware Lua calibrator that skips comments, string literals, and runtime instance ID contexts while safely updating template index constants and client UI API arguments (`--auto-calibrate-lua safe|all|none`), plus `formatGuidCalibrationPrompt()` alerts for any uncalibrated bare literals.
- **MCP App Visual `.gil` Bidirectional Workbench (`lib/gil-workbench/state.mjs`, `studio-app-html.mjs`, `bin/mcp-workspace-router.mjs`)**:
  - Added a collapsible `.gil 工作台` drawer inside the right-hand `open_qxqy_studio` MCP App panel with workspace/external `.gil` discovery & recent history persistence, live save provenance tracking (new project vs extracted `.gil`/unit), automatic in-place replace vs cross-stage add intent detection, one-click unit extraction & editor open (`app_gil_extract_and_open`), and one-click lossless injection (`app_gil_inject_current`) with pending `controlGuidChanges` guard.
- **Read-Only `.gil` Server Context Reconciliation (`lib/gil-parser/readonly-context.mjs`)**:
  - `extractGilReadonlyContext()` & `formatReadonlyContextLuaTemplate()`: Read-only extraction of server custom variables (`f4`/`f5`), server signals (`f10`), localization keys (`f35`), global audio (`f23`), and global timers (`f12`), exposed via `qxqy_gil_readonly_context` MCP tool, `npm run gil-parse -- readonly-context`, and the workbench `导出只读对账` action.
- **Bidirectional `.gil` ↔ Client UI Bridge (`lib/gil-parser/ui-catalog.mjs`, `gia-bridge.mjs`, `save-bridge.mjs`)**:
  - `catalogGilUiUnits()` / `npm run gil-parse -- catalog-ui`: Classifies `.gil` `f9` client UI into extractable functional units (server `客户端控件容器` `kindCode=82` + client root subtrees and independent client templates) while protecting built-in HUD layouts.
  - `buildGiaFromGilUnits()` & `extractGilUiBundle()` / `npm run gil-parse -- extract-ui`: Extracts selected (or all) functional UI units from `.gil` into official standard `.gia`, ready-to-open `qxqy-simulator-save` v4 `.save.json`, `gil-ui-bridge.json` provenance + raw-bytes snapshot manifest, and `lua/` sources together by default.
  - `injectGiaIntoGil()` & `injectGiaFileIntoGil()` / `npm run gil-parse -- inject-ui`: Losslessly injects single-function client UI (`mode=add`) or performs bridge-backed in-place replacement (`mode=replace`) directly into `.gil` `f9`/`f50` with automatic GUID collision remapping, internal reference/mount rewriting, unknown `f505` component snapshot preservation, default non-overwrite new-file output, and full `verifyInjectedGil()` byte-level verification.
- **Upstream-Safe MCP Router Tools (`bin/mcp-workspace-router.mjs`)**: Added independent-namespace tools `qxqy_gil_inspect_ui`, `qxqy_gil_extract_ui`, `qxqy_gil_inject_ui`, and `qxqy_gil_readonly_context` with Gate D pending-GUID protection in `scripts/qxqy-hook-engine.mjs`.
- **Standalone Bridge Skill (`skills/qxqy-gil-bridge/SKILL.md`)**: Isolated from upstream-synced skill directories so `npm run sync-upstream` remains 100% conflict-free.

## [1.0.0] - 2026-12-14

### Added
- **Antigravity 2.0 Native Plugin Bundle (`miliastra-simulator`)**: `plugin.json`, `mcp_config.json`, `hooks.json`, `assets/logo.svg`, and lightweight `rules/AGENTS.md`.
- **Multi-Workspace Stdio MCP Router (`bin/mcp-workspace-router.mjs`)**: Dynamic per-workspace `beyond-simulator-mcp` pooling, relative path normalization, `ws-<hash>:project-<n>` handle affinity isolation, and `ui://miliastra-simulator/studio.html` MCP App with one-click GUID ledger push.
- **Sidecar Loopback CSP Proxy (`sidecars/web/`)**: Dynamic per-workspace `beyond-simulator-web` supervision, Host/Origin same-origin alignment, and surgical stripping of `frame-ancestors 'none'` for Antigravity Aux Pane embedding.
- **5 Configurable Lifecycle Hard Gates (`scripts/qxqy-hook-engine.mjs`)**: Real-time workspace state sync plus physical enforcement for blind playtest isolation, Steps 1–4 simulator lock, 2D/3D knowledge isolation, pending `controlGuidChanges` protection, and Step 6 Stop evidence check (configurable via `.qxqy-gates.json`).
- **Orchestrator Pipeline (`skills/qxqy-game-studio/workflows/qxqy_studio_pipeline.py`)**: Native Antigravity `run_workflow` stages for PREFLIGHT + Gate 1A blind review, parallel Step 3/4 specs, and Step 6 physical-sandbox blind playtest + `blind-1.json` capture.
- **Complete Research Archive (`docs/research/`)**: Preserved the full 5-volume Orchestrator analysis reports, 6 reference screenshots, and sanitized research automation scripts (`orchestrate_research.py` & `consolidate_ppt.py`) documenting how the project was researched and founded.
- **Standalone `.gil`/`.gia` Parser & Lossless Patcher (`lib/gil-parser/`)**: Zero-dependency Node.js ESM binary container codec (`kind=2` `.gil` / `kind=3` `.gia`), lossless Protobuf wire codec & raw tree dumper, 7.2.0 `f9` UI hierarchy + `f74` script mount resolver, `f50` inline Lua extractor, surgical lossless `.gil` Lua/UI patcher (`patchGil`, `verifyPatchedGil`, `.save.json` bridge write-back), simulator bridge manifest builder, and CLI (`npm run gil-parse`).
- **Cross-Platform Installers & E2E Smoke Tests**: `scripts/sync-upstream-skills.mjs`, `scripts/install.ps1`, `scripts/install.sh`, `tests/smoke.test.mjs`, and `tests/gil-parser.test.mjs`.
- **GPL-3.0 Compliance**: Verbatim GNU GPL v3.0 `LICENSE`, `THIRD_PARTY_NOTICES.md`, SPDX headers, and `UPSTREAM_LOCK.json` commit provenance tracking.

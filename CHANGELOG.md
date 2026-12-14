# Changelog

All notable changes to **Antigravity Miliastra Simulator** (`antigravity-miliastra-simulator`) will be documented in this file.

## [Unreleased]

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

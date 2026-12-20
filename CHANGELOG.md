# Changelog

All notable changes to **Antigravity Miliastra Simulator** (`antigravity-miliastra-simulator`) will be documented in this file.

## [1.5.0] - 2026-12-20

### Added
- **Upstream 1.1.0 (DSH 3.1.0) Runtime & Changelog Lock (`RUNTIME_LOCK.json`, `scripts/sync-upstream-skills.mjs`, `skills/UPSTREAM_LOCK.json`)**:
  - Upgraded pinned upstream packages to `beyond-simulator-mcp@1.1.0` and `beyond-simulator-web@1.1.0` (`compatibleRange: ">=1.0.0 <2.0.0"`).
  - Recorded upstream changelog URL (`https://docs.qq.com/doc/DQ0N2dHpnSktIUmpu`) across lockfiles, sync scripts, and README.
  - Synced upstream skills (`qxqy-simulator`, `qxqy-game-studio`) to `duduk233/miliastra-beyond-simulator@2f88c2a587` and `duduk233/Miliastra-image-editor-webui@5be2e2799f`.
- **Upstream 1.1.0 Feature Parity (`sidecars/web/main.mjs`, `scripts/qxqy-hook-engine.mjs`, `rules/AGENTS.md`)**:
  - Guarded `SESSION_SHIM_JS` against `/editor/play?review=1#<reviewId>` so AI two-way play annotations never overwrite `sessionStorage` or pollute active editor session tracking.
  - Added `qxqy_studio_play_annotate` to Gate B (Steps 1–4 simulator lock) and documented `qxqy_studio_play_annotate` + `qxqy_studio_export` (`format: "gia-server"`).

### Changed
- **Mod Compatibility & Lifecycle (`mods/`)**:
  - Upgraded `mask-enable-fill` to `v1.2.0` and `nonmask-primitive-radial90` to `v1.1.0` with dual `1.1.x` / `1.0.x` profiles.
  - **Removed** `fix-sibling-order.mod.mjs` because upstream `1.1.0` already aligns front-to-back `children` ordering with `GetSiblingIndex` / `SetSiblingIndex` and `zIndex = -ht(t.z)`; backend Mod hook infrastructure (`mods/backend-register.mjs`) is retained for future hot-patches.

### Fixed
- **Right-Hand Panel Mod Toggle Reliability (`sidecars/web/main.mjs`, `lib/gil-workbench/studio-app-html.mjs`, `lib/router/app-handlers.mjs`, `bin/mcp-workspace-router.mjs`)**:
  - Added `ownsFixedPort` guard in `sidecars/web/main.mjs` so secondary Sidecar instances no longer overwrite `workspaces.json` `proxyToken`.
  - Added `OPTIONS` CORS preflight support (preserving `x-qxqy-token` CSRF validation) on `/__qxqy_mods/toggle` and automatic direct fetch fallback when the host rejects `app_gil_workbench(set_mod_enabled)`.
  - Increased backend mod toggle request timeout from `5000ms` to `15000ms` and exposed full error text via `statusEl.title`.

## [1.4.6] - 2026-12-18

### Added
- **MCP Single-Frame Guard & Downstream Auto-Recovery (`lib/router/frame-guard.mjs`, `bin/mcp-workspace-router.mjs`)**:
  - Added `guardMcpToolResult` and `serializeSafeRpcMessage` to prevent oversized responses (such as `qxqy_studio_get`) from exceeding MCP single-frame transport limits—automatically spilling full snapshots to `<workspace>/.qxqy-mcp-cache/` and returning a compact structural summary.
  - Added `BackendProcess.isAlive()`, `evictBackend()`, `resetBackendForWorkspace()`, and automatic respawn/retry on recoverable downstream `beyond-simulator-mcp` crashes or timeouts.
- **Sidecar Live Session Tracking, Client Error Capture & SSE Bus (`sidecars/web/main.mjs`)**:
  - Upgraded `SESSION_SHIM_JS` to auto-register active editor/play `sessionId`s, capture `window.onerror` / `unhandledrejection` / `console.error`, and auto-reload on SSE commands.
  - Added `/__qxqy_live/status`, `/__qxqy_live/events` (SSE), `/__qxqy_live/register_session`, `/__qxqy_live/client_log`, `/__qxqy_live/client_logs`, `/__qxqy_live/command`, and `/__qxqy_live/editor_api`.
- **Unified Left-to-Right Live Control (`qxqy_live_control`, `lib/router/live-control.mjs`, `lib/gil-workbench/studio-app-html.mjs`)**:
  - Added the `qxqy_live_control` MCP tool giving the AI full real-time control over the right-hand simulator: `editor_get` (with `section` / `scriptName` / `controlId` slicing), `editor_patch` (auto-filling `expectedRevision` + SSE UI refresh), `editor_save`, `editor_load`, `play_get`, `play_control`, `client_logs`, `ui_navigate`, `mod_list` / `mod_toggle`, `instance_*`, `gil_workbench`, and `reconnect_backend`.
  - Connected `studio-app-html.mjs` to `/__qxqy_live/events` for live `switch_view`, `reload_editor`, `reload_workbench`, `mod_changed`, `instance_changed`, and `toast` updates.

### Changed
- **Rules & Tests (`rules/AGENTS.md`, `tests/smoke.test.mjs`)**:
  - Documented `qxqy_live_control` and `.qxqy-mcp-cache/` frame-guard behavior in `rules/AGENTS.md`, and added smoke tests 11 & 12 in `tests/smoke.test.mjs`.

## [1.4.5] - 2026-12-17

### Added
- **Built-in `nonmask-primitive-radial90` Mod (`mods/nonmask-primitive-radial90.mod.mjs` v1.0.0)**:
  - Skips `Radial90` fill clipping in `play-renderer.js` `Qw()` for non-mask `StaticReference` built-in shapes (`100001..100200`), fixing missing forehead bangs and star/diamond hairpins while keeping the rule independently toggleable in the toolbar **Mod** dropdown.

### Changed
- **Documentation & Tests (`README.md`, `tests/smoke.test.mjs`)**:
  - Documented `nonmask-primitive-radial90` in `README.md` and added smoke test coverage for it in `tests/smoke.test.mjs`.

## [1.4.4] - 2026-12-17

### Added
- **Non-Intrusive Simulator Mod System (`mods/`, `sidecars/web/main.mjs`)**:
  - Added the runtime Mod loader (`mods/index.mjs`) and authoring guide (`mods/MODDING.md`) supporting `asset` hot-patches and `client-script` same-origin injections without modifying upstream `node_modules` files.
  - Added `GET /__qxqy_mods` status inspection, `POST /__qxqy_mods/toggle` runtime enable/disable (with `X-QXQY-Token` protection), `mods-state.json` persistence, and `needsAssetTransform` cache-busting so toggling mods off never serves stale `304` cached assets.
  - Added `list_mods` and `set_mod_enabled` actions to `app_gil_workbench` (`lib/router/tool-definitions.mjs`, `lib/router/app-handlers.mjs`).
- **Toolbar Mod Dropdown (`lib/gil-workbench/studio-app-html.mjs`)**:
  - Added a **Mod** button with an enabled-count badge to the left of the **实例** button, opening a dropdown list where each mod can be toggled via checkbox and immediately refreshes the simulator view.
- **Built-in `mask-enable-fill` Mod (`mods/mask-enable-fill.mod.mjs` v1.1.0)**:
  - Restores `fillType` / `fillAmount` / `fillRadial*` metadata on `tw()` synthetic mask nodes from the flat node list and applies `Rv()` fill clipping across `Jv` / `Zv` / `Qv` / `ew` / `jf` / `Xf` in `play-renderer.js`.

### Changed
- **Documentation & Installers (`README.md`, `scripts/install.ps1`, `scripts/install.sh`)**:
  - Documented the non-intrusive Mod mechanism in `README.md`.
  - Included `mods/` in `install.ps1` and `install.sh`, and made `install.ps1` fall back to in-place file overwrite when `sidecars` is locked by a running process.

## [1.4.3] - 2026-12-17

### Fixed
- **Sidecar Proxy POST Abort Regression (`sidecars/web/main.mjs`)**:
  - Switched the upstream abort listener from `req.once('close', ...)` to `res.once('close', ...)` so completed `POST` request bodies (e.g., `/editor/api/play`) no longer prematurely destroy pending upstream requests with `502 socket hang up`.

## [1.4.2] - 2026-12-17

### Fixed
- **Save-Level Lua Readonly Audit (`lib/gil-parser/lua-readonly-audit.mjs`)**:
  - Fixed `auditGilLuaReferences` reading `save.scripts` instead of `save.assets.scripts` when auditing `.save.json` archives, ensuring `serverGet`/`serverSend` typo checks scan inline simulator scripts properly.
- **UI Inject Diff Preview Contract (`lib/gil-parser/gia-diff.mjs`)**:
  - Fixed `computeGilUiInjectDiff` reading non-existent `guidRemapLedger.entries` and stale `kindName`/`scriptIds` widget properties; now maps `controlChanges` + `scriptChanges` and `primaryKind` / `mountedScriptIds` accurately.
- **Studio Context Attachment & UI Controls (`lib/gil-workbench/studio-app-html.mjs`)**:
  - Fixed `btnAttachCtx` reading `wbState.workspace` instead of `wbState.activeWorkspace`, restoring instance workspace paths in attached chat context capsules.
  - Synced `btnDeleteSave.disabled` with whether the selected save resides under `gil-extracted/`, used `copyText()` fallback in `sendPromptToChat`, and aligned app version metadata.
- **Hook Engine Gate A Hardening (`scripts/qxqy-hook-engine.mjs`)**:
  - Normalized `read_file` path argument aliases (`Path`/`path`/`filePath`/`TargetFile`/`AbsolutePath`) with `path.resolve()` prefix validation to block `..` traversal bypasses, guarded stdin JSON parsing, and cleaned up temporary files on atomic write fallback.
- **Protobuf Varint Safety (`lib/gil-parser/protobuf.mjs`)**:
  - Added upper-bound validation for protobuf field numbers and preserved `BigInt` for packed varints exceeding `Number.MAX_SAFE_INTEGER`.

### Security & Performance
- **Workbench State Caching & Atomic Persistence (`lib/gil-workbench/state.mjs`, `lib/router/app-handlers.mjs`)**:
  - Added `(path, mtimeMs, size)` LRU cache (max 32 entries) to `summarizeGilFile`, removed redundant duplicate `buildGilWorkbenchState` calls in `app_gil_workbench_state`, and upgraded `writeWorkbenchStore` to atomic temp-file rename with cleanup.
- **Sidecar Proxy Hardening & Idle Reclamation (`sidecars/web/main.mjs`, `lib/router/app-handlers.mjs`)**:
  - Added per-process `X-QXQY-Token` CSRF protection for `/__qxqy_proxy_reset_instance` and `/__qxqy_proxy_save_download`, restricted `reset_instance` workspaces to registered instances, validated download filenames against `.`/`..`, added 30-minute idle web backend reclamation, and destroyed upstream requests on client disconnect.
- **MCP Router Reliability (`bin/mcp-workspace-router.mjs`)**:
  - Added configurable RPC timeout (`QXQY_RPC_TIMEOUT_MS`, default 60s), cleared rejected `readyPromise` on initialization failure, and deduplicated handle route resolution.
- **Installer Parity (`scripts/install.ps1`, `lib/runtime-lock.mjs`)**:
  - Aligned `install.ps1` to clean `bin` and `sidecars` directories before copying (matching `install.sh`), and updated CLI example version comments in `runtime-lock.mjs`.

## [1.4.1] - 2026-12-16

### Added
- **Extracted Save Cleanup (`lib/router/app-handlers.mjs`, `lib/router/tool-definitions.mjs`, `lib/gil-workbench/studio-app-html.mjs`)**:
  - Added `cleanup_extracted` action (`app_gil_workbench`) and `删此提取` / `清理旧提取` buttons next to the active save selector to safely remove accumulated `gil-extracted/` temporary directories while preserving the currently selected save and all manually saved `.save.json` files outside `gil-extracted/`.

### Changed
- **Studio Top Toolbar Declutter (`lib/gil-workbench/studio-app-html.mjs`)**:
  - Removed the redundant brand title from the top bar, moved instance management controls into a collapsible `#inst-panel` drawer (keeping `初始化实例` on the top bar), grouped view-mode toggles into a segmented control, bounded `.gil` badge width with full-name hover tooltips, and expanded `#status-msg` to fill the space adjacent to `实时预览`.

### Fixed
- **Upstream Export Disk Persistence (`sidecars/web/main.mjs`)**:
  - Fixed `导出落盘失败: Failed to fetch` in `DOWNLOAD_SHIM_JS` by intercepting `URL.createObjectURL` and delaying `URL.revokeObjectURL` to read directly from the cached `Blob` (and decoding `data:` URLs inline) instead of relying on an async `fetch(blob:...)` race.

## [1.4.0] - 2026-12-16

### Added
- **Upstream 1.0.x `serverLogic` Full Conversion (`lib/gil-parser/save-bridge.mjs`, `readonly-context.mjs`)**:
  - Upgraded `buildServerLogicFromGilContext` from v0.7.2 rules-only output to full upstream `beyond-simulator` 1.0.x schema: emits formal `serverLogic.variables` (`version: 1`, `defs`, `saveStructs`, `saveTemplates`, `activeTemplateIndex`, `saveSlot`), `serverLogic.signalSchemas` (18 supported `SIGNAL_TYPES` with numeric param-name sanitization), and `serverLogic.playerCount` (1–16 inferred from `.gil` `f11` `LevelSettings`, Lua `Player1..16`/`Avatar1..16` references, or explicit override).
  - Expanded supported variable types to all 23 upstream 1.0.x types (adding `Faction`, `FactionList`, `StructList`), with strict Int32 clamping, 1000-byte UTF-8 string truncation, list-length bounds, and `Dict` key/value type declarations.
  - Added reserved player variable protection (`1_chip_1`–`10_chip_1` and `2_mirror_1`) so extracted saves never violate upstream `assertCustomPlayerName`, automatically scaffolding minimal `saveStructs`/`saveTemplates` or `mirrorCenter` when detected.
  - Added `entityType: 'PlayerSelf'` and named `fromSignalParam` alignment to generated signal listener stubs to satisfy upstream `checkPlayerScope` validation.
- **Enhanced `.gil` Read-Only Context Parsing (`lib/gil-parser/readonly-context.mjs`, `index.mjs`)**:
  - Added `parseGilLevelSettings(f11Bytes)` to extract stage max player count (`1..16`) and faction counts from top-level `f11`.
  - Extended `decodeCustomVarDefaultPreview` to decode `Vector3`, list defaults (`IntList`, `FloatList`, `StringList`, `BoolList`, `Vector3List`, `GuidList`, `FactionList`, etc.), and `Dict` key/value types.
- **CLI & MCP Tool Options (`lib/gil-parser/cli.mjs`, `lib/router/tool-definitions.mjs`, `bin/mcp-workspace-router.mjs`, `lib/router/app-handlers.mjs`)**:
  - Added `--player-count <1-16>` and `--no-server-logic` flags to `gil-parse extract-ui` and `playerCount` option to `qxqy_gil_extract_ui` / `app_gil_workbench`.

### Fixed
- **Upstream 1.0.x UI Widget Fidelity (`lib/gil-parser/save-bridge.mjs`)**:
  - Decoded native 7-byte `WrapperGuid` (`f501`) on `reference` widgets into editable `referencedPrefabId` (GUID string) and `giaRaw.templateRefSlot` without setting opaque `templateRefSlotBase64`, enabling direct editing and Lua `ref.referencedPrefabIndex` out of the box.
  - Aligned `animation` (`animationId` string + `layer` `'AboveAllControls' | 'BelowAllControls'`) and `fullscreen` (`animationId`) with upstream 1.0.x `studio/gia/codec.js`.
  - Fixed `decodeRectTransform` so present protobuf `scale` / `pivot` submessages with zero-omitted components decode to `0` instead of falling back to `1` or `0.5`.

## [1.3.2] - 2026-12-16

### Added
- **New Sparse Blank `.gil` Format Support (`lib/gil-parser/gil.mjs`, `gia-bridge.mjs`, `cli.mjs`, `index.mjs`)**:
  - Recognized `f34` (`ArchiveFormatFlag`) and exposed `schemaVersion`, `archiveFormatFlag`, and `isSparseArchive` in `parseGil` / `buildSimulatorBridgeManifest` / `cli.mjs inspect`.
  - Added `buildDefaultBuiltinLayoutWidget` (byte-identical to real `.gil` `1073741825`「默认布局」) so `injectGiaIntoGil` automatically synthesizes a standard default HUD layout root when injecting server UI containers into newly exported blank sparse `.gil` archives that omit `f9` / `f50`.

### Changed
- **Upstream Runtime Upgrade (`RUNTIME_LOCK.json`, `scripts/qxqy-hook-engine.mjs`)**:
  - Upgraded pinned upstream simulator packages to `beyond-simulator-mcp@1.0.1` and `beyond-simulator-web@1.0.2` (`compatibleRange: >=1.0.0 <2.0.0`).
  - Added newly introduced `1.0.1` tools (`qxqy_studio_import`, `qxqy_server_logic_*`) to Gate B in `qxqy-hook-engine.mjs`.

### Fixed
- **Reset Instance Clears Write-Back & Export Panel (`lib/gil-workbench/studio-app-html.mjs`)**:
  - Fixed `applyInstanceSwitchState(..., true)` so clicking **初始化实例** now fully resets the right-hand **回写与导出（模拟器 → .gil）** panel (`saveSelect`, `provenanceBox`, `intentPill`, `guidWarningBox`, `injectOutName`, `injectCalMode`, `chkForceGuid`, `injectDiffPreview`, `injectResult`, `extractResult`, and export button states) back to a clean blank state.

## [1.3.1] - 2026-12-16

### Changed
- **Native Antigravity `aux_pane` Integration (`lib/gil-workbench/studio-app-html.mjs`, `lib/router/app-handlers.mjs`, `lib/router/tool-definitions.mjs`)**:
  - Removed the custom in-panel AI chat sidebar (which could not access local `ConversationService` credentials inside MCP server processes).
  - Replaced it with native top-toolbar controls: **🔄 同步编辑器** (`reload_editor`, hot-reloads the latest on-disk `.save.json` after AI edits) and **📎 附带存档到对话** (attaches current workspace, `.save.json`, and target `.gil` via official `ui/update-model-context` in `aux_pane` split mode, or displays clear split-pane guidance in `global` full-page mode).
- **Upstream Skill Sync (`skills/UPSTREAM_LOCK.json`)**:
  - Synced upstream GPL-3.0 skills (`simSha: d2f0f4612f`, `imgSha: 4989b9a184`).

### Added
- **Automated GitHub Release Workflow (`.github/workflows/release.yml`)**:
  - Added a tag-triggered (`v*`) GitHub Actions workflow that extracts release notes from `CHANGELOG.md` and automatically creates/updates the corresponding GitHub Release.

## [1.3.0] - 2026-12-15

### Added
- **In-Panel AI Realtime Chat Sidebar (`lib/gil-workbench/studio-app-html.mjs`, `lib/router/app-handlers.mjs`, `lib/router/tool-definitions.mjs`)**:
  - Added a top-toolbar **💬 AI 对话** button that toggles a docked right-hand AI chat sidebar alongside the simulator iframe.
  - Integrated Antigravity `ConversationService` (`ai_chat_status`, `ai_chat_send`, `ai_chat_reload_editor`) with automatic editor context attachment (active workspace, current `.save.json`, target `.gil`), model tier selection (`flash` / `pro`), quick action prompts, live tool-call progress badges, and automatic editor archive hot-reload as soon as the AI finishes a turn.
- **Force Mouse Interaction on `.gil` Extraction (`lib/gil-parser/save-bridge.mjs`, `lib/gil-workbench/studio-app-html.mjs`, `lib/router/app-handlers.mjs`, `bin/mcp-workspace-router.mjs`)**:
  - Added `forceShowCursor` (default `true`) setting `showCursor = true` on all extracted `container` nodes (including merged multi-server containers) so stages that rely on server node graphs to enable cursors remain mouse-interactive in the simulator.

### Fixed
- **Cold-Start `ECONNREFUSED` on First Open (`sidecars/web/main.mjs`)**:
  - Fixed a startup race condition where concurrent first-open requests received the backend port before `/health` became ready, added free-port probing via `net.createServer`, and added automatic backend recovery + single-retry on `ECONNREFUSED` (plus a friendly auto-refresh fallback page).
- **`.gil` Playtest Compatibility Crashes (`lib/gil-parser/save-bridge.mjs`)**:
  - Normalized `GUID` / `GUIDList` custom variable types to upstream `Guid` / `GuidList` and filtered unsupported server variable types (e.g. `Faction`, `FactionList`, `StructList`) to fix `unsupported custom variable type: GUID`.
  - Upgraded `applySimulatorLuaCompatShim` to a lexer-aware statement-level shim handling inline `if ... then ... end` and semicolon-separated `.imageType = ...` assignments without swallowing trailing statements (`OnStart: cannot set imageType, no such field`).
  - Converted numeric `.horizontalAlignment = 0|1|2` and `.verticalAlignment = 0|1|2` assignments to `Enum.TextHorizontalAlignment.*` / `Enum.TextVerticalAlignment.*` with lossless write-back markers to fix `undefined at $.scene.changed[0].horizontalAlignment`.

## [1.2.0] - 2026-12-15

### Added
- **One-Click Play-Ready `.gil → Simulator` Full Extraction (`lib/gil-parser/save-bridge.mjs`, `gia-bridge.mjs`, `studio-app-html.mjs`, `app-handlers.mjs`)**:
  - Added recursive Lua `require(...)` dependency closure (`extractLuaRequireTargets` / `resolveScriptRequireClosure`) so transitive helper modules are automatically included alongside mounted scripts.
  - Aligned `.save.json` script paths directly with upstream `default_import_file/` aliases (defaulting `luaPathPrefix` to `''`), merged multiple selected server containers into `assets.server.root`, and preserved multi-mount script bindings.
  - Added automatic `serverLogic` generation (`buildServerLogicFromGilContext`) mapping `.gil` server custom variables (`f4`/`f5`), signals (`f10`), and Lua `GetGlobalCustomVariableValue` / `SendSignal` calls into upstream v0.7.2 `entityCreated` and `signal` rules.
  - Added reversible simulator compatibility shim (`applySimulatorLuaCompatShim` / `stripSimulatorLuaCompatShim`) wrapping standalone `.imageType = ...` assignments with `pcall` inside `.save.json` copies for built-in primitive image IDs (`100001..100006`) and stripping the marker losslessly on `.gil` write-back.
  - Upgraded the workbench Extract card to select all UI units and check all `f50` scripts + `serverLogic` by default, display script/variable/signal previews, and provide a **▶ 一键提取并试玩** button (plus a top-toolbar **▶ 试玩** shortcut to `/editor/play`).
- **Folder-Centric `.gil` Workbench & Per-Directory Action History (`lib/gil-workbench/state.mjs`, `studio-app-html.mjs`)**:
  - Upgraded the workbench top bar from single-file selection to `.gil` folder directory selection (`rememberTargetDir`, also auto-resolving parent directory if a single `.gil` file or quoted path is pasted), with `.gil` file dropdown selection moved directly into the Extract card.
  - Added persistent per-directory `.gil` history (`directoryHistory` in `gil-workbench.json`) tracking `import`, `process` (UI extraction, readonly context export, staging), and `export` actions per file, rendered in a collapsible full-width history panel with action-type filters, current-directory toggle, and one-click directory/`.gil` switching.
- **Two-Stage Staged `.gil` Write-back & Export + Copy Original Filename (`lib/router/app-handlers.mjs`, `studio-app-html.mjs`)**:
  - Upgraded the write-back card (`回写与导出（模拟器 → .gil）`) to a safe two-step flow: **暂存并预览 Diff** (`stageTemp: true`) writes into an isolated temporary `.gil` under `${PLUGIN_DATA}/staged-gil/` without touching the original directory; **导出 .gil** (`export_staged`) writes the verified `.gil` (and remap ledger) to the original `.gil` directory, falling back to `<workspace>/gil-exported/` when no original directory exists.
  - Added a **复制原名** button beside the export filename input with clipboard fallback for sandboxed iframes.
- **Isolated Multi-Instance Simulator Switcher (`lib/gil-workbench/state.mjs`, `lib/router/app-handlers.mjs`, `sidecars/web/main.mjs`, `studio-app-html.mjs`)**:
  - Added top-toolbar instance selector (`默认实例` + custom isolated instances via inline creation bar & remove action). Each instance runs its own isolated workspace, dedicated `beyond-simulator-web` process/port, and completely independent `.gil` workbench state.
- **Disabled-Tool Troubleshooting Documentation (`README.md`, `studio-app-html.mjs`)**:
  - Added a dedicated `README.md` troubleshooting section and in-panel RPC error guidance for Antigravity `permission_denied: tool "..." is disabled` errors.

### Changed
- **Workbench Layout & Wording (`lib/gil-workbench/studio-app-html.mjs`)**:
  - Swapped the two main cards into a natural left-to-right flow: **可视化提取（.gil → 模拟器）** on the left and **回写与导出（模拟器 → .gil）** on the right.
- **Unified Single MCP App Entrypoint (`lib/router/tool-definitions.mjs`, `lib/router/app-handlers.mjs`, `studio-app-html.mjs`)**:
  - Consolidated all 8 fragmented `app_*` tools (`app_gil_workbench_state`, `app_gil_set_dir`, `app_gil_set_target`, `app_gil_extract_and_open`, `app_gil_inject_current`, `app_gil_export_staged`, `app_gil_export_readonly_context`, `app_read_guid_ledger`) plus instance management actions (`create_instance`, `switch_instance`, `delete_instance`) into a single `app_gil_workbench({ action, ... })` tool to prevent partial-button disablement in Antigravity tool toggles.

### Fixed
- **Windows CI Sidecar Process-Tree Cleanup (`tests/smoke.test.mjs`)**:
  - Fixed `EBUSY: resource busy or locked` on `windows-latest` during Test 4 cleanup by terminating the entire sidecar process tree via `taskkill /PID <pid> /T /F` on Windows before removing temporary test directories.
- **Embedded Play Cross-Origin Block (`sidecars/web/main.mjs`)**:
  - Broadened CSP header rewriting to strip all `frame-ancestors` directives (including upstream `/editor/play`'s `frame-ancestors 'self'`) and `x-frame-options`, fixing `Blocked a frame with origin "http://127.0.0.1:4173" from accessing a cross-origin frame` (`qxqyEmbeddedPlay`) inside the Antigravity MCP App iframe.
- **Sandboxed `.gia` Export Download (`sidecars/web/main.mjs`)**:
  - Injected same-origin `/__qxqy_download_shim.js` into `/editor` HTML (compliant with `script-src 'self'`) to intercept `blob:`/`data:` `<a download>` clicks blocked by the MCP App iframe sandbox and persist exports directly to `<activeInstanceWorkspace>/exports/<filename>` via `POST /__qxqy_proxy_save_download` with an on-page toast notification.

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

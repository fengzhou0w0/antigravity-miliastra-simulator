# Changelog

All notable changes to **Antigravity Miliastra Simulator** (`antigravity-miliastra-simulator`) will be documented in this file.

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

# Third-Party Notices & Attribution

This project (**Antigravity Miliastra Simulator**, package `antigravity-miliastra-simulator`, plugin ID `miliastra-simulator`) is licensed under the **GNU General Public License v3.0 or later (`GPL-3.0-or-later`)** — see [LICENSE](./LICENSE) for the full text.

It is an independent Antigravity 2.0 native adapter and workflow integration built around, referencing, and redistributing adapted skills from the following upstream open-source projects by **duduk233** (formerly GitHub user `1475505`):

---

## 1. Upstream Projects Redistributed / Adapted Under GPL-3.0

### `miliastra-beyond-simulator`
- **Author / Maintainer**: `duduk233`
- **Repository**: https://github.com/duduk233/miliastra-beyond-simulator
- **License**: GNU General Public License v3.0 (`GPL-3.0`)
- **npm Runtime Packages Invoked**: `beyond-simulator-mcp`, `beyond-simulator-web`
- **How Used Here**:
  - `skills/qxqy-game-studio/` (`SKILL.md` & `references/`) is synced and adapted from `agent/wonderland-lua-builder/skills/qxqy-game-studio/` with additive Antigravity 2.0 platform guidance (`browser` subagent, `generative_ui` HTML Artifact, MCP App GUID push, and `run_workflow` orchestration).
  - `skills/qxqy-simulator/SKILL.md` is synced and adapted from `skill/SKILL.md` with Antigravity YAML frontmatter and multi-workspace handle routing notes.
  - `bin/mcp-workspace-router.mjs` and `sidecars/web/main.mjs` wrap and orchestrate the globally installed `beyond-simulator-mcp` and `beyond-simulator-web` binaries over standard JSON-RPC stdio and local loopback HTTP.

### `Miliastra-image-editor-webui`
- **Author / Maintainer**: `duduk233`
- **Repository**: https://github.com/duduk233/Miliastra-image-editor-webui
- **Online Tool**: https://qx.070077.xyz
- **License**: GNU General Public License v3.0 (`GPL-3.0`)
- **How Used Here**:
  - `skills/miliastra-image-css-builder/`, `skills/miliastra-image-svg-builder/`, and `skills/miliastra-image-asset-selector/` are synced from `skills/` in the upstream repository and distributed under `GPL-3.0-or-later` with full upstream attribution preserved.

---

## 2. Upstream Projects & Course Materials Referenced

### `dsh-plugin-miliastra-toolbox` & `Miliastra-toolbox`
- **Author / Maintainer**: `duduk233`
- **Repositories**:
  - https://github.com/duduk233/dsh-plugin-miliastra-toolbox (`MIT`)
  - https://github.com/duduk233/Miliastra-toolbox
- **Online QA Service**: https://ugc.070077.xyz
- **How Used Here**: Integrated as a companion Antigravity plugin (`miliastra-toolbox`) providing the 10 official Miliastra Wonderland client UI widget and Lua API documents via MCP (`list_client_documents` / `get_client_document`). No source code from these repositories is copied here.

### `Miliastra-toolbox-primitive-shape`
- **Author / Maintainer**: `duduk233`
- **Repository**: https://github.com/duduk233/Miliastra-toolbox-primitive-shape (`MIT`)
- **Online Tool**: https://qx-img.070077.xyz
- **How Used Here**: Referenced in workflow documentation and automated via Antigravity's browser subagent for 2D primitive fitting and classic/over-limit `.gia` conversion. No source code is copied here.

### `UGC-File-Generate-Utils`
- **Author / Maintainer**: `luern0313`
- **Repository**: https://github.com/luern0313/UGC-File-Generate-Utils (`Apache-2.0`)
- **How Used Here**: Referenced for the 24-byte Miliastra Wonderland `.gia`/`.gil` binary container header/footer framing (`[size-4, 1, 0x0326, kind, body_len]` + `00 00 06 79` footer) and raw Protobuf inspection UX when designing the standalone zero-dependency Node.js module `lib/gil-parser/`. No source code is copied verbatim.

### Course Presentation Reference & Study Screenshots
- **Document**: 《千星奇域2D游戏AI工作流》 — https://ppt.070077.xyz/beyond-ai/index.html
- **Archived Reference Screenshots**: The 6 educational screenshots under `docs/research/images/` (`dsh_plugins.png`, `dsh_preset.png`, `sim_lua_editor.png`, `sim_gia_export.png`, `sim_guid_sync.png`, `sandbox_signal_graph.png`) were extracted from the public course presentation above strictly for research traceability and architectural comparison; copyright in the original presentation graphics and Miliastra Sandbox screenshots remains with their respective authors and HoYoverse / miHoYo.

---

## 3. Original Components in This Repository (GPL-3.0-or-later)

The following files were authored specifically for Antigravity 2.0 native integration:
- `plugin.json`, `mcp_config.json`, `hooks.json`, `assets/logo.svg`
- `bin/mcp-workspace-router.mjs` (Dynamic multi-workspace Stdio MCP router, `ws-<hash>:project-<n>` handle isolation, and `ui://miliastra-simulator/studio.html` MCP App with one-click GUID ledger push)
- `sidecars/web/sidecar.json`, `sidecars/web/main.mjs` (Dynamic per-workspace `beyond-simulator-web` supervisor & loopback same-origin CSP proxy)
- `scripts/qxqy-hook-engine.mjs` (Real-time workspace state sync & 5 configurable physical workflow hard gates)
- `scripts/sync-upstream-skills.mjs`, `scripts/install.ps1`, `scripts/install.sh`
- `rules/AGENTS.md`
- `skills/qxqy-game-studio/workflows/qxqy_studio_pipeline.py`
- `lib/gil-parser/` (Standalone zero-dependency `.gil` / `.gia` binary container codec, lossless Protobuf wire parser & raw dumper, 7.2.0 `f9`/`f50` UI mount & Lua extractor, simulator bridge manifest builder, and CLI)
- `lib/gil-workbench/`, `lib/router/` (Bidirectional `.gil` visual workbench state manager, multi-instance isolation, MCP App HTML renderer, and unified `app_gil_workbench` dispatcher)
- `mods/` (`mods/index.mjs`, `mods/MODDING.md`, and built-in runtime hot-patches such as `mask-enable-fill.mod.mjs` and `nonmask-primitive-radial90.mod.mjs` injected via the Sidecar proxy without modifying upstream files on disk)
- `tests/smoke.test.mjs`, `tests/gil-parser.test.mjs`, `docs/architecture.md`, `docs/research/` (research reports & orchestration scripts), `README.md`, `CHANGELOG.md`

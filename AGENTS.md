# antigravity-miliastra-simulator 仓库维护约定

本文件仅作用于 `antigravity-miliastra-simulator` 插件仓库本身（`rules/AGENTS.md` 则是分发给下游 2D+Lua 游戏工程的规则，请勿混写）。

## 1. 上游同步与全量下游对齐
- **上游更新日志参考文档**：`https://docs.qq.com/doc/DQ0N2dHpnSktIUmpu`
- **上游 Git 仓库**：
  - `https://github.com/duduk233/miliastra-beyond-simulator`
  - `https://github.com/duduk233/Miliastra-image-editor-webui`
- 每次同步或兼容上游更新时，**必须全量核查并对齐所有下游内容**，不能只升版本号：
  1. `RUNTIME_LOCK.json` 与 `lib/runtime-lock.mjs`（以及全局 `beyond-simulator-mcp` / `beyond-simulator-web`）；
  2. `scripts/sync-upstream-skills.mjs` 与 `skills/`（含 `skills/UPSTREAM_LOCK.json`）；
  3. `mods/*.mod.mjs`（确认上游是否已修复可归档，或锚点变化需要适配）；
  4. `sidecars/web/main.mjs` 与 `bin/mcp-workspace-router.mjs`（含路由、`SESSION_SHIM_JS`、`proxyToken` 守卫与交互按钮链路）；
  5. `scripts/qxqy-hook-engine.mjs` 门禁工具清单；
  6. `lib/gil-parser/save-bridge.mjs`（`serverLogic` 等向模拟器转换的结构与字段；`.gil` 容器层除非明确要求，否则保持不动）；
  7. `rules/AGENTS.md`、`README.md`、`CHANGELOG.md` 与 `tests/`。
- **交互可用性红线**：改动插件或同步上游后，必须确认右侧面板交互按钮（如 Mod 勾选开关、编辑器/试玩切换等）正常工作，避免引入回归。

## 2. 收尾自动部署与提交推送
在本仓库下每次完成开发或修复并通过验证（`npm test` 与 `node lib/runtime-lock.mjs --check --strict` 全绿）后，**自动执行以下收尾动作，无需等待用户催促**：
1. 刷新本地已安装插件：`pwsh -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 -SkipNpmInstall -SkipUpstreamSync`（若删除了仓库文件，如旧 Mod，同步清理 `~/.gemini/config/plugins/miliastra-simulator/` 下的同名残留文件）；
2. 自动 `git add`、`git commit`（提交信息清晰说明改动）并 `git push` 到 `origin main`。

## 3. 变更日志与发行版说明规范
- **全中文精简表达**：`CHANGELOG.md` 与 `docs/release-notes/*.md` 的所有发行版及未发布说明必须全部使用简体中文描述（仅保留必要的代码标识符、文件路径、版本号与命令）。
- **每件事 1～3 句话**：每条变更只说明“改了什么、解决什么问题或带来什么结果”，严格控制在 1～3 句话以内，不堆砌实现细节。
- **每次 commit 必记账**：今后每次 `commit` 前，必须同步在 `CHANGELOG.md` 顶部的 `## [Unreleased]` 区块下写明本次改动（按 `### 新增` / `### 调整` / `### 修复` / `### 优化` 分类），便于发布新版本时直接检索距离上次发行版累计修改了哪些内容。
- **发版收口**：发布新版本时，将 `## [Unreleased]` 下的条目整体归入 `## [x.y.z] - YYYY-MM-DD`，复核全部为 1～3 句中文后留空新的 `## [Unreleased]`。

## 4. 第三方 `.gil` 样本与本地缓存隐私红线
- **严禁提交运行时缓存与第三方样本**：严禁将 `.qxqy-mcp-cache/`、`*.gil`、`*.gia`、`*.save.json`、`.qxqy-script-sync-backups/`、`.qxqy-guid-sync-backups/`、`.qxqy-*-tmp-*`、`gil-extracted/`、`gil-exported/`、`gil-context/`、`exports/` 等包含第三方存档或工具快照的本地产物加入 Git 跟踪或推送到远端。每次 `git add` / `commit` 前必须确认 `git status` 不含上述文件（禁止无脑 `git add -A` 误卷入未忽略的本地缓存）。
- **内容脱敏与保密**：所有用于测试的 `.gil` 存档及由其导出的 MCP 快照缓存（如 `.qxqy-mcp-cache/*.json`）均可能包含第三方作品数据。在任何代码、注释、文档、开发日志、Commit 信息与对话回复中，**严禁出现对游戏内容的任何具体描述**（包括但不限于游戏/关卡名称、角色名、场景名、具体玩法或业务控件名称），统一使用中性技术代称（如「测试存档」「背景图层」「前景控件」「交互按钮」）。
- **误提交应急处理**：若发现上述文件被误提交并推送，不能只做普通 `git rm --cached` 提交，必须同时补齐 `.gitignore` 防护、重写历史彻底抹除对应路径（连同受影响的 tag 一并重指）并强制推送。

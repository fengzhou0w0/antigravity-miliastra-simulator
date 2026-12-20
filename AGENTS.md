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

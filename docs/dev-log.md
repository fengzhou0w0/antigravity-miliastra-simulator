# Antigravity Miliastra Simulator 本地开发日志 (Dev Log)

> 本文件用于记录跨轮次、跨版本的工程决策、开发进度、验证结果与遗留事项，方便 AI 与开发者在每次新会话快速对齐上下文。

---

## 2026-12-15 — `.gil` 工作台交互重构、两步暂存导出、8 合 1 工具收口、上游反代修复与多实例隔离

### 已完成变更
1. **目录级 `.gil` 接入 + 左右卡片互换 + 按目录分组历史记录**：
   - `lib/gil-workbench/state.mjs` 新增 `rememberTargetDir`、`recordGilHistoryEvent` 与 `directoryHistory`（按文件夹目录记录每个 `.gil` 的 `import` / `process` / `export` 操作及产出路径）。
   - `lib/gil-workbench/studio-app-html.mjs` 顶部改为 `.gil 目录` 选择与接入；左栏放 **可视化提取（.gil → 模拟器）**（内置当前目录的 `.gil` 下拉框与只读对账按钮），右栏放 **回写与导出（模拟器 → .gil）**；双栏下方新增可折叠的按目录分组历史记录面板（支持按导入/处理/导出筛选、仅看当前目录、一键切目录/选 `.gil`）。
2. **两步暂存预览 → 正式导出 + 复制原名**：
   - `lib/router/app-handlers.mjs` 为 `inject_current` 增加 `stageTemp: true`（写入 `${PLUGIN_DATA}/staged-gil/` 临时 `.gil`，不污染原目录）并新增 `export_staged`（将临时 `.gil` 及重映射账本正式导出至原 `.gil` 目录，无原目录时自动回退至 `<workspace>/gil-exported/`）。
   - 右栏新增 **暂存并预览 Diff**、**导出 .gil** 两步按钮及导出输入框旁的 **复制原名** 小按钮（含沙箱 `iframe` 剪贴板降级兼容）。
3. **8 合 1 统一面板入口 `app_gil_workbench` + 禁用排查文档**：
   - `lib/router/tool-definitions.mjs` 与 `lib/router/app-handlers.mjs` 将 8 个零散 `app_*` 工具及实例管理动作合并为单一 `app_gil_workbench({ action, ... })`，避免 Antigravity 工具开关导致面板局部按钮报 `permission_denied ... is disabled`。
   - 前端新增禁用错误自引导提示，`README.md` 补充专门的 `permission_denied ... is disabled` 排查章节。
4. **上游本体试玩跨域与 `.gia` 导出下载修复（零侵入反代层）**：
   - `sidecars/web/main.mjs` 完整剥离 `frame-ancestors`（覆盖 `/editor/play` 的 `frame-ancestors 'self'`）与 `x-frame-options`，彻底解决内嵌试玩 `qxqyEmbeddedPlay` 跨域拦截报错。
   - `sidecars/web/main.mjs` 为 `/editor` 注入同源 `/__qxqy_download_shim.js` 并提供 `POST /__qxqy_proxy_save_download`，绕过 MCP App 沙箱 `iframe` 下载限制，自动将 `.gia` 等导出落盘至当前活跃实例的 `exports/` 目录并弹提示。
5. **多千星模拟器实例隔离切换**：
   - 顶栏新增实例下拉切换、`+ 实例`（内联新建条，可指定名称/路径或自动分配隔离目录）与 `移除` 按钮；每个实例拥有独立工作区、独立 `beyond-simulator-web` 进程/端口及独立的 `.gil` 工作台状态，切换互不干扰。

### 验证与部署
- `tests/smoke.test.mjs` 补充了目录接入、按目录历史、两步暂存导出（含 `gil-exported/` 回退）、`app_gil_workbench` 统一入口、多实例隔离、`/editor/play` CSP 剥离与 `/__qxqy_proxy_save_download` 落盘测试。
- `npm test`：17/17 全部通过；已通过 `scripts/install.ps1 -SkipNpmInstall -SkipUpstreamSync` 同步至本机插件目录。

---

## 2026-12-15 — v1.1.1 开发完成

### 本轮目标来源
- 来源：`d:\Administrator\Desktop\1.1.1更新目标.txt`
- 起始基线：`v1.1.0` (`e1e8f45`)
- 真实 `.gil` 回归样本目录（项目外）：`D:\Administrator\Desktop\UGC项目\仅供测试完整gil样本`（共 16 个 7.2.0 真实 `.gil` 存档，总计 69.22 MB）

### 已解决的 6 个已知问题
1. **Gate D 递归扫描提取存档**：
   - `scripts/qxqy-hook-engine.mjs` 升级 `detectProjectState` 为 3 层受控递归扫描（跳过 `node_modules` / `.git` 等），覆盖 `gil-extracted/<名称>/*.save.json` 及显式传入的 `savePath` / `sourcePath`。
   - `bin/mcp-workspace-router.mjs` 的 `scanPendingGuidLedger` 同步升级为递归扫描。
2. **盲测锁生命周期治理**：
   - `blind_sessions.json` 引入默认 30 分钟 TTL（`QXQY_BLIND_TTL_MS` 可覆写）、过期自动清理、`Stop` 钩子自动解锁、`[QXQY_BLIND_PLAYTEST_UNLOCK]` 显式解锁及 `--clear-blind` CLI 维护入口；活跃会话归零后自动删除文件。
3. **上游运行时版本锁定与兼容性检查**：
   - 新增 `RUNTIME_LOCK.json`（锁定 `beyond-simulator-mcp@0.7.2`、`beyond-simulator-web@0.7.2`，兼容区间 `>=0.7.0 <0.8.0`）与 `lib/runtime-lock.mjs`。
   - `scripts/install.ps1` 与 `scripts/install.sh` 改为从 `RUNTIME_LOCK.json` 安装锁版本并自动执行 `--check`。
   - `qxqy_workspace_status` 接入 `runtimeCompatibility`，版本不匹配或缺失时直接输出告警与修复命令。
4. **真实 7.2.0 `.gil` 样本库无损回归验证**：
   - 新增 `tests/real-gil-regression.test.mjs` 与 `npm run test:real-gil`（支持 `QXQY_REAL_GIL_DIR`，无本地样本时自动 skip）。
   - 在 16 个真实 `.gil` 存档（69.22 MB、19 份 Lua、8294 个 UI 控件）上全部通过：`parseGil` → `patchGil(raw, {})` 100% 字节一致 → `extractGilReadonlyContext` → `catalogGilUiUnits` → 6 个含服务端容器的存档完成 `extractGilUiBundle` → `injectGiaIntoGil(mode: 'replace')` 全顶级节无损校验。
5. **补齐 GitHub Actions CI**：
   - 新增 `.github/workflows/ci.yml`，覆盖 `windows-latest` 与 `ubuntu-latest` × Node 22。
6. **降低 Hook 非千星工作区开销**：
   - `PreToolUse` 不再每次写 `workspaces.json`；对于 `read_file` / `edit_file` / `write_file` / `run_command` 非 MCP 工具，若无活跃 `blind_sessions.json`（1 次 `existsSync` 为假），直接 O(1) `allow` 秒退，零额外磁盘 I/O。

### 已完成的功能与架构增强
- [x] **本地开发日志**：建立 `docs/dev-log.md`
- [x] **Lua `serverGet` / `serverSend` 静态只读对账**：新增 `lib/gil-parser/lua-readonly-audit.mjs`（剥离注释、识别字面量与动态调用、基于编辑距离给出拼写纠正建议），接入 `cli.mjs audit-lua` 与 `qxqy_gil_readonly_context(auditLua: true)`
- [x] **大文件模块化拆分**：
  - `bin/mcp-workspace-router.mjs`（1408 → ~798 行）拆出 `lib/router/tool-definitions.mjs`、`lib/router/app-handlers.mjs`
  - `lib/gil-parser/patch.mjs`（1664 → ~1108 行）拆出 `lib/gil-parser/patch-verify.mjs`、`lib/gil-parser/patch-loaders.mjs`
  - `lib/gil-parser/gia-bridge.mjs`（1876 → ~1710 行）拆出 `lib/gil-parser/gia-verify.mjs`、`lib/gil-parser/gia-diff.mjs`
- [x] **工作台置入前后 UI 树 Diff 预览**：`lib/gil-parser/gia-diff.mjs` 计算新增/更新/移除控件、脚本变更与 GUID 重映射；`lib/gil-workbench/studio-app-html.mjs` 升级为先 `dryRun: true` 预览 UI 树 Diff，用户确认后再落盘写入新 `.gil`

### 验证记录
- `node ./lib/runtime-lock.mjs --check --strict`：通过（`0.7.2` exact）
- `npm test`：17/17 全部通过
- `npm run test:real-gil`：17/17（16 个真实 7.2.0 `.gil` 样本，69.22 MB，6 次完整提取→原位回写）全部通过

### 后续可继续演进的方向（供下轮参考）
- 若需发布 `v1.1.1`，可统一升级 `package.json` / `plugin.json` 版本号并补充 `CHANGELOG.md` 1.1.1 条目。
- `lib/gil-parser/gia-bridge.mjs` 后续可进一步把 `buildGiaFromGilUnits` / `parseGiaUiPackage` 拆入 `gia-package.mjs`。
- 可在工作台 UI 树 Diff 预览中进一步增加按控件折叠树视图及静态 `audit-lua` 一键体检入口。

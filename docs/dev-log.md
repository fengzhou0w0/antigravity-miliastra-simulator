# Antigravity Miliastra Simulator 本地开发日志 (Dev Log)

> 本文件用于记录跨轮次、跨版本的工程决策、开发进度、验证结果与遗留事项，方便 AI 与开发者在每次新会话快速对齐上下文。

---

## 发版老规矩（跨轮次必读）

每次正式发版 `vX.Y.Z` 必须严格完成以下闭环：
1. 同步更新 `package.json`、`plugin.json` 版本号与 `CHANGELOG.md` 英文/结构化条目；
2. 按 `v1.1.1` 中文标准模板编写 `docs/release-notes/vX.Y.Z.md`：
   - GitHub Release 标题：`vX.Y.Z — Antigravity Miliastra Simulator`
   - 正文结构：`## Antigravity Miliastra Simulator vX.Y.Z` → 一段中文概览（注明 GPL-3.0 与 100% 向上兼容） → `### 核心亮点`（中文条目 + 括号标注文件路径） → `### 快速安装`（Windows PowerShell + macOS/Linux 代码块） → 结尾附 `CHANGELOG.md` 与 `THIRD_PARTY_NOTICES.md` 链接；
3. 运行测试与 `scripts/install.ps1` 同步本地插件；
4. 提交并推送 `main` 与 `vX.Y.Z` 标签，由 `.github/workflows/release.yml` 自动使用 `docs/release-notes/vX.Y.Z.md` 创建/更新 GitHub Release；
5. 在本文件补充本轮开发与验证记录。

---

## 2026-12-18 — 新增 `backend` 类型 Mod 机制与 `fix-sibling-order` 补丁

### 根因与变更
1. **定位背景遮挡全屏根因**：
   - 上游 `beyond-simulator-web`（`dist/server.js`、`dist/worker.js`）与 `beyond-simulator-mcp`（`dist/index.js`、`dist/worker.js`）在 `GetSiblingIndex()` / `SetSiblingIndex(t)` 中存在 `length - 1 - i` / `r - t` 索引反转，导致 Lua 调用 `SetAsFirstSibling()`（本意沉底）反被移至末尾置顶、`SetAsLastSibling()` 反被移至 `0` 沉底。在依赖 `Sibling` 排序的复杂 UI 测试存档中，进入试玩后全屏背景图层会反盖前景界面。
2. **新增 `type: 'backend'` Mod 机制 (`mods/index.mjs`, `mods/backend-register.mjs`, `mods/backend-loader.mjs`, `sidecars/web/main.mjs`, `bin/mcp-workspace-router.mjs`)**：
   - 通过 `--import` 注入 `module.registerHooks()`（Node <22.15 回退 `module.register()`），无需修改 `node_modules` 即可在运行时热修补上游 Node 后端与 `worker_threads`（透传 `--import` 绕过上游 `execArgv: []`）。
   - `sidecars/web/main.mjs` 在 `/__qxqy_mods/toggle` 切换 `backend` 类 Mod 时自动重启活跃 Web 后端实例。
3. **新增内置 Mod (`mods/fix-sibling-order.mod.mjs`)**：
   - 恢复 `GetSiblingIndex` / `SetSiblingIndex` 正向索引语义（带双锚点校验、文件末尾幂等标记以保留第 1 行 shebang，以及 `anchor_not_found` 安全降级），并通过 `applyAsset` 同步将 `play-renderer.js` 的 `e.zIndex=-lt(t.z)` 修正为 `e.zIndex=lt(t.z)`。
   - 实测复杂 UI 测试存档进入试玩后，背景容器恢复至最底层（`i: 0`），前景节点与交互按钮层级完全正常。

---

## 2026-12-16 — v1.4.0：对齐上游 1.0.x 全面扩展 `.gil` ↔ 模拟器转换能力与 README 同步

### 已完成变更
1. **`.gil` 只读上下文深度解析 (`lib/gil-parser/readonly-context.mjs`, `index.mjs`)**：
   - 增强 `decodeCustomVarDefaultPreview`，支持解码 `Vector3`、各类列表默认值（`IntList`/`FloatList`/`StringList`/`BoolList`/`Vector3List`/`GuidList`/`FactionList` 等）与 `Dict` 键值类型探测。
   - 新增 `parseGilLevelSettings(f11Bytes)` 解析顶层 `f11` 关卡人数（1–16）与阵营计数。
2. **上游 1.0.x `serverLogic` 全量转换 (`lib/gil-parser/save-bridge.mjs`)**：
   - 将 `buildServerLogicFromGilContext` 升级为完整 1.0.x 规范：正式生成 `serverLogic.variables.defs`（覆盖全部 23 种类型含 `Faction`/`FactionList`/`StructList`/`Dict`，严格执行 Int32 钳制与 1000B UTF-8 截断）、`serverLogic.signalSchemas`（18 种合法参数类型 + 纯数字参数名清洗）与 1–16 人 `serverLogic.playerCount`。
   - 新增玩家保留变量名保护（避让 `1_chip_1`–`10_chip_1` 与 `2_mirror_1` 并自动生成最小 `saveStructs`/`saveTemplates` 或 `mirrorCenter` 脚手架），信号桩补齐 `entityType: 'PlayerSelf'` 与具名 `fromSignalParam`。
3. **UI 控件转换对齐上游 1.0.x `gia/codec.js` (`lib/gil-parser/save-bridge.mjs`)**：
   - 模板引用 `reference` 原生 7 字节 `WrapperGuid`（`f501`）直接解码为可编辑 GUID 字符串 `referencedPrefabId` 与 `giaRaw.templateRefSlot`（不写只读 `templateRefSlotBase64`）。
   - 对齐 `animation`（字符串 `animationId` + `'AboveAllControls' | 'BelowAllControls'`）与 `fullscreen`（`animationId`）；修复 `decodeRectTransform` 存在子消息时的零值省略偏差。
4. **CLI/MCP 透传与文档更新 (`cli.mjs`, `tool-definitions.mjs`, `mcp-workspace-router.mjs`, `app-handlers.mjs`, `README.md`, `CHANGELOG.md`, `docs/release-notes/v1.4.0.md`)**：
   - 透传 `playerCount` / `--player-count` / `--no-server-logic`，全面更新 `README.md` 反映项目当前完整功能，并发布 `v1.4.0`。

### 验证记录
- `npm test`：20/20 全部通过（含新增第 16 组 1.0.x 转换回归套件）。
- 通过 `scripts/install.ps1 -SkipNpmInstall -SkipUpstreamSync` 同步至本机插件目录，提交并推送 `main` 与 `v1.4.0` 标签触发自动 Release。

---

## 2026-12-16 — v1.3.1：`.gil` 试玩崩溃修复、强制鼠标交互、首屏冷启动修复、原生 `aux_pane` 联动与自动 Release

### 已完成变更
1. **三类 `.gil` 试玩报错修复 + 强制开启鼠标交互** (`lib/gil-parser/save-bridge.mjs` 等)：
   - `normalizeSimulatorVarType`：`GUID`/`GUIDList` → `Guid`/`GuidList`，过滤 `Faction` 等上游不支持类型，修复 `unsupported custom variable type: GUID`。
   - `applySimulatorLuaCompatShim` 升级为词法感知语句级垫片，修复内联/分号 `.imageType = ...`（`OnStart: cannot set imageType, no such field`）与 `.horizontalAlignment`/`.verticalAlignment = 0|1|2` 数字赋值（`undefined at $.scene.changed[0].horizontalAlignment`），回写 100% 无损还原。
   - 新增默认开启的 `forceShowCursor = true`（含合并多服务端容器），确保真机依赖服务端开光标的 `.gil` 在模拟器中始终可鼠标交互。
2. **首屏冷启动并发 `ECONNREFUSED` 自愈** (`sidecars/web/main.mjs`)：
   - `ensureWebBackendForWorkspace` 引入 `readyPromise` 并发去重与空闲端口探测，代理层增加 `ECONNREFUSED` 自动重拉重试与 2 秒自动刷新提示页，首次打开无需再点「初始化实例」。
3. **原生 Antigravity `aux_pane` 分屏联动** (`lib/gil-workbench/studio-app-html.mjs`, `lib/router/app-handlers.mjs`, `lib/router/tool-definitions.mjs`)：
   - 移除无法在 MCP 进程访问本地 `ConversationService` 的自建对话侧栏，改为顶栏 **🔄 同步编辑器**（`reload_editor`）与 **📎 附带存档到对话**（`ui/update-model-context` 上下文胶囊，`global` 模式提供分屏引导）。
4. **上游技能同步与自动 Release** (`skills/UPSTREAM_LOCK.json`, `.github/workflows/release.yml`, `docs/release-notes/v1.3.1.md`)：
   - 同步上游技能至 `simSha: d2f0f4612f` / `imgSha: 4989b9a184`（上游 npm 运行时已出 `1.0.1`/`1.0.2`，暂保持 `RUNTIME_LOCK.json` 锁定 `0.7.2` 待专项兼容验证）。
   - 新增 `.github/workflows/release.yml` 与 `docs/release-notes/v1.3.1.md`，固化中文发行版格式。

### 验证记录
- 真实 `beyond-simulator-web` 试玩回归：`多人合作四款小玩法.gil`、`2D多人联机横板派对.gil`、`绘画奇域2d版.gil` 全部 `load=true / start=true / step=true / mountErr=0 / luaErr=0`。
- 冷启动并发实测：6 路并发首屏 `/editor` 请求 6/6 `200 OK`。
- `node --test ./tests/gil-parser.test.mjs`：14/14 全部通过；已同步本地插件并推送 `v1.3.1`。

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

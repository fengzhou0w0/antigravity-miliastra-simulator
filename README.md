# Antigravity Miliastra Simulator (`miliastra-simulator`)

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933.svg)](https://nodejs.org/)
[![Platform](https://img.shields.io/badge/Antigravity-2.0%20Plugin-4F46E5.svg)](https://antigravity.google/)
[![Upstream Runtime](https://img.shields.io/badge/beyond--simulator-1.0.x-10B981.svg)](./RUNTIME_LOCK.json)

将《原神》千星奇域（Miliastra Wonderland）**2D + Lua AI 游戏工作流**、**DeepSeek Harness 同款全栈体验**与 **`.gil` / `.gia` 无损双向可视化工作台** 原生带入 **Google Antigravity 2.0** 的开源插件项目（与配套知识库插件 `miliastra-toolbox` 组成完整双插件工作台）。

> 本项目基于 [duduk233/miliastra-beyond-simulator](https://github.com/duduk233/miliastra-beyond-simulator)（`GPL-3.0`，当前锁定 `beyond-simulator-mcp@1.1.0` / `beyond-simulator-web@1.1.0`，[上游版本更新记录](https://docs.qq.com/doc/DQ0N2dHpnSktIUmpu)）与 [duduk233/Miliastra-image-editor-webui](https://github.com/duduk233/Miliastra-image-editor-webui)（`GPL-3.0`）的开源生态构建，并遵循 **GNU GPL v3.0 or later** 协议开源。完整致谢与第三方声明见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。 已适配上游 1.1.0（DSH 3.1.0）的 AI 双向原生试玩批注（`qxqy_studio_play_annotate`）与服务端实体节点图 GIA 导出（`qxqy_studio_export` `format: "gia-server"`）。

---

## 核心特性（对标并超越 DeepSeek Harness 全栈体验）

| 能力维度 | Antigravity 2.0 原生实现 | 相比普通 MCP + Web 手工挂载的升级 |
| :--- | :--- | :--- |
| **多工作区自动绑定** | `hooks.json` 实时同步活跃工作区 → `bin/mcp-workspace-router.mjs` 动态进程池 | 告别每建一个游戏手改 `--workspace`，`ws-<hash>:project-<n>` 句柄隔离支持多项目并发零冲突 |
| **右侧内嵌模拟器与多实例隔离** | `sidecars/web/` 同源回环反代 + `open_qxqy_studio` MCP App + 多实例切换 | 自动剥离 `/editor` 与 `/editor/play` 的 `frame-ancestors`、解决冷启动 `ECONNREFUSED` 竞态、沙箱 `.gia` 导出自动落盘，并支持多实例完全隔离工作区与一键「初始化实例」 |
| **原生 `aux_pane` 分屏联动** | 顶栏 **🔄 同步** + **📎 附带对话** + **推送 GUID** + SSE 双向事件流 | AI 改完存档或触发指令后通过 `/__qxqy_live/events` 自动刷新右侧编辑器/切页/提示；官方 `ui/update-model-context` 直接挂进对话上下文 |
| **左侧直连右侧全权控制** | `qxqy_live_control` MCP 工具 + Sidecar 会话追踪（`/__qxqy_live/*`） | 左侧 AI 可直接分片读取/修改右侧正在运行的编辑器内存会话（`editor_get/patch/save/load`）、直读并操控试玩运行态与 Lua/服务端日志（`play_get/control`）、抓取前端报错（`client_logs`）、切换视图、开关 Mod、管理实例与 `.gil` 工作台 |
| **MCP 防单帧断连与自愈** | `lib/router/frame-guard.mjs` + 下游 `beyond-simulator-mcp` 存活自愈 | `qxqy_studio_get` 等超大快照自动落盘至 `.qxqy-mcp-cache/` 并返回紧凑摘要，杜绝单帧超限打断 MCP 管道；下游崩溃/超时自动清理并重连（支持 `reconnect_backend`） |
| **可视化 `.gil` 双向工作台** | 统一 `app_gil_workbench` 面板：目录接入、按目录历史、可视化提取、两步暂存 Diff 导出 | 零侵入上游代码，支持从真实 `.gil` **一键提取并试玩**，改完后先暂存预览 UI 树 Diff 再安全导出新 `.gil`（绝不覆写原文件） |
| **上游 1.0.x 全量转换引擎** | `lib/gil-parser/`（支持稀疏新格式 `.gil`、`serverLogic` 1.0.x 与 1.0.x 控件契约） | 自动提取 `variables.defs`（23 种类型）、`signalSchemas`（18 种参数类型）、1–16 人 `playerCount`、局内/镜像存档脚手架、模板引用原生 GUID、界面/全屏动效与 Lua 递归 `require` 闭包，并兼容空稀疏 `.gil` 自动合成「默认布局」 |
| **七步 TDD 物理硬门禁** | `rules/AGENTS.md` + `scripts/qxqy-hook-engine.mjs` 五大生命周期钩子 | 将纯提示词软约束升级为系统级硬拦截（Steps 1–4 锁模拟器、2D/3D 语料隔离、盲测物理封杀读源码与按名 `click`、未清账 GUID 锁实机同步、Stop 校验试玩证据） |
| **零出站 HTML 原型** | `browser` 子代理冒烟预检 + `generative_ui` 侧边栏独立 HTML Artifact | 聊天侧栏即点即玩，规则调整同步回写 GDD |
| **原生 Orchestrator 编排** | `skills/qxqy-game-studio/workflows/qxqy_studio_pipeline.py` | 基于 `run_workflow` 驱动独立无历史上下文完成 1A 卡片两步盲审、Step 3/4 并行规格与 Step 6 真黑盒玩家盲测 |
| **2D 美术自动化闭环** | 内置 `css-builder` / `svg-builder` / `asset-selector` 三大 Skill + `browser` 子代理 | 全自动驱动 `qx.070077.xyz`（WebMCP 拼图）与 `qx-img.070077.xyz`（16 核图元拟合 + 经典/超限 GIA 转换） |
| **非侵入式运行时 Mod 机制** | `mods/` 热补丁引擎 + Sidecar 代理注入 + 顶栏 `Mod` 下拉开关 | 不修改 `node_modules` 上游文件，支持 `asset` 资源热补丁与 `client-script` 同源脚本注入；支持顶栏勾选即时启停、持久化状态与一键 A/B 对照 |

---

## 非侵入式模拟器 Mod（热补丁）机制

为保证上游包（`beyond-simulator-web` / `beyond-simulator-mcp`）磁盘文件的完整性（不直接修改 `node_modules`，不破坏 `npm` 校验与版本升级），插件通过 `sidecars/web/main.mjs` 的本地代理层实现了运行时 Mod 机制（详见 [mods/MODDING.md](./mods/MODDING.md)）：

- **目录与加载**：所有 Mod 位于 `mods/*.mod.mjs`，由 [mods/index.mjs](./mods/index.mjs) 在 Sidecar 启动时自动发现并加载，开关状态持久化至 `PLUGIN_DATA/mods-state.json`。
- **三种 Mod 类型**：
  1. `type: 'asset'`：拦截并热修补上游静态资源（如 `/play-renderer.js`），自动剥离协商缓存头并附带 `x-qxqy-mods` 响应头，若锚点不匹配则安全降级（`anchor_not_found`）。
  2. `type: 'client-script'`：通过同源端点 `/__qxqy_mod/<id>.js` 下发（满足 `script-src 'self'` CSP），自动注入 `/editor` 或 `/editor/play` 页面。
  3. `type: 'backend'`：通过 Node `--import`（[mods/backend-register.mjs](./mods/backend-register.mjs)）在运行时无侵入拦截并修补 `beyond-simulator-web` / `beyond-simulator-mcp` 后端及 `worker_threads` 模块，切换开关时自动重启对应后端进程生效。
- **UI 开关与可观测**：
  - 模拟器顶部工具栏「实例」按钮左侧提供 **Mod** 按钮，点击可展开/收起 Mod 下拉列表，逐行勾选控制是否生效并自动刷新模拟器视图；
  - 访问 `GET /__qxqy_mods` 可实时查看所有 Mod 的加载状态、命中次数与降级原因；
  - 设置环境变量 `QXQY_DISABLE_MODS=1`（或逗号分隔的 Mod ID）可强制禁用全部或指定 Mod，便于与上游原版做 A/B 对照。
- **内置 Mod**：
  - `mask-enable-fill`（`v1.2.0`）：在 `play-renderer.js` 的图片遮罩管线中补回并应用 `fillType` / `fillAmount` 裁剪（兼容 `1.0.x` 与 `1.1.x`），修复 `Radial90` 等带填充裁剪的图片遮罩显示为完整轮廓的渲染缺陷。
  - `nonmask-primitive-radial90`（`v1.1.0`）：针对上游与千星实机渲染的差异，跳过非遮罩内置图形（`StaticReference` 且 `100001..100200`）的 `Radial90` 扇形裁切（兼容 `1.0.x` 与 `1.1.x`），修复非遮罩内置图元被误裁导致局部缺失的问题（可在顶栏 Mod 菜单随时勾选关闭）。
  - *已归档移除*：`fix-sibling-order`（上游 `beyond-simulator-web@1.1.0` 已统一 front-to-back 排序语义，不再需要该补丁；后端 `type: 'backend'` Mod 钩子机制继续保留以备后续按需扩展）。

---

## 独立 `.gil` / `.gia` 双向转换与无损补丁模块

本项目内置零依赖的独立解析与转换引擎 [lib/gil-parser/](./lib/gil-parser/README.md)（参考 [luern0313/UGC-File-Generate-Utils](https://github.com/luern0313/UGC-File-Generate-Utils) 的 24 字节容器帧与 Raw Protobuf 约定），可脱离模拟器独立运行，也可通过右侧工作台或 `qxqy_gil_*` MCP 工具调用：

### 1. `.gil → 模拟器`（提取与 1.1.0 / 1.0.x 转换）
- **功能拆组与依赖闭包**：自动识别并保护内置 HUD 布局，按服务端「客户端控件容器（82）」与客户端模板拆组；自动递归纳入模板引用（89）与网格列表项（92）依赖子模板，以及 Lua `require(...)` 传递依赖模块，默认同出 `.gia` + `.save.json` + `gil-ui-bridge.json` + `lua/`。
- **上游 1.1.0（兼容 1.0.x）`serverLogic` 完整转换**：
  - 从 `f4`/`f5` 提取自定义变量（支持 `Vector3`、列表默认值与 `Dict` 键值探测），生成正式 `serverLogic.variables.defs`（覆盖全部 23 种类型，含 `Faction` / `FactionList` / `StructList`，自动 `Int32` 钳制与 UTF-8 长度截断）；
  - 当检测到镜像存档交互时，生成符合上游 `1.1.0` 完整 5 键规范的 `serverLogic.mirrorCenter`（`players` / `templates` / `activeTemplateId` / `notificationTemplates` / `notifications`）。
  - 自动避让上游玩家保留变量名（`1_chip_1`–`10_chip_1`、`2_mirror_1`），按需生成最小 `saveStructs`/`saveTemplates` 或 `mirrorCenter` 脚手架；
  - 从 `f10` 提取信号定义生成 `serverLogic.signalSchemas` 与具名参数信号桩规则；
  - 结合 `f11` 关卡人数配置与 Lua `Player1..16`/`Avatar1..16` 自动推断 1–16 人 `serverLogic.playerCount`（支持 `--player-count` 覆盖）。
- **1.0.x 控件保真与无损试玩垫片**：
  - 原生 7 字节 `WrapperGuid` 模板引用解码为可编辑 GUID 字符串，Lua `ref.referencedPrefabIndex` 开箱可用；
  - 对齐界面动效 `animation`（字符串 `animationId` + `AboveAllControls`/`BelowAllControls`）、全屏动效 `fullscreen` 与 `RectTransform` 零值省略；
  - 默认开启 `forceShowCursor` 保障模拟器鼠标交互；自动套用可逆 Lua 兼容垫片（`.imageType` / 数字对齐枚举），回写 `.gil` 时 100% 字节级无损还原。

### 2. `模拟器 → .gil`（无损置入、原位回写与稀疏新格式支持）
- **全顶层段字节级无损**：`f4` 预制体、`f5` 实体、`f7` 地形、`f10` 服务端节点图、`f18` 相机、`f23` 音频、`f35` 本地化、`f37` 导航网格等未改动段 100% 原始切片透传并自动校验。
- **稀疏空白 `.gil` 兼容**：识别最新编辑器导出的 `f34=1 / f41=5` 稀疏空白存档（省略 `f9`/`f50`），置入服务端 UI 时自动合成字节级标准的「默认布局（`1073741825`）」。
- **两步暂存 Diff 与 GUID 语义校准**：携带 `gil-ui-bridge.json` 可原位替换保留原 GUID；发生重映射时自动输出结构化 `guidRemapLedger` 并对 Lua 源码执行安全语义校准。
- **只读对账与静态体检**：支持导出 `f4/f5` 变量、`f10` 信号、`f11` 关卡人数、`f12` 计时器、`f23` 音效、`f35` 本地化 Key 与 `StageRef` Lua 常量模板，并提供 `audit-lua` 静态拼写体检。

### CLI 常用命令

```bash
# 校验 / 检查 / Raw Protobuf 查看
npm run gil-parse -- verify ./stage.gil
npm run gil-parse -- inspect ./stage.gil
npm run gil-parse -- raw ./asset.gia

# 盘点与提取客户端 UI（默认同出 .gia + .save.json + gil-ui-bridge.json + lua/）
npm run gil-parse -- catalog-ui ./stage.gil
npm run gil-parse -- extract-ui ./stage.gil --all --all-scripts --out ./extracted-ui
npm run gil-parse -- extract-ui ./stage.gil --name "客户端控件容器" --player-count 4 --out ./extracted-ui

# 无损置入新 UI / 携带溯源账本原位回写（绝不覆盖源文件）
npm run gil-parse -- inject-ui ./stage.gil --gia ./ui.gia --out ./stage.with-ui.gil
npm run gil-parse -- inject-ui ./stage.gil --gia ./reexported.gia --bridge ./extracted-ui/gil-ui-bridge.json --out ./stage.v2.gil

# Lua 提取、局部补丁回写与服务端只读对账/体检
npm run gil-parse -- extract-lua ./stage.gil --out ./extracted-lua
npm run gil-parse -- patch ./stage.gil --from-lua-dir ./extracted-lua --out ./stage.patched.gil
npm run gil-parse -- patch ./stage.gil --from-save ./game.save.json --out ./stage.patched.gil
npm run gil-parse -- readonly-context ./stage.gil --out ./stage.context.json --lua-out ./stage-ref.lua
npm run gil-parse -- audit-lua ./stage.gil --from-save ./game.save.json
```

---

## 快速安装

### 前置条件
1. **Node.js 22+**（含 `npm`）与 `git`
2. 推荐同时启用配套知识库插件 `miliastra-toolbox`（提供千星沙箱 10 篇客户端控件与 Lua API 官方文档）

### Windows（PowerShell 一键安装）
```powershell
npm run install:win
```

### macOS / Linux（Bash 一键安装）
```bash
npm run install:unix
```

安装脚本会自动完成以下 5 步：
1. 校验 Node.js >= 22；
2. 按 [RUNTIME_LOCK.json](./RUNTIME_LOCK.json) 全局安装经验证的上游运行时 `beyond-simulator-mcp` 与 `beyond-simulator-web` 并做版本兼容性检查；
3. 从 `duduk233` 上游仓库同步最新 GPL-3.0 Skills 并生成 `skills/UPSTREAM_LOCK.json`；
4. 部署插件完整包至 `~/.gemini/config/plugins/miliastra-simulator/`；
5. 通知正在运行的 Antigravity Language Server 热重载 MCP 服务。

安装完成后，在 Antigravity 中前往插件管理页（`customization://miliastra-simulator`）即可一键热启停；打开右侧可视化模拟器面板可直接点击 `sidecar://miliastra-simulator/web/` 胶囊或让 AI 调用 `open_qxqy_studio`。

### 常见问题排查：提示 `permission_denied: tool "..." on mcp server "miliastra-simulator_miliastra-simulator" is disabled`

如果你在右侧「`.gil 工作台`」点击提取/暂存/导出，或让 AI 调用某个 `qxqy_*` 工具时遇到上述 `permission_denied ... is disabled` 报错，**这不是 `.gil` 解析失败或插件代码异常**，而是 Antigravity 宿主权限层禁用了对应 MCP 工具的开关：

1. 打开 Antigravity 插件管理页：`customization://miliastra-simulator`（或在左侧 Customizations / Plugins Manager 中找到 **Antigravity Miliastra Simulator**）；
2. 展开 `miliastra-simulator` MCP Server 的工具开关列表：
   - **可视化工作台面板依赖工具**：确保唯一的面板入口工具 **`app_gil_workbench`** 处于启用状态（面板所有动作——目录切换、UI 提取、暂存 Diff、正式导出、只读对账、GUID 账本、多实例管理与编辑器重载——均已统一收口在该单一工具下，开启它即可让整个工作台全部按钮恢复正常）；
   - **AI 对话工具**：按需确保 `qxqy_*` 工具处于启用状态（例如 `qxqy_workspace_status`、`qxqy_gil_inspect_ui`、`qxqy_gil_extract_ui`、`qxqy_gil_inject_ui`、`qxqy_gil_readonly_context`、`qxqy_studio_ui_screenshot`、`qxqy_studio_play_screenshot` 等）；
3. 保存开关后，关闭并重新打开右侧「千星模拟器」面板即可恢复。

---

## 运行自动化测试

```bash
# 全量单元测试 + 真实 MCP/Sidecar 冒烟回归（24 项）
npm test

# 可选：对本地真实 7.2.0 .gil 样本库执行无损往返回归
QXQY_REAL_GIL_DIR="/path/to/gil-samples" npm run test:real-gil
```

测试套件 [tests/smoke.test.mjs](./tests/smoke.test.mjs) 与 [tests/gil-parser.test.mjs](./tests/gil-parser.test.mjs) 会端到端验证：
1. 全部插件清单 JSON 与 GPL-3.0 协议合规性（零硬编码本地路径、零私有本机技能引用残留）；
2. 五大物理 Hook 硬门禁（含 `.qxqy-gates.json` 灵活松绑开关与盲测锁 TTL 治理）；
3. 真实 `beyond-simulator-mcp` 的多工作区动态路由、句柄命名空间隔离与 MCP App 工作台资源；
4. 真实 `beyond-simulator-web` 的 Sidecar 回环同源反代、`frame-ancestors` 精准剥离、`.gia` 导出自动落盘与非回环 403 防护；
5. 独立 `lib/gil-parser/` 的 `.gil`/`.gia` 容器校验、无损 Protobuf 编解码、稀疏空白 `.gil` 合成默认布局、跨模板与 `require` 依赖闭包、1.0.x `serverLogic`（`variables.defs`/`signalSchemas`/`playerCount`/保留变量保护）与控件转换、Lua 静态体检及回写全顶层段字节级无损校验；
6. MCP 单帧体积保护（`.qxqy-mcp-cache/` 自动落盘与帧上限截断）以及 `qxqy_live_control` / Sidecar `/__qxqy_live/*` SSE 双向控制总线。

---

## 按需调整门禁严格度

默认启用全部 5 项物理硬门禁，确保严格遵循 `qxqy-game-studio` 七步 TDD 纪律。如果你需要在老存档上快速热修并跳过前四步工作流限制，只需在目标游戏工作区根目录新建 `.qxqy-gates.json`（或全局 `${PLUGIN_DATA}/gates.json`）：

```json
{
  "strictWorkflowGates": false
}
```

也可以精细控制单项开关：
- `gateA_blindPlaytest`（Step 6 盲测沙箱锁）
- `gateB_lockSimSteps1to4`（Steps 1–4 模拟器锁）
- `gateC_isolate2d3dKnowledge`（2D/3D 知识库隔离锁）
- `gateD_requireGuidAckBeforeSync`（未清账 GUID 禁止实机同步锁）
- `gateE_requirePlaytestEvidenceOnStop`（Step 6 Stop 阶段 `runtime=simulator` 证据锁）

---

## 研究历程与项目诞生

本项目并非拍脑袋拼出来的配置模板，而是利用 Antigravity **Orchestrator（`run_workflow`）** 两阶段四智能体协同，对 [《千星奇域2D游戏AI工作流》](https://ppt.070077.xyz/beyond-ai/index.html) 38 页课件与上游 6 大开源仓库完成源码级逆向、排查出 4 个直接照搬必然踩坑的底层工程隐患后，逐步收敛立项的结晶。

完整的研究过程、编排脚本与全部五卷调研报告一并开源归档在 **[docs/research/](./docs/research/README.md)**：
- **研究历程总览与立项实录**：[docs/research/README.md](./docs/research/README.md)
- **首推精读·图文知识总报告**：[docs/research/05-knowledge-and-migration-guide.md](./docs/research/05-knowledge-and-migration-guide.md)
- **四卷底稿与原始 Orchestrator 脚本**：
  1. [38 页课件全量知识与高清截图解析](./docs/research/01-ppt-knowledge-analysis.md)
  2. [DeepSeek Harness 与上游 6 仓源码级逆向](./docs/research/02-dsh-upstream-reverse-engineering.md)
  3. [Antigravity 2.0 原生定制基座对标审计](./docs/research/03-antigravity-native-mapping.md)
  4. [首席架构师四大陷阱修正与 1,603 行架构蓝图](./docs/research/04-final-architecture-blueprint.md)
  5. 原始研究编排脚本：[orchestrate_research.py](./docs/research/scripts/orchestrate_research.py) & [consolidate_ppt.py](./docs/research/scripts/consolidate_ppt.py)

---

## 同步上游最新 Skills

当上游 `duduk233/miliastra-beyond-simulator` 或 `duduk233/Miliastra-image-editor-webui` 更新工作流规范时，只需运行：

```bash
npm run sync-upstream
npm run install:win   # 或 npm run install:unix
```

---

## 文档与开源协议

- 完整变更日志：[CHANGELOG.md](./CHANGELOG.md)
- 本地开发日志与发版规范：[docs/dev-log.md](./docs/dev-log.md)
- 完整研究历程与五卷逆向报告：[docs/research/README.md](./docs/research/README.md)
- 系统架构与四大底层工程问题解析：[docs/architecture.md](./docs/architecture.md)
- 第三方归属与致谢声明：[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)
- 开源许可证：[GNU General Public License v3.0 or later](./LICENSE)

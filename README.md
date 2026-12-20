# 反重力千星模拟器

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933.svg)](https://nodejs.org/)
[![Platform](https://img.shields.io/badge/Antigravity-2.0%20Plugin-4F46E5.svg)](https://antigravity.google/)
[![Upstream Runtime](https://img.shields.io/badge/beyond--simulator-1.1.0-10B981.svg)](./RUNTIME_LOCK.json)

面向《原神》千星奇域 **2D + Lua 游戏开发** 的 **Google Antigravity 2.0** 原生插件：把上游沙箱模拟器、七步 AI 制作工作流、图片编辑协作以及 `.gil` / `.gia` 无损双向工作台整合进一个开箱即用的侧栏插件（推荐配合知识库插件 `miliastra-toolbox` 使用）。

> 基于 [duduk233/miliastra-beyond-simulator](https://github.com/duduk233/miliastra-beyond-simulator)（锁定 `beyond-simulator-mcp@1.1.0` / `beyond-simulator-web@1.1.0`，[上游更新日志](https://docs.qq.com/doc/DQ0N2dHpnSktIUmpu)）与 [duduk233/Miliastra-image-editor-webui](https://github.com/duduk233/Miliastra-image-editor-webui) 构建，遵循 **GNU GPL v3.0 or later** 协议开源。

---

## 上游核心能力

### 千星沙箱模拟器（2D + Lua）

| 能力 | 说明 |
| :--- | :--- |
| **可视化 UI 编辑** | 创建 11 类客户端控件，调整层级、位置、尺寸、锚点与属性。 |
| **Lua 脚本运行** | 管理多个脚本并挂载到客户端控件或模板，调试输入与动画。 |
| **独立试玩与多人模拟** | 支持鼠标、触摸和按键，提供 5 种 PC/手机画布、1–16 人本地试玩与暂停/单步调试。 |
| **AI 自动测试与批注** | 支持 AI 编辑工程、发送输入、截图、录制回放用例及双向原生试玩批注。 |
| **存档与资产交换** | 保存 JSON 工程，导入导出 UI、Lua、已支持的 GIA 以及服务端实体节点图 GIA。 |

### 七步 AI 制作工作流

| 步骤 | 核心产出 |
| :--- | :--- |
| **1. 策划案** | 先确认游戏卡片（设计理念、美术与文案风格），再定玩法、计分与胜负规则。 |
| **2. HTML 演示** | 可在侧栏直接试玩的效果展示，用来提前确认画面、操作与节奏。 |
| **3. TDD 测试用例** | 开局、成功、失败、重开及边界情况的操作与预期。 |
| **4. 千星美术素材** | 参考图、素材清单与 UI 还原方案。 |
| **5. Lua 实现** | 可运行的游戏脚本与完整存档。 |
| **6. 测试与盲测** | 自动化回归、双端截图与独立黑盒试玩验证。 |
| **7. 真机验证** | 导入、脚本挂载、GUID 校准、实机同步与反馈修复。 |

### 配套工具：千星图片编辑器（[在线使用](https://qx.070077.xyz/)）

- **浏览器免安装作图**：把游戏自带图片素材、基础图形（矩形/圆/三角/星/圆环）和富文本放在同一画布拼合，支持嵌套图元组与图片蒙版。
- **按需导出**：支持导出 `JSON`（继续编辑）、`Lua` 绘制脚本、`GIA` / 容器节点 `GIA` 以及 `CSS`/`SVG`/`PNG`。
- **WebMCP AI 拼图**：在支持的浏览器或 AI 客户端中，可让 AI 直接读取画布、搜索素材、批量调整并预演前后对比。
- **注意**：编辑器不会自动保存，刷新或关闭页面前请先导出 `JSON`。

---

## 本项目模块一览

在 Antigravity 2.0 中对上游体验做了原生封装与扩展，各模块职责如下：

### 多工作区 MCP 路由

通过 `hooks.json` 实时同步当前活跃工作区，并由 `bin/mcp-workspace-router.mjs` 动态管理多项目进程池与句柄隔离（`ws-<hash>:project-<n>`）。新建或切换游戏工程时无需手动改 `--workspace`，多项目并发互不冲突。详见 [系统架构](./docs/architecture.md)。

### Sidecar 内嵌反代与多实例隔离

由 `sidecars/web/` 托管本地回环反代，把上游编辑器和试玩页安全嵌入 Antigravity 右侧面板（自动剥离 `frame-ancestors`、处理冷启动竞态并让沙箱 `.gia` 导出自动落盘）。同时支持创建与切换多个完全隔离的模拟器实例，并可一键初始化实例。详见 [系统架构](./docs/architecture.md)。

### 左右实时联动与防断连

提供 `qxqy_live_control` 工具与 `/__qxqy_live/*` SSE 总线，左侧 AI 可直接分片读写右侧正在运行的编辑器会话、查看试玩状态与日志、抓取前端报错、切换视图与开关 Mod。超大返回会自动落盘到 `.qxqy-mcp-cache/` 避免单帧断连，下游崩溃或超时时自动重启重连。详见 [系统架构](./docs/architecture.md)。

### 五大生命周期硬门禁

通过 `scripts/qxqy-hook-engine.mjs` 在系统层执行工作流保护：锁定 Steps 1–4 模拟器、隔离 2D/3D 知识库、保护 Step 6 黑盒盲测沙箱、拦截未清账 GUID 的实机同步，并在 Stop 阶段校验试玩证据。如需在老存档上快速热修，可在工作区 `.qxqy-gates.json` 中设置 `{ "strictWorkflowGates": false }` 松绑。详见 [rules/AGENTS.md](./rules/AGENTS.md)。

### 非侵入式运行时 Mod 机制

在不修改 `node_modules` 上游文件的前提下，通过代理层和 `--import` 钩子实现资源热补丁、同源脚本注入与后端模块补丁。顶栏「Mod」菜单支持逐项勾选启停并自动刷新视图，当前内置 `mask-enable-fill` 与 `nonmask-primitive-radial90`。详见 [mods/MODDING.md](./mods/MODDING.md)。

### `.gil` / `.gia` 双向转换器与可视化工作台

内置零依赖的 `lib/gil-parser/` 解析与无损补丁引擎，并在右侧面板提供统一的 `app_gil_workbench` 可视化工作台。支持按目录接入 `.gil`、一键提取试玩（含 `serverLogic` 与 Lua 依赖闭包）、两步暂存预览 UI 树 Diff，以及安全无损回写新 `.gil`（绝不覆盖源文件）。详见 [lib/gil-parser/README.md](./lib/gil-parser/README.md)。

### 原生 Orchestrator 流水线

基于 Antigravity `run_workflow` 驱动独立无历史上下文的子智能体，串联游戏卡片两步盲审、Step 3/4 并行规格编写与 Step 6 纯视觉黑盒试玩盲测。详见 [qxqy_studio_pipeline.py](./skills/qxqy-game-studio/workflows/qxqy_studio_pipeline.py)。

---

## 快速安装

前置条件：**Node.js 22+**（含 `npm`）、`git`，推荐同时启用知识库插件 `miliastra-toolbox`。

```powershell
# Windows (PowerShell)
npm run install:win
```

```bash
# macOS / Linux
npm run install:unix
```

安装完成后前往 `customization://miliastra-simulator` 启用插件，点击 `sidecar://miliastra-simulator/web/` 即可打开右侧模拟器面板。

> **遇到 `permission_denied: tool "..." is disabled`？** 前往 `customization://miliastra-simulator` 展开 MCP 工具开关，确认面板总入口 **`app_gil_workbench`** 以及需要的 `qxqy_*` 工具处于开启状态，重开面板即可。

---

## 常用命令

```bash
# 运行全部单元测试与真实 MCP/Sidecar 冒烟测试
npm test

# 使用真实 7.2.0 .gil 样本库执行无损往返回归（可选）
QXQY_REAL_GIL_DIR="/path/to/gil-samples" npm run test:real-gil

# 校验上游运行时版本锁定
node lib/runtime-lock.mjs --check --strict

# 同步上游最新 Skills 并重新部署
npm run sync-upstream
npm run install:win   # 或 npm run install:unix
```

---

## 文档树

按任务逐层阅读；各模块文档负责自己的专题说明。

- **使用与接入**
  - [上游完整使用指南](https://github.com/duduk233/miliastra-beyond-simulator/blob/master/docs/user-guide.md)：安装接入、示例试玩、AI 制作、游戏交付与常见问题。
  - [下游游戏工程规则](rules/AGENTS.md)：七步 TDD 流程、门禁契约与模拟器操作约定。
  - [运行时版本锁](RUNTIME_LOCK.json)：当前锁定的上游运行时版本与兼容范围。
  - [版本公告（GitHub Releases）](https://github.com/fengzhou0w0/antigravity-miliastra-simulator/releases)：各版本精简中文更新说明。
- **实现与维护**
  - [系统架构](docs/architecture.md)：整体设计、MCP 路由、Sidecar 代理与四大底层工程问题解析。
  - [Mod 机制与开发指南](mods/MODDING.md)：非侵入式热补丁原理、类型说明与内置 Mod。
  - [`.gil` / `.gia` 解析与双向转换](lib/gil-parser/README.md)：容器解析、无损补丁、双向工作台与 CLI 手册。
  - [仓库维护约定](AGENTS.md)：上游同步、下游对齐、自动部署推送与变更日志规范。
  - [变更日志](CHANGELOG.md)：全版本精简中文变更记录与 `[Unreleased]` 未发布清单。
  - [本地开发日志](docs/dev-log.md)：跨会话工程决策与验证基线。
- **研究历程与项目诞生**
  - [研究历程总览](docs/research/README.md)：Orchestrator 多智能体逆向过程与立项实录。
  - [图文知识总报告](docs/research/05-knowledge-and-migration-guide.md)：首推精读的汇总指南。
    - [38 页课件全量知识解析](docs/research/01-ppt-knowledge-analysis.md)
    - [DeepSeek Harness 与上游 6 仓逆向](docs/research/02-dsh-upstream-reverse-engineering.md)
    - [Antigravity 2.0 原生定制对标](docs/research/03-antigravity-native-mapping.md)
    - [四大陷阱修正与架构蓝图](docs/research/04-final-architecture-blueprint.md)
  - 原始编排脚本：[orchestrate_research.py](docs/research/scripts/orchestrate_research.py) · [consolidate_ppt.py](docs/research/scripts/consolidate_ppt.py)

## 开源协议

[GNU GPL v3.0 or later（LICENSE）](LICENSE) · [第三方归属与致谢声明（THIRD_PARTY_NOTICES.md）](THIRD_PARTY_NOTICES.md) · [源码仓库](https://github.com/fengzhou0w0/antigravity-miliastra-simulator)

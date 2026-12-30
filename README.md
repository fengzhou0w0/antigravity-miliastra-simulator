<h1 align="center">反重力千星模拟器</h1>

<table>
  <tr>
    <td width="136" align="center" valign="middle">
      <img src="./assets/logo.svg" width="112" height="112" alt="Antigravity Miliastra Simulator Logo">
    </td>
    <td valign="middle">
      <p>面向《原神》千星奇域 <strong>2D + Lua 游戏开发</strong> 的 <strong>Google Antigravity 2.0</strong> 原生插件：把上游沙箱模拟器、七步 AI 制作工作流、图片编辑协作以及 <code>.gil</code> / <code>.gia</code> 无损双向工作台整合进一个开箱即用的侧栏插件。</p>
      <p>一键安装时会自动一并部署伴生知识库插件 <a href="https://github.com/fengzhou0w0/antigravity-miliastra-toolbox">antigravity-miliastra-toolbox</a>，开箱即享完整开发体验。</p>
    </td>
  </tr>
</table>

<p align="center">
  <a href="./docs/architecture.md">系统架构</a> |
  <a href="./rules/AGENTS.md">工作流规则</a> |
  <a href="https://github.com/fengzhou0w0/antigravity-miliastra-toolbox">伴生知识库插件</a> |
  <a href="https://github.com/fengzhou0w0/antigravity-miliastra-simulator/releases">GitHub Releases</a>
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPLv3-blue.svg" alt="License: GPL v3" height="20"></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-22%2B-339933.svg" alt="Node.js 22+" height="20"></a>
  <a href="https://antigravity.google/"><img src="https://img.shields.io/badge/Antigravity-2.0%20Plugin-4F46E5.svg" alt="Antigravity 2.0 Plugin" height="20"></a>
  <a href="./RUNTIME_LOCK.json"><img src="https://img.shields.io/badge/beyond--simulator-1.1.2-10B981.svg" alt="beyond-simulator 1.1.2" height="20"></a>
</p>

> 基于 [duduk233/miliastra-beyond-simulator](https://github.com/duduk233/miliastra-beyond-simulator)（锁定 `beyond-simulator-mcp@1.1.2` / `beyond-simulator-web@1.1.2`，[上游更新日志](https://docs.qq.com/doc/DQ0N2dHpnSktIUmpu)）与 [duduk233/Miliastra-image-editor-webui](https://github.com/duduk233/Miliastra-image-editor-webui) 构建，遵循 **GNU GPL v3.0 or later** 协议开源。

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

## 多工作区 MCP 路由

通过 `hooks.json` 实时追踪当前活跃工作区，并由 `bin/mcp-workspace-router.mjs` 动态托管后端进程池：

- **自动绑定**：新建或切换游戏目录时无需再手动修改 `--workspace` 启动参数。
- **句柄隔离**：以 `ws-<hash>:project-<n>` 命名空间隔离工程句柄，多项目并发打开互不串档。
- **路径归一**：自动将工作区内相对路径归一化后转发给下游 `beyond-simulator-mcp`。

详见 [系统架构](./docs/architecture.md)。

---

## Sidecar 内嵌反代与多实例隔离

由 `sidecars/web/` 托管本地回环反代，把上游编辑器和试玩页安全嵌进 Antigravity 右侧面板：

- **无缝内嵌**：自动剥离 `frame-ancestors` 限制并对齐同源 `Host` / `Origin`，解决冷启动 `ECONNREFUSED` 竞态。
- **沙箱导出落盘**：通过同源下载垫片拦截被 iframe 沙箱阻断的 `.gia` 下载，直接落盘至当前实例目录 `exports/`。
- **多实例隔离**：顶栏支持创建、切换和删除独立实例，每个实例拥有隔离的工作区、后端进程与工作台状态，并支持一键「初始化实例」。

详见 [系统架构](./docs/architecture.md)。

---

## 左右实时联动与防断连

提供 `qxqy_live_control` 工具与 `/__qxqy_live/*` SSE 总线，让左侧 AI 可以直接操控右侧正在运行的模拟器会话（并支持零粘贴直读最新试玩/视频回放批注 `annotation_get`）：

| 类别 | 可直接完成的操作 |
| :--- | :--- |
| **编辑器会话** | 按分片读取/修改内存存档（`editor_get` / `editor_patch`），保存或重载后通过 SSE 自动刷新右侧画面 |
| **试玩与日志** | 读取试玩状态、操控运行、查看 Lua/服务端日志以及抓取前端报错（`client_logs`） |
| **界面与扩展** | 切换编辑器/试玩视图、查询或开关 Mod、管理实例以及调用 `.gil` 工作台 |
| **防断连与自愈** | `qxqy_studio_get` 等超大响应自动落盘至 `.qxqy-mcp-cache/` 并返回精简摘要；下游崩溃或超时自动重启重连 |

详见 [系统架构](./docs/architecture.md)。

---

## 五大生命周期硬门禁

通过 `scripts/qxqy-hook-engine.mjs` 在系统层保护七步 TDD 流程，避免 AI 跳步或误改：

- **`gateA_blindPlaytest`**：Step 6 黑盒盲测期间禁止偷看源码与按名点击，保证纯视觉试玩。
- **`gateB_lockSimSteps1to4`**：Steps 1–4 期间锁定模拟器工具，防止未完成设计与用例就提前开写。
- **`gateC_isolate2d3dKnowledge`**：严格隔离 2D 客户端与 3D 服务端知识库语料，避免混用 API。
- **`gateD_requireGuidAckBeforeSync`**：存在未清账 `controlGuidChanges` 时拦截实机脚本同步。
- **`gateE_requirePlaytestEvidenceOnStop`**：Step 6 结束时校验是否已记录 `runtime=simulator` 试玩证据。

如需在老存档上快速热修并跳过前四步限制，可在工作区根目录放置 `.qxqy-gates.json`：

```json
{
  "strictWorkflowGates": false
}
```

详见 [下游游戏工程规则](./rules/AGENTS.md)。

---

## 非侵入式运行时 Mod 机制

在不修改 `node_modules` 上游文件的前提下，通过三种机制对模拟器做可逆热补丁：

- **`asset` 资源热补丁**：拦截并修补 `/play-renderer.js` 等静态资源，锚点不匹配时安全降级。
- **`client-script` 同源脚本注入**：通过 `/__qxqy_mod/<id>.js` 注入页面，符合 `script-src 'self'` 安全策略。
- **`backend` 后端模块补丁**：通过 Node `--import` 在运行时无侵入修补后端模块，切换开关后自动重启生效。

顶栏「实例」按钮左侧提供 **Mod** 下拉开关，可随时勾选启停并自动刷新视图。当前内置：

- **`mask-enable-fill`**：修复图片遮罩管线缺失 `fillType` / `fillAmount` 填充裁剪的问题。
- **`nonmask-primitive-radial90`**：跳过非遮罩内置基础图形的 `Radial90` 扇形裁切，修复局部装饰缺失。

详见 [Mod 机制与开发指南](./mods/MODDING.md)。

---

## `.gil` / `.gia` 双向转换器与可视化工作台

内置零依赖的 `lib/gil-parser/` 解析与无损补丁引擎，并在右侧面板提供统一的 **`app_gil_workbench`** 可视化工作台：

- **`.gil → 模拟器`（提取与转换）**：按文件夹接入 `.gil` 并保留按目录历史记录；自动拆解 UI 功能单元、递归收集模板与 Lua `require` 依赖闭包；转换为上游 `1.1.2`（兼容 `1.0.x`）的 `serverLogic`、变量/信号与玩家人数配置，并默认开启鼠标交互支持一键试玩。
- **`模拟器 → .gil`（无损回写与导出）**：采用「暂存并预览 UI 树 Diff → 确认导出新 `.gil`」两步流程，绝不覆写原文件；未改动顶层段字节级原样透传，兼容新版稀疏空白 `.gil` 自动补齐默认布局，发生 GUID 冲突时自动输出重映射账本并校准 Lua 引用。

常用 CLI 命令：

```bash
# 盘点与提取客户端 UI（默认同出 .gia + .save.json + gil-ui-bridge.json + lua/）
npm run gil-parse -- extract-ui ./stage.gil --all --all-scripts --out ./extracted-ui

# 携带溯源账本原位无损回写（输出新文件，绝不覆盖源文件）
npm run gil-parse -- inject-ui ./stage.gil --gia ./reexported.gia --bridge ./extracted-ui/gil-ui-bridge.json --out ./stage.v2.gil

# 导出服务端只读上下文并做 Lua 引用拼写体检
npm run gil-parse -- audit-lua ./stage.gil --from-save ./game.save.json
```

详见 [lib/gil-parser/README.md](./lib/gil-parser/README.md)。

---

## 原生 Orchestrator 流水线

基于 Antigravity `run_workflow` 启动彼此隔离、无历史上下文的子智能体，串联三个关键质检阶段：

1. **前置核验与卡片盲审**：执行知识库 `PREFLIGHT` 检查，并由独立子智能体对游戏卡片做两步盲猜审稿。
2. **并行规格编写**：同步推进 Step 3 测试用例与 Step 4 美术规范编写。
3. **黑盒视觉盲测**：在 Step 6 启动带沙箱标记的独立视觉代理进行慢放试玩，结束后固化 `blind-1.json` 回归用例。

详见 [qxqy_studio_pipeline.py](./skills/qxqy-game-studio/workflows/qxqy_studio_pipeline.py)。

---

## 快速安装

前置条件：**Node.js 22+**（含 `npm`）、`git`。一键安装脚本会**默认自动安装**伴生知识库插件 [antigravity-miliastra-toolbox](https://github.com/fengzhou0w0/antigravity-miliastra-toolbox)（优先使用同级本地目录，否则自动浅克隆远端仓库；离线失败时仅提示不阻断主安装）。

```powershell
# Windows (PowerShell)
npm run install:win
# 如需跳过自动安装工具箱，可附加：-SkipToolbox
```

```bash
# macOS / Linux
npm run install:unix
# 如需跳过自动安装工具箱，可设置：SKIP_TOOLBOX=1 npm run install:unix
```

安装完成后前往 `customization://miliastra-simulator` 启用插件（并确认伴生插件 `customization://miliastra-toolbox` 已启用），在对话中调用 **`open_qxqy_studio`**（或在侧边栏菜单打开「千星模拟器」）即可打开右侧模拟器面板。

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

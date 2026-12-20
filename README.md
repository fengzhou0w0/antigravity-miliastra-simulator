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

在 Antigravity 2.0 中对上游体验做了原生封装与扩展，每个模块只做一件事：

| 模块 | 大概干啥 | 详细文档 |
| :--- | :--- | :--- |
| **多工作区 MCP 路由** | 自动绑定当前活跃工作区并隔离多项目句柄，免去手动改 `--workspace`。 | [architecture.md](./docs/architecture.md) |
| **Sidecar 内嵌反代** | 把 Web 编辑器和试玩页安全嵌进 Antigravity 右侧面板，支持多实例隔离与导出自动落盘。 | [architecture.md](./docs/architecture.md) |
| **左右实时联动与防断连** | 通过 `qxqy_live_control` 与 SSE 总线直控右侧会话，超大响应自动落盘防单帧超限，崩溃自动重连。 | [architecture.md](./docs/architecture.md) |
| **五大生命周期门禁** | 在系统层强制执行 Steps 1–4 锁模拟器、2D/3D 分流、盲测隔离、GUID 清账与证据检查（可用 `.qxqy-gates.json` 按需松绑）。 | [rules/AGENTS.md](./rules/AGENTS.md) |
| **非侵入式 Mod 机制** | 不改 `node_modules`，通过代理层与 `--import` 热修补资源或脚本；顶栏「Mod」菜单可随时开关。 | [mods/MODDING.md](./mods/MODDING.md) |
| **`.gil`/`.gia` 双向转换器** | 零依赖解析/补丁引擎，支持 `.gil` UI 提取试玩、`serverLogic` 转换、两步暂存预览 Diff 与无损回写。 | [lib/gil-parser/README.md](./lib/gil-parser/README.md) |
| **可视化 `.gil` 工作台** | 右侧内置统一面板（`app_gil_workbench`），负责按目录接入、历史记录、一键提取试玩与安全导出。 | [lib/gil-parser/README.md](./lib/gil-parser/README.md) |
| **原生 Orchestrator 流水线** | 使用 `run_workflow` 串联卡片盲审、并行规格与黑盒试玩盲测。 | [qxqy_studio_pipeline.py](./skills/qxqy-game-studio/workflows/qxqy_studio_pipeline.py) |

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

## 文档树与开源协议

```text
反重力千星模拟器
├── 文档与日志
│   ├── CHANGELOG.md                          # 全版本精简中文变更日志与未发布清单
│   ├── docs/dev-log.md                       # 本地开发日志与验证基线
│   ├── docs/architecture.md                  # 系统架构与四大底层工程问题解析
│   └── docs/release-notes/                   # 独立发行版说明
│       ├── v1.3.1.md
│       ├── v1.4.0.md
│       └── v1.4.2.md
├── 模块分文档
│   ├── mods/MODDING.md                       # 非侵入式 Mod 机制与开发指南
│   ├── lib/gil-parser/README.md              # .gil / .gia 解析、双向转换与 CLI 手册
│   ├── rules/AGENTS.md                       # 下游 2D+Lua 游戏工程门禁与路由规则
│   └── RUNTIME_LOCK.json                     # 上游运行时版本锁定配置
├── 研究历程与项目诞生（Orchestrator 逆向归档）
│   ├── docs/research/README.md               # 研究历程总览与立项实录
│   ├── docs/research/05-knowledge-and-migration-guide.md   # 图文知识总报告（首推精读）
│   ├── docs/research/01-ppt-knowledge-analysis.md          # 38 页课件全量知识解析
│   ├── docs/research/02-dsh-upstream-reverse-engineering.md  # DeepSeek Harness 与上游 6 仓逆向
│   ├── docs/research/03-antigravity-native-mapping.md      # Antigravity 2.0 原生定制对标
│   ├── docs/research/04-final-architecture-blueprint.md    # 四大陷阱修正与架构蓝图
│   └── docs/research/scripts/                # 原始研究编排脚本
│       ├── orchestrate_research.py
│       └── consolidate_ppt.py
└── 开源协议与声明
    ├── LICENSE                               # GNU General Public License v3.0 or later
    └── THIRD_PARTY_NOTICES.md                # 第三方归属与致谢声明
```

快速跳转：[CHANGELOG.md](./CHANGELOG.md) · [系统架构](./docs/architecture.md) · [Mod 指南](./mods/MODDING.md) · [gil-parser 文档](./lib/gil-parser/README.md) · [研究历程总览](./docs/research/README.md) · [开发日志](./docs/dev-log.md) · [第三方声明](./THIRD_PARTY_NOTICES.md) · [GPL-3.0 协议](./LICENSE)

# Antigravity Miliastra Simulator (`miliastra-simulator`)

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933.svg)](https://nodejs.org/)
[![Platform](https://img.shields.io/badge/Antigravity-2.0%20Plugin-4F46E5.svg)](https://antigravity.google/)

将《原神》千星奇域（Miliastra Wonderland）**2D + Lua AI 游戏工作流**与 **DeepSeek Harness 同款全栈体验** 原生带入 **Google Antigravity 2.0** 的开源插件项目（与配套知识库插件 `miliastra-toolbox` 组成完整双插件工作台）。

> 本项目基于 [duduk233/miliastra-beyond-simulator](https://github.com/duduk233/miliastra-beyond-simulator)（`GPL-3.0`）与 [duduk233/Miliastra-image-editor-webui](https://github.com/duduk233/Miliastra-image-editor-webui)（`GPL-3.0`）的开源生态构建，并遵循 **GNU GPL v3.0 or later** 协议开源。完整致谢与第三方声明见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。

---

## 核心特性（100% 对标并增强 DeepSeek Harness 体验）

| 能力维度 | Antigravity 2.0 原生实现 | 相比普通 MCP + Web 手工挂载的升级 |
| :--- | :--- | :--- |
| **多工作区自动绑定** | `hooks.json` 实时同步当前活跃工作区 → `bin/mcp-workspace-router.mjs` 动态进程池 | 彻底告别每建一个游戏手改一次 `--workspace`，`ws-<hash>:project-<n>` 句柄隔离支持多项目并发零冲突 |
| **右侧内嵌模拟器面板** | `sidecars/web/` 同源回环反代 + `open_qxqy_studio` MCP App | 自动剥离 `beyond-simulator-web` 的 `frame-ancestors 'none'` 并对齐 `Host/Origin`，在应用右侧辅助面板原生渲染 `/editor` |
| **七步 TDD 物理硬门禁** | `rules/AGENTS.md` + `scripts/qxqy-hook-engine.mjs` 五大生命周期钩子 | 把纯提示词软约束升级为系统级硬拦截（Steps 1–4 锁模拟器、2D/3D 语料隔离、盲测物理封杀读源码与按名 `click`、未清账 GUID 锁实机同步、Stop 校验试玩证据） |
| **零出站 HTML 原型** | `browser` 子代理冒烟预检 + `generative_ui` 侧边栏独立 HTML Artifact | 聊天侧栏即点即玩，不再需要手动打开本地文件夹 |
| **一键 GUID 账本回传** | MCP App 顶栏内置「一键推送 GUID 账本给 AI」按钮 | 无需复制提示词再粘贴回对话框，自动触发内联 `scripts[].source` + 磁盘 `.lua` 语义双同步 |
| **原生 Orchestrator 编排** | `skills/qxqy-game-studio/workflows/qxqy_studio_pipeline.py` | 基于 `run_workflow` 驱动独立无历史上下文完成 1A 卡片两步盲审、Step 3/4 并行规格与 Step 6 真黑盒玩家盲测 |
| **2D 美术自动化闭环** | 内置 `css-builder` / `svg-builder` / `asset-selector` 三大 Skill + `browser` 子代理 | 全自动驱动 `qx.070077.xyz`（WebMCP 拼图）与 `qx-img.070077.xyz`（16 核图元拟合 + 经典/超限 GIA 转换） |
| **独立 `.gil`/`.gia` 双向桥接** | `lib/gil-parser/` + `qxqy_gil_*` 路由工具 + 独立 `qxqy-gil-bridge` Skill | 零侵入上游代码，支持 `.gil` UI 按功能拆组提取（默认同出 `.gia` + `.save.json` + 溯源账本 + `lua/`）、单一功能 UI 直接无损置入新 `.gil` 及原位回写全量字节校验 |

---

## 研究历程与项目诞生（为什么成立这个项目？）

本项目并非拍脑袋拼出来的配置模板，而是利用 Antigravity **Orchestrator（`run_workflow`）** 两阶段四智能体协同，对 [《千星奇域2D游戏AI工作流》](https://ppt.070077.xyz/beyond-ai/index.html) 38 页课件与上游 6 大开源仓库完成源码级逆向、排查出 4 个直接照搬必然踩坑的底层工程隐患后，逐步收敛立项的结晶。

我们把完整的研究过程、编排脚本与全部五卷调研报告一并开源归档在 **[docs/research/](./docs/research/README.md)**，欢迎查阅每一步分析与架构决策的来龙去脉：

- **研究历程总览与立项实录**：[docs/research/README.md](./docs/research/README.md)
- **首推精读·图文知识总报告**：[docs/research/05-knowledge-and-migration-guide.md](./docs/research/05-knowledge-and-migration-guide.md)
- **四卷底稿与原始 Orchestrator 脚本**：
  1. [38 页课件全量知识与高清截图解析](./docs/research/01-ppt-knowledge-analysis.md)
  2. [DeepSeek Harness 与上游 6 仓源码级逆向](./docs/research/02-dsh-upstream-reverse-engineering.md)
  3. [Antigravity 2.0 原生定制基座对标审计](./docs/research/03-antigravity-native-mapping.md)
  4. [首席架构师四大陷阱修正与 1,603 行架构蓝图](./docs/research/04-final-architecture-blueprint.md)
  5. 原始研究编排脚本：[orchestrate_research.py](./docs/research/scripts/orchestrate_research.py) & [consolidate_ppt.py](./docs/research/scripts/consolidate_ppt.py)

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
2. 全局安装最新上游运行时 `beyond-simulator-mcp` 与 `beyond-simulator-web`；
3. 从 `duduk233` 上游仓库同步最新 GPL-3.0 Skills 并生成 `skills/UPSTREAM_LOCK.json`；
4. 部署插件完整包至 `~/.gemini/config/plugins/miliastra-simulator/`；
5. 通知正在运行的 Antigravity Language Server 热重载 MCP 服务。

安装完成后，在 Antigravity 中前往插件管理页（`customization://miliastra-simulator`）即可一键热启停；打开右侧可视化模拟器面板可直接点击 `sidecar://miliastra-simulator/web/` 胶囊或让 AI 调用 `open_qxqy_studio`。

### 常见问题排查：提示 `permission_denied: tool "..." on mcp server "miliastra-simulator_miliastra-simulator" is disabled`

如果你在右侧「`.gil 工作台`」点击提取/暂存/导出，或让 AI 调用某个 `qxqy_*` 工具时遇到上述 `permission_denied ... is disabled` 报错，**这不是 `.gil` 解析失败或插件代码异常**，而是 Antigravity 宿主权限层禁用了对应 MCP 工具的开关：

1. 打开 Antigravity 插件管理页：`customization://miliastra-simulator`（或在左侧 Customizations / Plugins Manager 中找到 **Antigravity Miliastra Simulator**）；
2. 展开 `miliastra-simulator` MCP Server 的工具开关列表：
   - **可视化工作台面板依赖工具**：确保唯一的面板入口工具 **`app_gil_workbench`** 处于启用状态（面板所有动作——目录切换、UI 提取、暂存 Diff、正式导出、只读对账、GUID 账本——均已统一收口在该单一工具下，开启它即可让整个工作台全部按钮恢复正常）；
   - **AI 对话工具**：按需确保 `qxqy_*` 工具处于启用状态（例如 `qxqy_workspace_status`、`qxqy_gil_readonly_context`、`qxqy_studio_ui_screenshot`、`qxqy_studio_play_screenshot` 等）；
3. 保存开关后，关闭并重新打开右侧「千星模拟器」面板即可恢复。

---

## 独立 `.gil` / `.gia` 解析与无损补丁模块

本项目内置了零依赖的独立解析与补丁模块 [lib/gil-parser/](./lib/gil-parser/README.md)（参考 [luern0313/UGC-File-Generate-Utils](https://github.com/luern0313/UGC-File-Generate-Utils) 的容器帧格式与 Raw Decode 约定，并针对 7.2.0 `.gil` 的 `f9` UI 树与 `f50` 客户端 Lua 结构提供高层解析、局部无损补丁与重打包校验），可脱离模拟器独立使用：

```bash
npm run gil-parse -- verify ./stage.gil
npm run gil-parse -- inspect ./stage.gil
npm run gil-parse -- extract-lua ./stage.gil --out ./extracted-lua
npm run gil-parse -- patch ./stage.gil --from-lua-dir ./extracted-lua --out ./stage.patched.gil
npm run gil-parse -- patch ./stage.gil --from-save ./game.save.json --out ./stage.patched.gil
npm run gil-parse -- catalog-ui ./stage.gil
npm run gil-parse -- extract-ui ./stage.gil --name "客户端控件容器" --all-scripts --out ./extracted-ui
npm run gil-parse -- inject-ui ./stage.gil --gia ./ui.gia --out ./stage.with-ui.gil
npm run gil-parse -- bridge-manifest ./stage.gil --out ./gil-manifest.json
npm run gil-parse -- raw ./asset.gia
```

---

## 运行自动化冒烟测试

```bash
npm test
```

测试套件 [tests/smoke.test.mjs](./tests/smoke.test.mjs) 与 [tests/gil-parser.test.mjs](./tests/gil-parser.test.mjs) 会端到端验证：
1. 全部插件清单 JSON 与 GPL-3.0 协议合规性（零硬编码本地路径、零私有本机技能引用残留）；
2. 五大物理 Hook 硬门禁（含 `.qxqy-gates.json` 灵活松绑开关）；
3. 真实 `beyond-simulator-mcp` 的多工作区动态路由、句柄命名空间隔离与 MCP App HTML 资源；
4. 真实 `beyond-simulator-web` 的 Sidecar 回环同源反代、`frame-ancestors 'none'` 精准剥离与非回环 403 防护；
5. 独立 `lib/gil-parser/` 的 `.gil`/`.gia` 容器校验、无损 Protobuf 编解码、UI 脚本挂载解析、Lua 提取与路径穿越防护，以及 `.gil` 客户端 Lua / UI 局部无损补丁、`.save.json` 桥接回写、重打包与字节级无损校验。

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

## 同步上游最新 Skills

当上游 `duduk233/miliastra-beyond-simulator` 或 `duduk233/Miliastra-image-editor-webui` 更新工作流规范时，只需运行：

```bash
npm run sync-upstream
npm run install:win   # 或 npm run install:unix
```

---

## 文档与开源协议

- 完整研究历程与五卷逆向报告：[docs/research/README.md](./docs/research/README.md)
- 系统架构与四大底层工程问题解析：[docs/architecture.md](./docs/architecture.md)
- 第三方归属与致谢声明：[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)
- 开源许可证：[GNU General Public License v3.0 or later](./LICENSE)

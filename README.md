# Antigravity Beyond Simulator (`beyond-simulator`)

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933.svg)](https://nodejs.org/)
[![Platform](https://img.shields.io/badge/Antigravity-2.0%20Plugin-4F46E5.svg)](https://antigravity.google/)

将《原神》千星奇域（Miliastra Wonderland）**2D + Lua AI 游戏工作流**与 **DeepSeek Harness 同款全栈体验** 原生带入 **Google Antigravity 2.0** 的开源插件项目。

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
2. 全局安装最新 `beyond-simulator-mcp` 与 `beyond-simulator-web`；
3. 从 `duduk233` 上游仓库同步最新 GPL-3.0 Skills 并生成 `skills/UPSTREAM_LOCK.json`；
4. 部署插件完整包至 `~/.gemini/config/plugins/beyond-simulator/`；
5. 通知正在运行的 Antigravity Language Server 热重载 MCP 服务。

安装完成后，在 Antigravity 中前往插件管理页（`customization://beyond-simulator`）即可一键热启停。

---

## 运行自动化冒烟测试

```bash
npm test
```

测试套件 [tests/smoke.test.mjs](./tests/smoke.test.mjs) 会端到端验证：
1. 全部插件清单 JSON 与 GPL-3.0 协议合规性（零硬编码本地路径）；
2. 五大物理 Hook 硬门禁（含 `.qxqy-gates.json` 灵活松绑开关）；
3. 真实 `beyond-simulator-mcp` 的多工作区动态路由、句柄命名空间隔离与 MCP App HTML 资源；
4. 真实 `beyond-simulator-web` 的 Sidecar 回环同源反代、`frame-ancestors 'none'` 精准剥离与非回环 403 防护。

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

- 架构深挖与四大底层工程问题解析：[docs/architecture.md](./docs/architecture.md)
- 第三方归属与致谢声明：[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)
- 开源许可证：[GNU General Public License v3.0 or later](./LICENSE)

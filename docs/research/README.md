# 项目诞生实录与研究过程归档（Research & Origin Story）

本目录完整保留了 **Antigravity Miliastra Simulator**（插件 ID：`miliastra-simulator`）在正式立项前，利用 Google Antigravity 2.0 原生 **Orchestrator（`run_workflow`）** 多智能体编排能力，从一份 38 页在线教学课件一步步逆向到底层开源代码、排查出四大工程陷阱并最终敲定落地方案的全过程证据与文档。

> [!NOTE]
> **早期代号说明**：在前期调研底稿（`01`–`04`）中，我们曾暂以 `beyond-simulator` 作为插件工作代号；正式立项开源时统一更名为 **Antigravity Miliastra Simulator**（仓库 `antigravity-miliastra-simulator`，插件 ID `miliastra-simulator`），以便与配套知识库插件 `miliastra-toolbox` 保持命名体系一致。所有底稿均已脱敏并保留原貌，供社区追溯每一次架构取舍的依据。

---

## 一、 我们是如何一步步分析并成立这个项目的？

```mermaid
flowchart TD
    P0["Phase 0: 课件全量采集\n浏览器子代理遍历 38 页 PPT + 切换页签 + 折叠来源 + 演讲者备注 + 91 张 3x 截图\nscripts/consolidate_ppt.py 汇总为 144KB 结构化语料"]
    P0 --> P1A["Phase 1 · Agent 1\n课件全量知识与高清截图解析\n+ 本地 miliastra-toolbox MCP 11 篇客户端文档对齐\n-> 01-ppt-knowledge-analysis.md"]
    P0 --> P1B["Phase 1 · Agent 2\n上游 6 仓 + 4 npm 包源码级逆向\ndsh-plugin / mcp / web / qxqy-game-studio\n-> 02-dsh-upstream-reverse-engineering.md"]
    P0 --> P1C["Phase 1 · Agent 3\nAntigravity 2.0 原生定制基座审计\nPlugin / MCP App / Sidecar / Hooks / Generative UI\n-> 03-antigravity-native-mapping.md"]
    P1A --> P2["Phase 2 · 首席架构师交叉核验\n比对三卷报告与上游真源码，抓出并修正 4 处落地隐患\n产出 1,603 行可执行架构蓝图\n-> 04-final-architecture-blueprint.md"]
    P1B --> P2
    P1C --> P2
    P2 --> P3["Phase 3 · 知识精解与 GPL-3.0 开源落地\n整合图文总报告 05-knowledge-and-migration-guide.md\n完成上游协议核验、去硬编码重构、4/4 端到端测试与本机真机热加载"]
```

### 阶段 0：为什么不只读表面文字？（全量语料提取）
- 目标文档 [《千星奇域2D游戏AI工作流》](https://ppt.070077.xyz/beyond-ai/index.html) 是一个包含 38 页、多组交互式页签（「DeepSeek Harness（推荐）」vs「其他 AI 应用」、「单人关卡」vs「多人关卡」）、折叠 `<details>来源</details>` 面板、演讲者备注以及 3 倍像素密度技术截图的在线课件。
- 我们先用内置浏览器子代理完整展开每一页的折叠面板、页签与高清放大图，再运行 [scripts/consolidate_ppt.py](./scripts/consolidate_ppt.py) 将全部提取数据合并为 144KB 本地结构化语料，并从中顺藤摸瓜锁定了作者 `duduk233`（原 GitHub ID `1475505`）背后的全部开源仓库。

### 阶段 1：用 Orchestrator（`run_workflow`）三路并行深挖
为了让研究既深入又不互相污染上下文，我们编写并执行了 Antigravity 原生动态编排脚本 [scripts/orchestrate_research.py](./scripts/orchestrate_research.py)，在 Phase 1 同步拉起 3 个职责完全正交的独立 Agent：
1. **Agent 1（课件全量知识与截图解析）**：不仅吃透 38 页文案，还逐张读取了 6 张核心放大截图（`dsh_plugins`、`dsh_preset`、`sim_lua_editor`、`sim_gia_export`、`sim_guid_sync`、`sandbox_signal_graph`），还原出 DeepSeek Harness 插件界面、5 大模式预设、《纸映成戏》36 脚本模块化结构、11 项 GIA 导出菜单与双端信号广播图，并实测调用 `miliastra-toolbox` MCP 将课件概念与 11 篇客户端官方文档精确对齐。
2. **Agent 2（上游仓库源码级逆向）**：直接拉取并逆向了 `duduk233` 名下的 `miliastra-beyond-simulator`（v2.4.2）、`dsh-plugin-miliastra-toolbox`（v0.2.0）、`Miliastra-toolbox`、`Miliastra-image-editor-webui` 与 `Miliastra-toolbox-primitive-shape`，厘清了 `dsh-plugin` 相比普通 `beyond-simulator-mcp + web` 模式到底多封装了哪 **8 层系统级能力**，以及 `control-guid-sync` 与 `script-sync` 两套真机闭环协议的底层校验机制。
3. **Agent 3（Antigravity 2.0 原生基座审计）**：通读 Antigravity 内置 `plugin`、`hooks.md`、`mcp-app-development`、`generative_ui`、`run-workflow` 等官方规范并审计本机已安装的 `miliastra-toolbox`，把 DSH 的每一项封装精确映射到 Antigravity 原生原语上。

### 阶段 2：交叉核验抓出的 4 个关键工程陷阱（本项目立项的直接原因）
在 Phase 2，第四位「首席架构师」Agent 交叉比对三份报告与上游 `mcp/index.js`、`web/server.js`、`agent.cordis.yml` 真源码后，抓出了 **4 个如果只是简单写个 `mcp_config.json` 必然踩坑的硬伤**，这正是我们决定将其做成独立开源插件而非一份配置教程的根本原因：

1. **七步工作流顺序演进差异**：课件 PPT 仍展示早期教学顺序（Step 02 TDD → Step 03 HTML），但上游 v2.4.2 生产源码已演进为 **Step 2 HTML 原型 → Step 3 TDD 用例**，且新增了 32+ 维反 AI 套路游戏卡片与物理盲测门禁。
2. **`beyond-simulator-web` 内嵌白屏陷阱**：上游 `web/server.js` 对 `/editor` 硬编码了 `Content-Security-Policy: ...; frame-ancestors 'none'` 并强校验 POST `Origin === Host`，直接嵌入 Antigravity 侧边栏会当场白屏拒载。为此我们设计了纯本地回环同源反代 Sidecar（`sidecars/web/main.mjs`），在对齐同源头的同时精准剥离 `frame-ancestors 'none'`。
3. **多工作区并发下的 `project-1` 句柄碰撞与盲测断链**：上游每个 `beyond-simulator-mcp` 进程都从 `project-1` 开始编号，且静态 `--workspace` 无法跟随用户切换项目。为此我们编写了多工作区 Stdio 路由网关（`bin/mcp-workspace-router.mjs`），配合 `hooks.json` 实时捕获活跃工作区，并用 `ws-<sha1_8>:project-<n>` 命名空间隔离句柄，既实现零配置秒切项目，又保证 Step 6 盲测子代理留下的存活句柄能被主代理无缝接管。
4. **把软提示词升级为系统级物理门禁**：借由 Antigravity `hooks.json`（`scripts/qxqy-hook-engine.mjs`），在 `PreToolUse` / `Stop` 层落地了五大可配置物理硬门禁（支持 `.qxqy-gates.json` 按需松绑），彻底杜绝盲测偷看源码、Steps 1–4 抢跑模拟器、2D 阶段误查 3D 节点库及未清账 GUID 覆盖实机脚本。

### 阶段 3：GPL-3.0 开源合规与真机闭环
确认上游 `miliastra-beyond-simulator` 与 `Miliastra-image-editor-webui` 均采用 **GNU GPL v3.0** 后，我们以 **`GPL-3.0-or-later`** 正式成立本项目，完整补齐了 `LICENSE`、`THIRD_PARTY_NOTICES.md`、`skills/UPSTREAM_LOCK.json` 上游提交锁文件、跨平台安装脚本、4 项端到端真实子进程冒烟测试（`tests/smoke.test.mjs`），并在本机完成了真机热加载验收。

---

## 二、 研究归档文档导航

| 文件 | 产生阶段 | 核心内容与阅读建议 |
| :--- | :---: | :--- |
| [05-knowledge-and-migration-guide.md](./05-knowledge-and-migration-guide.md) | **Phase 3（推荐首读）** | **面向开发者的知识精解总报告**：带 6 张课程高清放大图、流程图与八大功能 1:1 映射矩阵，10 分钟读懂全貌 |
| [01-ppt-knowledge-analysis.md](./01-ppt-knowledge-analysis.md) | Phase 1 · Agent 1 | 38 页课件逐页锚点索引、DSH 插件/预设界面细节、GIA 六步交付闭环、`list_client_documents` 11 篇官方文档对齐与双端信号节点图拆解 |
| [02-dsh-upstream-reverse-engineering.md](./02-dsh-upstream-reverse-engineering.md) | Phase 1 · Agent 2 | `duduk233` 6 大仓库与 4 个 npm 包源码级逆向：`dsh-plugin` Cordis 装配、`beyond-simulator-mcp` 12 工具、`beyond-simulator-web` 双路由与 WebMCP、`control-guid-sync` 与 `script-sync` 五道安全门禁，以及 DSH 的 8 层系统级封装 |
| [03-antigravity-native-mapping.md](./03-antigravity-native-mapping.md) | Phase 1 · Agent 3 | Antigravity 2.0 Plugin / Sidecar / MCP App / Hooks / Generative UI / Orchestrator 与 `miliastra-toolbox` 及 `.gil`/`.gia`/`.gir` 格式边界协同映射深度审计 |
| [04-final-architecture-blueprint.md](./04-final-architecture-blueprint.md) | Phase 2 · 首席架构师 | 四大底层隐患的交叉核验修正过程与 1,603 行完整可执行蓝图定稿 |
| [scripts/consolidate_ppt.py](./scripts/consolidate_ppt.py) | Phase 0 工具 | 将浏览器子代理提取的 38 页 JSON / 备注 / 来源 / 截图索引整理为结构化 Markdown 语料的原始脚本 |
| [scripts/orchestrate_research.py](./scripts/orchestrate_research.py) | Phase 1–2 编排脚本 | 本次研究实际运行的 Antigravity `run_workflow`（Orchestrator）两阶段四智能体编排源码 |
| [images/](./images/) | 课程参考图集 | 从 [ppt.070077.xyz/beyond-ai](https://ppt.070077.xyz/beyond-ai/index.html) 提取的 6 张关键技术放大参考截图（仅用于教学与研究归档，版权归原作者所有） |

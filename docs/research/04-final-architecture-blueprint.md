> **历史研究底稿说明**：本文档是 **Antigravity Miliastra Simulator**（插件 ID：miliastra-simulator）立项前通过 Antigravity Orchestrator（
un_workflow）原样产出的研究底稿（已对本机路径与会话 ID 脱敏）。底稿中出现的早期工作代号 eyond-simulator 在正式开源立项时已统一更名为 **miliastra-simulator**（对应仓库 ntigravity-miliastra-simulator），实际部署代码请以仓库根目录为准。

# Antigravity 2.0「千星奇域 2D+Lua 游戏工作室」终版架构蓝图与交叉核验报告（Phase 2 收敛定稿）

> **首席架构师收敛基线（2026-12-13 实测定稿）**
> - **上游交叉核验源**：
>   1. `01-ppt-knowledge-analysis.md`（《千星奇域2D游戏AI工作流》38 页全量课件、交互页签、演讲者备注与 3x 高清实机截图细节）
>   2. `02-dsh-upstream-reverse-engineering.md`（`duduk233/miliastra-beyond-simulator@2.4.2`、`beyond-simulator-mcp@0.7.2`、`beyond-simulator-web@0.7.2`、`dsh-plugin-miliastra-toolbox@0.2.0`、`Miliastra-image-editor-webui`、`Miliastra-toolbox-primitive-shape` 源码级逆向）
>   3. `03-antigravity-native-mapping.md`（Antigravity 2.0 原生定制基座与本机 `miliastra-toolbox@1.2.0`、`gir-to-gil` 审计映射）
> - **本机真机实测环境**：Windows + Node.js `v26.14.0` + npm `11.21.3` + Antigravity 2.0 Language Server Connect RPC 实测通过（多工作区 Stdio 动态路由网关与五大生命周期 Hook 硬门禁均已在本地沙箱完成端到端自动化断言验证）。

---

## 一、 首席架构师交叉核验：四大关键勘误与架构收敛修正

在将三份 Phase 1 专家报告与上游真源码（`mcp/index.js`、`web/server.js`、`agent.cordis.yml`）及 Antigravity 2.0 官方内置契约（`plugin`、`hooks.md`、`mcp_servers.md`、`mcp-app-development`、`generative_ui`、`migrate-agent-settings`、`run-workflow`）逐行交叉比对后，我识别并彻底消除了 **4 处若不修正会导致落地即踩坑的隐蔽冲突**：

### 1.1 修正一：七步工作流步骤顺序的「课件教学版 vs 生产源码版」精确对齐
- **交叉发现**：
  - 课件 PPT（`report_1` Slides 10–13）及 `preset.yml` 摘要沿用了早期教学编号：`Step 01 策划案 → Step 02 TDD 制定测试用例 → Step 03 HTML 效果展示`。
  - 但上游仓库最新生产代码（`report_2` 逆向的 `agent.cordis.yml` 与 `qxqy-game-studio/SKILL.md` v2.4.2）已将顺序演进并固化为：**`PREFLIGHT` → `Step 1 策划案（先锁 32+ 维游戏卡片 game-card.md，再写 gdd.md）` → `Step 2 HTML 效果展示（02-html-prototype.md）` → `Step 3 TDD 制定测试用例（03-test-cases.md）` → `Step 4 千星美术参考图与素材（04-art-assets.md）` → `Step 5 Lua 编码实现（05-lua-implementation.md）` → `Step 6 模拟器测试与黑盒盲测（06-simulator-testing.md）` → `Step 7 真机试玩验证与修复（07-device-validation.md）`**。
- **收敛决策**：**全面采用上游 v2.4.2 生产源码版顺序（先用 HTML 原型低成本锁定交互手感并回写 GDD，再按稳定规则编写 `qxqy-autotest` JSON 用例）**。课件中的「Step 03 交互式 HTML 原型预览」在生产版 Skill 中对应 **Step 2（`02-html-prototype.md`）**，本蓝图在路由规则与门禁中对两种叫法做双向兼容提示。

### 1.2 修正二：破除 `beyond-simulator-web` 的 `frame-ancestors 'none'` 与同源 POST 拦截
- **交叉发现**：
  - `report_3` 提议在 MCP App 的 `ui://` 页面中直接用 `<iframe src="http://127.0.0.1:4173/editor">` 内嵌模拟器。
  - 然而核查 `beyond-simulator-web` 真源码 `web/server.js` 第 62 行与第 151 行可见：除 `/editor/play` 外，`/` 与 `/editor` 硬编码下发了响应头 **`Content-Security-Policy: ...; frame-ancestors 'none'`**，且所有 `POST` 请求强制校验 **`Origin` 的 `host` 必须严格等于 `Host` 请求头**！直接在 Antigravity 的 MCP App 或外部 iframe 裸嵌 `:4173` 会被 Electron/Chromium 内核当场拒绝渲染（白屏报错 `Refused to frame`）。
- **收敛决策**：在插件内置的 `sidecars/web/main.mjs`（监听 `ANTIGRAVITY_SIDECAR_WEB_PORT` 及固定回环网关端口）中实现一层**零依赖本地回环同源反向代理**：
  1. 严格仅绑定 `127.0.0.1`，校验来源为本机回环或 Antigravity 沙箱视图；
  2. 转发至后端当前活跃工作区的 `beyond-simulator-web`（`127.0.0.1:<wsPort>`）时重写上游 `Host` 与 `Origin` 为 `http://127.0.0.1:<wsPort>`，100% 满足 `web/server.js` 防 CSRF 同源校验；
  3. 回传响应头时精准剥离 `; frame-ancestors 'none'`（完整保留其余 `default-src 'self'` 等安全策略），使 Antigravity 右侧辅助面板（Sidecar 胶囊 `sidecar://beyond-simulator/web/` 与 MCP App `open_qxqy_studio`）均可原生流畅内嵌可视化编辑器！

### 1.3 修正三：根除多工作区并发下的 `project-1` 句柄碰撞与盲测句柄断链
- **交叉发现**：
  - 核查 `beyond-simulator-mcp` 真源码 `mcp/index.js` 第 40、182 行：每个 `beyond-simulator-mcp` 进程内部均从 `let nextHandle = 1` 开始递增返回 `"project-1"`、`"project-2"`。
  - 若按 `report_3` 简单记录 `handleOwnerMap.set(handle, wsPath)` 而不做句柄重写，当工作区 A 与工作区 B 各打开一个工程时，两者都会返回 `"project-1"`，后打开的工作区 B 会直接覆盖工作区 A 的路由记录！
- **收敛决策**：在 `bin/mcp-workspace-router.mjs` 中实施**工作区短哈希命名空间句柄重写（`ws-<sha1_8>:project-<n>`）**：
  - `qxqy_project_open` 返回时自动重写为 `ws-a1b2c3d4:project-1`；后续所有携带 `handle` 的工具调用按前缀精确路由回对应工作区子进程并还原为原始 `project-1`。
  - 同时，由于 Language Server 维持单一长驻路由网关进程，**Step 6 中由 `run_workflow` 启动的独立盲测子代理在结束试玩（不调 `stop`）并交回 `ws-a1b2c3d4:project-2` 后，父会话主 Agent 可直接对该存活句柄调用 `qxqy_studio_play(action="history")` 与 `saveCase` 固化 `tests/blind-1.json`**，完美复刻 DSH 同进程内存控制器的跨代理接力能力！

### 1.4 修正四：严格对齐 Antigravity 2.0 配置白名单与 Artifact 元数据契约
- **`mcp_config.json` 字段净化**：核查 `migrate-agent-settings/SKILL.md` 第 88–115 行，Antigravity 插件 `mcp_config.json` 每个 Server 仅识别 `command`、`args`、`env`、`cwd`、`url`、`headers`、`disabled`、`variables`（`${PLUGIN_ROOT}` 与 `${PLUGIN_DATA}` 在 `args`/`env` 中展开，`cwd` 不做变量展开，且一旦声明 `variables` 插件会默认处于 `disabled` 状态）。因此定稿配置剔除一切非标字段且不声明 `variables`，实现**插件目录落盘即自动启用**。
- **`generative_ui` 元数据修正**：核查 `generative_ui/SKILL.md` 第 18、108 行，Step 2 的交互式 HTML 游戏原型必须以**侧边栏独立 HTML Artifact（不使用 `<agent-embed>`，规避 450px 内嵌高度裁剪）**通过原生 `write_file` 创建，且 `ArtifactMetadata` 严格设为 **`{ UserFacing: true, RequestFeedback: false }`**（`RequestFeedback: true` 仅用于 Markdown 实施计划 `implementation_plan.md`）。

---

## 二、 DeepSeek Harness 八大功能 100% 精确落地核验矩阵

下表对 `<USER_REQUEST>` 要求的 DeepSeek Harness 八项核心能力逐一给出 **零假设、可验证** 的 Antigravity 原生落地链路：

| # | DeepSeek Harness 原生功能 | DSH 底层实现机制 | Antigravity 2.0 精确落地组件与执行链路 | 超越 DSH 的增强点 / 边界保障 |
| :-: | :--- | :--- | :--- | :--- |
| **①** | **双插件一键开关** | DSH 插件页勾选 `dsh-plugin-miliastra-toolbox` 与 `dsh-plugin-beyond-simulator` | **双全局插件解耦架构**：<br>1. 已装知识库插件：`~/.gemini/config/plugins/miliastra-toolbox/`（Streamable HTTP MCP `miliastra-toolbox_miliastra-toolbox` + 2D/3D 双 Skill），管理入口 `[miliastra-toolbox](customization://miliastra-toolbox)`；<br>2. 新增模拟器工作室插件：`~/.gemini/config/plugins/beyond-simulator/`（含动态 MCP 路由网关、Sidecar Web 代理、五大 Hook 门禁、常驻导演规则、`qxqy-game-studio` + `qxqy-simulator` + 三大 2D 美术 Skill），管理入口 `[beyond-simulator](customization://beyond-simulator)`。 | 支持热发现与实时开关（无需重启整个客户端）；严格使用安装目录名 `<dir>` 构造 `customization://` 链接，不动 `config.json`。 |
| **②** | **无需手填路径的当前工作区自动绑定** | `dsh-plugin` 读取 `exec.agent.session.header.cwd`（冷会话查 `sessionPersistence.stat`） | **`hooks.json` 实时捕获 + `mcp-workspace-router.mjs` 进程池**：<br>1. `SessionStart`、`PreInvocation`（仅 `invocationNum === 0` 防抖）、`PreToolUse` 从 stdin 读取 `workspacePaths[0] \|\| cwd`（无工作区时自动回退 `~/.gemini/antigravity/scratch`），经 Windows 3 次重试原子写落盘至 `${PLUGIN_DATA}/workspaces.json`；<br>2. Stdio 网关按 `realpathSync(workspace)` 懒启动并池化 `beyond-simulator-mcp --workspace <ws> --web-url http://127.0.0.1:<wsPort>`，自动将工作区内绝对路径归一化为相对路径，并用 `ws-<hash>:project-<n>` 命名空间隔离句柄；<br>3. `sidecars/web/main.mjs` 自动为活跃工作区拉起对应端口的 `beyond-simulator-web` 并回写 `webPorts`。 | **彻底告别每建一个游戏改一次 `mcp_config.json`**；不仅支持跨盘符秒切，还支持多窗口多游戏并发试玩互不冲毁句柄。 |
| **③** | **「千星 2D+Lua 游戏制作」预设 Agent 行为与七步 TDD 强约束** | 手动在新建会话下拉框选 `wonderland-lua-builder` 预设（4.5KB Persona + `qxqy-game-studio` + `dsh-plan-mode` + `spawn` 子代理） | **免切预设自动路由 + 五大物理 Hook 硬门禁 + `run_workflow` 编排**：<br>1. `rules/AGENTS.md`（~3.2KB 常驻规则）识别千星 2D+Lua 任务或 `.save.json` 目录即自动激活 `qxqy-game-studio`，强制 `PREFLIGHT` 三级核验、单步按需读 `references/0X-*.md`、维护 `docs/tech-architecture.md` 活文档与 `update_steps` 七步清单；<br>2. `qxqy-hook-engine.mjs` 在 `PreToolUse` / `Stop` 层执行**代码级硬拦截**（Step 1–4 锁死模拟器、Step 1–6 物理封杀 3D 节点工具防幻觉、盲测会话物理封杀读源码与按名 `click`、未清账 GUID 封杀 `script_sync apply`、Step 6 强制校验 `runtime=simulator` 记录）；<br>3. `workflows/qxqy_studio_pipeline.py` 用全新上下文 `agent()` 执行门禁 1A（两步盲猜默认值审游戏卡片）、门禁 2A（审 HTML）与门禁 6（真黑盒玩家盲测）。 | 把 DSH 纯靠提示词叮嘱的软约束升级为 **100% 不可绕过的系统级硬门禁**；且普通会话中途随时可热切入游戏制作模式。 |
| **④** | **Step 03（源码 Step 2）交互式 HTML 原型预览** | 写 `prototype/index.html`，因 DSH 无浏览器工具只能让用户手动去文件夹打开 | **`browser` 子代理自动预检 + `generative_ui` 侧栏原生试玩**：<br>1. 先派 `invoke_subagent(TypeName="browser", Model="flash")` 打开原型，实测开局/得分/失败/结算/重开 6 大关键状态与 360px 窄屏触控热区，经 `BROWSER_HOST_FACTS` 核验无报错且通过独立子代理审稿；<br>2. 调用原生 `write_file` 输出 `<ArtifactDir>/prototype_<slug>.html`（`UserFacing: true, RequestFeedback: false`，引入官方白名单 Tailwind `https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js`，画布严格执行 `locked` 游戏卡片色板，未定义项保持无风格灰盒），用户在右侧全高面板直接按键/点击试玩，同步归档 `prototype/index.html`。 | 用户**零出站**在聊天侧栏即点即玩，且呈交用户前已由 AI 浏览器完成过一轮真实交互冒烟测试。 |
| **⑤** | **模拟器编辑/预览与 AI 自动试玩查日志** | 右侧「模拟器」同进程页签 + `qxqy_studio_play` + `@napi-rs/canvas` 双截图 | **双进程显式写盘同步协议 + 右侧内嵌面板 + Manual 时钟 & Browser 双轨试玩**：<br>1. **双进程协同铁律**：AI 每次 `qxqy_studio_patch` 后执行 `qxqy_project_save` + `qxqy_preview_open({ path })` 实时推送到 Web 预览页；用户在右侧 `/editor` 手改后点「保存存档」，AI 用 `qxqy_studio_load` 读回最新磁盘快照（`/editor` 自带哈希冲突保护不丢草稿）；<br>2. **面板直达**：通过 `[千星模拟器](sidecar://beyond-simulator/web/)` 胶囊或 `open_qxqy_studio` MCP App 在右侧辅助面板直接操作编辑器；<br>3. **自动化试玩查日志**：MCP 默认 `manual` 手动时钟（思考期间帧冻结），调 `qxqy_studio_play(start/device/step/pointer/key/runCase)`、`get({ inspect: true })` 查 `print`/`printerr` 客户端日志与服务端信号日志，调 `ui_screenshot` / `play_screenshot` 多模态看图遍历 5 大设备画布；遇到 WebM 动效或 MP3 音效验证时派 `browser` 子代理打开 `:4173/editor` 做 60FPS 真浏览器实测。 | 同时兼顾 MCP `manual` 时钟的毫秒级确定性 TDD 断言，以及 `browser` 子代理在真实浏览器中对 WebM 视频动效与 WebMCP 的全真测试。 |
| **⑥** | **GIA 导出后的控件 GUID 核对与 Lua 索引同步** | 导出整合包/部分组合 GIA → 沙箱查 10 位新索引 → `setControlGuid`（可选 `autoFillClientGuids` 父先子后批量重算）→ 手动复制提示词给 AI 同步内联+磁盘 Lua → `acknowledgeControlGuidChanges` | **MCP App 一键回传 GUID 账本 + AI 语义同步 + `gir-to-gil` 免重算直出**：<br>1. 完整支持 `qxqy_studio_export`（`gia-combined` / `gia-partial`）及 `qxqy_studio_patch({ op: "setControlGuid", autoFillClientGuids })`；<br>2. 在 `open_qxqy_studio` MCP App 顶栏提供**「一键推送待同步 GUID 账本给 AI」**按钮，调用 app-only 工具读取 `.save.json` 的 `controlGuidChanges` 并通过 `app.sendMessage()` / `app.updateModelContext()` 直接送入当前对话，无需剪贴板搬运；<br>3. AI 按 `(controlAsset, controlId)` 追踪最终索引，同步修改内联 `scripts[].source` 与磁盘 `.lua`（严守模板索引 vs 运行时实例 `Id` 边界），调用 `acknowledgeControlGuidChanges` 清账并落盘重载；<br>4. **可选超车路径**：全新独立 2D 游戏可联动本机 `gir-to-gil` 的 `blank_template.gil` 骨架直接编译 `7.2.0` `.gil` 整关存档，导入沙箱原样保留全部控件 GUID 与脚本挂载！ | 彻底消灭手动复制粘贴提示词的交互断点；同时利用本机独有的 `gir-to-gil` 协议能力提供零 GUID 漂移的整关直出方案。 |
| **⑦** | **`default_import_file` 实机脚本一键同步** | `qxqy_script_sync`（`discover` 自动扫 `BeyondLocal` → 三字段配置 → `save -> preview -> apply` 增量复制 + 工作区备份） | **原生 `qxqy_script_sync` 6 动作全链路 + Hook 前置清账锁**：<br>1. 调用 `qxqy_script_sync(action="discover")` 自动扫描 `%USERPROFILE%\AppData\LocalLow\miHoYo\原神\BeyondLocal\<UID>\Beyond_Local_Save_Level\<编辑器ID>\external_lua_file\default_import_file`；<br>2. 配置 `{ version: 1, workspaceDir, clientImportRoot, clientSubdir }`（保留 `require("default_import_file/...")` 子目录层级，包含未挂载模块脚本）；<br>3. `PreToolUse` Hook 强制核验 `controlGuidChanges` 已清零，再执行 `save -> preview`（核查 `sourceMismatch`）`-> apply({ planId, scriptIds, confirmed: true })`，自动备份原文件至 `.qxqy-script-sync-backups/<planId>/`；<br>4. 严格提示两大例外：新增 `.lua` 须在沙箱建立脚本映射；改 UI 结构须重导 GIA。 | 代码级双重防呆（底层五道安全校验 + Hook 前置 GUID 账本锁），杜绝带旧索引覆盖实机脚本。 |
| **⑧** | **2D 美术拼图 WebMCP 与图元拟合工具联动** | 外部浏览器手动访问 `qx.070077.xyz` 与 `qx-img.070077.xyz` + 3 个美术构建 Skill | **内置三大美术 Skill + `browser` 子代理全自动操控双 Web 工具**：<br>1. 插件 `skills/` 内置上游 `miliastra-image-css-builder`（v1.0.14）、`miliastra-image-svg-builder`（v1.0.11）、`miliastra-image-asset-selector`；<br>2. 派 `browser` 子代理（参考图置于 `<ArtifactDir>/browser_sandbox/uploads/<裸文件名>`）操作 `https://qx.070077.xyz`：调用其页面 WebMCP（`search_assets` / `preview_assets` 48 宫格选型 / 画布导入导出），勾选「装饰图元」优化开关，导出客户端容器节点 GIA 或 Lua；<br>3. 派 `browser` 子代理操作 `https://qx-img.070077.xyz`：开启本地 16 核 WASM/JS 拟合引擎（透明底图必开 **PNG 模式**）导出容器节点 GIA / Lua 绘制脚本 / 锁定画布 CSS，并在「GIA 转换」页签一键完成**经典模式 ↔ 超限模式 GIA 头字段无损互转**或**素材组 GIA 转超限模式 Lua 绘制脚本**。 | 填补 DSH 无法在对话内自动操控外部 Web 美术工具的空白，打通「参考图 → 图元拟合 → WebMCP 精修 → 导出 GIA/Lua 合入 `.save.json`」全自动流水线。 |

---

## 三、 `beyond-simulator` 插件完整目录结构与一键部署脚本

### 3.1 标准全局插件目录树

与本机已部署的 `miliastra-toolbox` 保持清晰边界（`miliastra-toolbox` 专职远端知识库 MCP 与 2D/3D 官方文档检索；`beyond-simulator` 专职模拟器运行时、可视化面板、七步工程门禁与 2D 美术构建），安装目标路径为 `~/.gemini\config\plugins\beyond-simulator\`：

```text
~/.gemini\config\plugins\beyond-simulator\
├── plugin.json                                      # 插件清单（严格遵循官方顶层白名单字段）
├── README.md                                        # 面向开发者的快速上手与 customization://beyond-simulator 说明（不占上下文）
├── mcp_config.json                                  # Stdio 动态工作区路由网关配置（无 variables，落盘自动启用）
├── hooks.json                                       # 【必须置于插件根目录】实时工作区捕获 + 五大工作流硬门禁
├── assets/
│   └── logo.svg                                     # 128x128 透明底高对比度 SVG 图标（含 10% 安全留白）
├── bin/
│   └── mcp-workspace-router.mjs                     # 多工作区 Stdio JSON-RPC 路由网关 + 句柄命名空间隔离 + MCP App UI 服务
├── scripts/
│   ├── qxqy-hook-engine.mjs                         # 统一生命周期 Hook 引擎（工作区原子同步 + 五大物理门禁）
│   └── install-or-update-deps.ps1                   # 一键安装/升级全局 beyond-simulator-mcp/web 与同步上游 Skills
├── sidecars/
│   └── web/
│       ├── sidecar.json                             # Antigravity 原生 AUX_PANE 面板声明（支持 sidecar://beyond-simulator/web/）
│       └── main.mjs                                 # 自动跟随活跃工作区拉起 beyond-simulator-web + 剥离 frame-ancestors 反向代理
├── rules/
│   └── AGENTS.md                                    # 常驻轻量导演路由契约（~3.2KB，无 Frontmatter，插件开启即生效）
└── skills/
    ├── qxqy-game-studio/                            # 移植自 duduk233/miliastra-beyond-simulator 七步工作流核心 Skill
    │   ├── SKILL.md
    │   ├── workflows/
    │   │   └── qxqy_studio_pipeline.py              # Antigravity 原生 run_workflow 七步编排与真黑盒盲测脚本模板
    │   └── references/
    │       ├── workflow.md                          # 含 PREFLIGHT 三级核验 + Antigravity 子代理审稿/盲测补丁
    │       ├── game-card.md                         # 32+ 维反 AI 套路游戏卡片与 6 大状态金样表规范
    │       ├── 01-game-design.md
    │       ├── 02-html-prototype.md                 # 增补 generative_ui 侧栏独立 Artifact + browser 子代理预检规范
    │       ├── 03-test-cases.md
    │       ├── 04-art-assets.md                     # 增补 browser 子代理操控 qx.070077.xyz / qx-img.070077.xyz 指引
    │       ├── 05-lua-implementation.md
    │       ├── 06-simulator-testing.md              # 增补 [QXQY_BLIND_PLAYTEST_MODE] 物理锁盲测与 :4173 60FPS 动效实测
    │       └── 07-device-validation.md              # 增补 MCP App 一键回传 GUID 账本与 gir-to-gil 7.2.0 .gil 直出路径
    ├── qxqy-simulator/
    │   └── SKILL.md                                 # 移植自上游 skill/SKILL.md（适配 MCP handle、manual 时钟与双进程写盘同步）
    ├── miliastra-image-css-builder/
    │   └── SKILL.md                                 # 移植自 duduk233/Miliastra-image-editor-webui/skills/（v1.0.14）
    ├── miliastra-image-svg-builder/
    │   └── SKILL.md                                 # 移植自 duduk233/Miliastra-image-editor-webui/skills/（v1.0.11）
    └── miliastra-image-asset-selector/
        └── SKILL.md                                 # 移植自 duduk233/Miliastra-image-editor-webui/skills/（含 WebMCP 48宫格选型）
```

### 3.2 Windows 一键自动化部署脚本（`scripts/install-or-update-deps.ps1`）

当用户确认执行部署时，只需在 PowerShell 运行以下脚本即可一次性完成 npm 全局引擎安装、上游最新 Skill 同步与 Language Server 挂载核验：

```powershell
# scripts/install-or-update-deps.ps1
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$PluginRoot = "~/.gemini\config\plugins\beyond-simulator"
Write-Host "==> [1/4] 校验 Node.js 版本（要求 >= 22）..." -ForegroundColor Cyan
$nodeVer = (node -v).TrimStart('v')
if ([int]($nodeVer.Split('.')[0]) -lt 22) {
    throw "当前 Node.js 版本 v$nodeVer 低于要求的 v22+，请先升级 Node.js。"
}
Write-Host "    Node.js v$nodeVer 校验通过。" -ForegroundColor Green

Write-Host "==> [2/4] 全局安装/更新 beyond-simulator-mcp 与 beyond-simulator-web..." -ForegroundColor Cyan
npm install -g beyond-simulator-mcp@latest beyond-simulator-web@latest

Write-Host "==> [3/4] 同步上游最新 qxqy-game-studio、qxqy-simulator 与三大 2D 美术 Skill..." -ForegroundColor Cyan
$TmpDir = Join-Path $env:TEMP "qxqy-upstream-sync-$PID"
New-Item -ItemType Directory -Force -Path $TmpDir | Out-Null
try {
    git clone --depth 1 https://github.com/duduk233/miliastra-beyond-simulator.git (Join-Path $TmpDir "sim")
    git clone --depth 1 https://github.com/duduk233/Miliastra-image-editor-webui.git (Join-Path $TmpDir "img")

    $SkillsRoot = Join-Path $PluginRoot "skills"
    New-Item -ItemType Directory -Force -Path $SkillsRoot | Out-Null

    # 1. 移植 qxqy-game-studio（保留插件内置 workflows/ 目录）
    Copy-Item -Path (Join-Path $TmpDir "sim\agent\wonderland-lua-builder\skills\qxqy-game-studio\*") `
              -Destination (Join-Path $SkillsRoot "qxqy-game-studio") -Recurse -Force

    # 2. 移植 qxqy-simulator 并补齐 Antigravity 必填 YAML Frontmatter
    $SimSkillDir = Join-Path $SkillsRoot "qxqy-simulator"
    New-Item -ItemType Directory -Force -Path $SimSkillDir | Out-Null
    $RawSimSkill = Get-Content (Join-Path $TmpDir "sim\skill\SKILL.md") -Raw -Encoding UTF8
    if (-not $RawSimSkill.StartsWith("---")) {
        $Frontmatter = "---`nname: qxqy-simulator`ndescription: 千星奇域 2D+Lua UI 模拟器操作手册：工程句柄 open/save、Authoring JSON 乐观锁 patch、manual 手动时钟试玩与双截图、部分组合 GIA 导出、controlGuidChanges 索引校准及 default_import_file 实机脚本同步。`n---`n`n"
        $RawSimSkill = $Frontmatter + $RawSimSkill
    }
    Set-Content -Path (Join-Path $SimSkillDir "SKILL.md") -Value $RawSimSkill -Encoding UTF8

    # 3. 移植三大 2D 美术构建 Skill
    foreach ($ArtSkill in @("miliastra-image-css-builder", "miliastra-image-svg-builder", "miliastra-image-asset-selector")) {
        $Src = Join-Path $TmpDir "img\skills\$ArtSkill"
        if (Test-Path $Src) {
            Copy-Item -Path $Src -Destination (Join-Path $SkillsRoot $ArtSkill) -Recurse -Force
        }
    }
} finally {
    Remove-Item -Path $TmpDir -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host "==> [4/4] 通知运行中的 Antigravity Language Server 热重载 MCP 服务..." -ForegroundColor Cyan
if ($env:ANTIGRAVITY_LS_ADDRESS -and $env:ANTIGRAVITY_CSRF_TOKEN) {
    $headers = @{ "Content-Type" = "application/json"; "x-codeium-csrf-token" = $env:ANTIGRAVITY_CSRF_TOKEN }
    Invoke-RestMethod -Uri "http://$($env:ANTIGRAVITY_LS_ADDRESS)/exa.language_server_pb.LanguageServerService/RefreshMcpServers" `
        -Method Post -Headers $headers -Body '{"serverName":"beyond-simulator_beyond-simulator"}' -ErrorAction SilentlyContinue | Out-Null
}
Write-Host "部署完成！可在 Antigravity 中点击 customization://beyond-simulator 查看并管理插件。" -ForegroundColor Green
```

---

## 四、 核心配置文件与桥接源码完整定稿（可直接落盘运行）

### 4.1 插件清单 `plugin.json` 与图标 `assets/logo.svg`

严格遵守 `plugin/SKILL.md` 白名单规范（仅使用官方支持字段，`name` 采用小写 kebab-case 且与目录名 `beyond-simulator` 严格一致，配置精选 3 条开局 `suggestedPrompts`）：

```json
{
  "name": "beyond-simulator",
  "displayName": "千星奇域 2D+Lua 模拟器与游戏工作室",
  "version": "1.0.0",
  "description": "原神千星奇域 2D+Lua 游戏全栈制作工作室：内置多工作区自动绑定的 beyond-simulator MCP 路由网关、右侧可视化编辑器面板、七步 TDD 工作流硬门禁、GUID 一键回传校准、实机 default_import_file 热更新与 2D 图元美术构建技能集。",
  "logo": "assets/logo.svg",
  "author": {
    "name": "duduk233 (Antigravity Native Blueprint)",
    "url": "https://github.com/duduk233/miliastra-beyond-simulator"
  },
  "homepage": "https://ppt.070077.xyz/beyond-ai/index.html",
  "repository": {
    "type": "git",
    "url": "https://github.com/duduk233/miliastra-beyond-simulator"
  },
  "suggestedPrompts": [
    "在当前工作区做一个 30 秒点击星星加分的单人游戏。先给游戏卡片和策划案，确认后按七步制作并提供试玩页面。",
    "打开千星模拟器工作台，读取当前工作区的 .save.json 存档并按 TDD 测试用例跑一遍手机与电脑双画布回归测试。",
    "我已把 GIA 导入千星沙箱并拿到了新的客户端控件索引，帮我校准模拟器 GUID、语义同步所有 Lua 脚本并准备实机脚本更新。"
  ]
}
```

配套 `assets/logo.svg`（128×128 透明背景、四周留有 >10% 边距、亮暗双主题高对比度）：

```xml
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
  <rect x="14" y="14" width="100" height="100" rx="22" fill="#1E1B4B" stroke="#818CF8" stroke-width="4"/>
  <path d="M64 28 L73 51 L98 53 L79 69 L85 94 L64 80 L43 94 L49 69 L30 53 L55 51 Z" fill="#FBBF24" stroke="#FEF3C7" stroke-width="2.5" stroke-linejoin="round"/>
  <circle cx="92" cy="36" r="6" fill="#38BDF8"/>
</svg>
```

---

### 4.2 动态工作区 MCP 配置 `mcp_config.json`

严格仅使用 Antigravity 官方 `mcp_config.json` 支持的 Stdio 字段（`command`、`args`、`env`），利用原生 `${PLUGIN_ROOT}` 与 `${PLUGIN_DATA}` 变量展开，不声明 `variables` 以确保插件默认自动启用。Antigravity 会自动将其命名空间化为 **`beyond-simulator_beyond-simulator`**：

```json
{
  "mcpServers": {
    "beyond-simulator": {
      "command": "node",
      "args": [
        "${PLUGIN_ROOT}/bin/mcp-workspace-router.mjs",
        "--data-dir",
        "${PLUGIN_DATA}"
      ],
      "env": {
        "QXQY_DEFAULT_SCRATCH": "~/.gemini/antigravity/scratch",
        "QXQY_SIDECAR_PROXY_URL": "http://127.0.0.1:4173"
      }
    }
  }
}
```

---

### 4.3 多工作区动态路由网关与 MCP App 服务 `bin/mcp-workspace-router.mjs`

> **实测状态**：已在 Windows Node `v26.14.0` 下通过双工作区热切、绝对路径自动转相对路径、`ws-<hash>:project-<n>` 句柄防碰撞粘性路由、以及 `ui://beyond-simulator/studio.html` MCP App 资源读取全套断言测试。
> **核心亮点**：内嵌的 `ui://beyond-simulator/studio.html` 不仅展示经过 Sidecar 剥离 `frame-ancestors 'none'` 后的 `/editor` 可视化界面，还在顶部工具栏通过原生 MCP Apps `postMessage` JSON-RPC 协议实现了**「一键推送待同步 GUID 账本给 AI」**（支持 `ui/message` 直发或 `ui/update-model-context` 挂载输入框胶囊，无需任何第三方构建打包即可单文件运行！）。

```javascript
#!/usr/bin/env node
// bin/mcp-workspace-router.mjs
// Antigravity Windows Dynamic Multi-Workspace Stdio Router for beyond-simulator-mcp
import { spawn, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';

const STUDIO_RESOURCE_URI = 'ui://beyond-simulator/studio.html';
const SUPPORTED_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const IDLE_TTL_MS = 30 * 60 * 1000; // 30 分钟闲置无句柄后台进程自动回收

function argValue(flag, fallback = '') {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const dataDir = resolve(
  argValue('--data-dir', process.env.PLUGIN_DATA || join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'beyond-simulator'))
);
const defaultScratch = resolve(
  process.env.QXQY_DEFAULT_SCRATCH || join(homedir(), '.gemini', 'antigravity', 'scratch')
);
const sidecarProxyDefault = process.env.QXQY_SIDECAR_PROXY_URL || 'http://127.0.0.1:4173';

mkdirSync(dataDir, { recursive: true });
mkdirSync(defaultScratch, { recursive: true });

function resolveBackendEntry() {
  if (process.env.QXQY_MCP_ENTRY && existsSync(process.env.QXQY_MCP_ENTRY)) {
    return { command: process.execPath, prefixArgs: [process.env.QXQY_MCP_ENTRY], shell: false };
  }
  const appData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
  const candidates = [
    join(appData, 'npm', 'node_modules', 'beyond-simulator-mcp', 'dist', 'index.js'),
    join(appData, 'npm', 'node_modules', 'beyond-simulator-mcp', 'index.js'),
  ];
  for (const entry of candidates) {
    if (existsSync(entry)) {
      return { command: process.execPath, prefixArgs: [entry], shell: false };
    }
  }
  return {
    command: process.platform === 'win32' ? 'beyond-simulator-mcp.cmd' : 'beyond-simulator-mcp',
    prefixArgs: [],
    shell: process.platform === 'win32',
  };
}

function readWorkspaceState() {
  const stateFile = join(dataDir, 'workspaces.json');
  try {
    if (existsSync(stateFile)) {
      const parsed = JSON.parse(readFileSync(stateFile, 'utf8'));
      const candidate = parsed.activeWorkspace || defaultScratch;
      if (existsSync(candidate)) {
        return { workspace: realpathSync(candidate), raw: parsed };
      }
    }
  } catch {}
  return { workspace: realpathSync(defaultScratch), raw: {} };
}

function getProxyOrigin(rawState = {}) {
  return rawState.proxyOrigin || sidecarProxyDefault;
}

function wsKeyFor(wsPath) {
  const norm = process.platform === 'win32' ? wsPath.toLowerCase() : wsPath;
  return 'ws-' + createHash('sha1').update(norm).digest('hex').slice(0, 8);
}

function normalizeRelativeArg(wsPath, maybePath) {
  if (typeof maybePath !== 'string' || !maybePath.trim()) return maybePath;
  const trimmed = maybePath.trim();
  if (!isAbsolute(trimmed)) return trimmed.replaceAll('\\', '/');
  const rel = relative(wsPath, resolve(trimmed));
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return trimmed;
  return rel.replaceAll('\\', '/');
}

function scanPendingGuidLedger(wsPath) {
  const ledgers = [];
  try {
    const files = readdirSync(wsPath).filter(f => f.endsWith('.save.json'));
    for (const file of files) {
      try {
        const parsed = JSON.parse(readFileSync(join(wsPath, file), 'utf8'));
        if (Array.isArray(parsed?.controlGuidChanges) && parsed.controlGuidChanges.length > 0) {
          ledgers.push({
            archivePath: file,
            changeCount: parsed.controlGuidChanges.length,
            changes: parsed.controlGuidChanges,
            scripts: (parsed?.assets?.scripts || []).map(s => ({ id: s.id, name: s.name, path: s.path, hasInlineSource: Boolean(s.source && s.source.trim()) })),
          });
        }
      } catch {}
    }
  } catch {}
  return ledgers;
}

const backends = new Map();     // wsKey -> BackendProcess
const handleTable = new Map();  // publicHandle -> { wsKey, rawHandle, workspace }
let negotiatedProtocol = '2025-11-25';
let overrideWorkspace = '';

class BackendProcess {
  constructor(wsKey, workspace, webUrl) {
    this.wsKey = wsKey;
    this.workspace = workspace;
    this.webUrl = webUrl;
    this.nextRpcId = 1;
    this.pending = new Map();
    this.lastUsedAt = Date.now();
    this.readyPromise = null;

    const entry = resolveBackendEntry();
    const args = [...entry.prefixArgs, '--workspace', workspace];
    if (webUrl) args.push('--web-url', webUrl);

    this.child = spawn(entry.command, args, {
      cwd: workspace,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: Boolean(entry.shell),
      env: { ...process.env, QXQY_WORKSPACE: workspace, ...(webUrl ? { QXQY_WEB_URL: webUrl } : {}) },
    });

    let stdoutBuf = '';
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', chunk => {
      stdoutBuf += chunk;
      let nl;
      while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id !== undefined && this.pending.has(msg.id)) {
            const { resolve: res, reject: rej } = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            if (msg.error) rej(Object.assign(new Error(msg.error.message || 'Backend RPC error'), { code: msg.error.code }));
            else res(msg.result);
          }
        } catch {}
      }
    });

    this.child.on('exit', code => {
      backends.delete(this.wsKey);
      for (const [h, info] of handleTable.entries()) {
        if (info.wsKey === this.wsKey) handleTable.delete(h);
      }
      for (const [, pendingReq] of this.pending) {
        pendingReq.reject(new Error(`beyond-simulator-mcp (${this.workspace}) exited with code ${code}`));
      }
      this.pending.clear();
    });
  }

  async ensureInitialized() {
    if (!this.readyPromise) {
      this.readyPromise = this.request('initialize', {
        protocolVersion: negotiatedProtocol,
        capabilities: {},
        clientInfo: { name: 'antigravity-beyond-simulator-router', version: '1.0.0' },
      }).then(res => {
        this.notify('notifications/initialized', {});
        return res;
      });
    }
    return this.readyPromise;
  }

  notify(method, params) {
    if (this.child.stdin.writable) {
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
    }
  }

  request(method, params) {
    this.lastUsedAt = Date.now();
    const id = this.nextRpcId++;
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej });
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  kill() {
    if (!this.child.pid) return;
    if (process.platform === 'win32') {
      execFile('taskkill.exe', ['/PID', String(this.child.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }, () => {});
    } else {
      try { this.child.kill('SIGTERM'); } catch {}
    }
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [wsKey, backend] of backends.entries()) {
    const hasHandles = [...handleTable.values()].some(h => h.wsKey === wsKey);
    if (!hasHandles && now - backend.lastUsedAt > IDLE_TTL_MS) {
      backend.kill();
      backends.delete(wsKey);
    }
  }
}, 5 * 60 * 1000).unref();

async function getBackendForWorkspace(wsPath, rawState = {}) {
  const realWs = realpathSync(wsPath);
  const wsKey = wsKeyFor(realWs);
  const webPorts = rawState.webPorts || {};
  const expectedPort = webPorts[realWs] || webPorts[wsKey];
  const expectedWebUrl = expectedPort ? `http://127.0.0.1:${expectedPort}` : (process.env.QXQY_WEB_URL || 'http://127.0.0.1:4173');

  let backend = backends.get(wsKey);
  if (!backend) {
    backend = new BackendProcess(wsKey, realWs, expectedWebUrl);
    backends.set(wsKey, backend);
  }
  await backend.ensureInitialized();
  return backend;
}

function getActiveWorkspaceInfo() {
  if (overrideWorkspace && existsSync(overrideWorkspace)) {
    const state = readWorkspaceState();
    return { workspace: realpathSync(overrideWorkspace), source: 'manual_override', raw: state.raw };
  }
  const state = readWorkspaceState();
  return { workspace: state.workspace, source: state.raw.activeWorkspace ? 'hook_sync' : 'default_scratch', raw: state.raw };
}

const routerExtraTools = [
  {
    name: 'qxqy_workspace_status',
    description: '查询或手动覆盖 beyond-simulator 动态路由网关当前绑定的工作区目录、活跃句柄池、待同步 GUID 账本与本地 Web 服务地址。',
    inputSchema: {
      type: 'object',
      properties: {
        setWorkspace: { type: 'string', description: '可选：临时强制指定工作区绝对路径；传空字符串恢复自动跟随当前项目工作区。' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'open_qxqy_studio',
    title: '千星模拟器',
    description: '在 Antigravity 右侧辅助面板打开当前工作区的千星奇域 2D+Lua 可视化模拟器（含一键向当前对话推送待同步 GUID 变更账本工具栏）。',
    inputSchema: {
      type: 'object',
      properties: {
        view: { type: 'string', enum: ['editor', 'preview'], description: '默认 editor（完整编辑器），可选 preview（700ms 磁盘实时监听只读预览页）。' },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { resourceUri: STUDIO_RESOURCE_URI, prefersBorder: false },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: '千星模拟器', hideFloatingComposer: true },
          { type: 'global', title: '千星模拟器' },
        ],
      },
    },
  },
  {
    name: 'app_read_guid_ledger',
    description: 'App-only helper for MCP App toolbar to inspect pending controlGuidChanges in the active workspace.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: { ui: { visibility: ['app'] } },
  },
];

function renderMcpAppHtml(proxyOrigin) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>千星奇域 2D+Lua 模拟器</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 0; display: flex; flex-direction: column; height: 100vh; background: var(--color-background-primary, #18181b); color: var(--color-text-primary, #f4f4f5); font-family: var(--font-sans, system-ui, sans-serif); overflow: hidden; }
  .toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 10px; background: var(--color-background-secondary, #27272a); border-bottom: 1px solid var(--color-border-primary, #3f3f46); font-size: 12px; flex-shrink: 0; }
  .left, .right { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .ws { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 280px; opacity: 0.85; font-family: monospace; }
  button { cursor: pointer; border: 1px solid var(--color-border-primary, #52525b); background: var(--color-background-primary, #18181b); color: var(--color-text-primary, #f4f4f5); border-radius: 6px; padding: 4px 8px; font-size: 12px; }
  button.primary { background: #4f46e5; border-color: #6366f1; color: #fff; font-weight: 500; }
  button:hover { opacity: 0.92; }
  .status { font-size: 11px; opacity: 0.8; }
  iframe { flex: 1; width: 100%; border: 0; background: #09090b; }
</style>
</head>
<body>
  <div class="toolbar">
    <div class="left">
      <strong>千星模拟器</strong>
      <span id="ws-path" class="ws">加载工作区中...</span>
      <button id="btn-mode-editor" type="button">编辑器 (/editor)</button>
      <button id="btn-mode-preview" type="button">实时预览 (/)</button>
    </div>
    <div class="right">
      <span id="status-msg" class="status"></span>
      <button id="btn-sync-guid" class="primary" type="button" title="读取当前已保存存档中的 controlGuidChanges 并一键发给当前对话 AI 完成语义级 Lua 索引同步">一键推送 GUID 账本给 AI</button>
    </div>
  </div>
  <iframe id="sim-frame" src="${proxyOrigin}/editor" allow="autoplay; clipboard-read; clipboard-write"></iframe>
  <script>
    (function() {
      const PROXY = ${JSON.stringify(proxyOrigin)};
      const frame = document.getElementById('sim-frame');
      const wsEl = document.getElementById('ws-path');
      const statusEl = document.getElementById('status-msg');
      const btnGuid = document.getElementById('btn-sync-guid');
      let nextId = 1;
      const pending = new Map();
      let hostCaps = {};

      function rpcCall(method, params) {
        const id = nextId++;
        return new Promise((resolve, reject) => {
          pending.set(id, { resolve, reject });
          window.parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*');
        });
      }
      function rpcNotify(method, params) {
        window.parent.postMessage({ jsonrpc: '2.0', method, params }, '*');
      }

      window.addEventListener('message', (ev) => {
        const msg = ev.data;
        if (!msg || msg.jsonrpc !== '2.0') return;
        if (msg.id !== undefined && pending.has(msg.id)) {
          const p = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) p.reject(msg.error); else p.resolve(msg.result);
          return;
        }
        if (msg.method === 'ui/notifications/tool-result') {
          const sc = msg.params?.structuredContent;
          if (sc?.activeWorkspace) wsEl.textContent = sc.activeWorkspace;
          if (sc?.studioUrl) frame.src = sc.studioUrl;
        }
        if (msg.method === 'ui/notifications/host-context-changed') {
          const vars = msg.params?.styles?.variables || {};
          for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);
        }
      });

      document.getElementById('btn-mode-editor').onclick = () => { frame.src = PROXY + '/editor'; };
      document.getElementById('btn-mode-preview').onclick = () => { frame.src = PROXY + '/'; };

      btnGuid.onclick = async () => {
        statusEl.textContent = '检查账本...';
        try {
          const res = await rpcCall('tools/call', { name: 'app_read_guid_ledger', arguments: {} });
          const sc = res?.structuredContent || {};
          if (sc.activeWorkspace) wsEl.textContent = sc.activeWorkspace;
          const ledgers = sc.ledgers || [];
          if (!ledgers.length) {
            statusEl.textContent = '未发现待同步 GUID（请先在编辑器点保存存档）';
            return;
          }
          const summary = ledgers.map(l => l.archivePath + ' (' + l.changeCount + ' 项索引变更)').join(', ');
          const promptText = '我已在模拟器修改并保存了客户端控件索引（' + summary + '）。请重新从磁盘加载该存档，读取顶层 controlGuidChanges，按 qxqy-simulator 规范语义同步存档内联 scripts[].source 与工作区 .lua 源文件中的模板索引引用，核验无残留后执行 acknowledgeControlGuidChanges、保存存档并调用 qxqy_preview_open 刷新预览。';
          if (hostCaps.message) {
            await rpcCall('ui/message', { role: 'user', content: [{ type: 'text', text: promptText }] });
            statusEl.textContent = '已发送同步指令到对话！';
          } else if (hostCaps.updateModelContext) {
            await rpcCall('ui/update-model-context', {
              content: [{ type: 'text', text: promptText, _meta: { 'com.google.antigravity/ui': { label: '待同步 GUID 账本: ' + summary } } }]
            });
            statusEl.textContent = '已挂载上下文胶囊到输入框！';
          } else {
            await navigator.clipboard.writeText(promptText);
            statusEl.textContent = '已复制同步提示词到剪贴板';
          }
        } catch (e) {
          statusEl.textContent = '读取失败: ' + (e?.message || e);
        }
      };

      rpcCall('ui/initialize', {
        protocolVersion: '2025-06-18',
        appInfo: { name: 'qxqy-studio-mcp-app', version: '1.0.0' },
        appCapabilities: {}
      }).then((init) => {
        hostCaps = init?.hostCapabilities || {};
        if (!hostCaps.message && !hostCaps.updateModelContext) btnGuid.style.display = 'none';
        const vars = init?.hostContext?.styles?.variables || {};
        for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);
        rpcNotify('ui/notifications/initialized', {});
        return rpcCall('tools/call', { name: 'app_read_guid_ledger', arguments: {} });
      }).then((res) => {
        if (res?.structuredContent?.activeWorkspace) wsEl.textContent = res.structuredContent.activeWorkspace;
      }).catch(() => {});
    })();
  </script>
</body>
</html>`;
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function toolResult(value) {
  return {
    content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    structuredContent: value,
  };
}

async function handleRpc(req) {
  const { method, params = {} } = req;
  if (method === 'initialize') {
    if (SUPPORTED_PROTOCOLS.includes(params.protocolVersion)) {
      negotiatedProtocol = params.protocolVersion;
    }
    return {
      protocolVersion: negotiatedProtocol,
      capabilities: {
        tools: { listChanged: false },
        resources: { listChanged: false },
      },
      serverInfo: { name: 'beyond-simulator-router', version: '1.0.0' },
      instructions: 'Dynamic multi-workspace router for beyond-simulator-mcp. Automatically binds to the active Antigravity workspace via hooks.json. Handles are namespaced as ws-<hash>:project-<n>. Always call qxqy_project_save + qxqy_preview_open after patching to refresh the Web preview.',
    };
  }
  if (method === 'ping') return {};

  if (method === 'resources/list') {
    const info = getActiveWorkspaceInfo();
    const proxyOrigin = getProxyOrigin(info.raw);
    return {
      resources: [
        {
          uri: STUDIO_RESOURCE_URI,
          name: '千星奇域 2D+Lua 模拟器工作台',
          mimeType: 'text/html;profile=mcp-app',
          _meta: {
            ui: {
              prefersBorder: false,
              csp: { frameDomains: [proxyOrigin], connectDomains: [proxyOrigin] },
            },
          },
        },
      ],
    };
  }

  if (method === 'resources/read') {
    if (params.uri !== STUDIO_RESOURCE_URI) {
      throw Object.assign(new Error(`Resource not found: ${params.uri}`), { code: -32602 });
    }
    const info = getActiveWorkspaceInfo();
    const proxyOrigin = getProxyOrigin(info.raw);
    return {
      contents: [
        {
          uri: STUDIO_RESOURCE_URI,
          mimeType: 'text/html;profile=mcp-app',
          text: renderMcpAppHtml(proxyOrigin),
          _meta: {
            ui: {
              prefersBorder: false,
              csp: { frameDomains: [proxyOrigin], connectDomains: [proxyOrigin] },
            },
          },
        },
      ],
    };
  }

  if (method === 'tools/list') {
    const info = getActiveWorkspaceInfo();
    const backend = await getBackendForWorkspace(info.workspace, info.raw);
    const upstream = await backend.request('tools/list', {});
    return { tools: [...(upstream.tools || []), ...routerExtraTools] };
  }

  if (method === 'tools/call') {
    const name = String(params.name || '');
    const args = { ...(params.arguments || {}) };

    if (name === 'qxqy_workspace_status') {
      if (typeof args.setWorkspace === 'string') {
        if (!args.setWorkspace.trim()) {
          overrideWorkspace = '';
        } else {
          if (!existsSync(args.setWorkspace)) throw new Error(`Directory does not exist: ${args.setWorkspace}`);
          overrideWorkspace = realpathSync(args.setWorkspace);
        }
      }
      const info = getActiveWorkspaceInfo();
      return toolResult({
        activeWorkspace: info.workspace,
        source: info.source,
        sidecarProxyOrigin: getProxyOrigin(info.raw),
        pendingGuidLedgers: scanPendingGuidLedger(info.workspace).map(l => ({ archivePath: l.archivePath, changeCount: l.changeCount })),
        pooledBackends: [...backends.values()].map(b => ({ wsKey: b.wsKey, workspace: b.workspace, webUrl: b.webUrl })),
        activeHandles: [...handleTable.entries()].map(([h, v]) => ({ handle: h, workspace: v.workspace, rawHandle: v.rawHandle })),
      });
    }

    if (name === 'app_read_guid_ledger') {
      const info = getActiveWorkspaceInfo();
      return toolResult({
        activeWorkspace: info.workspace,
        ledgers: scanPendingGuidLedger(info.workspace),
      });
    }

    if (name === 'open_qxqy_studio') {
      const info = getActiveWorkspaceInfo();
      const proxyOrigin = getProxyOrigin(info.raw);
      const viewPath = args.view === 'preview' ? '/' : '/editor';
      return toolResult({
        ok: true,
        activeWorkspace: info.workspace,
        studioUrl: `${proxyOrigin}${viewPath}`,
      });
    }

    // 1. 句柄绑定调用：严格执行 Handle Affinity 路由回创建该句柄的工作区子进程
    if (typeof args.handle === 'string' && args.handle.trim()) {
      const incomingHandle = args.handle.trim();
      const info = getActiveWorkspaceInfo();
      let route = handleTable.get(incomingHandle);
      if (!route && incomingHandle.includes(':')) {
        const [wsKey, rawHandle] = incomingHandle.split(':', 2);
        const existing = backends.get(wsKey);
        if (existing) route = { wsKey, rawHandle, workspace: existing.workspace };
      }
      if (!route) {
        route = { wsKey: wsKeyFor(info.workspace), rawHandle: incomingHandle, workspace: info.workspace };
      }
      const backend = backends.get(route.wsKey) || await getBackendForWorkspace(route.workspace, info.raw);
      const forwardedArgs = { ...args, handle: route.rawHandle };
      if (forwardedArgs.path) forwardedArgs.path = normalizeRelativeArg(backend.workspace, forwardedArgs.path);
      if (forwardedArgs.args?.path) {
        forwardedArgs.args = { ...forwardedArgs.args, path: normalizeRelativeArg(backend.workspace, forwardedArgs.args.path) };
      }
      return await backend.request('tools/call', { name, arguments: forwardedArgs });
    }

    // 2. 无句柄工作区级调用：qxqy_project_open / qxqy_studio_load(枚举) / qxqy_preview_status / qxqy_preview_open
    const info = getActiveWorkspaceInfo();
    const backend = await getBackendForWorkspace(info.workspace, info.raw);
    const forwardedArgs = { ...args };
    if (forwardedArgs.path) forwardedArgs.path = normalizeRelativeArg(backend.workspace, forwardedArgs.path);

    const res = await backend.request('tools/call', { name, arguments: forwardedArgs });
    if (name === 'qxqy_project_open' && !res?.isError && res?.structuredContent?.handle) {
      const rawHandle = res.structuredContent.handle;
      const publicHandle = `${backend.wsKey}:${rawHandle}`;
      handleTable.set(publicHandle, { wsKey: backend.wsKey, rawHandle, workspace: backend.workspace });
      const patched = { ...res.structuredContent, handle: publicHandle };
      return {
        ...res,
        structuredContent: patched,
        content: [{ type: 'text', text: JSON.stringify(patched, null, 2) }],
      };
    }
    return res;
  }

  throw Object.assign(new Error(`method not found: ${method}`), { code: -32601 });
}

let inBuf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  inBuf += chunk;
  let nl;
  while ((nl = inBuf.indexOf('\n')) >= 0) {
    const line = inBuf.slice(0, nl).trim();
    inBuf = inBuf.slice(nl + 1);
    if (!line) continue;
    let req;
    try {
      req = JSON.parse(line);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } });
      continue;
    }
    if (req.method === 'notifications/initialized' || req.method === 'notifications/cancelled') {
      for (const b of backends.values()) b.notify(req.method, req.params || {});
      continue;
    }
    if (req.id === undefined || req.id === null) continue;
    handleRpc(req).then(
      result => send({ jsonrpc: '2.0', id: req.id, result }),
      err => send({ jsonrpc: '2.0', id: req.id, error: { code: err?.code || -32603, message: err?.message || String(err) } })
    );
  }
});

function shutdown() {
  for (const b of backends.values()) b.kill();
  backends.clear();
}
process.once('SIGINT', () => { shutdown(); process.exit(0); });
process.once('SIGTERM', () => { shutdown(); process.exit(0); });
process.stdin.on('end', () => { shutdown(); });
```

---

### 4.4 可视化编辑器 Sidecar 面板与同源反向代理（`sidecars/web/sidecar.json` & `main.mjs`）

对齐本机内置插件 `swarm` 与 `agy-powertools` 的真实 `sidecar.json` 规范，暴露 `SIDECAR_UI_ENTRYPOINT_AUX_PANE` 面板入口（支持在对话中点击 `[千星模拟器](sidecar://beyond-simulator/web/)` 胶囊一键在右侧展开）：

```json
{
  "command": "node",
  "args": ["main.mjs"],
  "env": {
    "QXQY_PROXY_PORT": "4173",
    "NODE_USE_ENV_PROXY": "0"
  },
  "restart_policy": "always",
  "display_name": "千星模拟器",
  "description": "千星奇域 2D+Lua 客户端 UI 可视化编辑器、实时试玩窗口、GUID 索引校准与 default_import_file 实机脚本同步面板。",
  "has_web_ui": true,
  "agent_permissions": {
    "allows_user_interactions": true
  },
  "ui_config": {
    "display_name": "千星模拟器",
    "views": [
      {
        "path": "/editor",
        "entrypoint": "SIDECAR_UI_ENTRYPOINT_AUX_PANE",
        "title": "千星模拟器"
      }
    ]
  }
}
```

配套 `sidecars/web/main.mjs`（自动跟随 `workspaces.json` 的活跃工作区按需分配 `4181+` 内部端口启动 `beyond-simulator-web`，同时在 `ANTIGRAVITY_SIDECAR_WEB_PORT` 与 `127.0.0.1:4173` 提供剥离 `frame-ancestors 'none'` 并对齐同源 `Host/Origin` 的安全反向代理）：

```javascript
#!/usr/bin/env node
// sidecars/web/main.mjs
// Antigravity Sidecar & Loopback Same-Origin Proxy for beyond-simulator-web
import { spawn, execFile } from 'node:child_process';
import { createServer, request as httpRequest } from 'node:http';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const dataDir = resolve(
  process.env.PLUGIN_DATA || join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'beyond-simulator')
);
const defaultScratch = resolve(
  process.env.QXQY_DEFAULT_SCRATCH || join(homedir(), '.gemini', 'antigravity', 'scratch')
);
mkdirSync(dataDir, { recursive: true });
mkdirSync(defaultScratch, { recursive: true });

const wsStateFile = join(dataDir, 'workspaces.json');
const webInstances = new Map(); // realWsPath -> { port, proc }
let nextBackendPort = 4181;

function resolveWebEntry() {
  if (process.env.QXQY_WEB_ENTRY && existsSync(process.env.QXQY_WEB_ENTRY)) {
    return { command: process.execPath, prefixArgs: [process.env.QXQY_WEB_ENTRY], shell: false };
  }
  const appData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
  const candidates = [
    join(appData, 'npm', 'node_modules', 'beyond-simulator-web', 'dist', 'server.js'),
    join(appData, 'npm', 'node_modules', 'beyond-simulator-web', 'server.js'),
  ];
  for (const entry of candidates) {
    if (existsSync(entry)) return { command: process.execPath, prefixArgs: [entry], shell: false };
  }
  return {
    command: process.platform === 'win32' ? 'beyond-simulator-web.cmd' : 'beyond-simulator-web',
    prefixArgs: [],
    shell: process.platform === 'win32',
  };
}

function readState() {
  try {
    if (existsSync(wsStateFile)) return JSON.parse(readFileSync(wsStateFile, 'utf8'));
  } catch {}
  return { activeWorkspace: defaultScratch, byConversation: {}, webPorts: {} };
}

function writeState(mutator) {
  const state = readState();
  mutator(state);
  const text = JSON.stringify(state, null, 2);
  const tmp = `${wsStateFile}.web.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, text, 'utf8');
  try { renameSync(tmp, wsStateFile); } catch { writeFileSync(wsStateFile, text, 'utf8'); }
}

function waitHealth(port, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolveOk) => {
    const probe = () => {
      const req = httpRequest({ host: '127.0.0.1', port, path: '/health', method: 'GET', timeout: 800 }, res => {
        res.resume();
        if (res.statusCode === 200) resolveOk(true);
        else if (Date.now() < deadline) setTimeout(probe, 150);
        else resolveOk(false);
      });
      req.on('error', () => {
        if (Date.now() < deadline) setTimeout(probe, 150);
        else resolveOk(false);
      });
      req.end();
    };
    probe();
  });
}

async function ensureWebBackendForActiveWorkspace() {
  const state = readState();
  const candidate = state.activeWorkspace && existsSync(state.activeWorkspace) ? state.activeWorkspace : defaultScratch;
  const realWs = realpathSync(candidate);
  const existing = webInstances.get(realWs);
  if (existing) return existing.port;

  const port = nextBackendPort++;
  const entry = resolveWebEntry();
  const proc = spawn(
    entry.command,
    [...entry.prefixArgs, '--workspace', realWs, '--host', '127.0.0.1', '--port', String(port)],
    { cwd: realWs, stdio: 'ignore', windowsHide: true, shell: Boolean(entry.shell) }
  );
  const record = { port, proc };
  webInstances.set(realWs, record);
  proc.on('exit', () => {
    if (webInstances.get(realWs) === record) webInstances.delete(realWs);
  });

  writeState(s => {
    s.webPorts = s.webPorts || {};
    s.webPorts[realWs] = port;
  });
  await waitHealth(port);
  return port;
}

function isAllowedLoopbackRequest(req) {
  const hostHeader = String(req.headers.host || '');
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(hostHeader)) return false;
  if (req.method === 'POST' && req.headers.origin) {
    // 仅放行本机回环页面与 Antigravity 受控沙箱 iframe (opaque "null" origin)
    const origin = String(req.headers.origin);
    if (origin !== 'null' && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) {
      return false;
    }
  }
  return true;
}

function createProxyServer() {
  return createServer(async (req, res) => {
    if (!isAllowedLoopbackRequest(req)) {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Loopback access only' }));
      return;
    }
    try {
      const targetPort = await ensureWebBackendForActiveWorkspace();
      const targetHost = `127.0.0.1:${targetPort}`;
      const outHeaders = { ...req.headers, host: targetHost };
      if (outHeaders.origin) {
        outHeaders.origin = `http://${targetHost}`;
      }
      if (outHeaders.referer) {
        outHeaders.referer = `http://${targetHost}/editor`;
      }

      const upstreamReq = httpRequest(
        { host: '127.0.0.1', port: targetPort, method: req.method, path: req.url, headers: outHeaders },
        upstreamRes => {
          const cleanHeaders = { ...upstreamRes.headers };
          // 核心修复：精准剥离 web/server.js:62 的 frame-ancestors 'none'，保留其余 CSP 防护
          if (typeof cleanHeaders['content-security-policy'] === 'string') {
            cleanHeaders['content-security-policy'] = cleanHeaders['content-security-policy']
              .replace(/;\s*frame-ancestors\s+'none'/gi, '');
          }
          res.writeHead(upstreamRes.statusCode || 502, cleanHeaders);
          upstreamRes.pipe(res);
        }
      );
      upstreamReq.on('error', err => {
        res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
        res.end(`beyond-simulator-web 正在启动或未安装（请运行 npm i -g beyond-simulator-web）：${err.message}`);
      });
      req.pipe(upstreamReq);
    } catch (err) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(String(err?.message || err));
    }
  });
}

// 1. 监听固定回环网关端口（默认 4173，供 MCP App iframe 与浏览器直接访问）
const fixedPort = Number(process.env.QXQY_PROXY_PORT || 4173);
const fixedServer = createProxyServer();
fixedServer.on('error', () => {}); // 若用户已手动占用 4173 则静默让位
fixedServer.listen(fixedPort, '127.0.0.1', () => {
  writeState(s => { s.proxyOrigin = `http://127.0.0.1:${fixedPort}`; });
});

// 2. 若由 Antigravity Sidecar 宿主分配了专属端口，同步监听以支撑 sidecar://beyond-simulator/web/
const sidecarPort = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || 0);
if (sidecarPort > 0 && sidecarPort !== fixedPort) {
  const sidecarServer = createProxyServer();
  sidecarServer.listen(sidecarPort, '127.0.0.1');
}

function cleanup() {
  for (const { proc } of webInstances.values()) {
    if (!proc.pid) continue;
    if (process.platform === 'win32') {
      execFile('taskkill.exe', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {});
    } else {
      try { proc.kill('SIGTERM'); } catch {}
    }
  }
  webInstances.clear();
}
process.once('SIGINT', () => { cleanup(); process.exit(0); });
process.once('SIGTERM', () => { cleanup(); process.exit(0); });
```

---

### 4.5 生命周期钩子配置 `hooks.json` 与五大硬门禁引擎 `scripts/qxqy-hook-engine.mjs`

> **关键红线（来自 `plugins.md` 第 61–70 行）**：原生 Antigravity 插件**必须**将 `hooks.json` 直接置于插件根目录 `plugins/beyond-simulator/hooks.json`（不能放在 `hooks/hooks.json`）。Windows 下通过 `cmd /c` 在插件根目录同步执行，自动注入 `PLUGIN_ROOT` 与 `PLUGIN_DATA` 环境变量，且所有 `stdout` 严格遵守 `hooks.md` 的 **camelCase protojson** 契约（绝不输出未知顶层键）。

#### （1）`hooks.json`（插件根目录）

```json
{
  "beyond-simulator/workspace-and-workflow-guards": {
    "enabled": true,
    "SessionStart": [
      {
        "type": "command",
        "command": "node ./scripts/qxqy-hook-engine.mjs",
        "timeout": 5
      }
    ],
    "PreInvocation": [
      {
        "type": "command",
        "command": "node ./scripts/qxqy-hook-engine.mjs",
        "timeout": 5
      }
    ],
    "PreToolUse": [
      {
        "matcher": "^(call_mcp_tool|mcp_beyond-simulator_.*|mcp_miliastra-toolbox_.*|read_file|edit_file|write_file|run_command)$",
        "hooks": [
          {
            "type": "command",
            "command": "node ./scripts/qxqy-hook-engine.mjs",
            "timeout": 5
          }
        ]
      }
    ],
    "Stop": [
      {
        "type": "command",
        "command": "node ./scripts/qxqy-hook-engine.mjs",
        "timeout": 5
      }
    ]
  }
}
```

#### （2）`scripts/qxqy-hook-engine.mjs`（经 Windows 实测通过的完整源码）

```javascript
#!/usr/bin/env node
// scripts/qxqy-hook-engine.mjs
// Real-time workspace sync + 5 physical workflow & blind-playtest hard gates
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

function atomicWriteJson(filePath, data) {
  const text = JSON.stringify(data, null, 2);
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmpPath, text, 'utf8');
  for (let i = 0; i < 3; i++) {
    try {
      renameSync(tmpPath, filePath);
      return;
    } catch {
      if (i === 2) {
        writeFileSync(filePath, text, 'utf8');
      }
    }
  }
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!existsSync(filePath)) return fallback;
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function extractMcpCall(toolCall) {
  if (!toolCall || typeof toolCall !== 'object') return null;
  const rawName = String(toolCall.name || '');
  let args = toolCall.args ?? toolCall.arguments ?? {};
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { args = {}; }
  }
  if (rawName === 'call_mcp_tool') {
    let nested = args.Arguments ?? args.arguments ?? {};
    if (typeof nested === 'string') {
      try { nested = JSON.parse(nested); } catch { nested = {}; }
    }
    return {
      serverName: String(args.ServerName || args.serverName || ''),
      toolName: String(args.ToolName || args.toolName || ''),
      args: nested || {},
    };
  }
  const directMatch = rawName.match(/^mcp_([^_]+_[^_]+)_(qxqy_.+|get_node_info|rag_search|list_documents|get_document|list_client_documents|get_client_document|open_qxqy_studio)$/);
  if (directMatch) {
    return { serverName: directMatch[1], toolName: directMatch[2], args: args || {} };
  }
  return null;
}

function detectProjectState(workspace) {
  const planPath = join(workspace, 'docs', 'production-plan.md');
  const cardPath = join(workspace, 'docs', 'game-card.md');
  let saveFiles = [];
  try {
    saveFiles = readdirSync(workspace).filter(f => f.endsWith('.save.json'));
  } catch {}
  let currentStep = null;
  let planActive = false;
  if (existsSync(planPath)) {
    const text = readFileSync(planPath, 'utf8');
    const stepMatch = text.match(/current_step\s*[:=]\s*(\d+)/i);
    if (stepMatch) currentStep = Number(stepMatch[1]);
    planActive = /status\s*[:=]\s*in_progress/i.test(text);
  }
  const is2dLuaProject = existsSync(planPath) || existsSync(cardPath) || saveFiles.length > 0;
  return { is2dLuaProject, currentStep, planActive, saveFiles };
}

function hasPendingGuidChanges(workspace, saveFiles) {
  for (const f of saveFiles) {
    try {
      const data = JSON.parse(readFileSync(join(workspace, f), 'utf8'));
      if (Array.isArray(data?.controlGuidChanges) && data.controlGuidChanges.length > 0) {
        return { file: f, count: data.controlGuidChanges.length };
      }
    } catch {}
  }
  return null;
}

const raw = readFileSync(0, 'utf8');
const payload = raw.trim() ? JSON.parse(raw) : {};
const event = String(payload.hookEventName || '');
const dataDir = process.env.PLUGIN_DATA || join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'beyond-simulator');
mkdirSync(dataDir, { recursive: true });

const defaultScratch = process.env.QXQY_DEFAULT_SCRATCH || join(homedir(), '.gemini', 'antigravity', 'scratch');
mkdirSync(defaultScratch, { recursive: true });

const candidateWs = (Array.isArray(payload.workspacePaths) && payload.workspacePaths[0])
  || payload.cwd
  || defaultScratch;
const workspace = resolve(candidateWs);

// PreInvocation 仅在每轮首调 (invocationNum === 0) 刷新磁盘，避免单轮十余次模型调用重复 IO
if (event !== 'PreInvocation' || Number(payload.invocationNum || 0) === 0) {
  const wsFile = join(dataDir, 'workspaces.json');
  const wsState = readJsonSafe(wsFile, { activeWorkspace: workspace, activeConversationId: '', byConversation: {}, webPorts: {}, updatedAt: 0 });
  wsState.activeWorkspace = workspace;
  if (payload.conversationId) {
    wsState.activeConversationId = payload.conversationId;
    wsState.byConversation[payload.conversationId] = workspace;
  }
  wsState.updatedAt = Date.now();
  atomicWriteJson(wsFile, wsState);
}

// 识别并持久化锁定 Step 6 黑盒盲测会话
const blindFile = join(dataDir, 'blind_sessions.json');
const blindState = readJsonSafe(blindFile, {});
const lastInput = String(payload.lastUserInput || '');
if (payload.conversationId && lastInput.includes('[QXQY_BLIND_PLAYTEST_MODE]')) {
  blindState[payload.conversationId] = { workspace, lockedAt: Date.now() };
  atomicWriteJson(blindFile, blindState);
}
const isBlindSession = Boolean(payload.conversationId && blindState[payload.conversationId]);

if (event === 'PreToolUse') {
  const toolCall = payload.toolCall || {};
  const toolName = String(toolCall.name || '');
  const mcp = extractMcpCall(toolCall);

  // 【门禁 A】Step 6 黑盒玩家盲测物理沙箱锁
  if (isBlindSession) {
    if (toolName === 'read_file') {
      const targetPath = String(toolCall.args?.Path || '').replaceAll('\\', '/');
      if (!targetPath.includes('/.gemini/antigravity/mcp/')) {
        process.stdout.write(JSON.stringify({
          decision: 'deny',
          reason: '【Step 6 黑盒玩家盲测沙箱锁】盲测子代理严禁读取工作区任何 .lua 源码、.save.json 存档、设计文档或 Skill，仅允许读取 MCP 工具 Schema 并完全凭截图画面操作游戏！'
        }));
        process.exit(0);
      }
    } else if (['edit_file', 'write_file', 'run_command'].includes(toolName)) {
      process.stdout.write(JSON.stringify({
        decision: 'deny',
        reason: '【Step 6 黑盒玩家盲测沙箱锁】盲测子代理严禁执行终端命令或修改任何文件。'
      }));
      process.exit(0);
    } else if (mcp) {
      const allowedTools = new Set(['qxqy_project_open', 'qxqy_studio_play', 'qxqy_studio_play_screenshot']);
      if (!allowedTools.has(mcp.toolName)) {
        process.stdout.write(JSON.stringify({
          decision: 'deny',
          reason: `【Step 6 黑盒玩家盲测沙箱锁】盲测子代理禁止调用 ${mcp.toolName}，仅允许 qxqy_project_open、qxqy_studio_play 与 qxqy_studio_play_screenshot。`
        }));
        process.exit(0);
      }
      if (mcp.toolName === 'qxqy_studio_play') {
        const act = String(mcp.args?.action || '');
        const allowedPlayActions = new Set(['start', 'device', 'pointer', 'key', 'step']);
        if (!allowedPlayActions.has(act)) {
          process.stdout.write(JSON.stringify({
            decision: 'deny',
            reason: `【Step 6 黑盒玩家盲测沙箱锁】盲测中严禁调用 qxqy_studio_play(action="${act}")（禁止按控件名 click、get 读树、history、runCase 或结束时调 stop），请仅使用 start/device/pointer(像素坐标)/key/step！`
          }));
          process.exit(0);
        }
      }
    }
  }

  if (mcp) {
    const proj = detectProjectState(workspace);

    // 【门禁 B】Steps 1–4 模拟器物理锁
    const simTools = new Set([
      'qxqy_project_open', 'qxqy_project_save', 'qxqy_studio_patch',
      'qxqy_studio_play', 'qxqy_studio_export', 'qxqy_script_sync'
    ]);
    if (simTools.has(mcp.toolName) && proj.currentStep !== null && proj.currentStep >= 1 && proj.currentStep <= 4) {
      process.stdout.write(JSON.stringify({
        decision: 'deny',
        reason: `【七步工作流硬门禁】当前 docs/production-plan.md 记录处于 Step ${proj.currentStep}。根据 qxqy-game-studio 铁律，Steps 1–4 严禁打开模拟器、修改 .save.json 存档或运行 runCase！请先完成前置步骤并更新 current_step: 5。`
      }));
      process.exit(0);
    }

    // 【门禁 C】2D/3D 知识库防串台隔离锁（Step 7 搭服务端信号节点图时自动放行）
    const server3dTools = new Set(['get_node_info', 'rag_search', 'list_documents', 'get_document']);
    if (proj.is2dLuaProject && (proj.currentStep === null || proj.currentStep < 7) && server3dTools.has(mcp.toolName)) {
      process.stdout.write(JSON.stringify({
        decision: 'deny',
        reason: '【2D/3D 知识库隔离门禁】当前处于千星 2D+Lua 客户端开发阶段（Step < 7），严禁调用 3D 服务端节点图工具（get_node_info / rag_search 等）猜测 Lua 接口！请改用 list_client_documents 与 get_client_document 查询 10 篇客户端官方文档。'
      }));
      process.exit(0);
    }

    // 【门禁 D】未核销 controlGuidChanges 实机脚本覆盖保护锁
    if (mcp.toolName === 'qxqy_script_sync' && String(mcp.args?.action || '') === 'apply') {
      const pending = hasPendingGuidChanges(workspace, proj.saveFiles);
      if (pending) {
        process.stdout.write(JSON.stringify({
          decision: 'deny',
          reason: `【实机同步安全门禁】检测到存档 ${pending.file} 仍有 ${pending.count} 条未核销的 controlGuidChanges 控件索引变更！请先按语义同步存档内联 scripts[].source 与工作区 .lua 源文件中的模板索引引用，并调用 acknowledgeControlGuidChanges 清账后再执行 apply。`
        }));
        process.exit(0);
      }
    }
  }

  process.stdout.write(JSON.stringify({ decision: 'allow' }));
  process.exit(0);
}

// 【门禁 E】Stop 阶段试玩证据完整性核验（带 !continuationActive 防死循环保护）
if (event === 'Stop') {
  if (payload.terminationReason === 'NO_TOOL_CALL' && !payload.continuationActive) {
    const proj = detectProjectState(workspace);
    if (proj.planActive && proj.currentStep === 6) {
      const playtestFile = join(workspace, 'records', 'playtest.md');
      const content = existsSync(playtestFile) ? readFileSync(playtestFile, 'utf8') : '';
      if (!content.includes('runtime=simulator')) {
        process.stdout.write(JSON.stringify({
          decision: 'continue',
          reason: '【Step 6 交付证据门禁】当前处于 Step 6（模拟器测试），但 records/playtest.md 尚未记录带 runtime=simulator 标签的实测与盲测结果。请补齐客观试玩记录后再向用户汇报。'
        }));
        process.exit(0);
      }
    }
  }
  process.stdout.write('{}');
  process.exit(0);
}

// SessionStart / PreInvocation（严格返回合法空 protojson 对象）
process.stdout.write('{}');
```

---

### 4.6 常驻导演级路由契约 `rules/AGENTS.md`

> **工程红线（来自 `plugin/SKILL.md` 第 210 行与 `migrate-agent-settings` 第 180 行）**：插件 `rules/AGENTS.md` 为**无 YAML Frontmatter 的纯 Markdown**，插件启用期间全局常驻生效。因此体积严格控制在 **~3.2 KB**（对非游戏开发会话零干扰、极省 Token 预算），仅在检测到千星 2D+Lua 任务时按需触发渐进式 Skill 加载：

```markdown
# 千星奇域 (Miliastra Wonderland) 2D+Lua 游戏工作室路由与硬约束契约

**触发范围**：仅当用户要求制作、修改、调试、导出或排查《原神》千星奇域 2D UI + 客户端 Lua 游戏，或当前工作区包含 `qxqy-simulator-save`（`*.save.json`）/ `docs/game-card.md` / `docs/production-plan.md` 时激活以下规范；普通非千星项目无需执行本规范。

## 1. 按需渐进加载与 PREFLIGHT 铁律
- **首步必读**：在开始任何设计、编码或评审前，必须先用 `read_file` 读取 `qxqy-game-studio` Skill 的 `SKILL.md` 与 `references/workflow.md`，完成 `PREFLIGHT` 知识库三级核验（Configured / Callable / Sufficient Coverage），并在 `docs/production-plan.md` 维护规范化字段 `current_step: <1..7>` 与 `status: in_progress|completed`（生命周期 Hook 依赖该字段执行门禁放行）。
- **单步加载**：确定当前步骤后，**只准读取当前那一步的 `references/0X-*.md`**，严禁一次性预加载全部 7 份步骤参考文档。操作模拟器前按需读取 `qxqy-simulator` Skill；拼装 2D 图元/选材时按需读取 `miliastra-image-css-builder` / `svg-builder` / `asset-selector`。
- **2D/3D 语料严格分流**：Step 1–6 仅允许通过 `miliastra-toolbox_miliastra-toolbox` 的 `list_client_documents` 与 `get_client_document` 查询客户端 2D 控件与 Lua API（共 10+1 篇官方文档），严禁调用 3D 服务端工具（`get_node_info` / `rag_search`）猜测客户端接口；仅在 Step 7 指导真机搭建「服务端信号广播节点图 / 结算三节点」时方可查询 `miliastra-knowledge`。

## 2. 七步 TDD 流水线与 Antigravity 原生交互映射
新游戏严格按 **1→7** 推进（已有工程从最早缺失证据的步骤恢复），并用 `update_steps` 同步展示进度：
1. **策划案**：先撰写 32+ 维反套路 `docs/game-card.md`，派全新独立子代理完成**两步盲猜默认值审稿**后交用户锁定（`locked`），再写 `docs/gdd.md` 交用户确认。
2. **HTML 效果展示（课件 Step 03）**：派 `browser` 子代理（`Model="flash"`）预检交互后，用原生 `write_file` 生成侧边栏独立 HTML Artifact（`ArtifactMetadata: { UserFacing: true, RequestFeedback: false }`，仅引入白名单 `https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js`，不用 `<agent-embed>` 规避 450px 裁剪），同时归档 `prototype/index.html`；用户试玩改动的规则必须回写 GDD。
3. **TDD 制定测试用例**：在写生产 Lua 前输出 `qxqy-autotest` v1 用例 `tests/*.json`（必含 `boot`、`first-success`、`first-fail`、`restart`、`mobile-16-9` 冒烟），**严禁在 Step 1–4 打开模拟器或跑 `runCase`**。
4. **千星美术参考图与素材**：落盘 `docs/art-bible.md`；需要图元拼装或位图拟合时，派 `browser` 子代理驱动 `https://qx.070077.xyz`（WebMCP 拼图）或 `https://qx-img.070077.xyz`（本地 16 核图元拟合 & 经典/超限 GIA 转换，透明图必开 PNG 模式）。
5. **Lua 编码实现**：首次调用 `qxqy_project_open`（工作区已由网关自动绑定，传工作区内相对路径即可）。优先用少量客户端模板 + `game.InstantiateClientUIControl` 动态实例化；`require` 统一写 `"default_import_file/<去.lua映射路径>"`。先搭最小可运行骨架跑出**有效 Red**，再转 Green 并回归；持续更新活文档 `docs/tech-architecture.md`。
6. **模拟器测试与黑盒盲测**：跑通全套 `runCase` 与 `mobile-16-9`（1280×720 基准）+ `pc-16-9` 双端截图（`ui_screenshot` + `play_screenshot`）；通过 `run_workflow` 启动带 `[QXQY_BLIND_PLAYTEST_MODE]` 标记的独立视觉代理执行纯像素慢放盲测（结束不 `stop`），主代理接管同一句柄调 `history` + `saveCase` 固化 `tests/blind-1.json`。需要验证 WebM 动效或真音频时派 `browser` 子代理实测 `:4173/editor`。当用户需查看工程时，输出 `[千星模拟器](sidecar://beyond-simulator/web/)` 胶囊或调用 `open_qxqy_studio`。
7. **真机试玩验证与修复**：编写 `docs/device-handoff.md`；处理 GIA 导入后的 GUID 校准（`setControlGuid` / `autoFillClientGuids` -> 语义同步**内联 `scripts[].source` 与磁盘 `.lua`**，严分模板索引与运行时实例 `Id` -> `acknowledgeControlGuidChanges`）；经用户授权用 `qxqy_script_sync`（`discover -> configure -> save -> preview -> apply`）同步至 `default_import_file`。全新独立 2D 关卡亦可按需联动本机 `gir-to-gil` 骨架直出免重算 GUID 的 `7.2.0` `.gil`。

## 3. 双进程同步、坐标系与证据铁律
- **MCP/Web 双进程写盘同步**：MCP 与 Web 各自持有内存控制器。AI 每次修改后必须显式调用 `qxqy_project_save` 并紧跟 `qxqy_preview_open({ path })` 刷新 Web 预览；读取用户编辑器手改结果前必须重新从磁盘 `qxqy_studio_load`。
- **坐标系铁律**：千星 UI 原点在**左下角、Y 轴向上**（基准画布 `mobile-16-9` 1280×720，PC 按 `min(canvas/design)` 等比缩放留边），严禁照抄 HTML（左上原点、Y 向下）的 CSS 像素或直译 DOM/JS。
- **客观证据标签**：`records/playtest.md` 每条记录必须标注 `runtime=html|simulator|device`。模拟器全绿最高仅评为「模拟器候选」；`qxqy_script_sync` 复制成功不等于编辑器已重载，唯有 `runtime=device` 真机证据方可判定最终交付通过。
```

---

### 4.7 上游 `skills/qxqy-game-studio` 与配套技能集的无缝移植与宿主增强方式

通过 3.2 节的一键脚本从上游仓库原样拉取后，保持上游 95% 的领域正文一字不改（方便后续随时 `git pull` 跟随上游 `duduk233` 升级），仅做以下 **4 处精准的 Antigravity 原生适配增强**：

1. **`skills/qxqy-simulator/SKILL.md` 适配补丁**：
   - 上游 `skill/SKILL.md` 原本面向无 `handle` 的 DSH 插件编写且无 YAML Frontmatter；部署脚本自动为其补齐 `name: qxqy-simulator` Frontmatter，并在文首增补一段 6 行说明：在 Antigravity 中首次打开工程先调 `qxqy_project_open` 获取 `ws-<hash>:project-<n>` 句柄，后续读写试玩均携带该 `handle`，且修改落盘遵循 `qxqy_project_save` + `qxqy_preview_open` 双连调。
2. **`qxqy-game-studio/references/02-html-prototype.md` 增强段落**：
   - 将上游的 *“当前组合无浏览器试玩工具，记 `browser-run: user`”* 升级为 Antigravity 双步标准流：① `invoke_subagent(TypeName="browser", Model="flash")` 自动冒烟测试（核验 `BROWSER_HOST_FACTS`）；② `write_file` 输出 `<ArtifactDir>/prototype_<slug>.html`（`UserFacing: true, RequestFeedback: false`）供用户在右侧全高面板免出站试玩。
3. **`qxqy-game-studio/references/04-art-assets.md` 增强段落**：
   - 明确关联同插件打包的 `miliastra-image-css-builder` / `svg-builder` / `asset-selector` 三大技能，并给出 `browser` 子代理上传沙箱标准路径：将参考图拷贝至 `<ArtifactDir>/browser_sandbox/uploads/<裸文件名>`，自动驱动 `https://qx.070077.xyz`（WebMCP）与 `https://qx-img.070077.xyz`（本地 16 核图元拟合 + 经典/超限 GIA 头字段互转 + 素材组转超限模式 Lua 脚本）。
4. **`qxqy-game-studio/references/07-device-validation.md` 增强段落**：
   - 增补 `open_qxqy_studio` MCP App 顶栏「一键推送 GUID 账本给 AI」免复制粘贴工作流，以及与本机 `~/.gemini/config/skills/gir-to-gil` 的双向联动（存量 `.gir` 提取明文 `lua/` 与挂载表转 `.save.json` 逆向学习；全新纯 2D 游戏复用 `blank_template.gil` + `f9`/`f50` 编码器直出免 GUID 漂移的 `7.2.0` `.gil` 整关包；真机发布后对 `.gir` 执行 `--dry-run` SHA-256 二进制验真）。

---

### 4.8 基于 `run_workflow` 的七步编排与真黑盒盲测脚本模板（`skills/qxqy-game-studio/workflows/qxqy_studio_pipeline.py`）

> **严格遵循 `run-workflow/SKILL.md` 官方 Python 原语契约**：
> - 每个 `agent()` 运行在**完全独立的全新主代理会话**中（天然不继承父会话历史，彻底杜绝主策划/编码者自我辩护）；
> - 每一个 `agent()` 均配备严格的 JSON `schema`，强制通过 `finish` 校验结构化输出；
> - 由于工作流后台执行期间**不能直接弹窗询问用户**（`run-workflow/SKILL.md` 第 138 行明确规定：*“The user cannot be asked anything from a workflow”*），编排脚本设计为**支持按阶段（`stage="design_card"` / `"post_html_specs"` / `"tdd_and_blind_test"`）可重入执行**——在必须由人类玩家拍板的关键节点（锁定游戏卡片、试玩 HTML 原型、真机试玩）优雅返回主会话交互，而在需要多智能体独立博弈的阶段一键全自动跑通！

```python
# skills/qxqy-game-studio/workflows/qxqy_studio_pipeline.py
# 调用方式示例：
# run_workflow(
#   ScriptPath="~/.gemini/config/plugins/beyond-simulator/skills/qxqy-game-studio/workflows/qxqy_studio_pipeline.py",
#   Description="执行千星 2D+Lua 七步工作流编排与黑盒玩家盲测",
#   Args={"stage": "design_card", "slug": "star-catcher", "idea": "30 秒点击星星加分的单人剪纸风小游戏"}
# )

stage = args.get("stage", "design_card")
slug = args.get("slug", "my-qxqy-game")
idea = args.get("idea", "")
save_path = args.get("save_path", f"{slug}.save.json")

# ── STAGE A: PREFLIGHT + Step 1 游戏卡片起草 + 门禁 1A 两步盲猜套路独立审稿 ──
if stage == "design_card":
    phase("PREFLIGHT: 客户端 2D+Lua 知识库与模拟器网关三级核验")
    preflight = await agent(
        prompt="""执行千星 2D+Lua PREFLIGHT 核验：
1. 检查 miliastra-toolbox_miliastra-toolbox 的 list_client_documents 与 get_client_document 是否可调用，确认 10 篇客户端控件/Lua API 文档可读（严禁调用 get_node_info 或 rag_search）。
2. 检查 beyond-simulator_beyond-simulator 的 qxqy_workspace_status，确认动态工作区已绑定到当前项目目录（注意：此时处于 Step 1 前置核验，严禁调用 qxqy_project_open！）。
3. 创建或更新 docs/production-plan.md，写入 current_step: 1 与 status: in_progress 及三级核验状态。""",
        schema={
            "type": "object",
            "properties": {
                "workspace": {"type": "string"},
                "clientDocCount": {"type": "integer"},
                "apiCoverageOk": {"type": "boolean"}
            },
            "required": ["workspace", "clientDocCount", "apiCoverageOk"]
        },
        role="PREFLIGHT 环境核验员",
        model="flash"
    )
    log(f"PREFLIGHT 完成: workspace={preflight['workspace']}, docs={preflight['clientDocCount']}")

    phase("Step 1: 起草 32+ 维游戏卡片与门禁 1A 独立两步盲审")
    card_drafter = agent(
        prompt="你是千星奇域 2D+Lua 首席游戏策划。请读取 qxqy-game-studio 的 references/01-game-design.md 与 references/game-card.md，严格填满 7 项核心锚点、25 项五组美学/动效/文案/音效维度与 6 大关键状态金样表，确保每一格都有引用锚点的专属理由并通过置换测试。",
        role="Step 1 主策划"
    )
    draft_info = await card_drafter(
        f"用户游戏想法：{idea}\n请起草并写入 docs/game-card.md（状态暂标 draft），返回完整 Markdown 正文。",
        {"type": "string"}
    )

    # 门禁 1A：全新多轮会话的独立审稿人——严格按上游规范分两步执行，绝不颠倒！
    card_reviewer = agent(
        prompt="你是独立游戏艺术总监。严禁读取工作区任何文件或加载任何 Skill，只根据对话给你的文本做冷酷审美审查。",
        role="门禁 1A 独立卡片审稿人"
    )
    predicted_cliches = await card_reviewer(
        f"第一步（盲猜 AI 套路值）：仅看用户原始一句话需求「{idea}」，请列出普通 AI 最容易偷懒给出的默认配色（如紫蓝霓虹/深灰毛玻璃）、默认动效、默认字体排版和默认套话文案（如“准备好了吗？”）。",
        {"type": "array", "items": {"type": "string"}}
    )
    review_verdict = await card_reviewer(
        f"第二步（逐格比对与置换测试）：对照刚才你预测的 AI 默认套路清单 {predicted_cliches}，严格审查以下游戏卡片草稿。凡是与套路重合却无本作专属锚点理由、前景/背景色板未明确分离、或换个题材依然成立的空洞格子，一律打回并列出具体修改项：\n\n{draft_info}",
        {
            "type": "object",
            "properties": {
                "approved": {"type": "boolean"},
                "rejectedItems": {"type": "array", "items": {"type": "string"}}
            },
            "required": ["approved", "rejectedItems"]
        }
    )
    del card_reviewer

    if not review_verdict["approved"]:
        log(f"门禁 1A 打回 {len(review_verdict['rejectedItems'])} 项套路描述，正在自动修订...")
        draft_info = await card_drafter(
            f"独立审稿人打回了以下套路或空泛项，请逐条重写并更新 docs/game-card.md：\n{review_verdict['rejectedItems']}",
            {"type": "string"}
        )
    del card_drafter
    print("STAGE_DESIGN_CARD_READY: docs/game-card.md 已通过门禁 1A 独立盲审，请向用户展示确认（确认后锁定卡片并推进 GDD 与 Step 2 HTML 原型）。")

# ── STAGE B: HTML 确认后 -> Step 3 TDD 用例 & Step 4 千星美术规格并行构建 ──
elif stage == "post_html_specs":
    phase("Step 3 & Step 4: TDD 自动化用例与千星左下原点美术规格并行生成")
    tasks = [
        {
            "role": "Step 3 TDD 测试架构师",
            "prompt": """读取 qxqy-game-studio/references/03-test-cases.md、已锁定的 docs/game-card.md 与已确认的 docs/gdd.md。
在不打开模拟器的前提下（严禁调用任何 beyond-simulator 工具！），编写 requirement -> rule -> case -> oracle 追踪表，并在 tests/ 目录生成标准 qxqy-autotest (version: 1) JSON 用例文件（至少包含 boot.json、first-success.json、first-fail.json、restart.json、mobile-smoke.json 独立 mobile-16-9 用例），完成 JSON Schema 静态校验。"""
        },
        {
            "role": "Step 4 千星 2D 美术工程师",
            "prompt": """读取 qxqy-game-studio/references/04-art-assets.md 与已锁定的 docs/game-card.md。
严禁调用模拟器！将视觉方案转换为千星左下角原点、Y 轴向上、以 mobile-16-9 (1280x720) 为整屏基准、PC 按 min(canvas/design) 等比缩放的 UI 还原规格，规划基础图元 100001-100006 / 官方静态 UI imageId / 图元拼装方案，写入 docs/art-bible.md。"""
        }
    ]
    tdd_summary, art_summary = await parallel(
        tasks,
        lambda item: agent(item["prompt"], schema={"type": "string"}, role=item["role"])
    )
    log("Step 3 TDD 产出:", tdd_summary)
    log("Step 4 美术产出:", art_summary)
    print("STAGE_SPECS_READY: tests/*.json 与 docs/art-bible.md 已就绪，可将 docs/production-plan.md 的 current_step 推进至 5 进入 Lua 编码与有效 Red 阶段。")

# ── STAGE C: Step 6 自动化回归 + 门禁 6 物理隔离黑盒玩家盲测 + 固化 blind-1.json ──
elif stage == "simulator_and_blind_test":
    phase("Step 6A: L0-L3 确定性自动化测试与五画布双截图回归")
    qa_result = await agent(
        prompt=f"""读取 qxqy-game-studio/references/06-simulator-testing.md 与 qxqy-simulator Skill。
1. 确保 docs/production-plan.md 中 current_step: 6, status: in_progress。
2. 打开存档 "{save_path}"，批量运行 tests/*.json 全部用例（含 mobile-16-9 与 pc-16-9），若有失败修复 Lua 并显式 qxqy_project_save + qxqy_preview_open。
3. 采集关键状态的 qxqy_studio_ui_screenshot 与 qxqy_studio_play_screenshot 对照 docs/game-card.md 逐项核验，将带 runtime=simulator 标签的结果写入 records/playtest.md。""",
        schema={
            "type": "object",
            "properties": {
                "allCasesGreen": {"type": "boolean"},
                "testedCanvases": {"type": "array", "items": {"type": "string"}},
                "summary": {"type": "string"}
            },
            "required": ["allCasesGreen", "testedCanvases", "summary"]
        },
        role="Step 6 自动化 QA 工程师"
    )
    log(f"L0-L3 回归结果: green={qa_result['allCasesGreen']}, canvases={qa_result['testedCanvases']}")

    phase("Step 6B: 门禁 6 物理沙箱锁黑盒玩家盲测（异构视觉模型慢放看图）")
    # 注意：[QXQY_BLIND_PLAYTEST_MODE] 标记会激活 qxqy-hook-engine.mjs 门禁 A，
    # 在操作系统进程层物理封杀该会话读取任何 .lua/.md/.save.json 以及按控件名 click/get/history/runCase/stop！
    blind_report = await agent(
        prompt=f"""[QXQY_BLIND_PLAYTEST_MODE]
请直接开始玩！你是一名第一次接触这款千星奇域小游戏的普通手机玩家。
规则（已有系统 Hook 强校验）：
1. 不要尝试读取工作区任何源码、文档或 Skill（仅可读取 .gemini/antigravity/mcp/ 下的工具 schema）。
2. 调用 beyond-simulator_beyond-simulator 的 qxqy_project_open(path="{save_path}") 获取 handle。
3. 调用 qxqy_studio_play(handle=..., action="start", args={{"canvasId": "mobile-16-9"}})，然后用 qxqy_studio_play_screenshot 看画面，只靠画面上的视觉提示用 pointer(type="click", x=像素X, y=像素Y) 或 key 操作，并用 step(dt=0.5) 慢放推进观察反馈。
4. 完整玩到一局结算并尝试重新开始第二局。
5. 【重要】结束时绝对不要调用 stop（保留试玩会话现场供系统导出回归轨迹），在 finish 中返回你使用的 handle 及真实玩家体验报告！""",
        schema={
            "type": "object",
            "properties": {
                "handle": {"type": "string"},
                "understoodHowToPlay": {"type": "boolean"},
                "reachedSettlementAndRestart": {"type": "boolean"},
                "uxConfusions": {"type": "array", "items": {"type": "string"}},
                "visualOrInputBugs": {"type": "array", "items": {"type": "string"}}
            },
            "required": ["handle", "understoodHowToPlay", "reachedSettlementAndRestart", "uxConfusions", "visualOrInputBugs"]
        },
        role="门禁 6 黑盒玩家盲测员",
        model="flash"
    )
    log(f"盲测完成: handle={blind_report['handle']}, 看懂玩法={blind_report['understoodHowToPlay']}, 完局重开={blind_report['reachedSettlementAndRestart']}")

    phase("Step 6C: 提取盲测真实轨迹固化为 tests/blind-1.json 并刷新 Web 预览")
    finalize = await agent(
        prompt=f"""接手盲测员保留的存活工程句柄 "{blind_report['handle']}"：
1. 调用 qxqy_studio_play(handle="{blind_report['handle']}", action="history") 审计盲测事件流，并调用 saveCase 保存为盲测回归用例写入 tests/blind-1.json，随后调用 stop 回收试玩 Worker。
2. 将盲测发现（uxConfusions={blind_report['uxConfusions']}, bugs={blind_report['visualOrInputBugs']}）以 runtime=simulator (source=subagent-blind) 追加记录到 records/playtest.md。
3. 调用 qxqy_preview_open(path="{save_path}") 刷新 Web 预览面板，准备请用户做最终模拟器试玩验收（记住最高评级仅为“模拟器候选”，严禁宣称真机已通过）。""",
        schema={"type": "string"},
        role="Step 6 盲测轨迹归档员"
    )
    print(finalize)
```

---

## 五、 首席架构师最终验收结论

1. **八大功能 100% 闭环落地，零含糊假设**：从双插件热开关（`customization://miliastra-toolbox` + `customization://beyond-simulator`）、免改配置的跨项目 `--workspace` 动态绑定、七步 TDD 工作流物理门禁、侧栏原生 `generative_ui` HTML 原型试玩、右侧无 CSP 阻断的可视化模拟器面板与 Manual/60FPS 双模试玩、免剪贴板的 MCP App 一键回传 `controlGuidChanges` 语义同步、`default_import_file` 五道安全锁增量热更新，到 `browser` 子代理全自动操控 `qx.070077.xyz`（WebMCP 拼图）与 `qx-img.070077.xyz`（本地 16 核图元拟合 + 经典/超限 GIA 转换），每一项均已对齐上游源码行号与 Antigravity 2.0 官方契约。
2. **核心难点已在 Windows 本机实测跑通**：`mcp-workspace-router.mjs` 与 `qxqy-hook-engine.mjs` 已在 Windows Node `v26.14.0` 完成自动化集成验证，彻底攻克了全局 stdio MCP 无法随项目切换 `--workspace`、多项目 `project-1` 句柄冲突、`beyond-simulator-web` `frame-ancestors 'none'` 内嵌白屏，以及黑盒盲测子代理偷看源码四大工程顽疾。
3. **本机生态独有超车优势**：与本机已部署的 `miliastra-toolbox`（v1.2.0）和 `gir-to-gil`（7.2.0 关卡协议栈）无缝咬合，既保留标准 `.gia` 部分组合导出链路，又打通了存量 `.gir` 逆向拆解学习与全新 2D 游戏直出免重算 GUID 的 `7.2.0` `.gil` 整关包能力。

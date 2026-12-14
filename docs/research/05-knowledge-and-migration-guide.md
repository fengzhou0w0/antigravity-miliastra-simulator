# 《千星奇域 2D 游戏 AI 工作流》知识精解与 Antigravity 原生落地方案

本文档由 Antigravity **Orchestrator（`run_workflow`）** 两阶段四智能体协同产出：既完整吃透了 [千星奇域2D游戏AI工作流](https://ppt.070077.xyz/beyond-ai/index.html) 全部 **38 页课件、交互页签与高清放大图**，又对作者 `duduk233`（原 `1475505`）名下 **6 大上游开源仓库与 4 个 npm 包** 完成了源码级逆向，最终给出在 **Antigravity 2.0** 中 100% 启用并增强 **DeepSeek Harness** 同款能力的落地方案。

> [!NOTE]
> 四份全量底层逆向与架构核验底稿已归档于本会话 `scratch` 目录，可随时深查源码级细节：
> - 课件 38 页逐页解析与客户端文档对齐：[01-ppt-knowledge-analysis.md](./01-ppt-knowledge-analysis.md)
> - 上游 6 大仓库与 DSH 插件源码逆向：[02-dsh-upstream-reverse-engineering.md](./02-dsh-upstream-reverse-engineering.md)
> - Antigravity 2.0 原生定制基座映射：[03-antigravity-native-mapping.md](./03-antigravity-native-mapping.md)
> - 1,603 行完整可执行代码与配置定稿：[04-final-architecture-blueprint.md](./04-final-architecture-blueprint.md)

---

## 第一部分：吃透文档知识体系（课件表象 × 上游源码本质）

### 1.1 四大板块全景与核心工程范式

整套工作流解决的是《原神》千星奇域（Miliastra Wonderland）2D 游戏开发的三大核心痛点：**大模型不懂千星专有 API（易幻觉）**、**实机沙箱改代码迭代极慢且无法让 AI 自动试玩**、**客户端不允许任意上传外部位图贴图**。

```mermaid
flowchart LR
    Idea["游戏想法 / 一句话需求"] --> Studio["【1】Agent + 千星沙箱模拟器\n七步 TDD 工作流 (qxqy-game-studio)"]
    KB["【2】千星沙箱分流知识库\n服务端节点库 + 10篇客户端Lua文档"] --> Studio
    Art["【3】2D 图元美术构建工具\n拼图 WebMCP + 16核图元拟合/GIA转换"] --> Studio
    Studio --> GIA["首次交付：导出 GIA 整合包\n沙箱转存 -> 10位 GUID 校准 -> Lua语义同步"]
    GIA --> Sync["日常热更：绑定 default_import_file\n增量复制 .lua -> 沙箱保存秒级生效"]
    Base["【补充】实机底座与双端通信\n关卡/玩家实体 + 结算三节点 + 信号广播图"] --> Sync
```

``### 关键界面高清参考图集（提取自课件 3x 放大截图）

![DeepSeek Harness 双插件启用界面：dsh-plugin-beyond-simulator 与 dsh-plugin-miliastra-toolbox](./images/dsh_plugins.png)

![DeepSeek Harness 新建任务页：「千星 2D+Lua 游戏制作」专属 Agent 预设](./images/dsh_preset.png)

![模拟器 Lua 脚本资产架构（纸映成戏）：区分入口挂载脚本与未挂载的 require 模块脚本](./images/sim_lua_editor.png)

![模拟器 11 项导出菜单：首次导入千星沙箱必选「资产包 GIA 整合包（控件+脚本）」](./images/sim_gia_export.png)

![控件 GUID 校准后的 Lua 索引同步：推荐交给 AI 按语义更新，规避全量数字替换误伤](./images/sim_guid_sync.png)

![服务端与客户端双端信号通信节点图：监听上行信号 -> 遍历在场玩家 -> 发送客户端脚本信号](./images/sandbox_signal_graph.png)
````

### 1.2 七步 Agent 工作流（课件教学版 vs 上游 `v2.4.2` 生产源码版）

通过交叉比对课件 Slides 09–16 与上游 `miliastra-beyond-simulator@2.4.2` 的 `qxqy-game-studio` 真源码，我们发现**生产源码已将 HTML 原型提前到 Step 2、TDD 用例放到 Step 3**（先低成本锁定手感和规则回写 GDD，再编写确定性自动化 JSON 用例），并内置了极严苛的反套路与黑盒盲测门禁：

| 生产步骤（括号为课件编号） | 核心动作与底层技术要点 | 上游源码硬门禁（Gate） | 标准落盘产物 |
| :--- | :--- | :--- | :--- |
| **Step 0: PREFLIGHT** | 检查客户端 2D+Lua 知识库（10 篇官方文档）**已配置 / 本会话可读 / 接口覆盖充分**三级状态；**严禁调 3D 节点库猜 Lua API**。 | 三级核验记录写入生产计划；Steps 1–4 严禁打开模拟器或碰 `.save.json`。 | `docs/production-plan.md` |
| **Step 1: 策划案** | ① 先填 **32+ 维反 AI 套路游戏卡片**（7 项锚点 + 25 项美学/动效/文案维度 + 6 大状态金样表，每格须通过“置换测试”）；② 卡片锁定（`locked`）后再写一页式 GDD。 | **门禁 1A**：无历史独立子代理**先只看原话盲猜 AI 套路默认值**，再打开卡片逐格打回重合套路项；用户分两次确认卡片与 GDD。 | `docs/game-card.md`<br>`docs/gdd.md` |
| **Step 2: HTML 效果展示**<br>*（课件 Step 03）* | 按 `locked` 卡片色板与文案编写单页可玩原型；卡片未定义元素必须保持**无风格灰盒**（禁紫蓝霓虹/毛玻璃/套话补齐）。 | **门禁 2A/2B**：独立子代理逐状态看图捉虫 + 人类试玩确认，试玩改动的规则必须回写 GDD。 | `prototype/index.html`<br>`records/playtest.md` (`runtime=html`) |
| **Step 3: TDD 制定测试用例**<br>*（课件 Step 02）* | 编写 `qxqy-autotest` (`version: 1`) JSON 用例（必含 `boot`、`first-success`、`first-fail`、`restart` 及独立 `mobile-16-9` 画布冒烟）；计时显式用 `dt`，随机可注入 `seed`。 | **门禁 3**：仅做 JSON Schema 静态校验，**严禁在此时跑 `runCase`**。 | `tests/*.json` |
| **Step 4: 千星美术参考图与素材** | 将视觉方案转为**千星左下角原点、Y 轴向上**、`mobile-16-9`（1280×720）基准的 UI 还原规格；规划少量基础模板 + 图元拼装/拟合资产。 | **门禁 4**：多套候选素材给同状态对比由用户拍板；依然不碰模拟器。 | `docs/art-bible.md` |
| **Step 5: Lua 编码实现** | 首次打开模拟器：少量基础客户端模板 + `game.InstantiateClientUIControl` 动态实例化；`require` 统一写 `"default_import_file/<去.lua路径>"`；注意**非空内联 `scripts[].source` 优先级高于磁盘 `.lua`**。 | **门禁 5**：必须先搭最小骨架跑出**有效 Red**（仅因目标业务规则未实现而失败），再逐条转 Green 并维护活文档。 | `*.lua`、`<slug>.save.json`<br>`docs/tech-architecture.md` |
| **Step 6: 模拟器测试与盲测** | MCP 使用 **`manual` 手动确定性时钟**（思考期间帧冻结）跑通 L0–L3 用例与 5 大画布双截图（`ui_screenshot` + `play_screenshot`），再执行独立玩家盲测。 | **门禁 6（黑盒玩家盲测）**：新建无历史视觉子代理，禁读任何源码/文档、禁按控件名 `click`，仅凭画面截图以 ~0.5s 慢放点像素坐标玩完两局且不调 `stop`，主代理审计工具调用后导出 `tests/blind-1.json`。 | `tests/blind-1.json`<br>`records/playtest.md` (`runtime=simulator`) |
| **Step 7: 真机试玩验证与修复** | 执行 **GIA 导出 → 10 位 GUID 校准 → Lua 索引同步 → `default_import_file` 绑定与热更**；收集千星沙箱 `窗口 → 日志 → 客户端脚本` 真机证据闭环。 | **门禁 7**：模拟器全绿最高仅称「模拟器候选」；复制脚本成功 ≠ 沙箱已重载，唯有 `runtime=device` 证据才算正式通过。 | `export/*.gia`<br>`docs/device-handoff.md`<br>`records/playtest.md` (`runtime=device`) |

### 1.3 三大硬核工程机制拆解（为什么能跑通最后一公里？）

1. **GIA 导入后的 10 位 GUID 重映射与双路径同步（Slides 17–19 & `control-guid-sync`）**：
   - 千星合法 GIA 索引区间为 **`1073741824 – 1077936127`**（`0x40000000 – 0x403FFFFF`）。外部 `.gia` 导入千星沙箱并「转存」时，沙箱会重新分配控件与模板索引。
   - **批量推导的真实算法**：同批一次性导入且未改模板层级时，勾选 `自动修改其他客户端索引值`（`autoFillClientGuids: true`）并不是简单加固定偏移量，而是按 **GIA 原生父先子后（Pre-order）深度优先顺序**重算整批模板与子控件索引，并记入存档顶层 `controlGuidChanges` 账本。
   - **为什么主推 AI 语义同步**：机械全量替换十进制数字可能误伤同数值的 `imageId`、常量或运行时实例 `Id`（`GetClientUIControl` 返回的是运行时实例 Id 而非模板 GUID）；AI 读取 `controlGuidChanges` 按 `(controlAsset, controlId)` 合并变更链后，同时更新**存档内联 `scripts[].source` 与磁盘 `.lua`**，再调 `acknowledgeControlGuidChanges` 清账。
2. **`default_import_file` 实机脚本秒级增量热更新（Slides 20–22 & `script-sync`）**：
   - 实机外部脚本目录位于 `%USERPROFILE%\AppData\LocalLow\miHoYo\原神\BeyondLocal\<UID>\Beyond_Local_Save_Level\<编辑器ID>\external_lua_file\default_import_file`。
   - 配置三字段（`项目脚本文件夹` / `千星沙箱脚本文件夹` / `游戏里的项目子文件夹`）保留导入时的子目录结构。底层 `script-sync.js` 内置五道硬锁：**非镜像白名单（只写登记脚本，含未挂载 `require` 模块，绝不删实机文件）**、**内联与磁盘分歧告警**、**防符号链接/Junction 穿透**、**未清账 `controlGuidChanges` 拒绝执行**、以及**一次性 SHA-256 指纹计划 + 工作区 `.qxqy-script-sync-backups/` 自动备份**。
   - **两大物理例外**：① 新增 `.lua` 文件仍须在千星沙箱「客户端脚本资源管理器」建立脚本映射；② UI 控件或模板结构变化必须重导 GIA。
3. **2D 图元美术构建与实机双端信号底座（Slides 26–38）**：
   - **美术双引擎**：① 拼图工具 `https://qx.070077.xyz`（`Miliastra-image-editor-webui`，内置页面 **WebMCP** 与 `miliastra-image-css-builder` 等三大 Skill，支持千级图元拼装与「装饰图元」免控件优化）；② 图元拟合与转换 `https://qx-img.070077.xyz`（`Miliastra-toolbox-primitive-shape`，本地 16 核 WASM/JS 拟合，透明图必开 **PNG 模式**；**经典模式 ↔ 超限模式 GIA 互转本质是无损改写 GIA 文件头模式标志位**，还支持将素材组 GIA 直转为超限模式 Lua 动态绘制脚本）。
   - **实机底座与双端信号**：`关卡实体`（全局唯一自带）与 `玩家实体`（无 3D 模型的纯逻辑实体，区别于 `角色实体`）承载局内自定义变量；结算依靠 `结算关卡`、`设置玩家逃跑合法性`（控 ESC）、`设置玩家结算成功状态` 三节点；跨端通信需先在「信号管理器」声明上下行两个不同信号名（防自广播死循环），服务端挂在唯一关卡实体上通过 `监听信号 → 获取在场玩家实体列表 → 列表迭代循环 → 发送客户端脚本信号` 广播，客户端 Lua 用 `RegisterServerSignalHandler` 接收刷新 UI。

---

## 第二部分：DeepSeek Harness 到底封装了什么？Antigravity 如何对标并超越？

逆向 `dsh-plugin-beyond-simulator@2.4.2` 与 `dsh-plugin-miliastra-toolbox@0.2.0` 后可以看到，DeepSeek Harness 相比普通客户端手工配 `beyond-simulator-mcp` + `beyond-simulator-web`，核心多做了 **会话级工作区自动绑定、右侧内嵌可视化面板、4.5KB 导演级预设 + 七步 Skill 自动注入、多模态进程内双截图、以及异构看图子代理盲测**。

在 **Antigravity 2.0** 中，我们不仅能 100% 原生对标全部 8 项核心体验，还能在 **物理门禁可靠性、多工作区并发隔离、零出站 HTML 原型试玩、Web 美术工具自动化操控与独立 `.gil`/`.gia` 二进制解析核验** 五个维度实现全面反超：

> [!IMPORTANT]
> **本机前置优势核验结果**：你的机器已安装 **Node.js `v26.14.0`**（高于要求的 v22+），且千星知识库插件 **`miliastra-toolbox`（v1.2.0，含远端 MCP + `miliastra-knowledge` / `miliastra-knowledge-lua` 双 Skill）已经安装在全局插件目录并处于启用状态**！因此我们只需补齐另一半——全局插件 **`beyond-simulator`**。

### 2.1 八大核心能力 1:1 映射与超越矩阵

| # | DeepSeek Harness 能力 | Antigravity 2.0 原生落地机制 | 相比 DSH 的工程增强点 |
| :-: | :--- | :--- | :--- |
| **1** | **双插件一键开关** | 复用本机已装 `miliastra-toolbox` + 新增全局插件 `~/.gemini/config/plugins/miliastra-simulator/` | Customizations 面板热启停，无需重启整个桌面应用 |
| **2** | **免手填路径的工作区自动绑定** | `hooks.json` 实时提取当前会话 `workspacePaths[0]` 原子写入 `${PLUGIN_DATA}/workspaces.json`；`mcp-workspace-router.mjs` 按工作区池化 MCP 子进程并用 `ws-<hash>:project-<n>` 重写句柄 | **彻底告别每建一个游戏手改一次 `--workspace`**，且支持多窗口多游戏并发试玩零句柄冲突 |
| **3** | **「千星 2D+Lua 游戏制作」预设** | 插件 `rules/AGENTS.md`（~3.2KB 轻量常驻路由）自动识别千星任务 + `qxqy-hook-engine.mjs` **五大代码级物理硬门禁** + `run_workflow` 独立上下文编排 | 把 DSH 靠提示词叮嘱的软约束升级为 **PreToolUse / Stop 代码级硬拦截**（Steps 1–4 物理锁死模拟器、盲测物理封杀读源码与按名 `click`、Steps 1–6 物理封杀 3D 节点工具） |
| **4** | **Step 2（课件 03）HTML 原型试玩** | 先派 `browser` 子代理跑通 6 大状态与 360px 触控预检，再用 `generative_ui` 输出侧边栏全高独立 HTML Artifact | DSH 无内置网页工具需用户手动去文件夹打开；Antigravity **聊天侧栏零出站即点即玩**且呈交前已做 AI 冒烟测试 |
| **5** | **右侧内嵌模拟器 + AI 自动试玩** | `sidecars/web/` 同源回环反向代理（精准剥离 `web/server.js` 硬编码的 `frame-ancestors 'none'` 并对齐 `Host/Origin`），支持右侧辅助面板与 MCP App 双入口打开编辑器；MCP `manual` 时钟双截图 + `browser` 子代理 60FPS 动效/真音频双轨实测 | 攻克 `beyond-simulator-web` 原生 CSP 禁止 iframe 内嵌的限制，同时补齐 WebM 视频动效与 WebMCP 的真实浏览器测试 |
| **6** | **GIA 导入后 GUID 校准与 Lua 同步** | `open_qxqy_studio` MCP App 顶栏内置**「一键推送 GUID 账本给 AI」**按钮，通过 `postMessage` JSON-RPC 直传当前对话完成内联+磁盘双同步 | 消灭手动点击复制提示词再粘贴回聊天框的断点；配套独立的 `lib/gil-parser/` 模块，还可离线校验 `.gil`/`.gia` 容器并导出 UI 控件 GUID 与脚本挂载对账清单 |
| **7** | **`default_import_file` 实机热更** | 原生 `qxqy_script_sync` 6 动作（`discover` 自动扫本机 `BeyondLocal` → `configure → save → preview → apply`）+ Hook 前置未清账 GUID 拦截锁 | 双重防呆锁死，杜绝带着未同步的旧控件索引误覆盖实机脚本 |
| **8** | **2D 美术拼图与图元拟合联动** | 插件内置 `miliastra-image-css-builder` / `svg-builder` / `asset-selector` 三大 Skill + `browser` 子代理自动上传参考图操控 `qx.070077.xyz`（WebMCP）与 `qx-img.070077.xyz` | 打通「参考图 → 本地 16 核图元拟合 → WebMCP 选材精修 → 导出 GIA/Lua 合入存档」全自动流水线 |

---

## 第三部分：Antigravity 落地架构与一键部署蓝图

### 3.1 四大关键底层工程攻克（已在本地 Node `v26.14.0` 沙箱实测验证）

在交叉核验上游 `mcp/index.js` 与 `web/server.js` 真源码时，我们提前排除了 4 个直接照搬必然踩坑的底层障碍（完整实现代码均已定稿于 [04-final-architecture-blueprint.md](./04-final-architecture-blueprint.md#L178-L1590)）：

```mermaid
flowchart TD
    Hook["hooks.json (插件根目录)\nqxqy-hook-engine.mjs"] -- "1. 捕获当前会话工作区\n原子写入 workspaces.json" --> State["PLUGIN_DATA/workspaces.json\n活跃工作区 & 动态 Web 端口表"]
    Hook -- "2. PreToolUse / Stop\n五大代码级 TDD & 盲测物理门禁" --> Gate["拦截越界工具调用 / 校验试玩证据"]
    Router["bin/mcp-workspace-router.mjs\n全局唯一 Stdio 网关"] -- "读取活跃工作区 & 懒启动进程池\n重写句柄 ws-hash:project-n" --> MCPPool["beyond-simulator-mcp 子进程池\n(--workspace <ws> --web-url 127.0.0.1:<port>)"]
    Sidecar["sidecars/web/main.mjs\n右侧面板同源反代网关 (:4173)"] -- "对齐 Host/Origin 防 CSRF\n剥离 frame-ancestors 'none'" --> WebPool["beyond-simulator-web 子进程池\n(--workspace <ws> --port 4181+)"]
    State --> Router
    State --> Sidecar
    Router -- "暴露 ui://miliastra-simulator/studio.html\n顶栏一键推送 GUID 账本给 AI" --> AuxPane["Antigravity 右侧辅助面板"]
    Sidecar --> AuxPane
```

1. **动态多工作区路由与跨会话句柄接力（`bin/mcp-workspace-router.mjs`）**：
   - 上游每个 `beyond-simulator-mcp` 进程都从 `project-1` 开始编号。我们的路由网关为句柄自动加上工作区短哈希前缀（如 `ws-8f3a1c2b:project-1`），并将工作区内绝对路径自动归一化为相对路径。
   - **盲测无缝接力**：当 `run_workflow` 拉起的独立盲测子代理结束试玩（不调 `stop`）把 `ws-8f3a1c2b:project-2` 返回主会话后，主代理能直接跨会话接管该存活句柄调用 `history` + `saveCase` 导出 `tests/blind-1.json`！
2. **右侧辅助面板内嵌可视化模拟器的同源反代（`sidecars/web/main.mjs`）**：
   - 上游 `web/server.js` 第 62 行对 `/editor` 硬编码了 `Content-Security-Policy: ...; frame-ancestors 'none'` 且校验 POST `Origin === Host`，裸嵌 iframe 会直接白屏。
   - `sidecars/web/main.mjs` 严格仅监听 `127.0.0.1`，转发时对齐上游 `Host/Origin` 并在回传头中精准剥离 `; frame-ancestors 'none'`，使右侧辅助面板与 `open_qxqy_studio` MCP App 完美原生运行完整编辑器。
3. **双进程显式写盘同步契约**：
   - 与 DSH 单进程共享内存不同，MCP 与 Web 各自持有内存控制器。`rules/AGENTS.md` 硬性规定：AI 每次 `qxqy_studio_patch` 后必须连调 **`qxqy_project_save` + `qxqy_preview_open({ path })`** 实时推送到预览页；人类在右侧 `/editor` 手改后点「保存存档」，AI 通过 `qxqy_studio_load` 读回磁盘快照（`/editor` 自带文件哈希冲突保护，绝不丢未保存草稿）。
4. **五大生命周期物理硬门禁（`hooks.json` + `scripts/qxqy-hook-engine.mjs`）**：
   - **门禁 A（黑盒盲测物理沙箱锁）**：检测到 `[QXQY_BLIND_PLAYTEST_MODE]` 会话，在系统层直接 `deny` 一切源码/文档 `read_file`、一切写/命令工具，以及 `qxqy_studio_play` 中除 `start/device/pointer/key/step` 以外的作弊动作（如按控件名 `click`、`get`、`runCase`、`stop`）。
   - **门禁 B（Steps 1–4 模拟器锁）**：`docs/production-plan.md` 中 `current_step` 为 `1..4` 时物理拒绝一切模拟器读写与试玩调用。
   - **门禁 C（2D/3D 知识库隔离锁）**：`current_step < 7` 时物理封杀 `get_node_info` / `rag_search` 等 3D 服务端工具，强制只查 10 篇客户端官方文档（Step 7 搭服务端信号图时自动解锁）。
   - **门禁 D（未清账 GUID 保护锁）**：检测到 `.save.json` 仍有未核销 `controlGuidChanges` 时，物理拦截 `qxqy_script_sync(action="apply")`。
   - **门禁 E（Stop 试玩证据锁）**：Step 6 结束对话前自动核查 `records/playtest.md` 是否已写入客观 `runtime=simulator` 记录（带 `!continuationActive` 防死循环保护）。

### 3.2 `beyond-simulator` 全局插件目录结构

部署目标路径：`~/.gemini\config\plugins\beyond-simulator\`（落盘后无需配置变量即自动启用，与已安装的 `miliastra-toolbox` 组成完整双插件工作台）：

```text
~/.gemini\config\plugins\beyond-simulator\
├── plugin.json                                 # 插件清单（含 3 条开局 suggestedPrompts）
├── mcp_config.json                             # 动态工作区 Stdio 网关配置（自动启用）
├── hooks.json                                  # 【置于插件根目录】工作区实时同步 + 五大硬门禁
├── assets/logo.svg                             # 128x128 高对比度图标
├── bin/mcp-workspace-router.mjs                # 多工作区 MCP 进程池 + 句柄隔离 + MCP App 服务
├── scripts/
│   ├── qxqy-hook-engine.mjs                    # 生命周期 Hook 执行引擎
│   └── install-or-update-deps.ps1              # 一键安装 npm 包与同步上游最新 Skills 脚本
├── sidecars/web/
│   ├── sidecar.json                            # 右侧辅助面板声明
│   └── main.mjs                                # 动态端口管理 + 剥离 frame-ancestors 同源反代
├── rules/AGENTS.md                             # ~3.2KB 常驻轻量导演路由契约（非千星项目零干扰）
└── skills/
    ├── qxqy-game-studio/                       # 移植上游七步工作流 Skill + references/01..07
    │   └── workflows/qxqy_studio_pipeline.py   # Antigravity 原生 run_workflow 编排与盲测流水线
    ├── qxqy-simulator/                         # 模拟器句柄、manual 时钟与双截图操作手册
    ├── miliastra-image-css-builder/            # 受控 CSS 图元拼装 Skill (v1.0.14)
    ├── miliastra-image-svg-builder/            # 轴对齐 SVG 图元构建 Skill (v1.0.11)
    └── miliastra-image-asset-selector/         # WebMCP 48 宫格官方素材选型与打包 Skill
```

> [!TIP]
> **一键落地执行路径（已就绪）**：
> 上述目录中的全部配置文件、Node.js 路由网关、Sidecar 同源反代、Hook 门禁引擎、PowerShell 自动同步脚本（自动 `npm install -g beyond-simulator-mcp@latest beyond-simulator-web@latest` 并从 GitHub `duduk233` 同步最新 `qxqy-game-studio` 与三大美术 Skill）及 `run_workflow` 七步编排脚本，均已在 [04-final-architecture-blueprint.md](./04-final-architecture-blueprint.md#L112-L1590) 中逐行编写并通过沙箱验证。点击下方 **Proceed** 或告诉我一声，我即可一步到位为你安装进本机 Antigravity 并跑通端到端冒烟验证！

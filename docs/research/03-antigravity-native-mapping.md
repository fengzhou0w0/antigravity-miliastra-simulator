> **历史研究底稿说明**：本文档是 **Antigravity Miliastra Simulator**（插件 ID：miliastra-simulator）立项前通过 Antigravity Orchestrator（
un_workflow）原样产出的研究底稿（已对本机路径与会话 ID 脱敏）。底稿中出现的早期工作代号 eyond-simulator 在正式开源立项时已统一更名为 **miliastra-simulator**（对应仓库 ntigravity-miliastra-simulator），实际部署代码请以仓库根目录为准。

# Antigravity 2.0 原生定制与编排能力审计报告：复刻并超越 DeepSeek Harness「千星 2D+Lua 游戏制作」

> **审计基线**：本机 Windows 环境下 Antigravity 2.0 实测运行时（Language Server Connect RPC 实测验证）、已安装插件 `miliastra-toolbox` v1.2.0、本机 `gir-to-gil`（7.2.0 协议级 `.gir` → `.gil` + `lua/` 技能），对标上游 `duduk233/miliastra-beyond-simulator`（`beyond-simulator-mcp` v0.7.2、`beyond-simulator-web`、`dsh-plugin`、`agent/wonderland-lua-builder` / `qxqy-game-studio` 七步工作流）。

---

## 一、本机 `miliastra-toolbox` 插件全量审计与运行机制

### 1.1 目录结构与各组件职责

经实测核查 `~/.gemini\config\plugins\miliastra-toolbox` 及 Language Server `GetAllPlugins` RPC 返回结果，该插件属于标准的 **Antigravity 原生全局插件（`isGlobal: true`, `disabled: false`）**，管理链接为 `customization://miliastra-toolbox`（注意：Antigravity 的 `customization://<dir>` 协议严格以**安装目录名**为键，而非 `plugin.json` 的 `name`）。

| 文件路径 | 核心内容 | 在 Antigravity 2.0 中的运行时行为 |
| :--- | :--- | :--- |
| `plugin.json` | `name: "miliastra-toolbox"`, `displayName: "千星奇域工具箱"`, `version: "1.2.0"`, `author: duduk233`, 3 条 `suggestedPrompts` | 作为插件识别标记（JSONC 解析），在 Customizations UI 渲染标题与推荐提问词；顶层字段完全符合官方白名单，无静默丢弃项。 |
| `mcp_config.json` | `mcpServers["miliastra-toolbox"] = { "url": "http://qx-mcp.070077.xyz/mcp" }` | 采用 **Streamable HTTP** 传输（Antigravity 原生支持，淘汰旧版 SSE）。插件启用时由 Language Server 自动挂载并按 `<plugin>_<server>` 规则命名空间化为 **`miliastra-toolbox_miliastra-toolbox`**。 |
| `README.md` | 面向人类用户的说明文档 | **不会**被注入 Agent 上下文，仅用于本地查阅与仓库说明，零 Token 开销。 |
| `skills/miliastra-knowledge/SKILL.md` + `references/tools.md` | 覆盖 **300+ 篇文档与 1000+ 服务端/实体/技能节点**（执行 341、查询 390、运算 261、事件 62 等） | **渐进式披露（Progressive Disclosure）**：默认仅向系统提示词 `<skills>` 注入 `name` 与 `description`。激活后才按需读取 `SKILL.md` 及 `references/tools.md`。内置 HTTP 兜底接口 `POST https://ugc.070077.xyz/api/v1/skills/miliastra-knowledge/tools/<工具名>`。 |
| `skills/miliastra-knowledge-lua/SKILL.md` | 覆盖 **10 篇千星奇域 2D 界面控件与客户端 Lua 脚本**官方文档 | 同上按需激活。明确规定仅使用 `list_client_documents` 与 `get_client_document` 两个结构化工具（无需 `rag_search`），并严禁与 3D 服务端节点图混用。 |

### 1.2 Antigravity 的 MCP Lazy Loading 实测工作流

核查 `~/.gemini\antigravity\mcp\miliastra-toolbox_miliastra-toolbox\` 可见，Antigravity 连接该远端 MCP 后，已在本地磁盘缓存了 `instructions.md` 以及全部 6 个工具的独立 Schema 文件：
- 服务端 3D/节点图工具（4 个）：`get_node_info.json`、`list_documents.json`、`get_document.json`、`rag_search.json`
- 客户端 2D+Lua 工具（2 个）：`list_client_documents.json`、`get_client_document.json`

因为 `mcp_config.json` 未显式设置 `"eager": true`，这 6 个工具全部处于 **Lazy（惰性加载）** 模式：
1. 系统提示词 `<mcp_servers>` 仅列出工具名（不注入完整 JSON Schema，大幅节省每轮对话的上下文 Token）。
2. 当 Agent 需要查询千星客户端 API（例如 `客户端控件API文档` 或 `预设按钮控件`）时，先用 `read_file` 读取 `get_client_document.json`，随后调用内置桥接工具 `call_mcp_tool(ServerName="miliastra-toolbox_miliastra-toolbox", ToolName="get_client_document", Arguments={"titles": ["客户端控件API文档"]})`。

### 1.3 与 DeepSeek Harness 知识库插件的对标结论

- **零重复建设**：上游 `wonderland-lua-builder` 的 `PREFLIGHT` 阶段要求自动探测宿主已配置的 `miliastra-toolbox` 变体并验证 10 篇客户端 2D/Lua 文档可读性，同时**严禁在 2D+Lua 开发阶段路由到 3D 沙箱节点技能 `miliastra-knowledge`**。
- 本机已安装的 `miliastra-toolbox` **100% 原生满足**这一知识源要求，且在 Step 7 真机联调需要配置「服务端节点图 ↔ 客户端 Lua 信号通信 / 自定义变量同步」时，又能无缝切换到同插件内的 `miliastra-knowledge` 查询服务端信号节点，无需安装第二个知识库插件。

---

## 二、Antigravity 2.0 定制与 UI 编排基座能力全景矩阵

通过对 7 份核心内置技能文档（`plugin`、`rules.md`、`skills.md`、`mcp_servers.md` + `hooks.md` + `plugins.md`、`mcp-app-development`、`generative_ui`、`ui-plugin-navigation` + `sidecars.md` + `run-workflow`）的逐项审计，Antigravity 2.0 具备如下可组合原语：

| 维度 | Antigravity 2.0 原生机制 | 关键工程约束与红线 | 对标 DSH 的能力定位 |
| :--- | :--- | :--- | :--- |
| **Plugin 打包** | `~/.gemini/config/plugins/<dir>/`，含 `plugin.json`、`mcp_config.json`、`hooks.json`、`rules/AGENTS.md`、`skills/`、`agents/`、`sidecars/`、`assets/logo.svg` | 1. 原生插件的 `hooks.json` **必须放在插件根目录**（不能放 `hooks/hooks.json`）；<br>2. 严禁在 `run_command` 中直接改 `config.json` 或调 `JetboxWriteState`，启停统一走 `[名称](customization://<dir>)`；<br>3. `plugin.json` 未知顶层字段会被静默丢弃。 | 完全覆盖并超越 `dsh-plugin` 的打包粒度，支持热发现与热重载（`RefreshMcpServers` RPC）。 |
| **Rules 规则** | 工作区层级 `AGENTS.md` / `GEMINI.md` + 插件内 `rules/AGENTS.md`（插件开启即常驻生效） | 单文件上限 **24,000 bytes**；全局常驻规则共享 **20,000 tokens** 预算（超预算会被降级为路径指针按需读取）。 | 插件 `rules/AGENTS.md` 应保持精炼（2~4 KB 路由契约），重度步骤规范放进 `skills/` 渐进加载。 |
| **Skills 技能** | `skills/<name>/SKILL.md` + `references/` + `scripts/` + `resources/` | 仅 `name` + `description` 常驻；按需 `read_file` 读取正文与参考子文档。 | 1:1 承载上游 `qxqy-game-studio`（含 `references/01..07`、`workflow.md`、`game-card.md`）与 `qxqy-simulator`。 |
| **Hooks 钩子** | `SessionStart`、`PreInvocation`、`PostInvocation`、`PreToolUse`、`PostToolUse`、`Stop` | 1. Windows 下经 `cmd /c` 同步执行，进程 CWD 为 `hooks.json` 所在目录，自动注入 `PLUGIN_ROOT` 与 `PLUGIN_DATA` 环境变量；<br>2. stdin/stdout 严格校验 **camelCase protojson**（未知字段会导致反序列化失败并 fail-open）；<br>3. stdin 自带 `workspacePaths`、`cwd`、`conversationId`！ | **DSH 不具备的硬门禁杀手锏**：不仅能自动同步当前活跃工作区给 MCP，还能在 Step 1–4 物理拦截模拟器写操作、拦截未校准 GUID 的实机脚本覆盖。 |
| **MCP Server** | Stdio (`command`, `args`, `env`, `cwd`) 与 Streamable HTTP (`url`/`serverUrl`, `headers`) | 插件 `mcp_config.json` 支持 `${PLUGIN_ROOT}` 与 `${PLUGIN_DATA}` 变量展开；默认 Lazy 加载，高频核心工具可配 `tools.<name>.eager = true` 变为原生直调工具 `mcp_<server>_<tool>`。 | 接入 `beyond-simulator-mcp`，配合动态工作区路由层实现跨项目零配置切换。 |
| **Orchestrator** | `run_workflow`（Python 异步编排：`phase`、`agent`、`parallel`、`pipeline`、`call_tool`、`trajectory`） | `agent()` 为全新独立上下文主代理（绝不污染或继承父对话历史），强制通过 `finish` 校验返回 JSON Schema。 | 原生实现七步流水线、Step 1/2 独立审稿子代理、Step 6 **纯黑盒玩家视角独立盲测子代理**。 |
| **Generative UI** | `write_file` HTML Artifact (`UserFacing: true`) + `<agent-embed>` 或侧边栏全高独立视图 | CSP 仅放行官方白名单 `https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js`；必须使用宿主语义 CSS 变量（`--background`、`--card`、`--foreground` 等）并监听 `themechange` 重绘 `<canvas>`；内嵌限高 `<= 450px`，完整游戏画布应走**侧边栏独立 Artifact**。 | 在聊天侧栏直接可交互试玩 Step 2（课件 Step 03）HTML 游戏原型，支持 `RequestFeedback: true` 一键审批流转。 |
| **MCP App & Sidecar UI** | 1. MCP App：`ui://` 资源（`text/html;profile=mcp-app`）+ `entrypoints: ["aux_pane", "global"]`；<br>2. Sidecar：`sidecars/<id>/sidecar.json` + `[标签](sidecar://<plugin>/<id>/)` 胶囊链接 | MCP App 默认 `default-src 'none'`，需在 `_meta.ui.csp` 显式放行本地模拟器端口（`frameDomains`/`connectDomains`）；可通过 `app.updateModelContext()` 和 `app.sendMessage()` 向当前对话反向推送消息与上下文胶囊！ | 在 Antigravity 右侧辅助面板直接内嵌千星 Web 模拟器 `/editor`，且点击「同步 GUID」无需手动复制粘贴提示词，直接推送进聊天框。 |
| **Browser 子代理** | `invoke_subagent(TypeName="browser", Model="flash")` 内置 Webview 浏览器自动化 | 沙箱文件交换必须走 `<ArtifactDir>/browser_sandbox/uploads/`（上传）与 `references/`（读取）；由宿主 `BROWSER_HOST_FACTS` 强校验访问站点与截图真实性。 | **填补 DSH 原生空白**（DSH `agent.cordis.yml` 明确写有 `this composition has no browser-play tool`）：自动操作 `https://qx.070077.xyz` WebMCP 拼图工具、自动试玩 HTML 原型与本地 60 FPS Web 模拟器！ |

---

## 三、四大关键工程问题的 Antigravity 最优解

### 3.1 问题一：`mcp_config.json` 配置 `beyond-simulator-mcp` 与切换工作区 `--workspace` 自动适配

#### （1）根因剖析：为什么静态配置在切换游戏项目时必然失效？
审计上游 `beyond-simulator-mcp`（v0.7.2）源码契约可知：
1. `beyond-simulator-mcp` 启动时通过 `--workspace <dir>`（或环境变量 `QXQY_WORKSPACE`，均未传时取进程启动 `process.cwd()`）锁定**唯一**工作区根目录，并解析 `realpath`。
2. 出于安全沙箱设计，`beyond-simulator-mcp` **拒绝一切路径穿越与符号链接逃逸**：`qxqy_project_open`、`qxqy_project_save`、`qxqy_studio_export`、`qxqy_preview_open`、`qxqy_script_sync` 只接受**当前绑定工作区内的相对路径**。
3. 在 Antigravity 2.0 中，全局插件 `~/.gemini/config/plugins/beyond-simulator/mcp_config.json` 仅展开 `${PLUGIN_ROOT}` 与 `${PLUGIN_DATA}`（不支持每次工具调用动态展开 `${workspaceFolder}`），且 Language Server 启动的全局 stdio MCP 进程是跨会话长驻的。如果把 `--workspace` 写死为 `E:/my-game`，用户切换到 `D:/tower-defense` 时会立刻报路径越界错误；而如果要求用户在每个新游戏目录手写 `.agents/mcp_config.json`，又破坏了「装好插件开箱即用」的体验。

#### （2）三种候选方案对比

| 方案 | 实现机制 | 优点 | 致命短板 / 适用度 |
| :--- | :--- | :--- | :--- |
| **方案 A：项目级 `.agents/mcp_config.json`** | 每个游戏仓库下放 `.agents/mcp_config.json`，利用项目级配置挂载 | 无需 Wrapper | 每建一个新游戏都要初始化配置文件；无活跃工作区（Scratch 模式）时不可用。❌ 不适合作为默认主方案 |
| **方案 B：Hook 写状态 + `RefreshMcpServers` 重启单进程** | `SessionStart` 检测工作区变化后写入文件并调 LS RPC 重启 MCP | Wrapper 极简（20 行） | 重启进程会销毁内存中的工程句柄（`project-1`）及运行中的试玩 Worker，不支持两个项目窗口并行开发。⚠️ 仅适合单任务兜底 |
| **方案 C（最优解）：`hooks.json` 实时工作区捕获 + `mcp-workspace-router.mjs` 多工作区多路复用路由网关** | Hook 从 stdin 提取 `workspacePaths[0]`/`cwd` 写入 `${PLUGIN_DATA}/workspaces.json`；Stdio Router 按活跃工作区懒加载并池化对应的 `beyond-simulator-mcp --workspace <ws>` 子进程，同时维护 `handle -> 子进程` 路由表 | **彻底零配置**、支持跨盘符秒切、**支持多项目并发互不杀句柄**、支持无工作区自动回退 `scratch/`、还能自动把误传的绝对路径归一化为工作区相对路径 | 代码约 160 行纯 Node.js（零第三方依赖），一次性内置于插件 `bin/` 中。✅ **生产级最优解** |

#### （3）方案 C 完整可落地工程设计

**① 插件 `mcp_config.json`（位于 `~/.gemini/config/plugins/beyond-simulator/mcp_config.json`）**

将最高频的 4 个核心工具设为 `eager: true`（免去每次 `read_file` 读 Schema 的开销），其余 8 个低频工具保持默认 Lazy 加载以节省上下文：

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
        "QXQY_DEFAULT_SCRATCH": "~/.gemini/antigravity/scratch"
      },
      "timeoutSeconds": 300,
      "tools": {
        "qxqy_project_open": { "eager": true },
        "qxqy_studio_get": { "eager": true },
        "qxqy_studio_patch": { "eager": true },
        "qxqy_studio_play": { "eager": true }
      }
    }
  }
}
```
> 注：Antigravity 会自动将该插件的 MCP Server 命名为 `beyond-simulator_beyond-simulator`，4 个 Eager 工具将注册为 `mcp_beyond-simulator_beyond-simulator_qxqy_project_open` 等直调工具。

**② 工作区同步 Hook（`hooks.json` + `scripts/sync-workspace-hook.mjs`）**

利用 Antigravity `hooks.json` 每次事件在 `stdin` 必然携带 `"workspacePaths"`、`"cwd"`、`"conversationId"` 的原生特性，在会话启动与调用模拟器工具前（耗时 < 15ms）刷新活跃工作区映射表：

```javascript
// scripts/sync-workspace-hook.mjs
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const raw = readFileSync(0, 'utf8');
const payload = raw.trim() ? JSON.parse(raw) : {};
const dataDir = process.env.PLUGIN_DATA || join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'beyond-simulator');
mkdirSync(dataDir, { recursive: true });

const candidate = (payload.workspacePaths && payload.workspacePaths[0])
  || payload.cwd
  || join(homedir(), '.gemini', 'antigravity', 'scratch');
const workspace = resolve(candidate);

const stateFile = join(dataDir, 'workspaces.json');
let state = { activeWorkspace: workspace, byConversation: {}, updatedAt: 0 };
try { state = JSON.parse(readFileSync(stateFile, 'utf8')); } catch {}

state.activeWorkspace = workspace;
if (payload.conversationId) {
  state.byConversation[payload.conversationId] = workspace;
}
state.updatedAt = Date.now();

const tmpFile = `${stateFile}.tmp.${process.pid}`;
writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf8');
renameSync(tmpFile, stateFile);

// 严格遵守 Antigravity protojson 输出契约（严禁输出未知字段）
if (payload.hookEventName === 'PreToolUse') {
  process.stdout.write(JSON.stringify({ decision: 'allow' }));
} else {
  process.stdout.write('{}');
}
```

**③ 多工作区 Stdio 路由网关（`bin/mcp-workspace-router.mjs` 核心机制）**
1. **协议透传与进程池**：前端与 Antigravity Language Server 保持单一 stdio JSON-RPC 连接；后端维护 `Map<workspacePath, BackendProcess>`，按需调用 `spawn('beyond-simulator-mcp', ['--workspace', wsPath, '--web-url', webUrl], { cwd: wsPath, shell: process.platform === 'win32' })`（或直接 `node <global_node_modules>/beyond-simulator-mcp/dist/index.js` 规避 Windows `.cmd` 包装开销）。
2. **句柄粘性路由（Handle Affinity）**：
   - 当执行 `qxqy_project_open` 时，Router 读取 `${PLUGIN_DATA}/workspaces.json` 的 `activeWorkspace`（若参数 `path` 被模型误传为该工作区下的绝对路径如 `E:/my-game/foo.save.json`，Router 自动 `path.relative(activeWorkspace, args.path)` 归一化为 `foo.save.json`），转发给对应工作区的子进程。
   - Router 生成全局唯一句柄（或在内存记录 `handleOwnerMap.set(handle, wsPath)`），后续所有携带 `handle` 的调用（`qxqy_studio_get/patch/play/export/load`、`qxqy_project_save`、`qxqy_script_sync`、`qxqy_studio_*_screenshot`）**100% 精确路由回创建该句柄的工作区子进程**。
   - 无句柄预览工具（`qxqy_preview_status`、`qxqy_preview_open`）自动路由到当前 `activeWorkspace` 对应的后端，并通知配套 Web 守护进程同步切换预览目录（或分配独立端口）。
3. **闲置回收**：超过 30 分钟无活动且无未保存脏句柄的后台工作区子进程自动优雅退出，内存零泄漏。

---

### 3.2 问题二：通过 `Plugin (rules + skills + hooks + agents)` + `Orchestrator (run_workflow)` 复刻并超越 DSH「千星 2D+Lua 游戏制作」预设

#### （1）DeepSeek Harness 原生预设逆向拆解与 Antigravity 精确对标

逆向上游 `agent/wonderland-lua-builder/agent.cordis.yml`、`preset.yml` 与 `dsh-plugin` 可知，DSH 的「千星 2D+Lua 游戏制作」预设本质由 **5 个部件**构成，在 Antigravity 中不仅能 1:1 映射，还能把 DSH 仅靠提示词软约束的规则升级为**系统级硬门禁**：

| DSH `wonderland-lua-builder` 部件 | DSH 实现方式与局限 | Antigravity 2.0 原生映射方案 | 超越 DSH 的增强点 |
| :--- | :--- | :--- | :--- |
| **1. Persona 系统角色前缀**（`agent.cordis.yml` `persona.prefix`） | 每次必须新建会话并手动下拉选择「千星 2D+Lua 游戏制作」预设；中途普通会话无法热切入 | `plugins/beyond-simulator/rules/AGENTS.md`（精简 3KB 路由规则）+ `agents/wonderland-lua-builder.md`（专用角色定义） | **免切预设即开即用**：在任意会话提到「做个千星 2D 游戏」或打开 `.save.json` 目录即自动触发路由；非游戏任务零干扰。 |
| **2. 七步工作流知识包**（`skills/qxqy-game-studio/`） | `SKILL.md` + `references/workflow.md` + `game-card.md` + `01..07.md` 按需读取 | 原封不动移植入 `plugins/beyond-simulator/skills/qxqy-game-studio/`，同时打包模拟器操作技能 `skills/qxqy-simulator/SKILL.md` | 完美契合 Antigravity 渐进式披露机制，且可结合 `update_steps` 在 Antigravity UI 实时展示七步进度清单。 |
| **3. 步骤顺序与工具隔离约束**（Steps 1–4 禁调模拟器；2D 禁用 3D 节点库） | **纯 Prompt 软约束**，模型幻觉时仍可能提前调模拟器或误查 `miliastra-knowledge` | **`hooks.json` (`PreToolUse` 硬拦截 + `Stop` 证据核验)** | **物理级防越界**：从架构层杜绝提前建档、误用 3D 节点 API、以及未同步 GUID 就覆盖实机 Lua。 |
| **4. 独立审稿与盲测子代理**（卡片审稿、HTML 审稿、Step 6 黑盒盲测） | `dsh-tool-subagent (provider: spawn)`，靠提示词叮嘱子代理“不要读源码和 Skill” | **`run_workflow` `agent()` 独立会话隔离 + Schema 强校验返回 + `PreToolUse` 盲测沙箱锁** | `run_workflow` 的 `agent()` 天然无父对话记忆，配合 Hook 可**物理禁止**盲测子代理读取 `.lua` 源码！ |
| **5. 上下文裁剪与长任务续航**（`tool-result-pruner` + `tool-ralph` maxRounds: 64） | 截断超 8192 字符工具输出，`ralph` 循环重入 | Antigravity 原生轨迹管理 + `/compact` / `/goal` 命令 + `run_workflow` 分阶段（Phase 1~7）上下文隔离 | 每个阶段在独立 `phase()` / `agent()` 中收敛为结构化产物落盘（`docs/`、`tests/`、`records/`），主会话上下文永不爆炸。 |

#### （2）`hooks.json` 四大工程硬门禁设计（超越 DSH 的核心保障）

在 `plugins/beyond-simulator/hooks.json` 中配置以下 4 道自动化防线：

1. **门禁一：Step 1–4 模拟器物理锁（`PreToolUse`）**
   - **触发条件**：匹配 `^(call_mcp_tool|mcp_beyond-simulator_.*)$`，当目标工具为 `qxqy_project_open`、`qxqy_studio_patch`、`qxqy_studio_play`、`qxqy_project_save` 时。
   - **判定逻辑**：检查 `<workspace>/docs/production-plan.md` 中的当前步骤标记（`current_step`）。若新项目尚未完成 Step 1（游戏卡片+策划案）、Step 2（HTML 原型确认）、Step 3（TDD 测试用例）、Step 4（千星美术准备），直接输出：
     ```json
     {
       "decision": "deny",
       "reason": "【七步工作流门禁拦截】当前尚未完成 Step 1-4 前置产物（docs/game-card.md、HTML 原型确认、TDD 测试用例、美术资产表），禁止提前打开或修改模拟器工程。"
     }
     ```
2. **门禁二：2D/3D 知识库防串台守卫（`PreToolUse`）**
   - **触发条件**：当工作区存在 `.save.json` 或 `docs/game-card.md`（识别为 2D+Lua 游戏项目），且 `current_step < 7` 时，若模型调用 `miliastra-toolbox_miliastra-toolbox` 的 3D 服务端工具（`get_node_info`、`rag_search`）。
   - **判定逻辑**：返回 `deny` 并提示改用客户端专属工具 `list_client_documents` / `get_client_document`，彻底根除 3D 节点图概念污染 2D Lua 脚本。进入 Step 7（需要搭服务端信号转发节点图）后自动放行。
3. **门禁三：未清账 GUID 实机同步保护锁（`PreToolUse`）**
   - **触发条件**：调用 `qxqy_script_sync` 且 `args.action === "apply"` 时。
   - **判定逻辑**：快速扫描工作区当前 `.save.json` 是否存在非空的 `controlGuidChanges` 未确认账本。若存在未核验变更，拒绝写入原神 `BeyondLocal/.../default_import_file`，强制 AI 先完成 Lua 语义索引同步并执行 `acknowledgeControlGuidChanges`。
4. **门禁四：阶段证据完整性守卫（`Stop` Hook）**
   - **触发条件**：当 `terminationReason === "NO_TOOL_CALL"` 且 `continuationActive === false` 时。
   - **判定逻辑**：若工作区处于活跃的七步制作流程（存在 `docs/production-plan.md` 且状态为 `in_progress`），检查 `records/playtest.md` 中最新记录是否按规范标注了 `runtime=html|simulator|device` 证据标签；若在 Step 6 声称完成却缺少模拟器截图/试玩记录，返回 `{"decision": "continue", "reason": "请在 records/playtest.md 补齐带 runtime=simulator 的实际试玩与截图验证记录后再交付用户。"}`。

#### （3）基于 `run_workflow` 的七步全自动编排流水线（含真黑盒盲测）

对于「从零制作一款完整 2D+Lua 游戏」或「执行 Step 5 → Step 6 完整 TDD + 盲测闭环」，主 Agent 可直接通过 `run_workflow` 启动分阶段编排脚本 `workflows/qxqy_studio_pipeline.py`：

```python
# 核心编排拓扑示意（run_workflow Python DSL）
phase("PREFLIGHT: 环境与客户端知识库核验")
preflight = await agent(
    "执行 qxqy-game-studio PREFLIGHT：验证 miliastra-toolbox 的 10 篇客户端 Lua/控件文档与 beyond-simulator MCP 可用性，输出已验证 API 清单。",
    schema={"type": "object", "properties": {"ok": {"type": "boolean"}, "clientDocs": {"type": "array", "items": {"type": "string"}}}, "required": ["ok", "clientDocs"]},
    role="Preflight 环境核验员",
    model="flash"
)

phase("Step 1: 游戏卡片生成与独立子代理审稿")
drafter = agent("你是千星 2D+Lua 主策划，严格按 qxqy-game-studio/references/game-card.md 撰写视觉身份、色板分离、Swink 动效与 MDA 乐趣目标。", role="主策划")
card_md = await drafter(f"根据用户需求起草 docs/game-card.md：{args['idea']}", {"type": "string"})

# 全新独立上下文子代理审稿（绝不继承主策划上下文，杜绝自我辩护）
card_review = await agent(
    f"你是独立艺术总监。严禁加载其他工作区文件，仅对照以下游戏卡片检查是否存在套话、未分离前景/背景色板或缺失状态情绪：\n\n{card_md}",
    schema={"type": "object", "properties": {"approved": {"type": "boolean"}, "critiques": {"type": "array", "items": {"type": "string"}}}, "required": ["approved", "critiques"]},
    role="独立卡片审稿人"
)
if not card_review["approved"]:
    card_md = await drafter(f"根据独立审稿意见修订 docs/game-card.md：{card_review['critiques']}", {"type": "string"})
del drafter
# （此处交回主会话向用户展示卡片确认；确认后继续触发后续阶段）

phase("Step 3 & Step 4: TDD 用例与千星美术资产并行构建")
tdd_spec, art_spec = await parallel([
    {"role": "TDD 测试架构师", "task": "读取 references/03-test-cases.md 与已确认 HTML 规则，编写覆盖核心循环与边界的测试用例表。"},
    {"role": "千星 2D 美术工程师", "task": "读取 references/04-art-assets.md，映射官方 UI imageId / 图元 100001-100006 拟合方案，转换左下原点 Y 轴向上坐标系。"}
], lambda item: agent(item["task"], schema={"type": "string"}, role=item["role"]))

phase("Step 6: 模拟器确定性测试 + 独立玩家黑盒盲测")
# 独立盲测员：仅拿到工程 handle 与玩家操作说明，严禁读取 .lua 源码与设计文档！
blind_report = await agent(
    f"""你是千星奇域普通试玩玩家。
严禁读取工作区任何 .lua、.md 或 .save.json 文件，也不要加载任何开发 Skill！
你只能调用 beyond-simulator 的 qxqy_project_open(path="{args['save_path']}")、qxqy_studio_play（start/step/click/key）和 qxqy_studio_play_screenshot。
请完全凭画面提示尝试游玩 3 局，报告：1) 你能否看懂怎么玩；2) 按钮点击与结算反馈是否正常；3) 发现的视觉遮挡、报错或卡死问题。""",
    schema={
        "type": "object",
        "properties": {
            "playable": {"type": "boolean"},
            "uxIssues": {"type": "array", "items": {"type": "string"}},
            "bugs": {"type": "array", "items": {"type": "string"}}
        },
        "required": ["playable", "uxIssues", "bugs"]
    },
    role="Step 6 黑盒玩家盲测员"
)
```

---

### 3.3 问题三：工程可视化查看与 Step 2（课件 Step 03）HTML 原型试玩的「四位一体」交互矩阵

> **术语对齐说明**：课件 PPT 将前置准备拆细后把 HTML 原型称为「Step 03 HTML 原型试玩」，而上游仓库 `qxqy-game-studio` 最新版将 `PREFLIGHT` 独立后编为「步骤 2：HTML 效果展示（`02-html-prototype.md`）」。两者指代同一个交付物。

在 DeepSeek Harness 中，`agent.cordis.yml` 明确承认了一个架构短板：
> `The HTML showcase in step 2 is opened by the user (this composition has no browser-play tool; record browser-run: user)`

而在 Antigravity 2.0 中，我们通过 **`generative_ui` + `Sidecar 常驻进程` + `MCP App 侧边栏面板` + `browser 子代理`** 四层联动，实现远超 DSH 的全闭环交互体验：

```mermaid
flowchart LR
    subgraph Chat["Antigravity 对话与侧边栏 (原生 UI)"]
        GenUI["1. Generative UI\n全高侧栏 HTML 原型试玩\n+ RequestFeedback 一键审批"]
        McpApp["2. MCP App (aux_pane)\n内嵌千星 Studio 编辑器\n+ updateModelContext 胶囊回传"]
        Pill["3. Sidecar 导航胶囊\nsidecar://beyond-simulator/web/"]
    end

    subgraph Daemon["本地常驻服务"]
        WebSim["beyond-simulator-web\n(:4173 / 磁盘监听 + WebMCP)"]
        McpSim["mcp-workspace-router\n+ beyond-simulator-mcp"]
    end

    subgraph BrowserAgent["4. browser 子代理 (Model: flash)"]
        AutoHTML["自动试玩 HTML 原型\n预检交互与响应式布局"]
        AutoPuzzle["操作 https://qx.070077.xyz\n上传参考图 + WebMCP 拼图导出"]
        AutoWebSim["操作 :4173/editor\n60FPS 真音频/视频动效实测 + WebMCP"]
    end

    GenUI -->|"用户免出站直接试玩"| Chat
    McpSim <-->|"共享 .save.json 工作区"| WebSim
    McpApp <-->|"iframe + postMessage"| WebSim
    Pill -->|"一键唤起"| WebSim
    AutoHTML --> GenUI
    AutoPuzzle -->|"导出图元/GIA 资产"| McpSim
    AutoWebSim <-->|"navigator.modelContext"| WebSim
```

#### （1）第一层：`generative_ui` 实现应用内零跳转 HTML 游戏原型试玩
严格遵循 `generative_ui/SKILL.md` 规范：
- **为什么用「Standalone 侧边栏独立 Artifact」而非「Inline `<agent-embed>`」？**
  内嵌组件硬性限高 `450px`（超出即出现双层滚动条与裁剪），只适合放单行控制条的小型配色/手感参数调节器；而 2D 游戏原型包含完整 `16:9` 游戏画布（`<canvas>`）、状态 HUD、重开/跳关调试栏，高度通常在 `600px~800px`。
- **标准落地姿势**：
  1. 使用原生 `write_file` 将自包含 HTML 原型写入 `<ArtifactDir>/prototype_<slug>.html`，配置 `ArtifactMetadata: { Summary: "...", UserFacing: true, RequestFeedback: true }`。
  2. `<head>` 引入唯一白名单样式库 `<script src="https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js"></script>`，外层采用语义变量 `bg-[var(--background)] text-[var(--foreground)]`，`<canvas>` 监听 `window.addEventListener('themechange', draw)` 自适应亮暗主题（游戏画布内部则严格渲染 `game-card.md` 锁定的前景/背景色板）。
  3. 同步复制一份到工作区 `prototype/index.html` 归档。用户在 Antigravity 右侧边栏直接按键/鼠标试玩，满意后直接点击 Artifact 上的 **Proceed** 按钮进入 TDD 用例设计阶段！

#### （2）第二层：`beyond-simulator-web` Sidecar 常驻守护 + MCP App 双向通信侧栏面板
为了复刻 DSH 内置「直接查看当前工程」且无需用户手动敲命令行起 Web 服务，提供双轨集成：
1. **Plugin Sidecar 常驻守护（`plugins/beyond-simulator/sidecars/web/sidecar.json`）**：
   - 由 Antigravity 自动托管 `beyond-simulator-web` 包装进程（`restart_policy: "always"`），读取 `${PLUGIN_DATA}/workspaces.json` 自动跟随当前工作区，并将 `has_web_ui: true` 与 `entrypoint: "SIDECAR_UI_ENTRYPOINT_AUX_PANE"` 暴露给宿主。
   - 遵循 `ui-plugin-navigation/SKILL.md`，当用户进入 Step 5~7 时，Agent 在回复中输出一键胶囊：`[打开千星模拟器编辑器](sidecar://beyond-simulator/web/)`，用户点击即在右侧辅助面板直接展开可视化模拟器！
2. **MCP App 增强桥接面板（`@modelcontextprotocol/ext-apps`，协议 `SEP-1865`）**：
   - 在 `mcp-workspace-router.mjs` 中额外声明 `ui://beyond-simulator/studio.html` 资源（MIME `text/html;profile=mcp-app`）及工具 `open_qxqy_studio`，配置：
     ```json
     {
       "ui": { "resourceUri": "ui://beyond-simulator/studio.html", "prefersBorder": false },
       "com.google.antigravity/ui": {
         "entrypoints": [
           { "type": "aux_pane", "title": "千星模拟器", "hideFloatingComposer": true },
           { "type": "global", "title": "千星模拟器" }
         ]
       }
     }
     ```
   - 在资源 `_meta.ui.csp` 中开放 `frameDomains: ["http://127.0.0.1:4173"]` 与 `connectDomains: ["http://127.0.0.1:4173", "ws://127.0.0.1:4173"]`。
   - **超越 DSH 的杀手级体验**：在 DSH 或普通 Web 模式中，用户在完成 Step 7 客户端控件 GUID 修改后，必须点击「复制提示词给 AI」再手动切回聊天框粘贴。而在 Antigravity MCP App 面板顶部集成一个「一键推送 GUID 变更账本给 AI」按钮，直接调用 MCP App SDK 的 **`app.updateModelContext()`**（在用户输入框自动挂载 `[待同步 GUID 账本]` 胶囊）或 **`app.sendMessage()`**（直接触发当前会话自动完成 Lua 语义索引同步），彻底消灭剪贴板搬运！

#### （3）第三层：`browser` 子代理打通三大 Web / WebMCP 自动化闭环
调用 `invoke_subagent(TypeName="browser", Model="flash", ...)` 可实现 DSH 完全无法做到的三项自动化：
1. **Step 2 HTML 原型自动预试玩**：在交给用户前，先派 `browser` 子代理打开 HTML 原型，模拟真实鼠标点击/拖拽/按键跑通开局→得分→失败→重开全链路，检查 Console 零报错与移动端窄屏自适应，由宿主 `BROWSER_HOST_FACTS` 验证截图无误后再呈交用户。
2. **Step 4 自动操作 `https://qx.070077.xyz`（千星 2D 美术拼图与图元拟合 WebMCP 工具）**：
   - 主 Agent 将目标美术参考图复制到 `<ArtifactDir>/browser_sandbox/uploads/ref_art.png`（严格遵守 `browser` 子代理上传沙箱规范，仅传裸文件名 `ref_art.png`）。
   - `browser` 子代理访问 `https://qx.070077.xyz`，不仅能通过视觉 UI 上传图片、切换「经典模式 / 超限模式」调节图元预算，还能直接在页面上下文检测并调用其注册的 **WebMCP (`navigator.modelContext`)** 工具接口，一键生成千星基础图元（`100001–100006`）拼接参数或导出 `.gia` / JSON 结构，下载回 `browser_sandbox` 后由主 Agent 直接合入 `.save.json`！
3. **Step 6 本地 `beyond-simulator-web` (`http://127.0.0.1:4173/editor`) 全真浏览器试玩与 WebMCP 联调**：
   - 上游 `dsh-plugin/README.md` 明确指出：`qxqy_studio_play_screenshot` 使用后台 Host PNG 渲染，**会省略视频动效帧且不播放真实 MP3 音频**。
   - 当游戏重度依赖 UI 动效视频帧、60 FPS 逐帧浏览器输入队列或 `/editor` 专属的 4 个 WebMCP 工具（`qxqy_server_logic_get`、`qxqy_server_logic_patch`、`qxqy_server_logic_test`、`qxqy_project_save`）时，`browser` 子代理可直接打开 `http://127.0.0.1:4173/editor` 发起真实浏览器级联调并截取完整动效画面！

---

### 3.4 问题四：本机 `gir-to-gil` 技能与 `.gia` + `.save.json` 工作流的深度互补架构

审计本机 `~/.gemini\config\skills\gir-to-gil\SKILL.md` 与上游模拟器边界（`beyond-simulator-mcp/README.md`：*“Studio/Web/DSH 支持 GIA 子集，不支持 GIL 整关卡导入”*），可以清晰看到千星奇域四大文件格式在整个生命周期中的互补拼图：

| 文件格式 | 所属阶段与定位 | 包含内容 | 缺失 / 边界限制 |
| :--- | :--- | :--- | :--- |
| **`.save.json`** | `beyond-simulator` 源码级创作工程存档 | 客户端 UI 模板树、服务端容器、内联+磁盘 `.lua` 源码、模拟 `serverLogic`（变量/信号）、TDD 测试用例、`controlGuidChanges` 账本、`scriptSync` 路径配置 | 仅用于模拟器与 Web 编辑器，千星沙箱真机无法直接读取 |
| **`.gia`** | 千星沙箱「资产导入导出工具」交换包 | 单个或部分组合 UI 控件模板树 + 挂载的客户端 Lua 脚本 | **不含整张关卡环境**（无地形、无相机、无阵营槽位、无 3D 物件）；**导入真机时会被编辑器重新分配客户端模板 GUID**，引发繁琐的索引回填与 Lua 同步 |
| **`.gir`** | 原神客户端 `Beyond_Local_Save_Runtime` 真机运行缓存 | 真机实际下发的 UI 控件树（`f8.f1`）、明文 Lua 脚本（`f8.f19`）、地形（`f8.f7.f5`）、相机（`f8.f8`）、关卡设置、计时器、全局音频、3D 预制体/实体/装饰物、多语言等 | 剥离了服务端蓝图节点图（`gil.f10`）；且本地试玩（`isTrial:True`）仅走内存流式加载，不会落盘新 `.gir` |
| **`.gil`** | 千星沙箱 `7.2.0` **完整关卡编辑器工程存档** | `f7` 地形、`f9` UI 控件组（`+500` 编辑器偏移 schema）、`f10` 服务端节点图、`f11` 关卡设置、`f18` 相机、`f50` 客户端脚本（含 `f5` 内联源码，**导入沙箱自动解包至 `external_lua_file\<f3>` 且保留原始挂载 ID！**）等全部 45+ 顶层字段 | `beyond-simulator` 无法直接读写 `.gil` |

基于上述底层协议特性，`gir-to-gil` 与 `beyond-simulator`（`.save.json` + `.gia`）形成 **四大高价值互补闭环**：

#### 互补场景 1：存量优秀奇域关卡逆向学习与二次迭代（`.gir` → `gir-to-gil` → `.save.json`）
- **痛点**：开发者在千星奇域玩到优秀的 2D+Lua 关卡（缓存为 `.gir`），想在 `beyond-simulator` 中拆解学习其 UI 层级与 Lua 状态机，但模拟器既打不开 `.gir` 也打不开 `.gil`。
- **联用闭环**：
  1. 运行 `gir_to_gil.py` 一键提取出 100% 干净的 `lua/*.lua` 明文源码（自动剥离 18 字节 `local _ENV = ...;` 运行时前缀）以及完整的 **Script Mount Table（脚本挂载清单：控件层级路径、控件类型、控件 ID、挂载脚本 ID/路径）**。
  2. AI 读取挂载清单与 `lua/` 目录（或通过轻量转换脚本读取 `gir.f8.f1` UI 树），直接在工作区构建对应的 `.save.json`，随即进入 `beyond-simulator` 进行单步时钟调试、编写 TDD 回归用例与功能改造！

#### 互补场景 2：全新纯 2D 游戏的「免 GIA 重算 GUID 直出 `7.2.0` `.gil` 整关包」超车路径
- **痛点**：在标准 `.gia` 流程中，新游戏每次首次导入千星沙箱都要经历「导出 GIA → 进游戏加载外部资产 → 转存 → 手工建布局挂容器 → 逐个查客户端模板新索引（或锚点自动推算）→ 回填模拟器 `setControlGuid` → 同步改写 Lua 引用」的漫长人工链路。
- **联用闭环**：
  - `gir-to-gil` 已经内置了经过实机字节级验证的 `resources/blank_template.gil`（45 字段 `7.2.0` 空白骨架）以及完整的 **`f9`（UIControlGroup `+500` 偏移序列化器）** 和 **`f50`（ClientScripts 内联 `f5` 打包器）**！
  - 最关键的是：**当千星沙箱直接导入整张 `.gil` 关卡存档时，`f9` 中的控件 GUID、`f74.f2` 脚本挂载关系以及 `f50` 中的脚本 ID 原样保留，且沙箱会自动把 `f50.f5` 内联 Lua 源码解包释放到 `Beyond_Local_Save_Level\<编辑器ID>\external_lua_file\<f3>`，零手工复制、零 GUID 漂移！**
  - 因此，对于全新立项的独立 2D+Lua 游戏，可在插件中提供一个 `save_json_to_gil.py` 桥接脚本（复用 `gir_to_gil.py` 的 `blank_template.gil` + `f9`/`f50`/`f11`/`f18` 编码器），在 Step 6 模拟器测试全绿后，**既可导出传统 `.gia` 资产包（用于合并进已有大型关卡），也可直接编译出一张开箱即玩的完整 `7.2.0` `.gil` 关卡文件**，一步直达 `qxqy_script_sync` 热更新阶段！

#### 互补场景 3：「3D 大世界探索 + 2D Lua 机关/卡牌/经营小游戏」混合关卡协同生产
- **分工协同**：`gir-to-gil` 负责还原、裁剪或校验整张 3D 宿主关卡底座（`f7` 地形、`f4/f5` 静态与动态交互物件、`f1=5` 碰撞触发区、`f1=17` 交互页签、`f18` 镜头模板、`f23` 全局音频、`f35` 多语言表）；而其中嵌套的高复杂度 2D 交互界面（如打牌、开锁、音游、背包商店 UI）在 `beyond-simulator` 中通过 `.save.json` 完成高频 TDD 开发与 AI 盲测，最终以 `.gia` 局部组合导出（`qxqy_studio_export` 支持子树部分导出！）精准嵌入该 `.gil` 3D 关卡，并用 `miliastra-knowledge` 配好服务端交互触发信号节点图。

#### 互补场景 4：真机发布/缓存后的二进制级 Roundtrip 验真与灾难恢复
- **联用闭环**：当游戏在千星沙箱完成合入并生成运行时 `.gir` 缓存后（注意避开 `isTrial:True` 纯内存试玩态），调用 `gir_to_gil.py --dry-run` 对真机产出的 `.gir` 做反向静态审计：独立校验 `f8.f19` 内联 Lua 源码 SHA-256 是否与工作区 `.lua` 完全一致、`f74.f2` 控件脚本挂载是否漏挂、`UIVec2` 坐标与多语言条目是否完整，为 Step 7（`runtime=device`）提供二进制级客观证据；若本地工程意外损坏，还能随时从 `.gir` 逆向恢复出完整的 `.gil` + `lua/` 源码目录。

---

## 四、推荐在 Antigravity 一键落地的 `beyond-simulator` 插件标准目录蓝图

与本机已有的 `miliastra-toolbox` 保持「双插件职责解耦」（知识库归 `miliastra-toolbox`，模拟器+七步工作流归 `beyond-simulator`），推荐部署结构如下：

```text
~/.gemini\config\plugins\beyond-simulator\
├── plugin.json                          # 插件清单（displayName: "千星奇域 2D+Lua 模拟器与工作室"）
├── README.md                            # 用户快速上手与 customization://beyond-simulator 管理说明
├── mcp_config.json                      # 指向 ${PLUGIN_ROOT}/bin/mcp-workspace-router.mjs
├── hooks.json                           # 必须置于插件根目录！含工作区同步 + 四大工作流硬门禁
├── assets/
│   └── logo.svg                         # 128x128+ 透明底高对比度图标（含 10% 留白）
├── bin/
│   ├── mcp-workspace-router.mjs         # 多工作区 Stdio JSON-RPC 动态路由网关 + MCP App UI 资源服务
│   └── save-to-gil-bridge.py            # 可选增强：复用 gir-to-gil 骨架将 .save.json 直编为 7.2.0 .gil
├── scripts/
│   ├── sync-workspace-hook.mjs          # SessionStart / PreToolUse 动态捕获 workspacePaths 写入 ${PLUGIN_DATA}
│   └── workflow-guard-hook.mjs          # Step 1-4 模拟器锁、2D/3D 知识库隔离锁、未清账 GUID 同步锁、Stop 证据校验
├── sidecars/
│   └── web/
│       ├── sidecar.json                 # 托管 beyond-simulator-web 常驻后台与 AUX_PANE 面板入口
│       └── launch-web.mjs               # 自动跟随 activeWorkspace 启动/热切 Web 编辑器服务
├── rules/
│   └── AGENTS.md                        # 常驻轻量路由规则（~3KB）：识别千星 2D+Lua 意图自动挂载 qxqy-game-studio，严守左下原点坐标系与证据标签
├── agents/
│   └── wonderland-lua-builder.md        # 专用子代理角色定义（供 invoke_subagent 按名调用）
└── skills/
    ├── qxqy-game-studio/                # 完整移植上游七步制作工作流 Skill
    │   ├── SKILL.md
    │   ├── workflows/
    │   │   └── qxqy_studio_pipeline.py  # Antigravity 原生 run_workflow 七步编排与黑盒盲测脚本模板
    │   └── references/
    │       ├── workflow.md
    │       ├── game-card.md
    │       ├── 01-game-design.md
    │       ├── 02-html-prototype.md     # 增强：增补 Antigravity generative_ui + browser 预检指引
    │       ├── 03-test-cases.md
    │       ├── 04-art-assets.md         # 增强：增补 browser 子代理驱动 https://qx.070077.xyz WebMCP 拼图指引
    │       ├── 05-lua-implementation.md
    │       ├── 06-simulator-testing.md  # 增强：增补 run_workflow 隔离盲测与 :4173 浏览器 60FPS 动效实测指引
    │       └── 07-device-validation.md  # 增强：增补 MCP App 一键回传 GUID 账本与 gir-to-gil 整关直出/验真闭环
    └── qxqy-simulator/
        └── SKILL.md                     # 模拟器句柄、确定性手动时钟 step、部分 GIA 导出、GUID 校准与 script_sync 操作手册
```

---

## 五、核心对比总结：Antigravity 2.0 方案如何全面超越 DeepSeek Harness

1. **零配置多工作区并发（超越静态绑定）**：通过 `hooks.json` (`workspacePaths`) + `mcp-workspace-router.mjs` 进程池与句柄粘性路由，无需手改路径即可在任意磁盘的游戏项目间秒切，且支持多项目并发试玩互不冲毁句柄。
2. **系统级硬门禁（超越纯 Prompt 软约束）**：用 `PreToolUse` / `Stop` Hook 将「Step 1–4 禁碰模拟器」「2D 阶段禁用 3D 节点库防幻觉」「未核销 `controlGuidChanges` 禁写原神实机目录」从口头叮嘱升级为 100% 确定性的代码拦截。
3. **全闭环视觉与 WebMCP 自动化（填补 DSH 无浏览器工具空白）**：
   - Step 2 用 `generative_ui` 侧边栏全高独立 HTML Artifact + `RequestFeedback` 实现聊天内原生试玩与一键审批；
   - Step 4 用 `browser` 子代理自动驱动 `https://qx.070077.xyz` 拼图与 WebMCP 工具；
   - Step 6 用 `run_workflow` 启动真正零上下文泄漏的黑盒盲测子代理，并用 `browser` 子代理补齐 Host PNG 无法覆盖的 `beyond-simulator-web` 60 FPS 真音频/视频动效实测；
   - Step 7 用 MCP App 的 `app.updateModelContext()` / `app.sendMessage()` 消灭手动复制粘贴 GUID 同步提示词的断点，并与本机 `gir-to-gil` 打通 `.gir` 逆向导入与 `7.2.0` `.gil` 免重算 GUID 整关直出能力。

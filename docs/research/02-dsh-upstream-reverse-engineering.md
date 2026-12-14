> **历史研究底稿说明**：本文档是 **Antigravity Miliastra Simulator**（插件 ID：miliastra-simulator）立项前通过 Antigravity Orchestrator（
un_workflow）原样产出的研究底稿（已对本机路径与会话 ID 脱敏）。底稿中出现的早期工作代号 eyond-simulator 在正式开源立项时已统一更名为 **miliastra-simulator**（对应仓库 ntigravity-miliastra-simulator），实际部署代码请以仓库根目录为准。

# 《千星奇域 2D 游戏 AI 工作流》（DeepSeek Harness 方案）全栈源码级逆向报告

> **逆向基准时间**：2026-12-13
> **作者账号溯源**：原 GitHub 用户名 `1475505` 已更名为 **`duduk233`**（访问 `github.com/1475505/<repo>` 会通过 GitHub HTTP 301 自动重定向至 `duduk233/<repo>`，但 GitHub REST API `/users/duduk233/repos` 才能枚举完整仓库矩阵）。

---

## 目录

1. [全景仓库矩阵与 npm 发布拓扑](#1-全景仓库矩阵与-npm-发布拓扑)
2. [核心仓库 `miliastra-beyond-simulator` 目录树与模块分工](#2-核心仓库-miliastra-beyond-simulator-目录树与模块分工)
3. [`dsh-plugin` 深度逆向：文件清单、Cordis 插件编排与宿主集成](#3-dsh-plugin-深度逆向文件清单cordis-插件编排与宿主集成)
4. [`beyond-simulator-mcp` 深度逆向：12 工具全表、`--workspace` 机制与手动时钟](#4-beyond-simulator-mcp-深度逆向12-工具全表--workspace-机制与手动时钟)
5. [`beyond-simulator-web` 深度逆向：启动参数、双路由架构、WebMCP 与 MCP 协同协议](#5-beyond-simulator-web-深度逆向启动参数双路由架构webmcp-与-mcp-协同协议)
6. [`wonderland-lua-builder` 与 `qxqy-game-studio` 七步工作流及硬门禁规范](#6-wonderland-lua-builder-与-qxqy-game-studio-七步工作流及硬门禁规范)
7. [真机闭环双协议：`control-guid-sync`（索引校准）与 `script-sync`（实机脚本同步）](#7-真机闭环双协议control-guid-sync索引校准与-script-sync实机脚本同步)
8. [知识库与美术构建仓库群逆向对比](#8-知识库与美术构建仓库群逆向对比)
9. [终极对比：DeepSeek Harness 方案相比普通 MCP + Web 模式到底多了哪些封装？](#9-终极对比deepseek-harness-方案相比普通-mcp--web-模式到底多了哪些封装)

---

## 1. 全景仓库矩阵与 npm 发布拓扑

通过对 GitHub 用户 `duduk233`（原 `1475505`）名下全部 33 个公开仓库及 npm registry 的交叉扫描，《千星奇域 2D 游戏 AI 工作流》由 **6 个核心开源仓库 + 2 个 DSH 辅助交互仓库 + 4 个 npm 公开包** 组成：

### 1.1 GitHub 开源仓库全景表

| 仓库（`duduk233/*`） | 默认分支 | 文件数 | 在线服务 / 端口 | 核心定位 |
|---|---|---|---|---|
| `miliastra-beyond-simulator` | `master` | 378 | 本地 `4173` / DSH 内嵌 | **核心单仓（pnpm workspace）**：含 2D UI+Lua 模拟器内核（Studio / LuaNode-VM / Pixi / `@napi-rs/canvas`）、`dsh-plugin`、`beyond-simulator-mcp`、`beyond-simulator-web` 及 `wonderland-lua-builder` 七步工作流预设 |
| `dsh-plugin-miliastra-toolbox` | `main` | 20 | 消费 `https://ugc.070077.xyz` | **DSH 知识库插件**：基于 Cordis 将远端知识库 Skill API 封装为 6 个 DSH 原生工具 + 2 个按 3D/2D 分流的运行时 Skill |
| `Miliastra-toolbox` | `main` | 232 | `https://ugc.070077.xyz` / MCP `:8818` | **上游知识库平台**：FastAPI + ChromaDB RAG + React 前端 + Python FastMCP 服务（`mcp/mcp_server.py`）+ 纯 `curl` 版双 Skill |
| `Miliastra-knowledge` | `main` | 442 | 作为子模块挂载于 `Miliastra-toolbox` | **原始与派生语料库**：300+ 官方文档、BBS 问答、79 张 SVG 一图流，以及 **`client/` 目录下的 10 篇客户端控件与 Lua API 文档** |
| `Miliastra-toolbox-primitive-shape` | `main` | ~110 | `https://qx-img.070077.xyz/` | **位图图元拟合工具（Shaper）**：Flask + OpenCV + Go `primitive` / WASM + 纯 JS `stroke_engine.js`，将图片拟合成椭圆/矩形/三角形，导出素材组 GIA、客户端容器节点 GIA、Lua 脚本、JSON、CSS、SVG |
| `Miliastra-image-editor-webui` | `main` | 252 | `https://qx.070077.xyz/` / 本地 `:8439` | **千星图片编辑器 + 美术三剑客 Skill 宿主仓库**：浏览器画布拼合官方图片素材/基础图形/富文本/蒙版/Spine 动画，支持 WebMCP 页面直控，**仓库 `skills/` 目录即 `miliastra-image-css-builder` 等 3 个美术 Skill 的真实所在地** |
| `point2ai` | `main` | — | Web / DSH 图片编辑器 | AI Native UI 批注工具（Web 走 DOM 元素拾取，非 Web 走 DeepSeek Harness 图片编辑器精准批注） |
| `mindmap-prompt` | `main` | — | DSH / OpenCode | 思维导图结构化提示词工具，支持接入 DeepSeek Harness 与 OpenCode |

### 1.2 npm Registry 发布包清单（均采用 GitHub Actions OIDC Trusted Publishing）

| npm 包名 | 最新版本 | 对应源码路径 | CLI 入口 (`bin` / `main`) | Node 引擎要求 |
|---|---|---|---|---|
| `dsh-plugin-beyond-simulator` | **`2.4.2`** | `miliastra-beyond-simulator` 根 `package.json` | `main`: `dsh-plugin/dist/index.js` | `>=22`（DSH 0.2.2 宿主需 `>=24.9`） |
| `beyond-simulator-mcp` | **`0.7.2`** | `miliastra-beyond-simulator/mcp/package.json` | `bin`: `beyond-simulator-mcp` -> `dist/index.js` | `>=20`（推荐 22+） |
| `beyond-simulator-web` | **`0.7.2`** | `miliastra-beyond-simulator/web/package.json` | `bin`: `beyond-simulator-web` -> `dist/server.js` | `>=20`（推荐 22+） |
| `dsh-plugin-miliastra-toolbox` | **`0.2.0`** | `dsh-plugin-miliastra-toolbox/package.json` | `main`: `lib/index.js` | `>=22.19`（DSH `0.1` / `0.2` / `0.3`） |

---

## 2. 核心仓库 `miliastra-beyond-simulator` 目录树与模块分工

`miliastra-beyond-simulator`（默认分支 `master`，共 378 个 Git 对象）采用 **单仓 pnpm workspace** 架构，底层共享一套引擎内核，上层输出 Web、MCP、DeepSeek Harness 三种宿主形态：

```text
miliastra-beyond-simulator/
├── package.json                     # 根清单，同时也是 npm 包 dsh-plugin-beyond-simulator@2.4.2 的对外清单！
├── pnpm-workspace.yaml              # 单仓 workspace 定义
├── DISTRIBUTION.md                  # 三包构建、staging 白名单过滤、OIDC 发布与隔离验收设计
├── AGENTS.md                        # 仓库贡献与证据标注规范（observed / simulator / device）
├── docs/user-guide.md               # 48KB 单篇完整新手与交付指南
├── client/lua-runtime/              # [私有包] 基于 luanode-vm (Lua 5.4 C++ 原生绑定) 的客户端 UI Runtime、Tween、Scene 树与观察契约
├── server/                          # [私有包] 薄服务端模拟器：1–16 人座位、自定义变量/字典/结构体、局内存档 (1_chip_1)、信号规则引擎
├── studio/                          # [私有包 qxqy-studio] 核心领域层
│   ├── index.js                     # 无损 Authoring JSON 存档（v4）、双资产树（服务端容器 + 客户端模板）、脚本挂载与乐观锁 revision
│   ├── gia/                         # protobuf GIA 编解码（codec.js 84KB）、GUID 范围规则（guid.js）、部分组合导出（partial-export.js）
│   ├── play/                        # 试玩会话、PixiJS 浏览器渲染器、帧率步进（30/60 FPS）、富文本/九宫格/遮罩/音效/动效播放
│   ├── autotest/                    # qxqy-autotest v1 自动化断言执行器（log / control / var / signal / tree / lua）
│   ├── host-png.js                  # 基于 @napi-rs/canvas 的无头进程内 PNG 渲染器（无需打开浏览器标签即可出图）
│   ├── host/                        # 跨宿主共享控制器（controller.js）、持久 Worker（worker.js）、workspace 边界、GUID 同步、实机脚本同步、素材/字体缓存
│   └── docs/                        # 11 篇底层协议文档（control-guid-sync.md、script-sync.md、control-support.md 等）
├── editor-ui/                       # [私有包 qxqy-editor-ui] Web 与 DSH 共用的 React 可视化编辑器（由宿主注入 React、api 函数与 playUrl）
├── dsh-plugin/                      # [内部包 qxqy-dsh-adapter] DeepSeek Harness 静态 Host + Client 适配层
├── mcp/                             # [公开包 beyond-simulator-mcp@0.7.2] 独立 MCP stdio JSON-RPC 服务
├── web/                             # [公开包 beyond-simulator-web@0.7.2] 自托管单用户 Web 预览 + 编辑器 + WebMCP
├── skill/SKILL.md                   # 模拟器工具操作 Skill（构建时复制到 dsh-plugin/skill.md，注册为 qxqy-simulator）
├── agent/wonderland-lua-builder/    # DSH「千星 2D+Lua 游戏制作」Agent 预设主维护源 + qxqy-game-studio 七步工作流 Skill
└── scripts/                         # esbuild 打包脚本（build.mjs）、三包 staging 打包（pack.mjs）、OIDC 发布（publish-npm.mjs）与真实 Harness 冒烟测试
```

### 构建期关键隔离策略（`scripts/build.mjs`）
- **原生依赖外部化**：`@napi-rs/canvas` 和 `luanode-vm`（固定到 GitHub `Xyraniz/LuaNode-VM` commit `d62e69459...`）保持 `external`，随安装平台拉取原生二进制。
- **DSH 专属 `protobufjs` 内联打包**：Web 和 MCP 将 `protobufjs` 保持为 `external`，但 **`dsh-plugin` 构建时特意将完整 `protobufjs` 打入 `dist/index.js` 与 `dist/worker.js`**（`dshExternal = external.filter(name => name !== 'protobufjs')`），彻底规避 GIA schema 解析期受 DSH Desktop 宿主共享 CommonJS 缓存影响而报 `hu.parse is not a function` 的崩溃问题。
- **Worker 启动参数净化**：共享 `SimulatorController` 启动 `worker.js`（Node `worker_threads`）时强制传入 `execArgv: []`，防止 DeepSeek Harness 在 PTC 模式下以 `node --input-type=module --eval ...` 启动宿主时把 `--input-type=module` 遗传给文件型 Worker 触发 `ERR_INPUT_TYPE_NOT_ALLOWED`（Issue #28）。

---

## 3. `dsh-plugin` 深度逆向：文件清单、Cordis 插件编排与宿主集成

### 3.1 `dsh-plugin/` 完整文件清单（源码态 + 构建产物态）

`dsh-plugin/` 本身声明为 `"name": "qxqy-dsh-adapter", "private": true`，对外发布身份由**仓库根 `package.json`**（`"name": "dsh-plugin-beyond-simulator", "version": "2.4.2"`）承载：

| 路径 | 类型 | 精确职责说明 |
|---|---|---|
| `package.json`（仓库根） | 发布清单 | 声明包名 `dsh-plugin-beyond-simulator@2.4.2`、`exports`（`.`、`./skill`、`./preset`、`./client`、`./cordis.patch.yml`）、`files` 白名单、`dsh.bundle.patch` 与 `dsh.client`（注入 `@deepseek-ai/dsh-client-runtime`、`dsh-client-ui-slots`、`dsh-client-ui-conversation`），以及 Git 源码安装钩子 `"prepare": "node scripts/build.mjs dsh-plugin"` |
| `dsh-plugin/package.json` | 内部清单 | 内部开发包 `qxqy-dsh-adapter`，依赖 `@deepseek-ai/dsh-tools@0.1.0-rc.6`、`qxqy-editor-ui`、`qxqy-studio` |
| `dsh-plugin/cordis.patch.yml` | Cordis 补丁 | **核心装配清单**（由 `scripts/build.mjs` 从 `preset.yml` + `agent.cordis.yml` 自动合成并重定标 Skill 路径），向 DSH profile 插入 4 个组件行 |
| `dsh-plugin/lib/index.js` | Host 主入口 | 导出 `name = 'qxqy-simulator'`, `inject = ['tools', 'webServer']`；维护按 `sessionId` 隔离的 `SimulatorController` 注册表（上限 32 会话，含 `original`/`lesson` 双副本）、注册 **8 个 DSH 原生工具** 与 **7 条 HTTP 路由** |
| `dsh-plugin/lib/client.js` | Web 前端入口 | 编译为 IIFE `dist/client.js`；通过 `window.__ModuleLoader__.load({ id: 'dsh-plugin-beyond-simulator' })` 从宿主获取 `React`，向 `conversation.view` 插槽（`order: 20`）挂载「模拟器」面板，并通过可选注入 `locale` 服务动态刷新中英文页签标题 |
| `dsh-plugin/lib/skill.js` | Skill 注册器 | 导出 `name = 'qxqy-simulator-skill'`, `inject = ['skills']`；调用 `ctx.skills.register({ name: 'qxqy-simulator', source: 'runtime', content })` 动态注入模拟器工具操作手册 |
| `dsh-plugin/lib/preset.js` | 旧版预设复制器 | 导出 `name = 'qxqy-simulator-preset'`；兼容早期无声明式预设插件的 DSH 宿主，启动时若 `$DSH_HOME/.agent-presets/wonderland-lua-builder` 不存在，则递归复制包内预设副本（已存在则跳过，绝不覆盖用户修改） |
| `dsh-plugin/lib/play.html` | 独立试玩页 | 46.8KB 单页试玩外壳，支持 `/qxqy-simulator/play#<sessionId>` 独立标签页及 Desktop 受限环境下的同源全屏 `iframe` 内嵌兜底（在构建 Web 版时还会被自动改写路径复用于 `/editor/play`） |
| `dsh-plugin/lib/play-renderer.js` | 渲染桥入口 | 薄封装，重导出 `qxqy-studio/play/renderer`（PixiJS 渲染器）、`MAX_PLAYERS`（16）与品牌样式，由 esbuild 打包成浏览器可直接加载的 `dist/play-renderer.js` |
| `dsh-plugin/lib/worker.js` | Worker 入口 | 3 行薄入口 `import 'qxqy-studio/host/worker'`，打包为 `dist/worker.js`，确保 DSH、MCP、Web 运行完全一致的试玩 Worker |
| `dsh-plugin/lib/host-png.js` | 截图兼容入口 | 重导出 `studio/host-png.js` 的 `flattenScenePaint` / `renderEditorPng` / `renderPaintPng` / `renderScenePng` |
| `dsh-plugin/lib/workspace-archives.js` | 路径安全边界 | 封装 DSH 会话工作区的存档枚举与 `realpathSync` 词法+物理双层防越界校验（未绑定工作区时返回 `{ bound: false, archives: [] }` 或明确抛中文错误） |
| `dsh-plugin/docs/session-recovery.md` | 升级恢复文档 | 详解 DSH `0.2.2-rc.1` 移除 `@deepseek-ai/dsh-tool-subagent-control/list-agents` 子路径导致的 `agent-preset/invalid` 历史会话恢复机制与 `$DSH_HOME/sessions/*.jsonl.zstd` 结构 |
| `dsh-plugin/dist/*`、`skill.md`、`presets/` | 构建生成物 | `pnpm build` / `prepare` 生成：`dist/{index,worker,skill,preset,play-renderer,client}.js`、`dsh-plugin/skill.md`（源自 `skill/SKILL.md`）、`dsh-plugin/presets/wonderland-lua-builder/`（源自 `agent/wonderland-lua-builder`） |
| `dsh-plugin/test/*.test.mjs` | 8 个测试套件 | `plugin`、`lifecycle`、`server-config`、`quick-start`、`protobuf-bundle`、`image-assets`、`workspace-archives`、`client-language` |

### 3.2 `cordis.patch.yml` 的四组件注入与跨版本动态探针

安装插件（`dsh plugin --profile web|desktop add dsh-plugin-beyond-simulator` 或 `github:duduk233/miliastra-beyond-simulator`）后，DSH 读取根 `package.json` 的 `dsh.bundle.patch` 加载 `./dsh-plugin/cordis.patch.yml`，一次性向宿主插入 4 个插件节点：

1. **`id: qxqy-simulator` (`dsh-plugin-beyond-simulator`)**：加载 Host 工具、API 路由与通过 `dsh.client` 关联的浏览器 UI 插槽。
2. **`id: qxqy-simulator-skill` (`dsh-plugin-beyond-simulator/skill`)**：向宿主 `skills` 服务注册运行时技能 `qxqy-simulator`。
3. **`id: qxqy-simulator-preset-legacy` (`dsh-plugin-beyond-simulator/preset`)**：向 `$DSH_HOME/.agent-presets/wonderland-lua-builder` 物化目录副本（仅缺失时写入）。
4. **`id: qxqy-simulator-preset` (`@deepseek-ai/dsh-agent-preset`)**：**现代声明式 Agent 预设注册**（ID: `wonderland-lua-builder`，显示名：`千星 2D+Lua 游戏制作`）。
   - 使用 Cordis YAML `!!js` 动态探针检查宿主是否安装了 `@deepseek-ai/dsh-agent-preset`，老宿主自动 `disabled: true` 降级走第 3 行目录复制，新宿主直接声明式挂载。
   - **合成 profile `baseUrl` 陷阱修复**：声明式预设嵌在 `cordis.patch.yml` 内时，`baseUrl` 继承的是用户合成 profile 目录而非插件包目录！因此 `scripts/build.mjs` 在构建期把 `agent.cordis.yml` 中的 `new URL('skills/', baseUrl)` 自动替换为 `createRequire(baseUrl).resolve('dsh-plugin-beyond-simulator/package.json')` 定位到包内 `'dsh-plugin/presets/wonderland-lua-builder/skills'`，保证 `qxqy-game-studio` 及其 9 篇 `references/*.md` 100% 可定位。

### 3.3 会话级工作区绑定、HTTP 路由与 8 个 DSH Host 工具

- **会话身份与工作区隔离**：
  - AI 工具侧通过 `exec.agent.id` 获取 `sessionId`，通过 `exec.agent.session.header.cwd` 获取会话创建时绑定的工程根目录（Shell 切换当前目录不会改变模拟器绑定的工程根；若未绑定则返回空串，**绝不回退到 DSH 进程启动目录**）。
  - 前端面板侧向 `/qxqy-simulator/api/<action>` 发送 POST JSON `{ sessionId, ... }`（Body 上限 8 MiB）；冷启动查看未激活 Agent 的历史会话时，后端调用 `sessionPersistence.stat(sessionId).header.cwd`（旧版回退 `inspect(sessionId).meta.cwd`）找回工作区。
  - 每个 `sessionId` 在内存 Registry 中拥有 `{ original, lesson, active }` 结构：点击「快速上手」下载远端 `flappy-fish.save.json` 时在 `lesson` 独立控制器中试玩编辑，原工程毫发无损，点「返回原工程」无缝切回。
- **7 条 WebServer 路由（全部包裹在 `ctx.effect` 中支持热重载回滚）**：
  - `POST /qxqy-simulator/api/*`（`health`、`locale`、`updates`、`quick-start-info/open/back`、`get`、`patch`、`export-list/preview`、`export`、`import`、`archives`、`load-archive`、`save`、`script-sync`、`script-sync-apply`、`image-refresh`、`play`）
  - `GET /qxqy-simulator/play`、`GET /qxqy-simulator/play-renderer.js`
  - 静态资源按需下载缓存代理：`/qxqy-assets`（1,543 张官方 UI 图 + 2,949 个元件图标）、`/qxqy-audio`（官方 2D 音效 MP3）、`/qxqy-vfx`（界面/全屏动效 WebM）、`/qxqy-font`（本机原神 TTF/OTF 字体）。
- **8 个 DSH 原生工具与宿主附件桥接**：
  - 注册 `qxqy_studio_get`、`qxqy_studio_patch`、`qxqy_studio_export`、`qxqy_studio_play`、`qxqy_studio_ui_screenshot`、`qxqy_studio_play_screenshot`、`qxqy_studio_load`、`qxqy_script_sync`（**无需传 `handle`**，由 `exec.agent.id` 自动路由到当前会话的同一个内存 `SimulatorController`，用户在右侧「模拟器」页签所见即 AI 所改！）。
  - 两个截图工具在进程内用 `@napi-rs/canvas` 渲染 PNG Buffer 后，直接调用 DSH 宿主服务 `ctx.get('attachments').saveImage({ data, mediaType: 'image/png', name })` 生成 `attachmentId`，在 `render()` 中返回 `[{ type: 'text', ... }, { type: 'image', attachment }]` 供多模态模型直接看图，**完全不需要用户在浏览器打开或切换到模拟器标签页**。
  - 针对不同版本 `@deepseek-ai/dsh-tools` 可能把 `type: 'json'` 参数以未解析 JSON 字符串传入 `execute` 的差异，入口统一用 `jsonParam()` 做对象/字符串双向兼容收敛。

---

## 4. `beyond-simulator-mcp` 深度逆向：12 工具全表、`--workspace` 机制与手动时钟

`mcp/package.json` 发布为 npm 包 **`beyond-simulator-mcp`（当前最新 `0.7.2`）**，是一个零 DSH 依赖的纯 Node ESM 逐行 JSON-RPC stdio 服务器（`mcp/index.js`，协商协议版本 `2025-11-25`、`2025-06-18`、`2025-03-26`、`2024-11-05`，支持 `notifications/cancelled` `AbortController` 请求级取消）。

### 4.1 `--workspace` 工作机制（支持无参数回退 CWD 与环境变量！）

在 `mcp/index.js` 第 25–32 行与 `studio/host/workspace.js` 第 26–31 行中，工作区解析遵循严格的**三级优先级回退链**：

```js
function workspaceFromArgs() {
  const index = process.argv.indexOf('--workspace')
  return index >= 0 && process.argv[index + 1]
    ? process.argv[index + 1]
    : process.env.QXQY_WORKSPACE || process.cwd()
}
const workspaceRoot = resolveWorkspaceRoot(workspaceFromArgs())
```

1. **最高优先级**：命令行参数 `--workspace <dir>`。
2. **次高优先级**：环境变量 `QXQY_WORKSPACE`。
3. **无参数默认回退**：**支持完全无参数启动！** 省略 `--workspace` 且未设 `QXQY_WORKSPACE` 时，自动取 MCP 进程启动时的当前工作目录 `process.cwd()`。
4. **物理路径规范化与安全沙箱（`studio/host/workspace.js`）**：
   - 启动时立刻执行 `resolve()` 检查目录必须真实存在且 `isDirectory()`，随后执行 `realpathSync()` 固化物理根路径。
   - 所有工具传入的 `path` **必须是非空的工作区相对路径**（传入绝对路径、`..` 越界或软链接指向工作区外部都会被 `resolveWorkspaceFile` / `resolveWorkspaceOutput` 的词法 + `realpathSync` 双重校验直接拒绝）。
   - **有界头部探测扫描（`listWorkspaceArchives`）**：扫描工作区 `.json` 文件时跳过隐藏项与 `node_modules` / `.git` / `dist` / `.dsh` / `coverage`，默认预算为最多 `50,000` 条目、`4,000` 个目录、深度 `8` 层（可通过环境变量 `QXQY_SCAN_ENTRY_LIMIT`、`QXQY_SCAN_DIR_LIMIT`、`QXQY_SCAN_DEPTH_LIMIT` 动态覆盖）；每个 `.json` 只读前 **4096 字节**，用括号深度分析器 `atTopLevel` 确认顶层（depth=1）包含 `"format": "qxqy-simulator-save"`（因此 >8MiB 的像素画巨型存档也能毫秒级发现，且不会误把文档中引用的字符串当成存档），按 `mtime` 降序返回最新 50 项。

### 4.2 `beyond-simulator-mcp` 暴露的全部 12 个 MCP 工具详表

相比 DSH 插件的 8 个工具（自动按会话绑定内存工程且内嵌 UI），MCP 进程没有内置 UI 且可同时管理多个工程，因此**多了 2 个工程句柄生命周期工具（`qxqy_project_open/save`）和 2 个独立 Web 预览桥接工具（`qxqy_preview_status/open`）**，共计 **12 个工具**：

| # | 工具名 | 必填参数 | 可选参数 | 核心功能与底层契约 |
|---|---|---|---|---|
| 1 | `qxqy_project_open` | 无 | `path` (`string`) | 在 MCP 进程内创建独立 `SimulatorController(workspaceRoot, { clockMode: 'manual' })`，分配递增句柄 `project-1`、`project-2`…；传 `path` 则加载该 `.save.json`，省略则建空工程。**不会自动刷新外部 Web 预览** |
| 2 | `qxqy_project_save` | `handle` | `path` (`string`) | 将 `handle` 内存中的完整工程显式落盘为 `qxqy-simulator-save` JSON；省略 `path` 时沿用最近打开/保存路径（全新工程默认 `qxqy-simulator.save.json`）。返回 `preview.status: "not-requested"` |
| 3 | `qxqy_studio_get` | `handle` | 无 | 读取指定句柄的无损 Authoring JSON 快照、当前乐观锁 `version`（即 revision）、`serverLogic`、脚本挂载 `mountTargets` 及待处理的 `controlGuidChanges` |
| 4 | `qxqy_studio_patch` | `handle`, `op` | — | 修改工程 UI / 脚本 / 服务端逻辑 / 控件 GUID。`op` 必带 `expectedRevision`（冲突须重 `get`）；支持 `add`/`set`/`remove`/`reparent`/`moveSibling`/`addTemplate`/`newAsset`/`selectAsset`/`setCanvas`/`addScript`/`updateScript`/`removeScript`/`setServerLogic`/`patchServerLogic`/`setControlGuid`/`acknowledgeControlGuidChanges`/`previewControlGuidSync`/`syncControlGuidReferences` |
| 5 | `qxqy_studio_export` | `handle`, `action` | `args` (`format`, `assetType`, `controlIds`, `includeScripts`, `expectedRevision`, `canvasId`, `path`) | `action` 取 `list` \| `preview` \| `export`。默认 `gia-partial`（勾选客户端控件子树导出部分组合 GIA，父子自动去重，子控件在副本中提升为模板，默认带脚本）；也支持 `gia` / `gia-combined` / `save`；传 `path` 写工作区新文件（不覆盖），省略返回 base64 |
| 6 | `qxqy_studio_play` | `handle`, `action` | `args` (`object`) | 驱动试玩 Worker。18 种 `action`：`start`、`device`、`fps`（原地切 `30`\|`60`）、`view`（切 `playerIndex` 1–16 视角）、`get`（`inspect:true` 拉运行树）、`step`（`dt` 秒，省略走 1 帧）、`pointer`（`move/down/up/click` + `x/y`）、`key`、`click`（按控件名触发）、`pause`、`resume`、`stop`、`serverGet`、`serverSet`、`serverSend`、`history`、`saveCase`、`runCase`。工具启动默认静音（`muteAudio: true`） |
| 7 | `qxqy_studio_ui_screenshot` | `handle` | 无 | 进程内 `@napi-rs/canvas` 渲染当前编辑器静态舞台 PNG，返回标准 MCP `[text(metadata), image(base64, image/png)]` + `structuredContent` |
| 8 | `qxqy_studio_play_screenshot` | `handle` | 无 | 进程内渲染当前试玩 Runtime `tree-v1` 画面 PNG（需先 `start`，**不推进时间**），附带 `frame`、`time`、`clockMode`、`fps` 及加载失败的 `assetWarnings` |
| 9 | `qxqy_studio_load` | 无（仅枚举时） | `handle`, `path` | 不传 `handle` 和 `path` 时直接枚举工作区存档列表；传 `handle` + `path` 时把磁盘存档载入已有句柄 |
| 10 | `qxqy_script_sync` | `handle`, `action` | `args` (`object`) | 实机 Lua 脚本目录同步，6 种 `action`：`discover` \| `status` \| `configure` \| `save` \| `preview` \| `apply`（详见第 7.2 节） |
| 11 | `qxqy_preview_status` | 无 | 无 | 通过 HTTP `GET /api/preview`（4s 超时）查询独立 `beyond-simulator-web` 进程（`--web-url` 优先于 `QXQY_WEB_URL`，默认 `http://127.0.0.1:4173`，支持 `QXQY_WEB_PASSWORD` Basic 认证）的版本、工作区一致性、当前打开存档 `activePath` 与 revision |
| 12 | `qxqy_preview_open` | `path` | 无 | 先校验 Web 服务身份（`service === 'beyond-simulator-web'`）与双方 `realpathSync(workspace)` 完全一致，再 `POST /api/open { path, expectedWorkspace }` 让 Web 预览页切换/重载磁盘上已保存的存档 |

### 4.3 MCP 独有的 `manual` 确定性时钟机制
与 Web/DSH 默认实时帧循环不同，`qxqy_project_open` 创建控制器时显式锁定 `{ clockMode: 'manual' }`：
- 启动试玩 `start` 后，**模型思考等待、调用 `get` 或调用 `play_screenshot` 期间游戏时间完全冻结在当前帧**，只有显式发送 `step`（例如 `{ dt: 0.5 }`）或 `runCase` 才会推进逻辑时钟，彻底解决了大模型单次推理耗时数秒导致实时游戏早已死亡结算的痛点（除非显式传 `clockMode: "realtime"`）。

---

## 5. `beyond-simulator-web` 深度逆向：启动参数、双路由架构、WebMCP 与 MCP 协同协议

`web/package.json` 发布为 npm 包 **`beyond-simulator-web`（当前最新 `0.7.2`）**，入口 `web/server.js` -> `dist/server.js`。

### 5.1 CLI 启动参数与环境变量

| CLI 参数 | 环境变量回退 | 默认值 | 说明 |
|---|---|---|---|
| `--workspace <dir>` | `QXQY_WORKSPACE` | `process.cwd()` | 游戏工程根目录（必须已存在） |
| `--file <relpath>` | — | 空（自动发现最新存档） | 启动时在 `/` 预览页默认加载的工作区相对路径 |
| `--host <host>` | — | `127.0.0.1` | 监听地址；**绑定非回环地址（如 `0.0.0.0`）时强制要求设置 `QXQY_WEB_PASSWORD`**，否则启动直接抛错拒绝！ |
| `--port <port>` | — | `4173` | HTTP 监听端口 |
| `--open` | — | `false` | 启动后自动调用系统命令打开默认浏览器 |
| — | `QXQY_WEB_PASSWORD` | 空 | 启用后全站（含回环访问、静态页、API、SSE、截图）强制 HTTP Basic 认证，固定用户名 `simulator`，密码用 SHA-256 + `timingSafeEqual` 防时序攻击比对；所有 POST 额外强制 `application/json` 与同源 `Origin === Host` 防 CSRF |
| — | `QXQY_QUICK_START_URL` | `https://ppt.070077.xyz/beyond-ai/flappy-fish.save.json` | 右下角「快速上手」五阶段交互式教学示例源（设为空串可禁用远程下载） |
| — | `QXQY_FONT_PATH` | 自动探测本机原神字体 | 自定义本地 TTF/OTF 字体路径（出于安全考虑，启用本地字体时强制限制仅允许回环 host） |

### 5.2 双前端表面与会话生命周期管理

1. **只读磁盘监听预览页 `/`（`WebSession`，`web/lib/session.js`）**：
   - 专为**「AI 用外部 MCP 改代码写盘，人类在浏览器实时看效果与试玩」**设计。
   - **700ms 磁盘轮询 + 5000ms 自动发现 + SSE 实时推送**：
     - 若启动时工作区尚无存档（`activePath === ''`），后台每 700ms tick（配合 5s 存档扫描缓存）持续探测，一旦 MCP 首次执行 `qxqy_project_save` 生成了 `.save.json`，自动打开最新存档并推送 SSE `event: state`（`GET /api/events`）刷新浏览器！
     - 一旦已打开存档 `A.save.json`，每 700ms 比对该文件的 `${stat.size}:${stat.mtimeMs}` 指纹；文件更新时自动停止旧试玩 Worker、重载新存档并通过 SSE 通知页面刷新。
     - **防乱跳保护**：正在预览 `A.save.json` 时，磁盘新增 `B.save.json` **不会**自动切走，必须由用户在顶栏下拉框切换，或由 AI 调用 MCP `qxqy_preview_open({ path: "B.save.json" })`（触发 `POST /api/open`）显式切换。
2. **完整可视化编辑器 `/editor`（`EditorSessions`，`web/lib/editor-sessions.js`）**：
   - 与 DeepSeek Harness 共用完全相同的 `qxqy-editor-ui` React 组件（UI 树、5 种设备画布、Lua 脚本、服务端变量/信号节点图、导入导出、索引校准、实机脚本同步、五阶段快速上手引导）。
   - 标签页会话 ID 存于 `sessionStorage`；服务端默认维护 **8 个热会话**，超出后将闲置会话压缩保存在内存中按需恢复；连续 **15 分钟**无请求的试玩 Worker 自动回收（页面可见时由浏览器按 30/60 FPS 实测 `dt` 逐帧驱动，页面切后台隐藏时自动交接回 Worker 后台推进并每分钟发心跳续期）。
   - **冲突保护**：`/editor` 绝不静默用磁盘变动覆盖用户未保存草稿；点击「保存」时同时校验内存 `expectedRevision` 与加载时的磁盘文件哈希。
   - **内嵌试玩兜底**：全站 CSP 默认 `frame-ancestors 'none'`，唯独 `/editor/play` 设为 `frame-ancestors 'self'`，当浏览器或桌面容器拦截弹窗时无缝回退为同源全屏 iframe 试玩。
3. **浏览器端 WebMCP（`web/lib/logic-tools.js`）**：
   - 当浏览器环境暴露 `document.modelContext.registerTool`（或 `navigator.modelContext`）时，`/editor` 页面自动向浏览器 AI 连接器暴露 4 个页内工具：`qxqy_server_logic_get`、`qxqy_server_logic_patch`、`qxqy_server_logic_test`（不污染玩家存档槽的独立开局冒烟测试）、`qxqy_project_save`（若页面有未提交草稿 `hasDraft: true` 会拦截提示先提交草稿）。

---

## 6. `wonderland-lua-builder` 与 `qxqy-game-studio` 七步工作流及硬门禁规范

位于 `agent/wonderland-lua-builder/`，由两部分组成：
- **DSH 专属 Agent 平面编排**（`preset.yml` + `agent.cordis.yml`）：基于 Cordis `standard` 预设深度定制。
- **跨宿主通用七步工作流 Skill**（`skills/qxqy-game-studio/SKILL.md` + `references/` 下 9 篇分步规范 + `evals/agent-behavior.md` 16 道行为评测题）。

### 6.1 `agent.cordis.yml`（DSH Agent 预设底层配置拆解）

`wonderland-lua-builder`（「千星 2D+Lua 游戏制作」）在 Agent 作用域装配了以下精确能力栈：
1. **`persona` (`@deepseek-ai/dsh-persona`)**：注入约 4.5KB 英文导演级 System Prompt（仅引用 `{{model}}` 变量，适配 DSH 0.2.1+ 移除 `{{cwd}}` 的变更），硬编码七步顺序、按需单步加载文档、PREFLIGHT 知识库三级核验、禁调 3D `miliastra-knowledge`、子智能体审稿与盲测铁律、左下原点坐标系、`controlGuidChanges` 语义同步与常驻架构文档 `docs/tech-architecture.md`（借鉴 Karpathy 代码维基理念）。
2. **`agent-instructions`**：`maxBytes: 65536`（读取工作区 `AGENTS.md`）。
3. **平台自适应 Shell + FS**：Windows 启用 `dsh-tool-pwsh`（禁用 `bash`），非 Windows 启用 `dsh-tool-bash`；配齐 `dsh-tool-fs`、`dsh-tool-fs-search`（`sampleOverCapGlobResults: false`）、`dsh-tool-jobs`、`dsh-tool-goal`。
4. **Skill 注入 (`dsh-skill-filesystem` + `dsh-tool-skill`)**：通过 `customSkillDirs` 将本预设自带的 `qxqy-game-studio` 挂载进作用域，同时保留 `~/.dsh/skills` 与项目级技能。
5. **隔离规划模式 (`dsh-plan-mode`, `isolate: { planMode: true }`)**：注入千星专属规划指令——在 `exit_plan_mode` 审批通过前严禁任何写操作，用户的口头同意不解除 Plan Mode，且规划内容必须按七步工作流列出准入/退出证据与回滚路径。
6. **上下文压缩与大结果裁剪 (`compaction` 组)**：`dsh-compaction-basic` + `dsh-command-compact` + `dsh-compaction-tool-result-pruner`（超过 `8192` 字符的工具输出自动裁剪为保留头 `4096` + 尾 `1024` 字符，防止 `qxqy_studio_get` 大快照撑爆上下文）。
7. **多智能体委派与工作流引擎 (`delegation` 组)**：
   - `dsh-tool-subagent-control`（兼容 0.2.1 `/list-agents` 动态禁用探针）。
   - `subagent`（`provider: spawn`, **`modelSelection: true`, `modelDiscovery: true`**, `backgroundMode: continuable`）——允许主 Agent 调用 `list_subagent_models` 挑选**支持看图且与主模型不同的异构子模型**执行独立审稿与玩家盲测！
   - `subagent_fork`（`provider: fork`；注意审稿和盲测严禁使用 `fork`！），显式禁用 `subagent_codex` 与 `subagent_claude_code`。
   - `dsh-workflow-ptc`（宿主持有 PTC 时启用，否则回退 `dsh-workflow-worker-thread`）+ `dsh-tool-workflow` + `dsh-tool-ralph`（`maxRounds: 64` 自循环迭代）。
8. **交互与受限网络**：`dsh-tool-ask-user`、`dsh-tool-todo`（`allowParallelInProgress: true`）、`dsh-tool-web`（**`fetch: false`**, `searchTimeoutMs: 60000`）。

### 6.2 按需加载纪律与 `PREFLIGHT`（第 0 步：接入与知识库三级核验）

- **上下文按需加载铁律**：首次进入或恢复只读 `SKILL.md` 和 `references/workflow.md`，完成 `PREFLIGHT` 定出当前步骤后，**只准读取当前那一步的 Markdown 文件**，严禁一次性预加载全部 7 份步骤文档！
- **`PREFLIGHT` 知识库三级核验（`workflow.md`）**：
  1. 先查工作区 `AGENTS.md` / 本地目录，再查宿主已配置的插件 / MCP / Skill（如 `dsh-plugin-miliastra-toolbox` 或其他别名服务），**严禁一上来就让用户装插件或回显配置文件中的密钥**。
  2. 定向试读一小段千星客户端 2D UI + Lua 官方接口签名验证真伪（只有 3D 节点图资料或只有摘要缺接口表的不算通过；**绝对禁止调用 3D 节点图的 `miliastra-knowledge` 猜 2D Lua 接口**）。
  3. 在 `docs/production-plan.md` 中严格按三级状态记录：**已配置（Configured） / 本会话可读（Callable/Readable） / 已取得所需官方资料（Sufficient Coverage）**。缺 API 文档时仍可推进步骤 1–4，但在写依赖编辑器 API 的 Lua（步骤 5）前必须向用户精准索取缺失部分。

### 6.3 七步工作流逐阶段规范、核心产物与硬门禁（`01` ~ `07`）

> **全局铁律 1**：**步骤 1–4 严禁打开模拟器、严禁编辑 `.save.json` 存档、严禁运行 `runCase`！**
> **全局铁律 2**：所有试玩记录必须标注 `runtime=html|simulator|device`；HTML 只证明体验，模拟器只证明规则与布局，**模拟器全绿最多只能评为「模拟器候选（Simulator Candidate）」，绝不等于真机通过！**
> **全局铁律 3**：千星 UI 原点在**左下角、Y 轴向上**（基准画布 `mobile-16-9` 1280×720 整屏可见，PC 画布按 `min(canvas/design)` 等比缩放留边），严禁照抄 HTML（左上原点、Y 向下）的 CSS 像素或逐行把 DOM/JS 翻译成 Lua！

| 步骤 | 参考文档 | 准入条件与核心执行动作 | 硬门禁（Gate）与子智能体独立检查 | 标准产物（位于 `workspace/<slug>/`） |
|---|---|---|---|---|
| **1. 策划案** | `01-game-design.md`<br>`game-card.md` | **两道串行确认**：<br>① **先写游戏卡片**：消除“AI 味默认审美”（借鉴 Claude Game Studios art-bible、Cornell CS3152、Anthropic 前端美学、Swink Game Feel、MDA 8 种乐趣、UX Voice & Tone）。含 1 组锚点（7 项）+ 美术/UI/动效/文案/音效 5 组（25 项）共 **32+ 项具体维度** 及 **6 大关键状态金样表**（开局/进行中/首次成功/失败/结算/重开）。每格必写**「具体选择 + 引用锚点的理由」**，须通过**置换测试**（换题材仍成立则重写）；用户未定风格时给 2–3 个至少两维度互斥的方向对比（若用户说“你定”，注明“风格由 AI 推荐”但同样逐格填满）。<br>② **卡片锁定（`locked`）后才写 GDD**：定义唯一核心动词、最短闭环、P0/P1/不做项，每条陈述标注 `HYPOTHESIS` / `CONTRACT` / `UNKNOWN`。 | **[门禁 1A：子智能体审卡片]** 新建不继承历史的 `subagent`（禁 `fork`、禁读其他文件/Skill），**必须分两步且不可颠倒**：① 只看用户原话盲猜各维度的“AI 默认套路值”；② 再打开卡片逐格比对，凡与预测重合却无本作专属理由的打回修改！<br>**[门禁 1B & 1C：用户两次确认]** 用户先确认卡片（标 `locked`，此后改风格必先改卡片），再确认 GDD。 | `docs/game-card.md`<br>`docs/gdd.md`<br>（复杂规则另附 `docs/game-spec.md`）<br>`docs/production-plan.md` |
| **2. HTML 效果展示** | `02-html-prototype.md` | 读取 `locked` 卡片与 GDD，编写可直接打开的网页原型，覆盖关键状态表全部状态；色板、造型、运动性格、世界词表与文案金样严格取自卡片；**卡片未覆盖元素必须做成无风格灰盒**（严禁用紫蓝霓虹渐变、毛玻璃、emoji、“准备好了吗？”补齐）；优先使用本机原神字体；将动效/画面划分为 `must-reproduce` / `can-degrade` / `concept-only`。 | **[门禁 2A：子智能体审 HTML]** 把各关键状态截图（无浏览器工具时给源码并记“未渲染”）+ 卡片交给新 `subagent` 逐状态捉虫。<br>**[门禁 2B：用户试玩确认]** 由用户打开试玩（DSH 无内置网页试玩工具，记录 `browser-run: user`, `runtime=html`）；试玩改动的规则必须回写 GDD。 | `prototype/index.html`<br>`prototype/README.md`<br>`records/playtest.md` (`runtime=html`) |
| **3. TDD 制定测试用例** | `03-test-cases.md` | 在 HTML 体验确认**之后**、写生产 Lua **之前**建立追踪表 `requirement -> rule/invariant -> 场景 -> case -> oracle -> evidence`。使用标准 `qxqy-autotest` (`version: 1`) schema，断言支持 `log`/`control`/`var`/`signal`/`tree`/`lua`（优先级：可见控件状态 > 稳定领域事件 `game_start`/`score <n>`/`fail <reason>`/`restart` > `query.*`）；计时显式用 `dt`，随机须可注入 seed。P0 必含 5 个独立用例：`boot`、`first-success`、`first-fail`、`restart`、`mobile-smoke`（独立 `mobile-16-9` 画布）。 | **[门禁 3：静态 Schema 门禁 & 禁跑模拟器]** 仅做 JSON 静态/schema 校验，状态记为“用例已制定”；**严禁在本步骤打开模拟器或跑 `runCase`**（路径/JSON 报错不算有效 Red）。 | `tests/*.json`（每条用例独立文件） |
| **4. 千星美术参考图与素材** | `04-art-assets.md` | 将卡片风格落地为千星可实现的素材与 **UI 还原规格**（左下原点、锚点 0–1）：<br>• **图片**：仅在用户委托 AI 选图时检索官方静态 UI 图（1,543 张，`100001–100006` 图元代理）与元件图标（2,949 个）；其他图源在模拟器显示缺失框属预览限制，记录目标 ID 待真机核验；按需调用图元拟合 / CSS / SVG 拼图 Skill（高成本拼图先做关键样本）。<br>• **动效**：按中文名选官方界面/全屏动效或控件补间。<br>• **音效**：Agent 无法试听，只写声音语义由用户试听定 ID。 | **[门禁 4：分歧选型门禁]** 多组官方素材均符合卡片时给少量同状态对比请用户拍板；**依然不碰模拟器**。优先规划为“少量基础客户端模板 + Lua 动态实例化”，不在编辑器预搭复杂静态控件树。 | `docs/art-bible.md`（含素材清单与千星坐标 UI 还原规格） |
| **5. Lua 编码实现** | `05-lua-implementation.md` | **首次接入模拟器**（MCP 先 `qxqy_project_open` 拿 `handle`；写操作带 `expectedRevision` 并显式保存）：<br>① 仅预定义少量基础客户端模板，通过 `game.InstantiateClientUIControl` 在 Lua 中动态创建并设属性（规避复杂 UI GIA 导出兼容性风险，且后续改逻辑只需同步 Lua 无需重导 GIA）；`require` 统一用 `"default_import_file/<去.lua映射路径>"`；注意非空内联 `scripts[].source` 优先于磁盘 `path`。<br>② **严格执行 Red -> Green -> Regress**：先搭最小可运行骨架排除路径/挂载/JSON 故障，跑出**有效 Red**（骨架运行正常、仅因目标业务规则未写而失败；新游戏 `first-success`/`first-fail`/`restart` 各至少一次有效 Red），再逐条写规则转 Green 并全量回归。<br>③ 文本框建议 `adaptiveFontSize = true` + 整数 `fontSize/minimumFontSize`；文案与色值集中成常量表对齐卡片；同步维护活文档 `docs/tech-architecture.md`。 | **[门禁 5：有效 Red 证据链]** 必须记录 `case / red reason / failedAt / frame` -> `minimal change / target result / full regression`。 | `main.lua`（及模块）<br>`<slug>.save.json`<br>`docs/tech-architecture.md` |
| **6. 模拟器测试** | `06-simulator-testing.md` | ① 跑通 P0 + 边界用例（`edge-contact`/`input-spam`/`pause-resume`/`restart-twice`/`large-dt`/五画布 smoke）。<br>② Agent 亲自调 `qxqy_studio_play` + `ui_screenshot` + `play_screenshot` 走完开局/成功/失败/重开，集齐 **L0（结构）-> L1（纯逻辑）-> L2（autotest）-> L3（双截图对照卡片关键状态表）-> L4（体验）** 五层证据。<br>③ 执行**子智能体玩家盲测**（见下）。<br>④ 显式保存（MCP 下调 `qxqy_preview_open` 推给 Web 预览）请用户试玩，反馈按 `bug / design / art-content / platform / not-now` 分流。 | **[门禁 6：子智能体黑盒盲测]** 新建看图异构 `subagent`（禁 `fork`、禁读任何文档/源码/Skill），提示词只写**“请直接开始玩”**，只准用 `play(start/pointer/key/step)` + `play_screenshot`（`mobile-16-9` 画布，每次 `step` ~0.5s 慢放看图点像素坐标；**严禁用按控件名触发的 `click`、`get`、`history`、`runCase`、读日志或读文件！**），玩到结算并重开且结束时不 `stop`。主 Agent 先**审计其工具调用清单**（有越界调用当场作废！），再用 `history` + `saveCase` 把盲测轨迹存为回归用例 `blind-1`。此时最高状态仅为**「模拟器候选」**。 | `records/playtest.md` (`runtime=simulator`, 含 `subagent-blind` 盲测报告与截图矩阵)<br>`tests/blind-1.json` |
| **7. 真机试玩验证与修复** | `07-device-validation.md` | ① 编写项目专属 `docs/device-handoff.md`（导入顺序、脚本映射路径、入口挂载对象、待核对模板索引）。<br>② 处理 GIA 导入后的控件索引重映射（对话告知 / 模拟器修改 / 用户手改脚本反向合并三路合一，按 `controlGuidChanges` 语义同步内联+磁盘 Lua 后 `acknowledgeControlGuidChanges`）。<br>③ 可选绑定本机 `default_import_file` 目录，经用户授权用 `qxqy_script_sync` 执行 `save -> preview -> apply` 增量同步（备份至工作区）。<br>④ 收集用户真机试玩证据（`runtime=device`）闭环修复。 | **[门禁 7：真机终审门禁]** 严格区分**「已复制到磁盘」≠「千星编辑器已保存重载」≠「真机试玩通过」**；只有获得 `runtime=device` 证据的目标行为才能标为正式通过！ | `export/*.gia`<br>`docs/device-handoff.md`<br>`records/playtest.md` (`runtime=device`) |

---

## 7. 真机闭环双协议：`control-guid-sync`（索引校准）与 `script-sync`（实机脚本同步）

这两套协议位于 `studio/docs/control-guid-sync.md`、`studio/docs/script-sync.md` 及 `studio/host/{control-guid-sync,script-sync}.js`，解决了千星奇域 2D 开发最痛的“最后一公里”难题：

### 7.1 客户端控件索引校准与 Lua 引用同步协议（`control-guid-sync`）

1. **起因**：千星奇域真实编辑器在导入 `.gia` 资产时，往往会重新分配客户端控件模板、子控件以及服务端「客户端控件容器」的 GUID 索引，导致 Lua 代码中 `game.InstantiateClientUIControl(模板索引, ...)` 或 `prefabIndex` 校验失效。
2. **合法 GUID 区间与分配器（`studio/gia/guid.js`）**：
   - 合法 GIA 索引区间：**`1073741824 – 1077936127`**（十六进制 `0x40000000 – 0x403FFFFF`）。
   - 模拟器自动分配起点：服务端「客户端控件容器」默认优先用 **`1073741847`**（被占则顺延）；普通客户端控件与脚本从 **`1073741850`** 起按当前双资产树 + 脚本集合的最大合法编号 `+1` 递增（不填补中间空洞，越上界直接报错；旧存档非此区间的历史正整数 ID 允许 JSON 读取保存，但导出 GIA 时会原子性拒绝并提示先校准）。
3. **单改与按 GIA 原生前序批量自动填充（`setControlGuid` + `autoFillClientGuids`）**：
   - 单项校准：`patch({ op: "setControlGuid", id, guid, expectedRevision })`（支持客户端模板、客户端子控件及服务端「客户端控件容器」；若服务端容器占用了客户端批量区间号段，可先切到 `server-control-template` 校准容器，再切回客户端批量填充）。
   - 批量校准：同一批客户端模板导入且层级未改时，附加 `autoFillClientGuids: true`，以指定锚点控件的新 GUID 为基准，**按 GIA 原生父先子后（Pre-order）顺序**一次性重算全部客户端模板及子控件索引（绝非简单加固定偏移量！），并在账本中打上同一个 `batchId`。
4. **变更账本 `controlGuidChanges`**：
   - 每次修改自动在存档顶层追加 `{ id, controlAsset, controlId, controlName, oldGuid, newGuid, batchId?, scriptSignature }`。
5. **两条 Lua 代码同步路径**：
   - **路径 A：AI 语义同步（默认推荐）**：
     - 编辑器点「复制提示词给 AI」会先保存完整存档，生成指引让 AI 直接读取磁盘 `.save.json` 顶层的完整 `controlGuidChanges`（避免界面只显示前 20 条或把几千行映射塞进聊天框）。
     - AI 按 `(controlAsset, controlId)` 追踪连续变更链 `A -> B -> C` 得到最终索引 `C`，同时修改存档内联 `scripts[].source`（非空内联试玩优先级高于磁盘文件！）和工作区 `.lua` 文件中的模板索引常量/配置表/调用，**保留同数值但语义无关的 `imageId`、脚本映射 ID 和 `GetClientUIControl` 运行时实例 `Id`**。
     - 核验无残留后调用 `patch({ op: "acknowledgeControlGuidChanges", changeIds: [...], expectedRevision })` 清理账本并保存。
   - **路径 B：Host 事务级全量十进制文本替换（用户显式点击「全量替换脚本索引」时）**：
     - `ControlGuidSync`（`studio/host/control-guid-sync.js`）提供两阶段 patch：`previewControlGuidSync` -> `syncControlGuidReferences({ planId, expectedRevision })`。
     - 先用 `composeControlGuidChanges` 将同控件多次变更合并为 `初值 -> 终值` 映射表（支持同批号段重叠置换而不串号），在完整十进制数字边界上一次性替换所有已登记脚本（界面常显警告“可能错误地替换非索引内容”）。
     - **原子校验与备份回滚**：校验整个存档 + 所有关联 `.lua` 文件 UTF-8 有效性与 SHA-256 `fingerprint`（若内联 `source` 与磁盘 `.lua` 内容不一致则直接拒绝，交由 AI 合并）；写入前把原 `.lua` 和 `before.save.json` 备份到工作区 `.qxqy-guid-sync-backups/<planId>/`，采用 `.tmp` 独占写 + `renameSync` 原子替换，中途任何文件失败立即逆序回滚磁盘文件并保留账本。

### 7.2 实机脚本目录显式复制同步协议（`script-sync`）

1. **本机实机目录自动探测（`discoverScriptDirectories`）**：
   - 自动扫描 `%USERPROFILE%\AppData\LocalLow\miHoYo\原神\BeyondLocal\<UID>\Beyond_Local_Save_Level\<编辑器ID>\external_lua_file\default_import_file`，按目录 `mtimeMs` 降序返回全部账号与关卡候选列表。
2. **存档 v4 持久化结构（不写入 GIA）**：
   - `scriptSync: { version: 1, workspaceDir: "workspace/my-game", clientImportRoot: "C:/.../default_import_file", clientSubdir: "workspace/my-game" }`。
   - 目标路径拼接规则：`<clientImportRoot>/<clientSubdir>/<脚本相对 workspaceDir 的子路径>`，完整保留子目录层级，与 GIA 导入时的脚本映射路径及 `require("default_import_file/...")` 严格对齐。
3. **五道硬安全门禁（`studio/host/script-sync.js`）**：
   - **非镜像白名单**：只同步存档 `assets.scripts` 中显式登记的 `.lua` 脚本（含未挂载的 `require` 模块），绝不递归镜像整个文件夹，绝不删除实机目录中的额外文件。
   - **源码优先级与分歧告警**：沿用试玩规则——非空白内联 `script.source` 优先于磁盘 `script.path`；若两者同时存在且不一致，在 `preview` 行标记 `sourceMismatch: true` 提醒核对。
   - **防软链穿透**：`targetPath` 逐级向上执行 `lstatSync`，实机目标路径任何一级包含符号链接或 Windows 目录联接（Junction）立即抛错拒绝，且工作区脚本目录与实机目录严禁互相包含重叠。
   - **前置状态锁**：① 若存档还有未确认的 `controlGuidChanges`（`pendingGuidChanges > 0`），直接拒绝 `apply`！② `this.controller.assertSavedArchive()` 强制要求当前内存工程已保存到磁盘且磁盘存档哈希未发生外部漂移！
   - **一次性计划指纹与工作区外置备份**：`preview` 生成带 UUID `planId` 和全量 SHA-256 `fingerprint`（涵盖存档、源文件、目标路径及实机原文件哈希）的内存计划；`apply` 必须携带 `{ planId, scriptIds, confirmed: true }`，用完即焚；覆盖实机旧文件前先将实机原字节备份到**工作区内**的 `.qxqy-script-sync-backups/<planId>/<targetRelative>`（绝不污染实机游戏目录），再通过同目录隐藏 `.tmp` 文件 + `renameSync` 落盘，二次复核 `beforeHash` 防并发篡改。

---

## 8. 知识库与美术构建仓库群逆向对比

### 8.1 `dsh-plugin-miliastra-toolbox` (`v0.2.0`) vs 通用 `Miliastra-toolbox` 深度异同对比

| 对比维度 | `duduk233/Miliastra-toolbox`（上游主仓） | `duduk233/dsh-plugin-miliastra-toolbox`（DSH 插件仓） |
|---|---|---|
| **架构角色** | **数据源拥有者与全栈服务端**：包含官方/BBS 爬虫、ChromaDB 向量库、FastAPI 后端（`https://ugc.070077.xyz`）、React 问答前端、69+ SVG 一图流生成 Agent、Python FastMCP 服务及纯 curl 版 Skill | **纯消费端薄插件（无本地语料，打包仅 17KB）**：将上游 HTTP Skill API `POST <baseUrl>/api/v1/skills/miliastra-knowledge/tools/<tool>` 封装为 DeepSeek Harness 原生工具与运行时技能 |
| **技术栈与分发** | Python (`FastAPI`, `FastMCP`, `ChromaDB`) + React/Vite；Docker 部署；对外提供 Streaming HTTP MCP (`http://qx-mcp.070077.xyz`, 默认端口 `8818`，支持 `stdio`/`sse`/`streamable-http`) 与 SkillHub 下载 | TypeScript (`tsdown` 单文件打包为 `lib/index.js` 并入库提交，规避 Node `node_modules` 禁 TS 类型剥离限制)，基于 `@deepseek-ai/cordis` + `dsh-tools` + `dsh-skill` + `schemastery`；发布至 npm `dsh-plugin-miliastra-toolbox@0.2.0` |
| **暴露的 6 个工具** | `mcp/mcp_server.py` 注册 6 个同名工具：`get_node_info`、`list_documents`、`get_document`、`rag_search`（4 个服务端 3D 节点图工具）+ `list_client_documents`、`get_client_document`（2 个 2D+Lua 客户端分流语料工具，读取 `Miliastra-knowledge/client/` 下 10 篇文档） | `src/tools.ts` 注册**完全同名的 6 个原生工具**，但额外增加了：① 前端语义校验 `requireQueries`（拦截空数组/空白字符串及 `top_k` 越界 1–20）；② 全部标记 **`host: 'independent'`**（在 DSH 0.3+ 切换 SSH 远端宿主时仍能跨主机正常调用）；③ `cordis.yml` 支持配置 `baseUrl`、`timeoutMs`（默认 30000ms）和 **`clientTools: false` 硬开关**（彻底不注册 2 个 Lua 客户端工具） |
| **双 Skill 场景隔离机制** | `skills/miliastra-knowledge/` 与 `skills/miliastra-knowledge-lua/`（各含 `SKILL.md` + `references/tools.md`），**纯 `curl` 调用范式**（要求 Agent 具备 bash 能力自行拼 HTTP POST 解包 `data.result`） | `skill.md` 与 `skill-lua.md` 通过 `ctx.skills.register({ source: 'runtime' })` 动态注入，采用**「原生工具优先 + HTTP curl 兜底」双模范式**。依靠两个 Skill 严格分流：3D 节点图加载 `miliastra-knowledge`（感知不到客户端工具），2D+Lua 游戏制作加载 `miliastra-knowledge-lua`（唯一入口调用 `list/get_client_document`，且明确声明 10 篇客户端文档无需 `rag_search`） |
| **版本兼容矩阵** | 通用 MCP 客户端 / 任意支持 `SKILL.md` + bash curl 的 Agent | `engines.dsh` 与 `peerDependencies` 同步声明 `^0.1.0-rc.6 \|\| ^0.2.0-rc.1 \|\| ^0.3.0-alpha.1`；源码内联 `SkillApiJson` 类型避免跨 0.1/0.2 `@deepseek-ai/dsh-util-values` 搬家导致编译断裂 |

### 8.2 美术构建双引擎：`Miliastra-toolbox-primitive-shape` 与 `Miliastra-image-editor-webui`（含 `miliastra-image-css-builder`）

在七步工作流的**步骤 4（千星美术参考图与素材）**和**步骤 5（Lua 编码实现）**中，当官方现成静态图片不够表达自定义立绘、图标或复杂 UI 组件时，生态通过以下两座美术仓库无缝衔接：

1. **位图自动拟合引擎：`duduk233/Miliastra-toolbox-primitive-shape`（在线版 `https://qx-img.070077.xyz/`）**
   - **算法双核**：
     - 服务端/CLI（`fill_shaper.py` + `primitive_backend.py`）：基于软权重（PNG alpha 通道 0~1 权重 + 空白区 `spill_penalty` 溢出惩罚）的爬山随机优化（默认 400 图元、24 候选、48 轮爬山）+ 亚像素抗锯齿光栅化，用椭圆、矩形、等边三角形拟合任意图片。
     - 浏览器纯本地模式（`web/wasm/primitive.wasm` + 纯 JS 笔触式引擎 `web/stroke_engine.js`）：图片不上传服务器，利用 16×16 误差块 + RGBA 结构张量切向引导 + 三轮坐标下降 + 自顶向下可见贡献重求色拟合实心旋转椭圆。
   - **多路千星原生导出**：
     - **图片素材组 GIA**（经典模式 / 超限模式互转，映射冒险币 `10005009`、七元素徽章 `20001281~20001287`、各类箱子/墙体/积木立方体等 3D 元件，或转 Lua `gia_lua.py`）。
     - **客户端「容器节点」控件模板 GIA（`client_ui_export.py`）**：纯 Python 生成，根即为客户端容器节点，子控件用静态图片 `100001`（矩形）、`100002`（圆/椭圆）、`100003`（三角形）拼成，无需写一行脚本即可导入作为客户端控件模板！
     - **客户端 Lua 绘制脚本（`lua_export.py`）**：生成 `PALETTE` + 8 字段 `ELEMENTS` 表，只需把 `IMAGE_PREFAB_ID` 填为“仅存为模板”的图片控件模板索引，挂到空客户端容器上即可在 `OnStart` 自动绘制、`OnDestroy` 自动清理（自动完成顶部原点质心到千星左下原点包围盒中心 `cy = IMG_HEIGHT + center.y * scale` 的坐标变换）。
     - **下游无缝接力格式**：导出带 `-miliastra-canvas-size: WxH; -miliastra-canvas-fit: lock;` 的 **CSS**（防止越界图元撑大画布导致整体平移错位）与扁平 `elements` **JSON**，可直接拖入 `Miliastra-image-editor-webui` 二次精修！

2. **外部 UI 画布编辑器与三大美术 Skill 仓库：`duduk233/Miliastra-image-editor-webui`（在线版 `https://qx.070077.xyz/`，本地端口 `8439`）**
   - **定位破案**：用户要找的 **`miliastra-image-css-builder`** 并非独立仓库，而是位于 **`duduk233/Miliastra-image-editor-webui/skills/`** 目录下（由 `.github/workflows/sync-skills-to-skillhub.yml` 自动同步至 SkillHub）！该目录共包含 3 个配套美术 Skill：
     - **`miliastra-image-css-builder`（`v1.0.14`）**：教 AI 用受控 CSS 图元子集（`.shaper-container` + `-miliastra-canvas-size` + `-miliastra-canvas-fit: lock` + `.shaper-element.shaper-eN` 中心坐标 `translate(-50%,-50%) rotate(Ndeg)`）构建可被 `parse_css_scene` 100% 无损解析的场景——涵盖矩形、椭圆（`border-radius:50%`）、等腰三角形/四角星/五角星（精确 `clip-path: polygon(...)` 模板）、圆环（精确 `radial-gradient` 0.8 内外径比）、原生富文本文本框（`-miliastra-type: textbox` 等 11 个扩展属性）以及六位官方素材图片（`-miliastra-image: <ID>`、基础/九宫格拉伸 `basic|stretch`、乘色染色与三轴旋转 `-miliastra-rotation-x/y/z`），并详列 13 类静默导入陷阱。
     - **`miliastra-image-svg-builder`（`v1.0.11`）**：面向轴对齐简单图形（`<rect>`/`<circle>`/`<ellipse>`/三点包围盒 `<polygon>`/`<image>`/`<text>`）生成 `parse_svg_scene` 可导入的 SVG。
     - **`miliastra-image-asset-selector`（含 `scripts/download_asset_pack.py`）**：指导 AI 通过页面 WebMCP（`list_asset_categories` -> `list_asset_uses` -> `search_assets` -> `get_asset_info` -> `preview_assets` 48 宫格带 ID 棋盘格总览 -> `prepare_asset_pack`）或本地 Python 脚本调用 `POST /api/library/assets.zip` 下载官方素材包看图选型，再批量拼装 UI（支持嵌套图元组、Lua 遮罩羽化、元件 `Enum.ImageSource.Prefab` 与 Spine JSON 骨骼动画烘焙导出为客户端 Lua 或容器节点 GIA）。

---

## 9. 终极对比：DeepSeek Harness 方案相比普通 MCP + Web 模式到底多了哪些封装？

虽然底层引擎（`qxqy-studio`、`client/lua-runtime`、`server`、`qxqy-editor-ui`）100% 同源共享，但 **DeepSeek Harness（`dsh-plugin-beyond-simulator` + `dsh-plugin-miliastra-toolbox`）** 相比在普通 AI 客户端（如 Codex / OpenCode / Claude Code）中手工挂载 **`beyond-simulator-mcp` + `beyond-simulator-web`**，在架构上多出了 **8 层深度系统级封装**：

| 维度 | 普通 `beyond-simulator-mcp` + `beyond-simulator-web` 模式 | DeepSeek Harness (`dsh-plugin-*`) 全家桶方案 |
|---|---|---|
| **1. 进程模型与内存一致性** | **双进程分离，内存不互通**：MCP 与 Web 是两个独立 Node 进程，各自持有独立的 `SimulatorController` 与 Worker。AI 在 MCP 中 `patch` 后，必须显式 `qxqy_project_save` 落盘，再调 `qxqy_preview_open`（或靠 Web `/` 页 700ms 轮询）才能在只读预览页看到；且 Web `/editor` 编辑页与 MCP 完全不共享未保存状态，极易发生双端改写冲突。 | **单宿主同进程共享内存控制器**：AI 工具与右侧「模拟器」可视化编辑器共用同一个进程内的 `Registry` 和**同一个 `SimulatorController` 实例**！AI 调一次 `qxqy_studio_patch`，用户在右侧编辑器实时看到控件变化；用户在编辑器手拖控件或改 GUID，AI 调 `qxqy_studio_get` 立即读到最新内存快照，无需写盘中转，也没有 `handle` 概念（12 工具精简为 8 个无句柄工具）。 |
| **2. UI 面板与会话生命周期绑定** | 需用户自行开终端启动 `beyond-simulator-web`、手动传相同的 `--workspace`、自己打开浏览器管理标签页；多项目切换需改命令行重启。 | **原生会话插槽（`conversation.view`）+ 自动工作区溯源**：通过 `window.__ModuleLoader__` 复用宿主 React，在每个对话旁直接嵌入「模拟器」页签；自动读取 `Session.header.cwd`（冷历史会话自动查 `sessionPersistence.stat`）绑定工作区，最多缓存 32 个对话的独立沙箱，随插件卸载由 Cordis `ctx.effect` 自动优雅回收全部 Worker。 |
| **3. 截图多模态链路** | MCP 返回 base64 PNG image content，取决于外部客户端是否支持渲染 MCP 工具返回的图像块。 | **直通宿主 `attachments.saveImage` 附件服务**：进程内 `@napi-rs/canvas` 出图后直接写入 DSH 附件存储生成 `attachmentId`，无需打开/保持「模拟器」标签页即可向主 Agent 和看图子智能体喂入高清帧截图。 |
| **4. 开箱即用的 Agent 平面编排（`wonderland-lua-builder`）** | **零预设编排**：MCP 只暴露工具，不带 System Prompt，也不带 Skill；用户必须自己把 `skills/qxqy-game-studio/` 拷进本地目录并手动写提示词让 AI 去读。 | **一键注入完整 Cordis Agent 预设（「千星 2D+Lua 游戏制作」）**：内置 4.5KB 导演级 Persona、64KB `AGENTS.md` 读取、8192 字符工具大输出自动裁剪器（`tool-result-pruner`，专治 `studio_get` 大 JSON 爆上下文）、强制 `exit_plan_mode` 审批的千星专属 Plan Mode、64 轮 `tool-ralph` 循环以及 PTC 工作流引擎。 |
| **5. 异构看图子智能体审稿与黑盒盲测闭环** | 取决于外部客户端是否有子代理机制；即便有，通常也无法在配置层声明“挑选另一个带视觉能力的异构模型”或精细审计子代理工具调用。 | **原生声明 `subagent`（`modelSelection: true`, `modelDiscovery: true`）**：主 Agent 可调用 `list_subagent_models` 专门挑选异构视觉模型启动无历史污染的 `spawn` 子智能体，完成卡片两步盲猜默认值审稿、HTML 视觉审稿，以及步骤 6 的纯像素坐标慢放玩家盲测，并由主 Agent 审计调用日志后一键固化为 `blind-1` 回归用例。 |
| **6. 运行时 Skill 自动注册与双语料隔离** | 需手动下载并摆放 `qxqy-game-studio`、`qxqy-simulator`、`miliastra-knowledge-lua` 等多个 Skill 目录，容易混入 3D 节点图语料误导模型。 | **插件级 `ctx.skills.register({ source: 'runtime' })` 自动挂载**：安装两个 DSH 插件即自动注册 `qxqy-simulator`、`qxqy-game-studio`（通过包路径重定标 `customSkillDirs`）、`miliastra-knowledge` 与 `miliastra-knowledge-lua`，并在 Persona 层硬性封杀 3D `miliastra-knowledge` 串扰。 |
| **7. 快速上手教学副本隔离（Quick Start）** | Web `/editor` 按浏览器 `sessionStorage` 创建独立教学会话 ID。 | **真实对话级双槽热切换（`row.original` / `row.lesson`）**：在不伪造虚假 Harness 聊天会话的前提下，为当前对话挂载独立内存教学副本（默认建议保存至 `tutorials/flappy-fish-<hash8>.save.json`），HTTP、AI 工具和试玩页同步切换到教学副本，点「返回原工程」零损恢复原开发现场。 |
| **8. 跨平台打包与宿主崩溃免疫** | 常规 npm 全局安装，依赖外部 `protobufjs`。 | **Git 源码直装（`prepare` 钩子）+ 内联 `protobufjs` + Worker `execArgv: []` 隔离**：支持 `dsh plugin add github:duduk233/miliastra-beyond-simulator` 免发版源码构建安装；彻底免疫 DSH Desktop CommonJS `protobuf.parse` 污染与 PTC 模式 `--input-type=module` 导致的 Worker 崩溃，并内置 0.2.1/0.2.2 `list-agents` 动态兼容探针保障历史 `.jsonl.zstd` 会话无损恢复。 |

# 更新日志

本文件记录 **Antigravity Miliastra Simulator**（`antigravity-miliastra-simulator`）的全部重要变更。每次提交前请先将本次改动写入 `[Unreleased]` 区块，每条保持简体中文、1～3 句话以内。

## [Unreleased]

## [1.6.7] - 2026-12-31

### 新增
- **设置面板接入伴生插件「千星奇域工具箱」检查与一键更新**：在顶栏「⚙ 设置」面板新增伴生插件区块，复用 GitHub Contents API 优先 + raw 降级的检测逻辑，支持跳转到工具箱仓库主页、检查更新、浅克隆覆盖安装（自动保留用户自定义 MCP 地址）并独立刷新 `miliastra-toolbox` MCP。

### 优化
- **「拉取更新并重启」按钮改为仅在有新版本时显示**：模拟器本体与伴生工具箱的更新按钮默认隐藏，未检查、已是最新、未安装、检查失败及更新完成后均保持隐藏，仅在检测到新版本时展示。

## [1.6.6] - 2026-12-30

### 修复
- **优化检查更新版本号实时性**：`lib/router/plugin-updater.mjs` 改为优先调用 GitHub Contents API（约 60 秒缓存）获取远端 `package.json` 与 `RUNTIME_LOCK.json`，失败或限流时再回退至 `raw.githubusercontent.com`（解决刚发版后 5 分钟内仍显示旧版本号的 CDN 缓存延迟）。
- **修复设置面板「GitHub 主页」按钮点击无反应的问题**：将 `studio-app-html.mjs` 中误写的 `rpc('ui/open-link')` 修正为 `rpcCall('ui/open-link')`，并在 `window.open` 被 iframe 沙箱拦截时自动复制仓库链接到剪贴板并给出明确提示。

## [1.6.5] - 2026-12-30

### 新增
- **顶栏「Mod」按钮升级为「⚙ 设置」面板并支持一键拉取更新**：新增零依赖模块 `lib/router/plugin-updater.mjs` 与 `app_gil_workbench` 的 `check_plugin_update` / `update_plugin` 动作（同步暴露 sidecar `/__qxqy_plugin/status` 与 `/__qxqy_plugin/update`），点击设置即可配置 Mod、跳转 GitHub 仓库主页、检查最新版本，或通过临时浅克隆自动拉取安装并延迟重启插件；`scripts/install.ps1` 与 `scripts/install.sh` 一并补齐 `package.json` 部署复制。

### 调整
- **同步上游 `miliastra-beyond-simulator` 至 `npm-2026-12-29-1`（`1.1.2`）**：将 `RUNTIME_LOCK.json` 与全局 `beyond-simulator-mcp` / `beyond-simulator-web` 升级并锁定至 `1.1.2`，同步更新 `skills/` 与 `skills/UPSTREAM_LOCK.json`（提交 `d965c94740`），同时对齐 `README.md` 与 `tests/smoke.test.mjs`。
- **适配 `1.1.2` 双渲染 Mod 混淆锚点**：`mods/mask-enable-fill.mod.mjs`（v1.4.0）与 `mods/nonmask-primitive-radial90.mod.mjs`（v1.3.0）新增 `beyond-simulator-web 1.1.2` Profile，叠加补丁实测通过且保留旧版本兼容。
- **补充 `hideImage` 字段解析**：`lib/gil-parser/save-bridge.mjs` 对齐上游 `gia/codec.js` 新增解析图片配置字段 `517`（`node.hideImage`）。

### 修复
- **兼容上游 `1.1.2` 精简快照返回与新增工具门禁**：`bin/mcp-workspace-router.mjs` 与 `lib/router/app-handlers.mjs` 内部读取版本号的 `qxqy_studio_get` 改为传 `fields: ['version']` 并优先读取 `.version`；`scripts/qxqy-hook-engine.mjs` 的 Gate B `simTools` 补齐 `qxqy_studio_query` 与 `qxqy_studio_batch` 拦截。

## [1.6.4] - 2026-12-27

### 修复
- **修复多提取目录场景下误选中旧存档的问题**：`lib/gil-workbench/state.mjs` 解析 `/api/state` 时补齐 `activePath` 字段读取（最高优先级），并将离线回退排序改为按 `mtimeMs` 降序；`script_sync_from_disk` 优先使用右侧编辑器当前会话的 `storage.path`，「📎 附带对话」点击前先刷新最新工作台状态并优先采用服务端返回的活跃存档路径。

## [1.6.3] - 2026-12-27

### 新增
- **`qxqy_live_control` 新增 `script_sync_from_disk` 一键同步动作**：修改磁盘明文 `lua/*.lua` 后可直接调用该动作自动补齐 `qxqy-sim-compat` 兼容层、写回 `.save.json` 并热重载右侧模拟器（可选 `autoPlay: true`），消除手工 diff 与临时同步脚本开销。
- **暴露明文 Lua 路径映射与兼容层说明**：`lib/gil-workbench/state.mjs` 新增 `resolveSaveScriptDiskMapping`，在 `status` 与 `editor_get(summary)` 中直接返回明文 `.lua` 路径及工作流提示；`editor_get(section="scripts")` 在存在明文文件且脚本体量较大时默认仅返回路径摘要，避免超大转义 JSON 落盘。
- 支持通过可选环境变量覆盖静态资源源地址及指定本地离线安装源，默认行为与界面展示保持不变。
- **安装脚本默认联动部署 `antigravity-miliastra-toolbox`**：`scripts/install.ps1` 与 `scripts/install.sh` 现在会自动安装伴生知识库插件（优先使用同级本地目录，找不到时浅克隆远端仓库，失败仅告警不中断），同时提供 `-SkipToolbox` / `SKIP_TOOLBOX=1` 跳过开关。
- **补充伴生插件仓库链接**：在 `README.md` 简介与快速安装说明中补上 `https://github.com/fengzhou0w0/antigravity-miliastra-toolbox` 链接及联动安装提示。

### 优化
- **「📎 附带对话」按钮移回「.gil 工作台」左侧并升级上下文内容**：将按钮从 `#inst-panel` 移回顶栏右侧紧邻 `.gil 工作台` 左侧，点击后始终复制含实例、存档、明文 Lua 路径、兼容层说明与直连操作指引的上下文到剪贴板（宿主支持时同步挂载上下文胶囊），让 AI 粘贴后即可直达修改。
- **置顶右侧直连 3 步热改指南**：同步更新 `rules/AGENTS.md`、`scripts/sync-upstream-skills.mjs` 与 `skills/qxqy-simulator/SKILL.md`，优先引导 AI 走 `status -> edit_file -> script_sync_from_disk` 最短路径。
- **美化 `README.md` 顶部排版**：将 `assets/logo.svg` 图标嵌入 `README.md` 头部，采用居中标题、左图右文简介、居中快捷链接与徽章栏布局。

## [1.6.2] - 2026-12-26

### 修复
- **Sidecar 反代转发与跨站安全加固**：修复 `POST /editor/api/review` 与 `/editor/api/video` 拦截后未发送已缓冲请求体导致的挂起问题，并新增端到端转发测试。拆分独立的下载落盘 Token（与管理级 `SIDECAR_CSRF_TOKEN` 隔离），收紧 `isAllowedLoopbackRequest` 与敏感 GET/SSE 端点的 CORS/Token 校验，拦截跨站加载 shim 脚本与非法 `/__qxqy_mod/<id>.js` 路径，并修复并发启动竞态与 Windows 退出异步 `taskkill` 遗留僵尸进程问题。
- **Router、帧守卫与门禁补漏**：`frame-guard.mjs` 超限截断时改为将 `type: "image"` 截图落盘至 `.qxqy-mcp-cache/` 避免静默丢图，并修复 `serializeSafeRpcMessage` 误将超长 `error` 帧改写为成功 `result` 的问题。`mcp-workspace-router.mjs` 统一 Windows 大小写不敏感覆写保护、补齐退出回调归属校验与 JSON-RPC 整数错误码，收紧 `app_gil_export_staged` 的 `staged-gil/` 目录边界；`qxqy-hook-engine.mjs` 补齐 `qxqy_live_control`、`app_gil_workbench` 等工具的 Gate A/B/D 拦截。
- **`.gil`/`.gia` 解析器边界与垫片剥离一致性**：抽离共用的 `lua-compat-shim.mjs` 修复 `gia-bridge.mjs` 回写时漏剥对齐枚举与行内 `pcall` 垫片的问题；为 `.save.json` / `--patch-file` 脚本加载增加工作区边界沙箱（CLI 保留 `--allow-external-paths`）；收紧 `protobuf.mjs` varint 溢出与 `FIXED32`/`FIXED64` 长度校验，`verifyInjectedGil` 补检意外新增顶层字段，并将 `injectGiaFileIntoGil` 改为原子写盘。
- **前端与跨平台脚本健壮性**：`studio-app-html.mjs` 增加 `postMessage` 来源、`studioUrl` 同源校验与内联脚本 JSON XSS 转义；`game-dir.mjs` 移除个人硬编码路径并支持识别国际服 `GenshinImpact.exe`；`runtime-lock.mjs` 修复 Windows 盘符大小写不一致时的 CLI 入口静默失效，`install.ps1` / `install.sh` 补齐退出码与数组引用校验。

### 优化
- **工作台扫描性能与原子写清理**：`lib/gil-workbench/state.mjs` 为 `scanFilesByExt` 增加遍历目录/条目上限，仅实时扫描当前活跃 `.gil` 目录以防大目录阻塞路由主线程，并优化临时文件随机后缀与 `finally` 清理。
- **版本动态对齐与冗余清理**：路由与 MCP App 握手版本号改为动态读取 `package.json`（消除硬编码 `1.4.2`），对齐 `tool-definitions.mjs` schema 枚举，移除 `GEMINI_TASK.md` 过时交接文档与未使用死代码，修正 `README.md` 与 `release.yml` 链接。

### 新增
- **游戏目录版本驱动的从零构建 `.gil`**：`lib/gil-parser` 新增 `game-dir.mjs`、`blank-skeleton-data.mjs` 与 `blank-gil.mjs`（并暴露 `create-blank` / `create-from-gia` CLI），自动读取本地原神 `config.ini` 的 `game_version` 写入 `f43`，默认按超限模式（16 人槽位与阵营关系）生成完整空白 `.gil` 并将 `.gia` 无损装配入包。
- **工作台清除 `.gil` 挂载与一键新建导出**：左侧「可视化提取」新增「清除挂载」按钮（`clear_target`，带防回弹状态标记）；未挂载 `.gil` 时，右侧「回写与导出」自动切换为「一键导出全新 .gil」（`export_new_gil`），直接生成全新 `.gil` 到工作区 `gil-exported/`。
- **AI 工具链支持从零导出 `.gil`**：`qxqy_gil_inject_ui` 的 `targetGilPath` 改为可选并新增 `createBlank` / `blankMode` / `levelName` / `gameDir` / `gameVersion`，`qxqy_live_control` 的 `gil_workbench` 同步支持 `clear_target` 与 `export_new_gil`。

## [1.6.1] - 2026-12-26

### 新增
- **`qxqy_live_control` 内置 `play_screenshot` 与 `play_annotate`**：将试玩截帧与 AI 双向批注直接收口到已启用的 `qxqy_live_control` 工具中，无需依赖独立的 `qxqy_studio_play_screenshot` / `qxqy_studio_play_annotate` 工具开关即可完成双向批注闭环。
- **右侧面板自动弹出批注与回放视图**：`switch_view` SSE 新增 `review` 与 `video` 视图分支，AI 调用 `play_annotate(show)` 后可自动在右侧模拟器面板直接打开对应批注页。

## [1.6.0] - 2026-12-26

### 新增
- **同步上游 `1.1.1` 运行时与技能**：将 `beyond-simulator-mcp`、`beyond-simulator-web` 与 `RUNTIME_LOCK.json` 升级至 `1.1.1`，并同步 `skills/` 至上游 `eb1cf19bbc`（支持试玩视频录制与回放时间点批注）。在 `SESSION_SHIM_JS` 中隔离 `/editor/play?video=1` 回放页，防止污染当前编辑器会话。
- **适配 `1.1.1` 渲染器 Mod 锚点**：为 `mask-enable-fill`（`v1.3.0`）和 `nonmask-primitive-radial90`（`v1.2.0`）新增 `beyond-simulator-web@1.1.1` 压缩符号锚点，并保留 `1.1.0` 与 `1.0.x` 兼容。
- **Sidecar 零粘贴批注拦截与 `annotation_get`**：反代层自动拦截 `POST /editor/api/review`、`POST /editor/api/video` 与试玩页剪贴板批注提示词，缓存至 `/__qxqy_live/annotations` 并广播 SSE `annotation_updated` 事件。右侧面板静默更新对话上下文，AI 可直接调用 `qxqy_live_control({ action: "annotation_get" })` 读取最新批注而无需用户手动粘贴。
- **仓库维护约定（`AGENTS.md`）**：新增本仓库专属维护规则，明确上游同步下游全量对齐、自动部署推送流程，以及全中文精简变更日志规范。
- **`.gil 工作台` 历史清空与详情行折叠**：在历史记录面板增加「清空」按键（`clear_history`），支持一键清空全部或当前目录操作历史且不删除磁盘文件；并在 `.gil 目录` 左侧新增折叠按钮，用于展开/收起关卡、控件、容器/模板等详情行，默认收起以节省空间。

### 修复
- **移除右上角插件菜单中重复的「千星模拟器」入口（`sidecars/web/sidecar.json`）**：将本地反代 Sidecar 改为纯后台服务（`has_web_ui: false` 并移除 `ui_config`），仅保留功能完整的 MCP App（`open_qxqy_studio`）菜单入口，避免出现两个同名入口且上方裸页面无工具栏的问题。
- **隔离并忽略 `.qxqy-mcp-cache/` 缓存目录**：在 `.gitignore` 中补充 `.qxqy-mcp-cache/` 与 `.qxqy-*-tmp-*`，并在 `frame-guard.mjs` 落盘时自动写入 `.qxqy-mcp-cache/.gitignore`，防止本地大快照缓存再次误提交。同时在仓库 `AGENTS.md` 与下游分发规则 `rules/AGENTS.md` 同步补充第三方 `.gil` 样本与 MCP 运行时缓存的保密及严禁提交红线。
- **修复插件概览页徽章被放大（`README.md`）**：将顶部 4 个 `shields.io` 图片徽章改为带 `height="20"` 的内联 `<p><a><img></a></p>` 写法，既保留图片徽章，又避免被 Antigravity 插件概览页拉伸为全宽大图。
- **提升 `.gil 工作台` 下拉框与输入框对比度**：为 `select` / `input[type="text"]`（尤其是卡片内的目标 `.gil` 和当前存档下拉框）设置与背景区分明显的深灰底色、清晰边框、hover/focus 状态及深色 `option` 兜底，解决未选中时与黑色背景融为一体的问题。

### 调整
- **精简右侧面板顶栏按钮（`lib/gil-workbench/studio-app-html.mjs`）**：移除顶栏冗余的「🔄 同步」按钮（底层 `reload_editor` 事件与接口保持兼容），并将「📎 附带对话」与「推送 GUID」改为普通次要按钮移至实例抽屉最右侧，让顶栏更聚焦于高频操作。
- **同步上游图片编辑器提交锁（`skills/UPSTREAM_LOCK.json`）**：将 `duduk233/Miliastra-image-editor-webui` 锁版本更新至 `88db7c3`（包含图片留白/切片对齐与画布批注相关提交），并对齐 `rules/AGENTS.md`、`README.md` 与 `tests/smoke.test.mjs`。
- **对齐上游 1.1.0 `mirrorCenter` 结构（`lib/gil-parser/save-bridge.mjs`）**：补齐 `notificationTemplates` 与 `notifications` 等完整五键默认结构，并同步更新 `README.md`、`RUNTIME_LOCK.json` 与对应测试断言。
- **精简全部发行版说明（`CHANGELOG.md`、`docs/release-notes/*.md`）**：将 `v1.0.0`～`v1.5.0` 全部发行说明重写为简体中文并压缩到每条 1～3 句话，并同步更新了线上全部 13 个历史 GitHub Release 页面。
- **优化 `README.md` 与发行标题**：主标题改为「反重力千星模拟器」，补充上游核心内容，将 7 个核心模块拆为独立 `##` 章节并按各自特点排版，最后参考上游风格重写分级文档树。

## [1.5.0] - 2026-12-20

### 新增
- **锁定上游 1.1.0 运行时与技能**：固定依赖为 `beyond-simulator-mcp@1.1.0` 和 `beyond-simulator-web@1.1.0`，并在锁文件与文档中记录上游更新日志地址。同时同步了 `qxqy-simulator` 与 `qxqy-game-studio` 两个上游技能。
- **对齐上游 1.1.0 新特性**：在 `SESSION_SHIM_JS` 中隔离 `/editor/play?review=1` 批注页，防止污染当前编辑器会话。门禁 Gate B 与规则文档同步补齐了 `qxqy_studio_play_annotate` 和 `gia-server` 导出说明。

### 调整
- **Mod 兼容升级与精简**：将 `mask-enable-fill` 升级至 `v1.2.0`、`nonmask-primitive-radial90` 升级至 `v1.1.0`，兼容 `1.1.x` 与 `1.0.x`。因上游 `1.1.0` 已修复子节点排序，移除了 `fix-sibling-order.mod.mjs`，仅保留后端 Mod 注入能力。

### 修复
- **提升右侧面板 Mod 开关稳定性**：增加 `ownsFixedPort` 守卫防止副 Sidecar 覆盖 `proxyToken`，为 `/__qxqy_mods/toggle` 补齐 `OPTIONS` 预检并支持直连回退。同时将后端开关请求超时从 `5000ms` 提高到 `15000ms`，并在状态栏提示完整错误信息。

## [1.4.6] - 2026-12-18

### 新增
- **MCP 单帧保护与下游自动恢复**：超大的工具响应会自动落盘到 `<workspace>/.qxqy-mcp-cache/` 并返回精简摘要，避免撑爆单帧传输上限。下游 `beyond-simulator-mcp` 崩溃或超时时，路由器会自动重启进程并重试。
- **Sidecar 实时会话追踪与 SSE 总线**：升级 `SESSION_SHIM_JS` 自动注册活动会话并采集前端报错。新增 `/__qxqy_live/*` 系列接口和 SSE 事件通道，支撑左右面板实时联动。
- **统一实时控制工具 `qxqy_live_control`**：支持 AI 直接读取或修改右侧正在运行的模拟器会话，覆盖编辑器分片读写、试玩操控、日志抓取、页面跳转、Mod 开关、实例管理与重连。

### 调整
- **规则与冒烟测试**：在 `rules/AGENTS.md` 中补充 `qxqy_live_control` 与缓存保护说明，并新增对应冒烟测试。

## [1.4.5] - 2026-12-17

### 新增
- **内置 `nonmask-primitive-radial90` Mod**：对非遮罩内置基础图形跳过 `Radial90` 填充裁剪，修复局部装饰缺失问题。该规则可在工具栏 Mod 下拉菜单中独立开关。

### 调整
- **文档与测试**：在 `README.md` 中补充该 Mod 说明，并增加冒烟测试覆盖。

## [1.4.4] - 2026-12-17

### 新增
- **非侵入式模拟器 Mod 系统**：支持在不修改上游 `node_modules` 的前提下热补丁资源和注入同源脚本，并提供状态查询、开关接口与持久化状态文件。工具栏新增带启用计数徽标的 Mod 下拉开关，切换后自动刷新视图。
- **内置 `mask-enable-fill` Mod**：在渲染期恢复合成遮罩节点的填充元数据并补齐填充裁剪逻辑。

### 调整
- **文档与安装脚本**：在 `README.md` 中说明 Mod 机制，并将 `mods/` 纳入 `install.ps1` 与 `install.sh` 部署流程；安装脚本在目录被占用时自动回退为原地覆盖。

## [1.4.3] - 2026-12-17

### 修复
- **修复 Sidecar 代理提前中断 `POST` 请求**：将上游中断监听从 `req.once('close')` 改为 `res.once('close')`，解决请求体读完后误杀待响应请求导致 `502 socket hang up` 的问题。

## [1.4.2] - 2026-12-17

### 修复
- **存档级 Lua 静态对账修复**：修复 `auditGilLuaReferences` 未读取 `save.assets.scripts` 的问题，确保 `serverGet`/`serverSend` 检查能正常扫描内联脚本。
- **UI 置入 Diff 统计对齐**：修复 Diff 计算读取旧字段的问题，现可准确输出 GUID 重映射、控件类型与挂载脚本变化。
- **工作台上下文与按钮状态修复**：修复“附带对话”丢失工作区路径的问题，同步“删此提取”按钮禁用状态，并统一使用带降级的剪贴板复制函数。
- **门禁 Gate A 安全加固**：规范化 `read_file` 路径参数并校验前缀以防路径穿越，增加 stdin 解析兜底与临时文件清理。
- **Protobuf 解析边界校验**：增加字段号上限校验，并对超出安全整数范围的变长整数保留 `BigInt`。

### 优化
- **工作台缓存与原子落盘**：为 `.gil` 摘要增加 LRU 缓存、消除重复状态构建，并将状态文件改为原子写入。
- **Sidecar 安全与空闲回收**：管理接口接入 `X-QXQY-Token` 防 CSRF 校验与工作区白名单，新增 30 分钟空闲后端回收与断连清理。
- **MCP 路由与安装脚本可靠性**：增加可配置 RPC 超时与初始化失败恢复，并对齐 `install.ps1` 与 `install.sh` 的目录清理行为。

## [1.4.1] - 2026-12-16

### 新增
- **已提取存档清理**：新增 `cleanup_extracted` 动作以及“删此提取”“清理旧提取”按钮，可在保留当前选中存档与外部手动存档的前提下清理临时目录。

### 调整
- **精简工作台顶部工具栏**：移除冗余标题，将实例管理收纳进可折叠抽屉，并优化视图切换按钮组与状态消息区布局。

### 修复
- **修复沙箱导出落盘失败**：在 `DOWNLOAD_SHIM_JS` 中拦截 `URL.createObjectURL` 并延迟回收，直接从缓存 `Blob` 读取数据，解决 `Failed to fetch` 问题。

## [1.4.0] - 2026-12-16

### 新增
- **上游 1.0.x `serverLogic` 全量转换**：将 `.gil` 自定义变量和信号正式映射为 `serverLogic.variables.defs` 与 `signalSchemas`，支持全部 23 种变量类型与 1–16 人配置推断。新增玩家保留变量名保护和脚手架生成，并补齐信号监听器玩家作用域校验字段。
- **`.gil` 只读上下文深度解析**：新增顶层 `f11` 关卡人数与阵营计数解析，并增强默认值解码以支持 `Vector3`、各类列表与 `Dict` 类型。
- **CLI 与 MCP 人数参数**：为 `extract-ui` 命令及相关工具新增 `playerCount` 和 `--no-server-logic` 选项。

### 修复
- **UI 控件还原对齐上游 1.0.x**：将模板引用解码为可编辑的 `referencedPrefabId`，对齐界面与全屏动效字段，并修复 `RectTransform` 中 `scale`/`pivot` 零分量被误回退的问题。

## [1.3.2] - 2026-12-16

### 新增
- **支持新版稀疏空白 `.gil`**：识别 `f34` 存档格式标记，并在向缺少默认布局的稀疏空白存档注入 UI 时自动补齐标准默认布局根节点。

### 调整
- **升级上游运行时至 `1.0.x`**：固定依赖为 `beyond-simulator-mcp@1.0.1` 与 `beyond-simulator-web@1.0.2`，并将新工具纳入门禁 Gate B。

### 修复
- **初始化实例清空右侧面板**：修复点击“初始化实例”后右侧回写与导出面板残留旧状态的问题，切换后完整恢复空白状态。

## [1.3.1] - 2026-12-16

### 调整
- **改为原生 `aux_pane` 分屏联动**：移除面板内自建 AI 对话侧栏，改为顶部“同步编辑器”和“附带存档到对话”按钮，通过官方上下文接口在分屏模式下挂载当前存档路径。
- **同步上游技能基线**：更新上游 GPL-3.0 技能锁至最新提交。

### 新增
- **GitHub Release 自动发布工作流**：新增标签触发的 Actions 流程，推送 `v*` 标签后自动提取说明并创建或更新 Release。

## [1.3.0] - 2026-12-15

### 新增
- **面板内 AI 对话侧栏**：曾短暂提供内置侧栏用于直连对话与热重载编辑器（已于 `v1.3.1` 替换为原生 `aux_pane` 联动）。
- **默认强制开启鼠标交互**：提取 UI 时默认将所有容器节点的 `showCursor` 设为 `true`，确保依赖服务端开光标的存档在模拟器中仍可鼠标点击。

### 修复
- **修复首次打开报 `ECONNREFUSED`**：增加并发启动去重与空闲端口探测，并在连接被拒时自动重拉后端并重试一次。
- **修复真实 `.gil` 试玩崩溃**：规范化 `GUID` 变量类型并过滤不支持的类型，升级 Lua 兼容垫片处理 `.imageType` 与对齐方式枚举转换，回写时保持无损还原。

## [1.2.0] - 2026-12-15

### 新增
- **一键提取并试玩 `.gil` UI**：支持递归 `require` 依赖闭包、多容器合并、`serverLogic` 自动生成与可逆 Lua 兼容垫片，工作台默认勾选全部资源并提供一键试玩入口。
- **文件夹级工作台与历史记录**：改为按 `.gil` 目录接入并持久化每个目录的导入、处理与导出历史，支持按操作类型筛选与一键切换。
- **两步暂存回写与导出**：回写先写入隔离临时目录并预览 Diff，确认后再导出至原目录或工作区导出目录，并提供“复制原名”按钮。
- **多实例完全隔离切换**：支持在顶部工具栏创建、切换和删除独立实例，各实例拥有隔离的工作区、后端进程和工作台状态。
- **权限排查文档**：在 `README.md` 与面板错误提示中补充 Antigravity 工具被禁用时的排查指引。

### 调整
- **工作台布局与统一入口**：调整为左提取、右回写的自然流程，并将原有 8 个分散的 `app_*` 工具及实例操作统一收口为 `app_gil_workbench`。

### 修复
- **修复 Windows 测试进程清理**：测试结束前强制结束 Sidecar 进程树，解决临时目录删除时的 `EBUSY` 报错。
- **修复嵌入式试玩跨域拦截与沙箱下载**：放宽响应头中所有 `frame-ancestors` 限制，并通过同源下载垫片将 `.gia` 导出直接落盘到实例目录。

## [1.1.1] - 2026-12-15

### 新增
- **上游运行时版本锁定**：新增 `RUNTIME_LOCK.json` 与兼容性检查，安装脚本和状态工具会自动校验上游版本。
- **真实 7.2.0 `.gil` 回归测试集**：新增外部语料回归脚本，验证解析、无损重打包与提取回写全链路。
- **静态 Lua 服务端引用对账**：支持检查 `serverGet`/`serverSend` 等字面量与 `.gil` 变量/信号表是否匹配，并给出拼写建议。
- **UI 置入 Diff 预览与 CI 矩阵**：回写前支持预览增删改与 GUID 重映射详情，同时新增 Windows/Ubuntu 双平台 CI 与本地开发日志。

### 修复
- **Gate D 递归扫描与盲测锁清理**：递归检测子目录中未确认的 `controlGuidChanges`，为盲测锁增加 TTL 自动过期与手动清理。
- **降低 Hook 性能开销**：去除 `PreToolUse` 中的冗余写盘，并为非 MCP 本地工具增加快速放行路径。

### 调整
- **模块化拆分重构**：在保持导出兼容的前提下，将路由、补丁器与 `.gia` 桥接中的大文件拆分为职责清晰的小模块。

## [1.1.0] - 2026-12-15

### 新增
- **跨模板与网格子项依赖闭包**：提取和跨存档注入时自动收集并重映射嵌套模板引用与网格项模板，并校验无悬空引用。
- **Lua GUID 语义校准与映射账本**：生成结构化重映射账本，利用词法感知校准器安全更新模板索引与 API 参数，同时避开注释、字符串和运行时实例 ID。
- **可视化 `.gil` 双向工作台**：在右侧面板内置 `.gil` 工作台抽屉，支持存档发现、溯源追踪、一键提取与无损回写。
- **只读服务端上下文对账**：支持只读提取 `.gil` 自定义变量、信号、本地化键、全局音频和定时器供核对。
- **双向 `.gil` 与客户端 UI 桥接**：完整打通按功能单元提取为 `.gia`/`.save.json`/`lua/` 以及无损新增或原位替换回写 `.gil` 的流程。
- **独立命名空间工具与技能**：新增 `qxqy_gil_*` 工具与独立的 `qxqy-gil-bridge` 技能，避免与上游同步冲突。

## [1.0.0] - 2026-12-14

### 新增
- **Antigravity 2.0 原生插件包**：包含插件清单、MCP 配置、生命周期 Hooks、图标与精简规则。
- **多工作区 MCP 路由器与 Sidecar 代理**：实现按工作区池化路由、句柄隔离以及回环 CSP 代理，支持将模拟器嵌入 Antigravity 侧栏。
- **可配置生命周期门禁与工作流**：实现 5 个硬门禁保护盲测隔离、步骤锁定、2D/3D 分流、GUID 确认与证据检查，并提供多阶段 `run_workflow` 流水线。
- **研究归档与基础文档**：保留前期架构分析报告、参考截图与脱敏脚本。
- **独立 `.gil`/`.gia` 解析与无损补丁器**：零依赖 Node.js 模块实现容器编解码、Protobuf 树解析、UI 层级与 Lua 脚本提取以及无损回写验证。
- **安装脚本、测试与 GPL-3.0 合规**：提供跨平台安装脚本、上游技能同步脚本、冒烟测试，并附带完整许可证与第三方声明。

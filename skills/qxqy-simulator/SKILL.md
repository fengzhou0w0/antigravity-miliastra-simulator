---
name: qxqy-simulator
description: >-
  千星奇域 2D+Lua UI 模拟器操作手册：多工作区自动路由句柄 open/save、Authoring JSON 乐观锁 patch、manual 手动确定性时钟试玩与双截图、AI 双向原生试玩批注、部分组合与服务端实体节点图 GIA 导出、controlGuidChanges 索引校准及 default_import_file 实机脚本同步。
---

<!-- ANTIGRAVITY_SIM_ADAPTER -->
> **Antigravity 动态路由适配提示**：
> 1. **右侧面板已打开时优先走 3 步热改路径（最快）**：调用 `qxqy_live_control({ action: "status" })` 读取 `workbench.currentSave.scripts[].diskPath` 与 `workflowHint` → 有明文 `lua/*.lua` 时直接 `edit_file` 修改磁盘文件 → 调用 `qxqy_live_control({ action: "script_sync_from_disk" })` 一键自动应用 `qxqy-sim-compat` 兼容层、写回 `.save.json` 并热重载右侧模拟器（可选 `autoPlay: true`），随后用 `play_control` / `play_screenshot` / `client_logs` 验证。
> 2. **无右侧面板时的回退路径**：当前插件已通过 `hooks.json` 自动绑定当前活跃工作区，传工作区内相对路径即可。首次访问存档调用 `qxqy_project_open` 获取带工作区命名空间的 `handle`（格式 `ws-<hash>:project-<n>`），后续所有工具均携带该 `handle`。
> 3. **双进程写盘同步**：`qxqy_studio_patch` 与右侧 Web 编辑器分属双进程，修改后请显式连调 `qxqy_project_save` + `qxqy_preview_open({ path })` 刷新预览；读取用户在编辑器手改后的存档前请先 `qxqy_studio_load` 重载磁盘快照。

# 千星沙箱 UI 模拟器 · AI 操作指南

**进入 `/editor` 后优先调用 `list_webmcp_tools`**，按当前标签页列出的名称和参数用 `execute_webmcp_tool`。先读 `qxqy_studio_get({})`，只改服务端时可读 `qxqy_server_logic_get({})`。核对 `storage.path`、`hasDraft` 和 `version`。有草稿时先在页面处理。修改用最新 `expectedRevision`，冲突后重新读取。完成后用 `qxqy_project_save` 显式写盘，首次保存传工作区相对路径。

使用 Chrome DevTools MCP 时，列出和执行工具都传编辑页的 `pageId`。执行时传 `toolName`，将参数序列化为 `input` 字符串。读取结果时检查 `status` 和 `output.error`。刷新或切换标签后重新列工具。如果没有发现工具，先检查 `/editor` 已加载且浏览器和连接器支持 WebMCP。只读预览 `/` 不注册工具。

仍不可用时，可操作网页，或用独立 MCP 打开已保存的工程。独立 MCP 通过 `qxqy_project_open` 取得 `handle`，与网页草稿互不共享。WebMCP 和 DeepSeek Harness（DSH）使用当前会话，省略 `handle`。在这两个宿主里，`qxqy_project_open` 会替换当前工程，读取当前工程用 `qxqy_studio_get`。

独立 MCP 默认返回工程摘要或编辑回执。`qxqy_studio_get` 和 `qxqy_studio_patch` 的 `fields` 与 `handle` 同级。只查版本用 `fields:["version"]`，脚本列表用 `fields:["scripts"]`，核对内联源码再加 `scriptIds:["脚本ID"], includeScriptSource:true`。遇到 `omittedFields` 用 `get` 按字段补读。需要兼容旧版完整快照时单独用 `full:true`。后续写操作使用回执中的 `version`。

每个会话拥有独立内存存档，固定三类资产：`UI控件-服务端`（客户端控件容器）、`UI控件-客户端`（可被 Lua 实例化的模板）、`Lua 脚本`。编辑器在 Harness"模拟器"标签，分为“UI 编辑 / Lua 脚本 / 服务端逻辑”；试玩在独立标签页 `/qxqy-simulator/play#<会话ID>`。

两条核心工作流：**UI → JSON 转换与 GIA 往返**、**AI 驱动的交互测试**。

## 工作流一：把 UI 转成 JSON，并引导用户导入 GIA 尝试

目标：把某个 UI（用户手里的 GIA 文件、口头描述或截图）变成模拟器的 Authoring JSON，可继续编辑、试玩，再导出 GIA 送回真实链路验证。

### 1. 确认来源并入手

| 用户手里有什么 | 做法 |
|---|---|
| 真机导出的 `.gia` 文件 | `qxqy_studio_import` 传 `format:"gia"`、`filename`、原文件的 base64 `data` 和 `expectedRevision`，检查返回的 `snapshot` 和 `warnings`。也可用顶栏「导入」 |
| 口头描述 / 截图 | 用 `qxqy_studio_query` 确认父控件和资产，再用 `qxqy_studio_batch` 创建控件和设置属性。只有明确要重置资产时才用 `newAsset` |
| 已有 Authoring JSON / 完整存档包 | 工作区里的 `qxqy-simulator-save` 用 `qxqy_studio_load` 拉取到当前会话；也可让用户在顶栏选「工作区存档」，或「导入」本地文件。`qxqy_studio_load` 不会刷新独立 Web 预览页 |
| 只有 Lua 脚本 | `qxqy_studio_import` 用 `format:"lua"` 导入为新脚本。更新已有脚本用 `qxqy_studio_patch` 的 `updateScript` |

### 2. 构建与校验

- 每次写操作带最新 `expectedRevision`；收到 `revision conflict: expected N, current M` 时重新 `get`，基于新快照重算编辑，不要盲目重试。
- 用 `qxqy_studio_query` 按 `name`、`text`、`kind`、`id` 或 `guid` 查静态控件。`parentId` 查直接子控件，`underId` 查全部后代。`total` 大于 1 时按 `nextOffset` 翻页或缩小范围；用 `id` 加 `inspect:true` 核对属性和布局，不改变选中项。运行中的控件用 `qxqy_studio_play` 查询。
- 同一资产的多步 UI 编辑可用 `qxqy_studio_batch`，也可随时用 `patch` 单步编辑。确认 `assetType` 与 `activeAssetType` 相同，将 `version` 传给顶层 `expectedRevision`。例：`ops:[{"op":"add","kind":"textbox","parentId":"n1","as":"title"},{"op":"set","id":"$title","key":"text","value":"开始"}]`，父级 ID 用实际查询结果。可在 `ops` 同级加 `query:{id:"$title",inspect:true}` 一起读取结果。删除控件前用 `dryRun:true` 核对删除数量和解除挂载的脚本。失败按步骤号修正，整批重试。实际提交后用 `created` 取新 ID，`changed:true` 的整批可立即用 `patch` 的 `undo` 撤销。
- 未知字段不编造：检视器只暴露业务字段；`set` 不认识的 key 会报错，GIA 未验证语义以警告呈现。

### 3. 试玩验证

```
qxqy_studio_play { "action": "start", "args": {} }
qxqy_studio_play { "action": "get" }          ← 日志 / 时间 / 历史；默认不含运行树
qxqy_studio_play { "action": "get", "args": { "profile": { "op": "snapshot", "summary": false } } }  ← 单次统计实例和同屏图片，读 profile.sample
qxqy_studio_play { "action": "get", "args": { "inspect": true } }  ← 按需拉完整运行树
qxqy_studio_play { "action": "pointer", "args": { "type": "click", "x": 800, "y": 450 } }
qxqy_studio_play_screenshot {}                    ← Host 按试玩页同一套 scene 树渲染当前试玩帧 PNG，无需打开试玩页
qxqy_studio_play_screenshot { inspect: true }     ← 同帧返回运行控件树、cursor、可用的 update 和 captureId
qxqy_studio_play_annotate { action: "show", captureId, annotations: [{type:"box",targetId:2,text:"检查标题"}] } ← 用同帧运行 id（0–100 条，空数组可请用户直接圈选），向用户展示返回的 url
qxqy_studio_play_annotate { action: "get", reviewId, includeImage: true } ← 用户点击「更新批注」并在原对话发送回复后读取，核对 submitted 和 revision，可选带回合成批注图
qxqy_studio_play { action: "video", args: { op: "export", case: savedCase, duration: 3, fps: 30, audio: true, wait: true } } ← 按游戏时间导出并等待就绪；也可在 manual 试玩中用 video 的 start/pause/resume/stop 选择片段
qxqy_studio_play { action: "video", args: { op: "show", videoId } } ← 生成可批注视频链接（也可用 save 写工作区 WebM，或 status 查进度）；检查 warnings 与 assertFailures
qxqy_studio_play { action: "video", args: { op: "get", videoId } } ← 读取时间点批注；用 frame + at（秒，可加 compact:true / includeImage:true）核对当时控件和操作，修复后可用 diff 对比前后两版视频
qxqy_studio_play { "action": "stop", "args": {} }
```

截图必须按目标选择，不能互相替代；二者都由 Host 在进程内出图，**不需要用户切换页签**：

- 要检查静态 UI 布局、选中项或控件图元，调用 `qxqy_studio_ui_screenshot`。它根据编辑器 `boxes` 渲染舞台 PNG，不含完整 Chrome DOM 工具栏/检视器。
- 要检查 Lua 运行、动画或输入后的结果，先 `start`，再调用 `qxqy_studio_play_screenshot`。它根据 Runtime `tree-v1` 场景树绘制 PNG，返回 `canvasId`、`frame/time`；传 `inspect:true` 时同帧返回运行控件树和 `captureId`。截图不会调用 `step`。用户反馈网页显示异常时还要核对实际网页，浏览器动效、异步加载和像素边缘可能与 Host 截图不同。
- 两个截图工具均可传数字 `scale`（1–2，默认 1）。`width/height` 是逻辑画布，`pixelWidth/pixelHeight` 是 PNG 尺寸。从原图左上角读点用 `x=imageX/scale, y=height-imageY/scale`，`coordinates.scale` 省略时按 1。指针和单条批注传 `origin:"top-left"` 时只需把两轴和宽高各除以倍率。批注、命中和用例始终使用逻辑单位。检查 `assetWarnings` 时按来源、编号和 `code` 区分空图、真机问号、来源错误和下载失败。

多设备试玩（`GetUICanvasSize` 与预设像素同一套，PC KEYBOARD：1600×900、2100×900；手机 TOUCHSCREEN：1280×720、1560×720、1280×960）：

```
qxqy_studio_play { "action": "start",  "args": { "canvasId": "mobile-16-9" } }  ← 指定设备启动
qxqy_studio_play { "action": "device", "args": { "canvasId": "pc-21-9" } }      ← 试玩中切换设备（重建运行时，新生命周期）
```

- 切换设备后 `GetUICanvasSize`、指针坐标、锚点布局都换到新预设像素；快照带 `canvasId`/`platform`/`device`/`canvasPresets` 可直接断言。
- 切设备会重建模拟器运行时，时间归零、历史重置。要回归多画布就用 `runCase` 加 `args.canvasId` 分别跑。每位玩家只保留一套指针捕获，手机画布不能验证双指。
- 不带 `canvasId` 的 `start` 跟随编辑器当前画布；`stop` 后粘性设备失效，回到跟随编辑器。

用户也可以点击顶栏「试玩」。编辑器会先提交脚本草稿，优先打开独立试玩窗口；无法打开时在编辑器内试玩。试玩页顶栏可切换设备画布、人数和视角。工具启动的试玩默认关闭浏览器音效；用户可在试玩页打开，不要为了听声音反复 start。

多人试玩（最多 16 人，每位玩家一份独立客户端；Lua `PlayerSelf` 相对当前客户端）：

```
qxqy_studio_play { "action": "start", "args": { "playerCount": 2 } }     ← 指定人数启动
qxqy_studio_play { "action": "view",  "args": { "playerIndex": 2 } }     ← 切换当前玩家视角（不重建）
```

### 4. 导出与引导 GIA 尝试

用户可在顶栏"导出"操作；AI 也可调用 `qxqy_studio_export`。`list` 列出客户端控件及 revision；`preview` / `export` 的 args 传 `controlIds`（Authoring id）、`expectedRevision`、可选 `includeScripts`（默认 true）。export 默认部分组合 GIA；可选 path 写入工作区新文件、不覆盖，省略返回 base64，也支持原有 format/assetType。完整协议与子树/脚本依赖边界见 `studio/docs/partial-export.md`。格式选择：

| 需求 | 选什么 |
|---|---|
| 继续编辑 / 整体备份 | 完整存档包 JSON（`qxqy-simulator-save`，含服务端 UI、客户端模板、全部客户端 Lua、挂载和服务端逻辑；仅路径脚本还需提供对应文件） |
| 交换单项 UI 工程 | Authoring JSON；完整存档与四平台布局规则见 [Studio](../studio/README.md#json-画布布局与-gia-平台槽) |
| 与真实编辑器/GIA 链路交换 | 根据范围选择当前界面、分类资产包、整合包或部分组合。独立脚本 GIA 不含挂载；整合包和包含脚本的部分组合会写入挂载。各入口源码与映射范围统一见 [GIA 导出与脚本挂载](../studio/README.md#gia-导出与脚本挂载) |
| 单个脚本 | 分项导出 Lua |
| 服务端规则 | `gia-server` 按监听实体分别导出原生实体节点图，控件脚本整合包不含这些图。 |

服务端交付：`qxqy_studio_export` 的 list、preview、export 均传 `args.format: 'gia-server'`。从 `rows` 核对 `ruleIds`，逐个传 `entityType` 和 `expectedRevision`。预览后只向用户索取缺失的目标工程材料：信号或结构体参考图、通知配置 ID、实体映射或关卡 GUID。固定凭证列表检查座位，无需索要账号 UID 或真实凭证。按 `warnings` 列出每张图的挂载实体、变量类型与初值、信号及镜像启用步骤。提醒先保存关卡再转存，区分导出、导入和真机执行结果。见[参数示例](../mcp/README.md#服务端实体节点图导出)与[用户操作](../docs/user-guide.md#导出和挂载服务端节点图)。

引导用户导入 GIA 尝试时必须同步说明边界，管理预期：

- GIA 导出会附简明警告（如"部分内容暂不支持 GIA"）；按当前回执说明损失项，不沿用旧版本的旋转、填充或挂载限制。控件与 GIA 支持范围见 [Studio 专题](../studio/README.md#专题树)。
- 未知 protobuf 字段不保证往返回写。
- 若当前工作区就是模拟器源码仓库，可先运行 `cd simulator/studio && npm run generate:client-template` 生成探针文件 `probes/client-template-import/qxqy-lua-instantiable-panel.gia`，再导入验证 Lua 动态实例化（预期模板索引 `1073742100`；真实编辑器若重映射，以导入后检视器显示值为准）。

### 5. 导入后校准客户端控件索引并同步 Lua

新建完整存档有 `Group`、`Pic`、`Text`、`Hit`、`KeyHint`、`PawnFx` 和根容器下对应的 `<模板名>Ref`。动态创建时优先用 `host:GetChild("PicRef")` 读取 `referencedPrefabIndex`，保留所需的直接子控件与目标模板。首次导出用整合包，转存后核对绑定。绑定有效且脚本不写死该索引时，无需索取这个模板的实机编号。旧存档先看实际结构。[示例与转存边界](../studio/docs/control-support.md#模板引用-gia-导入)

有效引用在宿主 `OnStart` 时已有子实例。隐藏引用仍影响层级激活和常驻光标检查。查 `showCursor` 时遍历所有子树，含隐藏兄弟和 `GroupRef` 下的容器。自动子项被重挂或销毁后不会补建；通过 `referencedPrefabIndex` 另建的实例有各自的 ID。

真实编辑器导入 GIA 后可能重新分配客户端控件索引。以用户回传的实际索引为准，在模拟器选中对应客户端控件后修改「索引」，或对当前资产调用：

```json
{ "op": { "op": "setControlGuid", "id": "对应控件的内部 id", "guid": 1073742200, "expectedRevision": 12 } }
```

`guid` 是编辑器控件/模板索引，新写入范围及旧值兼容见 [索引规则](../studio/docs/control-guid-sync.md#索引范围与旧数据)，不能与工程中其他控件或脚本索引重复。服务端「客户端控件容器」、其下的客户端节点和客户端模板均可修改；容器占号时先按 [服务端容器索引校准](../studio/docs/control-guid-sync.md#服务端容器索引校准) 填写其实际值。客户端模板列表的合成根不支持修改。操作保留内部 `id`、层级和脚本挂载，不会自动改写 Lua。

**AI 必须把索引变更与 Lua 引用同步作为同一项修复完成：**

用户从编辑器「复制提示词给 AI」后，先按任务里的存档路径重新加载磁盘文件；Web/MCP 不共享内存，不能沿用另一进程的旧快照。按提示词读取顶层 `controlGuidChanges` 的全部新旧映射和 `assets.scripts`，再依以下步骤语义核对。共享 Host 的 `previewControlGuidSync` / `syncControlGuidReferences` 是会连非索引内容一起修改的全量文本替换，仅在用户明确选择这种方式时使用。边界及备份见 [Lua 索引同步](../studio/docs/control-guid-sync.md)。AI 完成后，用户通过「AI 已处理，重新载入存档」回到编辑器。

1. 先 `get` 读取当前控件资产、全部脚本和 `controlGuidChanges`；需要查看另一类资产时，用 `selectAsset` 的 `assetType` 切换后再读取。变更记录按时间排列，含 `id`、`controlAsset`、`controlId`、`controlName`、`oldGuid`、`newGuid`；用资产和内部控件身份确认目标。连续变更应沿记录追到该控件的最终索引，不能逐条盲替换数字。
2. 检查全部相关脚本的索引引用，包括直接调用、常量、配置表、别名和 `prefabIndex` 身份校验，按语义修改为最终索引。`game.InstantiateClientUIControl` 的首参是模板索引；`game.GetClientUIControl` 的参数与控件 `Id` 是运行时实例 ID，不能当作模板索引替换。图片 ID、脚本映射 ID、同级顺序和无关数值也不能随之改动。
3. 同步存档 `scripts[].source` 与对应的工作区 `.lua` 源文件。试玩优先使用非空 `source`，仅当它为空时读取 `path`；只改外部文件可能仍会运行旧源码。路径脚本没有内联内容时保持该存储方式，但必须检查实际文件。找不到相关源码或无法判定引用时，保留未处理记录并说明缺项。
4. 复核旧索引残留及受影响的创建、身份检查流程；全部引用已同步，或确认该变更没有 Lua 引用后，才用最新 revision 调 `acknowledgeControlGuidChanges`，仅清理已核验记录：`{ "op": { "op": "acknowledgeControlGuidChanges", "changeIds": ["变更记录 id"], "expectedRevision": 15 } }`。这个操作只确认 AI 已处理，不会修改源码。
5. 保存完整存档，重新启动试玩并执行受影响用例；报告实际的旧→新索引、同步脚本及验证结果。模拟器通过不代表真机通过；不能只修改控件索引就宣称修复完成。

未处理记录会保存在完整存档中，导出时也会提醒同步引用。MCP 调用另需 `handle`，示例见 [`mcp/README.md`](../mcp/README.md#客户端控件索引校准)。

### 6. 已导入 GIA 后，显式复制脚本更改到实机

使用 `qxqy_script_sync` 的 `discover/status/configure/save/preview/apply` 更新实机脚本目录。configure 的 args 为 `{ config: { version: 1, workspaceDir, clientImportRoot, clientSubdir }, expectedRevision }`；MCP 另带 handle。路径位于宿主机器，配置随完整存档保存。`workspaceDir` 与 `clientSubdir` 通常同值，以保留 GIA 映射的相对路径；不要按文件名平铺。

先完成 `controlGuidChanges` 的语义引用修复和确认，再准备复制。内容沿用非空白内联 source 优先、否则 path 文件；两者不同须核对，不能只改磁盘后默认复制新内容。用户已要求更新到明确的目录时，直接在该授权范围内同步，无需重复要求用户点击编辑器；仅绑定目录或查看差异不构成复制授权。目标账号 / 关卡或更新范围不明确时，只询问缺项。

1. `save` 的 args 为 `{ path, expectedRevision }`，保存当前完整存档；首次指定工作区相对 path，后续可省略并沿用已加载 / 保存的路径。MCP 也可用 `qxqy_project_save`。
2. `preview` 检查来源、目标、新旧源码和 `sourceMismatch`；选择无错误且有变化的 `rows[].id`。
3. `apply` 的 args 为 `{ planId: preview.id, scriptIds: [...], confirmed: true }`，只复制本次选中的脚本。MCP 使用同一 handle，Harness 使用同一会话；计划失效后重新预览，不跨进程复用。
4. 读取 `completed`、逐文件 `results` 和 `backupRoot`；有失败时按回执处理，不能把部分成功说成全部完成。不要用 shell 或目录联接替代接口的检查和备份。

用户也可在 Web/DSH 编辑器自行确认；MCP 与 Web 各有会话，改由 Web 操作时需加载 AI 保存的存档并重新生成计划。

已有脚本内容变更复制后，在千星沙箱保存并重新试玩；新增脚本仍需建立映射和必要挂载。工具成功只表示复制到磁盘，不能声称真机通过。覆盖前备份、过期计划拒绝、文件选择等见 [脚本同步](../studio/docs/script-sync.md)。

## 工作流二：自定义交互测试队列（自动化测试用例）

试玩会把指针、按键、点击和服务端写变量/发信号记进时间线（`t` 为引擎时钟，不是墙钟）。可用 `qxqy_studio_play` 保存、回放并断言。

```
qxqy_studio_play { "action": "start" }
qxqy_studio_play { "action": "pointer", "args": { "type": "click", "x": 800, "y": 450 } }
qxqy_studio_play { "action": "history" }          ← 当前试玩已记录的事件
qxqy_studio_play { "action": "saveCase", "args": { "name": "click-ok", "asserts": [{ "kind": "log", "contains": "clicked" }] } }
qxqy_studio_play { "action": "runCase", "args": { "case": <上一步返回的用例> } }
```

用例格式 `qxqy-autotest` / `version: 1`：`events[]` + `asserts[]`。也接受技能旧队列写法（`do`/`check`），会在运行前规范化。

复现输入时序时给工具 `start`、`device` 或 `runCase` 传 `args.recordUpdates:true`。Web 和 DSH 试玩页自行开局默认开启，重连沿用原局设置。`history.case` / `saveCase` 保存 `updateDts`（各次更新的秒数）和事件 `update`（已完成的更新次数，0 表示首次更新前）。同一批先按顺序执行事件再检查断言。用 `args.case` 传实测用例，保留零时长与末尾空闲更新。旧用例可用事件 `t`、断言 `at` 和固定 `dt`。根据真机日志复演时，录入 Lua 实收的事件和更新批次。详见[按更新复演](../studio/README.md#按更新复演)。

排查中途切换时，在 `runCase` 的 `args.case` 同级加 `stopAtUpdate:N`，用 `get {inspect:true}` 读当前 `update`、`cursor` 和控件树。`stoppedAtUpdate` 是实际停点，`lastUpdate` 是整段末尾。`passed:null` 表示后面还有未执行部分。保留原用例，另选停点重跑；验收时去掉停点检查 `passed:true`。暂停时的 `saveCase` 只含已执行部分。

查误点用 `get {probe:{x:800,y:450}}`。`probe.target` / `stack` 查几何命中，`probe.cursor` 查常驻光标、悬停、按下点和实际捕获。`{"kind":"hit","x":800,"y":450,"equals":"开始","cursorEnabled":true}` 同时检查目标和光标开关；`equals:null` 预期无命中。可加 `"cursor":{"capture":{"name":"开始"},"dragging":true}` 只检查指定状态，松手后用 `"cursor":{"capture":null}`。将 `probe.update` 填入[断言](../studio/README.md#命中与捕获诊断)，需区分两次检查时在操作之间推进一次更新。拖回原目标松手可能依次收到 Up、Click、EndDrag；拖出后仍可能收到 Up、EndDrag。同一次操作只结算一次。

查控件切换用 `get {controlNames:["Group","Pic","预设按钮"]}`，读 `controls`。按 `controlIds` 追踪运行时数字 ID，核对 `activeInHierarchy`、`visibleInHierarchy`、`pressed` 和 `acceptsPointer`。隐藏引用下的激活容器仍可能 `showCursor:true`。查换图同时看 `imageType`、`luaImageType`、`imageTypeAccess`、`imageIssue`，再用[截图告警](../studio/docs/image-assets.md#缺图诊断)核对真实加载。

查截图批注或[录像帧](../studio/docs/play-video.md#帧状态与对比)时，读 `state.cursor` 和 `state.update`。录像 `diff` 比较控件树；`state.controlsAvailable:false`、`skippedFrames>0` 或 `changed:null` 时，用原用例复查缺记录的时刻。新版录像交给独立 Web 前先核对 `videoLayoutVersion` 至少为 2，更新或重启前保存草稿。

断言 kind：`log`（默认查客户端脚本 `print`/`printerr`；`source: "server"` 才查服务端变量/信号日志）、`control`（控件字段，回放时按需检视）、`var`（服务端自定义变量）、`signal`（入/出站信号）、`tree`（控件是否存在，回放时按需检视）、`lua`（只能调查询 API：`query.var` / `query.control` / `query.logContains` / `query.logs` / `query.serverLogContains` / `query.serverLogs` / `query.signals`，与玩法脚本分 state）。失败时报告带 `failedAt`、帧号和现场快照，不要急着 `stop`。日常试玩不要每帧 `step` 拉树。

服务端薄模拟：

```
qxqy_studio_play { "action": "serverSet", "args": { "entityType": "PlayerSelf", "name": "Gold", "value": 10 } }
qxqy_studio_play { "action": "serverGet" }   ← 列出全部变量
qxqy_studio_play { "action": "serverGet", "args": { "entityType": "PlayerSelf", "name": "Gold" } }
qxqy_studio_play { "action": "serverSend", "args": { "target": "PlayerSelf", "name": "Battle_OnReward", "params": [1] } }
```

`entityType` 可以是 Lua 的 `Level` / `PlayerSelf` / `AvatarSelf`，或模拟器座位 `Player1`–`Player16` / `Avatar1`–`Avatar16`。未定义变量的 Lua Get 返回 `nil`（模拟器策略）。`serverSend.target` 可以是 `PlayerSelf`（当前视角玩家）、`Player1`–`Player16` 或 `AllPlayers`。

配置服务端逻辑时先 `qxqy_studio_get`，读取 `version` 和 `serverLogic`。优先用 `qxqy_studio_patch`，例如 `{"op":{"op":"patchServerLogic","expectedRevision":3,"changes":{"playerCount":4,"variables":{"saveSlot":2}}}}`。传实际版本，冲突后重新读取。`changes` 只改指定字段，`variables` 里也可只传要改的分区；数组整组替换，追加时保留原有条目，改名时同步提交相关引用。`projectId` 由工程管理。`setServerLogic` 则整体替换 `logic`。配置后回读、开局检查、显式保存。完整契约见 `server/README.md`。

「高级数据管理」把基础结构体放到 `variables.structs`，局内存档结构体放到 `variables.saveStructs`。自定义变量组件的 `variables.defs` 用 `entityType: "Level"` 或 `"PlayerSelf"`，结构体按名字引用。「局内存档管理 → 局内存档」示例：`{"saveStructs":[{"name":"Wallet","fields":[{"name":"Gold","type":"Int","default":0}]}],"activeTemplateIndex":1,"saveSlot":1,"saveTemplates":[{"index":1,"name":"进度","entries":[{"index":1,"struct":"Wallet","maxRows":2}]}]}`。首次启用时由 Studio 分配 `projectId`。玩家变量 `1_chip_1` 是一个 `StructList`，每个元素都是局内存档结构体 `Wallet`。`entries` 只保留这一项，序号固定为 1。增加行数只改 `maxRows`，读取第二行用同一变量加 `index:1`。`maxRows` 和列表字段 `maxLength` 范围均为 1–1000。

「高级数据管理 → 局内存档结构体」定义 `variables.saveStructs`；「局内存档管理 → 镜像存档」配置模板；「镜像存档中心 → 镜像存档」填样本。通过 `changes.mirrorCenter` 分区配置，数组整组替换。示例：`{"players":[{"credential":"A","nickname":"阿岚","seat":1}],"templates":[{"id":1,"name":"常驻","entries":[{"index":2,"name":"钱包","struct":"Wallet","maxRows":2}],"mirrors":[{"credential":"A","key":7,"rows":{"2":[{"Gold":88}]}}]}],"activeTemplateId":1}`。`activeTemplateId:0` 停用。启用时只生成一个玩家镜像变量 `2_mirror_1`，切换模板或增加列表时变量名不变。示例值为 `{"主键":7,"钱包":[{"Gold":88}]}`，先写后读，局内写入不会改变样本。旧格式顶层 `entries`、`mirrors` 也可单独更新当前模板。

通知模板 `notificationTemplates:[{id,name,struct}]` 绑定基础结构体，`notifications:[{from,to,configId,content}]` 用凭证收发。每局从预置数据开始。节点 `requestMirrors`、`sendNotification`、`requestNotifications` 的 `eventName` 必须与同实体的 `mirrorReceived`、`notificationSent`、`notificationsReceived` 回调匹配。检查开局 `server.centerResults` 和回调写入的变量。

「信号定义」用 `serverLogic.signalSchemas` 声明 `[{"name":"SetGold","params":[{"name":"Amount","type":"Int"}]}]`，在节点图下拉选择信号名，动作使用 `{"fromSignalParam":"Amount"}`。Lua 收发仍按参数顺序，所有启用的同名监听均响应。挂载实体 `entityType` 为 `Level`（一次）、`PlayerSelf`（每位参局玩家各一次）或 `PlayerN`（指定座位参局时一次）。`serverLogic.playerCount` 设置默认试玩人数 1–16。字典变量的 `setCustomVariable` 和 `fromVariable` 可指定 `key` 操作单项。

「服务端节点图」用 `{"kind":"modifyStruct","entityType":"PlayerSelf","name":"1_chip_1","index":0,"field":"Gold","value":{"fromSignalParam":0}}` 改首项金币，不触发变化事件。`setCustomVariable` 默认触发变化事件，可用 `notify:false` 关闭。`customVariableChanged` 事件监听指定实体和变量名；值来源 `{"fromVariable":{"entityType":"PlayerSelf","name":"1_chip_1","index":0,"field":"Gold"}}` 可读首项。正常停止时按工程、试玩槽和玩家座位保存；重开先读档，再执行创建规则。不要用创建规则覆盖进度。

要拼装并替换首行，可用 `{"kind":"setCustomVariable","entityType":"PlayerSelf","name":"1_chip_1","index":0,"value":{"makeStruct":{"Gold":{"fromSignalParam":0}}}}`，未接入的成员使用结构体默认值。列表序号和信号参数序号从 0 开始，Lua 列表从 1 开始。

以下示例把监听挂在玩家 1 上，任意客户端发送 `EarnGold` 都只修改玩家 1 的金币并通知玩家 1。

```json
{
  "op": "patchServerLogic",
  "expectedRevision": 1,
  "changes": {
    "rules": [{
      "id": "earn-gold",
      "entityType": "Player1",
      "signalName": "EarnGold",
      "actions": [
        { "kind": "setCustomVariable", "entityType": "PlayerSelf", "name": "Gold", "value": { "fromSignalParam": 0 } },
        { "kind": "setCustomVariable", "entityType": "Level", "name": "LastReward", "value": "gold" },
        { "kind": "sendClientScriptSignal", "target": "PlayerSelf", "signalName": "GoldChanged", "params": [{ "fromSignalParam": 0 }, "ok"] }
      ]
    }]
  }
}
```

`{ "fromSignalParam": 0 }` 引用监听信号的第一个参数（从 0 开始），回传时保留原参数类型。关卡监听（含省略挂载实体的信号规则）无法取得发信玩家。需要区分操作人时，在上行 `signalSchemas` 的参数末尾追加整数「玩家」，让 Lua 用 `AddInt` 传入本人的玩家序号，关卡用 `{"fromSignalParam":"玩家"}` 读取。`sendClientScriptSignal.target` 明确选 `Player1`–`Player16` 或 `AllPlayers`。玩家实体规则还可用 `PlayerSelf` 指监听所属玩家。Lua 侧 `PlayerSelf` 始终相对当前客户端。

初始化规则使用 `{ "event": "entityCreated", "entityType": "PlayerSelf", "actions": [{ "kind": "setCustomVariable", "entityType": "PlayerSelf", "name": "Gold", "value": 10 }] }`，无需信号名。挂载实体可选 `Level` / `PlayerSelf` / `Player1`–`Player16`，值可取字面量或读取已声明变量；`PlayerSelf` 对每位参与玩家分别初始化，`Level` 一次。初始化发生在客户端 Lua 启动前，每次重建试玩重新执行，切换视角不重复。

`logic.enabled: false` 可停用整份自动逻辑，`rules[].enabled: false` 可停用单条规则；默认均启用。配置保留并随 JSON 存档保存，下次试玩生效，不影响工具手动读写变量和发送信号。开关契约见 `server/README.md`「使用与停用」。

约束：每会话最多一个试玩 Worker；单次操作默认 8 秒超时；`stop` 是唯一确定性回收方式；`manual` 时钟直接用 `step` 按帧/时间推进，网页 `realtime` 试玩暂停（`pause`）后在界面单帧调试。

## 工具速查

| 工具 | 用途 | 要点 |
|---|---|---|
| `qxqy_studio_get` | 读取工程快照 | WebMCP 和 DSH 无参数；独立 MCP 传 `handle`，按需加 `fields` |
| `qxqy_studio_query` | 跨资产查找静态控件 | `inspect:true` 且唯一命中时返回 `inspector` 和 `box` |
| `qxqy_studio_batch` | 当前资产一次提交 1–100 步 UI 编辑 | `assetType`、`expectedRevision`、`ops`；`dryRun:true` 预演 |
| `qxqy_studio_patch` | 编辑工程，参数 `{ "op": { ... } }` | 带 `expectedRevision`；下次操作使用返回的 `version` |
| `qxqy_studio_export` | 控件、脚本、服务端实体图和完整存档导出 | list → preview → export；服务端图按 entityType，客户端子树按 controlIds，path 不覆盖 |
| `qxqy_studio_ui_screenshot` | 获取编辑器舞台 PNG | Host 根据 boxes 渲染；可传 `scale`；不需要打开模拟器标签 |
| `qxqy_studio_play_screenshot` | 获取当前试玩 Runtime PNG | 需要已 start；可传 `scale`；传 `inspect:true` 同帧返回运行树与 `captureId` |
| `qxqy_studio_play_annotate` | 双向截图批注（`show` / `get`） | 用 `captureId` 生成批注页链接（支持 0–100 条），用户更新后按 `reviewId`（可选 `includeImage:true`）回读精确位移与目标控件 |
| `qxqy_studio_load` | 从会话工作区列出/拉取存档 | 不传 `path` 列出；传相对路径加载 |
| `qxqy_studio_play` | 试玩控制、录屏导出与视频批注，参数 `{ "action": "...", "args": {} }` | 见下 |

`qxqy_studio_play` 动作：

- `start`（重建运行时，可带 `canvasId`、`playerCount` 1–16、`recordUpdates`）、`device`（按 `args.canvasId` 重建）、`fps`、`view`（按 `args.playerIndex` 切换视角）、`get`、`step`（`dt` 秒）、`pause/resume`、`stop`。
- [性能分析](../studio/docs/play-profile.md)用 `get` 单独传 `args.profile`。只查数量用 `op:"snapshot"`。查刷新峰值时 `op:"start"` 开启深度采样，推进后用 `op:"read",group:"subtree"` 查 `dirtyImages`、`writes` 与 `changed`，结束用 `op:"stop"` 释放。`writable:false` 时只能读对方的采样。深度采样会拖慢试玩，计时只反映模拟器。
- 已 `start` 后用 `pointer` 传逻辑画布 `x/y` 与 `type`：`move/down/up/click` 按坐标操作；`wheel` 带 `deltaX/deltaY`；`cancel` 结束捕获，可能有 Up、EndDrag，没有 Click；`recenter` 只在光标锁定或等待回中时复演系统位置。`down/up/click` 可传 `primaryAction:true` 先触发普通攻击，默认关闭。动作与光标需跨更新时独立发 `key`（`key` 或 `typeName`），避免重复触发。按名 `click` 不检查该点是否有遮挡。
- `serverGet/serverSet/serverSend`、`history/saveCase/runCase`（可带 `canvasId` 和 `playerCount`）、`video`（`op`: `start/pause/resume/stop/export/status/save/show/frame/annotate/get/diff/cancel`）。`stop/export/status` 支持 `wait:true` 限时等待；仍为 `encoding` 时读 `frames/total` 和 `exportStats`，`remainingMs` 在样本不足时为 `null`。导出默认标记失败断言，可用 `markAsserts:false` 跳过。

常用 patch op：`select`（id）、`pick`（x/y 命中）、`setCanvas`（canvasId）、`addScript` / `updateScript` / `removeScript`（脚本由存档统一管理；服务端容器会被拒绝）、`setServerLogic`（规则定义）、`newAsset`（assetType）、`addTemplate`、`add`（parentId/kind/name）、`reparent`、`moveSibling`（direction=up/down）、`remove`、`set`（id/key/value）、`setControlGuid`（id/guid，改当前资产的控件索引，含服务端容器）、`acknowledgeControlGuidChanges`（changeIds，核验 Lua 同步后清理指定变更记录）、`replace`（project）。数据写操作必须带 `expectedRevision`。

`set` 常用 key：变换类 `posX/posY/width/height`、`rotationX/rotationY/rotationZ`（度）、`anchorType`、`anchorMinX/Y`、`anchorMaxX/Y`、`pivotX/Y`；业务类 `text`、`fontSize`、`imageId`、`enableMask`、`enableFill`、`fillType`、`fillAmount`(0–1)、按钮四状态 `defaultChildId/hoverChildId/pressedChildId/unavailableChildId`（默认／悬停／按下／不可用）、`syncAllDevices`；颜色接受 `#AARRGGBB`。X/Y 支持正交压缩与背面镜像；混合轴及嵌套倾转为模拟器策略，范围见 `studio/docs/control-support.md`。以上是常用子集，未列出的字段不要猜——`set` 对不认识的 key 会直接报错，以报错为准。

脚本 `require` 使用导入根：脚本映射路径去掉 `.lua` 后，前面加 `default_import_file/`。例如映射路径为 `workspace/flappy-fish/draws.lua` 时，写：`local ok, mod = pcall(require, "default_import_file/workspace/flappy-fish/draws")`。裸路径只为旧存档兼容，新脚本一律使用该前缀。

## 领域规则速记（写 op 前自查）

- 服务端"客户端控件容器"只是资源分组，**不能挂客户端脚本**；脚本挂到客户端控件上。
- 画布 5 个：`pc-16-9`(1600×900)、`pc-21-9`(2100×900)、`mobile-16-9`(1280×720)、`mobile-19.5-9`(1560×720)、`mobile-4-3`(1280×960)；原点左下，锚点相对父矩形 0–1。
- **2D 游戏布局基准是手机 16:9（`mobile-16-9` / 1280×720）。** 整屏构图必须在该画布完整可见。PC 可用 1600×900 设计像素，但应把舞台放进固定设计尺寸的板，再按 `min(canvas/design)` 等比缩放（不足处留边），禁止按 PC 铺满后再在手机上裁切。缩放容器不要再加全屏不透明兄弟节点（试玩页同级先出现的子节点会盖住后面的舞台）。P0 至少覆盖 `mobile-16-9` 与 `pc-16-9`。
- 多设备试玩：试玩 `device` 动作或 `start {canvasId}` 在五个预设间切换；切换只改画布宽高并选用对应平台的 RectTransform 槽位（PC→KEYBOARD/KeyboardAndMouse，手机→TOUCHSCREEN/Mobile），锚点在新父矩形下重新解算。
- 图片按 `imageSource` 和 `imageId` 区分。静态 `100001–100006` 使用图元代理。首次绑定、换图和复用后显式写 `imageType`。默认 `Basic` 整图缩放，支持的换图可保留先前类型；`Stretch` 在有边框的静态图上按切片绘制。元件图标可读回 `Stretch`，画面仍随框缩放。遇到问号或缺失框查[缺图诊断](../studio/docs/image-assets.md#缺图诊断)。
- 点击按变换后的投影矩形命中；网格、文本视窗和图片遮罩裁切子项命中范围。图片透明处仍可能挡住操作。

## 排障（运行时）

| 症状 | 处理 |
|---|---|
| 工具不可见 | 插件未加载，请用户重启 `dsh web` 并确认 profile；不是本技能能修的 |
| revision conflict | 重新 `get` 后重算编辑 |
| `play session has not started` | 先 `start` 再发其他动作 |
| 路径脚本不生效 | 路径相对工作区；先用内联 source 排除路径问题 |
| Web 预览停在「等待工作区存档」 | 该页不在本插件进程里。`qxqy_studio_load` 只载入当前会话；MCP 编辑后用 `qxqy_project_save` 保存，省略路径会沿用最近打开/保存路径。MCP 0.3.0 起可用 `qxqy_preview_status` 核对 Web 版本、工作区和当前文件，再用 `qxqy_preview_open({path})` 显式打开已保存文件。Web 已看 A 时保存 B 不会自动切换；没有这些工具时可用顶部存档列表选择。详见 `mcp/README.md` 和 `web/README.md` |

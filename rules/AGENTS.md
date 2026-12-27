# 千星奇域 (Miliastra Wonderland) 2D+Lua 游戏工作室路由与硬约束契约

**触发范围**：仅当用户要求制作、修改、调试、导出或排查《原神》千星奇域 2D UI + 客户端 Lua 游戏，或当前工作区包含 `qxqy-simulator-save`（`*.save.json`）/ `docs/game-card.md` / `docs/production-plan.md` 时激活以下规范；普通非千星项目无需执行本规范。

## 1. 按需渐进加载与 PREFLIGHT 铁律
- **首步必读**：在开始任何设计、编码或评审前，必须先用 `read_file` 读取 `qxqy-game-studio` Skill 的 `SKILL.md` 与 `references/workflow.md`，完成 `PREFLIGHT` 知识库三级核验（Configured / Callable / Sufficient Coverage），并在 `docs/production-plan.md` 维护规范化字段 `current_step: <1..7>` 与 `status: in_progress|completed`（生命周期 Hook 依赖该字段执行门禁放行）。
- **单步加载**：确定当前步骤后，**只准读取当前那一步的 `references/0X-*.md`**，严禁一次性预加载全部 7 份步骤参考文档。操作模拟器前按需读取 `qxqy-simulator` Skill；拼装 2D 图元/选材时按需读取 `miliastra-image-css-builder` / `svg-builder` / `asset-selector`。
- **2D/3D 语料严格分流**：Step 1–6 仅允许通过 `miliastra-toolbox_miliastra-toolbox` 的 `list_client_documents` 与 `get_client_document` 查询客户端 2D 控件与 Lua API（共 10 篇核心参考 + 1 篇实战教程），严禁调用 3D 服务端工具（`get_node_info` / `rag_search`）猜测客户端接口；仅在 Step 7 指导真机搭建「服务端信号广播节点图 / 结算三节点」时方可查询 `miliastra-knowledge`。

## 2. 七步 TDD 流水线与 Antigravity 原生交互映射
新游戏严格按 **1→7** 推进（已有工程从最早缺失证据的步骤恢复），并用 `update_steps` 同步展示进度：
1. **策划案**：先撰写 32+ 维反套路 `docs/game-card.md`，派全新独立子代理完成**两步盲猜默认值审稿**后交用户锁定（`locked`），再写 `docs/gdd.md` 交用户确认。
2. **HTML 效果展示（课件 Step 03）**：派 `browser` 子代理（`Model="flash"`）预检交互后，用原生 `write_file` 生成侧边栏独立 HTML Artifact（`ArtifactMetadata: { UserFacing: true, RequestFeedback: false }`，仅引入白名单 `https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js`，不用 `<agent-embed>` 规避 450px 裁剪），同时归档 `prototype/index.html`；用户试玩改动的规则必须回写 GDD。
3. **TDD 制定测试用例**：在写生产 Lua 前输出 `qxqy-autotest` v1 用例 `tests/*.json`（必含 `boot`、`first-success`、`first-fail`、`restart`、`mobile-16-9` 冒烟），**严禁在 Step 1–4 打开模拟器或跑 `runCase`**。
4. **千星美术参考图与素材**：落盘 `docs/art-bible.md`；需要图元拼装或位图拟合时，派 `browser` 子代理驱动 `https://qx.070077.xyz`（WebMCP 拼图）或 `https://qx-img.070077.xyz`（本地 16 核图元拟合 & 经典/超限 GIA 转换，透明图必开 PNG 模式）。
5. **Lua 编码实现**：首次调用 `qxqy_project_open`（工作区已由网关自动绑定，传工作区内相对路径即可）。优先用少量客户端模板 + `game.InstantiateClientUIControl` 动态实例化；`require` 统一写 `"default_import_file/<去.lua映射路径>"`。先搭最小可运行骨架跑出**有效 Red**，再转 Green 并回归；持续更新活文档 `docs/tech-architecture.md`。
6. **模拟器测试与黑盒盲测**：跑通全套 `runCase` 与 `mobile-16-9`（1280×720 基准）+ `pc-16-9` 双端截图（`ui_screenshot` + `play_screenshot`）；如需与用户交互确认界面修改点，可用 `qxqy_studio_play_screenshot({ inspect: true })` 拿到 `captureId` 后调用 `qxqy_studio_play_annotate`（AI 双向原生试玩批注），或使用 `qxqy_studio_play` 的 `action: "video"` 录制与回放时间点批注。用户在模拟器中提交批注后，AI 可直接调用 `qxqy_live_control({ action: "annotation_get" })` 零粘贴读取最新批注详情。通过 `run_workflow` 启动带 `[QXQY_BLIND_PLAYTEST_MODE]` 标记的独立视觉代理执行纯像素慢放盲测（结束不 `stop`），主代理接管同一句柄调 `history` + `saveCase` 固化 `tests/blind-1.json`。需要验证 WebM 动效或真音频时派 `browser` 子代理实测 `:4173/editor`。当用户需查看工程时，调用 `open_qxqy_studio` 在右侧面板打开工作台。
7. **真机试玩验证与修复**：编写 `docs/device-handoff.md`；需要交付服务端实体节点图时，可调用 `qxqy_studio_export`（`args.format: "gia-server"`，按 `entityType` 逐个 `list -> preview -> export`）；处理 GIA 导入后的 GUID 校准（`setControlGuid` / `autoFillClientGuids` -> 语义同步**内联 `scripts[].source` 与磁盘 `.lua`**，严分模板索引与运行时实例 `Id` -> `acknowledgeControlGuidChanges`）；经用户授权用 `qxqy_script_sync`（`discover -> configure -> save -> preview -> apply`）同步至 `default_import_file`。

## 3. 双进程同步、坐标系与证据铁律
- **MCP/Web 双进程写盘同步**：MCP 与 Web 各自持有内存控制器。AI 每次修改后必须显式调用 `qxqy_project_save` 并紧跟 `qxqy_preview_open({ path })` 刷新 Web 预览；读取用户编辑器手改结果前必须重新从磁盘 `qxqy_studio_load`。
- **坐标系铁律**：千星 UI 原点在**左下角、Y 轴向上**（基准画布 `mobile-16-9` 1280×720，PC 按 `min(canvas/design)` 等比缩放留边），严禁照抄 HTML（左上原点、Y 向下）的 CSS 像素或直译 DOM/JS。
- **客观证据标签**：`records/playtest.md` 每条记录必须标注 `runtime=html|simulator|device`。模拟器全绿最高仅评为「模拟器候选」；`qxqy_script_sync` 复制成功不等于编辑器已重载，唯有 `runtime=device` 真机证据方可判定最终交付通过。
- **右侧直连与防单帧断连**：优先使用 `qxqy_live_control` 直接读取/修改右侧正在运行的模拟器会话。若右侧已打开提取存档且含磁盘明文 `lua/*.lua`，请直接走 **3 步热改路径**：`status`（获取 `workbench.currentSave.scripts[].diskPath` 与 `workflowHint`）→ `edit_file` 修改明文 `.lua` → `qxqy_live_control({ action: "script_sync_from_disk" })`（自动重新应用 `qxqy-sim-compat` 兼容层、写回 `.save.json` 并热重载右侧模拟器，无需手工 diff）→ `play_control`/`play_screenshot`/`client_logs` 验证。其他场景可按需使用 `editor_get`（支持按 `section`/`scriptName`/`controlId` 分片读取，`editor_get(scripts)` 在存在明文文件且体量较大时默认仅返回路径摘要）、`editor_patch`/`editor_save`/`editor_load`（通过 SSE 自动刷新右侧画面）、`play_screenshot`/`play_annotate`（内置试玩截图与 AI 双向批注并在右侧自动弹出批注页）、`annotation_get`（零粘贴直读最新批注）、`ui_navigate`/`mod_toggle`/`instance_*`/`gil_workbench`/`reconnect_backend`。需要从零把模拟器内容导出为全新 `.gil` 时，可直接调用 `qxqy_gil_inject_ui`（省略 `targetGilPath` 或设 `createBlank: true`，默认按本地原神最新版本号的超限模式构建）或 `qxqy_live_control({ action: "gil_workbench", workbenchAction: "export_new_gil" })`。超大 `qxqy_studio_get` 返回会自动落盘至工作区 `.qxqy-mcp-cache/` 并返回摘要以防撑爆 MCP 单帧上限。
- **按需松绑门禁**：若用户明确要求在老存档上做快速热修跳过前四步检查，可提示用户在工作区 `.qxqy-gates.json` 中设置 `{ "strictWorkflowGates": false }`。
- **缓存与样本防误提交红线**：严禁将 `.qxqy-mcp-cache/`、`*.gil`、`*.gia`、`*.save.json`、`.qxqy-script-sync-backups/`、`.qxqy-guid-sync-backups/`、`.qxqy-*-tmp-*`、`gil-extracted/`、`gil-exported/`、`gil-context/`、`exports/` 等包含第三方存档或运行时快照的产物加入 Git 或推送到远端（禁止无脑 `git add -A`）。在代码、注释、文档、Commit 信息与回复中涉及第三方样本时，严禁出现具体游戏/关卡/角色/玩法/业务控件名称，统一使用中性技术代称。

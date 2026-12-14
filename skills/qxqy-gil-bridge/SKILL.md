---
name: qxqy-gil-bridge
description: >-
  千星奇域 .gil 存档与千星模拟器客户端 UI 双向无损桥接工作流：
  (1) 在千星模拟器绘制单一功能客户端 UI 并直接无损置入目标 .gil（不破坏原关卡 3D/服务端节点图与其他 UI）；
  (2) 将现有 .gil 中的各个服务端「客户端控件容器」与客户端控件模板按功能拆组提取到千星模拟器（默认同时生成 .gia、.save.json、gil-ui-bridge.json 与 lua/），迭代试玩后按溯源账本原位无损回写输出新 .gil。
---

# 千星奇域 `.gil` ↔ 客户端 UI 双向无损桥接工作流

本 Skill 为 `antigravity-miliastra-simulator` 原生扩展能力，底层完全基于官方标准 `.gia` / 7.2.0 `.gil` (`f9` + `f50`) 协议与公开 `qxqy-simulator-save` 格式实现，**零修改上游 `beyond-simulator-mcp` / `beyond-simulator-web` 代码，完全兼容上游持续更新**。

---

## 工作流 A：绘制单一功能客户端 UI → 直接置入 `.gil`

适用于已有 3D/完整关卡 `.gil`，想用千星模拟器快速制作某个单一功能客户端 UI（如弹窗面板、自定义 HUD 浮层、背包卡片模板、结算界面等）并直接合入 `.gil`：

1. **在千星模拟器中绘制与验证 UI**：
   - 使用原生 `qxqy_project_open`、`qxqy_studio_patch`、`qxqy_studio_ui_screenshot`、`qxqy_studio_play` / `qxqy_studio_play_screenshot` 完成该功能 UI 与 Lua 脚本制作并保存（`qxqy_project_save`）。
   - 如果改动过客户端控件索引，务必先清账 `controlGuidChanges`（否则 Gate D 会拦截置入）。
2. **一键无损置入目标 `.gil`**（默认输出新 `.gil` 文件，绝不覆写原文件）：
   - **从活跃模拟器句柄直出置入**：
     ```json
     qxqy_gil_inject_ui({
       "targetGilPath": "/path/to/stage.gil",
       "handle": "ws-xxxx:project-1",
       "mode": "add",
       "outputGilPath": "/path/to/stage.with-shop-ui.gil"
     })
     ```
     - 若只需置入当前模拟器中的**某一个局部子控件/模板**，传 `controlIds: ["node-xxx"]`（自动走上游 `gia-partial` 部分组合导出）。
     - 若需直接挂接到目标 `.gil` 中某个已有容器节点下，传 `mountUnderWidgetId: <目标父控件GUID>`。
     - 若目标 `.gil` 存在多个界面布局，可用 `layoutParentId` 指定服务端容器挂接目标（默认自动匹配「默认布局」）。
   - **或直接置入现成 `.gia` 文件**（如模拟器导出、美术工具 `qx.070077.xyz` / `qx-img.070077.xyz` 或沙箱导出的 `.gia`）：
     ```json
     qxqy_gil_inject_ui({
       "targetGilPath": "/path/to/stage.gil",
       "giaPath": "./exports/shop-panel.gia",
       "mode": "add"
     })
     ```
3. **核查回执**：
   - 检查 `verification.ok === true`、`untouchedTopFieldCount` 与 `untouchedWidgetCount`；
   - 如果 `report.widgetGuidRemap` 或 `report.scriptGuidRemap` 非空，说明置入时自动避让了目标 `.gil` 里的已有 GUID，**所有内部引用与 `f74` 挂载均已自动联动重写**；若 Lua 源码中硬编码了被重映射的模板 GUID，提示用户核对或同步更新对应常量。

---

## 工作流 B：`.gil` 各个客户端 UI → 提取到千星模拟器迭代 → 原位无损回写 `.gil`

适用于已有现成 `.gil` 关卡（哪怕内部包含上万控件与上百个模板），需要单独抽出其中某一个或几个功能 UI 在千星模拟器里可视化修改、Lua 试玩，再精准写回 `.gil`：

1. **拆组盘点目标 `.gil` 里的功能 UI**：
   ```json
   qxqy_gil_inspect_ui({ "gilPath": "/path/to/stage.gil" })
   ```
   工具会自动过滤受保护的内置 HUD（小地图/技能区/摇杆等），清晰列出：
   - `serverContainers`：每个服务端「客户端控件容器（`82`）」及其指向的客户端 UI 树与挂载脚本；
   - `clientTemplates`：每个独立客户端控件模板（`info.index + info.related`）及其子树与挂载脚本。

2. **按需提取到工作区（默认同时生成全套产物）**：
   ```json
   qxqy_gil_extract_ui({
     "gilPath": "/path/to/stage.gil",
     "names": ["客户端控件容器", "背包卡片模板"],
     "includeAllScripts": true
   })
   ```
   也支持按 `unitIds`、`rootIds`、`types` 或 `all: true` 选择。默认会在工作区输出四类文件：
   - `<name>.gia`：100% 无损官方标准 `.gia`（可随时拖入千星模拟器或真机沙箱）；
   - `<name>.save.json`：可直接被千星模拟器打开的 `qxqy-simulator-save` v4 存档；
   - `gil-ui-bridge.json`：溯源与原始字节快照账本（记录原 `.gil` 哈希、原子树 GUID 集合、原布局槽位、未覆盖原生组件快照）；
   - `lua/`：提取出的关联 Lua 源码文件。

3. **在原生千星模拟器中可视化编辑与试玩迭代**：
   - 调用 `qxqy_project_open({ path: "<返回的 saveRelPath>" })` 与 `qxqy_preview_open({ path: "<返回的 saveRelPath>" })`；
   - 正常使用右侧面板编辑器、`qxqy_studio_patch`、`qxqy_studio_play` 与双截图迭代验证，改完后 `qxqy_project_save`。

4. **原位无损回写输出新 `.gil`**：
   ```json
   qxqy_gil_inject_ui({
     "targetGilPath": "/path/to/stage.gil",
     "handle": "ws-xxxx:project-1",
     "bridgePath": "gil-extracted/.../gil-ui-bridge.json",
     "outputGilPath": "/path/to/stage.v2.gil"
   })
   ```
   - 携带 `bridgePath` 时默认以 `mode: "replace"` 运行：精准替换该功能单元的旧子树，**100% 保持原根与原控件 GUID、布局槽位、原脚本 `relPath` 不变**；
   - 默认开启 `preserveUnknownComponents: true`，自动从快照保底合并模拟器暂未覆盖的冷门原生 `f505` 组件；
   - 同一 `.gil` 内所有未被提取的其他功能 UI、内置 HUD 以及 `f4/f5/f6/f7/f10/f11/...` 全部 3D 与服务端段保持 **100% 字节级一致**。

---

## 独立 CLI 等效命令（脱离 MCP 也可离线使用）

```bash
# 1. 盘点 .gil 内的客户端 UI 功能单元
npm run gil-parse -- catalog-ui ./stage.gil

# 2. 按需提取（默认同时输出 .gia + .save.json + gil-ui-bridge.json + lua/）
npm run gil-parse -- extract-ui ./stage.gil --name "客户端控件容器" --all-scripts --out ./extracted-ui

# 3. 无损置入新 .gil（默认输出 <stem>.patched.gil，绝不覆写原文件）
npm run gil-parse -- inject-ui ./stage.gil --gia ./shop-panel.gia --out ./stage.with-shop.gil

# 4. 携带溯源账本原位回写输出新 .gil
npm run gil-parse -- inject-ui ./stage.gil --gia ./reexported.gia --bridge ./extracted-ui/gil-ui-bridge.json --out ./stage.v2.gil
```

---

## 安全与真机验证红线

- **默认不覆写原 `.gil`**：永远优先写出新 `.gil` 文件供千星沙箱导入验证；仅在用户明确要求原地更新时才显式开启 `allowOverwrite: true` / `--in-place`（会自动生成 `.bak.<ts>` 备份）。
- **验证以真机为准**：`verification.ok === true` 证明二进制容器、Protobuf 往返、跨表挂载与未改动段字节级无损，最终界面渲染与逻辑仍需在真机千星沙箱导入新 `.gil` 试玩确认。

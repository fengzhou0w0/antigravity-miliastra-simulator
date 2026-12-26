# Standalone `.gil` / `.gia` Parser & Lossless Patcher Module (`lib/gil-parser`)

零依赖的 Node.js 22+ ESM 独立模块，用于解析、校验、**局部无损补丁与重打包**，以及 **`.gil` ↔ 千星模拟器客户端 UI 双向提取与无损置入**《原神》千星奇域（Miliastra Wonderland）**`.gil`（7.2.0 完整关卡存档，`kind = 2`）**与 **`.gia`（资产导出包，`kind = 3`）** 的二进制容器与 Protobuf 载荷。

> 容器头尾帧格式与 Raw Protobuf 调试输出设计参考了开源项目 [luern0313/UGC-File-Generate-Utils](https://github.com/luern0313/UGC-File-Generate-Utils)（Apache License 2.0），并遵循本仓库 `GPL-3.0-or-later` 协议发布。

---

## 二进制容器格式

`.gil` 与 `.gia` 共用同一套 24 字节头尾封包格式：

| 偏移 | 类型 | 说明 |
| :--- | :--- | :--- |
| `[0..3]` | `uint32` 大端 | `fileSize - 4` |
| `[4..7]` | `uint32` 大端 | 固定头字段 `0x00000001` |
| `[8..11]` | `uint32` 大端 | 固定头字段 `0x00000326` |
| `[12..15]` | `uint32` 大端 | 容器类型：`2` = `.gil` 整关存档，`3` = `.gia` 资产包 |
| `[16..19]` | `uint32` 大端 | Protobuf 载荷长度 `bodyLength = fileSize - 24` |
| `[20..N]` | `bytes` | Protobuf 序列化正文 |
| `[N..N+4]` | `bytes` | 固定尾标 `00 00 06 79` |

---

## 局部无损补丁与重打包设计

`patchGil()` / `patchGilFile()` 遵循**逐层原始切片透传（Raw Slice Passthrough）**原则：

1. **其余顶层段字节级无损**：`f4` 预制体、`f5` 场景实体、`f6` 大纲、`f7` 地形、`f10` 服务端节点图、`f11` 关卡设置、`f15/f16` 战斗配置、`f18` 相机、`f23` 音频、`f37` 导航网格等未涉及修改的段全部沿用原始 `field.raw` 字节切片与顺序，零重编码损耗。
2. **`f50` 客户端 Lua 精细修补**：
   - 未修改的 `f50.f1` 脚本条目及 `f50.f2` 等非脚本元数据保持字节级无损；
   - 被修改的脚本条目仅重编码发生变化的 `f5`（Lua 源码）及可选的 `f2`（显示名）/`f3`（相对路径），原条目内的 `f1`（GUID）与 `f7`/`f8` 脚本变量及未知子字段全部原样透传；
   - 支持替换（`replace`）、新增（`add`，自动在 `0x40000000–0x403FFFFF` 区间避让现有脚本与 UI 控件 ID 分配 GUID）、存在则替换否则新增（`upsert`）与删除（`remove`）；
   - 无实质变更的空操作补丁会产出与原 `.gil` 100% 字节一致的缓冲。
3. **`f9` UI 挂载与控件名手术刀式局部修补**：支持在保持其余控件及组件字节级无损的前提下，重映射 `f74` 脚本挂载 ID（`remapMountScriptIds`）、设置控件挂载表（`widgetMounts`）或修改控件名称（`widgetNames`）。
4. **千星模拟器直连加载器**：
   - `loadSimulatorSavePatches()` 直接读取 `.save.json`（严格按模拟器规则：**非空内联 `source` 优先**，否则回退读取工作区磁盘 `path`，自动识别 `scriptSync` 目录映射并巡检未清账的 `controlGuidChanges`）；
   - `loadLuaDirPatches()` 直接读取 `extract-lua` 导出目录（自动复用 `gil-manifest.json` 的脚本 GUID）或任意工作区 Lua 目录。
5. **重打包后自动全量校验（`verifyPatchedGil` / `verifyInjectedGil`）**：校验 24B 容器头尾、`u1`/`u2`/`kind` 保留、Protobuf 无损往返、全部未修改顶层段字节一致性、`f50` 未修改条目及修改条目内非源码子字段字节一致性、回写后源码 SHA-256 一致性、`f9` 未修改控件字节一致性、`f9` 零重复 ID / 零悬空父子与 `rootChildRef` 指针，以及 `f9 -> f50` 跨表悬空挂载检查。
6. **客户端 UI 功能拆组、跨模板依赖闭包、Lua 语义校准与双向 `.gia` / `.save.json` 桥接（`ui-catalog.mjs` / `gia-bridge.mjs` / `save-bridge.mjs` / `lua-guid-calibrator.mjs`）**：
   - 自动识别并保护内置 HUD 布局，将 `.gil` 中的服务端「客户端控件容器（`82`）」与各个客户端控件模板按功能拆组；
   - 提取时默认递归解析「模板引用控件（`89`，`f77`/`f76`）」与「网格视窗列表项（`92`，`f80`/`f79`）」的直接与间接子模板依赖闭包并一并打包；
   - `extractGilUiBundle()` 默认同时生成 **标准 `.gia` + 可直接打开的 `qxqy-simulator-save` v4 `.save.json` + `gil-ui-bridge.json` 溯源快照账本 + `lua/` 源码**；
   - `injectGiaIntoGil()` / `injectGiaFileIntoGil()` 支持「单一功能 UI 新增置入（`mode=add`）」与「按溯源账本原位无损替换（`mode=replace`）」，自动完成全量内部 GUID/父子/`rootChildRef`/模板引用/网格列表项引用/按钮四态/`f74` 脚本挂载重写、未知 `f505` 组件快照保底合并、结构化 `guidRemapLedger` 输出与 Lua 源码安全语义校准，并默认输出新 `.gil` 文件绝不覆写源文件。
7. **服务端变量、信号、本地化与全局音效只读对账（`readonly-context.mjs`）**：
   - 只读解析目标 `.gil` 中的 `f4/f5` 自定义变量、`f10` 服务端信号清单、`f35` 多语言本地化 Key、`f23` 全局音效与 `f12` 全局计时器，并支持导出结构化 JSON 清单与 `StageRef` Lua 常量参考模板。

---

## CLI 用法

```bash
# 1. 校验 .gil / .gia 容器头尾与无损 Protobuf 往返完整性
npm run gil-parse -- verify ./stage.gil

# 2. 查看 .gil 关卡摘要、非空顶层段、f50 客户端脚本与 f9 UI 挂载表
npm run gil-parse -- inspect ./stage.gil
npm run gil-parse -- inspect ./stage.gil --json

# 3. 提取 .gil 内联 Lua 脚本到指定目录，并生成模拟器对账清单 gil-manifest.json
npm run gil-parse -- extract-lua ./stage.gil --out ./extracted-lua

# 4. 仅导出与 beyond-simulator / controlGuidChanges 对账用的桥接清单 JSON
npm run gil-parse -- bridge-manifest ./stage.gil --out ./gil-manifest.json

# 5. 无 .proto 依赖查看任意 .gil / .gia 的 Raw Protobuf 树结构
npm run gil-parse -- raw ./asset.gia --max-depth 5 --max-lines 200

# 6. 局部替换单个或多个 Lua 脚本，保持其余段字节级无损并校验输出新 .gil
npm run gil-parse -- patch ./stage.gil --set-lua src/main.lua=./edited/main.lua --out ./stage.patched.gil

# 7. 从 extract-lua 导出目录（或工作区 Lua 目录）批量回写 .gil
npm run gil-parse -- patch ./stage.gil --from-lua-dir ./extracted-lua --out ./stage.patched.gil

# 8. 直接从千星模拟器 .save.json 同步客户端 Lua 到原 .gil（支持新增脚本与挂载重映射）
npm run gil-parse -- patch ./stage.gil --from-save ./my-game.save.json --workspace ./my-game --upsert --out ./stage.patched.gil

# 9. 使用声明式 JSON 补丁文件并仅在内存中预检校验（不落盘）
npm run gil-parse -- patch ./stage.gil --patch-file ./patch.json --dry-run

# 10. 盘点 .gil 中的全部可提取客户端 UI 功能单元（服务端控件容器 + 客户端模板）
npm run gil-parse -- catalog-ui ./stage.gil

# 11. 提取指定（或全部）客户端 UI，默认同时生成 .gia + .save.json + gil-ui-bridge.json + lua/
npm run gil-parse -- extract-ui ./stage.gil --name "客户端控件容器" --all-scripts --out ./extracted-ui

# 12. 将单一功能客户端 UI (.gia) 无损置入目标 .gil（默认输出 <stem>.patched.gil）
npm run gil-parse -- inject-ui ./stage.gil --gia ./shop-panel.gia --out ./stage.with-shop.gil

# 13. 迭代完成后携带 gil-ui-bridge.json 原位无损回写并输出新 .gil
npm run gil-parse -- inject-ui ./stage.gil --gia ./reexported.gia --bridge ./extracted-ui/gil-ui-bridge.json --out ./stage.v2.gil

# 14. 只读解析目标 .gil 服务端变量、信号、本地化 Key 与全局音效，并导出 JSON 与 Lua 参考模板
npm run gil-parse -- readonly-context ./stage.gil --out ./stage.readonly-context.json --lua-out ./stage-ref.lua

# 15. 自动读取本地原神 config.ini 版本并从零构建空白 .gil（默认超限模式 16 人槽位）
npm run gil-parse -- create-blank --out ./blank.gil --mode overlimit --name "新建奇域"

# 16. 从标准 .gia 直接构建全新的 .gil 存档
npm run gil-parse -- create-from-gia --gia ./ui.gia --out ./new-stage.gil --mode overlimit --name "新建奇域"
```

---

## 编程接口（ESM）

```js
import { readFileSync, writeFileSync } from 'node:fs';
import {
  parseGil,
  parseGia,
  patchGil,
  patchGilFile,
  verifyPatchedGil,
  loadLuaDirPatches,
  loadSimulatorSavePatches,
  buildSimulatorBridgeManifest,
  extractGilLuaFiles,
  unwrapContainer,
  wrapContainer,
  formatRawProtobuf,
} from './index.mjs';

// 1. 解析与对账
const buf = readFileSync('./stage.gil');
const gil = parseGil(buf);
console.log(gil.levelName, gil.scripts.length, gil.ui.mounts);
const manifest = buildSimulatorBridgeManifest(gil);

// 2. 内存局部无损补丁 + 重打包 + 自动校验
const { buffer: patchedBuf, report, verification } = patchGil(buf, {
  scripts: [
    { op: 'replace', relPath: 'src/main.lua', source: 'return { patched = true }\n' },
    { op: 'add', relPath: 'src/new_mod.lua', source: 'return {}\n' },
  ],
  ui: {
    widgetNames: [{ widgetId: 1073741846, name: '主界面容器_v2' }],
  },
  metadata: {
    levelName: '测试关卡 v2',
  },
});

console.log(verification.ok, verification.untouchedTopFieldCount, report.deltaBytes);
writeFileSync('./stage.patched.gil', patchedBuf);

// 3. 从千星模拟器 .save.json 直接打补丁到 .gil 文件
const { patchSpec, warnings } = loadSimulatorSavePatches('./my-game.save.json', {
  workspaceDir: './my-game',
  op: 'upsert',
});
patchGilFile('./stage.gil', './stage.patched.gil', patchSpec, { strictMounts: true });
```

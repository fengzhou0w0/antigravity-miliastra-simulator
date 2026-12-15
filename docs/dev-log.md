# Antigravity Miliastra Simulator 本地开发日志 (Dev Log)

> 本文件用于记录跨轮次、跨版本的工程决策、开发进度、验证结果与遗留事项，方便 AI 与开发者在每次新会话快速对齐上下文。

---

## 2026-12-15 — v1.1.1 开发完成

### 本轮目标来源
- 来源：`d:\Administrator\Desktop\1.1.1更新目标.txt`
- 起始基线：`v1.1.0` (`e1e8f45`)
- 真实 `.gil` 回归样本目录（项目外）：`D:\Administrator\Desktop\UGC项目\仅供测试完整gil样本`（共 16 个 7.2.0 真实 `.gil` 存档，总计 69.22 MB）

### 已解决的 6 个已知问题
1. **Gate D 递归扫描提取存档**：
   - `scripts/qxqy-hook-engine.mjs` 升级 `detectProjectState` 为 3 层受控递归扫描（跳过 `node_modules` / `.git` 等），覆盖 `gil-extracted/<名称>/*.save.json` 及显式传入的 `savePath` / `sourcePath`。
   - `bin/mcp-workspace-router.mjs` 的 `scanPendingGuidLedger` 同步升级为递归扫描。
2. **盲测锁生命周期治理**：
   - `blind_sessions.json` 引入默认 30 分钟 TTL（`QXQY_BLIND_TTL_MS` 可覆写）、过期自动清理、`Stop` 钩子自动解锁、`[QXQY_BLIND_PLAYTEST_UNLOCK]` 显式解锁及 `--clear-blind` CLI 维护入口；活跃会话归零后自动删除文件。
3. **上游运行时版本锁定与兼容性检查**：
   - 新增 `RUNTIME_LOCK.json`（锁定 `beyond-simulator-mcp@0.7.2`、`beyond-simulator-web@0.7.2`，兼容区间 `>=0.7.0 <0.8.0`）与 `lib/runtime-lock.mjs`。
   - `scripts/install.ps1` 与 `scripts/install.sh` 改为从 `RUNTIME_LOCK.json` 安装锁版本并自动执行 `--check`。
   - `qxqy_workspace_status` 接入 `runtimeCompatibility`，版本不匹配或缺失时直接输出告警与修复命令。
4. **真实 7.2.0 `.gil` 样本库无损回归验证**：
   - 新增 `tests/real-gil-regression.test.mjs` 与 `npm run test:real-gil`（支持 `QXQY_REAL_GIL_DIR`，无本地样本时自动 skip）。
   - 在 16 个真实 `.gil` 存档（69.22 MB、19 份 Lua、8294 个 UI 控件）上全部通过：`parseGil` → `patchGil(raw, {})` 100% 字节一致 → `extractGilReadonlyContext` → `catalogGilUiUnits` → 6 个含服务端容器的存档完成 `extractGilUiBundle` → `injectGiaIntoGil(mode: 'replace')` 全顶级节无损校验。
5. **补齐 GitHub Actions CI**：
   - 新增 `.github/workflows/ci.yml`，覆盖 `windows-latest` 与 `ubuntu-latest` × Node 22。
6. **降低 Hook 非千星工作区开销**：
   - `PreToolUse` 不再每次写 `workspaces.json`；对于 `read_file` / `edit_file` / `write_file` / `run_command` 非 MCP 工具，若无活跃 `blind_sessions.json`（1 次 `existsSync` 为假），直接 O(1) `allow` 秒退，零额外磁盘 I/O。

### 已完成的功能与架构增强
- [x] **本地开发日志**：建立 `docs/dev-log.md`
- [x] **Lua `serverGet` / `serverSend` 静态只读对账**：新增 `lib/gil-parser/lua-readonly-audit.mjs`（剥离注释、识别字面量与动态调用、基于编辑距离给出拼写纠正建议），接入 `cli.mjs audit-lua` 与 `qxqy_gil_readonly_context(auditLua: true)`
- [x] **大文件模块化拆分**：
  - `bin/mcp-workspace-router.mjs`（1408 → ~798 行）拆出 `lib/router/tool-definitions.mjs`、`lib/router/app-handlers.mjs`
  - `lib/gil-parser/patch.mjs`（1664 → ~1108 行）拆出 `lib/gil-parser/patch-verify.mjs`、`lib/gil-parser/patch-loaders.mjs`
  - `lib/gil-parser/gia-bridge.mjs`（1876 → ~1710 行）拆出 `lib/gil-parser/gia-verify.mjs`、`lib/gil-parser/gia-diff.mjs`
- [x] **工作台置入前后 UI 树 Diff 预览**：`lib/gil-parser/gia-diff.mjs` 计算新增/更新/移除控件、脚本变更与 GUID 重映射；`lib/gil-workbench/studio-app-html.mjs` 升级为先 `dryRun: true` 预览 UI 树 Diff，用户确认后再落盘写入新 `.gil`

### 验证记录
- `node ./lib/runtime-lock.mjs --check --strict`：通过（`0.7.2` exact）
- `npm test`：17/17 全部通过
- `npm run test:real-gil`：17/17（16 个真实 7.2.0 `.gil` 样本，69.22 MB，6 次完整提取→原位回写）全部通过

### 后续可继续演进的方向（供下轮参考）
- 若需发布 `v1.1.1`，可统一升级 `package.json` / `plugin.json` 版本号并补充 `CHANGELOG.md` 1.1.1 条目。
- `lib/gil-parser/gia-bridge.mjs` 后续可进一步把 `buildGiaFromGilUnits` / `parseGiaUiPackage` 拆入 `gia-package.mjs`。
- 可在工作台 UI 树 Diff 预览中进一步增加按控件折叠树视图及静态 `audit-lua` 一键体检入口。

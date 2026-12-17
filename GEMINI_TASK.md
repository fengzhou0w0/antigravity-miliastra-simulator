# GEMINI_TASK — 完成 v1.4.2 收尾修复、更新插件并发布 Release

> 网页端已完成所有白名单内文件（`lib/`、`scripts/`、`tests/`、`package.json`、`CHANGELOG.md`、`docs/release-notes/v1.4.2.md`）的修复、回归测试（21/21 通过）与本地 commit（`ff3d855`）。
> 请本地 AGY 完成以下 3 个非白名单文件的剩余改动，随后提交、推送 GitHub、打 `v1.4.2` 标签触发 Release，并执行本地插件更新。

## 允许修改的文件
1. `plugin.json`
2. `sidecars/web/main.mjs`
3. `bin/mcp-workspace-router.mjs`

## 执行步骤

### Step 1：同步 `plugin.json` 版本号
- 将 `plugin.json` 中的 `"version": "1.4.1"` 修改为 `"version": "1.4.2"`。

### Step 2：加固 `sidecars/web/main.mjs`
1. 顶部引入 `randomBytes`（`node:crypto`）与 `rmSync`（`node:fs`）。
2. 定义进程级 CSRF Token 与空闲回收常量：
   - `const SIDECAR_CSRF_TOKEN = randomBytes(16).toString('hex');`
   - `const WEB_IDLE_TTL_MS = 30 * 60 * 1000;`
3. 在 `DOWNLOAD_SHIM_JS` 的 `fetch('/__qxqy_proxy_save_download', ...)` headers 中附带 `'x-qxqy-token': ${JSON.stringify(SIDECAR_CSRF_TOKEN)}`。
4. 在 `fixedServer.listen` 与 `sidecarServer.listen` 回调中，通过 `writeState` 将 `s.proxyToken = SIDECAR_CSRF_TOKEN` 写入 `workspaces.json`（与 `lib/router/app-handlers.mjs` 已合入的 `x-qxqy-token` 请求头对齐）。
5. 在 `writeState` 的 `renameSync` 重试失败回退写入后，增加 `try { rmSync(tmp, { force: true }); } catch {}` 清理临时文件。
6. 为 `/__qxqy_proxy_reset_instance` 与 `/__qxqy_proxy_save_download` 增加 `req.headers['x-qxqy-token'] === SIDECAR_CSRF_TOKEN` 校验（不匹配返回 403 JSON）。
7. 在 `resetWebBackendForWorkspace(targetWorkspace)` 中校验 `targetWorkspace` 必须在已知工作区集合内（`defaultScratch`、`workspaces.json` 的 `activeWorkspace` / `byConversation`、或 `gil-workbench.json` 的 `instances[].workspace`），否则抛 403 错误；在 `/__qxqy_proxy_save_download` 中拦截 `safeName === '.' || safeName === '..'` 回退为 `'qxqy-export.bin'`。
8. 在 `webInstances` 记录中维护 `lastUsedAt`，增加 5 分钟周期的 `.unref()` 定时器回收超过 `WEB_IDLE_TTL_MS` 且非当前活跃工作区的子进程；在代理转发时补充 `req.once('close', () => { if (!res.writableEnded) upstreamReq.destroy(); });`。

### Step 3：加固 `bin/mcp-workspace-router.mjs`
1. 定义 `const RPC_TIMEOUT_MS = Math.max(5000, Number(process.env.QXQY_RPC_TIMEOUT_MS) || 60000);`。
2. 在 `BackendProcess.request()` 中为每个请求挂接 `setTimeout(..., RPC_TIMEOUT_MS)`（带 `.unref?.()`），收到响应、进程 error/exit 或发送异常时 `clearTimeout`。
3. 在 `BackendProcess.ensureInitialized()` 的 Promise 链末尾增加 `.catch(err => { this.readyPromise = null; throw err; })`，避免初始化失败被永久缓存。
4. 抽离 `resolveHandleRoute(incomingHandle, info)` 消除 `qxqy_gil_inject_ui` 与通用句柄路由中的重复代码；将 `clientInfo.version` 与 `serverInfo.version` 更新为 `'1.4.2'`。

### Step 4：全量验收、提交、推送、发版与更新插件
1. 运行 `npm test`，确保 21/21 全部通过（如需要可顺手在 `tests/smoke.test.mjs` 补充 Sidecar 403 Token 校验测试）。
2. 提交上述 3 个文件的改动：
   ```bash
   git add plugin.json sidecars/web/main.mjs bin/mcp-workspace-router.mjs
   git commit -m "chore(release): harden sidecar proxy & MCP router, bump plugin.json, and release v1.4.2"
   ```
3. 推送主分支并创建/推送 `v1.4.2` 标签触发 `.github/workflows/release.yml` 自动发布 GitHub Release：
   ```bash
   git push origin main
   git tag -a v1.4.2 -m "Release v1.4.2"
   git push origin v1.4.2
   ```
4. 更新本地 Antigravity 插件：
   ```powershell
   npm run install:win
   ```
5. 完成后向用户汇报：`npm test` 结果、GitHub push & tag 状态、Release 链接以及本地插件更新结果。

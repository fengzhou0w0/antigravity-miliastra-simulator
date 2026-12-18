# 千星模拟器非侵入式 Mod（热补丁）开发规范

为保证上游包（`beyond-simulator-web` / `beyond-simulator-mcp`）磁盘文件的完整性（不修改 `node_modules` 中的任何上游文件，不破坏 `npm` 校验与版本升级），所有针对模拟器的缺陷修复与增强均通过 `miliastra-simulator` 插件的 **Sidecar 代理层 Mod 机制**在运行时动态生效。

## 1. 目录与命名约定

- 所有 Mod 存放于 `plugins/miliastra-simulator/mods/` 目录。
- 文件名必须以 `.mod.mjs` 结尾，例如 `mask-enable-fill.mod.mjs`。
- 所有 Mod 由 `mods/index.mjs` 统一加载并注册。

## 2. Mod 类型

1. **资源热补丁（`type: 'asset'`）**
   - 适用于修复上游打包产物（如 `/play-renderer.js`、`/editor.js`）内部模块作用域函数的逻辑缺陷。
   - 必须提供 `match(reqPath, contentType)` 与 `apply(code, ctx)`。
   - 代理层会自动为匹配的请求强制 `accept-encoding: identity` 并剥离缓存协商头（`if-none-match` / `if-modified-since`），确保每次都能基于最新 Mod 重新注入，同时在响应头附带 `x-qxqy-mods`。

2. **运行时脚本注入（`type: 'client-script'`）**
   - 适用于页面 DOM、全局 API、事件拦截或调试增强。
   - 必须提供 `injectTarget`（`'editor' | 'play' | 'both'`）与 `script`（或 `getScript(ctx)`）。
   - 由代理层通过同源端点 `/__qxqy_mod/<id>.js` 下发（满足上游 `script-src 'self'` CSP 策略），并注入到对应 HTML 的 `<head>` 或 `</body>` 前。

3. **Node 后端热补丁（`type: 'backend'`）**
   - 适用于修复上游 Node 后端包（`beyond-simulator-web/dist/server.js`、`worker.js` 与 `beyond-simulator-mcp/dist/index.js`、`worker.js`）的运行时逻辑缺陷。
   - 必须提供 `match(targetUrl)` 与 `apply(code, ctx)`；若需与前端资源协同，可额外声明 `matchAsset(reqPath)` 与 `applyAsset(code, ctx)`，由同一开关同步控制。若存在 shebang（`#!/usr/bin/env node`），幂等标记注释必须追加在文件末尾而非第 1 行。
   - Sidecar 与 MCP 路由启动上游子进程时通过 `--import` 注入 [mods/backend-register.mjs](./backend-register.mjs)（优先使用 Node `module.registerHooks()`，低版本回退 `module.register()`），并通过透传 `--import` 覆盖 `worker_threads`；在顶栏切换 `backend` 类 Mod 开关时会自动重启 Web 后端进程使其立即生效。

## 3. 强制安全与幂等红线

1. **锚点校验（Fail-Safe）**：`asset` 类 Mod 必须先精确匹配目标代码锚点。若上游版本升级导致锚点不存在，**严禁强行替换或抛错阻断启动**，必须返回 `{ applied: false, code, reason: 'anchor_not_found' }`，自动安全降级。
2. **严格幂等**：重复执行 `apply()` 不得产生双重补丁。
3. **局部作用域隔离**：补丁代码不得污染全局命名空间，不得引入未声明的外部依赖。
4. **可观测与可一键关闭**：
   - 访问代理端点 `GET /__qxqy_mods` 可实时查看所有 Mod 的加载状态、命中次数与降级原因。
   - 设置环境变量 `QXQY_DISABLE_MODS=1` 可禁用全部 Mod；设置 `QXQY_DISABLE_MODS=id1,id2` 可按 ID 禁用指定 Mod，便于与上游原版做 A/B 对照。

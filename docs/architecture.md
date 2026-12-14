# Architecture & Engineering Design Notes

本文档说明 **Antigravity Miliastra Simulator**（`antigravity-miliastra-simulator` / 插件 ID：`miliastra-simulator`）如何在 Antigravity 2.0 中无损复刻并增强 DeepSeek Harness（`dsh-plugin-beyond-simulator`）的架构体验，以及解决的四大关键底层工程问题。完整调研推导过程见 [docs/research/README.md](./research/README.md)。

## 1. 系统拓扑总览

```text
Antigravity 2.0 Host
├── hooks.json (SessionStart / PreInvocation / PreToolUse / Stop)
│   └── scripts/qxqy-hook-engine.mjs
│       ├── 实时捕获 workspacePaths[0] -> ${PLUGIN_DATA}/workspaces.json
│       └── 五大可配置物理门禁 (Gates A-E)
├── mcp_config.json (Stdio Transport)
│   └── bin/mcp-workspace-router.mjs
│       ├── 懒启动 & 池化 beyond-simulator-mcp (--workspace <ws>)
│       ├── 句柄命名空间重写 ws-<sha1_8>:project-<n>（防并发碰撞 + 跨会话盲测接力）
│       ├── 独立命名空间 .gil UI 双向桥接工具 qxqy_gil_inspect_ui / qxqy_gil_extract_ui / qxqy_gil_inject_ui（零侵入上游）
│       └── MCP App ui://miliastra-simulator/studio.html（顶栏一键推送 GUID 账本给 AI）
├── sidecars/web/sidecar.json (SIDECAR_UI_ENTRYPOINT_AUX_PANE)
│   └── sidecars/web/main.mjs
│       ├── 懒启动 & 管理 beyond-simulator-web (--workspace <ws> --port 4181+)
│       └── 回环同源反代 (:4173 + ANTIGRAVITY_SIDECAR_WEB_PORT)
│           ├── 严格仅放行 127.0.0.1 / localhost
│           ├── 对齐上游 Host/Origin 满足 web/server.js 防 CSRF 校验
│           └── 精准剥离响应头 frame-ancestors 'none' 打通右侧面板内嵌
├── rules/AGENTS.md (~3.2KB 无 Frontmatter 常驻路由)
├── lib/gil-parser/ (独立零依赖 .gil/.gia 解析、Lua 补丁、UI 功能拆组、.gia/.save.json 双向提取与无损置入模块)
└── skills/
    ├── qxqy-gil-bridge/ (本项目独立 .gil ↔ UI 双向桥接工作流 Skill，sync-upstream 零覆盖)
    ├── qxqy-game-studio/ (+ workflows/qxqy_studio_pipeline.py)
    ├── qxqy-simulator/
    ├── miliastra-image-css-builder/
    ├── miliastra-image-svg-builder/
    └── miliastra-image-asset-selector/
```

## 2. 解决的四大底层工程陷阱

1. **突破全局 Stdio MCP 静态 `--workspace` 限制**：Antigravity 全局插件 MCP 进程长驻后台，通过 `hooks.json` 每次切换对话/工作区时原子写入 `${PLUGIN_DATA}/workspaces.json`，由路由网关按工作区目录按需池化后端进程并自动将工作区内绝对路径归一化为相对路径。
2. **消除多工作区 `project-1` 句柄碰撞并支撑 Step 6 盲测跨代理接力**：上游每个 `beyond-simulator-mcp` 进程从 `project-1` 递增计数。路由网关统一将句柄重写为 `ws-<sha1_8>:project-<n>`，保证多项目并发绝不互冲，且 `run_workflow` 盲测子代理留下的存活句柄可被主代理无缝接管调用 `history` + `saveCase`。
3. **打通 `beyond-simulator-web` 的 CSP 与同源校验**：上游 `web/server.js` 对 `/editor` 下发 `frame-ancestors 'none'` 且强校验 POST `Origin === Host`。`sidecars/web/main.mjs` 通过纯本地回环同源代理，在不削弱其他 CSP 安全项且不暴露公网的前提下完美支持 Antigravity 右侧面板内嵌。
4. **把软提示词约束升级为系统级物理硬门禁**：借助 Antigravity 生命周期 Hook，在 `PreToolUse` 与 `Stop` 层直接拦截黑盒盲测偷看源码、Steps 1–4 提前开模拟器、2D 阶段误调 3D 节点库、以及未清账 `controlGuidChanges` 时强行 `script_sync apply`，同时支持通过 `.qxqy-gates.json` 按需松绑。

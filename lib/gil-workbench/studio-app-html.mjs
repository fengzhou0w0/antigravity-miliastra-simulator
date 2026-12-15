// SPDX-License-Identifier: GPL-3.0-or-later
// MCP App HTML renderer for the Miliastra Simulator right-hand panel
// with integrated bidirectional .gil visual workbench drawer.

export function renderStudioAppHtml(proxyOrigin) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>千星奇域 2D+Lua 模拟器</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 0; display: flex; flex-direction: column; height: 100vh; background: var(--color-background-primary, #18181b); color: var(--color-text-primary, #f4f4f5); font-family: var(--font-sans, system-ui, -apple-system, sans-serif); overflow: hidden; font-size: 12px; }
  .toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 10px; background: var(--color-background-secondary, #27272a); border-bottom: 1px solid var(--color-border-primary, #3f3f46); flex-shrink: 0; }
  .left, .right { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .ws { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 150px; opacity: 0.72; font-family: monospace; font-size: 11px; }
  .inst-select { max-width: 170px; font-size: 11px; padding: 3px 5px; }
  .inst-bar { display: none; align-items: center; gap: 6px; flex-wrap: wrap; padding: 6px 10px; background: rgba(79, 70, 229, 0.12); border-bottom: 1px solid rgba(99, 102, 241, 0.35); flex-shrink: 0; }
  .inst-bar.open { display: flex; }
  button { cursor: pointer; border: 1px solid var(--color-border-primary, #52525b); background: var(--color-background-primary, #18181b); color: var(--color-text-primary, #f4f4f5); border-radius: 6px; padding: 4px 8px; font-size: 12px; white-space: nowrap; }
  button.primary { background: #4f46e5; border-color: #6366f1; color: #fff; font-weight: 500; }
  button.success { background: #059669; border-color: #10b981; color: #fff; font-weight: 500; }
  button.warn { background: #b45309; border-color: #d97706; color: #fff; font-weight: 500; }
  button.active-tab { border-color: #818cf8; background: rgba(99, 102, 241, 0.22); }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button:hover:not(:disabled) { opacity: 0.92; }
  input[type="text"], select { background: var(--color-background-primary, #18181b); color: var(--color-text-primary, #f4f4f5); border: 1px solid var(--color-border-primary, #52525b); border-radius: 5px; padding: 4px 6px; font-size: 12px; }
  .status { font-size: 11px; opacity: 0.85; max-width: 240px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pill { display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 500; }
  .pill-replace { background: rgba(16, 185, 129, 0.2); color: #6ee7b7; border: 1px solid rgba(16, 185, 129, 0.4); }
  .pill-add { background: rgba(245, 158, 11, 0.2); color: #fcd34d; border: 1px solid rgba(245, 158, 11, 0.4); }
  .pill-muted { background: rgba(161, 161, 170, 0.18); color: #d4d4d8; border: 1px solid rgba(161, 161, 170, 0.3); }
  .pill-danger { background: rgba(239, 68, 68, 0.2); color: #fca5a5; border: 1px solid rgba(239, 68, 68, 0.45); }
  .pill-import { background: rgba(59, 130, 246, 0.2); color: #93c5fd; border: 1px solid rgba(59, 130, 246, 0.4); }
  .pill-process { background: rgba(139, 92, 246, 0.22); color: #c4b5fd; border: 1px solid rgba(139, 92, 246, 0.45); }
  .pill-export { background: rgba(16, 185, 129, 0.2); color: #6ee7b7; border: 1px solid rgba(16, 185, 129, 0.4); }

  .drawer { display: none; flex-direction: column; gap: 8px; padding: 10px 12px; background: var(--color-background-secondary, #202024); border-bottom: 1px solid var(--color-border-primary, #3f3f46); max-height: 58vh; overflow-y: auto; flex-shrink: 0; }
  .drawer.open { display: flex; }
  .drawer-top { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .drawer-top select { min-width: 200px; max-width: 320px; }
  .drawer-top input[type="text"] { flex: 1; min-width: 190px; }
  .metrics { display: flex; flex-wrap: wrap; gap: 6px; font-size: 11px; opacity: 0.9; }
  .metric-chip { padding: 2px 7px; border-radius: 5px; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.1); }
  .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 10px; }
  .card { background: var(--color-background-primary, #18181b); border: 1px solid var(--color-border-primary, #3f3f46); border-radius: 8px; padding: 9px 10px; display: flex; flex-direction: column; gap: 7px; }
  .card-title { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-weight: 600; font-size: 12px; }
  .unit-list { max-height: 155px; overflow-y: auto; border: 1px solid var(--color-border-primary, #3f3f46); border-radius: 6px; padding: 4px; display: flex; flex-direction: column; gap: 4px; }
  .unit-row { display: flex; align-items: center; gap: 6px; padding: 3px 5px; border-radius: 4px; }
  .unit-row:hover { background: rgba(255,255,255,0.05); }
  .unit-meta { font-size: 11px; opacity: 0.72; margin-left: auto; white-space: nowrap; }
  .row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .info-box { padding: 6px 8px; border-radius: 6px; font-size: 11px; line-height: 1.45; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.1); word-break: break-all; }
  .warn-box { padding: 6px 8px; border-radius: 6px; font-size: 11px; line-height: 1.45; background: rgba(245, 158, 11, 0.13); border: 1px solid rgba(245, 158, 11, 0.4); color: #fde68a; }
  .result-box { padding: 6px 8px; border-radius: 6px; font-size: 11px; line-height: 1.45; background: rgba(16, 185, 129, 0.12); border: 1px solid rgba(16, 185, 129, 0.35); word-break: break-all; }
  .error-box { padding: 6px 8px; border-radius: 6px; font-size: 11px; line-height: 1.45; background: rgba(239, 68, 68, 0.15); border: 1px solid rgba(239, 68, 68, 0.45); color: #fecaca; word-break: break-all; }
  .history-panel { display: none; flex-direction: column; gap: 7px; }
  .history-panel.open { display: flex; }
  .history-list { max-height: 210px; overflow-y: auto; display: flex; flex-direction: column; gap: 7px; }
  .history-dir { border: 1px solid var(--color-border-primary, #3f3f46); border-radius: 6px; padding: 7px 8px; background: rgba(255,255,255,0.025); display: flex; flex-direction: column; gap: 5px; }
  .history-dir-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .history-dir-path { font-family: monospace; font-size: 10.5px; opacity: 0.7; word-break: break-all; }
  .history-file-row { display: flex; flex-direction: column; gap: 3px; padding: 5px 6px; border-radius: 5px; background: rgba(0,0,0,0.2); border: 1px solid rgba(255,255,255,0.06); }
  .history-file-top { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
  .history-file-detail { font-size: 11px; opacity: 0.78; word-break: break-all; }
  .filter-btn { padding: 2px 7px; font-size: 11px; }
  .filter-btn.active { border-color: #818cf8; background: rgba(99, 102, 241, 0.24); }
  label.inline { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; cursor: pointer; }
  .main-split { flex: 1; display: flex; min-height: 0; overflow: hidden; }
  iframe { flex: 1; width: 100%; height: 100%; border: 0; background: #09090b; min-width: 0; }
  .ai-sidebar { display: none; width: 360px; max-width: 46vw; min-width: 280px; flex-shrink: 0; flex-direction: column; border-left: 1px solid var(--color-border-primary, #3f3f46); background: var(--color-background-secondary, #202024); }
  .ai-sidebar.open { display: flex; }
  .ai-side-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 8px 10px; border-bottom: 1px solid var(--color-border-primary, #3f3f46); background: var(--color-background-primary, #18181b); }
  .ai-side-sub { display: flex; align-items: center; gap: 5px; padding: 6px 10px; border-bottom: 1px solid var(--color-border-primary, #3f3f46); flex-wrap: wrap; }
  .ai-side-ctx { padding: 5px 10px; font-size: 11px; opacity: .82; background: rgba(79, 70, 229, 0.1); border-bottom: 1px solid rgba(99, 102, 241, 0.25); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ai-messages { flex: 1; overflow-y: auto; padding: 10px; display: flex; flex-direction: column; gap: 8px; }
  .ai-msg { padding: 8px 10px; border-radius: 8px; font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-word; }
  .ai-msg.user { align-self: flex-end; max-width: 90%; background: rgba(79, 70, 229, 0.28); border: 1px solid rgba(129, 140, 248, 0.45); }
  .ai-msg.assistant { align-self: flex-start; max-width: 96%; background: var(--color-background-primary, #18181b); border: 1px solid var(--color-border-primary, #3f3f46); }
  .ai-msg.sys { align-self: center; font-size: 11px; opacity: .75; padding: 4px 8px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08); }
  .ai-tools { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 4px; }
  .ai-tool-tag { font-size: 10px; padding: 1px 6px; border-radius: 999px; background: rgba(16, 185, 129, 0.16); color: #6ee7b7; border: 1px solid rgba(16, 185, 129, 0.35); font-family: monospace; }
  .ai-quick-row { display: flex; flex-wrap: wrap; gap: 4px; padding: 6px 10px 2px; border-top: 1px solid var(--color-border-primary, #3f3f46); }
  .ai-quick-btn { padding: 2px 7px; font-size: 11px; border-radius: 999px; opacity: .9; }
  .ai-composer { padding: 6px 10px 9px; display: flex; flex-direction: column; gap: 6px; }
  .ai-composer textarea { width: 100%; min-height: 58px; max-height: 140px; resize: vertical; background: var(--color-background-primary, #18181b); color: var(--color-text-primary, #f4f4f5); border: 1px solid var(--color-border-primary, #52525b); border-radius: 6px; padding: 6px 8px; font: 12px/1.45 inherit; }
  .ai-composer-foot { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
</style>
</head>
<body>
  <div class="toolbar">
    <div class="left">
      <strong>千星模拟器</strong>
      <select id="instance-select" class="inst-select" title="切换独立千星模拟器实例（每个实例拥有独立编辑器进程与 .gil 处理状态，互不干扰）">
        <option value="default">默认实例（当前工作区）</option>
      </select>
      <button id="btn-new-instance" type="button" style="padding:3px 6px;font-size:11px;" title="新建独立千星模拟器实例">+ 实例</button>
      <button id="btn-reset-instance" type="button" style="padding:3px 6px;font-size:11px;" title="初始化当前实例：重启空白模拟器并清空当前实例的 .gil 接入与暂存状态（不删除磁盘文件）">初始化实例</button>
      <button id="btn-del-instance" type="button" style="padding:3px 6px;font-size:11px;display:none;" title="移除当前自定义实例（不删除磁盘文件）">移除</button>
      <span id="ws-path" class="ws">加载工作区中...</span>
      <button id="btn-mode-editor" type="button">编辑器</button>
      <button id="btn-mode-play" class="success" type="button" title="直接进入千星模拟器试玩界面（/editor/play）">▶ 试玩</button>
      <button id="btn-mode-preview" type="button">实时预览</button>
    </div>
    <div class="right">
      <span id="status-msg" class="status"></span>
      <button id="btn-toggle-gil" type="button" title="展开/收起 .gil 双向桥接工作台">.gil 工作台 <span id="gil-badge" class="pill pill-muted">未接入</span></button>
      <button id="btn-toggle-ai-chat" class="primary" type="button" title="弹出/收起 AI 对话侧栏，方便让 AI 实时修改当前千星编辑器中的 UI 与 Lua 脚本">💬 AI 对话</button>
      <button id="btn-sync-guid" class="primary" type="button" title="读取当前已保存存档中的 controlGuidChanges 并一键发给当前对话 AI 完成语义级 Lua 索引同步">一键推送 GUID 账本给 AI</button>
    </div>
  </div>

  <div id="new-instance-bar" class="inst-bar">
    <strong>新建独立实例：</strong>
    <input id="new-inst-name" type="text" style="width:150px;" placeholder="实例名（如：骰子UI）" />
    <input id="new-inst-ws" type="text" style="flex:1; min-width:180px;" placeholder="独立工作区路径（留空自动分配隔离目录）" />
    <button id="btn-confirm-new-inst" class="primary" type="button" style="padding:3px 9px;font-size:11px;">创建并切换</button>
    <button id="btn-cancel-new-inst" type="button" style="padding:3px 8px;font-size:11px;">取消</button>
  </div>

  <div id="gil-drawer" class="drawer">
    <div class="drawer-top">
      <strong>.gil 目录：</strong>
      <select id="gil-dir-select"><option value="">（加载目录中...）</option></select>
      <input id="gil-dir-input" type="text" placeholder="粘贴本机 .gil 文件夹目录并接入（也兼容单个 .gil 路径）..." />
      <button id="btn-attach-dir" type="button">接入目录</button>
      <button id="btn-refresh-wb" type="button">刷新</button>
      <button id="btn-toggle-history" type="button" title="展开/收起按目录分组的 .gil 导入、处理与导出历史">历史记录 <span id="history-count-badge" class="pill pill-muted">0</span></button>
    </div>
    <div id="gil-metrics" class="metrics"></div>

    <div class="grid-2">
      <!-- Left Card: Extract (.gil -> Simulator) -->
      <div class="card">
        <div class="card-title">
          <span>可视化提取（.gil → 模拟器）</span>
          <span class="row">
            <button id="btn-select-all-units" type="button" style="padding:2px 6px;font-size:11px;">全选</button>
            <button id="btn-clear-units" type="button" style="padding:2px 6px;font-size:11px;">清空</button>
          </span>
        </div>
        <div class="row">
          <span style="opacity:.75;">目标 .gil：</span>
          <select id="gil-select" style="flex:1; min-width:150px;"><option value="">（当前目录暂无 .gil 文件）</option></select>
          <button id="btn-export-readonly" type="button" style="padding:3px 7px;font-size:11px;" title="只读解析当前选中 .gil 的服务端自定义变量、信号、本地化 Key 与全局音效，并导出 JSON 与 Lua 参考模板">导出只读对账</button>
        </div>
        <div id="unit-list" class="unit-list"><div style="opacity:.65;padding:6px;">请先选择目录并选中目标 .gil</div></div>
        <div id="extract-extra-preview" class="info-box" style="display:none;"></div>
        <div class="row">
          <label class="inline" title="默认勾选携带全部 f50 脚本；取消勾选时仍会自动递归补齐被 require(...) 引用的辅助模块"><input id="chk-all-scripts" type="checkbox" checked /> 携带全部 f50 脚本</label>
          <label class="inline"><input id="chk-ref-closure" type="checkbox" checked /> 自动包含依赖子模板</label>
          <label class="inline" title="自动将 .gil 中的服务端自定义变量(f4/f5)与信号(f10)映射为上游 serverLogic 规则"><input id="chk-server-logic" type="checkbox" checked /> 导入服务端逻辑(变量/信号)</label>
          <label class="inline" title="强制将所有容器节点 showCursor 设为 true，确保模拟器试玩时始终支持鼠标交互"><input id="chk-force-show-cursor" type="checkbox" checked /> 强制开启鼠标交互</label>
        </div>
        <div class="row">
          <span style="font-size:11px;opacity:.72;">保留原路径对齐 <code>default_import_file/</code></span>
          <span class="row" style="margin-left:auto;">
            <button id="btn-extract-open" type="button">提取并编辑</button>
            <button id="btn-extract-play" class="success" type="button" title="全量提取 UI + Lua 脚本 + 服务端逻辑并直接进入试玩界面">▶ 一键提取并试玩</button>
          </span>
        </div>
        <div id="extract-result" style="display:none;"></div>
      </div>

      <!-- Right Card: Write-back & Export (Simulator -> .gil) -->
      <div class="card">
        <div class="card-title">
          <span>回写与导出（模拟器 → .gil）</span>
          <span id="intent-pill" class="pill pill-muted">检测中</span>
        </div>
        <div class="row">
          <span style="opacity:.75;">当前存档：</span>
          <select id="save-select" style="flex:1; min-width:140px;"><option value="">（未检测到 .save.json）</option></select>
        </div>
        <div id="provenance-box" class="info-box">正在识别当前存档来源...</div>
        <div id="guid-warning-box" class="warn-box" style="display:none;"></div>
        <div class="row">
          <input id="inject-out-name" type="text" style="flex:1; min-width:130px;" placeholder="导出文件名或路径（留空默认在原目录生成 <原名>.patched.gil）" />
          <button id="btn-copy-gil-name" type="button" style="padding:4px 7px;font-size:11px;" disabled title="复制当前目标 .gil 的原文件名到剪贴板">复制原名</button>
          <select id="inject-cal-mode" title="GUID 碰撞重映射后的 Lua 源码自动语义校准策略">
            <option value="safe">Lua 安全校准</option>
            <option value="all">Lua 全量校准</option>
            <option value="none">仅扫描提醒</option>
          </select>
        </div>
        <div class="row">
          <label class="inline" id="force-guid-wrap" style="display:none;"><input id="chk-force-guid" type="checkbox" /> 忽略未清账 GUID 提醒强行置入</label>
          <span class="row" style="margin-left:auto;">
            <button id="btn-stage-inject" class="primary" type="button" title="将当前存档无损写入临时 .gil 并预览 UI 树 Diff（不改动原目录）">暂存并预览 Diff</button>
            <button id="btn-export-gil" class="success" type="button" disabled title="将已暂存的临时 .gil 正式导出到原 .gil 目录（无原目录时导出到工作区 gil-exported/）">导出 .gil</button>
          </span>
        </div>
        <div id="inject-diff-preview" class="info-box" style="display:none; margin-top:4px;"></div>
        <div id="inject-result" style="display:none;"></div>
      </div>
    </div>

    <!-- Collapsible History Panel: grouped by folder directory -->
    <div id="gil-history-panel" class="card history-panel">
      <div class="card-title">
        <span>目录与 .gil 操作历史（导入 / 处理 / 导出）</span>
        <span class="row">
          <button type="button" class="filter-btn active" data-history-filter="all">全部</button>
          <button type="button" class="filter-btn" data-history-filter="import">导入</button>
          <button type="button" class="filter-btn" data-history-filter="process">处理</button>
          <button type="button" class="filter-btn" data-history-filter="export">导出</button>
          <label class="inline" style="margin-left:4px;"><input id="chk-history-cur-dir" type="checkbox" /> 仅看当前目录</label>
        </span>
      </div>
      <div id="history-list" class="history-list"><div style="opacity:.65;padding:6px;">暂无目录与 .gil 操作历史</div></div>
    </div>
  </div>

  <div class="main-split">
    <iframe id="sim-frame" src="about:blank" allow="autoplay; clipboard-read; clipboard-write"></iframe>
    <aside id="ai-chat-sidebar" class="ai-sidebar" aria-label="AI 实时助手对话侧栏">
      <div class="ai-side-head">
        <span class="row" style="gap:5px;">
          <strong>💬 AI 实时助手</strong>
          <span id="ai-run-pill" class="pill pill-muted">就绪</span>
        </span>
        <span class="row" style="gap:4px;">
          <button id="btn-ai-reload-editor" type="button" style="padding:2px 6px;font-size:11px;" title="将 AI 刚保存的最新存档同步重载到左侧千星编辑器">🔄 同步编辑器</button>
          <button id="btn-ai-close" type="button" style="padding:2px 7px;font-size:11px;" title="收起 AI 对话侧栏">×</button>
        </span>
      </div>
      <div class="ai-side-sub">
        <select id="ai-conv-select" style="flex:1;min-width:120px;font-size:11px;" title="切换近期千星 AI 对话记录">
          <option value="">+ 新建千星 AI 对话</option>
        </select>
        <select id="ai-model-select" style="font-size:11px;" title="选择 AI 模型档位">
          <option value="flash">Flash（快）</option>
          <option value="pro">Pro（强）</option>
        </select>
      </div>
      <div id="ai-ctx-bar" class="ai-side-ctx">正在读取当前编辑器存档上下文...</div>
      <div id="ai-messages" class="ai-messages">
        <div class="ai-msg sys">在这里直接告诉 AI 你想改的 UI 或 Lua 逻辑，AI 会自动修改存档并在完成后同步刷新左侧千星编辑器。</div>
      </div>
      <div class="ai-quick-row">
        <button type="button" class="ai-quick-btn" data-ai-prompt="检查当前存档的 Lua 脚本和 UI 控件，排查并修复可能导致试玩报错的问题，然后保存并刷新预览。">排查试玩报错</button>
        <button type="button" class="ai-quick-btn" data-ai-prompt="帮我优化当前界面的布局与视觉层级，让手机和电脑 16:9 画布都更清晰美观，改完保存并刷新。">优化 UI 布局</button>
        <button type="button" class="ai-quick-btn" data-ai-prompt="读取当前存档并检查所有按钮交互与动效，给核心按钮加上清晰的点击反馈，保存并刷新。">增强按钮交互</button>
      </div>
      <div class="ai-composer">
        <textarea id="ai-chat-input" placeholder="输入修改需求（Enter 发送，Shift+Enter 换行）...例如：把开始按钮移到屏幕正下方并放大 20%"></textarea>
        <div class="ai-composer-foot">
          <label class="inline" title="自动附带当前工作区路径、当前存档路径与目标 .gil 路径，方便 AI 直接调用工具修改"><input id="chk-ai-ctx" type="checkbox" checked /> 附带编辑器上下文</label>
          <button id="btn-ai-send" class="primary" type="button">发送</button>
        </div>
      </div>
    </aside>
  </div>
  <script>
    (function() {
      const PROXY = ${JSON.stringify(proxyOrigin)};
      const frame = document.getElementById('sim-frame');
      const instanceSelect = document.getElementById('instance-select');
      const btnNewInstance = document.getElementById('btn-new-instance');
      const btnResetInstance = document.getElementById('btn-reset-instance');
      const btnDelInstance = document.getElementById('btn-del-instance');
      const newInstanceBar = document.getElementById('new-instance-bar');
      const newInstNameInput = document.getElementById('new-inst-name');
      const newInstWsInput = document.getElementById('new-inst-ws');
      const btnConfirmNewInst = document.getElementById('btn-confirm-new-inst');
      const btnCancelNewInst = document.getElementById('btn-cancel-new-inst');
      const wsEl = document.getElementById('ws-path');
      const statusEl = document.getElementById('status-msg');
      const btnGuid = document.getElementById('btn-sync-guid');
      const btnToggleGil = document.getElementById('btn-toggle-gil');
      const btnToggleAiChat = document.getElementById('btn-toggle-ai-chat');
      const aiSidebar = document.getElementById('ai-chat-sidebar');
      const aiRunPill = document.getElementById('ai-run-pill');
      const btnAiReloadEditor = document.getElementById('btn-ai-reload-editor');
      const btnAiClose = document.getElementById('btn-ai-close');
      const aiConvSelect = document.getElementById('ai-conv-select');
      const aiModelSelect = document.getElementById('ai-model-select');
      const aiCtxBar = document.getElementById('ai-ctx-bar');
      const aiMessagesEl = document.getElementById('ai-messages');
      const aiChatInput = document.getElementById('ai-chat-input');
      const chkAiCtx = document.getElementById('chk-ai-ctx');
      const btnAiSend = document.getElementById('btn-ai-send');
      const gilBadge = document.getElementById('gil-badge');
      const drawer = document.getElementById('gil-drawer');
      const gilDirSelect = document.getElementById('gil-dir-select');
      const gilDirInput = document.getElementById('gil-dir-input');
      const btnAttachDir = document.getElementById('btn-attach-dir');
      const btnToggleHistory = document.getElementById('btn-toggle-history');
      const historyCountBadge = document.getElementById('history-count-badge');
      const historyPanel = document.getElementById('gil-history-panel');
      const historyList = document.getElementById('history-list');
      const chkHistoryCurDir = document.getElementById('chk-history-cur-dir');
      const gilSelect = document.getElementById('gil-select');
      const btnExportReadonly = document.getElementById('btn-export-readonly');
      const gilMetrics = document.getElementById('gil-metrics');
      const saveSelect = document.getElementById('save-select');
      const intentPill = document.getElementById('intent-pill');
      const provenanceBox = document.getElementById('provenance-box');
      const guidWarningBox = document.getElementById('guid-warning-box');
      const forceGuidWrap = document.getElementById('force-guid-wrap');
      const chkForceGuid = document.getElementById('chk-force-guid');
      const injectOutName = document.getElementById('inject-out-name');
      const btnCopyGilName = document.getElementById('btn-copy-gil-name');
      const injectCalMode = document.getElementById('inject-cal-mode');
      const btnStageInject = document.getElementById('btn-stage-inject');
      const btnExportGil = document.getElementById('btn-export-gil');
      const injectDiffPreview = document.getElementById('inject-diff-preview');
      const injectResult = document.getElementById('inject-result');
      const unitList = document.getElementById('unit-list');
      const extractExtraPreview = document.getElementById('extract-extra-preview');
      const chkAllScripts = document.getElementById('chk-all-scripts');
      const chkRefClosure = document.getElementById('chk-ref-closure');
      const chkServerLogic = document.getElementById('chk-server-logic');
      const chkForceShowCursor = document.getElementById('chk-force-show-cursor');
      const btnExtractOpen = document.getElementById('btn-extract-open');
      const btnExtractPlay = document.getElementById('btn-extract-play');
      const extractResult = document.getElementById('extract-result');

      let nextId = 1;
      const pending = new Map();
      let hostCaps = {};
      let wbState = null;
      let historyFilter = 'all';
      const sessionIdsByInstance = new Map();
      let aiActiveConvId = '';
      let aiLastRunState = 'RUN_STATE_IDLE';
      let aiPollTimer = null;
      let aiLocalMessages = [];
      let aiServiceAvailable = true;

      function makeSessionId(instId) {
        const safeInst = String(instId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24) || 'default';
        let rand = '';
        try {
          const bytes = new Uint8Array(8);
          crypto.getRandomValues(bytes);
          rand = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
        } catch {
          rand = Math.random().toString(16).slice(2, 10) + Date.now().toString(36);
        }
        return 'qxqy_' + safeInst + '_' + rand;
      }

      function getEditorSessionId(instId) {
        const key = String(instId || wbState?.activeInstanceId || 'default');
        let sid = sessionIdsByInstance.get(key);
        if (!sid) {
          sid = makeSessionId(key);
          sessionIdsByInstance.set(key, sid);
        }
        return sid;
      }

      function resetEditorSessionId(instId) {
        const key = String(instId || wbState?.activeInstanceId || 'default');
        const sid = makeSessionId(key);
        sessionIdsByInstance.set(key, sid);
        return sid;
      }

      function buildEditorUrl(sid, extraQuery) {
        const q = 'sessionId=' + encodeURIComponent(sid) + (extraQuery ? '&' + extraQuery : '') + '&t=' + Date.now();
        return PROXY + '/editor?' + q;
      }

      function buildPlayUrl(sid) {
        return PROXY + '/editor/play?sessionId=' + encodeURIComponent(sid) + '&t=' + Date.now() + '#' + encodeURIComponent(sid);
      }

      // Bind initial iframe to a deterministic editor sessionId so top-bar Play shares the same session
      frame.src = buildEditorUrl(getEditorSessionId('default'));

      function esc(str) {
        return String(str ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      }

      function rpcCall(method, params) {
        const id = nextId++;
        return new Promise((resolve, reject) => {
          pending.set(id, { resolve, reject });
          window.parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*');
        });
      }
      function rpcNotify(method, params) {
        window.parent.postMessage({ jsonrpc: '2.0', method, params }, '*');
      }

      function formatRpcError(err) {
        const msg = err?.message || String(err || '');
        if (/is disabled|permission_denied/i.test(msg)) {
          return msg + '（请打开插件管理页 customization://miliastra-simulator，在 miliastra-simulator MCP 工具列表中启用 app_gil_workbench 后重试）';
        }
        return msg;
      }

      async function copyText(text) {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
          }
        } catch {}
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          const ok = document.execCommand('copy');
          ta.remove();
          return ok;
        } catch {
          return false;
        }
      }

      function callWorkbench(action, params) {
        return rpcCall('tools/call', {
          name: 'app_gil_workbench',
          arguments: { action, ...(params || {}) },
        });
      }

      async function sendPromptToChat(promptText, label) {
        if (hostCaps.message) {
          await rpcCall('ui/message', { role: 'user', content: [{ type: 'text', text: promptText }] });
          statusEl.textContent = '已发送指令到对话！';
        } else if (hostCaps.updateModelContext) {
          await rpcCall('ui/update-model-context', {
            content: [{ type: 'text', text: promptText, _meta: { 'com.google.antigravity/ui': { label: label || '千星模拟器提示' } } }]
          });
          statusEl.textContent = '已挂载上下文胶囊到输入框！';
        } else {
          await navigator.clipboard.writeText(promptText);
          statusEl.textContent = '已复制提示词到剪贴板';
        }
      }

      function formatShortTime(iso) {
        if (!iso) return '';
        try {
          const d = new Date(iso);
          if (Number.isNaN(d.getTime())) return '';
          const mm = String(d.getMonth() + 1).padStart(2, '0');
          const dd = String(d.getDate()).padStart(2, '0');
          const hh = String(d.getHours()).padStart(2, '0');
          const mi = String(d.getMinutes()).padStart(2, '0');
          return mm + '-' + dd + ' ' + hh + ':' + mi;
        } catch {
          return '';
        }
      }

      function renderHistory(state) {
        const allDirs = state?.history || [];
        const totalFiles = allDirs.reduce((sum, d) => sum + (d.files?.length || 0), 0);
        historyCountBadge.textContent = allDirs.length + '目录/' + totalFiles + '项';

        const onlyCur = chkHistoryCurDir.checked;
        const filteredDirs = allDirs
          .filter(d => !onlyCur || d.isActiveDir)
          .map(d => {
            const files = (d.files || []).filter(f => historyFilter === 'all' || (f.types || []).includes(historyFilter));
            return { ...d, filteredFiles: files };
          })
          .filter(d => historyFilter === 'all' || d.filteredFiles.length > 0);

        if (filteredDirs.length === 0) {
          historyList.innerHTML = '<div style="opacity:.65;padding:6px;">暂无符合条件的目录或 .gil 操作记录</div>';
          return;
        }

        historyList.innerHTML = filteredDirs.map(d => {
          const curTag = d.isActiveDir ? '<span class="pill pill-replace">当前目录</span>' : '';
          const missTag = !d.exists ? '<span class="pill pill-danger">目录不存在</span>' : '';
          const c = d.counts || {};
          const countTags =
            '<span class="pill pill-import">导入 ' + (c.import || 0) + '</span>' +
            '<span class="pill pill-process">处理 ' + (c.process || 0) + '</span>' +
            '<span class="pill pill-export">导出 ' + (c.export || 0) + '</span>';
          const switchBtn = d.exists && !d.isActiveDir
            ? '<button type="button" class="btn-hist-dir" data-dir="' + esc(d.dirPath) + '" style="margin-left:auto;padding:2px 7px;font-size:11px;">切到此目录</button>'
            : '<span style="margin-left:auto;font-size:10.5px;opacity:.65;">' + esc(formatShortTime(d.lastActiveAt)) + '</span>';

          const filesHtml = d.filteredFiles.length === 0
            ? '<div style="opacity:.6;font-size:11px;padding:2px 4px;">该目录已记住，尚未对具体 .gil 执行导入/处理/导出操作</div>'
            : d.filteredFiles.map(f => {
                const badges = (f.types || []).map(t => {
                  if (t === 'import') return '<span class="pill pill-import">导入</span>';
                  if (t === 'process') return '<span class="pill pill-process">处理</span>';
                  if (t === 'export') return '<span class="pill pill-export">导出</span>';
                  return '';
                }).join('');
                const latest = (f.actions || []).find(a => historyFilter === 'all' || a.type === historyFilter) || f.actions?.[0];
                const levelText = f.levelName && f.levelName !== f.fileName.replace(/\.gil$/i, '')
                  ? ' <span style="opacity:.7;">(' + esc(f.levelName) + ')</span>'
                  : '';
                const selectBtn = f.exists
                  ? '<button type="button" class="btn-hist-gil" data-gil="' + esc(f.gilPath) + '" style="margin-left:auto;padding:2px 7px;font-size:11px;">选中</button>'
                  : '<span class="pill pill-muted" style="margin-left:auto;">文件已移除</span>';
                const detailLine = latest
                  ? '<div class="history-file-detail">' +
                      '[' + esc(formatShortTime(latest.timestamp)) + '] ' +
                      '<b>' + esc(latest.label || latest.type) + '</b>：' + esc(latest.detail || '') +
                    '</div>'
                  : '';
                return '<div class="history-file-row">' +
                  '<div class="history-file-top">' +
                    '<b>' + esc(f.fileName) + '</b>' + levelText + badges + selectBtn +
                  '</div>' +
                  detailLine +
                '</div>';
              }).join('');

          return '<div class="history-dir">' +
            '<div class="history-dir-head">' +
              '<b>📁 ' + esc(d.dirName) + '</b>' + curTag + missTag + countTags + switchBtn +
            '</div>' +
            '<div class="history-dir-path">' + esc(d.dirPath) + '</div>' +
            filesHtml +
          '</div>';
        }).join('');

        historyList.querySelectorAll('.btn-hist-dir').forEach(btn => {
          btn.onclick = () => switchGilDir(btn.getAttribute('data-dir'));
        });
        historyList.querySelectorAll('.btn-hist-gil').forEach(btn => {
          btn.onclick = () => switchTargetGil(btn.getAttribute('data-gil'));
        });
      }

      function renderWorkbench(state) {
        wbState = state;
        if (state.activeWorkspace) {
          wsEl.textContent = state.activeWorkspace;
          wsEl.title = state.activeWorkspace;
        }

        // Instances dropdown
        const instList = state.instances || [];
        const activeInstId = state.activeInstanceId || 'default';
        if (instList.length > 0) {
          instanceSelect.innerHTML = instList.map(inst => {
            const sel = inst.id === activeInstId ? ' selected' : '';
            return '<option value="' + esc(inst.id) + '"' + sel + '>' + esc(inst.name) + '</option>';
          }).join('');
        }
        btnDelInstance.style.display = activeInstId !== 'default' ? 'inline-block' : 'none';

        // Top badge
        if (state.targetGil) {
          const shortName = state.targetGil.fileName;
          const intentKind = state.placementIntent?.kind;
          gilBadge.textContent = shortName;
          gilBadge.className = 'pill ' + (intentKind === 'in-place-replace' ? 'pill-replace' : intentKind === 'cross-stage-add' ? 'pill-add' : 'pill-muted');
        } else {
          gilBadge.textContent = '未接入';
          gilBadge.className = 'pill pill-muted';
        }

        // Top directory dropdown
        const dirs = state.availableDirs || [];
        if (dirs.length === 0) {
          gilDirSelect.innerHTML = '<option value="">（尚未接入目录，请在右侧粘贴文件夹路径）</option>';
        } else {
          gilDirSelect.innerHTML = dirs.map(d => {
            const tag = d.inWorkspace ? '[工作区] ' : '';
            const selected = state.activeGilDir && d.path === state.activeGilDir ? ' selected' : '';
            const label = tag + d.dirName + ' (' + (d.gilCount ?? 0) + '个.gil) — ' + d.path;
            return '<option value="' + esc(d.path) + '"' + selected + '>' + esc(label) + '</option>';
          }).join('');
        }

        // Target .gil dropdown (inside Extract card, scoped to activeGilDir)
        const gils = state.availableGils || [];
        if (gils.length === 0) {
          gilSelect.innerHTML = '<option value="">（当前目录暂无 .gil 文件）</option>';
        } else {
          gilSelect.innerHTML = gils.map(g => {
            const selected = state.activeTargetGilPath && g.path === state.activeTargetGilPath ? ' selected' : '';
            return '<option value="' + esc(g.path) + '"' + selected + '>' + esc(g.relPath || g.fileName) + '</option>';
          }).join('');
        }
        btnExportReadonly.disabled = !state.targetGil;

        // Metrics bar
        if (state.targetGilError) {
          gilMetrics.innerHTML = '<span class="pill pill-danger">解析失败: ' + esc(state.targetGilError) + '</span>';
        } else if (state.targetGil) {
          const s = state.targetGil.summary || {};
          const rs = state.targetGil.readonlySummary || {};
          gilMetrics.innerHTML =
            '<span class="metric-chip">当前 .gil: <b>' + esc(state.targetGil.fileName) + '</b></span>' +
            '<span class="metric-chip">关卡: <b>' + esc(state.targetGil.levelName) + '</b></span>' +
            '<span class="metric-chip">控件: ' + (s.totalWidgets ?? 0) + '</span>' +
            '<span class="metric-chip">容器/模板: ' + (s.serverContainerCount ?? 0) + '/' + (s.clientTemplateCount ?? 0) + '</span>' +
            '<span class="metric-chip">脚本: ' + (s.scriptCount ?? 0) + '</span>' +
            '<span class="metric-chip">变量/信号/i18n: ' + (rs.uniqueCustomVariableCount ?? 0) + '/' + (rs.signalCount ?? 0) + '/' + (rs.localizationKeyCount ?? 0) + '</span>';
        } else {
          gilMetrics.innerHTML = '<span style="opacity:.7;">请先在上方接入含 .gil 的文件夹目录，再在左侧下拉选择具体 .gil 文件。</span>';
        }

        // Save dropdown
        const saves = state.availableSaves || [];
        const curSaveRel = state.currentSave?.relPath || '';
        if (saves.length === 0) {
          saveSelect.innerHTML = '<option value="">（工作区暂无已保存 .save.json）</option>';
        } else {
          saveSelect.innerHTML = saves.map(s => {
            const sel = s.relPath === curSaveRel ? ' selected' : '';
            const badge = s.pendingGuidChangeCount > 0 ? ' [待清账GUID:' + s.pendingGuidChangeCount + ']' : '';
            return '<option value="' + esc(s.relPath) + '"' + sel + '>' + esc(s.relPath + badge) + '</option>';
          }).join('');
        }

        // Provenance & intent
        const prov = state.provenance || {};
        const intent = state.placementIntent || {};
        if (intent.kind === 'in-place-replace') {
          intentPill.textContent = '原位回写（保留原GUID）';
          intentPill.className = 'pill pill-replace';
        } else if (intent.kind === 'cross-stage-add') {
          intentPill.textContent = '跨关置入（新增防冲突）';
          intentPill.className = 'pill pill-add';
        } else {
          intentPill.textContent = intent.title || '待就绪';
          intentPill.className = 'pill pill-muted';
        }

        const targetLine = state.targetGil
          ? '<b>置入目标：</b>' + esc(state.targetGil.fileName) + '（' + esc(state.targetGil.levelName) + '）<br/>'
          : '<b>置入目标：</b><span style="opacity:.7;">尚未选中目标 .gil</span><br/>';

        if (prov.originType === 'gil-extracted') {
          const uNames = (prov.unitNames || []).join('、') || '（未记录单元名）';
          const autoNames = (prov.autoIncludedUnitNames || []).length ? '<br/>自动带入依赖模板：' + esc(prov.autoIncludedUnitNames.join('、')) : '';
          provenanceBox.innerHTML =
            targetLine +
            '<b>溯源：</b>' + esc(prov.label) + '<br/>' +
            '<b>来源单元：</b>' + esc(uNames) + autoNames + '<br/>' +
            '<b>置入策略：</b>' + esc(intent.description || '');
        } else if (prov.originType === 'new-project') {
          provenanceBox.innerHTML =
            targetLine +
            '<b>溯源：</b>新建工程（非 .gil 提取）<br/>' +
            '<b>置入策略：</b>' + esc(intent.description || '');
        } else {
          provenanceBox.innerHTML = targetLine + esc(prov.label || '请先在编辑器打开或保存 .save.json 存档。');
        }

        // Pending GUID changes guard
        const pendingGuidCount = state.currentSave?.pendingGuidChangeCount || 0;
        if (pendingGuidCount > 0) {
          guidWarningBox.style.display = 'block';
          guidWarningBox.innerHTML =
            '⚠️ 当前存档存在 <b>' + pendingGuidCount + '</b> 项未清账的 controlGuidChanges，建议先点右上角「推送 GUID 账本」同步 Lua 引用后再置入。';
          forceGuidWrap.style.display = 'inline-flex';
        } else {
          guidWarningBox.style.display = 'none';
          forceGuidWrap.style.display = 'none';
          chkForceGuid.checked = false;
        }
        btnStageInject.disabled = !state.targetGil || !state.currentSave;
        btnExportGil.disabled = !stagedInject || !stagedInject.stagedGilPath;
        btnCopyGilName.disabled = !state.targetGil?.fileName;

        // Units list for extraction (default select all so user can play in one click)
        const units = state.targetGil?.units || [];
        if (!state.targetGil) {
          unitList.innerHTML = '<div style="opacity:.65;padding:6px;">请先选择目录并在上方下拉框选中目标 .gil</div>';
          extractExtraPreview.style.display = 'none';
        } else if (units.length === 0) {
          unitList.innerHTML = '<div style="opacity:.65;padding:6px;">该 .gil 未发现可提取的自定义客户端 UI（已自动过滤受保护的内置 HUD）</div>';
          extractExtraPreview.style.display = 'none';
        } else {
          unitList.innerHTML = units.map(u => {
            const typeTag = u.unitType === 'server-container' ? '[容器]' : '[模板]';
            const depCount = (u.transitiveTemplateIds || []).length;
            const depBadge = depCount > 0 ? ' · +' + depCount + '依赖模板' : '';
            return '<label class="unit-row">' +
              '<input type="checkbox" class="unit-chk" value="' + esc(u.unitId) + '" checked />' +
              '<span><b>' + esc(typeTag) + '</b> ' + esc(u.name) + '</span>' +
              '<span class="unit-meta">' + u.widgetCount + '控件 / ' + u.mountedScriptCount + '脚本' + esc(depBadge) + '</span>' +
              '</label>';
          }).join('');

          const scripts = state.targetGil.scripts || [];
          const mountedCnt = scripts.filter(sc => sc.mounted).length;
          const helperCnt = Math.max(0, scripts.length - mountedCnt);
          const rp = state.targetGil.readonlyPreview || {};
          const rs = state.targetGil.readonlySummary || {};
          const parts = [];
          if (scripts.length > 0) {
            parts.push('<b>Lua 脚本：</b>共 ' + scripts.length + ' 个（挂载 ' + mountedCnt + ' + 辅助模块 ' + helperCnt + '）');
          }
          if ((rs.uniqueCustomVariableCount || 0) > 0) {
            const varSample = (rp.customVarNames || []).slice(0, 5).join('、');
            parts.push('<b>服务端变量：</b>' + rs.uniqueCustomVariableCount + ' 个' + (varSample ? '（' + esc(varSample) + (rs.uniqueCustomVariableCount > 5 ? '…' : '') + '）' : ''));
          }
          if ((rs.signalCount || 0) > 0) {
            const sigSample = (rp.signalNames || []).slice(0, 5).join('、');
            parts.push('<b>服务端信号：</b>' + rs.signalCount + ' 个' + (sigSample ? '（' + esc(sigSample) + (rs.signalCount > 5 ? '…' : '') + '）' : ''));
          }
          if (parts.length > 0) {
            extractExtraPreview.innerHTML = '<b>随 UI 一并导入：</b>' + parts.join(' · ');
            extractExtraPreview.style.display = 'block';
          } else {
            extractExtraPreview.style.display = 'none';
          }
        }
        btnExtractOpen.disabled = !state.targetGil || units.length === 0;
        btnExtractPlay.disabled = !state.targetGil || units.length === 0;

        renderHistory(state);
      }

      async function refreshWorkbench(overrideSaveRel) {
        try {
          const args = overrideSaveRel ? { saveRelPath: overrideSaveRel } : {};
          const res = await callWorkbench('state', args);
          if (res?.structuredContent) renderWorkbench(res.structuredContent);
        } catch (e) {
          statusEl.textContent = '工作台刷新失败: ' + formatRpcError(e);
        }
      }

      window.addEventListener('message', (ev) => {
        const msg = ev.data;
        if (!msg || msg.jsonrpc !== '2.0') return;
        if (msg.id !== undefined && pending.has(msg.id)) {
          const p = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) p.reject(msg.error); else p.resolve(msg.result);
          return;
        }
        if (msg.method === 'ui/notifications/tool-result') {
          const sc = msg.params?.structuredContent;
          if (sc?.activeWorkspace) wsEl.textContent = sc.activeWorkspace;
          if (sc?.studioUrl) {
            try {
              const u = new URL(sc.studioUrl);
              if (u.pathname === '/editor' || u.pathname === '/editor/') {
                u.searchParams.set('sessionId', getEditorSessionId());
                frame.src = u.toString();
              } else {
                frame.src = sc.studioUrl;
              }
            } catch {
              frame.src = sc.studioUrl;
            }
          }
        }
        if (msg.method === 'ui/notifications/host-context-changed') {
          const vars = msg.params?.styles?.variables || {};
          for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);
        }
      });

      document.getElementById('btn-mode-editor').onclick = () => {
        frame.src = buildEditorUrl(getEditorSessionId());
      };
      document.getElementById('btn-mode-play').onclick = () => {
        frame.src = buildPlayUrl(getEditorSessionId());
      };
      document.getElementById('btn-mode-preview').onclick = () => { frame.src = PROXY + '/?t=' + Date.now(); };

      function applyInstanceSwitchState(sc, statusMsg, forceNewSession) {
        clearStagedInject();
        extractResult.style.display = 'none';
        injectResult.style.display = 'none';
        renderWorkbench(sc);
        const instId = sc.activeInstanceId || 'default';
        const sid = forceNewSession ? resetEditorSessionId(instId) : getEditorSessionId(instId);
        frame.src = buildEditorUrl(sid, 'inst=' + encodeURIComponent(instId));
        statusEl.textContent = statusMsg;
      }

      instanceSelect.onchange = async () => {
        const targetId = instanceSelect.value;
        if (!targetId) return;
        statusEl.textContent = '切换模拟器实例...';
        try {
          const res = await callWorkbench('switch_instance', { instanceId: targetId });
          if (res?.structuredContent) {
            applyInstanceSwitchState(res.structuredContent, '已切换实例：' + (res.structuredContent.activeInstance?.name || targetId));
          }
        } catch (e) {
          statusEl.textContent = '切换实例失败: ' + formatRpcError(e);
        }
      };

      btnNewInstance.onclick = () => {
        const open = newInstanceBar.classList.toggle('open');
        if (open) newInstNameInput.focus();
      };
      btnCancelNewInst.onclick = () => {
        newInstanceBar.classList.remove('open');
      };
      btnConfirmNewInst.onclick = async () => {
        statusEl.textContent = '正在创建独立模拟器实例...';
        try {
          const res = await callWorkbench('create_instance', {
            instanceName: newInstNameInput.value.trim() || undefined,
            instanceWorkspace: newInstWsInput.value.trim() || undefined,
          });
          if (res?.structuredContent) {
            newInstNameInput.value = '';
            newInstWsInput.value = '';
            newInstanceBar.classList.remove('open');
            applyInstanceSwitchState(res.structuredContent, '已创建并切换到：' + (res.structuredContent.activeInstance?.name || '新实例'));
          }
        } catch (e) {
          statusEl.textContent = '创建实例失败: ' + formatRpcError(e);
        }
      };
      newInstNameInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') btnConfirmNewInst.click();
      });

      btnResetInstance.onclick = async () => {
        const curId = wbState?.activeInstanceId || 'default';
        btnResetInstance.disabled = true;
        statusEl.textContent = '正在初始化当前模拟器实例...';
        try {
          const res = await callWorkbench('reset_instance', { instanceId: curId });
          if (res?.structuredContent) {
            const name = res.structuredContent.activeInstance?.name || curId;
            applyInstanceSwitchState(res.structuredContent, '已初始化实例：' + name + '（空白画布）', true);
          }
        } catch (e) {
          statusEl.textContent = '初始化实例失败: ' + formatRpcError(e);
        } finally {
          btnResetInstance.disabled = false;
        }
      };

      btnDelInstance.onclick = async () => {
        const curId = wbState?.activeInstanceId;
        if (!curId || curId === 'default') return;
        statusEl.textContent = '正在移除自定义实例...';
        try {
          const res = await callWorkbench('delete_instance', { instanceId: curId });
          if (res?.structuredContent) {
            applyInstanceSwitchState(res.structuredContent, '已移除实例并切回默认工作区');
          }
        } catch (e) {
          statusEl.textContent = '移除实例失败: ' + formatRpcError(e);
        }
      };

      btnCopyGilName.onclick = async () => {
        const fileName = wbState?.targetGil?.fileName;
        if (!fileName) return;
        const ok = await copyText(fileName);
        if (ok) {
          const prev = btnCopyGilName.textContent;
          btnCopyGilName.textContent = '已复制✓';
          statusEl.textContent = '已复制原名：' + fileName;
          setTimeout(() => { btnCopyGilName.textContent = prev; }, 1500);
        } else {
          statusEl.textContent = '复制失败，请手动复制：' + fileName;
        }
      };

      btnToggleGil.onclick = () => {
        const open = drawer.classList.toggle('open');
        btnToggleGil.classList.toggle('active-tab', open);
        if (open) refreshWorkbench();
      };

      document.getElementById('btn-refresh-wb').onclick = () => refreshWorkbench(saveSelect.value || undefined);

      let stagedInject = null;

      function clearStagedInject() {
        stagedInject = null;
        btnExportGil.disabled = true;
        injectDiffPreview.style.display = 'none';
      }

      async function switchGilDir(dirPath) {
        if (!dirPath) return false;
        statusEl.textContent = '切换 .gil 目录...';
        try {
          const res = await callWorkbench('set_dir', { dirPath });
          if (res?.structuredContent) {
            clearStagedInject();
            renderWorkbench(res.structuredContent);
            const cnt = res.structuredContent.availableGils?.length || 0;
            statusEl.textContent = '已切换目录（发现 ' + cnt + ' 个 .gil）';
            return true;
          }
          return false;
        } catch (e) {
          statusEl.textContent = '目录接入失败: ' + formatRpcError(e);
          return false;
        }
      }

      async function switchTargetGil(gilPath) {
        if (!gilPath) return;
        statusEl.textContent = '切换目标 .gil...';
        try {
          const res = await callWorkbench('set_target', { gilPath });
          if (res?.structuredContent) {
            clearStagedInject();
            renderWorkbench(res.structuredContent);
          }
          statusEl.textContent = '已切换目标 .gil';
        } catch (e) {
          statusEl.textContent = '切换失败: ' + formatRpcError(e);
        }
      }

      gilDirSelect.onchange = () => {
        if (gilDirSelect.value) switchGilDir(gilDirSelect.value);
      };

      btnAttachDir.onclick = async () => {
        const p = gilDirInput.value.trim();
        if (!p) return;
        const ok = await switchGilDir(p);
        if (ok) gilDirInput.value = '';
      };

      gilDirInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') btnAttachDir.click();
      });

      btnToggleHistory.onclick = () => {
        const open = historyPanel.classList.toggle('open');
        btnToggleHistory.classList.toggle('active-tab', open);
        if (open) historyPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      };

      historyPanel.querySelectorAll('[data-history-filter]').forEach(btn => {
        btn.onclick = () => {
          historyFilter = btn.getAttribute('data-history-filter') || 'all';
          historyPanel.querySelectorAll('[data-history-filter]').forEach(b => b.classList.toggle('active', b === btn));
          if (wbState) renderHistory(wbState);
        };
      });

      chkHistoryCurDir.onchange = () => {
        if (wbState) renderHistory(wbState);
      };

      gilSelect.onchange = () => {
        if (gilSelect.value) switchTargetGil(gilSelect.value);
      };

      saveSelect.onchange = () => {
        if (saveSelect.value) {
          clearStagedInject();
          refreshWorkbench(saveSelect.value);
        }
      };

      document.getElementById('btn-select-all-units').onclick = () => {
        unitList.querySelectorAll('.unit-chk').forEach(el => { el.checked = true; });
      };
      document.getElementById('btn-clear-units').onclick = () => {
        unitList.querySelectorAll('.unit-chk').forEach(el => { el.checked = false; });
      };

      async function runExtract(autoPlay) {
        const checked = [...unitList.querySelectorAll('.unit-chk:checked')].map(el => el.value);
        if (!checked.length) {
          extractResult.className = 'error-box';
          extractResult.style.display = 'block';
          extractResult.textContent = '请先勾选至少一个要提取的 UI 单元。';
          return;
        }
        btnExtractOpen.disabled = true;
        btnExtractPlay.disabled = true;
        statusEl.textContent = autoPlay ? '正在全量提取并启动试玩...' : '正在全量提取并在编辑器打开...';
        extractResult.style.display = 'none';
        const sessionId = getEditorSessionId();
        try {
          const res = await callWorkbench('extract_and_open', {
            gilPath: wbState?.activeTargetGilPath,
            unitIds: checked,
            includeAllScripts: chkAllScripts.checked,
            includeRequireClosure: true,
            includeReferencedTemplates: chkRefClosure.checked,
            includeServerLogic: chkServerLogic.checked,
            forceShowCursor: chkForceShowCursor.checked,
            autoPlay: Boolean(autoPlay),
            sessionId,
          });
          const sc = res?.structuredContent || {};
          const effectiveSessionId = sc.editorSessionId || sessionId;
          if (effectiveSessionId) {
            sessionIdsByInstance.set(String(wbState?.activeInstanceId || 'default'), effectiveSessionId);
          }
          const autoTplCount = sc.dependencyClosure?.autoIncludedUnitIds?.length || 0;
          const scriptCount = sc.stats?.scriptCount || 0;
          const autoScriptCount = sc.stats?.autoIncludedScriptCount || 0;
          const sl = sc.serverLogicSummary || {};
          const extras = [];
          if (autoTplCount > 0) extras.push('+' + autoTplCount + ' 依赖模板');
          if (scriptCount > 0) {
            extras.push(scriptCount + ' 脚本' + (autoScriptCount > 0 ? '(含+' + autoScriptCount + '辅助)' : ''));
          }
          if ((sl.ruleCount || 0) > 0) {
            extras.push(sl.ruleCount + ' 服务端规则(' + (sl.customVarInitCount || 0) + '变量/' + (sl.signalRuleCount || 0) + '信号)');
          }
          extractResult.className = 'result-box';
          extractResult.style.display = 'block';
          extractResult.innerHTML =
            '✅ 提取成功！存档：<b>' + esc(sc.saveRelPath || sc.savePath) + '</b>' +
            (extras.length ? '（' + esc(extras.join(' · ')) + '）' : '') +
            '<br/>' + (autoPlay
              ? '已自动载入存档并进入试玩界面。'
              : ((sc.loadedInEditor || sc.openedInWeb) ? '已自动在下方编辑器打开该存档。' : '已生成存档，可在编辑器中直接打开。'));

          if (autoPlay) {
            drawer.classList.remove('open');
            btnToggleGil.classList.remove('active-tab');
            frame.src = buildPlayUrl(effectiveSessionId);
          } else {
            frame.src = buildEditorUrl(effectiveSessionId);
          }
          await refreshWorkbench(sc.saveRelPath || undefined);
          statusEl.textContent = autoPlay ? '已提取并进入试玩！' : '全量提取并打开完成';
        } catch (e) {
          extractResult.className = 'error-box';
          extractResult.style.display = 'block';
          extractResult.textContent = '提取失败：' + formatRpcError(e);
          statusEl.textContent = '提取失败';
        } finally {
          const disabled = !wbState?.targetGil || !(wbState.targetGil.units?.length);
          btnExtractOpen.disabled = disabled;
          btnExtractPlay.disabled = disabled;
        }
      }

      btnExtractOpen.onclick = () => runExtract(false);
      btnExtractPlay.onclick = () => runExtract(true);

      function renderDiffList(items, prefix, color, limit = 25) {
        if (!items || items.length === 0) return '';
        const shown = items.slice(0, limit).map(item => {
          const label = item.path || item.afterName || item.name || ('#' + item.id);
          const extra = item.beforeName && item.afterName && item.beforeName !== item.afterName
            ? ' (' + esc(item.beforeName) + ' → ' + esc(item.afterName) + ')'
            : '';
          return '<div style="color:' + color + ';font-family:monospace;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' +
            prefix + ' [' + esc(item.id) + '] ' + esc(label) + extra + '</div>';
        }).join('');
        const rest = items.length > limit
          ? '<div style="opacity:.65;font-size:11px;">… 还有 ' + (items.length - limit) + ' 项</div>'
          : '';
        return shown + rest;
      }

      btnStageInject.onclick = async () => {
        if (!wbState?.activeTargetGilPath || !wbState?.currentSave?.relPath) return;
        if ((wbState.currentSave.pendingGuidChangeCount || 0) > 0 && !chkForceGuid.checked) {
          injectResult.className = 'error-box';
          injectResult.style.display = 'block';
          injectResult.textContent = '已拦截：当前存档仍有未清账的 controlGuidChanges。请先同步 GUID 账本，或勾选「忽略提醒强行置入」。';
          return;
        }
        btnStageInject.disabled = true;
        btnExportGil.disabled = true;
        statusEl.textContent = '正在暂存至临时 .gil 并生成 Diff 预览...';
        injectResult.style.display = 'none';
        injectDiffPreview.style.display = 'none';
        const stageArgs = {
          targetGilPath: wbState.activeTargetGilPath,
          saveRelPath: saveSelect.value || wbState.currentSave.relPath,
          outputGilPath: injectOutName.value.trim() || undefined,
          autoCalibrateLua: injectCalMode.value,
          forceIgnorePendingGuids: chkForceGuid.checked,
          stageTemp: true,
        };
        try {
          const res = await callWorkbench('inject_current', stageArgs);
          const sc = res?.structuredContent || {};
          const rep = sc.report || {};
          const cal = rep.luaCalibration || {};
          const diff = sc.uiDiff || {};
          const sum = diff.summary || {};

          stagedInject = {
            stagedGilPath: sc.stagedGilPath,
            targetGilPath: sc.targetGilPath || wbState.activeTargetGilPath,
            effectiveMode: sc.effectiveMode || rep.mode || 'add',
            addedWidgetCount: rep.addedWidgetIds?.length || 0,
            replacedWidgetCount: rep.replacedWidgetIds?.length || 0,
          };

          let diffHtml =
            '<div style="font-weight:600;margin-bottom:4px;">✅ 已暂存至临时 .gil（模式：' + esc(stagedInject.effectiveMode) + '）· 核对后点右侧「导出 .gil」正式生成</div>' +
            '<div style="font-size:11px;opacity:.9;margin-bottom:4px;">' +
            '控件总数：' + (sum.beforeWidgetCount ?? '-') + ' → <b>' + (sum.afterWidgetCount ?? '-') + '</b>' +
            ' · <span style="color:#6ee7b7;">+' + (sum.addedCount || 0) + ' 新增</span>' +
            ' · <span style="color:#fcd34d;">~' + (sum.modifiedCount || 0) + ' 更新</span>' +
            ' · <span style="color:#fca5a5;">-' + (sum.removedCount || 0) + ' 移除</span>' +
            ' · 脚本：+' + (sum.addedScriptCount || 0) + '/~' + (sum.updatedScriptCount || 0) +
            ' · 重映射：' + (sum.guidRemapCount || 0) +
            ' · Lua 校准：' + (cal.totalReplaced || 0) + ' 处' +
            '</div>' +
            '<div style="font-size:11px;opacity:.78;margin-bottom:2px;">临时文件：<code>' + esc(sc.stagedGilPath || '') + '</code></div>' +
            '<div style="font-size:11px;opacity:.85;margin-bottom:4px;">默认导出位置：<code>' + esc(sc.plannedOutputGilPath || '') + '</code></div>' +
            '<div style="max-height:140px;overflow:auto;background:rgba(0,0,0,.22);border-radius:4px;padding:4px 6px;margin-bottom:4px;">' +
              renderDiffList(diff.addedWidgets, '+', '#6ee7b7') +
              renderDiffList(diff.modifiedWidgets, '~', '#fcd34d') +
              renderDiffList(diff.removedWidgets, '-', '#fca5a5') +
              ((!sum.addedCount && !sum.modifiedCount && !sum.removedCount)
                ? '<div style="opacity:.7;font-size:11px;">（UI 控件树无节点变更）</div>'
                : '') +
            '</div>';
          if (cal.totalUncalibrated > 0) {
            diffHtml += '<div style="margin-top:4px;"><span style="color:#fcd34d;">⚠️ 仍有 ' + cal.totalUncalibrated + ' 处 Lua 引用未自动校准。</span> ' +
              '<button id="btn-push-uncal" class="warn" type="button" style="padding:2px 6px;font-size:11px;">推送未校准引用给 AI</button></div>';
          }

          injectDiffPreview.innerHTML = diffHtml;
          injectDiffPreview.style.display = 'block';
          const btnPushUncal = document.getElementById('btn-push-uncal');
          if (btnPushUncal && cal.calibrationPrompt) {
            btnPushUncal.onclick = () => sendPromptToChat(cal.calibrationPrompt, '未校准 GUID 引用');
          }
          await refreshWorkbench(saveSelect.value || undefined);
          btnExportGil.disabled = !stagedInject?.stagedGilPath;
          statusEl.textContent = '已暂存临时 .gil，核对 Diff 后可点击「导出 .gil」';
        } catch (e) {
          clearStagedInject();
          injectResult.className = 'error-box';
          injectResult.style.display = 'block';
          injectResult.textContent = '暂存失败：' + formatRpcError(e);
          statusEl.textContent = '暂存失败';
        } finally {
          btnStageInject.disabled = !wbState?.targetGil || !wbState?.currentSave;
        }
      };

      btnExportGil.onclick = async () => {
        if (!stagedInject?.stagedGilPath) return;
        btnExportGil.disabled = true;
        btnStageInject.disabled = true;
        statusEl.textContent = '正在导出正式 .gil 文件...';
        try {
          const res = await callWorkbench('export_staged', {
            stagedGilPath: stagedInject.stagedGilPath,
            targetGilPath: stagedInject.targetGilPath,
            outputGilPath: injectOutName.value.trim() || undefined,
            effectiveMode: stagedInject.effectiveMode,
            addedWidgetCount: stagedInject.addedWidgetCount,
            replacedWidgetCount: stagedInject.replacedWidgetCount,
          });
          const sc = res?.structuredContent || {};
          injectResult.className = 'result-box';
          injectResult.style.display = 'block';
          injectResult.innerHTML =
            '✅ 导出成功（模式：<b>' + esc(sc.effectiveMode || stagedInject.effectiveMode) + '</b>）' +
            (sc.usedFallbackDir ? ' · <span style="opacity:.85;">原目录不可用，已导出至工作区 gil-exported/</span>' : '') + '<br/>' +
            '输出文件：<code>' + esc(sc.outputGilPath || '') + '</code>' +
            (sc.ledgerPath ? '<br/>重映射账本：<code>' + esc(sc.ledgerPath) + '</code>' : '');
          await refreshWorkbench(saveSelect.value || undefined);
          statusEl.textContent = '正式 .gil 导出完成！';
        } catch (e) {
          injectResult.className = 'error-box';
          injectResult.style.display = 'block';
          injectResult.textContent = '导出失败：' + formatRpcError(e);
          statusEl.textContent = '导出失败';
        } finally {
          btnStageInject.disabled = !wbState?.targetGil || !wbState?.currentSave;
          btnExportGil.disabled = !stagedInject?.stagedGilPath;
        }
      };

      btnExportReadonly.onclick = async () => {
        if (!wbState?.activeTargetGilPath) return;
        statusEl.textContent = '导出只读对账...';
        try {
          const res = await callWorkbench('export_readonly_context', {
            gilPath: wbState.activeTargetGilPath,
          });
          const sc = res?.structuredContent || {};
          extractResult.className = 'result-box';
          extractResult.style.display = 'block';
          extractResult.innerHTML =
            '✅ 已导出服务端只读对账模板：<br/>' +
            'JSON：<code>' + esc(sc.jsonRelPath || sc.writtenJsonPath) + '</code><br/>' +
            'Lua 参考：<code>' + esc(sc.luaRelPath || sc.writtenLuaPath) + '</code>';
          await refreshWorkbench(saveSelect.value || undefined);
          statusEl.textContent = '只读对账已导出';
        } catch (e) {
          extractResult.className = 'error-box';
          extractResult.style.display = 'block';
          extractResult.textContent = '导出只读对账失败：' + formatRpcError(e);
          statusEl.textContent = '导出失败';
        }
      };

        btnGuid.onclick = async () => {
        statusEl.textContent = '检查账本...';
        try {
          const res = await callWorkbench('read_guid_ledger', {});
          const sc = res?.structuredContent || {};
          if (sc.activeWorkspace) wsEl.textContent = sc.activeWorkspace;
          const ledgers = sc.ledgers || [];
          if (!ledgers.length) {
            statusEl.textContent = '未发现待同步 GUID（请先在编辑器点保存存档）';
            return;
          }
          const summary = ledgers.map(l => l.archivePath + ' (' + l.changeCount + ' 项索引变更)').join(', ');
          const promptText = '我已在模拟器修改并保存了客户端控件索引（' + summary + '）。请重新从磁盘加载该存档，读取顶层 controlGuidChanges，按 qxqy-simulator 规范语义同步存档内联 scripts[].source 与工作区 .lua 源文件中的模板索引引用，核验无残留后执行 acknowledgeControlGuidChanges、保存存档并调用 qxqy_preview_open 刷新预览。';
          await sendPromptToChat(promptText, '待同步 GUID 账本: ' + summary);
        } catch (e) {
          statusEl.textContent = '读取失败: ' + formatRpcError(e);
        }
      };

      // ---- AI Realtime Chat Sidebar ----
      function updateAiContextBanner() {
        const ws = wbState?.workspace || '';
        const saveRel = saveSelect?.value || wbState?.currentSave?.relPath || '';
        const gilName = wbState?.targetGil?.fileName || '';
        const parts = [];
        if (saveRel) parts.push('存档：' + saveRel);
        if (gilName) parts.push('.gil：' + gilName);
        if (!parts.length && ws) parts.push('工作区：' + ws);
        aiCtxBar.textContent = parts.length ? parts.join(' · ') : '当前工作区暂无已打开存档（可直接让 AI 新建）';
        aiCtxBar.title = ws ? ('工作区：' + ws + (saveRel ? '\\n存档：' + saveRel : '')) : '';
      }

      function renderAiMessages(list) {
        if (!Array.isArray(list) || list.length === 0) {
          aiMessagesEl.innerHTML = '<div class="ai-msg sys">在这里直接告诉 AI 你想改的 UI 或 Lua 逻辑，AI 会自动修改存档并在完成后同步刷新左侧千星编辑器。</div>';
          return;
        }
        const atBottom = aiMessagesEl.scrollHeight - aiMessagesEl.scrollTop - aiMessagesEl.clientHeight < 60;
        aiMessagesEl.innerHTML = list.map(m => {
          const roleClass = m.role === 'user' ? 'user' : (m.role === 'sys' ? 'sys' : 'assistant');
          const toolsHtml = Array.isArray(m.tools) && m.tools.length > 0
            ? '<div class="ai-tools">' + m.tools.slice(0, 6).map(t => '<span class="ai-tool-tag">🔧 ' + esc(t) + '</span>').join('') + '</div>'
            : '';
          const bodyText = m.text ? esc(m.text) : (toolsHtml ? '<span style="opacity:.7;font-size:11px;">正在执行工具调用...</span>' : '');
          return '<div class="ai-msg ' + roleClass + '">' + toolsHtml + bodyText + '</div>';
        }).join('');
        if (atBottom) aiMessagesEl.scrollTop = aiMessagesEl.scrollHeight;
      }

      function setAiRunBadge(runState) {
        if (runState === 'RUN_STATE_RUNNING') {
          aiRunPill.textContent = 'AI 执行中...';
          aiRunPill.className = 'pill pill-process';
        } else if (runState === 'RUN_STATE_CANCELLING') {
          aiRunPill.textContent = '取消中';
          aiRunPill.className = 'pill pill-add';
        } else {
          aiRunPill.textContent = '就绪';
          aiRunPill.className = 'pill pill-replace';
        }
      }

      async function reloadEditorFromDisk(silent) {
        const sid = getEditorSessionId();
        const saveRel = saveSelect?.value || wbState?.currentSave?.relPath || undefined;
        try {
          if (!silent) statusEl.textContent = '正在将最新存档同步到编辑器...';
          const res = await callWorkbench('ai_chat_reload_editor', {
            saveRelPath: saveRel,
            sessionId: sid,
          });
          const sc = res?.structuredContent || {};
          if (sc.loadedInEditor || sc.openedInWeb) {
            frame.src = buildEditorUrl(sid);
            if (!silent) statusEl.textContent = '已同步最新存档到左侧编辑器';
          } else if (!silent) {
            frame.src = buildEditorUrl(sid);
            statusEl.textContent = '已刷新编辑器视图';
          }
          await refreshWorkbench(sc.saveRelPath || undefined);
          updateAiContextBanner();
        } catch (e) {
          if (!silent) statusEl.textContent = '同步失败: ' + formatRpcError(e);
        }
      }

      async function pollAiChatStatus(forceSyncList) {
        try {
          const res = await callWorkbench('ai_chat_status', {
            conversationId: aiActiveConvId || undefined,
          });
          const sc = res?.structuredContent || {};
          aiServiceAvailable = sc.available !== false;

          if (forceSyncList || aiConvSelect.options.length <= 1) {
            const convs = sc.conversations || [];
            const prevVal = aiActiveConvId;
            aiConvSelect.innerHTML = '<option value="">+ 新建千星 AI 对话</option>' + convs.map(c =>
              '<option value="' + esc(c.id) + '">' + esc(c.title) + (c.runState === 'RUN_STATE_RUNNING' ? ' [运行中]' : '') + '</option>'
            ).join('');
            if (prevVal && convs.some(c => c.id === prevVal)) {
              aiConvSelect.value = prevVal;
            }
          }

          if (aiActiveConvId && sc.activeConversation) {
            const nextState = sc.activeConversation.runState || 'RUN_STATE_IDLE';
            setAiRunBadge(nextState);
            if (Array.isArray(sc.messages) && sc.messages.length > 0) {
              aiLocalMessages = sc.messages;
              renderAiMessages(aiLocalMessages);
            }
            // Auto-reload editor when AI finishes a turn!
            if (aiLastRunState === 'RUN_STATE_RUNNING' && nextState === 'RUN_STATE_IDLE') {
              statusEl.textContent = 'AI 修改已完成，正在自动同步左侧编辑器...';
              await reloadEditorFromDisk(true);
              statusEl.textContent = 'AI 修改已自动同步到左侧编辑器';
            }
            aiLastRunState = nextState;
            if (nextState === 'RUN_STATE_RUNNING') {
              scheduleAiPoll();
            }
          } else {
            setAiRunBadge('RUN_STATE_IDLE');
          }
        } catch {}
      }

      function scheduleAiPoll() {
        clearTimeout(aiPollTimer);
        if (!aiSidebar.classList.contains('open')) return;
        aiPollTimer = setTimeout(() => pollAiChatStatus(false), 2000);
      }

      async function sendAiChatMessage(rawText) {
        const text = String(rawText ?? aiChatInput.value ?? '').trim();
        if (!text) return;
        aiChatInput.value = '';
        btnAiSend.disabled = true;

        // Optimistic user bubble
        aiLocalMessages = [...aiLocalMessages, { role: 'user', text, tools: [] }];
        renderAiMessages(aiLocalMessages);
        aiMessagesEl.scrollTop = aiMessagesEl.scrollHeight;

        // Fallback to host ui/message only if local ConversationService is unavailable
        if (!aiServiceAvailable && hostCaps.message) {
          try {
            await sendPromptToChat(text, text.slice(0, 32));
            aiLocalMessages.push({ role: 'sys', text: '已推送至当前 Antigravity 对话窗口，完成后可点上方「🔄 同步编辑器」。' });
            renderAiMessages(aiLocalMessages);
          } finally {
            btnAiSend.disabled = false;
          }
          return;
        }

        const recentSummary = aiLocalMessages
          .slice(-6, -1)
          .filter(m => m.role === 'user' || m.role === 'assistant')
          .map(m => (m.role === 'user' ? '用户: ' : 'AI: ') + String(m.text || '').slice(0, 260))
          .join('\\n');

        setAiRunBadge('RUN_STATE_RUNNING');
        statusEl.textContent = '已发送给 AI，正在实时处理...';
        try {
          const res = await callWorkbench('ai_chat_send', {
            message: text,
            saveRelPath: saveSelect?.value || wbState?.currentSave?.relPath || undefined,
            model: aiModelSelect.value || 'flash',
            attachContext: chkAiCtx.checked,
            historySummary: recentSummary || undefined,
          });
          const sc = res?.structuredContent || {};
          if (sc.conversationId) {
            aiActiveConvId = sc.conversationId;
            aiLastRunState = 'RUN_STATE_RUNNING';
            await pollAiChatStatus(true);
            scheduleAiPoll();
          }
        } catch (e) {
          setAiRunBadge('RUN_STATE_IDLE');
          aiLocalMessages.push({ role: 'sys', text: '发送失败：' + formatRpcError(e) });
          renderAiMessages(aiLocalMessages);
          statusEl.textContent = 'AI 发送失败';
        } finally {
          btnAiSend.disabled = false;
        }
      }

      btnToggleAiChat.onclick = async () => {
        const open = aiSidebar.classList.toggle('open');
        btnToggleAiChat.classList.toggle('active-tab', open);
        if (open) {
          updateAiContextBanner();
          await pollAiChatStatus(true);
          aiChatInput.focus();
        } else {
          clearTimeout(aiPollTimer);
        }
      };

      btnAiClose.onclick = () => {
        aiSidebar.classList.remove('open');
        btnToggleAiChat.classList.remove('active-tab');
        clearTimeout(aiPollTimer);
      };

      btnAiReloadEditor.onclick = () => reloadEditorFromDisk(false);

      aiConvSelect.onchange = async () => {
        aiActiveConvId = aiConvSelect.value || '';
        aiLastRunState = 'RUN_STATE_IDLE';
        if (!aiActiveConvId) {
          aiLocalMessages = [];
          renderAiMessages([]);
          setAiRunBadge('RUN_STATE_IDLE');
          return;
        }
        await pollAiChatStatus(false);
      };

      btnAiSend.onclick = () => sendAiChatMessage();
      aiChatInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && !ev.shiftKey) {
          ev.preventDefault();
          sendAiChatMessage();
        }
      });

      aiSidebar.querySelectorAll('[data-ai-prompt]').forEach(btn => {
        btn.onclick = () => {
          const p = btn.getAttribute('data-ai-prompt');
          if (p) sendAiChatMessage(p);
        };
      });

      rpcCall('ui/initialize', {
        protocolVersion: '2025-06-18',
        appInfo: { name: 'qxqy-studio-mcp-app', version: '1.1.0' },
        appCapabilities: {}
      }).then((init) => {
        hostCaps = init?.hostCapabilities || {};
        if (!hostCaps.message && !hostCaps.updateModelContext) btnGuid.style.display = 'none';
        const vars = init?.hostContext?.styles?.variables || {};
        for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);
        rpcNotify('ui/notifications/initialized', {});
        return refreshWorkbench();
      }).catch(() => {});
    })();
  </script>
</body>
</html>`;
}

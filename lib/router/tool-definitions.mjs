// SPDX-License-Identifier: GPL-3.0-or-later
// Extra MCP tool definitions exposed by the Miliastra Simulator workspace router & MCP App.

export function buildRouterExtraTools(studioResourceUri) {
  return [
    {
      name: 'qxqy_workspace_status',
      description: '查询或手动覆盖 miliastra-simulator 动态路由网关当前绑定的工作区目录、活跃句柄池、门禁开关状态、待同步 GUID 账本、上游运行时版本兼容性与本地 Web 服务地址。',
      inputSchema: {
        type: 'object',
        properties: {
          setWorkspace: {
            type: 'string',
            description: '可选：临时强制指定工作区绝对路径；传空字符串恢复自动跟随当前项目工作区。',
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'open_qxqy_studio',
      title: '千星模拟器',
      description: '在 Antigravity 右侧辅助面板打开当前工作区的千星奇域 2D+Lua 可视化模拟器（含一键向当前对话推送待同步 GUID 变更账本工具栏）。',
      inputSchema: {
        type: 'object',
        properties: {
          view: {
            type: 'string',
            enum: ['editor', 'preview'],
            description: '默认 editor（完整编辑器），可选 preview（700ms 磁盘实时监听只读预览页）。',
          },
        },
        additionalProperties: false,
      },
      _meta: {
        ui: { resourceUri: studioResourceUri, prefersBorder: false },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: '千星模拟器', hideFloatingComposer: true },
            { type: 'global', title: '千星模拟器' },
          ],
        },
      },
    },
    {
      name: 'app_gil_workbench',
      description: 'Unified App-only MCP workbench dispatcher for the right-hand Miliastra Simulator panel (state, set_dir, set_target, extract_and_open, inject_current, export_staged, export_readonly_context, read_guid_ledger). Consolidated into a single tool so Antigravity tool toggles never disable individual panel actions.',
      inputSchema: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: [
              'state',
              'set_dir',
              'set_target',
              'clear_target',
              'extract_and_open',
              'inject_current',
              'export_staged',
              'export_new_gil',
              'reload_editor',
              'export_readonly_context',
              'read_guid_ledger',
              'create_instance',
              'switch_instance',
              'delete_instance',
              'reset_instance',
              'reload_editor',
              'cleanup_extracted',
              'clear_history',
              'list_mods',
              'set_mod_enabled',
            ],
          },
          modId: { type: 'string' },
          enabled: { type: 'boolean' },
          instanceId: { type: 'string' },
          instanceName: { type: 'string' },
          instanceWorkspace: { type: 'string' },
          saveRelPath: { type: 'string' },
          dirPath: { type: 'string' },
          gilPath: { type: 'string' },
          unitIds: { type: 'array', items: { type: 'string' } },
          includeAllScripts: { type: 'boolean' },
          includeRequireClosure: { type: 'boolean' },
          includeReferencedTemplates: { type: 'boolean' },
          includeServerLogic: { type: 'boolean' },
          playerCount: { type: 'number' },
          forceShowCursor: { type: 'boolean' },
          autoPlay: { type: 'boolean' },
          sessionId: { type: 'string' },
          targetGilPath: { type: 'string' },
          outputGilPath: { type: 'string' },
          autoCalibrateLua: { type: 'string', enum: ['safe', 'all', 'none'] },
          forceIgnorePendingGuids: { type: 'boolean' },
          dryRun: { type: 'boolean' },
          stageTemp: { type: 'boolean' },
          blankMode: { type: 'string', enum: ['overlimit', 'classic'] },
          levelName: { type: 'string' },
          gameDir: { type: 'string' },
          gameVersion: { type: 'string' },
          stagedGilPath: { type: 'string' },
          effectiveMode: { type: 'string', enum: ['add', 'replace'] },
          addedWidgetCount: { type: 'number' },
          replacedWidgetCount: { type: 'number' },
          mode: { type: 'string', enum: ['all_unused', 'single', 'overlimit', 'classic'] },
          keepSaveRelPath: { type: 'string' },
          targetSaveRelPath: { type: 'string' },
        },
        required: ['action'],
        additionalProperties: false,
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'qxqy_gil_readonly_context',
      description: '只读解析目标 .gil 关卡存档中的既有服务端自定义变量定义（f4/f5）、信号清单（f10）、多语言本地化 Key（f35）、全局音效（f23）与全局计时器（f12），并支持导出 JSON 对账清单、Lua 常量模板及 Lua serverGet/serverSend 静态拼写对账。',
      inputSchema: {
        type: 'object',
        properties: {
          gilPath: {
            type: 'string',
            description: '目标 .gil 文件路径（支持绝对路径或相对当前工作区路径）。',
          },
          jsonOutPath: {
            type: 'string',
            description: '可选：导出结构化 JSON 对账清单的文件路径。',
          },
          luaOutPath: {
            type: 'string',
            description: '可选：导出只读 Lua 常量参考模板（StageRef）的文件路径。',
          },
          includeLuaTemplate: {
            type: 'boolean',
            description: '是否在返回结果中附带 Lua 参考模板源码（默认 true）。',
          },
          auditLua: {
            type: 'boolean',
            description: '可选：是否基于解析出的服务端变量名和信号名，静态检查 Lua 中的 serverGet/serverSend 等引用是否存在拼写错误。',
          },
          savePath: {
            type: 'string',
            description: '可选（配合 auditLua）：要静态对账的 .save.json 路径。',
          },
          luaDir: {
            type: 'string',
            description: '可选（配合 auditLua）：要静态对账的本地 lua 目录路径。',
          },
        },
        required: ['gilPath'],
        additionalProperties: false,
      },
    },
    {
      name: 'qxqy_gil_inspect_ui',
      description: '解析指定 .gil 关卡存档中的 f9 客户端 UI 控件树与 f50 脚本，按功能拆组列出可独立提取的服务端「客户端控件容器」、客户端控件模板、挂载脚本及受保护的内置 HUD 布局。',
      inputSchema: {
        type: 'object',
        properties: {
          gilPath: {
            type: 'string',
            description: '.gil 文件路径（支持绝对路径或相对当前工作区路径）。',
          },
        },
        required: ['gilPath'],
        additionalProperties: false,
      },
    },
    {
      name: 'qxqy_gil_extract_ui',
      description: '从 .gil 关卡存档中按需提取单个或多个功能 UI（服务端客户端控件容器 / 客户端控件模板）及关联 Lua 脚本，默认同时生成标准 .gia、可直接打开的千星模拟器 .save.json、gil-ui-bridge.json 溯源回写账本与 lua/ 源码文件。',
      inputSchema: {
        type: 'object',
        properties: {
          gilPath: {
            type: 'string',
            description: '源 .gil 文件路径（支持绝对路径或相对当前工作区路径）。',
          },
          outputDir: {
            type: 'string',
            description: '可选：提取输出目录（默认输出到当前工作区下的 gil-extracted/<关卡或UI名>）。',
          },
          unitIds: {
            type: 'array',
            items: { type: 'string' },
            description: '可选：按 qxqy_gil_inspect_ui 返回的 unitId 精确选择（如 server-container:1073741845 或 client-template:1073741854）。',
          },
          rootIds: {
            type: 'array',
            items: { type: 'number' },
            description: '可选：按根控件 GUID 选择功能 UI。',
          },
          names: {
            type: 'array',
            items: { type: 'string' },
            description: '可选：按功能 UI 名称选择（如 ["枪", "客户端控件容器"]）。',
          },
          types: {
            type: 'array',
            items: { type: 'string', enum: ['server-container', 'client-template'] },
            description: '可选：按功能类型批量筛选。',
          },
          all: {
            type: 'boolean',
            description: '是否提取该 .gil 全部可提取客户端 UI（默认 false；未指定任何筛选条件时自动提取全部）。',
          },
          includeReferencedTemplates: {
            type: 'boolean',
            description: '是否自动递归纳入被模板引用控件(89)与网格视窗列表项(92)引用的全部子模板（默认 true，防止跨关悬空引用）。',
          },
          includeAllScripts: {
            type: 'boolean',
            description: '是否携带全部 f50 脚本（默认 false，自动递归补齐被 require 引用的辅助模块；设为 true 时一并导入全部未挂载脚本）。',
          },
          includeRequireClosure: {
            type: 'boolean',
            description: '是否自动递归解析并补齐挂载脚本中 require(...) 引用的全部 f50 辅助脚本（默认 true，保障导入后可直接试玩）。',
          },
          includeServerLogic: {
            type: 'boolean',
            description: '是否自动从 .gil 解析服务端自定义变量(f4/f5)、信号定义(f10)与关卡人数(f11)，并生成千星模拟器 1.0.x 规范的 serverLogic（含 variables.defs、signalSchemas、playerCount 与初始化/信号规则）写入 .save.json（默认 true）。',
          },
          playerCount: {
            type: 'number',
            description: '可选：显式指定 serverLogic.playerCount（1–16 人）；省略时自动结合 .gil f11 关卡人数与 Lua PlayerN/AvatarN 引用推断。',
          },
          forceShowCursor: {
            type: 'boolean',
            description: '是否将提取出的所有容器节点强制开启 showCursor（默认 true），确保在模拟器试玩时始终可用鼠标交互。',
          },
          baseName: {
            type: 'string',
            description: '可选：自定义输出 .gia 与 .save.json 的文件名前缀。',
          },
        },
        required: ['gilPath'],
        additionalProperties: false,
      },
    },
    {
      name: 'qxqy_gil_inject_ui',
      description: '将千星模拟器中绘制或迭代好的单一功能客户端 UI（或任意标准 .gia）无损置入目标 .gil 存档的 f9/f50；省略 targetGilPath 或设置 createBlank: true 时，自动读取本地原神最新版本号并以超限模式从零生成全新 .gil。默认输出新 .gil 文件（绝不覆写原文件）；提供 bridgePath 时自动执行原位替换保留原 GUID。',
      inputSchema: {
        type: 'object',
        properties: {
          targetGilPath: {
            type: 'string',
            description: '可选：目标 .gil 文件路径（支持绝对路径或相对当前工作区路径）。省略或配合 createBlank: true 时从零生成全新 .gil。',
          },
          createBlank: {
            type: 'boolean',
            description: '是否基于本地原神最新版本的空白骨架从零生成全新 .gil（省略 targetGilPath 时自动为 true）。',
          },
          blankMode: {
            type: 'string',
            enum: ['overlimit', 'classic'],
            description: '从零生成空白 .gil 时的模式：overlimit（默认，16 人超限模式）或 classic（8 人经典模式）。',
          },
          levelName: {
            type: 'string',
            description: '可选：从零生成全新 .gil 时的关卡名称（f2 LevelName）。',
          },
          gameDir: {
            type: 'string',
            description: '可选：显式指定本地原神安装目录（用于读取 config.ini 的最新 game_version）。',
          },
          gameVersion: {
            type: 'string',
            description: '可选：显式覆盖写入 f43 EditorVersion 的版本号字符串（如 "7.3.0"）。',
          },
          outputGilPath: {
            type: 'string',
            description: '可选：输出的新 .gil 文件路径（默认在同目录生成 <原名>.patched.gil，绝不覆盖原文件）。',
          },
          handle: {
            type: 'string',
            description: '可选：活跃千星模拟器工程 handle（传入后路由层自动调用上游 qxqy_studio_export 导出最新标准 .gia 再置入，与 giaPath 二选一）。',
          },
          giaPath: {
            type: 'string',
            description: '可选：直接置入的现成 .gia 文件路径（与 handle 二选一）。',
          },
          exportFormat: {
            type: 'string',
            enum: ['gia-combined', 'gia-partial', 'gia'],
            description: '配合 handle 使用时的上游导出格式（传入 controlIds 时默认 gia-partial，否则默认 gia-combined）。',
          },
          controlIds: {
            type: 'array',
            items: { type: 'string' },
            description: '配合 handle + gia-partial 使用时，仅导出并置入选定的客户端 Authoring 控件 ID 子树。',
          },
          includeScripts: {
            type: 'boolean',
            description: '配合 handle 导出时是否包含关联 Lua 脚本（默认 true）。',
          },
          bridgePath: {
            type: 'string',
            description: '可选：gil-ui-bridge.json 溯源账本路径（提供时自动以 replace 模式原位替换对应旧 UI，保持原 GUID 与布局槽位）。',
          },
          mode: {
            type: 'string',
            enum: ['auto', 'add', 'replace'],
            description: '置入模式：auto（默认，有 bridgePath 或 replaceRootIds 则原位替换，否则新增）、add（新增独立 UI）、replace（原位替换）。',
          },
          replaceRootIds: {
            type: 'array',
            items: { type: 'number' },
            description: '可选：显式指定要原位替换的旧根控件 GUID 列表。',
          },
          layoutParentId: {
            type: 'number',
            description: '可选：置入服务端「客户端控件容器」时的目标布局根 ID（默认自动匹配「默认布局」）。',
          },
          mountUnderWidgetId: {
            type: 'number',
            description: '可选：将待置入的客户端 UI 直接挂载到目标 .gil 某个已有父控件 GUID 下。',
          },
          conflictPolicy: {
            type: 'string',
            enum: ['preserve-or-remap', 'remap-all', 'error'],
            description: 'GUID 冲突策略：preserve-or-remap（默认，无冲突保留，冲突自动安全重映射并联动更新内部引用）、remap-all、error。',
          },
          syncScripts: {
            type: 'boolean',
            description: '是否同步 .gia 内的 Lua 脚本到 .gil f50 并对齐 f74 挂载（默认 true）。',
          },
          autoCalibrateLua: {
            type: 'string',
            enum: ['safe', 'all', 'none'],
            description: '发生 GUID 碰撞重映射后，对配套置入 Lua 源码的语义校准策略：safe（默认，自动校准高置信度模板/控件常量与 API 参数，模糊裸数字保留提醒）、all（校准所有精确 GUID 字面量，仍跳过运行时实例 ID）、none（仅扫描提醒）。',
          },
          writeRemapLedger: {
            type: 'boolean',
            description: '发生 GUID 重映射且非 dryRun 时，是否在输出 .gil 同目录自动写出 <原名>.guid-remap-ledger.json 映射账本（默认 true）。',
          },
          preserveUnknownComponents: {
            type: 'boolean',
            description: '原位更新时是否从 bridgePath 快照保留模拟器未覆盖的未知原生 f505 组件（默认 true）。',
          },
          strictMounts: {
            type: 'boolean',
            description: '校验阶段发现悬空脚本挂载时是否报错阻止输出（默认 true）。',
          },
          allowOverwrite: {
            type: 'boolean',
            description: '是否允许当 outputGilPath 与 targetGilPath 相同时先自动备份 .bak 再覆写（默认 false，安全禁止覆盖原文件）。',
          },
          dryRun: {
            type: 'boolean',
            description: '仅在内存中执行置入与全量字节校验，不写出文件（默认 false）。',
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'qxqy_live_control',
      description:
        '左侧 AI 直连右侧「千星模拟器」全权控制工具：实时读写/修改右侧当前正在编辑的内存会话（editor_get/editor_patch/editor_save/editor_load，支持按 section/scriptName/controlId 精准读取避免大快照超限）、内置试玩截图与 AI 双向批注（play_screenshot/play_annotate，不依赖独立的截图/批注工具开关，并支持右侧面板自动弹出批注页）、零粘贴直读最新试玩/回放批注（annotation_get）、直接读取与操控右侧试玩运行态和 Lua/服务端日志（play_get/play_control）、抓取浏览器 console/运行时报错（client_logs）、切换右侧面板视图或推送提示（ui_navigate）、开关 Mod（mod_list/mod_toggle）、管理工作区实例（instance_*）、驱动 .gil 工作台（gil_workbench），以及自动重连/重启 MCP 或 Web 后端（reconnect_backend）。',
      inputSchema: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: [
              'status',
              'editor_get',
              'editor_patch',
              'editor_save',
              'editor_load',
              'play_get',
              'play_control',
              'play_screenshot',
              'play_annotate',
              'ui_navigate',
              'mod_list',
              'mod_toggle',
              'instance_list',
              'instance_create',
              'instance_switch',
              'instance_delete',
              'instance_reset',
              'gil_workbench',
              'client_logs',
              'annotation_get',
              'reconnect_backend',
            ],
            description: '要执行的右侧实时控制动作。',
          },
          sessionId: { type: 'string', description: '可选：指定目标编辑器 sessionId（默认自动绑定右侧当前活跃会话）。' },
          section: {
            type: 'string',
            enum: ['summary', 'ui', 'scripts', 'serverLogic', 'guidChanges', 'full'],
            description: 'editor_get 时指定读取分片（默认 summary）。',
          },
          scriptName: { type: 'string', description: 'editor_get 时按脚本 id/name/path 精确或模糊读取单个 Lua 脚本源码。' },
          controlId: { type: 'string', description: 'editor_get 时按控件 id/guid/name 检索单个 UI 控件节点。' },
          op: { type: 'object', description: 'editor_patch 的补丁操作对象（缺省 expectedRevision 时会自动读取最新版本填充）。' },
          path: { type: 'string', description: 'editor_save 或 editor_load 的存档相对路径。' },
          expectedRevision: { type: 'number', description: 'editor_save 的乐观锁版本号（可选，不传则自动获取）。' },
          force: { type: 'boolean', description: 'editor_load 是否强制覆盖未保存草稿（默认 true）。' },
          refreshUi: { type: 'boolean', description: '修改后是否自动通过 SSE 刷新右侧模拟器视图（默认 true）。' },
          playAction: { type: 'string', description: 'play_control 的试玩动作：start/step/pause/resume/stop/pointer/key/click 等。' },
          playArgs: { type: 'object', description: 'play_get 或 play_control 的透传参数对象。' },
          switchToPlay: { type: 'boolean', description: 'play_control 后是否自动把右侧视图切到「▶ 试玩」。' },
          view: { type: 'string', enum: ['editor', 'play', 'preview', 'review', 'video'], description: 'ui_navigate 要切换到的右侧视图。' },
          reload: { type: 'string', enum: ['editor', 'workbench'], description: 'ui_navigate 强制刷新右侧编辑器或工作台。' },
          message: { type: 'string', description: 'ui_navigate 在右侧顶部状态栏展示提示文案。' },
          modId: { type: 'string', description: 'mod_toggle 的 Mod ID。' },
          enabled: { type: 'boolean', description: 'mod_toggle 的开关状态。' },
          instanceId: { type: 'string', description: 'instance_switch / instance_delete / instance_reset 的实例 ID。' },
          instanceName: { type: 'string', description: 'instance_create 的实例名称。' },
          instanceWorkspace: { type: 'string', description: 'instance_create 的实例工作区目录。' },
          workbenchAction: {
            type: 'string',
            enum: [
              'state',
              'set_dir',
              'set_target',
              'clear_target',
              'extract_and_open',
              'inject_current',
              'export_staged',
              'export_new_gil',
              'reload_editor',
              'export_readonly_context',
              'read_guid_ledger',
              'cleanup_extracted',
              'clear_history',
            ],
            description: 'gil_workbench 动作名。',
          },
          workbenchArgs: { type: 'object', description: 'gil_workbench 透传参数对象。' },
          limit: { type: 'number', description: 'client_logs / annotation_get 返回条数上限（默认 50/20）。' },
          clear: { type: 'boolean', description: 'client_logs / annotation_get 读取后是否清空缓存（默认 false）。' },
          reviewId: { type: 'string', description: 'annotation_get 可选：显式指定要读取的试玩截图批注 reviewId（缺省自动取最新捕获记录）。' },
          videoId: { type: 'string', description: 'annotation_get 可选：显式指定要读取的回放视频批注 videoId（缺省自动取最新捕获记录）。' },
          at: { type: 'number', description: 'annotation_get 可选：读取视频批注时指定时间点（秒），传入后拉取该帧 compact 详情。' },
          includeImage: { type: 'boolean', description: 'annotation_get / play_screenshot / play_annotate(get) 可选：是否同时返回 PNG 图片（play_screenshot 默认 true，其余默认 false）。' },
          inspect: { type: 'boolean', description: 'play_screenshot 可选：是否同时返回运行控件树与用于 play_annotate 的 captureId（默认 true）。' },
          captureId: { type: 'string', description: 'play_annotate 可选：play_screenshot 返回的 captureId（省略时自动截取当前试玩帧）。' },
          annotateAction: { type: 'string', enum: ['show', 'get'], description: 'play_annotate 动作：show（在右侧面板直接弹出 AI 批注页，默认）或 get（读取指定 reviewId）。' },
          annotations: { type: 'array', items: { type: 'object' }, description: 'play_annotate(show) 的批注数组（box/arrow/point，传空数组邀请用户自由圈选）。' },
          openInPanel: { type: 'boolean', description: 'play_annotate(show) 后是否自动通过 SSE 在右侧模拟器面板弹出批注页（默认 true）。' },
          target: { type: 'string', enum: ['all', 'mcp', 'web'], description: 'reconnect_backend 要重置重连的后端目标（默认 all）。' },
        },
        required: ['action'],
        additionalProperties: false,
      },
    },
  ];
}

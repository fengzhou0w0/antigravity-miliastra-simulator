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
      name: 'app_read_guid_ledger',
      description: 'App-only helper for MCP App toolbar to inspect pending controlGuidChanges in the active workspace.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_gil_workbench_state',
      description: 'App-only helper for the right-hand .gil visual workbench to query available .gil files, active target overview, current save provenance, and placement intent.',
      inputSchema: {
        type: 'object',
        properties: {
          saveRelPath: { type: 'string' },
        },
        additionalProperties: false,
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_gil_set_dir',
      description: 'App-only helper to switch or attach a local .gil folder directory (or a .gil file path, auto-resolving its parent folder) and remember it in directory history.',
      inputSchema: {
        type: 'object',
        properties: {
          dirPath: { type: 'string' },
        },
        required: ['dirPath'],
        additionalProperties: false,
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_gil_set_target',
      description: 'App-only helper to switch or attach a local .gil file and remember it in recent history.',
      inputSchema: {
        type: 'object',
        properties: {
          gilPath: { type: 'string' },
        },
        required: ['gilPath'],
        additionalProperties: false,
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_gil_extract_and_open',
      description: 'App-only helper to extract selected UI units from the target .gil and immediately open the generated .save.json in beyond-simulator-web.',
      inputSchema: {
        type: 'object',
        properties: {
          gilPath: { type: 'string' },
          unitIds: { type: 'array', items: { type: 'string' } },
          includeAllScripts: { type: 'boolean' },
          includeReferencedTemplates: { type: 'boolean' },
        },
        required: ['gilPath', 'unitIds'],
        additionalProperties: false,
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_gil_inject_current',
      description: 'App-only helper to export the current .save.json via upstream simulator and inject it losslessly into the active target .gil (supports dryRun or stageTemp into a temporary .gil file before final export).',
      inputSchema: {
        type: 'object',
        properties: {
          targetGilPath: { type: 'string' },
          saveRelPath: { type: 'string' },
          outputGilPath: { type: 'string' },
          autoCalibrateLua: { type: 'string', enum: ['safe', 'all', 'none'] },
          forceIgnorePendingGuids: { type: 'boolean' },
          dryRun: { type: 'boolean' },
          stageTemp: { type: 'boolean' },
        },
        required: ['targetGilPath', 'saveRelPath'],
        additionalProperties: false,
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_gil_export_staged',
      description: 'App-only helper to export a previously staged temporary .gil file to the original .gil directory (or workspace gil-exported/ fallback) and record an export history entry.',
      inputSchema: {
        type: 'object',
        properties: {
          stagedGilPath: { type: 'string' },
          targetGilPath: { type: 'string' },
          outputGilPath: { type: 'string' },
          effectiveMode: { type: 'string', enum: ['add', 'replace'] },
          addedWidgetCount: { type: 'number' },
          replacedWidgetCount: { type: 'number' },
        },
        required: ['stagedGilPath'],
        additionalProperties: false,
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    {
      name: 'app_gil_export_readonly_context',
      description: 'App-only helper to export read-only server variables, signals, localization keys, and audio IDs from the target .gil into the active workspace.',
      inputSchema: {
        type: 'object',
        properties: {
          gilPath: { type: 'string' },
        },
        required: ['gilPath'],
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
            description: '是否携带全部 f50 脚本（默认 false，仅携带所选 UI 挂载的脚本；若脚本间存在 require 依赖建议设为 true）。',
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
      description: '将千星模拟器中绘制或迭代好的单一功能客户端 UI（或任意标准 .gia）无损置入目标 .gil 存档的 f9/f50，其余 3D 场景/服务端节点图/未改动 UI 保持 100% 字节级一致。默认输出新 .gil 文件（绝不覆写原文件）；提供 bridgePath 时自动执行原位替换保留原 GUID。',
      inputSchema: {
        type: 'object',
        properties: {
          targetGilPath: {
            type: 'string',
            description: '目标 .gil 文件路径（支持绝对路径或相对当前工作区路径）。',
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
        required: ['targetGilPath'],
        additionalProperties: false,
      },
    },
  ];
}

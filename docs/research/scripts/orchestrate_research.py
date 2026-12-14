# SPDX-License-Identifier: GPL-3.0-or-later
# Sanitized archive of the original research automation script used to analyze ppt.070077.xyz/beyond-ai
phase("Phase 1: 并行深挖课件、逆向 DSH 插件源码与审计 Antigravity 原生能力")

ppt_md_path = r"<artifact-dir>\scratch\ppt_extracted_full.md"
shots_dir = r"<artifact-dir>\browser_sandbox\screenshots"
scratch_dir = r"<artifact-dir>\scratch"

tasks = [
    {
        "role": "课件全量知识与高清截图解析专家",
        "prompt": f"""请完整吃透《千星奇域2D游戏AI工作流》课件的全部知识细节：
1. 读取完整提取语料 `{ppt_md_path}`（共 3393 行，包含全部 38 页正文、切换标签、展开来源、复制按钮提示词、演讲者备注）。
2. 使用 `read_file` 查看 `{shots_dir}` 下的关键放大技术截图，提取图片中的关键 UI 细节、文字与代码：
   - `step_163_shot_1_s4_plugins.png`（DeepSeek Harness 两个插件启用界面）
   - `step_163_shot_2_s9_preset.png`（「千星 2D+Lua 游戏制作」Agent 预设界面细节）
   - `step_163_shot_3_s14_lua.png`（模拟器 Lua 脚本编辑与纸映成戏界面）
   - `step_163_shot_4_s18_sim_guid.png` & `step_216_shot_4_s18_sandbox_guid.png`（模拟器与千星沙箱控件 GUID/索引核对界面）
   - `step_170_shot_1_s17_gia_export.png` & `step_170_shot_2_s19_sync_prompt.png` & `step_170_shot_4_s21_sync_fields.png`（GIA 整合包导出、复制给 AI 的 Lua 索引同步提示词、实机脚本同步三字段）
   - `step_170_shot_6_s38_signal_graph.png`（服务端与客户端信号通信节点图）
3. 调用 `miliastra-toolbox` MCP 的 `list_client_documents`（先读取 MCP schema 文件确定参数）核对客户端 Lua 与 2D 控件的 10 篇官方文档列表，与课件第 2 章及补充章的概念对齐。
4. 将完整报告写入 `{scratch_dir}\\01-ppt-knowledge-analysis.md`，并通过 `finish` 返回该报告的核心摘要（不少于 1200 字，涵盖四大板块知识体系、七步工作流每步输入输出、GIA 导入->索引核对->Lua 索引同步->default_import_file 实机热更新闭环、2D 美术拼图与图元拟合经典/超限模式、双端通信机制，以及从截图中识别出的 DeepSeek Harness 专属 UI 与预设细节）。""",
    },
    {
        "role": "DeepSeek Harness 插件与模拟器仓库逆向专家",
        "prompt": f"""请通过 Python (`py`) 访问 GitHub API / `raw.githubusercontent.com` 及 npm registry，深度逆向《千星奇域2D游戏AI工作流》背后的全部开源仓库，彻底摸清 DeepSeek Harness 方案的底层实现：
1. 核心仓库 `https://github.com/1475505/miliastra-beyond-simulator`：
   - 获取仓库完整目录树（GitHub git trees API）。
   - 读取根目录 `README.md`、`dsh-plugin/` 下所有文件（插件清单、MCP 配置、Agent 预设、UI/面板集成方式、安装脚本等）。
   - 读取 `mcp/` 下的 README 与 `package.json`/源码入口，查明 `beyond-simulator-mcp` 暴露的所有 MCP 工具清单、参数（特别是 `--workspace` 如何工作，是否支持无参数取当前 CWD 或环境变量）以及 npm 最新版本。
   - 读取 `web/` 下的 README 与 `package.json`，查明 `beyond-simulator-web` 的启动参数、端口、与 `.save.json` / MCP 协同机制。
   - 读取 `agent/wonderland-lua-builder/` 下所有文件，特别是 Agent 预设定义、`skills/qxqy-game-studio/SKILL.md` 及 `references/01-game-design.md` 到 `07-device-validation.md` 的核心规则与门禁！
   - 读取 `studio/docs/control-guid-sync.md` 和 `studio/docs/script-sync.md`，摸清 GUID 同步与实机脚本同步的精确协议细节。
2. 知识库与美术构建仓库：
   - 检查 `https://github.com/1475505/dsh-plugin-miliastra-toolbox` 目录树与配置，对比它和通用 `1475505/Miliastra-toolbox` 的异同。
   - 检查 `https://github.com/1475505/Miliastra-toolbox-primitive-shape` 的 README，以及检查能否获取 `miliastra-image-css-builder`（或在 GitHub `1475505` 用户下查找所有相关奇域仓库，如拼图工具/美术 Skill 仓库）。
3. 将完整的源码级逆向报告写入 `{scratch_dir}\\02-dsh-upstream-reverse-engineering.md`，并通过 `finish` 返回结构化摘要（必须包含：`dsh-plugin` 的精确文件与配置清单、`beyond-simulator-mcp` 全部工具表与 `--workspace` 机制、`wonderland-lua-builder` / `qxqy-game-studio` 七步工作流的精确规范、以及 DeepSeek Harness 相比普通 MCP+Web 模式到底多了哪些封装）。""",
    },
    {
        "role": "Antigravity 原生架构对标与增强设计师",
        "prompt": f"""请全面审计本机 Antigravity 2.0 的定制与编排能力，为复刻并超越 DeepSeek Harness 的「千星 2D+Lua 游戏制作」体验做好精确的技术映射：
1. 检查本机已安装的 `~/.gemini\\config\\plugins\\miliastra-toolbox` 下所有文件（`plugin.json`, `mcp_config.json`, `README.md`, `skills/`），确认它在 Antigravity 中的工作方式。
2. 阅读 Antigravity 内置技能文档：
   - `~/.gemini\\antigravity\\builtin\\skills\\plugin\\SKILL.md`
   - `~/.gemini\\antigravity\\builtin\\skills\\agy-customizations\\docs\\rules.md`
   - `~/.gemini\\antigravity\\builtin\\skills\\agy-customizations\\docs\\skills.md`
   - `~/.gemini\\antigravity\\builtin\\skills\\agy-customizations\\docs\\mcp_servers.md`
   - `~/.gemini\\antigravity\\builtin\\skills\\mcp-app-development\\SKILL.md`
   - `~/.gemini\\antigravity\\builtin\\skills\\generative_ui\\SKILL.md`
   - `~/.gemini\\antigravity\\builtin\\skills\\ui-plugin-navigation\\SKILL.md`
3. 重点分析以下关键工程问题在 Antigravity 中的最优解：
   - `mcp_config.json` 如何配置 `beyond-simulator-mcp`？特别是当用户切换不同游戏项目工作区时，`--workspace` 参数如何自动适配当前工作区（或者用 wrapper 脚本自动读取工作区 CWD，免去每次手改绝对路径）？
   - DeepSeek Harness 的「Agent 预设（千星 2D+Lua 游戏制作）」在 Antigravity 中如何通过 **Plugin (`rules/AGENTS.md` + `skills/qxqy-game-studio` + `hooks.json`) + Orchestrator (`run_workflow`)** 实现同款甚至更强的自动化闭环？
   - DeepSeek Harness 内置查看工程与 Step 03 HTML 原型试玩，在 Antigravity 中如何结合 `generative_ui`（对话内直接渲染可交互 HTML 游戏原型）、`beyond-simulator-web` 后台常驻进程 / MCP App 侧边栏面板、以及 `browser` 子代理（还能直接操作支持 WebMCP 的 `https://qx.070077.xyz` 拼图工具与本地 Web 模拟器自动试玩！）实现？
   - 千星奇域 `.gil` / `.gia` / `.gir` / `.save.json` 四大文件格式如何定位边界，以及如何通过独立的 `.gil` 解析模块与这套 `.gia` + `.save.json` 工作流协同？
4. 将完整的 Antigravity 原生技术映射报告写入 `{scratch_dir}\\03-antigravity-native-mapping.md`，并通过 `finish` 返回核心架构要点（不少于 1000 字）。""",
    },
]

phase1_results = await parallel(
    tasks,
    lambda t: agent(
        prompt=t["prompt"],
        schema={"type": "string"},
        role=t["role"],
        type_name="self",
    ),
)

for idx, res in enumerate(phase1_results, 1):
    log(f"=== Phase 1 Agent {idx} 完成 ===")
    log(res[:500] + ("..." if len(res) > 500 else ""))

phase("Phase 2: 交叉校验与生成 Antigravity 完整等价+增强落地方案")

synthesizer_prompt = f"""你是首席架构师。请读取 Phase 1 三位专家产出的完整本地报告：
1. `{scratch_dir}\\01-ppt-knowledge-analysis.md`（课件 38 页全量知识体系与截图细节）
2. `{scratch_dir}\\02-dsh-upstream-reverse-engineering.md`（DeepSeek Harness 插件、`beyond-simulator-mcp/web`、`qxqy-game-studio` 源码级逆向）
3. `{scratch_dir}\\03-antigravity-native-mapping.md`（Antigravity 原生 Plugin / MCP / Hooks / Generative UI / Orchestrator / Browser 映射）

请完成以下交叉核验与方案收敛工作：
1. 核对 DeepSeek Harness 的每一项功能（①双插件一键开关、②无需手填路径的当前工作区自动绑定、③「千星 2D+Lua 游戏制作」预设 Agent 行为与七步 TDD 强约束、④Step 03 交互式 HTML 原型预览、⑤模拟器编辑/预览与 AI 自动试玩查日志、⑥GIA 导出后的控件 GUID 核对与 Lua 索引同步、⑦`default_import_file` 实机脚本一键同步、⑧2D 美术拼图 WebMCP 与图元拟合工具联动），确保在 Antigravity 方案中 **100% 都有精确、可执行的落地方案，没有任何含糊假设**！
2. 针对 `beyond-simulator-mcp` 的 `--workspace` 参数问题，验证并写出一个在 Windows Antigravity `mcp_config.json` 中能**自动识别当前打开的项目工作区（无需每建一个游戏改一次全局配置）**的 wrapper 脚本或配置方案！
3. 设计好可以直接在 Antigravity 中一键部署的 `beyond-simulator` 插件完整目录结构与所有核心配置文件内容（`plugin.json`、`mcp_config.json`、动态工作区启动桥接脚本、`hooks.json`、`rules/AGENTS.md`、移植自上游的 `skills/qxqy-game-studio` 集成方式，以及基于 `run_workflow` 的七步编排脚本模板）。
4. 将最终核验无误的综合蓝图写入 `{scratch_dir}\\04-final-architecture-blueprint.md`，并通过 `finish` 返回精炼结论摘要。"""

final_summary = await agent(
    prompt=synthesizer_prompt,
    schema={"type": "string"},
    role="方案总架构师与配置校验员",
    type_name="self",
)

log("=== Phase 2 总架构收敛完成 ===")
log(final_summary)
print(final_summary)

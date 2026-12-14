# SPDX-License-Identifier: GPL-3.0-or-later
# Antigravity Native Orchestrator (run_workflow) Pipeline for qxqy-game-studio
#
# Usage via Antigravity run_workflow tool:
#   run_workflow(
#     ScriptPath="~/.gemini/config/plugins/miliastra-simulator/skills/qxqy-game-studio/workflows/qxqy_studio_pipeline.py",
#     Description="执行千星 2D+Lua 七步工作流编排与黑盒玩家盲测",
#     Args={"stage": "design_card", "slug": "star-catcher", "idea": "30 秒点击星星加分的单人剪纸风小游戏"}
#   )
#
# Supported stages:
#   1. "design_card"            -> PREFLIGHT + Step 1 32+ 维游戏卡片起草 + 门禁 1A 两步盲审
#   2. "post_html_specs"        -> Step 3 TDD 用例 & Step 4 千星左下原点美术规格并行生成
#   3. "simulator_and_blind_test" -> Step 6A 自动化回归 + Step 6B 物理沙箱锁黑盒盲测 + Step 6C 固化 blind-1.json

stage = args.get("stage", "design_card")
slug = args.get("slug", "my-qxqy-game")
idea = args.get("idea", "")
save_path = args.get("save_path", f"{slug}.save.json")

# ── STAGE A: PREFLIGHT + Step 1 Game Card + Gate 1A Two-Step Blind Cliché Review ──
if stage == "design_card":
    phase("PREFLIGHT: 客户端 2D+Lua 知识库与模拟器网关三级核验")
    preflight = await agent(
        prompt="""执行千星 2D+Lua PREFLIGHT 核验：
1. 检查 miliastra-toolbox_miliastra-toolbox 的 list_client_documents 与 get_client_document 是否可调用，确认 10 篇客户端控件/Lua API 文档可读（严禁调用 get_node_info 或 rag_search）。
2. 检查 miliastra-simulator_miliastra-simulator 的 qxqy_workspace_status，确认动态工作区已绑定到当前项目目录（注意：此时处于 Step 1 前置核验，严禁调用 qxqy_project_open！）。
3. 创建或更新 docs/production-plan.md，写入 current_step: 1 与 status: in_progress 及三级核验状态。""",
        schema={
            "type": "object",
            "properties": {
                "workspace": {"type": "string"},
                "clientDocCount": {"type": "integer"},
                "apiCoverageOk": {"type": "boolean"},
            },
            "required": ["workspace", "clientDocCount", "apiCoverageOk"],
        },
        role="PREFLIGHT 环境核验员",
        model="flash",
    )
    log(f"PREFLIGHT 完成: workspace={preflight['workspace']}, docs={preflight['clientDocCount']}")

    phase("Step 1: 起草 32+ 维游戏卡片与门禁 1A 独立两步盲审")
    card_drafter = agent(
        prompt="你是千星奇域 2D+Lua 首席游戏策划。请读取 qxqy-game-studio 的 references/01-game-design.md 与 references/game-card.md，严格填满 7 项核心锚点、25 项五组美学/动效/文案/音效维度与 6 大关键状态金样表，确保每一格都有引用锚点的专属理由并通过置换测试。",
        role="Step 1 主策划",
    )
    draft_info = await card_drafter(
        f"用户游戏想法：{idea}\n请起草并写入 docs/game-card.md（状态暂标 draft），返回完整 Markdown 正文。",
        {"type": "string"},
    )

    card_reviewer = agent(
        prompt="你是独立游戏艺术总监。严禁读取工作区任何文件或加载任何 Skill，只根据对话给你的文本做冷酷审美审查。",
        role="门禁 1A 独立卡片审稿人",
    )
    predicted_cliches = await card_reviewer(
        f"第一步（盲猜 AI 套路值）：仅看用户原始一句话需求「{idea}」，请列出普通 AI 最容易偷懒给出的默认配色（如紫蓝霓虹/深灰毛玻璃）、默认动效、默认字体排版和默认套话文案（如“准备好了吗？”）。",
        {"type": "array", "items": {"type": "string"}},
    )
    review_verdict = await card_reviewer(
        f"第二步（逐格比对与置换测试）：对照刚才你预测的 AI 默认套路清单 {predicted_cliches}，严格审查以下游戏卡片草稿。凡是与套路重合却无本作专属锚点理由、前景/背景色板未明确分离、或换个题材依然成立的空洞格子，一律打回并列出具体修改项：\n\n{draft_info}",
        {
            "type": "object",
            "properties": {
                "approved": {"type": "boolean"},
                "rejectedItems": {"type": "array", "items": {"type": "string"}},
            },
            "required": ["approved", "rejectedItems"],
        },
    )
    del card_reviewer

    if not review_verdict["approved"]:
        log(f"门禁 1A 打回 {len(review_verdict['rejectedItems'])} 项套路描述，正在自动修订...")
        draft_info = await card_drafter(
            f"独立审稿人打回了以下套路或空泛项，请逐条重写并更新 docs/game-card.md：\n{review_verdict['rejectedItems']}",
            {"type": "string"},
        )
    del card_drafter
    print(
        "STAGE_DESIGN_CARD_READY: docs/game-card.md 已通过门禁 1A 独立盲审，请向用户展示确认（确认后锁定卡片并推进 GDD 与 Step 2 HTML 原型）。"
    )

# ── STAGE B: Parallel Step 3 TDD Specs & Step 4 Miliastra Art Specs ──
elif stage == "post_html_specs":
    phase("Step 3 & Step 4: TDD 自动化用例与千星左下原点美术规格并行生成")
    tasks = [
        {
            "role": "Step 3 TDD 测试架构师",
            "prompt": """读取 qxqy-game-studio/references/03-test-cases.md、已锁定的 docs/game-card.md 与已确认的 docs/gdd.md。
在不打开模拟器的前提下（严禁调用任何 miliastra-simulator 工具！），编写 requirement -> rule -> case -> oracle 追踪表，并在 tests/ 目录生成标准 qxqy-autotest (version: 1) JSON 用例文件（至少包含 boot.json、first-success.json、first-fail.json、restart.json、mobile-smoke.json 独立 mobile-16-9 用例），完成 JSON Schema 静态校验。""",
        },
        {
            "role": "Step 4 千星 2D 美术工程师",
            "prompt": """读取 qxqy-game-studio/references/04-art-assets.md 与已锁定的 docs/game-card.md。
严禁调用模拟器！将视觉方案转换为千星左下角原点、Y 轴向上、以 mobile-16-9 (1280x720) 为整屏基准、PC 按 min(canvas/design) 等比缩放的 UI 还原规格，规划基础图元 100001-100006 / 官方静态 UI imageId / 图元拼装方案，写入 docs/art-bible.md。""",
        },
    ]
    tdd_summary, art_summary = await parallel(
        tasks,
        lambda item: agent(item["prompt"], schema={"type": "string"}, role=item["role"]),
    )
    log("Step 3 TDD 产出:", tdd_summary)
    log("Step 4 美术产出:", art_summary)
    print(
        "STAGE_SPECS_READY: tests/*.json 与 docs/art-bible.md 已就绪，可将 docs/production-plan.md 的 current_step 推进至 5 进入 Lua 编码与有效 Red 阶段。"
    )

# ── STAGE C: Step 6 Regression + Physical Sandbox Blind Playtest + blind-1.json ──
elif stage == "simulator_and_blind_test":
    phase("Step 6A: L0-L3 确定性自动化测试与五画布双截图回归")
    qa_result = await agent(
        prompt=f"""读取 qxqy-game-studio/references/06-simulator-testing.md 与 qxqy-simulator Skill。
1. 确保 docs/production-plan.md 中 current_step: 6, status: in_progress。
2. 打开存档 "{save_path}"，批量运行 tests/*.json 全部用例（含 mobile-16-9 与 pc-16-9），若有失败修复 Lua 并显式 qxqy_project_save + qxqy_preview_open。
3. 采集关键状态的 qxqy_studio_ui_screenshot 与 qxqy_studio_play_screenshot 对照 docs/game-card.md 逐项核验，将带 runtime=simulator 标签的结果写入 records/playtest.md。""",
        schema={
            "type": "object",
            "properties": {
                "allCasesGreen": {"type": "boolean"},
                "testedCanvases": {"type": "array", "items": {"type": "string"}},
                "summary": {"type": "string"},
            },
            "required": ["allCasesGreen", "testedCanvases", "summary"],
        },
        role="Step 6 自动化 QA 工程师",
    )
    log(f"L0-L3 回归结果: green={qa_result['allCasesGreen']}, canvases={qa_result['testedCanvases']}")

    phase("Step 6B: 门禁 6 物理沙箱锁黑盒玩家盲测（异构视觉模型慢放看图）")
    blind_report = await agent(
        prompt=f"""[QXQY_BLIND_PLAYTEST_MODE]
请直接开始玩！你是一名第一次接触这款千星奇域小游戏的普通手机玩家。
规则（已有系统 Hook 强校验）：
1. 不要尝试读取工作区任何源码、文档或 Skill（仅可读取 .gemini/antigravity/mcp/ 下的工具 schema）。
2. 调用 miliastra-simulator_miliastra-simulator 的 qxqy_project_open(path="{save_path}") 获取 handle。
3. 调用 qxqy_studio_play(handle=..., action="start", args={{"canvasId": "mobile-16-9"}})，然后用 qxqy_studio_play_screenshot 看画面，只靠画面上的视觉提示用 pointer(type="click", x=像素X, y=像素Y) 或 key 操作，并用 step(dt=0.5) 慢放推进观察反馈。
4. 完整玩到一局结算并尝试重新开始第二局。
5. 【重要】结束时绝对不要调用 stop（保留试玩会话现场供系统导出回归轨迹），在 finish 中返回你使用的 handle 及真实玩家体验报告！""",
        schema={
            "type": "object",
            "properties": {
                "handle": {"type": "string"},
                "understoodHowToPlay": {"type": "boolean"},
                "reachedSettlementAndRestart": {"type": "boolean"},
                "uxConfusions": {"type": "array", "items": {"type": "string"}},
                "visualOrInputBugs": {"type": "array", "items": {"type": "string"}},
            },
            "required": [
                "handle",
                "understoodHowToPlay",
                "reachedSettlementAndRestart",
                "uxConfusions",
                "visualOrInputBugs",
            ],
        },
        role="门禁 6 黑盒玩家盲测员",
        model="flash",
    )
    log(
        f"盲测完成: handle={blind_report['handle']}, 看懂玩法={blind_report['understoodHowToPlay']}, 完局重开={blind_report['reachedSettlementAndRestart']}"
    )

    phase("Step 6C: 提取盲测真实轨迹固化为 tests/blind-1.json 并刷新 Web 预览")
    finalize = await agent(
        prompt=f"""接手盲测员保留的存活工程句柄 "{blind_report['handle']}"：
1. 调用 qxqy_studio_play(handle="{blind_report['handle']}", action="history") 审计盲测事件流，并调用 saveCase 保存为盲测回归用例写入 tests/blind-1.json，随后调用 stop 回收试玩 Worker。
2. 将盲测发现（uxConfusions={blind_report['uxConfusions']}, bugs={blind_report['visualOrInputBugs']}）以 runtime=simulator (source=subagent-blind) 追加记录到 records/playtest.md。
3. 调用 qxqy_preview_open(path="{save_path}") 刷新 Web 预览面板，准备请用户做最终模拟器试玩验收（记住最高评级仅为“模拟器候选”，严禁宣称真机已通过）。""",
        schema={"type": "string"},
        role="Step 6 盲测轨迹归档员",
    )
    print(finalize)
else:
    raise ValueError(f"Unsupported stage: {stage}. Expected design_card | post_html_specs | simulator_and_blind_test")

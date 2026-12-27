#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Cross-platform upstream GPL-3.0 skill sync & Antigravity 2.0 adapter patcher
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const skillsRoot = join(repoRoot, 'skills');

const SIM_REPO = 'https://github.com/duduk233/miliastra-beyond-simulator.git';
const IMG_REPO = 'https://github.com/duduk233/Miliastra-image-editor-webui.git';
const UPSTREAM_CHANGELOG_URL = 'https://docs.qq.com/doc/DQ0N2dHpnSktIUmpu';

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function appendIfMissing(filePath, marker, section) {
  if (!existsSync(filePath)) return;
  const content = readFileSync(filePath, 'utf8');
  if (content.includes(marker)) return;
  writeFileSync(filePath, content.trimEnd() + '\n\n' + section.trim() + '\n', 'utf8');
}

function readLocalMirrorCommit(mirrorRoot, repoDir, repoName) {
  if (existsSync(join(repoDir, '.git'))) {
    try {
      return git(['rev-parse', 'HEAD'], repoDir);
    } catch {}
  }
  const reportPath = join(mirrorRoot, 'upstream', 'sync-report.json');
  if (existsSync(reportPath)) {
    try {
      const report = JSON.parse(readFileSync(reportPath, 'utf8'));
      const entry = report?.repos?.find(r => r.name === repoName);
      if (entry?.commit) return entry.commit;
    } catch {}
  }
  return 'local-mirror';
}

function resolveLocalMirrorArg(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--local-mirror' && argv[i + 1]) {
      return resolve(argv[i + 1]);
    }
  }
  return process.env.QXQY_LOCAL_MIRROR_DIR ? resolve(process.env.QXQY_LOCAL_MIRROR_DIR) : null;
}

const localMirrorRoot = resolveLocalMirrorArg(process.argv.slice(2));
const tmpBase = localMirrorRoot ? null : mkdtempSync(join(tmpdir(), 'qxqy-upstream-sync-'));
try {
  let simDir;
  let imgDir;
  let simSha;
  let imgSha;

  if (localMirrorRoot) {
    simDir = join(localMirrorRoot, 'upstream', 'miliastra-beyond-simulator');
    imgDir = join(localMirrorRoot, 'upstream', 'Miliastra-image-editor-webui');
    if (!existsSync(simDir) || !existsSync(imgDir)) {
      throw new Error(`Local source directories missing under ${join(localMirrorRoot, 'upstream')}`);
    }
    simSha = readLocalMirrorCommit(localMirrorRoot, simDir, 'miliastra-beyond-simulator');
    imgSha = readLocalMirrorCommit(localMirrorRoot, imgDir, 'Miliastra-image-editor-webui');
  } else {
    console.log('[sync] Cloning upstream GPL-3.0 repositories (shallow)...');
    simDir = join(tmpBase, 'sim');
    imgDir = join(tmpBase, 'img');
    git(['clone', '--depth', '1', SIM_REPO, simDir], tmpBase);
    git(['clone', '--depth', '1', IMG_REPO, imgDir], tmpBase);
    simSha = git(['rev-parse', 'HEAD'], simDir);
    imgSha = git(['rev-parse', 'HEAD'], imgDir);
  }

  mkdirSync(skillsRoot, { recursive: true });

  // 1. Sync qxqy-game-studio while preserving local workflows/
  const gsDest = join(skillsRoot, 'qxqy-game-studio');
  mkdirSync(gsDest, { recursive: true });
  cpSync(join(simDir, 'agent', 'wonderland-lua-builder', 'skills', 'qxqy-game-studio'), gsDest, {
    recursive: true,
    force: true,
  });

  // Additive Antigravity 2.0 host adapters for references/02, 04, 06, 07
  appendIfMissing(
    join(gsDest, 'references', '02-html-prototype.md'),
    '<!-- ANTIGRAVITY_ADAPTER_02 -->',
    `<!-- ANTIGRAVITY_ADAPTER_02 -->
## Antigravity 2.0 原生宿主增强规范
- **自动冒烟预检**：呈交用户前，先派 \`invoke_subagent(TypeName="browser", Model="flash")\` 打开原型验证开局/得分/失败/结算/重开与 360px 窄屏触控，并依据 \`BROWSER_HOST_FACTS\` 核验无运行报错。
- **侧栏零出站试玩**：使用原生 \`write_file\` 输出侧边栏独立 HTML Artifact（\`ArtifactMetadata: { UserFacing: true, RequestFeedback: false }\`，仅引入官方白名单 Tailwind \`https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js\`，不使用 \`<agent-embed>\` 规避 450px 裁剪），同时将可独立打开的版本归档至工作区 \`prototype/index.html\`。`
  );

  appendIfMissing(
    join(gsDest, 'references', '04-art-assets.md'),
    '<!-- ANTIGRAVITY_ADAPTER_04 -->',
    `<!-- ANTIGRAVITY_ADAPTER_04 -->
## Antigravity 2.0 美术工具链联动规范
- 本插件已内置上游三大 2D 美术技能：\`miliastra-image-css-builder\`、\`miliastra-image-svg-builder\`、\`miliastra-image-asset-selector\`。
- 当需要操控 \`https://qx.070077.xyz\`（WebMCP 拼图）或 \`https://qx-img.070077.xyz\`（本地 16 核图元拟合 & 经典/超限 GIA 头字段转换，透明底图必开 PNG 模式）时，将参考图暂存到 \`<ArtifactDir>/browser_sandbox/uploads/<裸文件名>\`，再派 \`browser\` 子代理完成自动上传、拟合与导出。`
  );

  appendIfMissing(
    join(gsDest, 'references', '06-simulator-testing.md'),
    '<!-- ANTIGRAVITY_ADAPTER_06 -->',
    `<!-- ANTIGRAVITY_ADAPTER_06 -->
## Antigravity 2.0 黑盒盲测与双轨试玩增强规范
- **物理硬隔离黑盒盲测**：优先调用 \`skills/qxqy-game-studio/workflows/qxqy_studio_pipeline.py\`（\`Args={"stage": "simulator_and_blind_test", ...}\`），其盲测代理提示词携带 \`[QXQY_BLIND_PLAYTEST_MODE]\` 标记，由插件 \`qxqy-hook-engine.mjs\` 在系统层物理拦截源码读取、命令执行与按控件名 \`click\`；盲测结束不调 \`stop\`，主代理跨会话接管同一 \`ws-<hash>:project-<n>\` 句柄调用 \`history\` + \`saveCase\` 固化 \`tests/blind-1.json\`。
- **60FPS 动效与音频实测**：若需验证 WebM 动效、真实音频或页面 WebMCP 工具，派 \`browser\` 子代理访问右侧面板同源反代 \`http://127.0.0.1:4173/editor\`。`
  );

  appendIfMissing(
    join(gsDest, 'references', '07-device-validation.md'),
    '<!-- ANTIGRAVITY_ADAPTER_07 -->',
    `<!-- ANTIGRAVITY_ADAPTER_07 -->
## Antigravity 2.0 GUID 一键回传与独立 \`.gil\` 解析核验规范
- **免剪贴板 GUID 账本推送**：在 \`open_qxqy_studio\` 右侧面板顶栏可直接点击「一键推送 GUID 账本给 AI」，读取已保存存档的 \`controlGuidChanges\` 并直接送入当前对话。
- **独立 \`.gil\` / \`.gia\` 解析核验（可选）**：可使用内置零依赖模块 \`lib/gil-parser/\`（\`node lib/gil-parser/cli.mjs inspect|extract-lua|bridge-manifest|verify <file>\`）校验 \`.gil\`/\`.gia\` 容器完整性、提取 \`f50\` 内联 Lua 源码并导出 \`f9\`/\`f74\` UI 控件 GUID 与脚本挂载对账清单。`
  );

  // 2. Sync qxqy-simulator and prepend Antigravity YAML frontmatter + handle note
  const simSkillDest = join(skillsRoot, 'qxqy-simulator');
  mkdirSync(simSkillDest, { recursive: true });
  let simSkillRaw = readFileSync(join(simDir, 'skill', 'SKILL.md'), 'utf8');
  const frontmatter = `---
name: qxqy-simulator
description: >-
  千星奇域 2D+Lua UI 模拟器操作手册：多工作区自动路由句柄 open/save、Authoring JSON 乐观锁 patch、manual 手动确定性时钟试玩与双截图、AI 双向原生试玩批注、部分组合与服务端实体节点图 GIA 导出、controlGuidChanges 索引校准及 default_import_file 实机脚本同步。
---

`;
  const adapterNote = `<!-- ANTIGRAVITY_SIM_ADAPTER -->
> **Antigravity 动态路由适配提示**：
> 1. **右侧面板已打开时优先走 3 步热改路径（最快）**：调用 \`qxqy_live_control({ action: "status" })\` 读取 \`workbench.currentSave.scripts[].diskPath\` 与 \`workflowHint\` → 有明文 \`lua/*.lua\` 时直接 \`edit_file\` 修改磁盘文件 → 调用 \`qxqy_live_control({ action: "script_sync_from_disk" })\` 一键自动应用 \`qxqy-sim-compat\` 兼容层、写回 \`.save.json\` 并热重载右侧模拟器（可选 \`autoPlay: true\`），随后用 \`play_control\` / \`play_screenshot\` / \`client_logs\` 验证。
> 2. **无右侧面板时的回退路径**：当前插件已通过 \`hooks.json\` 自动绑定当前活跃工作区，传工作区内相对路径即可。首次访问存档调用 \`qxqy_project_open\` 获取带工作区命名空间的 \`handle\`（格式 \`ws-<hash>:project-<n>\`），后续所有工具均携带该 \`handle\`。
> 3. **双进程写盘同步**：\`qxqy_studio_patch\` 与右侧 Web 编辑器分属双进程，修改后请显式连调 \`qxqy_project_save\` + \`qxqy_preview_open({ path })\` 刷新预览；读取用户在编辑器手改后的存档前请先 \`qxqy_studio_load\` 重载磁盘快照。

`;
  if (!simSkillRaw.startsWith('---')) {
    simSkillRaw = frontmatter + adapterNote + simSkillRaw;
  } else if (!simSkillRaw.includes('<!-- ANTIGRAVITY_SIM_ADAPTER -->')) {
    const fmEnd = simSkillRaw.indexOf('\n---', 3);
    if (fmEnd !== -1) {
      const insertPos = simSkillRaw.indexOf('\n', fmEnd + 4) + 1;
      simSkillRaw = simSkillRaw.slice(0, insertPos) + '\n' + adapterNote + simSkillRaw.slice(insertPos);
    } else {
      simSkillRaw = adapterNote + simSkillRaw;
    }
  }
  writeFileSync(join(simSkillDest, 'SKILL.md'), simSkillRaw, 'utf8');

  // 3. Sync 3 art-builder skills from Miliastra-image-editor-webui
  for (const name of ['miliastra-image-css-builder', 'miliastra-image-svg-builder', 'miliastra-image-asset-selector']) {
    const src = join(imgDir, 'skills', name);
    if (existsSync(src)) {
      cpSync(src, join(skillsRoot, name), { recursive: true, force: true });
    }
  }

  // 4. Write upstream provenance lockfile for GPL-3.0 traceability
  const lock = {
    syncedAt: new Date().toISOString(),
    changelogUrl: UPSTREAM_CHANGELOG_URL,
    license: 'GPL-3.0-or-later',
    upstreams: [
      {
        repo: 'duduk233/miliastra-beyond-simulator',
        url: SIM_REPO,
        commit: simSha,
        license: 'GPL-3.0',
        syncedSkills: ['qxqy-game-studio', 'qxqy-simulator'],
      },
      {
        repo: 'duduk233/Miliastra-image-editor-webui',
        url: IMG_REPO,
        commit: imgSha,
        license: 'GPL-3.0',
        syncedSkills: [
          'miliastra-image-css-builder',
          'miliastra-image-svg-builder',
          'miliastra-image-asset-selector',
        ],
      },
    ],
  };
  writeFileSync(join(skillsRoot, 'UPSTREAM_LOCK.json'), JSON.stringify(lock, null, 2) + '\n', 'utf8');
  console.log('[sync] OK! Upstreams locked:', { simSha: simSha.slice(0, 10), imgSha: imgSha.slice(0, 10) });
} finally {
  if (tmpBase) rmSync(tmpBase, { recursive: true, force: true });
}

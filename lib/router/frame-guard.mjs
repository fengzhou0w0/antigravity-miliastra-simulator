// SPDX-License-Identifier: GPL-3.0-or-later
// Single-frame size guard and snapshot summarizer for MCP stdio responses.

import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export const DEFAULT_MAX_MCP_RESPONSE_BYTES = Math.max(
  64 * 1024,
  Number(process.env.QXQY_MAX_MCP_RESPONSE_BYTES) || 512 * 1024
);

export const HARD_MAX_FRAME_BYTES = Math.max(
  256 * 1024,
  Number(process.env.QXQY_HARD_MAX_FRAME_BYTES) || 1536 * 1024
);

const MAX_CACHE_FILES = 10;

function countUiTree(node) {
  if (!node || typeof node !== 'object') return 0;
  let total = 1;
  const children = Array.isArray(node.children)
    ? node.children
    : Array.isArray(node.controls)
      ? node.controls
      : [];
  for (const child of children) {
    total += countUiTree(child);
  }
  return total;
}

function extractUiSummary(snapshot) {
  const candidates = [
    snapshot?.ui?.roots,
    snapshot?.ui?.controls,
    snapshot?.ui?.widgets,
    snapshot?.controls,
    snapshot?.widgets,
    snapshot?.rootControls,
    snapshot?.save?.ui?.roots,
    snapshot?.save?.ui?.controls,
    snapshot?.save?.controls,
  ];
  for (const list of candidates) {
    if (Array.isArray(list) && list.length > 0) {
      let totalNodes = 0;
      const topLevel = [];
      for (const item of list) {
        totalNodes += countUiTree(item);
        if (topLevel.length < 40 && item && typeof item === 'object') {
          topLevel.push({
            id: item.id ?? item.guid ?? null,
            name: item.name ?? item.label ?? null,
            type: item.type ?? item.kind ?? null,
          });
        }
      }
      return {
        rootCount: list.length,
        totalNodes,
        topLevel,
      };
    }
  }
  if (snapshot?.ui && typeof snapshot.ui === 'object') {
    const keys = Object.keys(snapshot.ui);
    return { keys, totalNodes: countUiTree(snapshot.ui) };
  }
  return null;
}

function extractScriptsSummary(snapshot) {
  const rawScripts =
    (Array.isArray(snapshot?.assets?.scripts) && snapshot.assets.scripts) ||
    (Array.isArray(snapshot?.scripts) && snapshot.scripts) ||
    (Array.isArray(snapshot?.save?.assets?.scripts) && snapshot.save.assets.scripts) ||
    (Array.isArray(snapshot?.save?.scripts) && snapshot.save.scripts) ||
    [];
  return rawScripts.map(s => {
    const src = typeof s?.source === 'string' ? s.source : typeof s?.code === 'string' ? s.code : '';
    return {
      id: s?.id ?? null,
      name: s?.name ?? null,
      path: s?.path ?? null,
      bytes: Buffer.byteLength(src, 'utf8'),
      lines: src ? src.split(/\r?\n/).length : 0,
    };
  });
}

function extractServerLogicSummary(snapshot) {
  const sl = snapshot?.serverLogic ?? snapshot?.save?.serverLogic ?? null;
  if (!sl || typeof sl !== 'object') return null;
  const vars = sl.variables && typeof sl.variables === 'object' ? sl.variables : null;
  const varSummary = vars
    ? Object.fromEntries(
        Object.entries(vars).map(([k, v]) => [
          k,
          Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length : v,
        ])
      )
    : null;
  const signalsCount = Array.isArray(sl.signals)
    ? sl.signals.length
    : sl.signals && typeof sl.signals === 'object'
      ? Object.keys(sl.signals).length
      : 0;
  const codeText = typeof sl.code === 'string' ? sl.code : typeof sl.source === 'string' ? sl.source : '';
  return {
    playerCount: sl.playerCount ?? null,
    variables: varSummary,
    signalsCount,
    codeBytes: codeText ? Buffer.byteLength(codeText, 'utf8') : 0,
  };
}

/**
 * Produces a compact structural summary from a large studio snapshot payload.
 */
export function summarizeStudioSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return { type: typeof snapshot };
  const guidChanges = Array.isArray(snapshot.controlGuidChanges) ? snapshot.controlGuidChanges : [];
  const scripts = extractScriptsSummary(snapshot);
  return {
    version: snapshot.version ?? snapshot.revision ?? null,
    revision: snapshot.revision ?? snapshot.version ?? null,
    storage: snapshot.storage ?? null,
    archivePath: snapshot.archivePath ?? snapshot.storage?.path ?? null,
    hasDraft: snapshot.hasDraft ?? snapshot.storage?.hasDraft ?? null,
    saveName: snapshot.save?.name ?? snapshot.name ?? null,
    controlGuidChangesCount: guidChanges.length,
    controlGuidChanges: guidChanges.slice(0, 30),
    mountTargets: snapshot.mountTargets ?? null,
    serverLogic: extractServerLogicSummary(snapshot),
    scriptCount: scripts.length,
    scripts: scripts.slice(0, 80),
    ui: extractUiSummary(snapshot),
  };
}

function summarizeGenericPayload(payload) {
  if (Array.isArray(payload)) {
    return {
      kind: 'array',
      length: payload.length,
      sampleKeys: payload[0] && typeof payload[0] === 'object' ? Object.keys(payload[0]).slice(0, 20) : undefined,
    };
  }
  if (!payload || typeof payload !== 'object') {
    return { kind: typeof payload };
  }
  const out = {};
  for (const [k, v] of Object.entries(payload)) {
    if (v === null || typeof v === 'boolean' || typeof v === 'number') {
      out[k] = v;
    } else if (typeof v === 'string') {
      out[k] = v.length > 240 ? `${v.slice(0, 240)}... (${Buffer.byteLength(v, 'utf8')} bytes)` : v;
    } else if (Array.isArray(v)) {
      out[k] = `[Array(${v.length})]`;
    } else if (typeof v === 'object') {
      out[k] = `{Object keys(${Object.keys(v).length}): ${Object.keys(v).slice(0, 12).join(', ')}}`;
    }
  }
  return out;
}

function pruneCacheDir(cacheDir) {
  try {
    const entries = readdirSync(cacheDir)
      .filter(f => f.endsWith('.json'))
      .map(f => {
        const full = join(cacheDir, f);
        let mtimeMs = 0;
        try {
          mtimeMs = statSync(full).mtimeMs;
        } catch {}
        return { full, mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const stale of entries.slice(MAX_CACHE_FILES)) {
      try {
        rmSync(stale.full, { force: true });
      } catch {}
    }
  } catch {}
}

/**
 * Guards an MCP tool result so oversized payloads never exceed single-frame transport limits.
 * When over `maxBytes`, spills the lossless payload to `<workspace>/.qxqy-mcp-cache/` and returns a compact summary.
 */
export function guardMcpToolResult(toolName, result, workspace, opts = {}) {
  const maxBytes = Number.isFinite(Number(opts.maxBytes))
    ? Math.max(1024, Number(opts.maxBytes))
    : DEFAULT_MAX_MCP_RESPONSE_BYTES;

  if (result === null || result === undefined) return result;

  let serialized;
  try {
    serialized = JSON.stringify(result);
  } catch {
    return result;
  }
  const originalBytes = Buffer.byteLength(serialized, 'utf8');
  if (originalBytes <= maxBytes) {
    return result;
  }

  let payload = result?.structuredContent;
  if (payload === undefined) {
    const firstText = result?.content?.[0]?.text;
    if (typeof firstText === 'string') {
      try {
        payload = JSON.parse(firstText);
      } catch {
        payload = result;
      }
    } else {
      payload = result;
    }
  }

  let fullSnapshotFile = null;
  let fullSnapshotRelPath = null;
  const imageFiles = [];
  if (typeof workspace === 'string' && workspace.trim()) {
    try {
      const cacheDir = join(workspace, '.qxqy-mcp-cache');
      mkdirSync(cacheDir, { recursive: true });
      const cacheGitignore = join(cacheDir, '.gitignore');
      if (!existsSync(cacheGitignore)) {
        writeFileSync(cacheGitignore, '*\n', 'utf8');
      }
      const safeName = String(toolName || 'tool').replace(/[^a-zA-Z0-9._-]+/g, '_');
      const stamp = `${Date.now()}-${process.pid}`;
      const fileName = `${safeName}-${stamp}.json`;
      fullSnapshotFile = join(cacheDir, fileName);
      writeFileSync(fullSnapshotFile, JSON.stringify(payload, null, 2), 'utf8');
      fullSnapshotRelPath = relative(workspace, fullSnapshotFile).replaceAll('\\', '/');

      if (Array.isArray(result?.content)) {
        let imgIdx = 0;
        for (const item of result.content) {
          if (item?.type === 'image' && typeof item?.data === 'string' && item.data.length > 0) {
            const mimeType = String(item.mimeType || 'image/png');
            const ext = mimeType.includes('jpeg') || mimeType.includes('jpg')
              ? 'jpg'
              : (mimeType.includes('webp') ? 'webp' : 'png');
            const imgBuf = Buffer.from(item.data, 'base64');
            const imgName = `${safeName}-${stamp}-${imgIdx++}.${ext}`;
            const imgPath = join(cacheDir, imgName);
            writeFileSync(imgPath, imgBuf);
            imageFiles.push({
              file: imgPath,
              relPath: relative(workspace, imgPath).replaceAll('\\', '/'),
              mimeType,
              bytes: imgBuf.length,
            });
          }
        }
      }

      pruneCacheDir(cacheDir);
    } catch {
      fullSnapshotFile = null;
      fullSnapshotRelPath = null;
    }
  }

  const isSnapshotLike =
    toolName === 'qxqy_studio_get' ||
    toolName === 'qxqy_live_control' ||
    (payload && typeof payload === 'object' && ('serverLogic' in payload || 'assets' in payload || 'controlGuidChanges' in payload));

  const summary = isSnapshotLike ? summarizeStudioSnapshot(payload) : summarizeGenericPayload(payload);

  const compactPayload = {
    _truncated: true,
    tool: toolName,
    originalBytes,
    maxBytes,
    fullSnapshotFile,
    fullSnapshotRelPath,
    ...(imageFiles.length > 0 ? {
      imageFile: imageFiles[0].file,
      imageRelPath: imageFiles[0].relPath,
      imageFiles,
    } : {}),
    hint: imageFiles.length > 0
      ? '完整结果与截图图片已自动落盘以避免撑爆 MCP 单帧上限；可用 read_file 读取 fullSnapshotFile 或 imageFile。'
      : '完整结果已自动落盘以避免撑爆 MCP 单帧上限；可用 read_file 读取 fullSnapshotFile，或使用 qxqy_live_control 按需读取单个脚本/控件/摘要。',
    summary,
  };

  let compactJson = JSON.stringify(compactPayload);
  if (Buffer.byteLength(compactJson, 'utf8') * 2 > maxBytes) {
    compactPayload.summary = {
      version: summary?.version ?? null,
      archivePath: summary?.archivePath ?? null,
      scriptCount: summary?.scriptCount ?? null,
      controlGuidChangesCount: summary?.controlGuidChangesCount ?? null,
    };
    compactJson = JSON.stringify(compactPayload);
  }

  const outResult = {
    content: [{ type: 'text', text: compactJson }],
    structuredContent: compactPayload,
  };
  if (Buffer.byteLength(JSON.stringify(outResult), 'utf8') > maxBytes) {
    delete outResult.structuredContent;
  }
  return outResult;
}

/**
 * Serializes an outbound JSON-RPC message into a newline-delimited frame guaranteed not to exceed `hardMaxBytes`.
 */
export function serializeSafeRpcMessage(msg, hardMaxBytes = HARD_MAX_FRAME_BYTES) {
  const limit = Math.max(8192, Number(hardMaxBytes) || HARD_MAX_FRAME_BYTES);
  let json = JSON.stringify(msg);
  if (Buffer.byteLength(json, 'utf8') + 1 <= limit) {
    return json + '\n';
  }

  const cloned = JSON.parse(json);
  if (cloned?.error && typeof cloned.error === 'object') {
    const code = Number.isInteger(cloned.error.code) ? cloned.error.code : -32603;
    const rawMsg = String(cloned.error.message || 'RPC error');
    const notice = '...[TRUNCATED BY QXQY FRAME GUARD]';
    const msgBudget = Math.max(256, Math.floor((limit - 256) / 3));
    const truncatedErr = {
      jsonrpc: '2.0',
      id: msg?.id ?? null,
      error: {
        code,
        message: rawMsg.length > msgBudget ? rawMsg.slice(0, msgBudget) + notice : rawMsg,
      },
    };
    return JSON.stringify(truncatedErr) + '\n';
  }
  if (cloned?.result && typeof cloned.result === 'object') {
    if ('structuredContent' in cloned.result) {
      delete cloned.result.structuredContent;
    }
    json = JSON.stringify(cloned);
    if (Buffer.byteLength(json, 'utf8') + 1 <= limit) {
      return json + '\n';
    }

    if (Array.isArray(cloned.result.content) && cloned.result.content.length > 0) {
      const headBudget = Math.max(1024, Math.floor((limit - 512) / 3));
      const first = cloned.result.content[0];
      const rawText = typeof first?.text === 'string' ? first.text : JSON.stringify(first || '');
      const notice = `\n...[TRUNCATED BY QXQY FRAME GUARD: original frame exceeded ${limit} bytes]`;
      cloned.result.content = [{ type: 'text', text: rawText.slice(0, headBudget) + notice }];
      json = JSON.stringify(cloned);
      if (Buffer.byteLength(json, 'utf8') + 1 <= limit) {
        return json + '\n';
      }
    }
  }

  const fallback = {
    jsonrpc: '2.0',
    id: msg?.id ?? null,
    result: {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            _truncated: true,
            reason: `Response exceeded hard frame limit (${limit} bytes)`,
          }),
        },
      ],
    },
  };
  return JSON.stringify(fallback) + '\n';
}

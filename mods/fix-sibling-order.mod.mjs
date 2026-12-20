// SPDX-License-Identifier: GPL-3.0-or-later
// Mod: Fix inverted GetSiblingIndex / SetSiblingIndex in beyond-simulator-web and beyond-simulator-mcp
// so SetAsFirstSibling() (index 0) moves to back and SetAsLastSibling() (length - 1) moves to front,
// matching children.push() and the official Miliastra Wonderland client UI specification.

export default {
  id: 'fix-sibling-order',
  version: '1.0.0',
  type: 'backend',
  targetPackage: 'beyond-simulator-web',
  targetVersions: '>=1.0.0 <2.0.0',
  description: '修复 beyond-simulator-web / beyond-simulator-mcp 中 GetSiblingIndex / SetSiblingIndex 的索引反转缺陷，解决 SetAsFirstSibling 置顶导致背景遮挡全部界面问题。',

  match(targetUrl) {
    const normalized = String(targetUrl || '').replace(/\\/g, '/');
    return (
      normalized.endsWith('/beyond-simulator-web/dist/server.js') ||
      normalized.endsWith('/beyond-simulator-web/dist/worker.js') ||
      normalized.endsWith('/beyond-simulator-mcp/dist/index.js') ||
      normalized.endsWith('/beyond-simulator-mcp/dist/worker.js')
    );
  },

  apply(code) {
    if (code.includes('/*__qxqy_mod:fix-sibling-order__*/')) {
      return { applied: true, code, reason: 'already_applied' };
    }

    // Variant A: beyond-simulator-web/dist/server.js & beyond-simulator-mcp/dist/index.js
    const anchorA =
      'GetSiblingIndex(){if(!this._parent)return-1;let t=this._parent.children,i=t.indexOf(this);return i<0?-1:t.length-1-i}' +
      'SetSiblingIndex(t){if(!this._parent)return!1;let i=this._parent.children,n=i.indexOf(this);if(n<0)return!1;let r=i.length-1;if(!Number.isInteger(t)||t<0||t>r)return!1;let o=r-t;if(o===n)return!0;';

    // Variant B: beyond-simulator-web/dist/worker.js & beyond-simulator-mcp/dist/worker.js
    const anchorB =
      'GetSiblingIndex(){if(!this._parent)return-1;let t=this._parent.children,n=t.indexOf(this);return n<0?-1:t.length-1-n}' +
      'SetSiblingIndex(t){if(!this._parent)return!1;let n=this._parent.children,i=n.indexOf(this);if(i<0)return!1;let r=n.length-1;if(!Number.isInteger(t)||t<0||t>r)return!1;let o=r-t;if(o===i)return!0;';

    let out = code;
    if (out.includes(anchorA)) {
      const patchedA =
        'GetSiblingIndex(){if(!this._parent)return-1;let t=this._parent.children,i=t.indexOf(this);return i}' +
        'SetSiblingIndex(t){if(!this._parent)return!1;let i=this._parent.children,n=i.indexOf(this);if(n<0)return!1;let r=i.length-1;if(!Number.isInteger(t)||t<0||t>r)return!1;let o=t;if(o===n)return!0;';
      out = out.replace(anchorA, patchedA);
    } else if (out.includes(anchorB)) {
      const patchedB =
        'GetSiblingIndex(){if(!this._parent)return-1;let t=this._parent.children,n=t.indexOf(this);return n}' +
        'SetSiblingIndex(t){if(!this._parent)return!1;let n=this._parent.children,i=n.indexOf(this);if(i<0)return!1;let r=n.length-1;if(!Number.isInteger(t)||t<0||t>r)return!1;let o=t;if(o===i)return!0;';
      out = out.replace(anchorB, patchedB);
    } else {
      return { applied: false, code, reason: 'anchor_not_found' };
    }

    // Also propagate --import backend mod hook into worker_threads (server.js / mcp/index.js clear execArgv:[])
    out = out.replace(
      '{type:"module",execArgv:[],workerData:',
      '{type:"module",execArgv:process.execArgv.filter((a,i,arr)=>a.startsWith("--import")||(i>0&&arr[i-1]==="--import")),workerData:'
    );

    out = `${out}\n/*__qxqy_mod:fix-sibling-order__*/`;
    return { applied: true, code: out, reason: 'patched' };
  },

  matchAsset(reqPath) {
    return reqPath === '/play-renderer.js' || reqPath.endsWith('/play-renderer.js');
  },

  applyAsset(code) {
    if (code.includes('/*__qxqy_mod:fix-sibling-order-renderer__*/')) {
      return { applied: true, code, reason: 'already_applied' };
    }
    const re = /sortableChildren=!0,([a-zA-Z0-9_$]+)\.zIndex=-([a-zA-Z0-9_$]+)\(([a-zA-Z0-9_$]+)\.z\)/;
    if (!re.test(code)) {
      return { applied: false, code, reason: 'anchor_not_found' };
    }
    const out = `/*__qxqy_mod:fix-sibling-order-renderer__*/\n${code.replace(re, 'sortableChildren=!0,$1.zIndex=$2($3.z)')}`;
    return { applied: true, code: out, reason: 'patched' };
  },
};

// SPDX-License-Identifier: GPL-3.0-or-later
// Mod: Skip Radial90 fill clipping on non-mask built-in StaticReference primitives/shapes (100001..100200)
// in beyond-simulator-web's play-renderer.js to match official Miliastra client rendering.

export default {
  id: 'nonmask-primitive-radial90',
  version: '1.0.0',
  type: 'asset',
  targetPackage: 'beyond-simulator-web',
  targetVersions: '>=1.0.0 <2.0.0',
  description: '跳过非遮罩内置图形（100001..100200）的 Radial90 扇形裁切，修复非遮罩内置图元被误裁导致局部缺失的问题。',

  match(reqPath) {
    return reqPath === '/play-renderer.js' || reqPath.endsWith('/play-renderer.js');
  },

  apply(code) {
    if (code.includes('/*__qxqy_mod:nonmask-primitive-radial90__*/')) {
      return { applied: true, code, reason: 'already_applied' };
    }

    const anchorQw =
      'function Qw(i,e,t,r,n){let s=Rv(t,r,n);if(!s||!e.visible)return;';
    if (!code.includes(anchorQw)) {
      return { applied: false, code, reason: 'anchor_not_found' };
    }

    const patchedQw =
      'function Qw(i,e,t,r,n){if(!t.enableMask&&t.fillType==="Radial90"&&Xt(t.imageSource)==="StaticReference"&&t.imageId>=100001&&t.imageId<=100200)return;let s=Rv(t,r,n);if(!s||!e.visible)return;';

    let out = code.replace(anchorQw, patchedQw);
    out = `/*__qxqy_mod:nonmask-primitive-radial90__*/\n${out}`;
    return { applied: true, code: out, reason: 'patched' };
  },
};

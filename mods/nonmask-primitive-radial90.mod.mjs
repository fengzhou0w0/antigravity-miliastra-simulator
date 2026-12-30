// SPDX-License-Identifier: GPL-3.0-or-later
// Mod: Skip Radial90 fill clipping on non-mask built-in StaticReference primitives/shapes (100001..100200)
// in beyond-simulator-web's play-renderer.js to match official Miliastra client rendering.

export default {
  id: 'nonmask-primitive-radial90',
  version: '1.3.0',
  type: 'asset',
  targetPackage: 'beyond-simulator-web',
  targetVersions: '>=1.0.0 <2.0.0',
  description: '跳过非遮罩内置图形（100001..100200）的 Radial90 扇形裁切（兼容 1.0.x / 1.1.0 / 1.1.1 / 1.1.2），修复非遮罩内置图元被误裁导致局部缺失的问题。',

  match(reqPath) {
    return reqPath === '/play-renderer.js' || reqPath.endsWith('/play-renderer.js');
  },

  apply(code) {
    if (code.includes('/*__qxqy_mod:nonmask-primitive-radial90__*/')) {
      return { applied: true, code, reason: 'already_applied' };
    }

    const profiles = [
      // Profile 0: beyond-simulator-web 1.1.2 play-renderer.js
      {
        anchor: 'function CC(r,e,t,i,n){let o=XE(t,i,n);if(!o||!e.visible)return;',
        patched:
          'function CC(r,e,t,i,n){if(!t.enableMask&&t.fillType==="Radial90"&&sr(t.imageSource)==="StaticReference"&&t.imageId>=100001&&t.imageId<=100200)return;let o=XE(t,i,n);if(!o||!e.visible)return;',
      },
      // Profile 1: beyond-simulator-web 1.1.1 play-renderer.js
      {
        anchor: 'function Y3(r,e,t,i,n){let o=SE(t,i,n);if(!o||!e.visible)return;',
        patched:
          'function Y3(r,e,t,i,n){if(!t.enableMask&&t.fillType==="Radial90"&&mr(t.imageSource)==="StaticReference"&&t.imageId>=100001&&t.imageId<=100200)return;let o=SE(t,i,n);if(!o||!e.visible)return;',
      },
      // Profile 2: beyond-simulator-web 1.1.0 play-renderer.js
      {
        anchor: 'function y3(i,e,t,r,n){let o=Xv(t,r,n);if(!o||!e.visible)return;',
        patched:
          'function y3(i,e,t,r,n){if(!t.enableMask&&t.fillType==="Radial90"&&qt(t.imageSource)==="StaticReference"&&t.imageId>=100001&&t.imageId<=100200)return;let o=Xv(t,r,n);if(!o||!e.visible)return;',
      },
      // Profile 3: beyond-simulator-web 1.0.x play-renderer.js
      {
        anchor: 'function Qw(i,e,t,r,n){let s=Rv(t,r,n);if(!s||!e.visible)return;',
        patched:
          'function Qw(i,e,t,r,n){if(!t.enableMask&&t.fillType==="Radial90"&&Xt(t.imageSource)==="StaticReference"&&t.imageId>=100001&&t.imageId<=100200)return;let s=Rv(t,r,n);if(!s||!e.visible)return;',
      },
    ];

    const p = profiles.find(item => code.includes(item.anchor));
    if (!p) {
      return { applied: false, code, reason: 'anchor_not_found' };
    }

    let out = code.replace(p.anchor, () => p.patched);
    out = `/*__qxqy_mod:nonmask-primitive-radial90__*/\n${out}`;
    return { applied: true, code: out, reason: 'patched' };
  },
};

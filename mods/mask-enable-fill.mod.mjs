// SPDX-License-Identifier: GPL-3.0-or-later
// Mod: Fix enableMask + enableFill (Horizontal / Vertical / Radial90 / Radial180 / Radial360)
// in beyond-simulator-web's play-renderer.js without modifying upstream files on disk.

export default {
  id: 'mask-enable-fill',
  version: '1.0.0',
  type: 'asset',
  targetPackage: 'beyond-simulator-web',
  targetVersions: '>=1.0.0 <2.0.0',
  description: '在 play-renderer.js 的图片遮罩管线中透传并应用 enableFill / fillType / fillAmount 裁剪（修复 Radial90 等遮罩显示为完整轮廓的渲染缺陷）。',

  match(reqPath) {
    return reqPath === '/play-renderer.js' || reqPath.endsWith('/play-renderer.js');
  },

  apply(code) {
    if (code.includes('/*__qxqy_mod:mask-enable-fill__*/')) {
      return { applied: true, code, reason: 'already_applied' };
    }

    // 1. Anchor checks against beyond-simulator-web 1.0.x play-renderer.js
    const anchorJv = 'reverseMaskArea:i.reverseMaskArea===!0,softEdgeMode:s?"Percentage":"Pixel",featherX:n&&s?c(t,i.horizontalSoftRange):o/l.x,featherY:n&&s?c(r,i.verticalSoftRange):a/l.y}';
    const anchorZv = 'function Zv(i){return i.primitive==="rect"&&!(i.featherX>0||i.featherY>0)}';
    const anchorJfDraw = 'if(o.translate(1,1),o.fillStyle="#fff",i.width>0&&i.height>0)if(i.primitive==="sprite"&&t?.image){let l=El(t.meta,i.imageType)==="Stretch"?Xv(t.image,t.meta,i.width,i.height,e,1536,2):t.image;o.drawImage(l,0,0,r,n)}else o.translate(r/2,n/2),Yv(o,i.primitive,r,n);';
    const anchorXf = 'd=e.primitive&&e.primitive!=="rect"?jf(e,r,t):null;';

    if (
      !code.includes(anchorJv) ||
      !code.includes(anchorZv) ||
      !code.includes(anchorJfDraw) ||
      !code.includes(anchorXf)
    ) {
      return { applied: false, code, reason: 'anchor_not_found' };
    }

    // 2. Patch Jv(): forward enableFill & fill* properties into the mask descriptor
    const patchedJv =
      'reverseMaskArea:i.reverseMaskArea===!0,enableFill:i.enableFill===!0,fillType:i.fillType?.Name??i.fillType??null,fillHorizontalType:i.fillHorizontalType?.Name??i.fillHorizontalType??null,fillVerticalType:i.fillVerticalType?.Name??i.fillVerticalType??null,fillRadial90Type:i.fillRadial90Type?.Name??i.fillRadial90Type??null,fillRadialType:i.fillRadialType?.Name??i.fillRadialType??null,fillAmount:i.fillAmount,softEdgeMode:s?"Percentage":"Pixel",featherX:n&&s?c(t,i.horizontalSoftRange):o/l.x,featherY:n&&s?c(r,i.verticalSoftRange):a/l.y}';

    // 3. Patch Zv(): do not fast-path as unclipped rect when enableFill is active
    const patchedZv =
      'function Zv(i){return i.primitive==="rect"&&!i.enableFill&&!(i.featherX>0||i.featherY>0)}';

    // 4. Patch jf(): apply Rv(i, r, n) fill clipping before drawing sprite or primitive (including rect)
    const patchedJfDraw = [
      'if(o.translate(1,1),o.fillStyle="#fff",i.width>0&&i.height>0){',
      'let __f=i.enableFill===!0?Rv(i,r,n):null;',
      'if(__f?.kind!=="empty"){',
      'o.save();',
      'if(__f){',
      'o.translate(r/2,n/2);o.beginPath();',
      'if(__f.kind==="rect")o.rect(__f.x,__f.y,__f.width,__f.height);',
      'else if(__f.kind==="polygon"&&__f.points?.length>=6){o.moveTo(__f.points[0],__f.points[1]);for(let __k=2;__k<__f.points.length;__k+=2)o.lineTo(__f.points[__k],__f.points[__k+1]);o.closePath()}',
      'o.clip();o.translate(-r/2,-n/2);',
      '}',
      'if(i.primitive==="sprite"&&t?.image){let l=El(t.meta,i.imageType)==="Stretch"?Xv(t.image,t.meta,i.width,i.height,e,1536,2):t.image;o.drawImage(l,0,0,r,n)}',
      'else if(i.primitive==="rect"){o.fillRect(0,0,r,n)}',
      'else{o.translate(r/2,n/2),Yv(o,i.primitive,r,n)}',
      'o.restore();',
      '}}',
    ].join('');

    // 5. Patch Xf(): invoke jf() whenever enableFill is enabled even if primitive === "rect"
    const patchedXf =
      'd=(e.primitive&&e.primitive!=="rect")||e.enableFill===!0?jf(e,r,t):null;';

    let out = code
      .replace(anchorJv, patchedJv)
      .replace(anchorZv, patchedZv)
      .replace(anchorJfDraw, patchedJfDraw)
      .replace(anchorXf, patchedXf);

    out = `/*__qxqy_mod:mask-enable-fill__*/\n${out}`;
    return { applied: true, code: out, reason: 'patched' };
  },
};

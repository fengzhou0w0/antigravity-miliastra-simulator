// SPDX-License-Identifier: GPL-3.0-or-later
// Mod: Fix enableMask + enableFill (Horizontal / Vertical / Radial90 / Radial180 / Radial360)
// in beyond-simulator-web's play-renderer.js without modifying upstream files on disk.

export default {
  id: 'mask-enable-fill',
  version: '1.1.0',
  type: 'asset',
  targetPackage: 'beyond-simulator-web',
  targetVersions: '>=1.0.0 <2.0.0',
  description: '在 play-renderer.js 的图片遮罩管线（tw/Jv/Zv/Qv/ew/jf/Xf）中补回并应用 fillType / fillAmount 裁剪（修复 Radial90 等遮罩显示为完整轮廓的渲染缺陷）。',

  match(reqPath) {
    return reqPath === '/play-renderer.js' || reqPath.endsWith('/play-renderer.js');
  },

  apply(code) {
    if (code.includes('/*__qxqy_mod:mask-enable-fill__*/')) {
      return { applied: true, code, reason: 'already_applied' };
    }

    // 1. Anchor checks against beyond-simulator-web 1.0.x play-renderer.js
    const anchorTwHead = 'function tw(i){let e=[],t=0,r=(n,s=null)=>{';
    const anchorTwMask = 'if(o.mask){let d=o.mask,u=Kv(d.matrix);e.push({id:c,parent:s,z:l,group:!1,kind:"image",primitive:d.primitive||"rect",imageColor:0,imageId:d.imageId,imageSource:d.imageSource,imageType:d.imageType,reverseMaskArea:d.reverseMaskArea,';
    const anchorJv = 'reverseMaskArea:i.reverseMaskArea===!0,softEdgeMode:s?"Percentage":"Pixel",featherX:n&&s?c(t,i.horizontalSoftRange):o/l.x,featherY:n&&s?c(r,i.verticalSoftRange):a/l.y}';
    const anchorZv = 'function Zv(i){return i.primitive==="rect"&&!(i.featherX>0||i.featherY>0)}';
    const anchorQv = 'let s=t.primitive&&t.primitive!=="rect"?qv(i,e,t,r):qo(t.width/2-Math.abs(i),t.featherX,t.softEdgeMode)*qo(t.height/2-Math.abs(e),t.featherY,t.softEdgeMode);';
    const anchorEw = 'function ew(i,e,t){let r=i.primitive&&i.primitive!=="rect"?jf(i,e,t):null;return(n,s)=>Qv(n,s,i,r)}';
    const anchorJfDraw = 'if(o.translate(1,1),o.fillStyle="#fff",i.width>0&&i.height>0)if(i.primitive==="sprite"&&t?.image){let l=El(t.meta,i.imageType)==="Stretch"?Xv(t.image,t.meta,i.width,i.height,e,1536,2):t.image;o.drawImage(l,0,0,r,n)}else o.translate(r/2,n/2),Yv(o,i.primitive,r,n);';
    const anchorXf = 'd=e.primitive&&e.primitive!=="rect"?jf(e,r,t):null;';

    if (
      !code.includes(anchorTwHead) ||
      !code.includes(anchorTwMask) ||
      !code.includes(anchorJv) ||
      !code.includes(anchorZv) ||
      !code.includes(anchorQv) ||
      !code.includes(anchorEw) ||
      !code.includes(anchorJfDraw) ||
      !code.includes(anchorXf)
    ) {
      return { applied: false, code, reason: 'anchor_not_found' };
    }

    // 2. Patch tw(): preserve fill* properties on synthetic mask nodes by joining mask.id with flat nodes
    const patchedTwHead =
      'function tw(i){let e=[],t=0,__fillById=new Map((i||[]).filter(x=>x&&x.id!=null&&x.fillType&&x.fillType!=="Unused").map(x=>[x.id,x])),r=(n,s=null)=>{';
    const patchedTwMask =
      'if(o.mask){let d=o.mask,u=Kv(d.matrix),__fm=__fillById.get(d.id);e.push({id:c,parent:s,z:l,group:!1,kind:"image",primitive:d.primitive||"rect",imageColor:0,imageId:d.imageId,imageSource:d.imageSource,imageType:d.imageType,reverseMaskArea:d.reverseMaskArea,...(d.fillType||__fm?.fillType?{fillType:d.fillType??__fm.fillType,fillHorizontalType:d.fillHorizontalType??__fm.fillHorizontalType,fillVerticalType:d.fillVerticalType??__fm.fillVerticalType,fillRadial90Type:d.fillRadial90Type??__fm.fillRadial90Type,fillRadialType:d.fillRadialType??__fm.fillRadialType,fillAmount:d.fillAmount??__fm.fillAmount}:{}),';

    // 3. Patch Jv(): forward fill* properties into the mask descriptor (worker.js omits enableFill and encodes active fill via fillType)
    const patchedJv =
      'reverseMaskArea:i.reverseMaskArea===!0,fillType:i.fillType?.Name??i.fillType??null,fillHorizontalType:i.fillHorizontalType?.Name??i.fillHorizontalType??null,fillVerticalType:i.fillVerticalType?.Name??i.fillVerticalType??null,fillRadial90Type:i.fillRadial90Type?.Name??i.fillRadial90Type??null,fillRadialType:i.fillRadialType?.Name??i.fillRadialType??null,fillAmount:i.fillAmount,softEdgeMode:s?"Percentage":"Pixel",featherX:n&&s?c(t,i.horizontalSoftRange):o/l.x,featherY:n&&s?c(r,i.verticalSoftRange):a/l.y}';

    // 4. Patch Zv(): do not fast-path as unclipped rect when Rv() produces a fill clip
    const patchedZv =
      'function Zv(i){return i.primitive==="rect"&&!(i.featherX>0||i.featherY>0)&&!Rv(i,i.width,i.height)}';

    // 5. Patch Qv() and ew(): sample rasterized mask when Rv() produces a fill clip even if primitive === "rect"
    const patchedQv =
      'let s=(t.primitive&&t.primitive!=="rect")||Rv(t,t.width,t.height)?qv(i,e,t,r):qo(t.width/2-Math.abs(i),t.featherX,t.softEdgeMode)*qo(t.height/2-Math.abs(e),t.featherY,t.softEdgeMode);';
    const patchedEw =
      'function ew(i,e,t){let r=(i.primitive&&i.primitive!=="rect")||Rv(i,i.width,i.height)?jf(i,e,t):null;return(n,s)=>Qv(n,s,i,r)}';

    // 6. Patch jf(): apply Rv(i, r, n) fill clipping before drawing sprite or primitive (including rect)
    const patchedJfDraw = [
      'if(o.translate(1,1),o.fillStyle="#fff",i.width>0&&i.height>0){',
      'let __f=Rv(i,r,n);',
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

    // 7. Patch Xf(): invoke jf() whenever Rv() produces a fill clip even if primitive === "rect"
    const patchedXf =
      'd=(e.primitive&&e.primitive!=="rect")||Rv(e,e.width,e.height)?jf(e,r,t):null;';

    let out = code
      .replace(anchorTwHead, patchedTwHead)
      .replace(anchorTwMask, patchedTwMask)
      .replace(anchorJv, patchedJv)
      .replace(anchorZv, patchedZv)
      .replace(anchorQv, patchedQv)
      .replace(anchorEw, patchedEw)
      .replace(anchorJfDraw, patchedJfDraw)
      .replace(anchorXf, patchedXf);

    out = `/*__qxqy_mod:mask-enable-fill__*/\n${out}`;
    return { applied: true, code: out, reason: 'patched' };
  },
};

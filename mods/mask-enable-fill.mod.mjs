// SPDX-License-Identifier: GPL-3.0-or-later
// Mod: Fix enableMask + enableFill (Horizontal / Vertical / Radial90 / Radial180 / Radial360)
// in beyond-simulator-web's play-renderer.js without modifying upstream files on disk.

export default {
  id: 'mask-enable-fill',
  version: '1.4.0',
  type: 'asset',
  targetPackage: 'beyond-simulator-web',
  targetVersions: '>=1.0.0 <2.0.0',
  description: '在 play-renderer.js 的图片遮罩管线中补回并应用 fillType / fillAmount 裁剪（兼容 1.0.x / 1.1.0 / 1.1.1 / 1.1.2，修复 Radial90 等遮罩显示为完整轮廓的渲染缺陷）。',

  match(reqPath) {
    return reqPath === '/play-renderer.js' || reqPath.endsWith('/play-renderer.js');
  },

  apply(code) {
    if (code.includes('/*__qxqy_mod:mask-enable-fill__*/')) {
      return { applied: true, code, reason: 'already_applied' };
    }

    const profiles = [
      // Profile 0: beyond-simulator-web 1.1.2 play-renderer.js
      {
        twHead: 'function x3(r){let e=[],t=0,i=(n,o=null)=>{',
        twMask: 'if(s.mask){let d=s.mask,u=p3(d.matrix);e.push({id:c,parent:o,z:l,group:!1,kind:"image",primitive:d.primitive||"rect",imageColor:0,imageId:d.imageId,imageSource:d.imageSource,imageType:d.imageType,reverseMaskArea:d.reverseMaskArea,',
        jv: 'reverseMaskArea:r.reverseMaskArea===!0,softEdgeMode:o?"Percentage":"Pixel",featherX:n&&o?c(t,r.horizontalSoftRange):s/l.x,featherY:n&&o?c(i,r.verticalSoftRange):a/l.y}',
        zv: 'function g3(r){return r.primitive==="rect"&&!(r.featherX>0||r.featherY>0)}',
        qv: 'let o=t.primitive&&t.primitive!=="rect"?h3(r,e,t,i):Yc(t.width/2-Math.abs(r),t.featherX,t.softEdgeMode)*Yc(t.height/2-Math.abs(e),t.featherY,t.softEdgeMode);',
        ew: 'function y3(r,e,t){let i=r.primitive&&r.primitive!=="rect"?Mg(r,e,t):null;return(n,o)=>b3(n,o,r,i)}',
        jfDraw: 'if(s.translate(1,1),s.fillStyle="#fff",r.width>0&&r.height>0)if(r.primitive==="sprite"&&t?.image){let l=Wi(t.meta,r.imageType)==="Stretch"?u3(t.image,t.meta,r.width,r.height,e,1536,2):t.image;s.drawImage(l,0,0,i,n)}else s.translate(i/2,n/2),f3(s,r.primitive,i,n);',
        xf: 'd=e.primitive&&e.primitive!=="rect"?Mg(e,i,t):null;',
        patchedTwHead: 'function x3(r){let e=[],t=0,__fillById=new Map((r||[]).filter(x=>x&&x.id!=null&&x.fillType&&x.fillType!=="Unused").map(x=>[x.id,x])),i=(n,o=null)=>{',
        patchedTwMask: 'if(s.mask){let d=s.mask,u=p3(d.matrix),__fm=__fillById.get(d.id);e.push({id:c,parent:o,z:l,group:!1,kind:"image",primitive:d.primitive||"rect",imageColor:0,imageId:d.imageId,imageSource:d.imageSource,imageType:d.imageType,reverseMaskArea:d.reverseMaskArea,...(d.fillType||__fm?.fillType?{fillType:d.fillType??__fm.fillType,fillHorizontalType:d.fillHorizontalType??__fm.fillHorizontalType,fillVerticalType:d.fillVerticalType??__fm.fillVerticalType,fillRadial90Type:d.fillRadial90Type??__fm.fillRadial90Type,fillRadialType:d.fillRadialType??__fm.fillRadialType,fillAmount:d.fillAmount??__fm.fillAmount}:{}),',
        patchedJv: 'reverseMaskArea:r.reverseMaskArea===!0,fillType:r.fillType?.Name??r.fillType??null,fillHorizontalType:r.fillHorizontalType?.Name??r.fillHorizontalType??null,fillVerticalType:r.fillVerticalType?.Name??r.fillVerticalType??null,fillRadial90Type:r.fillRadial90Type?.Name??r.fillRadial90Type??null,fillRadialType:r.fillRadialType?.Name??r.fillRadialType??null,fillAmount:r.fillAmount,softEdgeMode:o?"Percentage":"Pixel",featherX:n&&o?c(t,r.horizontalSoftRange):s/l.x,featherY:n&&o?c(i,r.verticalSoftRange):a/l.y}',
        patchedZv: 'function g3(r){return r.primitive==="rect"&&!(r.featherX>0||r.featherY>0)&&!XE(r,r.width,r.height)}',
        patchedQv: 'let o=(t.primitive&&t.primitive!=="rect")||XE(t,t.width,t.height)?h3(r,e,t,i):Yc(t.width/2-Math.abs(r),t.featherX,t.softEdgeMode)*Yc(t.height/2-Math.abs(e),t.featherY,t.softEdgeMode);',
        patchedEw: 'function y3(r,e,t){let i=(r.primitive&&r.primitive!=="rect")||XE(r,r.width,r.height)?Mg(r,e,t):null;return(n,o)=>b3(n,o,r,i)}',
        patchedJfDraw: [
          'if(s.translate(1,1),s.fillStyle="#fff",r.width>0&&r.height>0){',
          'let __f=XE(r,i,n);',
          'if(__f?.kind!=="empty"){',
          's.save();',
          'if(__f){',
          's.translate(i/2,n/2);s.beginPath();',
          'if(__f.kind==="rect")s.rect(__f.x,__f.y,__f.width,__f.height);',
          'else if(__f.kind==="polygon"&&__f.points?.length>=6){s.moveTo(__f.points[0],__f.points[1]);for(let __k=2;__k<__f.points.length;__k+=2)s.lineTo(__f.points[__k],__f.points[__k+1]);s.closePath()}',
          's.clip();s.translate(-i/2,-n/2);',
          '}',
          'if(r.primitive==="sprite"&&t?.image){let l=Wi(t.meta,r.imageType)==="Stretch"?u3(t.image,t.meta,r.width,r.height,e,1536,2):t.image;s.drawImage(l,0,0,i,n)}',
          'else if(r.primitive==="rect"){s.fillRect(0,0,i,n)}',
          'else{s.translate(i/2,n/2),f3(s,r.primitive,i,n)}',
          's.restore();',
          '}}',
        ].join(''),
        patchedXf: 'd=(e.primitive&&e.primitive!=="rect")||XE(e,e.width,e.height)?Mg(e,i,t):null;',
      },
      // Profile 1: beyond-simulator-web 1.1.1 play-renderer.js
      {
        twHead: 'function jE(r){let e=[],t=0,i=(n,o=null)=>{',
        twMask: 'if(s.mask){let d=s.mask,u=VE(d.matrix);e.push({id:c,parent:o,z:l,group:!1,kind:"image",primitive:d.primitive||"rect",imageColor:0,imageId:d.imageId,imageSource:d.imageSource,imageType:d.imageType,reverseMaskArea:d.reverseMaskArea,',
        jv: 'reverseMaskArea:r.reverseMaskArea===!0,softEdgeMode:o?"Percentage":"Pixel",featherX:n&&o?c(t,r.horizontalSoftRange):s/l.x,featherY:n&&o?c(i,r.verticalSoftRange):a/l.y}',
        zv: 'function $E(r){return r.primitive==="rect"&&!(r.featherX>0||r.featherY>0)}',
        qv: 'let o=t.primitive&&t.primitive!=="rect"?GE(r,e,t,i):Nc(t.width/2-Math.abs(r),t.featherX,t.softEdgeMode)*Nc(t.height/2-Math.abs(e),t.featherY,t.softEdgeMode);',
        ew: 'function HE(r,e,t){let i=r.primitive&&r.primitive!=="rect"?lg(r,e,t):null;return(n,o)=>WE(n,o,r,i)}',
        jfDraw: 'if(s.translate(1,1),s.fillStyle="#fff",r.width>0&&r.height>0)if(r.primitive==="sprite"&&t?.image){let l=Lc(t.meta,r.imageType)==="Stretch"?LE(t.image,t.meta,r.width,r.height,e,1536,2):t.image;s.drawImage(l,0,0,i,n)}else s.translate(i/2,n/2),NE(s,r.primitive,i,n);',
        xf: 'i=r.primitive&&r.primitive!=="rect"?lg(r,e,t):null;',
        patchedTwHead: 'function jE(r){let e=[],t=0,__fillById=new Map((r||[]).filter(x=>x&&x.id!=null&&x.fillType&&x.fillType!=="Unused").map(x=>[x.id,x])),i=(n,o=null)=>{',
        patchedTwMask: 'if(s.mask){let d=s.mask,u=VE(d.matrix),__fm=__fillById.get(d.id);e.push({id:c,parent:o,z:l,group:!1,kind:"image",primitive:d.primitive||"rect",imageColor:0,imageId:d.imageId,imageSource:d.imageSource,imageType:d.imageType,reverseMaskArea:d.reverseMaskArea,...(d.fillType||__fm?.fillType?{fillType:d.fillType??__fm.fillType,fillHorizontalType:d.fillHorizontalType??__fm.fillHorizontalType,fillVerticalType:d.fillVerticalType??__fm.fillVerticalType,fillRadial90Type:d.fillRadial90Type??__fm.fillRadial90Type,fillRadialType:d.fillRadialType??__fm.fillRadialType,fillAmount:d.fillAmount??__fm.fillAmount}:{}),',
        patchedJv: 'reverseMaskArea:r.reverseMaskArea===!0,fillType:r.fillType?.Name??r.fillType??null,fillHorizontalType:r.fillHorizontalType?.Name??r.fillHorizontalType??null,fillVerticalType:r.fillVerticalType?.Name??r.fillVerticalType??null,fillRadial90Type:r.fillRadial90Type?.Name??r.fillRadial90Type??null,fillRadialType:r.fillRadialType?.Name??r.fillRadialType??null,fillAmount:r.fillAmount,softEdgeMode:o?"Percentage":"Pixel",featherX:n&&o?c(t,r.horizontalSoftRange):s/l.x,featherY:n&&o?c(i,r.verticalSoftRange):a/l.y}',
        patchedZv: 'function $E(r){return r.primitive==="rect"&&!(r.featherX>0||r.featherY>0)&&!SE(r,r.width,r.height)}',
        patchedQv: 'let o=(t.primitive&&t.primitive!=="rect")||SE(t,t.width,t.height)?GE(r,e,t,i):Nc(t.width/2-Math.abs(r),t.featherX,t.softEdgeMode)*Nc(t.height/2-Math.abs(e),t.featherY,t.softEdgeMode);',
        patchedEw: 'function HE(r,e,t){let i=(r.primitive&&r.primitive!=="rect")||SE(r,r.width,r.height)?lg(r,e,t):null;return(n,o)=>WE(n,o,r,i)}',
        patchedJfDraw: [
          'if(s.translate(1,1),s.fillStyle="#fff",r.width>0&&r.height>0){',
          'let __f=SE(r,i,n);',
          'if(__f?.kind!=="empty"){',
          's.save();',
          'if(__f){',
          's.translate(i/2,n/2);s.beginPath();',
          'if(__f.kind==="rect")s.rect(__f.x,__f.y,__f.width,__f.height);',
          'else if(__f.kind==="polygon"&&__f.points?.length>=6){s.moveTo(__f.points[0],__f.points[1]);for(let __k=2;__k<__f.points.length;__k+=2)s.lineTo(__f.points[__k],__f.points[__k+1]);s.closePath()}',
          's.clip();s.translate(-i/2,-n/2);',
          '}',
          'if(r.primitive==="sprite"&&t?.image){let l=Lc(t.meta,r.imageType)==="Stretch"?LE(t.image,t.meta,r.width,r.height,e,1536,2):t.image;s.drawImage(l,0,0,i,n)}',
          'else if(r.primitive==="rect"){s.fillRect(0,0,i,n)}',
          'else{s.translate(i/2,n/2),NE(s,r.primitive,i,n)}',
          's.restore();',
          '}}',
        ].join(''),
        patchedXf: 'i=(r.primitive&&r.primitive!=="rect")||SE(r,r.width,r.height)?lg(r,e,t):null;',
      },
      // Profile 2: beyond-simulator-web 1.1.0 play-renderer.js
      {
        twHead: 'function gw(i){let e=[],t=0,r=(n,o=null)=>{',
        twMask: 'if(s.mask){let d=s.mask,u=uw(d.matrix);e.push({id:c,parent:o,z:l,group:!1,kind:"image",primitive:d.primitive||"rect",imageColor:0,imageId:d.imageId,imageSource:d.imageSource,imageType:d.imageType,reverseMaskArea:d.reverseMaskArea,',
        jv: 'reverseMaskArea:i.reverseMaskArea===!0,softEdgeMode:o?"Percentage":"Pixel",featherX:n&&o?c(t,i.horizontalSoftRange):s/l.x,featherY:n&&o?c(r,i.verticalSoftRange):a/l.y}',
        zv: 'function fw(i){return i.primitive==="rect"&&!(i.featherX>0||i.featherY>0)}',
        qv: 'let o=t.primitive&&t.primitive!=="rect"?dw(i,e,t,r):Js(t.width/2-Math.abs(i),t.featherX,t.softEdgeMode)*Js(t.height/2-Math.abs(e),t.featherY,t.softEdgeMode);',
        ew: 'function mw(i,e,t){let r=i.primitive&&i.primitive!=="rect"?Zf(i,e,t):null;return(n,o)=>pw(n,o,i,r)}',
        jfDraw: 'if(s.translate(1,1),s.fillStyle="#fff",i.width>0&&i.height>0)if(i.primitive==="sprite"&&t?.image){let l=Al(t.meta,i.imageType)==="Stretch"?cw(t.image,t.meta,i.width,i.height,e,1536,2):t.image;s.drawImage(l,0,0,r,n)}else s.translate(r/2,n/2),lw(s,i.primitive,r,n);',
        xf: 'd=e.primitive&&e.primitive!=="rect"?Zf(e,r,t):null;',
        patchedTwHead: 'function gw(i){let e=[],t=0,__fillById=new Map((i||[]).filter(x=>x&&x.id!=null&&x.fillType&&x.fillType!=="Unused").map(x=>[x.id,x])),r=(n,o=null)=>{',
        patchedTwMask: 'if(s.mask){let d=s.mask,u=uw(d.matrix),__fm=__fillById.get(d.id);e.push({id:c,parent:o,z:l,group:!1,kind:"image",primitive:d.primitive||"rect",imageColor:0,imageId:d.imageId,imageSource:d.imageSource,imageType:d.imageType,reverseMaskArea:d.reverseMaskArea,...(d.fillType||__fm?.fillType?{fillType:d.fillType??__fm.fillType,fillHorizontalType:d.fillHorizontalType??__fm.fillHorizontalType,fillVerticalType:d.fillVerticalType??__fm.fillVerticalType,fillRadial90Type:d.fillRadial90Type??__fm.fillRadial90Type,fillRadialType:d.fillRadialType??__fm.fillRadialType,fillAmount:d.fillAmount??__fm.fillAmount}:{}),',
        patchedJv: 'reverseMaskArea:i.reverseMaskArea===!0,fillType:i.fillType?.Name??i.fillType??null,fillHorizontalType:i.fillHorizontalType?.Name??i.fillHorizontalType??null,fillVerticalType:i.fillVerticalType?.Name??i.fillVerticalType??null,fillRadial90Type:i.fillRadial90Type?.Name??i.fillRadial90Type??null,fillRadialType:i.fillRadialType?.Name??i.fillRadialType??null,fillAmount:i.fillAmount,softEdgeMode:o?"Percentage":"Pixel",featherX:n&&o?c(t,i.horizontalSoftRange):s/l.x,featherY:n&&o?c(r,i.verticalSoftRange):a/l.y}',
        patchedZv: 'function fw(i){return i.primitive==="rect"&&!(i.featherX>0||i.featherY>0)&&!Xv(i,i.width,i.height)}',
        patchedQv: 'let o=(t.primitive&&t.primitive!=="rect")||Xv(t,t.width,t.height)?dw(i,e,t,r):Js(t.width/2-Math.abs(i),t.featherX,t.softEdgeMode)*Js(t.height/2-Math.abs(e),t.featherY,t.softEdgeMode);',
        patchedEw: 'function mw(i,e,t){let r=(i.primitive&&i.primitive!=="rect")||Xv(i,i.width,i.height)?Zf(i,e,t):null;return(n,o)=>pw(n,o,i,r)}',
        patchedJfDraw: [
          'if(s.translate(1,1),s.fillStyle="#fff",i.width>0&&i.height>0){',
          'let __f=Xv(i,r,n);',
          'if(__f?.kind!=="empty"){',
          's.save();',
          'if(__f){',
          's.translate(r/2,n/2);s.beginPath();',
          'if(__f.kind==="rect")s.rect(__f.x,__f.y,__f.width,__f.height);',
          'else if(__f.kind==="polygon"&&__f.points?.length>=6){s.moveTo(__f.points[0],__f.points[1]);for(let __k=2;__k<__f.points.length;__k+=2)s.lineTo(__f.points[__k],__f.points[__k+1]);s.closePath()}',
          's.clip();s.translate(-r/2,-n/2);',
          '}',
          'if(i.primitive==="sprite"&&t?.image){let l=Al(t.meta,i.imageType)==="Stretch"?cw(t.image,t.meta,i.width,i.height,e,1536,2):t.image;s.drawImage(l,0,0,r,n)}',
          'else if(i.primitive==="rect"){s.fillRect(0,0,r,n)}',
          'else{s.translate(r/2,n/2),lw(s,i.primitive,r,n)}',
          's.restore();',
          '}}',
        ].join(''),
        patchedXf: 'd=(e.primitive&&e.primitive!=="rect")||Xv(e,e.width,e.height)?Zf(e,r,t):null;',
      },
      // Profile 3: beyond-simulator-web 1.0.x play-renderer.js
      {
        twHead: 'function tw(i){let e=[],t=0,r=(n,s=null)=>{',
        twMask: 'if(o.mask){let d=o.mask,u=Kv(d.matrix);e.push({id:c,parent:s,z:l,group:!1,kind:"image",primitive:d.primitive||"rect",imageColor:0,imageId:d.imageId,imageSource:d.imageSource,imageType:d.imageType,reverseMaskArea:d.reverseMaskArea,',
        jv: 'reverseMaskArea:i.reverseMaskArea===!0,softEdgeMode:s?"Percentage":"Pixel",featherX:n&&s?c(t,i.horizontalSoftRange):o/l.x,featherY:n&&s?c(r,i.verticalSoftRange):a/l.y}',
        zv: 'function Zv(i){return i.primitive==="rect"&&!(i.featherX>0||i.featherY>0)}',
        qv: 'let s=t.primitive&&t.primitive!=="rect"?qv(i,e,t,r):qo(t.width/2-Math.abs(i),t.featherX,t.softEdgeMode)*qo(t.height/2-Math.abs(e),t.featherY,t.softEdgeMode);',
        ew: 'function ew(i,e,t){let r=i.primitive&&i.primitive!=="rect"?jf(i,e,t):null;return(n,s)=>Qv(n,s,i,r)}',
        jfDraw: 'if(o.translate(1,1),o.fillStyle="#fff",i.width>0&&i.height>0)if(i.primitive==="sprite"&&t?.image){let l=El(t.meta,i.imageType)==="Stretch"?Xv(t.image,t.meta,i.width,i.height,e,1536,2):t.image;o.drawImage(l,0,0,r,n)}else o.translate(r/2,n/2),Yv(o,i.primitive,r,n);',
        xf: 'd=e.primitive&&e.primitive!=="rect"?jf(e,r,t):null;',
        patchedTwHead: 'function tw(i){let e=[],t=0,__fillById=new Map((i||[]).filter(x=>x&&x.id!=null&&x.fillType&&x.fillType!=="Unused").map(x=>[x.id,x])),r=(n,s=null)=>{',
        patchedTwMask: 'if(o.mask){let d=o.mask,u=Kv(d.matrix),__fm=__fillById.get(d.id);e.push({id:c,parent:s,z:l,group:!1,kind:"image",primitive:d.primitive||"rect",imageColor:0,imageId:d.imageId,imageSource:d.imageSource,imageType:d.imageType,reverseMaskArea:d.reverseMaskArea,...(d.fillType||__fm?.fillType?{fillType:d.fillType??__fm.fillType,fillHorizontalType:d.fillHorizontalType??__fm.fillHorizontalType,fillVerticalType:d.fillVerticalType??__fm.fillVerticalType,fillRadial90Type:d.fillRadial90Type??__fm.fillRadial90Type,fillRadialType:d.fillRadialType??__fm.fillRadialType,fillAmount:d.fillAmount??__fm.fillAmount}:{}),',
        patchedJv: 'reverseMaskArea:i.reverseMaskArea===!0,fillType:i.fillType?.Name??i.fillType??null,fillHorizontalType:i.fillHorizontalType?.Name??i.fillHorizontalType??null,fillVerticalType:i.fillVerticalType?.Name??i.fillVerticalType??null,fillRadial90Type:i.fillRadial90Type?.Name??i.fillRadial90Type??null,fillRadialType:i.fillRadialType?.Name??i.fillRadialType??null,fillAmount:i.fillAmount,softEdgeMode:s?"Percentage":"Pixel",featherX:n&&s?c(t,i.horizontalSoftRange):o/l.x,featherY:n&&s?c(r,i.verticalSoftRange):a/l.y}',
        patchedZv: 'function Zv(i){return i.primitive==="rect"&&!(i.featherX>0||i.featherY>0)&&!Rv(i,i.width,i.height)}',
        patchedQv: 'let s=(t.primitive&&t.primitive!=="rect")||Rv(t,t.width,t.height)?qv(i,e,t,r):qo(t.width/2-Math.abs(i),t.featherX,t.softEdgeMode)*qo(t.height/2-Math.abs(e),t.featherY,t.softEdgeMode);',
        patchedEw: 'function ew(i,e,t){let r=(i.primitive&&i.primitive!=="rect")||Rv(i,i.width,i.height)?jf(i,e,t):null;return(n,s)=>Qv(n,s,i,r)}',
        patchedJfDraw: [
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
        ].join(''),
        patchedXf: 'd=(e.primitive&&e.primitive!=="rect")||Rv(e,e.width,e.height)?jf(e,r,t):null;',
      },
    ];

    const p = profiles.find(
      item =>
        code.includes(item.twHead) &&
        code.includes(item.twMask) &&
        code.includes(item.jv) &&
        code.includes(item.zv) &&
        code.includes(item.qv) &&
        code.includes(item.ew) &&
        code.includes(item.jfDraw) &&
        code.includes(item.xf)
    );

    if (!p) {
      return { applied: false, code, reason: 'anchor_not_found' };
    }

    let out = code
      .replace(p.twHead, () => p.patchedTwHead)
      .replace(p.twMask, () => p.patchedTwMask)
      .replace(p.jv, () => p.patchedJv)
      .replace(p.zv, () => p.patchedZv)
      .replace(p.qv, () => p.patchedQv)
      .replace(p.ew, () => p.patchedEw)
      .replace(p.jfDraw, () => p.patchedJfDraw)
      .replace(p.xf, () => p.patchedXf);

    out = `/*__qxqy_mod:mask-enable-fill__*/\n${out}`;
    return { applied: true, code: out, reason: 'patched' };
  },
};

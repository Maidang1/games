// 程序化贴图：球的号码 / 花色、台呢、木纹。全部用 Canvas 现场生成，不依赖任何图片资源。

import * as THREE from 'three';

const BALL_COLORS = {
  1: '#f2c21a', // 黄
  2: '#1d4ed8', // 蓝
  3: '#dc2626', // 红
  4: '#6d28d9', // 紫
  5: '#f97316', // 橙
  6: '#15803d', // 绿
  7: '#7f1d1d', // 棕红
  8: '#141414', // 黑
};

const colorOf = (n) => BALL_COLORS[n > 8 ? n - 8 : n];

function hexToRgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

// 母球上的 6 个小红点（“ measles ”训练球）：让滚动与自旋一眼可见
const CUE_DOTS = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];
const DOT_COS = Math.cos(0.105);
const DISC_R = 0.44; // 号码圆的角半径（弧度）
const DISC_COS = Math.cos(DISC_R);

/**
 * 球的等距柱状投影贴图。球面坐标与 THREE.SphereGeometry 一致：
 *   x = -cos(φ)·cos(lat)，y = sin(lat)，z = sin(φ)·cos(lat)，φ = u·2π
 */
export function makeBallTexture(number) {
  const W = 512;
  const H = 256;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(W, H);
  const d = img.data;

  const base = number === 0 ? [247, 244, 234] : hexToRgb(colorOf(number));
  const white = [250, 248, 242];
  const stripe = number >= 9;

  for (let y = 0; y < H; y++) {
    const lat = (0.5 - (y + 0.5) / H) * Math.PI;
    const cl = Math.cos(lat);
    const sl = Math.sin(lat);
    for (let x = 0; x < W; x++) {
      const phi = ((x + 0.5) / W) * Math.PI * 2;
      const px = -Math.cos(phi) * cl;
      const pz = Math.sin(phi) * cl;
      let c = base;
      if (number === 0) {
        for (let k = 0; k < 6; k++) {
          const a = CUE_DOTS[k];
          if (px * a[0] + sl * a[1] + pz * a[2] > DOT_COS) {
            c = [206, 36, 36];
            break;
          }
        }
      } else {
        if (stripe && Math.abs(sl) > 0.58) c = white; // 花色球：赤道带为彩色，两极留白
        if (Math.abs(pz) > DISC_COS) c = white; // 赤道上相对的两个号码圆
      }
      const i = (y * W + x) * 4;
      d[i] = c[0];
      d[i + 1] = c[1];
      d[i + 2] = c[2];
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  if (number > 0) {
    // 号码：赤道处经纬比例相同（512 px ↔ 360°，256 px ↔ 180°），所以文字不会被拉伸
    ctx.fillStyle = '#111';
    ctx.font = 'bold 44px "Helvetica Neue", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const cx of [W / 4, (3 * W) / 4]) {
      ctx.fillText(String(number), cx, H / 2 + 2);
      if (number === 6 || number === 9) ctx.fillRect(cx - 13, H / 2 + 25, 26, 3);
    }
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

// 球的底色（给 HUD 画小球图标用）
export function ballCssColor(number) {
  if (number === 0) return '#f7f4ea';
  return colorOf(number);
}

export function isStripeNumber(n) {
  return n >= 9 && n <= 15;
}

// 台呢：细密的噪声 + 轻微的方向性纹理
export function makeClothTexture() {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(S, S);
  const d = img.data;
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const n = (rnd() - 0.5) * 22 + (rnd() - 0.5) * 10;
      const i = (y * S + x) * 4;
      d[i] = 30 + n * 0.5;
      d[i + 1] = 118 + n;
      d[i + 2] = 78 + n * 0.6;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.anisotropy = 4;
  return tex;
}

// 木纹：沿 x 方向的深浅条纹
export function makeWoodTexture(base = [92, 52, 28], dark = [38, 20, 10]) {
  const W = 512;
  const H = 512;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = `rgb(${base[0]},${base[1]},${base[2]})`;
  ctx.fillRect(0, 0, W, H);
  let seed = 777;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let k = 0; k < 260; k++) {
    const y = rnd() * H;
    const a = 0.04 + rnd() * 0.16;
    ctx.strokeStyle = `rgba(${dark[0]},${dark[1]},${dark[2]},${a})`;
    ctx.lineWidth = 0.6 + rnd() * 2.2;
    ctx.beginPath();
    const amp = 2 + rnd() * 5;
    const ph = rnd() * 6.28;
    const fr = 0.004 + rnd() * 0.01;
    for (let x = 0; x <= W; x += 16) {
      const yy = y + Math.sin(x * fr + ph) * amp;
      if (x === 0) ctx.moveTo(x, yy);
      else ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1.5, 1.5);
  tex.anisotropy = 4;
  return tex;
}

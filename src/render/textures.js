// 程序化贴图：球的号码和花色用 Canvas 生成，实拍木纹在构建时内嵌。

import * as THREE from 'three';
import { mulberry32 } from '../physics/rack.js';
import walnutImage from './assets/walnut.webp';
import mapleImage from './assets/maple.webp';

const BALL_COLORS = {
  1: '#efb310', // 黄
  2: '#103998', // 蓝
  3: '#bd101b', // 红
  4: '#62298f', // 紫
  5: '#e95b0c', // 橙
  6: '#096930', // 绿
  7: '#701b29', // 棕红
  8: '#0e0f13', // 黑
};

const colorOf = (n) => BALL_COLORS[n > 8 ? n - 8 : n];

function hexToRgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

// 母球上的 6 个小红点（“ measles ”训练球）：让滚动与自旋一眼可见
const DOT_COS = Math.cos(0.105);
const DISC_R = 0.41; // 号码圆的角半径（弧度）
const DISC_COS = Math.cos(DISC_R);
const DISC_SIN = Math.sin(DISC_R);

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

  const base = hexToRgb(ballCssColor(number));
  const white = [244, 239, 222];
  const red = [177, 14, 20];
  const stripe = number >= 9;
  const pixel = Math.PI / H;

  for (let y = 0; y < H; y++) {
    const lat = (0.5 - (y + 0.5) / H) * Math.PI;
    const cl = Math.cos(lat);
    const sl = Math.sin(lat);
    for (let x = 0; x < W; x++) {
      const phi = ((x + 0.5) / W) * Math.PI * 2;
      const px = -Math.cos(phi) * cl;
      const pz = Math.sin(phi) * cl;
      // 沿球面分界线覆盖一个像素的过渡带，滚动时圆形色块边缘不会出现锯齿。
      let mix = 0;
      const ink = number === 0 ? red : white;
      if (number === 0) {
        const dot = Math.max(Math.abs(px), Math.abs(sl), Math.abs(pz));
        mix = THREE.MathUtils.clamp((dot - DOT_COS) / (pixel * 0.105) + 0.5, 0, 1);
      } else {
        mix = THREE.MathUtils.clamp((Math.abs(pz) - DISC_COS) / (pixel * DISC_SIN) + 0.5, 0, 1);
        if (stripe) mix = Math.max(mix, THREE.MathUtils.clamp((Math.abs(sl) - 0.58) / pixel + 0.5, 0, 1));
      }
      const i = (y * W + x) * 4;
      for (let k = 0; k < 3; k++) d[i + k] = base[k] + (ink[k] - base[k]) * mix;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  if (number > 0) {
    // 号码：赤道处经纬比例相同（512 px ↔ 360°，256 px ↔ 180°），所以文字不会被拉伸
    ctx.fillStyle = '#111';
    ctx.font = 'bold 46px "Helvetica Neue", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const cx of [W / 4, (3 * W) / 4]) {
      const underlined = number === 6 || number === 9;
      ctx.fillText(String(number), cx, H / 2 + (underlined ? 0 : 2), 49);
      if (underlined) ctx.fillRect(cx - 11, H / 2 + 20, 22, 3);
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

// 木纹的 U 轴沿木料长度。
const woodMaps = new Map();
export function makeWoodTexture(species = 'walnut') {
  if (!woodMaps.has(species)) {
    const texture = new THREE.TextureLoader().load(species === 'maple' ? mapleImage : walnutImage);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
    woodMaps.set(species, texture);
  }
  return woodMaps.get(species);
}

// 拉丝方向平行于护角长边。绿色通道控制粗糙度，红色通道给金属表面细小起伏。
export function brushedMetal() {
  const size = 256;
  const bytes = new Uint8Array(size * size * 4);
  const random = mulberry32(678);
  for (let y = 0; y < size; y++) {
    const groove = random() * 0.7;
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const v = groove + random() * 0.3;
      bytes[i] = 255 * v;
      bytes[i + 1] = 156 + 94 * v;
      bytes[i + 3] = 255;
    }
  }
  const map = new THREE.DataTexture(bytes, size, size);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.generateMipmaps = true;
  map.repeat.set(3.5, 6);
  map.anisotropy = 8;
  map.needsUpdate = true;
  return new THREE.MeshStandardMaterial({
    color: 0xc9a574, metalness: 0.86, roughness: 0.47, roughnessMap: map, bumpMap: map, bumpScale: 0.055,
  });
}

export function screwHead() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const ring = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  ring.addColorStop(0, '#c3a16c');
  ring.addColorStop(0.69, '#aa8757');
  ring.addColorStop(0.78, '#efd49f');
  ring.addColorStop(0.85, '#201608');
  ring.addColorStop(1, '#50331a');
  ctx.fillStyle = ring;
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = '#e7c796';
  ctx.fillRect(9, 30, 46, 7);
  ctx.fillStyle = '#211509';
  ctx.fillRect(9, 29, 46, 6);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map, metalness: 0.56, roughness: 0.39 });
}

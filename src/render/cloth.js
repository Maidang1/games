// 台呢的长短纤维、库底遮光和台面标线。开局时一次生成，使用米制 UV 对齐台面和袋口。
import * as THREE from 'three';
import { mulberry32 } from '../physics/rack.js';
import { HX, HZ, RAIL_WIDTH, HEAD_SPOT_X, FOOT_SPOT_X } from '../physics/table.js';

const WIDTH = 2 * (HX + RAIL_WIDTH);
const DEPTH = 2 * (HZ + RAIL_WIDTH);
const FELT = [16, 91, 75];

function noiseLayer(width, height, random, amount) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const bytes = img.data;
  for (let i = 0; i < bytes.length; i += 4) {
    const value = (random() - 0.5) * amount;
    bytes[i] = FELT[0] + value * 0.48;
    bytes[i + 1] = FELT[1] + value;
    bytes[i + 2] = FELT[2] + value * 0.87;
    bytes[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function shadeEdges(ctx, table) {
  // 物理库鼻和袋口斜面都遮住一部分顶光，越贴近库底遮挡越强。
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (const s of table.segments) {
    ctx.moveTo(s.ax, s.az);
    ctx.lineTo(s.bx, s.bz);
  }
  for (let i = 1; i <= 28; i++) {
    ctx.strokeStyle = `rgba(1, 12, 13, ${0.044 * (1 - i / 29)})`;
    ctx.lineWidth = 0.001 + 0.14 * (i / 28) ** 1.7;
    ctx.stroke();
  }
  for (const { cx, cz, r } of table.pockets) {
    const edge = ctx.createRadialGradient(cx, cz, r - 0.001, cx, cz, r + 0.03);
    edge.addColorStop(0, 'rgba(0, 8, 10, 0.75)');
    edge.addColorStop(0.18, 'rgba(0, 8, 10, 0.25)');
    edge.addColorStop(1, 'transparent');
    ctx.fillStyle = edge;
    ctx.fillRect(cx - 2 * r, cz - 2 * r, 4 * r, 4 * r);
  }
}

function markings(ctx, random) {
  ctx.fillStyle = 'rgba(243, 240, 201, 0.19)';
  ctx.fillRect(HEAD_SPOT_X - 0.001, -HZ, 0.002, 2 * HZ);
  // 开球区域零星的浅色巧克痕迹。
  for (let i = 0; i < 105; i++) {
    const x = HEAD_SPOT_X - random() * 0.33;
    const z = (random() - 0.5) * HZ * 1.6;
    ctx.fillStyle = `rgba(179, 212, 224, ${0.025 + random() * 0.085})`;
    ctx.beginPath();
    ctx.ellipse(x, z, 0.001 + random() * 0.005, 0.0009, random() - 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const x of [HEAD_SPOT_X, FOOT_SPOT_X]) {
    ctx.beginPath();
    ctx.arc(x, 0, x === FOOT_SPOT_X ? 0.01 : 0.005, 0, 2 * Math.PI);
    ctx.fillStyle = x === FOOT_SPOT_X ? '#122427' : '#779b84';
    ctx.fill();
    ctx.lineWidth = 0.001;
    ctx.strokeStyle = '#658473';
    ctx.stroke();
    ctx.fillStyle = '#b5bba5';
    ctx.fillRect(x - 0.0015, -0.0015, 0.003, 0.003);
  }
}

export function clothMaterials(table) {
  const random = mulberry32(312);
  const width = 2048;
  const height = Math.round(width * DEPTH / WIDTH);
  const canvas = noiseLayer(width, height, random, 27);
  const ctx = canvas.getContext('2d');
  // 三种长度的绒毛色差，长轴沿刷台方向，避免全台平铺出现的格纹。
  for (const [w, h, amount] of [[390, 355, 42], [76, 186, 28], [13, 24, 26]]) {
    ctx.globalAlpha = 0.17;
    ctx.drawImage(noiseLayer(w, h, random, amount), 0, 0, width, height);
  }
  ctx.globalAlpha = 1;
  ctx.translate(width / 2, height / 2);
  ctx.scale(width / WIDTH, height / DEPTH);
  markings(ctx, random);
  shadeEdges(ctx, table);
  const bed = new THREE.CanvasTexture(canvas);
  bed.repeat.set(1 / WIDTH, 1 / DEPTH);
  bed.offset.set(0.5, 0.5);

  const fibers = new THREE.CanvasTexture(noiseLayer(256, 256, random, 25));
  fibers.wrapS = fibers.wrapT = THREE.RepeatWrapping;
  fibers.repeat.set(6, 7);
  for (const map of [bed, fibers]) {
    map.anisotropy = 8;
    map.colorSpace = THREE.SRGBColorSpace;
  }
  const options = {
    roughness: 0.97, specularIntensity: 0.36, sheen: 0.21, sheenColor: 0x498879,
    sheenRoughness: 0.91, bumpMap: fibers, bumpScale: 0.48,
  };
  return {
    bed: new THREE.MeshPhysicalMaterial({ ...options, map: bed }),
    cushion: new THREE.MeshPhysicalMaterial({
      ...options, map: fibers, side: THREE.DoubleSide, vertexColors: true,
    }),
  };
}

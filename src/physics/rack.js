// 摆球：八球（三角形球堆）与九球（菱形球堆）。
// 相邻球之间留极小的随机缝隙（真实球堆也不可能完全贴合），
// 这样开球时的碰撞会依次传递，球堆会自然散开。

import { BALL_RADIUS as R } from './constants.js';
import { FOOT_SPOT_X } from './table.js';

// 可复现的伪随机数发生器
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const ROW_SIN60 = Math.sqrt(3) / 2;

/**
 * 八球：15 颗球排成 5 行三角堆，顶点压在置球点。
 * 8 号球在第三行正中；底排两角必须一颗全色、一颗花色。
 * @returns {{number:number,x:number,z:number}[]}
 */
export function rackEightBall(rng = Math.random) {
  const gap = 0.00015 + rng() * 0.00035; // 相邻两球球心距 = 2R + gap
  const d = 2 * R + gap;
  const cells = [];
  for (let row = 0; row < 5; row++) {
    for (let j = 0; j <= row; j++) {
      cells.push({
        row,
        j,
        x: FOOT_SPOT_X + row * d * ROW_SIN60,
        z: (j - row / 2) * d,
      });
    }
  }
  // 第 row 行第 j 个球在 cells 中的下标
  const indexOf = (row, j) => (row * (row + 1)) / 2 + j;

  const solids = shuffle([1, 2, 3, 4, 5, 6, 7], rng);
  const stripes = shuffle([9, 10, 11, 12, 13, 14, 15], rng);
  const numbers = new Array(15).fill(0);
  numbers[indexOf(2, 1)] = 8;
  // 底排两角：一全色一花色
  const leftSolid = rng() < 0.5;
  numbers[indexOf(4, 0)] = leftSolid ? solids.pop() : stripes.pop();
  numbers[indexOf(4, 4)] = leftSolid ? stripes.pop() : solids.pop();
  const rest = shuffle([...solids, ...stripes], rng);
  for (let i = 0; i < 15; i++) if (numbers[i] === 0) numbers[i] = rest.pop();

  return cells.map((c, i) => ({ number: numbers[i], x: c.x, z: c.z }));
}

/**
 * 九球：1–9 号球排成菱形，1 号球在置球点，9 号球在正中。
 */
export function rackNineBall(rng = Math.random) {
  const gap = 0.00015 + rng() * 0.00035;
  const d = 2 * R + gap;
  const rows = [1, 2, 3, 2, 1];
  const cells = [];
  rows.forEach((count, row) => {
    for (let j = 0; j < count; j++) {
      cells.push({
        x: FOOT_SPOT_X + row * d * ROW_SIN60,
        z: (j - (count - 1) / 2) * d,
      });
    }
  });
  const numbers = new Array(9).fill(0);
  numbers[0] = 1;
  numbers[4] = 9; // 第三行正中
  const rest = shuffle([2, 3, 4, 5, 6, 7, 8], rng);
  for (let i = 0; i < 9; i++) if (numbers[i] === 0) numbers[i] = rest.pop();
  return cells.map((c, i) => ({ number: numbers[i], x: c.x, z: c.z }));
}

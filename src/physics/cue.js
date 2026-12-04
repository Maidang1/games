// 击球模型：把“瞄准方向 + 力度 + 杆法（皮头偏移）+ 抬杆角度”换算成母球的线速度与角速度。
//
// 皮头在球面上的接触点相对球心：rc = R(a·r̂ + b·û − s·f̂)
//   f̂  杆的运动方向（向前、略向下）
//   r̂  水平向右
//   û  垂直于杆身向上
//   a,b 皮头偏移（以球半径为单位），s = sqrt(1 − a² − b²)
// 冲量 P·f̂ 作用在 rc 上：
//   v = (P/m) f̂
//   ω = (5P / 2mR)(a·û − b·r̂)
// 因此高杆（b > 0）得到上旋、低杆（b < 0）得到下旋、左右塞（a ≠ 0）得到绕竖直轴的侧旋；
// 抬杆时 û 向前倾，侧旋里就带上了“扎杆”所需的绕水平轴分量，球会在台呢上走弧线。

import {
  BALL_RADIUS as R,
  BALL_MASS as M,
  CUE_MASS,
  E_TIP,
  SQUIRT_COEFF,
  MAX_TIP_OFFSET,
} from './constants.js';

export const CUE_V_MIN = 0.2; // 最小出杆速度 m/s
export const CUE_V_MAX = 8.5; // 最大出杆速度 m/s（大力开球约 11 m/s 球速）
export const POWER_GAMMA = 1.6; // 力度映射指数：低力度区间更细腻
export const MAX_ELEVATION = (75 * Math.PI) / 180;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// 力度 0..1 → 出杆速度
export function powerToCueSpeed(power) {
  return CUE_V_MIN + (CUE_V_MAX - CUE_V_MIN) * Math.pow(clamp(power, 0, 1), POWER_GAMMA);
}

// 限制皮头偏移在可击打范围内（超出即滑杆）
export function clampTip(a, b) {
  const m = Math.hypot(a, b);
  if (m > MAX_TIP_OFFSET) {
    const k = MAX_TIP_OFFSET / m;
    return [a * k, b * k];
  }
  return [a, b];
}

/**
 * @param {object} p
 * @param {number} p.dirX      瞄准方向（水平，x 分量）
 * @param {number} p.dirZ      瞄准方向（水平，z 分量）
 * @param {number} p.power     力度 0..1
 * @param {number} [p.tipX]    皮头水平偏移 −1..1（右塞为正）
 * @param {number} [p.tipY]    皮头垂直偏移 −1..1（高杆为正）
 * @param {number} [p.elevation] 抬杆角度（弧度）
 */
export function computeStrike(p) {
  let { dirX, dirZ } = p;
  const power = clamp(p.power ?? 0.5, 0, 1);
  const elevation = clamp(p.elevation ?? 0, 0, MAX_ELEVATION);
  const [a, b] = clampTip(p.tipX ?? 0, p.tipY ?? 0);

  const hLen = Math.hypot(dirX, dirZ) || 1;
  dirX /= hLen;
  dirZ /= hLen;

  // 偏心击打会损失球速：球在接触点的等效质量下降
  const cueSpeed = powerToCueSpeed(power);
  const v0 = (cueSpeed * (1 + E_TIP)) / (1 + M / CUE_MASS + 2.5 * (a * a + b * b));

  // 塞偏：加右塞时母球初始方向向左偏；球速越慢偏得越多
  const squirt = ((SQUIRT_COEFF * a * (p.squirtScale ?? 1)) / (1 + 0.18 * v0)) * Math.cos(elevation);
  const cs = Math.cos(squirt);
  const sn = Math.sin(squirt);
  const hx = dirX * cs + dirZ * sn;
  const hz = -dirX * sn + dirZ * cs;

  const ce = Math.cos(elevation);
  const se = Math.sin(elevation);

  // f = ce·h − se·ŷ
  const fx = ce * hx;
  const fy = -se;
  const fz = ce * hz;
  // r = h × ŷ
  const rx = -hz;
  const rz = hx;
  // u = ce·ŷ + se·h
  const ux = se * hx;
  const uy = ce;
  const uz = se * hz;

  const k = (2.5 * v0) / R;
  const s = Math.sqrt(Math.max(0, 1 - a * a - b * b));

  return {
    vx: v0 * fx,
    vy: v0 * fy,
    vz: v0 * fz,
    wx: k * (a * ux - b * rx),
    wy: k * a * uy,
    wz: k * (a * uz - b * rz),
    speed: v0,
    cueSpeed,
    squirt,
    tipX: a,
    tipY: b,
    elevation,
    // 以下供球杆模型定位
    hx,
    hz,
    fx,
    fy,
    fz,
    rx,
    rz,
    ux,
    uy,
    uz,
    contactX: R * (a * rx + b * ux - s * fx),
    contactY: R * (b * uy - s * fy),
    contactZ: R * (a * rz + b * uz - s * fz),
  };
}

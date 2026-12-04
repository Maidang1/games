// 电脑对手。
// 决策链：直接进球 → 防守（保证先碰到合法球并吃库）→ 吃库解球 → 兜底（朝最近的合法球打）。
// 每一类方案都用物理引擎完整试算（确认进球 / 不犯规 / 不洗袋），最后按难度加入瞄准误差。

import {
  BALL_RADIUS as R,
  BALL_MASS,
  G,
  MU_ROLL,
  E_BALL,
  E_TIP,
  CUE_MASS,
} from '../physics/constants.js';
import { HX, HZ, HEAD_SPOT_X, CORNER_MOUTH, SIDE_MOUTH } from '../physics/table.js';
import { POCKETED, OFF_TABLE } from '../physics/world.js';
import { computeStrike, CUE_V_MIN, CUE_V_MAX, POWER_GAMMA, clampTip } from '../physics/cue.js';
import { simulateShot } from '../physics/predict.js';

// 难度：瞄准角误差（弧度）、力度误差、各类方案的试算数量
export const AI_LEVELS = {
  easy: { aimSigma: 0.0105, powerSigma: 0.08, validate: 1, safetyTries: 2, kickTries: 6, label: '简单' },
  medium: { aimSigma: 0.0048, powerSigma: 0.045, validate: 3, safetyTries: 5, kickTries: 14, label: '中等' },
  hard: { aimSigma: 0.0013, powerSigma: 0.02, validate: 6, safetyTries: 10, kickTries: 28, label: '困难' },
};

const ROLL_DECEL = MU_ROLL * G;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function distPointSeg(px, pz, x1, z1, x2, z2) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - x1) * dx + (pz - z1) * dz) / l2 : 0;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (x1 + dx * t), pz - (z1 + dz * t));
}

// 线段上（除母球与指定球外）没有其他球挡路
function pathClear(world, x1, z1, x2, z2, ignore) {
  for (const b of world.balls) {
    if (b.number === 0 || b === ignore || b.state === POCKETED || b.state === OFF_TABLE) continue;
    if (distPointSeg(b.x, b.z, x1, z1, x2, z2) < 2 * R + 0.008) return false;
  }
  return true;
}

function onTable(b) {
  return b && b.state !== POCKETED && b.state !== OFF_TABLE;
}

// 从 (x, z) 沿 (ux, uz) 方向滚到库边还有多远
function distanceToRail(x, z, ux, uz) {
  let t = Infinity;
  if (ux > 1e-6) t = Math.min(t, (HX - R - x) / ux);
  if (ux < -1e-6) t = Math.min(t, (-HX + R - x) / ux);
  if (uz > 1e-6) t = Math.min(t, (HZ - R - z) / uz);
  if (uz < -1e-6) t = Math.min(t, (-HZ + R - z) / uz);
  return Math.max(0, t);
}

// 球心连线穿过袋口线时，球能否从两库鼻之间通过
function mouthClear(p, bx, bz, ax, az) {
  const dx = ax - bx;
  const dz = az - bz;
  const denom = dx * p.dirX + dz * p.dirZ;
  if (denom <= 1e-6) return false;
  const t = ((p.mx - bx) * p.dirX + (p.mz - bz) * p.dirZ) / denom;
  if (t <= 0 || t >= 1) return false;
  const cx = bx + dx * t;
  const cz = bz + dz * t;
  const lateral = (cx - p.mx) * -p.dirZ + (cz - p.mz) * p.dirX;
  const half = (p.kind === 'side' ? SIDE_MOUTH : CORNER_MOUTH) / 2;
  const cosA = denom / Math.hypot(dx, dz);
  return Math.abs(lateral) < half - R / Math.max(cosA, 0.45);
}

/**
 * 枚举所有“目标球 → 袋口”的进球线路，按评分从高到低排序。
 * @param {number[]} legal 合法目标球号
 */
export function planShots(world, legal, cueX, cueZ) {
  const cands = [];
  for (const num of legal) {
    const b = world.balls[num];
    if (!onTable(b)) continue;
    for (const p of world.table.pockets) {
      // 瞄准点：袋口线稍内侧
      const ax = p.mx + p.dirX * (p.capture + 0.008);
      const az = p.mz + p.dirZ * (p.capture + 0.008);
      let ux = ax - b.x;
      let uz = az - b.z;
      const d2 = Math.hypot(ux, uz);
      if (d2 < 1e-4) continue;
      ux /= d2;
      uz /= d2;
      // 假想球位置
      const gx = b.x - ux * 2 * R;
      const gz = b.z - uz * 2 * R;
      const dx = gx - cueX;
      const dz = gz - cueZ;
      const d1 = Math.hypot(dx, dz);
      if (d1 < 0.02) continue;
      const cos = (dx * ux + dz * uz) / d1;
      if (cos < 0.22) continue; // 切角过大
      if (!mouthClear(p, b.x, b.z, ax, az)) continue;
      if (!pathClear(world, cueX, cueZ, gx, gz, b)) continue;
      if (!pathClear(world, b.x, b.z, ax, az, b)) continue;
      const score = cos * 2.2 - 0.3 * d1 - 0.4 * d2 - (p.kind === 'side' ? 0.12 : 0);
      cands.push({ num, pocket: p.id, gx, gz, ux, uz, cos, d1, d2, score, power: 0.5 });
    }
  }
  return cands.sort((a, b) => b.score - a.score);
}

// 防守线路：只要能先碰到合法球、并把它送向库边即可
function planSafeties(world, legal, cueX, cueZ) {
  const out = [];
  for (const num of legal) {
    const b = world.balls[num];
    if (!onTable(b)) continue;
    for (let i = 0; i < 16; i++) {
      const phi = (i / 16) * Math.PI * 2;
      const ux = Math.cos(phi);
      const uz = Math.sin(phi);
      const gx = b.x - ux * 2 * R;
      const gz = b.z - uz * 2 * R;
      const dx = gx - cueX;
      const dz = gz - cueZ;
      const d1 = Math.hypot(dx, dz);
      if (d1 < 0.03) continue;
      const cos = (dx * ux + dz * uz) / d1;
      if (cos < 0.25) continue;
      if (!pathClear(world, cueX, cueZ, gx, gz, b)) continue;
      const run = distanceToRail(b.x, b.z, ux, uz);
      out.push({ num, gx, gz, d1, run, score: cos - 0.25 * run - 0.15 * d1 });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

// 解球（吃库）：按镜像法求撞库点。库边摩擦会让反弹角小于入射角，
// 用系数 k 修正撞库点位置，再由试算决定用哪个。
function planKicks(world, legal, cueX, cueZ) {
  const kicks = [];
  for (const num of legal) {
    const b = world.balls[num];
    if (!onTable(b)) continue;
    for (const seg of world.table.segments) {
      if (seg.kind !== 'nose') continue;
      // 以“球心可达线”（距库鼻 R）为 y = 0，库边方向为 x
      const cy = (cueX - seg.ax) * seg.nx + (cueZ - seg.az) * seg.nz - R;
      const cx = (cueX - seg.ax) * seg.dx + (cueZ - seg.az) * seg.dz;
      const by = (b.x - seg.ax) * seg.nx + (b.z - seg.az) * seg.nz - R;
      const bx = (b.x - seg.ax) * seg.dx + (b.z - seg.az) * seg.dz;
      if (cy < 0.03 || by < 0.01) continue;
      for (const k of [1, 0.9, 0.8, 0.7]) {
        const px = (cy * bx + k * by * cx) / (cy + k * by);
        if (px < R || px > seg.len - R) continue; // 撞库点不能落在袋口附近
        const wx = seg.ax + seg.dx * px + seg.nx * R;
        const wz = seg.az + seg.dz * px + seg.nz * R;
        const dx = wx - cueX;
        const dz = wz - cueZ;
        const d1 = Math.hypot(dx, dz);
        if (d1 < 0.03) continue;
        // 入射角不能太贴库
        if (-(dx * seg.nx + dz * seg.nz) / d1 < 0.25) continue;
        if (!pathClear(world, cueX, cueZ, wx, wz, b)) continue;
        if (!pathClear(world, wx, wz, b.x, b.z, b)) continue;
        kicks.push({ num, dirX: dx / d1, dirZ: dz / d1, dist: d1 + Math.hypot(b.x - wx, b.z - wz) });
      }
    }
  }
  return kicks;
}

// 由球速反推力度
export function powerForBallSpeed(vBall, tipY = 0) {
  const eff = (1 + E_TIP) / (1 + BALL_MASS / CUE_MASS + 2.5 * tipY * tipY);
  const cueSpeed = vBall / eff;
  if (!(cueSpeed > CUE_V_MIN)) return 0.06;
  const p = Math.pow((cueSpeed - CUE_V_MIN) / (CUE_V_MAX - CUE_V_MIN), 1 / POWER_GAMMA);
  return clamp(p, 0.06, 0.95);
}

// 进球线路所需的力度：目标球要能滚到袋口并留余量，母球要能克服途中的摩擦
function powerFor(c, tipY) {
  const vObj = Math.sqrt(2 * ROLL_DECEL * (c.d2 + 0.8)) + 0.3;
  const vImpact = vObj / (((1 + E_BALL) / 2) * Math.max(c.cos, 0.25));
  // 母球先滑动（速度降到 5/7）再滚动
  const v0 = Math.sqrt((7 / 5) * (7 / 5) * vImpact * vImpact + 2 * ROLL_DECEL * 1.4 * c.d1);
  return powerForBallSpeed(Math.min(v0, 10.2), tipY);
}

function strikeFor(c, power, tipY = 0) {
  return { dirX: c.gx - c.cueX, dirZ: c.gz - c.cueZ, power, tipX: 0, tipY, elevation: 0 };
}

function breakStrike(world, cue, rng) {
  const apex = world.balls[1];
  const dx = apex.x - cue.x;
  const dz = apex.z - cue.z + (rng() - 0.5) * 0.012;
  return { dirX: dx, dirZ: dz, power: 0.93 + rng() * 0.07, tipX: 0, tipY: -0.08, elevation: 0 };
}

// 兜底：朝最近的一颗合法球打
function fallbackShot(world, legal, cueX, cueZ) {
  let near = null;
  for (const num of legal) {
    const b = world.balls[num];
    if (!onTable(b)) continue;
    const d = Math.hypot(b.x - cueX, b.z - cueZ);
    if (!near || d < near.d) near = { b, d };
  }
  if (!near || near.d < 1e-3) return { dirX: 1, dirZ: 0, power: 0.3, tipX: 0, tipY: 0, elevation: 0 };
  return {
    dirX: (near.b.x - cueX) / near.d,
    dirZ: (near.b.z - cueZ) / near.d,
    power: 0.4,
    tipX: 0,
    tipY: 0,
    elevation: 0,
  };
}

// 试算结果是否合格：先碰到指定球、不洗袋、没球出界、碰后有球吃库或进球、
// 八球里不能误进 8 号球
function shotOk(sim, num, legal) {
  if (sim.firstHit !== num) return false;
  if (sim.pocketed.includes(0) || sim.offTable.length) return false;
  if (!sim.cushionAfterHit && sim.pocketed.length === 0) return false;
  if (sim.pocketed.includes(8) && !legal.includes(8)) return false;
  return true;
}

export class PoolAI {
  constructor(level = 'medium', rng = Math.random) {
    this.rng = rng;
    this.setLevel(level);
  }

  setLevel(level) {
    this.level = AI_LEVELS[level] ? level : 'medium';
    this.cfg = AI_LEVELS[this.level];
  }

  gauss() {
    const u = Math.max(this.rng(), 1e-9);
    const v = this.rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  // 试算进球线路，返回第一杆“能进球且不犯规”的方案
  validate(world, cands, legal) {
    const limit = Math.min(cands.length, this.cfg.validate);
    for (let i = 0; i < limit; i++) {
      const c = cands[i];
      for (const k of [1, 1.2, 0.85]) {
        const power = clamp(c.power * k, 0.08, 0.95);
        const sim = simulateShot(world, computeStrike(strikeFor(c, power, c.tipY)), 25);
        if (shotOk(sim, c.num, legal) && sim.pocketed.includes(c.num)) return { ...c, power };
      }
    }
    return null;
  }

  // 试算防守线路
  validateSafety(world, legal, cueX, cueZ) {
    const list = planSafeties(world, legal, cueX, cueZ);
    const limit = Math.min(list.length, this.cfg.safetyTries);
    for (let i = 0; i < limit; i++) {
      const s = list[i];
      const power = clamp(0.28 + 0.1 * (s.d1 + s.run), 0.28, 0.68);
      const strike = { dirX: s.gx - cueX, dirZ: s.gz - cueZ, power, tipX: 0, tipY: -0.2, elevation: 0 };
      const sim = simulateShot(world, computeStrike(strike), 20);
      if (shotOk(sim, s.num, legal)) return strike;
    }
    return null;
  }

  // 试算吃库解球
  validateKick(world, legal, cueX, cueZ) {
    const kicks = planKicks(world, legal, cueX, cueZ);
    const limit = Math.min(kicks.length, this.cfg.kickTries);
    for (let i = 0; i < limit; i++) {
      const k = kicks[i];
      const power = clamp(0.3 + 0.13 * k.dist, 0.3, 0.7);
      const strike = { dirX: k.dirX, dirZ: k.dirZ, power, tipX: 0, tipY: 0, elevation: 0 };
      const sim = simulateShot(world, computeStrike(strike), 20);
      if (shotOk(sim, k.num, legal)) return strike;
    }
    return null;
  }

  withNoise(s) {
    const ang = this.gauss() * this.cfg.aimSigma;
    const cs = Math.cos(ang);
    const sn = Math.sin(ang);
    const power = clamp(s.power * (1 + this.gauss() * this.cfg.powerSigma), 0.05, 1);
    const [tipX, tipY] = clampTip(s.tipX, s.tipY);
    return {
      dirX: s.dirX * cs + s.dirZ * sn,
      dirZ: -s.dirX * sn + s.dirZ * cs,
      power,
      tipX,
      tipY,
      elevation: s.elevation,
    };
  }

  /**
   * 决定这一杆怎么打。
   * @param {(x:number,z:number)=>boolean} [canPlace] 自由球时传入：母球能否放在该位置
   * @returns {{placement: {x:number,z:number}|null, strike: object}}
   */
  think(world, rules, canPlace = null) {
    const cue = world.balls[0];
    const legal = rules.legalTargets(world, rules.current);
    if (rules.phase === 'break') {
      return { placement: null, strike: this.withNoise(breakStrike(world, cue, this.rng)) };
    }

    let planWorld = world;
    let cueX = cue.x;
    let cueZ = cue.z;
    let placement = null;
    if (canPlace) {
      placement = this.choosePlacement(world, legal, canPlace);
      if (placement) {
        cueX = placement.x;
        cueZ = placement.z;
        planWorld = world.fork(); // 试算时母球要放在新位置
        const c = planWorld.balls[0];
        c.x = cueX;
        c.z = cueZ;
        c.stop();
      }
    }

    // 1) 直接进球
    const cands = planShots(planWorld, legal, cueX, cueZ);
    for (const c of cands) {
      c.cueX = cueX;
      c.cueZ = cueZ;
      c.tipY = -0.12; // 略低杆，减少母球跟进
      c.power = powerFor(c, c.tipY);
    }
    const chosen = cands.length ? this.validate(planWorld, cands, legal) : null;
    if (chosen) return { placement, strike: this.withNoise(strikeFor(chosen, chosen.power, chosen.tipY)) };
    // 线路很正但试算差一点（多半是走位洗袋）：仍然值得一试
    if (cands.length && cands[0].cos > 0.92) {
      return { placement, strike: this.withNoise(strikeFor(cands[0], cands[0].power, cands[0].tipY)) };
    }

    // 2) 防守 / 解球
    const safe =
      this.validateSafety(planWorld, legal, cueX, cueZ) || this.validateKick(planWorld, legal, cueX, cueZ);
    if (safe) return { placement, strike: this.withNoise(safe) };

    // 3) 兜底
    return { placement, strike: this.withNoise(fallbackShot(planWorld, legal, cueX, cueZ)) };
  }

  // 自由球：优先找一个能直接进球的位置，其次找一个能直接碰到合法球的位置
  choosePlacement(world, legal, canPlace) {
    let best = null;
    for (const num of legal) {
      const b = world.balls[num];
      if (!onTable(b)) continue;
      for (const p of world.table.pockets) {
        const ax = p.mx + p.dirX * (p.capture + 0.008);
        const az = p.mz + p.dirZ * (p.capture + 0.008);
        let ux = ax - b.x;
        let uz = az - b.z;
        const d2 = Math.hypot(ux, uz);
        if (d2 < 1e-4) continue;
        ux /= d2;
        uz /= d2;
        for (const d of [0.2, 0.32, 0.45]) {
          const x = b.x - ux * (2 * R + d);
          const z = b.z - uz * (2 * R + d);
          if (!canPlace(x, z)) continue;
          const c = planShots(world, [num], x, z)[0];
          if (c && (!best || c.score > best.score)) best = { x, z, score: c.score };
        }
      }
    }
    if (best) return { x: best.x, z: best.z };

    // 没有进球位置：放在合法球后方，目标球被撞向最近的库边
    best = null;
    for (const num of legal) {
      const b = world.balls[num];
      if (!onTable(b)) continue;
      for (let i = 0; i < 16; i++) {
        const phi = (i / 16) * Math.PI * 2;
        const ux = Math.cos(phi);
        const uz = Math.sin(phi);
        const x = b.x - ux * (2 * R + 0.25);
        const z = b.z - uz * (2 * R + 0.25);
        if (!canPlace(x, z)) continue;
        if (!pathClear(world, x, z, b.x - ux * 2 * R, b.z - uz * 2 * R, b)) continue;
        const score = -distanceToRail(b.x, b.z, ux, uz);
        if (!best || score > best.score) best = { x, z, score };
      }
    }
    if (best) return { x: best.x, z: best.z };

    for (const [x, z] of [[HEAD_SPOT_X, 0], [HEAD_SPOT_X, 0.25], [HEAD_SPOT_X, -0.25], [0, 0.2], [0, -0.2]]) {
      if (canPlace(x, z)) return { x, z };
    }
    return null;
  }
}

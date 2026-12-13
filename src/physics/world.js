// 台球物理世界：事件驱动的精确碰撞 + 解析的摩擦演化。
//
// 模型要点：
//  - 每个球有三维线速度与三维角速度；与台呢接触时按“接触点速度”区分滑动 / 纯滚动。
//  - 滑动阶段：摩擦力同时改变线速度和角速度，接触点滑动速度以 3.5 μ g 的速率衰减，
//    衰减到 0 时自然过渡到纯滚动（低杆回缩、高杆跟进、中杆定杆都由这一条规律自然产生）。
//  - 球-球碰撞：法向冲量按恢复系数计算，切向摩擦冲量产生“投掷效应”（加塞让目标球偏转）。
//  - 球-库碰撞：库鼻高于球心，接触法线略向下倾斜；切向摩擦冲量让旋转改变反弹角
//    （顺塞 / 逆塞），并让滚动球撞库后带“刹车”感。
//  - 碰撞时刻用解析法（解二次方程）求出，不依赖步长，因此高速球也不会穿透或漏碰。

import {
  G,
  BALL_RADIUS as R,
  BALL_MASS as M,
  MU_SLIDE,
  MU_ROLL,
  MU_SPIN,
  E_BALL,
  MU_BALL,
  MU_CUSHION,
  CUSHION_NOSE_SIN,
  E_TABLE,
  SIM_DT,
  SLIDE_EPS,
  BOUNCE_MIN,
  STOP_SPEED,
} from './constants.js';
import { buildTable, HX, HZ, RAIL_TOP } from './table.js';

export const REST = 0;
export const MOVING = 1;
export const POCKETED = 2;
export const OFF_TABLE = 3;

const COS_A = Math.sqrt(1 - CUSHION_NOSE_SIN * CUSHION_NOSE_SIN);
const SIN_A = CUSHION_NOSE_SIN;
const SLIDE_ACC = MU_SLIDE * G;
const ROLL_ACC = MU_ROLL * G;
const SLIDE_U_RATE = 3.5 * MU_SLIDE * G; // 接触点滑动速度的衰减率
const SPIN_DECEL = (2.5 * MU_SPIN * G) / R; // 绕竖直轴自旋的衰减率
const CUSHION_MARGIN = 0.07; // 离库边比这更远时不必检测库边
const TWO_R = 2 * R;

// 库边恢复系数随撞库速度增大而减小
export function cushionRestitution(speed) {
  const e = 0.86 - 0.055 * speed;
  return e < 0.52 ? 0.52 : e > 0.86 ? 0.86 : e;
}

export class Ball {
  constructor(id, number) {
    this.id = id;
    this.number = number;
    this.x = 0;
    this.y = R;
    this.z = 0;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.wx = 0;
    this.wy = 0;
    this.wz = 0;
    this.state = REST;
    this.airborne = false;
  }

  copyFrom(o) {
    this.x = o.x;
    this.y = o.y;
    this.z = o.z;
    this.vx = o.vx;
    this.vy = o.vy;
    this.vz = o.vz;
    this.wx = o.wx;
    this.wy = o.wy;
    this.wz = o.wz;
    this.state = o.state;
    this.airborne = o.airborne;
    return this;
  }

  stop() {
    this.vx = this.vy = this.vz = 0;
    this.wx = this.wy = this.wz = 0;
    this.y = R;
    this.airborne = false;
    this.state = REST;
  }

  get speed() {
    return Math.hypot(this.vx, this.vz);
  }
}

export class World {
  constructor(table = buildTable()) {
    this.table = table;
    this.balls = [];
    this.events = []; // 供音效 / 规则使用的事件队列
    this.recordEvents = true;
    this.time = 0;
    this.acc = 0;
    this.resetShot();
  }

  // ---- 球的管理 ----
  // 约定：balls 始终按球号升序排列，下标 = 球号 = id（0 号为母球）。
  // 规则判定、置球与电脑对手都按球号取球，所以无论摆球顺序如何都必须保持这一条。
  addBall(number, x = 0, z = 0) {
    const b = new Ball(number, number);
    b.x = x;
    b.z = z;
    let i = this.balls.length;
    while (i > 0 && this.balls[i - 1].number > number) i--;
    this.balls.splice(i, 0, b);
    return b;
  }

  clear() {
    this.balls.length = 0;
    this.resetShot();
  }

  // 复制出一个独立的世界（用于击球预览与 AI 试算）
  fork() {
    const w = new World(this.table);
    w.recordEvents = false;
    for (const b of this.balls) w.balls.push(new Ball(b.id, b.number).copyFrom(b));
    return w;
  }

  // ---- 单杆统计（规则判定用）----
  resetShot() {
    this.firstHit = -1; // 母球最先碰到的球（id）
    this.cushionAfterHit = false; // 碰到目标球之后是否有球碰库
    this.pocketed = []; // 本杆落袋的球（按先后）
    this.offTable = []; // 跳出球台的球
    this.cushioned = new Set(); // 碰过库的球
    this.collisionCount = 0;
  }

  isMoving() {
    for (const b of this.balls) if (b.state === MOVING) return true;
    return false;
  }

  emit(ev) {
    if (!this.recordEvents) return;
    ev.time = this.time; // 固定物理步的起始时刻，供同帧内的撞击声排序
    this.events.push(ev);
  }

  // ---- 主循环 ----
  // 按固定步长推进；返回执行的步数
  step(dt) {
    this.acc += dt;
    let n = 0;
    while (this.acc >= SIM_DT) {
      this.tick(SIM_DT);
      this.acc -= SIM_DT;
      n++;
    }
    return n;
  }

  // 推进一个固定步长 h
  tick(h) {
    let remaining = h;
    let guard = 0;
    while (remaining > 1e-12 && guard++ < 4000) {
      const ev = this.nextEvent(remaining);
      const t = ev ? ev.t : remaining;
      if (t > 0) this.advance(t);
      remaining -= t;
      if (ev) this.resolve(ev);
      this.checkPockets();
    }
    this.time += h;
  }

  // ---- 击球 ----
  // 由 cue.js 的 computeStrike() 计算出速度与角速度后施加到母球上
  strike(ball, s) {
    this.resetShot();
    ball.vx = s.vx;
    ball.vy = s.vy;
    ball.vz = s.vz;
    ball.wx = s.wx;
    ball.wy = s.wy;
    ball.wz = s.wz;
    ball.state = MOVING;
    if (ball.vy < 0) {
      // 向下打的分量由石板反弹（跳球）
      const vn = -ball.vy;
      this.tableImpact(ball, M * (1 + E_TABLE) * vn);
      ball.vy = E_TABLE * vn;
    }
    ball.airborne = ball.vy > BOUNCE_MIN;
    if (!ball.airborne) ball.vy = 0;
    this.emit({ type: 'strike', ball: ball.id, speed: s.speed, x: ball.x, z: ball.z });
  }

  // ---- 事件搜索：找出 remaining 时间内最早发生的碰撞 ----
  nextEvent(tMax) {
    const balls = this.balls;
    const n = balls.length;
    let best = null;
    let bestT = tMax;

    // 球-球
    for (let i = 0; i < n; i++) {
      const a = balls[i];
      if (a.state !== MOVING) continue;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const b = balls[j];
        if (b.state === POCKETED || b.state === OFF_TABLE) continue;
        // 静止-静止不会碰；运动-运动只由下标小的一方检查一次，
        // 运动-静止则只由运动方检查（下标大小都要查，否则会漏碰）
        if (b.state === MOVING && j < i) continue;
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const dz = a.z - b.z;
        const dvx = a.vx - b.vx;
        const dvy = a.vy - b.vy;
        const dvz = a.vz - b.vz;
        const bq = dx * dvx + dy * dvy + dz * dvz;
        if (bq >= 0) continue; // 没有相互靠近
        const cq = dx * dx + dy * dy + dz * dz - 4 * R * R;
        let t;
        if (cq <= 0) t = 0;
        else {
          const aq = dvx * dvx + dvy * dvy + dvz * dvz;
          const disc = bq * bq - aq * cq;
          if (disc < 0) continue;
          t = (-bq - Math.sqrt(disc)) / aq;
        }
        if (t < bestT) {
          bestT = t;
          best = { type: 'bb', a: i, b: j, t };
        }
      }
    }

    // 球-库
    const segs = this.table.segments;
    for (let i = 0; i < n; i++) {
      const b = balls[i];
      if (b.state !== MOVING) continue;
      if (b.airborne && b.y > RAIL_TOP) continue; // 高于木框，飞出球台
      if (Math.abs(b.x) < HX - CUSHION_MARGIN && Math.abs(b.z) < HZ - CUSHION_MARGIN) continue;
      for (let k = 0; k < segs.length; k++) {
        const t = segTOI(b, segs[k], bestT);
        if (t < bestT) {
          bestT = t;
          best = { type: 'bc', a: i, seg: k, t };
        }
      }
    }
    return best;
  }

  resolve(ev) {
    if (ev.type === 'bb') this.collideBalls(this.balls[ev.a], this.balls[ev.b]);
    else this.collideCushion(this.balls[ev.a], this.table.segments[ev.seg]);
  }

  // ---- 摩擦演化：把所有运动球推进 t 秒 ----
  advance(t) {
    const balls = this.balls;
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      if (b.state !== MOVING) continue;
      let rem = t;
      while (rem > 1e-12 && b.state === MOVING) {
        rem = b.airborne ? this.advanceAir(b, rem) : this.advanceGround(b, rem);
      }
    }
  }

  // 贴台阶段：滑动 → 纯滚动
  advanceGround(b, t) {
    const ux = b.vx + R * b.wz;
    const uz = b.vz - R * b.wx;
    const us = Math.hypot(ux, uz);
    let ts;
    if (us > SLIDE_EPS) {
      // 滑动：接触点速度以 3.5 μ g 线性衰减
      const tRoll = us / SLIDE_U_RATE;
      ts = tRoll < t ? tRoll : t;
      const k = SLIDE_ACC / us;
      const ax = -k * ux;
      const az = -k * uz;
      const kw = 2.5 / R;
      b.x += b.vx * ts + 0.5 * ax * ts * ts;
      b.z += b.vz * ts + 0.5 * az * ts * ts;
      b.vx += ax * ts;
      b.vz += az * ts;
      b.wx -= kw * az * ts;
      b.wz += kw * ax * ts;
      this.decaySpin(b, ts);
      if (ts === tRoll) {
        b.wx = b.vz / R;
        b.wz = -b.vx / R;
      }
      return t - ts;
    }
    // 纯滚动：滚动阻力让速度线性减小到 0
    const sp = Math.hypot(b.vx, b.vz);
    if (sp > 0) {
      const tStop = sp / ROLL_ACC;
      ts = tStop < t ? tStop : t;
      const k = ROLL_ACC / sp;
      const ax = -k * b.vx;
      const az = -k * b.vz;
      b.x += b.vx * ts + 0.5 * ax * ts * ts;
      b.z += b.vz * ts + 0.5 * az * ts * ts;
      b.vx += ax * ts;
      b.vz += az * ts;
      if (ts === tStop) {
        b.vx = 0;
        b.vz = 0;
      }
    } else {
      ts = t;
    }
    b.wx = b.vz / R;
    b.wz = -b.vx / R;
    this.decaySpin(b, ts);
    this.checkRest(b);
    return t - ts;
  }

  // 腾空阶段：抛体运动，落地后按石板恢复系数反弹
  advanceAir(b, t) {
    const yRel = b.y - R;
    const tLand = (b.vy + Math.sqrt(b.vy * b.vy + 2 * G * (yRel > 0 ? yRel : 0))) / G;
    const ts = tLand < t ? tLand : t;
    b.x += b.vx * ts;
    b.z += b.vz * ts;
    b.y += b.vy * ts - 0.5 * G * ts * ts;
    b.vy -= G * ts;
    if (ts === tLand) {
      b.y = R;
      const vn = -b.vy;
      if (vn > BOUNCE_MIN) {
        this.tableImpact(b, M * (1 + E_TABLE) * vn);
        b.vy = E_TABLE * vn;
        this.emit({ type: 'table', ball: b.id, speed: vn, x: b.x, z: b.z });
      } else {
        b.vy = 0;
        b.airborne = false;
      }
    }
    if (b.y > RAIL_TOP && (Math.abs(b.x) > HX + 0.5 * R || Math.abs(b.z) > HZ + 0.5 * R)) {
      b.state = OFF_TABLE;
      this.offTable.push(b.id);
      this.emit({ type: 'offtable', ball: b.id, x: b.x, z: b.z });
    }
    return t - ts;
  }

  // 球与石板的瞬时摩擦冲量（落地 / 跳球时）
  tableImpact(b, Jn) {
    const ux = b.vx + R * b.wz;
    const uz = b.vz - R * b.wx;
    const us = Math.hypot(ux, uz);
    if (us < 1e-9) return;
    const Jt = Math.min(MU_SLIDE * Jn, (2 / 7) * M * us);
    const k = Jt / (M * us);
    b.vx -= k * ux;
    b.vz -= k * uz;
    const kw = (2.5 * Jt) / (M * R * us);
    b.wx += kw * uz;
    b.wz -= kw * ux;
  }

  decaySpin(b, ts) {
    const d = SPIN_DECEL * ts;
    if (b.wy > d) b.wy -= d;
    else if (b.wy < -d) b.wy += d;
    else b.wy = 0;
  }

  checkRest(b) {
    if (b.airborne) return;
    if (Math.abs(b.wy) > 0.05) return;
    if (b.vx * b.vx + b.vz * b.vz > STOP_SPEED * STOP_SPEED) return;
    b.stop();
  }

  // 竖直冲量：向下的被石板吸收；明显向上的让球离台
  applyVertical(b, dvy) {
    if (b.airborne) {
      b.vy += dvy;
      return;
    }
    if (dvy > BOUNCE_MIN) {
      b.vy = dvy;
      b.airborne = true;
    } else {
      b.vy = 0;
    }
  }

  // ---- 球-球碰撞 ----
  collideBalls(a, b) {
    let nx = b.x - a.x;
    let ny = b.y - a.y;
    let nz = b.z - a.z;
    const dist = Math.hypot(nx, ny, nz);
    if (dist < 1e-9) return;
    nx /= dist;
    ny /= dist;
    nz /= dist;
    if (dist < TWO_R) {
      const push = (TWO_R - dist) / 2;
      a.x -= nx * push;
      a.y -= ny * push;
      a.z -= nz * push;
      b.x += nx * push;
      b.y += ny * push;
      b.z += nz * push;
    }
    // 相互靠近速度（n 由 a 指向 b，两球相互靠近时 vn < 0）
    const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny + (b.vz - a.vz) * nz;
    if (vn >= 0) return;
    const approach = -vn;
    const Jn = 0.5 * M * (1 + E_BALL) * approach;

    // 接触点处 a 表面相对 b 表面的速度：v + ω × r，r_a = R n，r_b = -R n
    const cx = R * nx;
    const cy = R * ny;
    const cz = R * nz;
    const relx = a.vx + a.wy * cz - a.wz * cy - (b.vx - b.wy * cz + b.wz * cy);
    const rely = a.vy + a.wz * cx - a.wx * cz - (b.vy - b.wz * cx + b.wx * cz);
    const relz = a.vz + a.wx * cy - a.wy * cx - (b.vz - b.wx * cy + b.wy * cx);
    const rn = relx * nx + rely * ny + relz * nz;
    let tx = relx - rn * nx;
    let ty = rely - rn * ny;
    let tz = relz - rn * nz;
    const ts = Math.hypot(tx, ty, tz);
    let Jt = 0;
    if (ts > 1e-9) {
      tx /= ts;
      ty /= ts;
      tz /= ts;
      // 库仑摩擦；完全止滑所需冲量为 m|ut|/7
      Jt = Math.min(MU_BALL * Jn, (M * ts) / 7);
    }

    // a 受 -J，b 受 +J，J = Jn n + Jt t
    const ix = Jn * nx + Jt * tx;
    const iy = Jn * ny + Jt * ty;
    const iz = Jn * nz + Jt * tz;
    a.vx -= ix / M;
    a.vz -= iz / M;
    b.vx += ix / M;
    b.vz += iz / M;
    this.applyVertical(a, -iy / M);
    this.applyVertical(b, iy / M);

    // 摩擦冲量对两球角速度的影响相同：-(5 Jt / 2 m R) (n × t)
    if (Jt > 0) {
      const kw = (2.5 * Jt) / (M * R);
      const qx = ny * tz - nz * ty;
      const qy = nz * tx - nx * tz;
      const qz = nx * ty - ny * tx;
      a.wx -= kw * qx;
      a.wy -= kw * qy;
      a.wz -= kw * qz;
      b.wx -= kw * qx;
      b.wy -= kw * qy;
      b.wz -= kw * qz;
    }

    if (a.state === REST) a.state = MOVING;
    if (b.state === REST) b.state = MOVING;
    this.collisionCount++;

    const cue = this.balls[0];
    if (this.firstHit < 0) {
      if (a === cue) this.firstHit = b.id;
      else if (b === cue) this.firstHit = a.id;
    }
    this.emit({
      type: 'bb',
      a: a.id,
      b: b.id,
      speed: approach,
      x: (a.x + b.x) / 2,
      z: (a.z + b.z) / 2,
    });
  }

  // ---- 球-库碰撞 ----
  collideCushion(b, seg) {
    const rx = b.x - seg.ax;
    const rz = b.z - seg.az;
    const u = rx * seg.dx + rz * seg.dz;
    const onFace = u >= 0 && u <= seg.len;
    let nx;
    let nz;
    let dist;
    if (onFace) {
      nx = seg.nx;
      nz = seg.nz;
      dist = rx * nx + rz * nz;
    } else {
      const ex = u < 0 ? seg.ax : seg.bx;
      const ez = u < 0 ? seg.az : seg.bz;
      const ddx = b.x - ex;
      const ddz = b.z - ez;
      dist = Math.hypot(ddx, ddz);
      if (dist < 1e-9) {
        nx = seg.nx;
        nz = seg.nz;
      } else {
        nx = ddx / dist;
        nz = ddz / dist;
      }
    }
    if (dist < R) {
      b.x += nx * (R - dist);
      b.z += nz * (R - dist);
    }
    const vn = b.vx * nx + b.vz * nz;
    if (vn >= 0) return;

    const speed = -vn;
    const e = cushionRestitution(speed);
    // 库鼻接触法线 N = (cosα·n, -sinα)，冲量大小按水平恢复系数折算
    const Jn = (M * (1 + e) * speed) / COS_A;
    // 接触点相对球心：rc = R(-cosα n + sinα ŷ)
    const rcx = -R * COS_A * nx;
    const rcy = R * SIN_A;
    const rcz = -R * COS_A * nz;
    // 接触点速度 u = v + ω × rc
    const ux = b.vx + b.wy * rcz - b.wz * rcy;
    const uy = b.vy + b.wz * rcx - b.wx * rcz;
    const uz = b.vz + b.wx * rcy - b.wy * rcx;
    const uN = ux * COS_A * nx - uy * SIN_A + uz * COS_A * nz;
    let tx = ux - uN * COS_A * nx;
    let ty = uy + uN * SIN_A;
    let tz = uz - uN * COS_A * nz;
    const ts = Math.hypot(tx, ty, tz);
    let Jt = 0;
    if (ts > 1e-9) {
      tx /= ts;
      ty /= ts;
      tz /= ts;
      Jt = Math.min(MU_CUSHION * Jn, (2 / 7) * M * ts);
    }

    b.vx += (Jn * COS_A * nx - Jt * tx) / M;
    b.vz += (Jn * COS_A * nz - Jt * tz) / M;
    this.applyVertical(b, (-Jn * SIN_A - Jt * ty) / M);
    if (Jt > 0) {
      const kw = (2.5 * Jt) / (M * R * R);
      b.wx += kw * (rcy * -tz - rcz * -ty);
      b.wy += kw * (rcz * -tx - rcx * -tz);
      b.wz += kw * (rcx * -ty - rcy * -tx);
    }

    this.cushioned.add(b.id);
    if (this.firstHit >= 0) this.cushionAfterHit = true;
    this.emit({ type: 'cushion', ball: b.id, speed, x: b.x, z: b.z });
  }

  // ---- 落袋判定 ----
  checkPockets() {
    const pockets = this.table.pockets;
    const balls = this.balls;
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      if (b.state !== MOVING) continue;
      for (let k = 0; k < pockets.length; k++) {
        const p = pockets[k];
        const depth = (b.x - p.mx) * p.dirX + (b.z - p.mz) * p.dirZ;
        if (depth > p.capture) {
          b.state = POCKETED;
          b.airborne = false;
          this.pocketed.push(b.id);
          this.emit({
            type: 'pocket',
            ball: b.id,
            pocket: p.id,
            speed: Math.hypot(b.vx, b.vz),
            x: b.x,
            z: b.z,
          });
          break;
        }
      }
    }
  }
}

// 球心（质点，半径 R）与线段“胶囊体”的首次接触时刻；无接触返回 Infinity。
function segTOI(b, seg, tMax) {
  const rx = b.x - seg.ax;
  const rz = b.z - seg.az;
  const s = rx * seg.nx + rz * seg.nz; // 到线段所在直线的有符号距离（正 = 台面一侧）
  const vn = b.vx * seg.nx + b.vz * seg.nz;
  if (s > R + 0.05 && vn >= 0) return Infinity; // 既远又不靠近
  const u0 = rx * seg.dx + rz * seg.dz;
  const vt = b.vx * seg.dx + b.vz * seg.dz;
  let best = Infinity;

  if (s >= R) {
    if (vn < 0) {
      const t = (R - s) / vn;
      if (t <= tMax) {
        const u = u0 + vt * t;
        if (u >= 0 && u <= seg.len) best = t;
      }
    }
  } else if (u0 >= 0 && u0 <= seg.len && vn < 0) {
    best = 0; // 已经陷入库边且仍在向里运动
  }

  // 两端：与半径 R 的圆求交
  const a = b.vx * b.vx + b.vz * b.vz;
  if (a > 1e-12) {
    for (let end = 0; end < 2; end++) {
      const ex = b.x - (end === 0 ? seg.ax : seg.bx);
      const ez = b.z - (end === 0 ? seg.az : seg.bz);
      const c = ex * ex + ez * ez - R * R;
      if (c <= 0) {
        const beyond = end === 0 ? u0 < 0 : u0 > seg.len;
        if (beyond && ex * b.vx + ez * b.vz < 0) best = 0;
        continue;
      }
      const bq = ex * b.vx + ez * b.vz;
      if (bq >= 0) continue;
      const disc = bq * bq - a * c;
      if (disc < 0) continue;
      const t = (-bq - Math.sqrt(disc)) / a;
      if (t <= tMax && t < best) best = t;
    }
  }
  return best;
}

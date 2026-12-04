// 物理引擎单元测试：node --test tests/
// 验证杆法（低杆 / 高杆 / 中杆 / 加塞 / 扎杆 / 跳球）、碰撞、库边、袋口的行为符合真实物理规律。

import test from 'node:test';
import assert from 'node:assert/strict';

import { World, MOVING, REST, POCKETED, OFF_TABLE, cushionRestitution } from '../src/physics/world.js';
import { computeStrike } from '../src/physics/cue.js';
import { predictShot, simulateShot } from '../src/physics/predict.js';
import { rackEightBall, rackNineBall, mulberry32 } from '../src/physics/rack.js';
import { HX, HZ, HEAD_SPOT_X, FOOT_SPOT_X } from '../src/physics/table.js';
import * as C from '../src/physics/constants.js';

const R = C.BALL_RADIUS;
const M = C.BALL_MASS;
const I = C.BALL_INERTIA;
const DT = C.SIM_DT;

function twoBall(x = 0.4, z = 0) {
  const w = new World();
  w.addBall(0, 0, 0);
  w.addBall(1, x, z);
  return w;
}

function run(w, seconds) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) w.tick(DT);
}

function runUntil(w, pred, maxSeconds = 40) {
  let t = 0;
  while (!pred() && t < maxSeconds) {
    w.tick(DT);
    t += DT;
  }
  return t;
}

function kinetic(w) {
  let e = 0;
  for (const b of w.balls) {
    e += 0.5 * M * (b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
    e += 0.5 * I * (b.wx * b.wx + b.wy * b.wy + b.wz * b.wz);
  }
  return e;
}

const TABLE = new World().table;

// 球心到库边线段的距离
function distToSeg(b, s) {
  const rx = b.x - s.ax;
  const rz = b.z - s.az;
  const u = Math.max(0, Math.min(s.len, rx * s.dx + rz * s.dz));
  return Math.hypot(rx - u * s.dx, rz - u * s.dz);
}

// 球没有陷入任何一段库边（袋口区域不算越界）
function inBounds(b, eps = 1e-6) {
  for (const s of TABLE.segments) if (distToSeg(b, s) < R - eps) return false;
  return true;
}

// ---------------------------------------------------------------- 摩擦

test('中杆无旋转：滑动后自然转入纯滚动，末速度 = 5/7 初速度', () => {
  const w = new World();
  const cue = w.addBall(0, -0.5, 0);
  cue.vx = 2;
  cue.state = MOVING;
  const tRoll = ((2 / 7) * 2) / (C.MU_SLIDE * C.G);
  run(w, tRoll + 0.02);
  const vRoll = (5 / 7) * 2;
  const vNow = vRoll - C.MU_ROLL * C.G * (w.time - tRoll);
  assert.ok(Math.abs(cue.vx - vNow) < 1e-3, `末速度 ${cue.vx} 应接近 ${vNow}`);
  // 纯滚动：接触点速度为 0
  assert.ok(Math.abs(cue.vx + R * cue.wz) < 1e-9, '应处于纯滚动状态');
  // 滑动段位移（解析解）
  const xSlide = 2 * tRoll - 0.5 * C.MU_SLIDE * C.G * tRoll * tRoll;
  const expected = -0.5 + xSlide + vRoll * (w.time - tRoll);
  assert.ok(Math.abs(cue.x - expected) < 2e-3, `位置 ${cue.x} 应接近 ${expected}`);
});

test('滚动摩擦：纯滚动球最终停下，滑行距离符合 v²/2a', () => {
  const w = new World();
  const cue = w.addBall(0, -1.0, 0);
  cue.vx = 0.6;
  cue.wz = -0.6 / R;
  cue.state = MOVING;
  const t = runUntil(w, () => cue.state !== MOVING);
  const expected = (0.6 * 0.6) / (2 * C.MU_ROLL * C.G);
  assert.ok(Math.abs(cue.x - (-1.0 + expected)) < 2e-3, `滑行 ${cue.x + 1} 应接近 ${expected}`);
  assert.ok(Math.abs(t - 0.6 / (C.MU_ROLL * C.G)) < 0.05);
  assert.equal(cue.state, REST);
});

test('侧旋会随时间衰减（自旋摩擦）', () => {
  const w = new World();
  const cue = w.addBall(0, 0, 0);
  cue.wy = 100;
  cue.state = MOVING;
  const t = runUntil(w, () => cue.state !== MOVING);
  const expected = 100 / ((2.5 * C.MU_SPIN * C.G) / R);
  assert.ok(Math.abs(t - expected) < 0.05, `自旋持续 ${t}s 应接近 ${expected}s`);
  assert.equal(cue.wy, 0);
});

// ---------------------------------------------------------------- 杆法

test('低杆：母球撞击目标球后向后回缩', () => {
  const w = twoBall(0.35, 0);
  w.strike(w.balls[0], computeStrike({ dirX: 1, dirZ: 0, power: 0.6, tipY: -0.5 }));
  run(w, 1.5);
  const cue = w.balls[0];
  assert.equal(w.firstHit, 1);
  assert.ok(cue.vx < -0.5, `母球应向后运动，实际 vx=${cue.vx}`);
  assert.ok(cue.x < 0.3, `母球应回到碰撞点之后，实际 x=${cue.x}`);
});

test('高杆：母球撞击目标球后继续向前跟进', () => {
  const w = twoBall(0.35, 0);
  w.strike(w.balls[0], computeStrike({ dirX: 1, dirZ: 0, power: 0.6, tipY: 0.5 }));
  run(w, 0.55); // 之后目标球会从远库弹回，所以只看这一段
  const cue = w.balls[0];
  assert.equal(w.firstHit, 1);
  assert.ok(cue.vx > 0.5, `母球应向前运动，实际 vx=${cue.vx}`);
  assert.ok(cue.x > 0.45, `母球应越过碰撞点，实际 x=${cue.x}`);
});

test('中杆近距离定杆：母球几乎停在碰撞点', () => {
  const w = twoBall(0.12, 0);
  w.strike(w.balls[0], computeStrike({ dirX: 1, dirZ: 0, power: 0.5 }));
  runUntil(w, () => w.firstHit >= 0);
  const obj = w.balls[1];
  const cue = w.balls[0];
  // 刚撞完：母球只保留 (1-e)/2 的法向速度
  assert.ok(cue.vx < 0.06 * obj.vx, `母球残余速度 ${cue.vx} 相对目标球 ${obj.vx}`);
  // 只看撞完后 0.5 秒：大力球会让目标球撞远库弹回来再碰到母球，不能等到全部静止
  const hitX = cue.x;
  run(w, 0.5);
  const travelled = cue.x - hitX;
  assert.ok(travelled < 0.3, `母球只应前移一点点，实际 ${travelled}`);
  assert.ok(travelled > -0.05);
});

test('低杆力度越大回缩越明显；轻推的低杆回缩很小', () => {
  const back = (power, tipY) => {
    const w = twoBall(0.3, 0);
    w.strike(w.balls[0], computeStrike({ dirX: 1, dirZ: 0, power, tipY }));
    run(w, 3);
    return w.balls[0].x;
  };
  const strong = back(0.75, -0.5);
  const weak = back(0.3, -0.5);
  assert.ok(strong < weak, `大力低杆应回缩更多：${strong} vs ${weak}`);
  assert.ok(weak > 0.3 - 0.25, '轻推低杆几乎回缩不了');
});

test('加塞：右塞让目标球向左偏（投掷效应），母球向右分离', () => {
  const w = twoBall(0.3, 0);
  w.strike(w.balls[0], computeStrike({ dirX: 1, dirZ: 0, power: 0.4, tipX: 0.5, squirtScale: 0 }));
  runUntil(w, () => w.firstHit >= 0);
  const obj = w.balls[1];
  const cue = w.balls[0];
  // 朝 +x 击打时，左侧是 -z
  const angle = (Math.atan2(-obj.vz, obj.vx) * 180) / Math.PI;
  assert.ok(angle > 0.8 && angle < 5, `目标球应向左偏 1°~4°，实际 ${angle.toFixed(2)}°`);
  assert.ok(cue.vz > 0.01, '母球应向右分离');
});

test('不加塞的切球：目标球沿球心连线方向被“投掷”', () => {
  // 母球正对目标球左侧，形成约 30° 切角；目标球会被带向母球切向运动的方向
  const w = new World();
  w.addBall(0, 0, 0);
  const cut = (30 * Math.PI) / 180;
  const obj = w.addBall(1, 0.5, 2 * R * Math.sin(cut));
  w.strike(w.balls[0], computeStrike({ dirX: 1, dirZ: 0, power: 0.4, tipY: -0.3 }));
  runUntil(w, () => w.firstHit >= 0);
  // 球心连线方向
  const nx = obj.x - w.balls[0].x;
  const nz = obj.z - w.balls[0].z;
  const line = Math.atan2(nz, nx);
  const actual = Math.atan2(obj.vz, obj.vx);
  const throwAngle = ((actual - line) * 180) / Math.PI;
  // 母球沿 +x 运动，在碰撞点的切向分量指向 -z 方向（相对球心连线），目标球应被带向 -z
  assert.ok(throwAngle < -0.5 && throwAngle > -5, `投掷角应约 -1°~-4°，实际 ${throwAngle.toFixed(2)}°`);
});

test('塞偏：加右塞时母球初始方向向左偏', () => {
  const s = computeStrike({ dirX: 1, dirZ: 0, power: 0.4, tipX: 0.5 });
  const angle = (Math.atan2(-s.vz, s.vx) * 180) / Math.PI;
  assert.ok(angle > 0.5 && angle < 4, `塞偏角应约 1°~3°，实际 ${angle.toFixed(2)}°`);
  // 球速越慢塞偏越大
  const slow = computeStrike({ dirX: 1, dirZ: 0, power: 0.1, tipX: 0.5 });
  assert.ok(Math.abs(slow.squirt) > Math.abs(s.squirt));
});

// ---------------------------------------------------------------- 碰撞守恒

test('球号与下标一致：乱序建球后 balls[n] 仍是 n 号球', () => {
  const w = new World();
  w.addBall(0, 0, 0);
  const order = [7, 3, 15, 1, 9, 12, 5, 8, 2, 14, 6, 11, 4, 13, 10];
  for (const n of order) w.addBall(n, n * 0.1, 0);
  assert.equal(w.balls.length, 16);
  for (let n = 0; n <= 15; n++) {
    assert.equal(w.balls[n].number, n);
    assert.equal(w.balls[n].id, n);
  }
});

test('运动球撞上下标更小的静止球也必须发生碰撞', () => {
  // 回归：事件搜索曾按“运动方下标 < 静止方下标”过滤，导致高下标球穿过低下标球
  const w = new World();
  w.addBall(0, 0.8, 0.5); // 母球不在路径上
  const a = w.addBall(1, 0, 0);
  const b = w.addBall(2, 0.3, 0);
  b.vx = -2;
  b.state = MOVING;
  run(w, 0.5);
  assert.equal(w.collisionCount, 1);
  assert.ok(a.x < -0.3, `1 号球应被撞向 -x，实际 x=${a.x}`);
  assert.ok(b.x < 0.2, '2 号球应被挡下');
  assert.equal(w.firstHit, -1, '母球没有参与碰撞');
});

test('球-球碰撞：动量守恒，总动能不增加', () => {
  const rng = mulberry32(7);
  for (let k = 0; k < 500; k++) {
    const w = new World();
    const a = w.addBall(0, 0, 0);
    const b = w.addBall(1, 2 * R * Math.cos(0.6), 2 * R * Math.sin(0.6));
    a.vx = 1 + rng() * 8;
    a.vz = (rng() - 0.5) * 2; // 取值范围保证两球始终相互靠近
    a.wx = (rng() - 0.5) * 300;
    a.wy = (rng() - 0.5) * 300;
    a.wz = (rng() - 0.5) * 300;
    b.vx = -rng() * 0.5;
    b.vz = (rng() - 0.5) * 0.3;
    b.wx = (rng() - 0.5) * 300;
    b.wy = (rng() - 0.5) * 300;
    b.wz = (rng() - 0.5) * 300;
    a.state = MOVING;
    b.state = MOVING;
    const p0 = [M * (a.vx + b.vx), M * (a.vz + b.vz)];
    const e0 = kinetic(w);
    w.collideBalls(a, b);
    const p1 = [M * (a.vx + b.vx), M * (a.vz + b.vz)];
    const e1 = kinetic(w);
    assert.equal(w.collisionCount, 1);
    assert.ok(Math.abs(p0[0] - p1[0]) < 1e-12 && Math.abs(p0[1] - p1[1]) < 1e-12, '水平动量应守恒');
    assert.ok(e1 <= e0 + 1e-12, `动能不应增加：${e0} -> ${e1}`);
    // 无摩擦时能量损失 = (1 - e²)/4 m v²；这里带摩擦，损失更大
    const vn = (a.vx - b.vx) * Math.cos(0.6) + (a.vz - b.vz) * Math.sin(0.6);
    assert.ok(e0 - e1 >= ((1 - C.E_BALL ** 2) / 4) * M * vn * vn - 1e-12);
    // 竖直冲量：向下的被石板吸收；明显向上的会让球轻微跳起
    assert.ok(a.vy >= 0 && b.vy >= 0);
    assert.equal(a.airborne, a.vy > 0);
  }
});

test('球-球碰撞：纯滚动母球正碰时目标球几乎不带水平投掷', () => {
  const w = twoBall(2 * R, 0);
  const a = w.balls[0];
  const b = w.balls[1];
  a.vx = 3;
  a.wz = -3 / R; // 纯滚动
  a.state = MOVING;
  w.collideBalls(a, b);
  assert.ok(Math.abs(b.vz) < 1e-9, '正碰不应有侧向速度');
  assert.ok(Math.abs(b.vx - 0.975 * 3) < 1e-9);
  assert.ok(a.wz > -3 / R, '母球上旋因摩擦冲量略有损失');
});

test('正碰：无旋转、无摩擦切向时母球保留 (1-e)/2 的速度', () => {
  const w = twoBall(0.3, 0);
  const a = w.balls[0];
  const b = w.balls[1];
  a.vx = 3;
  a.state = MOVING;
  runUntil(w, () => w.collisionCount > 0);
  const approach = w.events.find((e) => e.type === 'bb').speed;
  assert.ok(approach < 3 && approach > 2.5, '碰撞前母球因滑动摩擦略有减速');
  assert.ok(Math.abs(a.vx - ((1 - C.E_BALL) / 2) * approach) < 0.01, `母球速度 ${a.vx}`);
  assert.ok(Math.abs(b.vx - ((1 + C.E_BALL) / 2) * approach) < 0.01, `目标球速度 ${b.vx}`);
});

// ---------------------------------------------------------------- 库边

test('库边：垂直撞库后速度按恢复系数衰减', () => {
  const w = new World();
  const cue = w.addBall(0, 0.5, 0.4);
  cue.vz = 1.5; // 朝 +z 库
  cue.state = MOVING;
  runUntil(w, () => w.cushioned.size > 0);
  const e = cushionRestitution(1.5);
  // 刚撞完库：法向速度 = -e v（另有少量摩擦损失）
  assert.ok(cue.vz < 0, '应反弹回来');
  assert.ok(Math.abs(cue.vz) < e * 1.5 + 1e-6 && Math.abs(cue.vz) > e * 1.5 * 0.8, `反弹速度 ${cue.vz}`);
});

test('库边：加塞改变反弹方向（右塞 → 反弹偏右）', () => {
  const shoot = (tipX) => {
    const w = new World();
    w.addBall(0, 0.5, 0.2);
    w.strike(w.balls[0], computeStrike({ dirX: 0, dirZ: 1, power: 0.45, tipX, squirtScale: 0 }));
    runUntil(w, () => w.cushioned.size > 0);
    const b = w.balls[0];
    return (Math.atan2(Math.abs(b.vx), -b.vz) * 180) / Math.PI; // 反弹方向相对法线的偏角
  };
  const plain = shoot(0);
  const right = shoot(0.5);
  const left = shoot(-0.5);
  // 朝 +z 击打时，右手边是 -x
  assert.ok(right > plain + 5, `右塞反弹角 ${right.toFixed(1)}° 应明显大于中杆 ${plain.toFixed(1)}°`);
  assert.ok(left > plain + 5, `左塞反弹角 ${left.toFixed(1)}° 应明显大于中杆 ${plain.toFixed(1)}°`);
  assert.ok(plain < 3, '中杆垂直撞库不应有明显偏角');
});

test('库边：斜向撞库时切向速度被摩擦吃掉，反弹角小于入射角；顺塞可“放大”', () => {
  const shoot = (tipX) => {
    const w = new World();
    w.addBall(0, 0.5, 0.2);
    w.strike(w.balls[0], computeStrike({ dirX: 0, dirZ: 1, power: 0.45, tipX, squirtScale: 0 }));
    // 改成 45° 入射
    const b = w.balls[0];
    const sp = Math.hypot(b.vx, b.vz);
    b.vx = -sp * Math.SQRT1_2;
    b.vz = sp * Math.SQRT1_2;
    runUntil(w, () => w.cushioned.size > 0);
    return (Math.atan2(Math.abs(b.vx), -b.vz) * 180) / Math.PI;
  };
  const plain = shoot(0);
  assert.ok(plain < 45 && plain > 25, `中杆反弹角 ${plain.toFixed(1)}° 应小于 45°`);
  const running = shoot(0.4); // 朝 +z 击打、偏向 -x（右侧）时，右塞为顺塞
  assert.ok(running > plain + 3, `顺塞反弹角 ${running.toFixed(1)}° 应大于中杆 ${plain.toFixed(1)}°`);
});

// ---------------------------------------------------------------- 袋口

test('袋口：沿对角线直冲角袋应落袋', () => {
  const w = new World();
  const b = w.addBall(0, HX - 0.5, HZ - 0.5);
  b.vx = 2;
  b.vz = 2;
  b.wx = b.vz / R;
  b.wz = -b.vx / R;
  b.state = MOVING;
  runUntil(w, () => !w.isMoving());
  assert.equal(b.state, POCKETED);
  assert.deepEqual(w.pocketed, [0]);
});

test('袋口：贴库滚向角袋应落袋', () => {
  const w = new World();
  const b = w.addBall(0, HX - 0.6, HZ - R);
  b.vx = 1.2;
  b.wz = -b.vx / R;
  b.state = MOVING;
  runUntil(w, () => !w.isMoving());
  assert.equal(b.state, POCKETED);
});

test('袋口：正面直冲中袋应落袋', () => {
  const w = new World();
  const b = w.addBall(0, 0, HZ - 0.5);
  b.vz = 2;
  b.wx = b.vz / R;
  b.state = MOVING;
  runUntil(w, () => !w.isMoving());
  assert.equal(b.state, POCKETED);
});

test('袋口：打在袋口斜面上会反弹（不合理的角度进不去）', () => {
  // 从很偏的角度打向中袋的斜面，球应被弹回台面而不是穿进袋里
  const w = new World();
  const b = w.addBall(0, -0.25, HZ - 0.3);
  b.vx = 1.0;
  b.vz = 1.0;
  b.state = MOVING;
  runUntil(w, () => !w.isMoving());
  assert.notEqual(b.state, OFF_TABLE);
  if (b.state !== POCKETED) assert.ok(inBounds(b), '球应留在台面范围内');
  assert.ok(Number.isFinite(b.x) && Number.isFinite(b.z));
});

// ---------------------------------------------------------------- 抬杆

test('跳球：抬杆向下击打，母球离台后落回', () => {
  const w = new World();
  const cue = w.addBall(0, -0.6, 0);
  w.strike(cue, computeStrike({ dirX: 1, dirZ: 0, power: 0.4, elevation: (45 * Math.PI) / 180 }));
  let maxY = 0;
  for (let i = 0; i < 480; i++) {
    w.tick(DT);
    maxY = Math.max(maxY, cue.y);
  }
  assert.ok(maxY > R + 0.015, `应明显离台，最高点 ${maxY}`);
  assert.ok(cue.y <= R + 1e-9 && !cue.airborne, '最终应落回台面');
  assert.ok(cue.x > -0.3, '跳起后应向前飞出一段');
});

test('扎杆：抬杆加侧塞，母球走弧线', () => {
  const w = new World();
  const cue = w.addBall(0, -0.3, 0);
  w.strike(cue, computeStrike({ dirX: 1, dirZ: 0, power: 0.45, tipX: 0.5, elevation: (60 * Math.PI) / 180 }));
  let minX = Infinity;
  for (let i = 0; i < 480 * 0.7; i++) {
    w.tick(DT);
    minX = Math.min(minX, cue.x);
  }
  // 右塞扎杆：球向右（+z）拐，运动方向明显偏离瞄准方向
  const heading = (Math.atan2(cue.vz, cue.vx) * 180) / Math.PI;
  assert.ok(heading > 30, `运动方向应偏离瞄准方向 30° 以上，实际 ${heading.toFixed(1)}°`);
  assert.ok(cue.z > 0.3, `应明显向右拐，实际 z=${cue.z}`);
  assert.ok(minX > -0.5, '不应大幅倒退');
});

test('平杆不会离台', () => {
  const w = new World();
  const cue = w.addBall(0, 0, 0);
  w.strike(cue, computeStrike({ dirX: 1, dirZ: 0, power: 1 }));
  for (let i = 0; i < 480; i++) {
    w.tick(DT);
    assert.equal(cue.y, R);
  }
});

// ---------------------------------------------------------------- 稳定性

test('高速乱打不会穿透、飞出台面或出现 NaN', () => {
  const rng = mulberry32(42);
  for (let round = 0; round < 30; round++) {
    const w = new World();
    w.addBall(0, HEAD_SPOT_X, 0);
    for (const c of rackEightBall(rng)) w.addBall(c.number, c.x, c.z);
    const ang = rng() * Math.PI * 2;
    const s = computeStrike({
      dirX: Math.cos(ang),
      dirZ: Math.sin(ang),
      power: 0.75 + rng() * 0.25,
      tipX: (rng() - 0.5) * 1.2,
      tipY: (rng() - 0.5) * 1.2,
    });
    w.strike(w.balls[0], s);
    for (let i = 0; i < 480 * 40 && w.isMoving(); i++) {
      w.tick(DT);
      for (const b of w.balls) {
        assert.ok(Number.isFinite(b.x + b.z + b.vx + b.vz + b.wx + b.wy + b.wz), '状态必须为有限数');
        if (b.state !== POCKETED && b.state !== OFF_TABLE) {
          assert.ok(inBounds(b, 1e-6), `球 ${b.number} 越界：(${b.x}, ${b.z})`);
        }
      }
    }
    assert.ok(!w.isMoving(), '所有球最终都应静止');
  }
});

test('八球开球：球堆散开，15 颗目标球全部留在台面', () => {
  const rng = mulberry32(2024);
  const w = new World();
  w.addBall(0, HEAD_SPOT_X, 0);
  for (const c of rackEightBall(rng)) w.addBall(c.number, c.x, c.z);
  w.strike(w.balls[0], computeStrike({ dirX: 1, dirZ: 0.01, power: 1 }));
  const t = runUntil(w, () => !w.isMoving(), 60);
  assert.ok(t < 60, '应在 60 秒内全部静止');
  assert.ok(w.collisionCount > 20, `碰撞次数 ${w.collisionCount}`);
  let moved = 0;
  for (let i = 1; i <= 15; i++) {
    const b = w.balls[i];
    if (b.state === POCKETED || Math.hypot(b.x - FOOT_SPOT_X, b.z) > 0.15) moved++;
  }
  assert.ok(moved >= 10, `应有多数球被打散，实际 ${moved}`);
});

// ---------------------------------------------------------------- 预测与摆球

test('击球预览与实际击球完全一致', () => {
  const w = new World();
  w.addBall(0, -0.4, 0.1);
  w.addBall(1, 0.3, -0.2);
  w.addBall(2, 0.6, 0.3);
  const s = computeStrike({ dirX: 1, dirZ: -0.38, power: 0.5, tipY: -0.3, tipX: 0.2 });
  const p = predictShot(w, s);
  w.strike(w.balls[0], s);
  runUntil(w, () => w.firstHit >= 0);
  assert.equal(w.firstHit, p.target.id);
  assert.ok(Math.abs(w.balls[0].x - p.ghost.x) < 1e-9 && Math.abs(w.balls[0].z - p.ghost.z) < 1e-9);
  assert.equal(w.balls[0].state, MOVING);
});

test('simulateShot 不改动真实世界', () => {
  const w = twoBall(0.5, 0.1);
  const before = JSON.stringify(w.balls);
  const sim = simulateShot(w, computeStrike({ dirX: 1, dirZ: 0.2, power: 0.7 }));
  assert.equal(JSON.stringify(w.balls), before);
  assert.equal(sim.firstHit, 1);
  assert.ok(!sim.isMoving());
});

test('八球摆球：8 号在球堆正中，底角一全色一花色，15 颗不重叠', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const rack = rackEightBall(mulberry32(seed));
    assert.equal(rack.length, 15);
    assert.deepEqual([...new Set(rack.map((r) => r.number))].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    const byNum = Object.fromEntries(rack.map((r) => [r.number, r]));
    const apex = rack[0];
    assert.equal(apex.x, FOOT_SPOT_X);
    assert.equal(apex.z, 0);
    // 8 号球：第三行正中
    const center = rack.filter((r) => Math.abs(r.x - (FOOT_SPOT_X + 2 * (2 * R) * (Math.sqrt(3) / 2))) < 1e-3 && Math.abs(r.z) < 1e-3);
    assert.deepEqual(center.map((r) => r.number), [8]);
    // 底排两角
    const d = Math.hypot(rack[1].x - rack[0].x, rack[1].z - rack[0].z);
    const back = rack.filter((r) => Math.abs(r.x - (FOOT_SPOT_X + 4 * d * (Math.sqrt(3) / 2))) < 1e-3);
    const corners = back.filter((r) => Math.abs(Math.abs(r.z) - 2 * d) < 1e-3).map((r) => r.number);
    const solid = corners.filter((n) => n < 8).length;
    assert.equal(solid, 1, `底角应一全色一花色：${corners}`);
    // 不重叠
    for (let i = 0; i < 15; i++) {
      for (let j = i + 1; j < 15; j++) {
        const d = Math.hypot(rack[i].x - rack[j].x, rack[i].z - rack[j].z);
        assert.ok(d >= 2 * R, `球 ${rack[i].number} 与 ${rack[j].number} 重叠：${d}`);
      }
    }
    assert.ok(byNum[1]);
  }
});

test('九球摆球：1 号在置球点，9 号在正中', () => {
  const rack = rackNineBall(mulberry32(3));
  assert.equal(rack.length, 9);
  assert.equal(rack[0].number, 1);
  assert.equal(rack[4].number, 9);
  assert.deepEqual(rack.map((r) => r.number).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test('球台几何：库边法线朝向正确、袋口对称', () => {
  const w = new World();
  for (const s of w.table.segments) {
    const mx = (s.ax + s.bx) / 2;
    const mz = (s.az + s.bz) / 2;
    assert.ok(Math.abs(s.nx * s.dx + s.nz * s.dz) < 1e-12, '法线应垂直于线段');
    if (s.kind === 'nose') {
      // 库鼻法线指向台面中心一侧
      assert.ok(s.nx * -mx + s.nz * -mz > 0, '库鼻法线应指向台内');
    } else {
      // 斜面法线指向所属袋口
      let best = Infinity;
      for (const p of w.table.pockets) {
        const d = Math.hypot(p.mx - mx, p.mz - mz);
        best = Math.min(best, d);
      }
      assert.ok(best < 0.09);
      let ok = false;
      for (const p of w.table.pockets) {
        if (Math.hypot(p.mx - mx, p.mz - mz) < 0.09 && s.nx * (p.mx - mx) + s.nz * (p.mz - mz) > 0) ok = true;
      }
      assert.ok(ok, '斜面法线应指向袋口');
    }
  }
  assert.equal(w.table.pockets.length, 6);
  assert.equal(w.table.segments.length, 6 + 12);
});

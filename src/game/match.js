// 对局：把物理世界、规则、球堆与回合流程串起来。
// 状态：idle → placing（自由球摆放）→ aiming → simulating → … → over

import { BALL_RADIUS as R } from '../physics/constants.js';
import { HX, HZ, HEAD_SPOT_X } from '../physics/table.js';
import { POCKETED, OFF_TABLE, REST } from '../physics/world.js';
import { rackEightBall, rackNineBall, mulberry32 } from '../physics/rack.js';
import { EightBallRules, NineBallRules, PracticeRules, findFreeSpot, respotBall } from './rules.js';

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export class Match {
  constructor(world) {
    this.world = world;
    this.rules = new EightBallRules();
    this.players = [];
    this.mode = '8ball';
    this.state = 'idle';
    this.ballInHand = null; // null | 'kitchen' | 'anywhere'
    this.legalBefore = [];
    this.result = null;
    this.shotCount = 0;
    this.seed = 1;
  }

  start({ mode = '8ball', players, seed = Date.now() }) {
    this.mode = mode;
    const Rules = { '8ball': EightBallRules, '9ball': NineBallRules, practice: PracticeRules }[mode] ?? EightBallRules;
    this.rules = new Rules();
    this.players = players;
    this.state = 'placing';
    this.ballInHand = 'kitchen';
    this.result = null;
    this.shotCount = 0;
    this.practiceLayout = null;
    this.seed = seed;
    const rng = mulberry32(seed);
    const w = this.world;
    w.clear();
    w.addBall(0, HEAD_SPOT_X, 0);
    if (mode === 'practice') {
      w.addBall(1, HEAD_SPOT_X + 0.35, 0);
      w.addBall(2, HX / 2, 0.2);
      this.state = 'aiming';
      this.ballInHand = null;
      return;
    }
    const rack = mode === '9ball' ? rackNineBall(rng) : rackEightBall(rng);
    for (const c of rack) w.addBall(c.number, c.x, c.z);
  }

  get turn() {
    return this.rules.current;
  }

  get currentPlayer() {
    return this.players[this.rules.current];
  }

  get isOver() {
    return this.rules.over;
  }

  legalTargets() {
    return this.rules.legalTargets(this.world, this.rules.current);
  }

  // ---- 自由球 ----
  repositionPracticeCue() {
    if (this.mode !== 'practice' || this.state !== 'aiming') return false;
    this.state = 'placing';
    this.ballInHand = 'anywhere';
    return true;
  }

  retryPracticeShot() {
    if (!this.practiceLayout || !['placing', 'aiming'].includes(this.state)) return false;
    for (const [i, ball] of this.world.balls.entries()) {
      ball.stop();
      Object.assign(ball, this.practiceLayout[i]);
    }
    this.state = 'aiming';
    this.ballInHand = null;
    return true;
  }

  canPlaceCue(x, z) {
    if (Math.abs(x) > HX - R - 0.003 || Math.abs(z) > HZ - R - 0.003) return false;
    if (this.ballInHand === 'kitchen' && x > -HX / 2) return false; // 开球区：母球须在开球线之后
    for (const b of this.world.balls) {
      if (b.number === 0 || b.state === POCKETED || b.state === OFF_TABLE) continue;
      if (Math.hypot(b.x - x, b.z - z) < 2 * R + 0.003) return false;
    }
    return true;
  }

  // 把母球挪到 (x, z)（仅在摆放阶段生效）
  moveCue(x, z) {
    if (this.state !== 'placing') return false;
    x = clamp(x, -HX + R + 0.003, HX - R - 0.003);
    z = clamp(z, -HZ + R + 0.003, HZ - R - 0.003);
    if (!this.canPlaceCue(x, z)) return false;
    const cue = this.world.balls[0];
    cue.x = x;
    cue.z = z;
    cue.stop();
    cue.state = REST;
    return true;
  }

  placeCue(x, z) {
    if (!this.moveCue(x, z)) return false;
    this.state = 'aiming';
    this.ballInHand = null;
    return true;
  }

  // ---- 击球 ----
  shoot(strike) {
    if (this.state !== 'aiming') return false;
    this.legalBefore = this.legalTargets();
    if (this.mode === 'practice') {
      this.practiceLayout = this.world.balls.map(({ x, z }) => ({ x, z }));
    }
    this.world.strike(this.world.balls[0], strike);
    this.state = 'simulating';
    this.shotCount++;
    return true;
  }

  // 物理推进后调用；所有球静止时结算本杆
  poll() {
    if (this.state !== 'simulating' || this.world.isMoving()) return null;
    return this.finishShot();
  }

  finishShot() {
    const w = this.world;
    const shot = {
      firstHit: w.firstHit,
      pocketed: w.pocketed.slice(),
      offTable: w.offTable.slice(),
      cushionAfterHit: w.cushionAfterHit,
      legal: this.legalBefore,
    };
    const res = this.rules.evaluate(w, shot);

    for (const n of res.respot) respotBall(w, n);
    const cue = w.balls[0];
    if (cue.state === POCKETED || cue.state === OFF_TABLE) {
      cue.stop();
      cue.state = REST;
      const [x, z] = findFreeSpot(w, HEAD_SPOT_X, 0, 0);
      cue.x = x;
      cue.z = z;
    }

    if (res.over) {
      this.state = 'over';
      this.ballInHand = null;
    } else if (res.ballInHand) {
      this.state = 'placing';
      this.ballInHand = res.ballInHand;
    } else {
      this.state = 'aiming';
      this.ballInHand = null;
    }
    this.result = res;
    return res;
  }
}

// 八球 / 九球规则判定。纯逻辑：输入是物理世界与本杆的碰撞记录，输出是判罚结果。
// 约定：球 id = 球号，0 号为母球。

import { BALL_RADIUS as R } from '../physics/constants.js';
import { HX, HZ, FOOT_SPOT_X } from '../physics/table.js';
import { POCKETED, OFF_TABLE, REST } from '../physics/world.js';

export const isSolid = (n) => n >= 1 && n <= 7;
export const isStripe = (n) => n >= 9 && n <= 15;
export const groupOf = (n) => (isSolid(n) ? 'solids' : isStripe(n) ? 'stripes' : null);
export const otherGroup = (g) => (g === 'solids' ? 'stripes' : 'solids');
export const GROUP_NAME = { solids: '全色球', stripes: '花色球' };

export const FOUL_TEXT = {
  scratch: '母球落袋',
  'no-hit': '没有碰到任何球',
  'wrong-first': '先碰到了不能打的球',
  'no-rail': '碰球后没有球吃库',
  'off-table': '球跳出了球台',
};

export function ballsOnTable(world) {
  const out = [];
  for (const b of world.balls) {
    if (b.number > 0 && b.state !== POCKETED && b.state !== OFF_TABLE) out.push(b.number);
  }
  return out;
}

// 在台面上找一处空位放球：从 (x, z) 开始沿长边向两端逐个球位搜索
export function findFreeSpot(world, x, z, ignoreNumber = -1) {
  const lim = R + 0.004;
  const free = (px, pz) => {
    if (Math.abs(px) > HX - lim || Math.abs(pz) > HZ - lim) return false;
    for (const b of world.balls) {
      if (b.state === POCKETED || b.state === OFF_TABLE || b.number === ignoreNumber) continue;
      if (Math.hypot(b.x - px, b.z - pz) < 2 * R + 0.002) return false;
    }
    return true;
  };
  if (free(x, z)) return [x, z];
  const step = 2 * R + 0.003;
  for (let i = 1; i < 80; i++) if (free(x + i * step, z)) return [x + i * step, z];
  for (let i = 1; i < 80; i++) if (free(x - i * step, z)) return [x - i * step, z];
  for (const pz of [0.2, -0.2, 0.4, -0.4]) {
    for (let i = 0; i < 80; i++) if (free(x + i * step, pz)) return [x + i * step, pz];
  }
  return [x, z];
}

export function respotBall(world, number) {
  const b = world.balls[number];
  if (!b) return;
  const [x, z] = findFreeSpot(world, FOOT_SPOT_X, 0, number);
  b.x = x;
  b.z = z;
  b.stop();
  b.state = REST;
}

function emptyResult() {
  return {
    foul: null, // 犯规类型
    foulText: '',
    respot: [], // 需要放回置球点的球
    ballInHand: null, // 'kitchen' | 'anywhere' | null
    turnChange: false,
    over: false,
    winner: -1,
    reason: '',
    groupAssigned: null,
    pocketed: [],
  };
}

function classifyFoul(shot, cueLost, jumped) {
  if (cueLost) return 'scratch';
  if (jumped.length) return 'off-table';
  if (shot.firstHit < 0) return 'no-hit';
  if (!shot.legal.includes(shot.firstHit)) return 'wrong-first';
  if (shot.pocketed.length === 0 && !shot.cushionAfterHit) return 'no-rail';
  return null;
}

export class PracticeRules {
  name = 'practice';
  current = 0;
  over = false;

  legalTargets(world) {
    return ballsOnTable(world);
  }

  evaluate(world, shot) {
    const res = emptyResult();
    res.pocketed = shot.pocketed.filter((n) => n > 0);
    res.respot = [...res.pocketed, ...shot.offTable.filter((n) => n > 0)];
    if (shot.pocketed.includes(0) || shot.offTable.includes(0)) res.ballInHand = 'anywhere';
    return res;
  }
}

// ------------------------------------------------------------------ 八球
export class EightBallRules {
  constructor() {
    this.reset();
  }

  get name() {
    return '8ball';
  }

  reset() {
    this.phase = 'break'; // break → open（未定组）→ play
    this.groups = [null, null];
    this.current = 0;
    this.over = false;
    this.winner = -1;
  }

  // 击球方可以首先碰的球
  legalTargets(world, player = this.current) {
    const on = ballsOnTable(world);
    if (this.phase === 'break') return on;
    const g = this.groups[player];
    if (!g) return on.filter((n) => n !== 8);
    const own = on.filter((n) => groupOf(n) === g);
    return own.length ? own : [8];
  }

  // shot: { firstHit, pocketed[], cushionAfterHit, offTable[], legal[]（击球前的合法目标） }
  evaluate(world, shot) {
    const res = emptyResult();
    const me = this.current;
    const opp = 1 - me;
    const cueLost = shot.pocketed.includes(0) || shot.offTable.includes(0);
    const objPocketed = shot.pocketed.filter((n) => n > 0);
    const jumped = shot.offTable.filter((n) => n > 0);
    const eightDown = shot.pocketed.includes(8);
    res.pocketed = objPocketed;

    let foul = null;
    if (this.phase === 'break') {
      // 开球：只判母球落袋 / 空杆 / 球出界
      if (cueLost) foul = 'scratch';
      else if (jumped.length) foul = 'off-table';
      else if (shot.firstHit < 0) foul = 'no-hit';
    } else {
      foul = classifyFoul(shot, cueLost, jumped);
    }

    if (this.phase === 'break') {
      if (eightDown) res.respot.push(8); // 开球进 8 号球：放回置球点
      this.phase = 'open';
      res.foul = foul;
      if (!foul && objPocketed.filter((n) => n !== 8).length === 0) res.turnChange = true;
    } else if (eightDown) {
      // 8 号球落袋：已清完本组且无犯规才算赢
      const clearedBefore = this.phase === 'play' && shot.legal.length === 1 && shot.legal[0] === 8;
      res.over = true;
      res.foul = foul;
      if (!foul && clearedBefore) {
        res.winner = me;
        res.reason = '清台后打进 8 号球';
      } else {
        res.winner = opp;
        res.reason = foul ? `打进 8 号球的同时${FOUL_TEXT[foul]}` : '本组未清完就打进了 8 号球';
      }
    } else if (foul) {
      res.foul = foul;
    } else {
      if (this.phase === 'open' && objPocketed.length) {
        // 定组：按第一颗落袋的球
        const g = groupOf(objPocketed[0]);
        this.groups[me] = g;
        this.groups[opp] = otherGroup(g);
        this.phase = 'play';
        res.groupAssigned = g;
      }
      const mine =
        this.phase === 'play'
          ? objPocketed.filter((n) => groupOf(n) === this.groups[me]).length
          : objPocketed.length;
      if (mine === 0) res.turnChange = true;
    }

    for (const n of jumped) if (!res.respot.includes(n)) res.respot.push(n);
    if (res.foul) {
      res.foulText = FOUL_TEXT[res.foul];
      res.turnChange = true;
      res.ballInHand = 'anywhere';
    }
    if (res.over) {
      this.over = true;
      this.winner = res.winner;
    } else if (res.turnChange) {
      this.current = opp;
    }
    return res;
  }
}

// ------------------------------------------------------------------ 九球
export class NineBallRules {
  constructor() {
    this.reset();
  }

  get name() {
    return '9ball';
  }

  reset() {
    this.phase = 'break';
    this.current = 0;
    this.fouls = [0, 0]; // 连续犯规次数
    this.over = false;
    this.winner = -1;
  }

  legalTargets(world) {
    const on = ballsOnTable(world);
    return on.length ? [Math.min(...on)] : [];
  }

  evaluate(world, shot) {
    const res = emptyResult();
    const me = this.current;
    const opp = 1 - me;
    const cueLost = shot.pocketed.includes(0) || shot.offTable.includes(0);
    const objPocketed = shot.pocketed.filter((n) => n > 0);
    const jumped = shot.offTable.filter((n) => n > 0);
    const nineDown = shot.pocketed.includes(9);
    res.pocketed = objPocketed;

    // 本杆之前台面上最小号球（可能正好在本杆落袋）
    const lowest = Math.min(...ballsOnTable(world).concat(objPocketed));
    let foul = classifyFoul(shot, cueLost, jumped);
    if (!foul && shot.firstHit !== lowest) foul = 'wrong-first';
    res.foul = foul;

    if (foul) this.fouls[me]++;
    else this.fouls[me] = 0;

    if (nineDown) {
      if (!foul) {
        res.over = true;
        res.winner = me;
        res.reason = '打进 9 号球';
      } else {
        res.respot.push(9); // 犯规的同时打进 9 号球：放回置球点
      }
    }
    if (!res.over && this.fouls[me] >= 3) {
      res.over = true;
      res.winner = opp;
      res.foul = foul;
      res.reason = '连续三次犯规';
    }

    for (const n of jumped) if (!res.respot.includes(n)) res.respot.push(n);
    if (res.foul) {
      res.foulText = FOUL_TEXT[res.foul];
      res.turnChange = true;
      res.ballInHand = 'anywhere';
    }
    if (res.over) {
      this.over = true;
      this.winner = res.winner;
    } else {
      if (foul || objPocketed.length === 0) res.turnChange = true;
      if (res.turnChange) this.current = opp;
    }
    this.phase = 'play';
    return res;
  }
}

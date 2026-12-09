// 规则、对局流程与电脑对手的测试：node --test tests/

import test from 'node:test';
import assert from 'node:assert/strict';

import { World, POCKETED, REST } from '../src/physics/world.js';
import { computeStrike } from '../src/physics/cue.js';
import { simulateShot } from '../src/physics/predict.js';
import { mulberry32 } from '../src/physics/rack.js';
import { HX, HZ, HEAD_SPOT_X } from '../src/physics/table.js';
import { BALL_RADIUS as R } from '../src/physics/constants.js';
import { EightBallRules, NineBallRules } from '../src/game/rules.js';
import { Match } from '../src/game/match.js';
import { PoolAI, planShots } from '../src/game/ai.js';

// 造一个只有指定球在台面上的世界（其余球视为已落袋）
function table(balls, cue = [-0.5, 0]) {
  const w = new World();
  w.addBall(0, cue[0], cue[1]);
  for (let n = 1; n <= 15; n++) {
    const found = balls.find((b) => b[0] === n);
    if (found) w.addBall(n, found[1], found[2]);
    else {
      const b = w.addBall(n, 0, 0);
      b.state = POCKETED;
    }
  }
  return w;
}

function shot(legal, o = {}) {
  return {
    firstHit: o.firstHit ?? -1,
    pocketed: o.pocketed ?? [],
    cushionAfterHit: o.cushionAfterHit ?? true,
    offTable: o.offTable ?? [],
    legal,
  };
}

// ------------------------------------------------------------------ 八球

test('八球：开球打进全色球 → 继续击球，台面仍未定组', () => {
  const rules = new EightBallRules();
  const w = table([[1, 0.5, 0]]);
  const legal = rules.legalTargets(w);
  const res = rules.evaluate(w, shot(legal, { firstHit: 1, pocketed: [1] }));
  assert.equal(res.foul, null);
  assert.equal(res.turnChange, false);
  assert.equal(res.groupAssigned, null);
  assert.equal(rules.phase, 'open');
  assert.equal(rules.current, 0);
});

test('八球：开球母球落袋 → 犯规，对手自由球；8 号球进袋则放回', () => {
  const rules = new EightBallRules();
  const w = table([[8, 0.5, 0]]);
  const res = rules.evaluate(w, shot([8], { firstHit: 8, pocketed: [8, 0], cushionAfterHit: true }));
  assert.equal(res.foul, 'scratch');
  assert.deepEqual(res.respot, [8]);
  assert.equal(res.ballInHand, 'anywhere');
  assert.equal(res.turnChange, true);
  assert.equal(rules.current, 1);
  assert.equal(rules.phase, 'open');
});

test('八球：开球没进球 → 换人', () => {
  const rules = new EightBallRules();
  const w = table([[1, 0.5, 0]]);
  const res = rules.evaluate(w, shot([1], { firstHit: 1 }));
  assert.equal(res.foul, null);
  assert.equal(res.turnChange, true);
  assert.equal(rules.current, 1);
});

test('八球：未定组时打进花色球 → 击球方为花色组', () => {
  const rules = new EightBallRules();
  const w = table([[9, 0.5, 0], [1, 0.2, 0.3]]);
  rules.phase = 'open';
  const res = rules.evaluate(w, shot([9, 1], { firstHit: 9, pocketed: [9] }));
  assert.equal(res.groupAssigned, 'stripes');
  assert.deepEqual(rules.groups, ['stripes', 'solids']);
  assert.equal(res.turnChange, false);
  assert.deepEqual(rules.legalTargets(w, 0), [9]);
  assert.deepEqual(rules.legalTargets(w, 1), [1]);
});

test('八球：未定组时先碰 8 号球 → 犯规', () => {
  const rules = new EightBallRules();
  const w = table([[8, 0.5, 0], [1, 0.2, 0.3]]);
  rules.phase = 'open';
  const legal = rules.legalTargets(w);
  assert.ok(!legal.includes(8));
  const res = rules.evaluate(w, shot(legal, { firstHit: 8 }));
  assert.equal(res.foul, 'wrong-first');
  assert.equal(res.ballInHand, 'anywhere');
  assert.equal(rules.current, 1);
});

test('八球：已定组后先碰对方的球 → 犯规', () => {
  const rules = new EightBallRules();
  const w = table([[1, 0.5, 0], [9, 0.2, 0.3], [8, 0, 0.3]]);
  rules.phase = 'play';
  rules.groups = ['solids', 'stripes'];
  const res = rules.evaluate(w, shot([1], { firstHit: 9 }));
  assert.equal(res.foul, 'wrong-first');
  assert.equal(rules.current, 1);
});

test('八球：碰球后没有球吃库也没进球 → 犯规', () => {
  const rules = new EightBallRules();
  const w = table([[1, 0.5, 0]]);
  rules.phase = 'open';
  const res = rules.evaluate(w, shot([1], { firstHit: 1, cushionAfterHit: false }));
  assert.equal(res.foul, 'no-rail');
});

test('八球：空杆 → 犯规', () => {
  const rules = new EightBallRules();
  const w = table([[1, 0.5, 0]]);
  rules.phase = 'open';
  const res = rules.evaluate(w, shot([1], { firstHit: -1 }));
  assert.equal(res.foul, 'no-hit');
});

test('八球：打进本组球 → 继续；没进球 → 换人', () => {
  const rules = new EightBallRules();
  const w = table([[1, 0.5, 0], [2, 0.3, 0.3]]);
  rules.phase = 'play';
  rules.groups = ['solids', 'stripes'];
  let res = rules.evaluate(w, shot([1, 2], { firstHit: 1, pocketed: [1] }));
  assert.equal(res.turnChange, false);
  assert.equal(rules.current, 0);
  w.balls[1].state = POCKETED;
  res = rules.evaluate(w, shot([2], { firstHit: 2 }));
  assert.equal(res.turnChange, true);
  assert.equal(rules.current, 1);
});

test('八球：本组未清完就打进 8 号球 → 判负', () => {
  const rules = new EightBallRules();
  const w = table([[1, 0.5, 0], [8, 0.2, 0.3]]);
  rules.phase = 'play';
  rules.groups = ['solids', 'stripes'];
  const res = rules.evaluate(w, shot([1], { firstHit: 8, pocketed: [8] }));
  assert.equal(res.over, true);
  assert.equal(res.winner, 1);
  assert.equal(rules.winner, 1);
  assert.ok(res.reason.includes('8 号球'));
});

test('八球：清完本组后合法打进 8 号球 → 获胜', () => {
  const rules = new EightBallRules();
  const w = table([[8, 0.5, 0]]);
  rules.phase = 'play';
  rules.groups = ['solids', 'stripes'];
  const legal = rules.legalTargets(w);
  assert.deepEqual(legal, [8]);
  const res = rules.evaluate(w, shot(legal, { firstHit: 8, pocketed: [8] }));
  assert.equal(res.over, true);
  assert.equal(res.winner, 0);
  assert.equal(res.foul, null);
});

test('八球：打进 8 号球的同时母球落袋 → 判负', () => {
  const rules = new EightBallRules();
  const w = table([[8, 0.5, 0]]);
  rules.phase = 'play';
  rules.groups = ['solids', 'stripes'];
  const res = rules.evaluate(w, shot([8], { firstHit: 8, pocketed: [8, 0] }));
  assert.equal(res.over, true);
  assert.equal(res.winner, 1);
  assert.equal(res.foul, 'scratch');
});

test('八球：把最后一颗本组球和 8 号球一杆打进 → 判负', () => {
  const rules = new EightBallRules();
  const w = table([[1, 0.5, 0], [8, 0.2, 0.3]]);
  rules.phase = 'play';
  rules.groups = ['solids', 'stripes'];
  const res = rules.evaluate(w, shot([1], { firstHit: 1, pocketed: [1, 8] }));
  assert.equal(res.over, true);
  assert.equal(res.winner, 1);
});

test('八球：球跳出球台 → 犯规并放回置球点', () => {
  const rules = new EightBallRules();
  const w = table([[1, 0.5, 0]]);
  rules.phase = 'open';
  const res = rules.evaluate(w, shot([1], { firstHit: 1, offTable: [1] }));
  assert.equal(res.foul, 'off-table');
  assert.deepEqual(res.respot, [1]);
});

// ------------------------------------------------------------------ 九球

test('九球：必须先碰台面上最小号球', () => {
  const rules = new NineBallRules();
  const w = table([[1, 0.5, 0], [2, 0.2, 0.3]]);
  assert.deepEqual(rules.legalTargets(w), [1]);
  let res = rules.evaluate(w, shot([1], { firstHit: 2 }));
  assert.equal(res.foul, 'wrong-first');
  assert.equal(rules.current, 1);
  // 下一位合法打进 1 号 → 继续
  res = rules.evaluate(w, shot([1], { firstHit: 1, pocketed: [1] }));
  assert.equal(res.foul, null);
  assert.equal(res.turnChange, false);
  assert.equal(rules.current, 1);
  // 1 号落袋后，最小号球变成 2 号
  w.balls[1].state = POCKETED;
  assert.deepEqual(rules.legalTargets(w), [2]);
});

test('九球：打进 9 号球即获胜', () => {
  const rules = new NineBallRules();
  const w = table([[1, 0.5, 0], [9, 0.2, 0.3]]);
  const res = rules.evaluate(w, shot([1], { firstHit: 1, pocketed: [1, 9] }));
  assert.equal(res.over, true);
  assert.equal(res.winner, 0);
});

test('九球：犯规的同时打进 9 号球 → 9 号放回，对手自由球', () => {
  const rules = new NineBallRules();
  const w = table([[1, 0.5, 0], [9, 0.2, 0.3]]);
  const res = rules.evaluate(w, shot([1], { firstHit: 1, pocketed: [9, 0] }));
  assert.equal(res.over, false);
  assert.equal(res.foul, 'scratch');
  assert.equal(res.foulText, '母球落袋');
  assert.deepEqual(res.respot, [9]);
  assert.equal(res.ballInHand, 'anywhere');
  assert.equal(rules.current, 1);
});

test('九球：开球打进 9 号球 → 获胜', () => {
  const rules = new NineBallRules();
  const w = table([[1, 0.5, 0], [9, 0.2, 0.3]]);
  const res = rules.evaluate(w, shot([1], { firstHit: 1, pocketed: [9] }));
  assert.equal(res.over, true);
  assert.equal(res.winner, 0);
});

test('九球：连续三次犯规 → 判负', () => {
  const rules = new NineBallRules();
  const w = table([[1, 0.5, 0]]);
  // 每次犯规都会换人；这里让同一方连续犯规三次
  let res = rules.evaluate(w, shot([1], { firstHit: -1 }));
  assert.equal(res.foul, 'no-hit');
  assert.equal(res.over, false);
  rules.current = 0;
  res = rules.evaluate(w, shot([1], { firstHit: -1 }));
  assert.equal(res.over, false);
  rules.current = 0;
  res = rules.evaluate(w, shot([1], { firstHit: -1 }));
  assert.equal(res.over, true);
  assert.equal(res.winner, 1);
  assert.ok(res.reason.includes('三次'));
});

test('九球：合法击球会清零连续犯规计数', () => {
  const rules = new NineBallRules();
  const w = table([[1, 0.5, 0]]);
  rules.evaluate(w, shot([1], { firstHit: -1 }));
  rules.current = 0;
  rules.evaluate(w, shot([1], { firstHit: -1 }));
  assert.equal(rules.fouls[0], 2);
  rules.current = 0;
  rules.evaluate(w, shot([1], { firstHit: 1 }));
  assert.equal(rules.fouls[0], 0);
});

// ------------------------------------------------------------------ 对局流程

test('对局：开球时母球只能在开球区摆放', () => {
  const m = new Match(new World());
  m.start({ mode: '8ball', players: [{ name: 'A' }, { name: 'B' }], seed: 1 });
  assert.equal(m.world.balls.length, 16);
  assert.equal(m.state, 'placing');
  assert.equal(m.ballInHand, 'kitchen');
  assert.ok(m.canPlaceCue(-HX / 2, 0.2));
  assert.ok(!m.canPlaceCue(HX / 2, 0), '置球点一侧不能放');
  assert.ok(!m.canPlaceCue(-HX / 2, HZ), '不能放到库边上');
  assert.ok(!m.canPlaceCue(m.world.balls[1].x, m.world.balls[1].z), '不能与球重叠');
  assert.ok(!m.placeCue(-HX / 2 + 0.1, 0.15), '开球线之前不能放');
  assert.equal(m.state, 'placing');
  assert.ok(m.placeCue(-HX / 2 - 0.1, 0.15));
  assert.equal(m.state, 'aiming');
  assert.equal(m.world.balls[0].x, -HX / 2 - 0.1);
});

test('对局：一杆完整的击球流程（物理 → 结算 → 轮换）', () => {
  const m = new Match(new World());
  m.start({ mode: '8ball', players: [{ name: 'A' }, { name: 'B' }], seed: 2 });
  m.placeCue(HEAD_SPOT_X, 0);
  // 轻推：碰不到球堆 → 空杆犯规 → 对手自由球
  assert.ok(m.shoot(computeStrike({ dirX: -1, dirZ: 0.3, power: 0.12 })));
  assert.equal(m.state, 'simulating');
  let res = null;
  for (let i = 0; i < 480 * 60 && !res; i++) {
    m.world.tick(1 / 480);
    res = m.poll();
  }
  assert.ok(res, '应结算');
  assert.equal(res.foul, 'no-hit');
  assert.equal(m.state, 'placing');
  assert.equal(m.turn, 1);
  assert.equal(m.ballInHand, 'anywhere');
  assert.ok(m.canPlaceCue(HX / 2, 0.3), '自由球可以放在台面任意位置');
});

test('对局：母球落袋后回到台面等待摆放', () => {
  const m = new Match(new World());
  m.start({ mode: '8ball', players: [{ name: 'A' }, { name: 'B' }], seed: 3 });
  m.placeCue(HEAD_SPOT_X, 0);
  // 把母球直接打进角袋
  m.world.balls[0].x = HX - 0.25;
  m.world.balls[0].z = HZ - 0.25;
  m.shoot(computeStrike({ dirX: 1, dirZ: 1, power: 0.4 }));
  let res = null;
  for (let i = 0; i < 480 * 30 && !res; i++) {
    m.world.tick(1 / 480);
    res = m.poll();
  }
  assert.equal(res.foul, 'scratch');
  const cue = m.world.balls[0];
  assert.equal(cue.state, REST);
  assert.ok(Math.abs(cue.x) < HX && Math.abs(cue.z) < HZ);
});

test('个人练习：空杆仍由本人击球，落袋后可摆球并还原上一杆', () => {
  const m = new Match(new World());
  m.start({ mode: 'practice', players: [{ name: '玩家' }] });
  const layout = () => m.world.balls.map(({ x, z }) => [x, z]);
  assert.deepEqual(m.legalTargets(), [1, 2]);
  assert.ok(!m.retryPracticeShot());
  assert.ok(m.repositionPracticeCue());
  assert.ok(m.placeCue(HX / 2, -0.3));
  const before = layout();
  const strike = computeStrike({ dirX: -1, dirZ: 0, power: 0.12 });
  assert.ok(m.shoot(strike));
  assert.ok(!m.retryPracticeShot());
  let res;
  for (let i = 0; i < 480 * 30 && !res; i++) {
    m.world.tick(1 / 480);
    res = m.poll();
  }
  assert.equal(res.foul, null);
  assert.equal(m.state, 'aiming');
  assert.equal(m.turn, 0);
  assert.ok(m.retryPracticeShot());
  assert.deepEqual(layout(), before);

  m.shoot(strike);
  m.world.pocketed = [0, 1, 2];
  for (const ball of m.world.balls) ball.state = POCKETED;
  res = m.poll();
  assert.deepEqual(res.respot, [1, 2]);
  assert.deepEqual(m.legalTargets(), [1, 2]);
  assert.equal(m.ballInHand, 'anywhere');
  assert.equal(m.state, 'placing');
  assert.ok(m.retryPracticeShot());
  assert.deepEqual(layout(), before);
  assert.equal(m.shotCount, 2);
  m.start({ mode: '9ball', players: [{ name: 'A' }, { name: 'B' }] });
  assert.ok(!m.retryPracticeShot());
  assert.ok(!m.repositionPracticeCue());
});

// ------------------------------------------------------------------ 电脑对手

test('AI：简单球形下能算出进球线路并真的打进', () => {
  // 1 号球在右上角袋口附近，母球与它、袋口大致成一直线
  const w = table([[1, HX - 0.3, HZ - 0.3]], [-0.2, -0.1]);
  const rules = new EightBallRules();
  rules.phase = 'open';
  const ai = new PoolAI('hard', mulberry32(5));
  const { strike } = ai.think(w, rules);
  const sim = simulateShot(w, computeStrike(strike));
  assert.ok(sim.pocketed.includes(1), `应打进 1 号球，实际落袋：${sim.pocketed}`);
  assert.ok(!sim.pocketed.includes(0), '母球不应落袋');
});

test('AI：路径被挡住时不会选它', () => {
  // 2 号球挡在母球与 1 号球之间
  const w = table([[1, 0.6, 0.4], [2, 0.2, 0.15]], [-0.2, -0.1]);
  const cands = planShots(w, [1], -0.2, -0.1);
  assert.equal(cands.length, 0, '直线路径被挡，不应有任何直接进球线路');
  // 没有进球机会时应选择防守或解球：先碰到合法球、不洗袋、碰后有球吃库
  const rules = new EightBallRules();
  rules.phase = 'play';
  rules.groups = ['solids', 'stripes'];
  const ai = new PoolAI('hard', mulberry32(9));
  const { strike } = ai.think(w, rules);
  const sim = simulateShot(w, computeStrike(strike));
  assert.ok(sim.firstHit === 1 || sim.firstHit === 2, `应先碰到合法球，实际 ${sim.firstHit}`);
  assert.ok(!sim.pocketed.includes(0), '母球不应落袋');
  assert.ok(sim.cushionAfterHit || sim.pocketed.length > 0, '碰后应有球吃库');
});

test('AI：随机球形下不犯规（中等难度，40 组）', () => {
  const rng = mulberry32(11);
  let fouls = 0;
  for (let k = 0; k < 40; k++) {
    const balls = [];
    const nums = [1, 2, 3, 4, 5, 6, 7, 8];
    for (const n of nums) {
      let x;
      let z;
      let ok;
      let tries = 0;
      do {
        x = (rng() - 0.5) * 2 * (HX - 0.15);
        z = (rng() - 0.5) * 2 * (HZ - 0.15);
        ok = !balls.some((b) => Math.hypot(b[1] - x, b[2] - z) < 2.5 * R);
        tries++;
      } while (!ok && tries < 50);
      balls.push([n, x, z]);
    }
    const w = table(balls, [(rng() - 0.5) * 1.6, (rng() - 0.5) * 0.6]);
    const rules = new EightBallRules();
    rules.phase = 'play';
    rules.groups = ['solids', 'stripes'];
    const ai = new PoolAI('medium', mulberry32(100 + k));
    const { strike } = ai.think(w, rules);
    assert.ok(Number.isFinite(strike.dirX) && Number.isFinite(strike.dirZ));
    assert.ok(strike.power >= 0 && strike.power <= 1);
    const sim = simulateShot(w, computeStrike(strike));
    const foul =
      sim.pocketed.includes(0) ||
      sim.firstHit < 0 ||
      sim.firstHit > 7 ||
      (sim.pocketed.length === 0 && !sim.cushionAfterHit);
    if (foul) fouls++;
  }
  assert.ok(fouls <= 4, `犯规次数过多：${fouls}/40`);
});

test('AI：自由球会挑一个能进球的位置', () => {
  const w = table([[1, HX - 0.3, HZ - 0.3]], [-1.0, 0.4]);
  const rules = new EightBallRules();
  rules.phase = 'open';
  const ai = new PoolAI('hard', mulberry32(3));
  const canPlace = (x, z) => Math.abs(x) < HX - 0.05 && Math.abs(z) < HZ - 0.05;
  const { placement, strike } = ai.think(w, rules, canPlace);
  assert.ok(placement, '应给出摆放位置');
  const c = w.balls[0];
  c.x = placement.x;
  c.z = placement.z;
  const sim = simulateShot(w, computeStrike(strike));
  assert.ok(sim.pocketed.includes(1));
});

test('AI 自对弈：八球与九球都能打到分出胜负', () => {
  for (const mode of ['8ball', '9ball']) {
    const m = new Match(new World());
    m.start({ mode, players: [{ name: 'A' }, { name: 'B' }], seed: mode === '8ball' ? 21 : 22 });
    const ai = new PoolAI('hard', mulberry32(77));
    let shots = 0;
    while (m.state !== 'over' && shots < 150) {
      const p = m.currentPlayer;
      const canPlace = m.state === 'placing' ? (x, z) => m.canPlaceCue(x, z) : null;
      const { placement, strike } = ai.think(m.world, m.rules, canPlace);
      if (m.state === 'placing') {
        if (placement) m.placeCue(placement.x, placement.z);
        else {
          // 找不到位置时随便找个合法点
          let placed = false;
          for (const x of [HEAD_SPOT_X, 0, -0.8, 0.8]) {
            for (const z of [0, 0.3, -0.3]) {
              if (m.canPlaceCue(x, z) && m.placeCue(x, z)) {
                placed = true;
                break;
              }
            }
            if (placed) break;
          }
          assert.ok(placed, '应能找到合法的母球位置');
        }
      }
      assert.ok(m.shoot(computeStrike(strike)), `应能击球（${mode} 第 ${shots} 杆）`);
      let res = null;
      for (let i = 0; i < 480 * 90 && !res; i++) {
        m.world.tick(1 / 480);
        res = m.poll();
      }
      assert.ok(res, `所有球应在 90 秒内静止（${mode} 第 ${shots} 杆）`);
      shots++;
    }
    assert.equal(m.state, 'over', `${mode} 应在 150 杆内结束（实际 ${shots} 杆）`);
    assert.ok(m.rules.winner === 0 || m.rules.winner === 1);
  }
});

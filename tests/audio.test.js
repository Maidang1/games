import test from 'node:test';
import assert from 'node:assert/strict';
import { collectImpacts, impactVoices } from '../src/audio/impacts.js';
import { World } from '../src/physics/world.js';
import { computeStrike } from '../src/physics/cue.js';
import { rackEightBall, rackNineBall, mulberry32 } from '../src/physics/rack.js';

test('轻擦和重撞使用不同录音，同一速度下出杆、碰球和撞库可区分', () => {
  const voices = (type, speed) => impactVoices({ type, speed });
  assert.equal(voices('strike', 9)[0].key, 'cueHard');
  assert.equal(voices('bb', 9)[0].key, 'ballHard');
  assert.equal(voices('cushion', 9)[0].key, 'rail');
  assert.equal(voices('bb', 0.25)[0].key, 'ballSoft');
  assert.ok(voices('bb', 0.25)[0].gain < voices('bb', 9)[0].gain);
  assert.ok(voices('pocket', 0)[0].gain > 0);
  assert.equal(voices('bb', 3).length, 2);
});

test('同一帧内分时发生的两次碰球和落袋都保留，极小碰撞不发声', () => {
  const hits = [
    { type: 'bb', time: 1, speed: 0.8, x: -0.4 },
    { type: 'bb', time: 1.004, speed: 2.1, x: 0.3 },
    { type: 'pocket', time: 1.008, speed: 0, x: 1.27 },
  ];
  assert.deepEqual(collectImpacts([...hits, { type: 'bb', time: 1.01, speed: 0.001 }]), hits);
});

test('八球和九球大力开球只触发一次球堆声，按渲染帧分批处理不改变结果', () => {
  for (const rack of [rackEightBall, rackNineBall]) {
    const world = new World();
    world.addBall(0, -0.74, 0);
    for (const b of rack(mulberry32(445))) world.addBall(b.number, b.x, b.z);
    world.strike(world.balls[0], computeStrike({ dirX: 1, dirZ: 0, power: 0.93 }));
    const frames = [];
    for (let i = 0; i < 30; i++) {
      world.step(1 / 60);
      frames.push(world.events.splice(0));
    }
    const impacts = frames.flatMap(collectImpacts);
    assert.deepEqual(impacts, collectImpacts(frames.flat()));
    assert.equal(impacts[0].type, 'strike');
    assert.equal(impacts.filter((e) => e.type === 'rack').length, 1);
    assert.ok(impacts.find((e) => e.type === 'rack').time > impacts[0].time);
    assert.ok(impacts.some((e) => e.type === 'cushion'));
  }
});

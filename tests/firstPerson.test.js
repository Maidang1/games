import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FirstPersonController, solveBridge, walkable, FURNITURE, ROOM } from '../src/game/firstPerson.js';
import { StrokeController, REST_GAP } from '../src/game/stroke.js';
import { computeStrike, powerToCueSpeed, CUE_V_MAX, MAX_ELEVATION } from '../src/physics/cue.js';
import { HX, HZ, RAIL_TOP, HEAD_SPOT_X } from '../src/physics/table.js';
import { World, REST, POCKETED } from '../src/physics/world.js';
import { Match } from '../src/game/match.js';

const setup = () => {
  const fp = new FirstPersonController();
  const cue = { x: HEAD_SPOT_X, z: 0, state: REST };
  const aim = { dirX: 1, dirZ: 0, elevation: 0, tipX: 0, tipY: 0 };
  return { fp, cue, aim };
};

test('站位：身体绕桌一圈，无法穿过桌框、墙壁、座椅和球杆架', () => {
  const { fp } = setup();
  assert.ok(!walkable(0, HZ + 0.18));
  assert.ok(!walkable(HX + 0.2, 0));
  assert.ok(!walkable(ROOM.x, 0));
  for (const { x, z } of FURNITURE) assert.ok(!walkable(x, z));
  const start = fp.x;
  for (const [key, ticks] of [['KeyD', 75], ['KeyW', 230], ['KeyA', 150], ['KeyS', 230], ['KeyD', 75]]) {
    for (let i = 0; i < ticks; i++) fp.walk(new Set([key]), 0.01);
    assert.ok(walkable(fp.x, fp.z));
    if (key === 'KeyW') assert.ok(fp.x > HX);
  }
  assert.ok(Math.abs(fp.x - start) < 1e-7 && Math.abs(fp.z) < 1e-7);
  for (let i = 0; i < 100; i++) fp.walk(new Set(['KeyW']), 0.05);
  assert.ok(fp.x < -HX && fp.x > start);
});

test('站位：远处或背对母球时不瞬移，附近允许小步对位', () => {
  const { fp, cue, aim } = setup();
  fp.x = -3;
  assert.match(fp.address(cue, aim), /走近/);
  assert.equal(fp.x, -3);
  fp.x = -2.06;
  fp.yaw = Math.PI;
  assert.match(fp.address(cue, aim), /转身/);
  fp.yaw = 0;
  assert.equal(fp.address(cue, aim), null);
  assert.ok(fp.x > -2.06 && fp.x < -1.78);
  assert.equal(fp.phase, 'lowering');
  fp.tick(0.5);
  assert.equal(fp.phase, 'aiming');
  fp.turn(aim, 1.5);
  assert.ok(aim.dirX > 0.8);
});

test('镜头：开局视线落在开球区，俯身降低视线，送杆时保留触球位置，随后起身', () => {
  const { fp, cue, aim } = setup();
  const eye = fp.camera(cue, aim);
  assert.equal(eye.y, 0.84);
  assert.ok(eye.x + (eye.y - 0.028575) / Math.tan(eye.pitch) < -HX / 2);
  fp.address(cue, aim);
  fp.support = solveBridge(cue, [cue], aim);
  fp.tick(0.5);
  const low = fp.camera(cue, aim);
  assert.ok(low.y >= 0.12 && low.y < 0.2);
  fp.followThrough(cue, 0.6);
  cue.x = 1;
  fp.tick(0.3);
  assert.deepEqual(fp.camera(cue, aim), low);
  fp.tick(0.1);
  assert.equal(fp.phase, 'rising');
  fp.tick(0.5);
  assert.equal(fp.phase, 'standing');
  assert.equal(fp.camera(cue, aim).y, 0.84);
});

test('手架：贴库自动抬杆，后抽不会脱离手架，预览姿态和击球仰角一致', () => {
  const { cue, aim } = setup();
  cue.x = -HX + 0.035;
  const support = solveBridge(cue, [cue], aim);
  assert.equal(support.surface, RAIL_TOP);
  assert.ok(support.limit > REST_GAP && support.limit < support.bridge);
  assert.ok(support.elevation > 0.4);
  const strike = computeStrike({ ...aim, elevation: support.elevation, power: 0.7 });
  assert.equal(strike.fy, support.pose.fy);
});

test('手架：后方有球要先抬杆，已进袋的球不挡杆', () => {
  const { cue, aim } = setup();
  const obstacle = { x: cue.x - 0.21, z: 0, state: REST };
  const balls = [cue, obstacle];
  assert.match(solveBridge(cue, balls, aim).error, /抬杆/);
  assert.ok(solveBridge(cue, balls, { ...aim, elevation: 0.55 }).pose);
  obstacle.state = POCKETED;
  assert.ok(solveBridge(cue, balls, aim).pose);
});

test('手架：高低杆、左右塞、跳球与扎杆的姿态参数都有效', () => {
  const { cue, aim } = setup();
  for (const [tipX, tipY, elevation] of [[0,0,0],[0,0.5,0],[0,-0.5,0],[0.5,0,0],[-0.5,0,0],
    [0,-0.2,Math.PI/4],[0.5,0,Math.PI/3],[0,0,MAX_ELEVATION]]) {
    const s = solveBridge(cue, [cue], { ...aim, tipX, tipY, elevation });
    assert.equal(s.pose.tipX, tipX);
    assert.equal(s.pose.tipY, tipY);
    assert.ok(s.elevation >= elevation);
    assert.ok(s.limit < s.bridge);
  }
});

test('运杆：未后拉、来回试杆、松手取消、失焦后残余输入都不能触球', () => {
  const stroke = new StrokeController();
  stroke.begin(0, 0.18);
  assert.equal(stroke.move(-100, 10), null);
  for (let t = 20; t < 100; t += 20) {
    assert.equal(stroke.move(130, t), null);
    assert.equal(stroke.pull, 0.18);
    assert.equal(stroke.move(-102, t + 10), null);
  }
  stroke.cancel();
  assert.equal(stroke.pull, REST_GAP);
  assert.equal(stroke.move(-500, 120), null);
});

function drive(duration, samples) {
  const stroke = new StrokeController();
  stroke.begin(0, 0.23);
  stroke.move(100, 50);
  let hit = null;
  for (let i = 1; i <= samples && hit === null; i++) hit = stroke.move(-125 / samples, 50 + duration * i / samples);
  assert.notEqual(hit, null);
  assert.equal(stroke.move(-100, 500), null);
  return hit;
}

test('运杆：同样的拉杆距离，速度决定力度，匀速前推不受事件频率影响', () => {
  assert.ok(drive(38, 8) > drive(180, 8));
  assert.equal(powerToCueSpeed(drive(10, 1)), CUE_V_MAX);
  const v = powerToCueSpeed(drive(100, 5));
  assert.ok(Math.abs(v - 1.75) < 1e-8);
  assert.ok(Math.abs(powerToCueSpeed(drive(100, 35)) - v) < 1e-8);
});

test('运杆：一次前推只记一杆，物理结算后可重练原始球位', () => {
  const { aim } = setup();
  const world = new World();
  const match = new Match(world);
  match.start({ mode: 'practice', players: [{ name: '玩家' }] });
  const cue = world.balls[0];
  const { elevation } = solveBridge(cue, world.balls, aim);
  const strike = computeStrike({ ...aim, power: drive(88, 11), elevation });
  assert.ok(match.shoot(strike));
  assert.equal(match.shoot(strike), false);
  assert.equal(match.shotCount, 1);
  for (let i = 0; i < 2000 && !match.poll(); i++) world.step(1/60);
  assert.equal(match.state, 'aiming');
  assert.equal(world.firstHit, 1);
  assert.ok(match.retryPracticeShot());
  assert.equal(cue.x, HEAD_SPOT_X);
});

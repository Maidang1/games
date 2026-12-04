// 击球试算：在世界副本上推进物理，用来画瞄准辅助线、给电脑对手评估进球。
// 副本与真实世界使用同一套代码与同一步长，所以“预览”与“实际”完全一致。

import { SIM_DT } from './constants.js';
import { MOVING, POCKETED } from './world.js';

/**
 * 试算一杆，只记录到首次碰撞之后的短时间。
 * @returns {{
 *   cuePath: number[][],            // 母球轨迹（首次碰撞前，含碰撞点）
 *   ghost: {x:number,z:number}|null, // 首次碰撞时母球球心位置
 *   target: object|null,            // 首次碰到的球（副本中的球对象）
 *   targetPath: number[][],         // 目标球被撞后的短轨迹
 *   cueAfter: number[][],           // 母球被撞后的短轨迹
 *   targetPocket: number,           // 目标球落袋的袋口 id，未落袋为 -1
 *   cuePocketed: boolean,
 * }}
 */
export function predictShot(world, strike, opts = {}) {
  const afterTime = opts.afterTime ?? 1.0;
  const afterDist = opts.afterDist ?? 1.3;
  const targetDist = opts.targetDist ?? 0.9;
  const maxTicks = opts.maxTicks ?? 480 * 12;

  const sim = world.fork();
  const cue = sim.balls[0];
  sim.strike(cue, strike);

  const cuePath = [[cue.x, cue.z]];
  const cueAfter = [];
  const targetPath = [];
  let ghost = null;
  let target = null;
  let cuePocketed = false;
  let targetPocket = -1;
  let cueTravelled = 0;
  let targetTravelled = 0;
  let px = cue.x;
  let pz = cue.z;
  let tx = 0;
  let tz = 0;

  for (let i = 1; i <= maxTicks; i++) {
    sim.tick(SIM_DT);

    if (!ghost) {
      if (sim.firstHit < 0) {
        if (cue.state !== MOVING) {
          cuePath.push([cue.x, cue.z]);
          cuePocketed = cue.state === POCKETED;
          break;
        }
        if (i % 3 === 0) cuePath.push([cue.x, cue.z]);
        continue;
      }
      ghost = { x: cue.x, z: cue.z };
      target = sim.balls[sim.firstHit];
      cuePath.push([cue.x, cue.z]);
      targetPath.push([target.x, target.z]);
      px = cue.x;
      pz = cue.z;
      tx = target.x;
      tz = target.z;
    }

    // 首次碰撞之后：记录母球与目标球的短轨迹
    const cueMoving = cue.state === MOVING;
    const targetMoving = target.state === MOVING;
    if (cueMoving) {
      cueTravelled += Math.hypot(cue.x - px, cue.z - pz);
      px = cue.x;
      pz = cue.z;
      if (i % 3 === 0) cueAfter.push([cue.x, cue.z]);
    } else if (cue.state === POCKETED && !cuePocketed) {
      cuePocketed = true;
      cueAfter.push([cue.x, cue.z]);
    }
    if (targetMoving) {
      targetTravelled += Math.hypot(target.x - tx, target.z - tz);
      tx = target.x;
      tz = target.z;
      if (i % 3 === 0) targetPath.push([target.x, target.z]);
    } else if (target.state === POCKETED && targetPocket < 0) {
      targetPocket = nearestPocket(sim.table.pockets, target.x, target.z);
      targetPath.push([target.x, target.z]);
    }
    if (!cueMoving && !targetMoving) break;
    if (cueTravelled > afterDist || targetTravelled > targetDist) break;
    if (i * SIM_DT > afterTime) break;
  }

  return { cuePath, ghost, target, targetPath, cueAfter, targetPocket, cuePocketed };
}

function nearestPocket(pockets, x, z) {
  let best = -1;
  let bestD = Infinity;
  for (const p of pockets) {
    const d = Math.hypot(p.cx - x, p.cz - z);
    if (d < bestD) {
      bestD = d;
      best = p.id;
    }
  }
  return best;
}

/**
 * 把一杆完整模拟到所有球静止（不改动真实世界）。
 * @returns 试算世界本身，可读取 firstHit / pocketed / cushionAfterHit 等
 */
export function simulateShot(world, strike, maxTime = 40) {
  const sim = world.fork();
  sim.strike(sim.balls[0], strike);
  const maxTicks = Math.ceil(maxTime / SIM_DT);
  for (let i = 0; i < maxTicks && sim.isMoving(); i++) sim.tick(SIM_DT);
  return sim;
}

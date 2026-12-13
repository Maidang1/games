// 和 Match 分离的走位、架杆与镜头状态。世界坐标的正 X 为开球方向，正 Z 为玩家右侧。
import { HX, HZ, RAIL_WIDTH, RAIL_TOP, HEAD_SPOT_X } from '../physics/table.js';
import { BALL_RADIUS as R } from '../physics/constants.js';
import { REST } from '../physics/world.js';
import { computeStrike, MAX_ELEVATION } from '../physics/cue.js';
import { StrokeController } from './stroke.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smooth = t => t * t * (3 - 2 * t);
const angle = x => Math.atan2(Math.sin(x), Math.cos(x));
const EYE = 0.84; // 距地板 1.68 m
const BODY = 0.2;
export const ROOM = { x: 4.15, z: 3.12 };
export const FURNITURE = [
  { type: 'rack', x: 3.98, z: -0.95, w: 0.32, d: 1.15 },
  { type: 'seat', x: 3.62, z: 0.69, w: 0.68, d: 0.72 },
  { type: 'table', x: 3.48, z: 1.46, w: 0.56, d: 0.56 },
  { type: 'seat', x: 3.62, z: 2.2, w: 0.68, d: 0.72 },
  { type: 'rack', x: -3.98, z: 0.95, w: 0.32, d: 1.15 },
  { type: 'seat', x: -3.62, z: -0.75, w: 0.68, d: 0.72 },
  { type: 'table', x: -3.48, z: -1.52, w: 0.56, d: 0.56 },
];
const obstacles = [{ x: 0, z: 0, w: 2 * (HX + RAIL_WIDTH), d: 2 * (HZ + RAIL_WIDTH) }, ...FURNITURE];

export function walkable(x, z) {
  if (Math.abs(x) > ROOM.x - BODY || Math.abs(z) > ROOM.z - BODY) return false;
  return obstacles.every(b => {
    const dx = Math.max(0, Math.abs(x - b.x) - b.w / 2);
    const dz = Math.max(0, Math.abs(z - b.z) - b.d / 2);
    return dx * dx + dz * dz >= BODY * BODY;
  });
}

// 先算实际杆轴的净空。普通越库小角度自动补偿，其他球挡杆时由玩家决定是否抬杆。
export function solveBridge(cue, balls, aim) {
  const dx = aim.dirX, dz = aim.dirZ;
  const tx = dx ? (HX + Math.sign(dx) * cue.x) / Math.abs(dx) : Infinity;
  const tz = dz ? (HZ + Math.sign(dz) * cue.z) / Math.abs(dz) : Infinity;
  const rail = Math.min(tx, tz);
  const clearance = RAIL_TOP + 0.009 - R * (1 + aim.tipY);
  const elevation = Math.max(aim.elevation, Math.atan2(clearance, rail));
  if (elevation > MAX_ELEVATION) return { error: '击点过低，试试提高击点' };
  // 塞偏只影响母球初速，运杆时杆身不能随未知的力度左右摆动。
  const pose = computeStrike({ ...aim, elevation, squirtScale: 0 });
  const nearby = balls.filter(b => b !== cue && b.state === REST);
  const ax = cue.x + pose.contactX, ay = R + pose.contactY, az = cue.z + pose.contactZ;
  for (const b of nearby) {
    const x = ax - b.x, y = ay - R, z = az - b.z;
    const t = clamp(x * pose.fx + y * pose.fy + z * pose.fz, 0, 1.65);
    if (Math.hypot(x - t * pose.fx, y - t * pose.fy, z - t * pose.fz) < R + 0.008)
      return { error: '后方有球挡杆，按 E 抬杆或换个角度' };
  }
  // 高抬杆缩短手架距离。首选台呢，其次是库边，避开袋口和相邻球。
  const high = elevation > 0.42;
  const max = high ? 0.15 : 0.32;
  for (let t = high ? 0.13 : 0.245; t >= 0.085; t -= 0.02) {
    const x = ax - t * pose.fx, z = az - t * pose.fz;
    const side = Math.max(Math.abs(x) - HX, Math.abs(z) - HZ);
    if (side > RAIL_WIDTH - 0.008) continue;
    const nearPocket = Math.abs(z) > HZ - 0.04 && (Math.abs(x) < 0.072 || Math.abs(x) > HX - 0.075);
    if (nearPocket || nearby.some(b => Math.hypot(x - b.x, z - b.z) < 0.092)) continue;
    return { pose, elevation, bridge: t, surface: side > -0.02 ? RAIL_TOP : 0, limit: Math.min(max, t - 0.024) };
  }
  // 贴库球在木框上架手，杆尾可能已伸出台外。
  if (rail < 0.14) {
    const t = clamp((rail + 0.078) / Math.cos(elevation) - R, 0.085, 0.22);
    return { pose, elevation, bridge: t, surface: RAIL_TOP, limit: t - 0.024 };
  }
  return { error: '没有合适的手架位置，请调整方向或换边' };
}

export class FirstPersonController {
  constructor() {
    this.stroke = new StrokeController();
    this.reset();
  }

  reset() {
    this.x = -1.82;
    this.z = 0;
    this.yaw = 0;
    this.pitch = Math.atan2(EYE - R, HEAD_SPOT_X - this.x - 0.05);
    this.distance = 0;
    this.step = 0;
    this.bob = 0;
    this.stand();
  }

  stand() {
    this.phase = 'standing';
    this.blend = 0;
    this.shot = null;
    this.support = null;
    this.stroke.cancel();
  }

  walk(keys, dt) {
    if (this.phase !== 'standing') return;
    const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
    const side = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 0.48 : 1.58;
    const step = speed * dt / Math.max(1, Math.hypot(forward, side));
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    const x = this.x + step * (forward * c - side * s);
    const z = this.z + step * (forward * s + side * c);
    const prevX = this.x, prevZ = this.z;
    if (walkable(x, this.z)) this.x = x;
    if (walkable(this.x, z)) this.z = z;
    const d = Math.hypot(prevX - this.x, prevZ - this.z);
    this.distance += d;
    this.bob += ((d ? 1 : 0) - this.bob) * Math.min(1, dt * 10);
    const stepIndex = Math.floor(this.distance / 0.58);
    if (stepIndex === this.step) return false;
    this.step = stepIndex;
    return true;
  }

  look(dx, dy) {
    this.yaw = angle(this.yaw + dx * 0.0025);
    this.pitch = clamp(this.pitch + dy * 0.0025, -1.15, 1.4);
  }

  address(cue, aim) {
    const dist = Math.hypot(cue.x - this.x, cue.z - this.z);
    if (dist > 1.53) return '够不到母球，请走近一点或换边';
    const yaw = Math.atan2(cue.z - this.z, cue.x - this.x);
    if (Math.abs(angle(yaw - this.yaw)) > 1.25) return '请先转身面向母球';
    aim.dirX = Math.cos(yaw);
    aim.dirZ = Math.sin(yaw);
    this.start = { x: this.x, z: this.z, yaw: this.yaw, pitch: this.pitch };
    // 只沿当前来向移动一小步，不能跨过球桌。
    const reach = clamp(dist, 0.82, 1.25);
    const x = cue.x - aim.dirX * reach, z = cue.z - aim.dirZ * reach;
    if (walkable(x, z)) {
      this.x = x;
      this.z = z;
    } else if (dist > 1.33) return '请沿台边换个位置';
    this.baseYaw = yaw;
    this.yaw = yaw;
    this.pitch = Math.atan2(0.7, Math.hypot(this.x - cue.x, this.z - cue.z) + 0.25);
    this.phase = 'lowering';
    this.bob = 0;
    return null;
  }

  turn(aim, delta) {
    const next = angle(Math.atan2(aim.dirZ, aim.dirX) + delta - this.baseYaw);
    const yaw = this.baseYaw + clamp(next, -0.56, 0.56);
    aim.dirX = Math.cos(yaw);
    aim.dirZ = Math.sin(yaw);
    return Math.abs(next) > 0.56;
  }

  rise() {
    this.stroke.cancel();
    if (this.phase !== 'standing') this.phase = 'rising';
  }

  followThrough(cue, power) {
    this.shot = { x: cue.x, z: cue.z, power, time: 0 };
    this.phase = 'following';
  }

  tick(dt) {
    if (this.phase === 'lowering') {
      this.blend = Math.min(1, this.blend + dt / 0.48);
      if (this.blend === 1) this.phase = 'aiming';
    } else if (this.phase === 'following') {
      this.shot.time += dt;
      if (this.shot.time >= 0.38) this.rise();
    } else if (this.phase === 'rising') {
      this.blend = Math.max(0, this.blend - dt / 0.5);
      if (!this.blend) this.stand();
    }
  }

  get weight() { return smooth(this.blend); }

  camera(cue, aim) {
    const k = this.weight;
    const start = this.phase === 'lowering' ? this.start : this;
    const yaw = start.yaw + k * angle(Math.atan2(aim.dirZ, aim.dirX) - start.yaw);
    const elev = this.support?.elevation ?? aim.elevation;
    const back = 0.755 * Math.cos(elev) - 0.11 * Math.sin(elev);
    const target = this.shot ?? cue;
    const bob = this.bob * Math.sin(this.distance * Math.PI / 0.58);
    return {
      x: start.x + k * (target.x - back * aim.dirX - start.x),
      z: start.z + k * (target.z - back * aim.dirZ - start.z),
      y: EYE + 0.009 * bob + k * (0.035 + 0.123 * Math.cos(elev) + 0.755 * Math.sin(elev) - EYE),
      yaw, pitch: start.pitch + k * (0.098 + elev - start.pitch),
      fov: 62 - 23 * k, bob,
    };
  }
}

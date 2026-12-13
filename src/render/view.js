// 场景、灯光、相机与视角控制（预设视角、右键拖动环绕、滚轮缩放、中键平移）。

import * as THREE from 'three';
import { addBilliardRoom } from './room.js';
import { HX, HZ, RAIL_WIDTH } from '../physics/table.js';

const EL_MIN = 0.14;
const EL_MAX = 1.553; // 略小于 90°，避免 lookAt 的 up 向量退化
const HUD_TOP = 104; // 顶栏占用的像素高度
const HUD_BOTTOM = 136; // 底部面板占用的像素高度

// 杆后视角：相机站在母球后方、朝瞄准方向看
const CUE_EL = 0.3; // 俯仰（弧度）。机位压低，瞄准方向上最远的库边才不会被顶栏挡住
const CUE_DIST = 1.25; // 相机到观察点的距离（窗口够大时的下限）
const CUE_AHEAD = 0.22; // 观察点在母球前方多远
const CUE_FAR = 2.3; // 沿瞄准方向最远要看到多远（长边 2.54 m 减去观察点前移量）
const CUE_EL_MIN = 0.16;
const CUE_EL_MAX = 1.2;
const CUE_ZOOM_MIN = 0.4;
const CUE_ZOOM_MAX = 4;

// 预设视角：V 键循环，数字键 1–6 直接切换
export const VIEW_PRESETS = [
  { id: 'angled', name: '斜视' },
  { id: 'top', name: '俯视' },
  { id: 'cue', name: '杆后' },
  { id: 'broadcast', name: '转播' },
  { id: 'end', name: '纵深' },
  { id: 'first', name: '第一人称' },
];

export class View {
  constructor(canvas) {
    this.canvas = canvas;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0d11);
    this.scene = scene;

    this.nearRoom = addBilliardRoom(scene);
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.05, 60);

    this.orbit = { az: 0, el: 0.85, dist: 3.4, tx: 0, tz: 0 };
    this.goal = { ...this.orbit };
    this.preset = 'angled';
    this.follow = null; // 杆后视角的跟随目标 { x, z, dirX, dirZ }
    this.overview = false; // 杆后视角下摆放母球时临时切到全景
    this.cueZoom = 1; // 杆后视角下玩家的缩放
    this.cueEl = CUE_EL; // 杆后视角下玩家调过的俯仰
    this.raycaster = new THREE.Raycaster();
    this._v = new THREE.Vector3();
    this._ndc = new THREE.Vector2();
    this.resize();
    this.applyPreset('angled', true);
  }

  // 顶栏与底部面板各占多少像素（由主控按实际布局给出）
  getInsets() {
    return this.insets ? this.insets() : { top: HUD_TOP, bottom: HUD_BOTTOM };
  }

  // 让整张球台刚好落在 HUD 之间的空白区域内所需的相机距离。
  // 近端（离相机最近的一边）因透视放大得最多，所以按近端来算。
  // az ≠ 0 时按相机方位角旋转后的外接范围计算。
  fitDist(el, az = 0) {
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const tanH = tanV * this.camera.aspect;
    const W = HX + RAIL_WIDTH + 0.06;
    const D = HZ + RAIL_WIDTH + 0.06;
    const c = Math.abs(Math.cos(az));
    const s = Math.abs(Math.sin(az));
    const halfW = W * c + D * s; // 画面水平方向的半宽
    const halfD = W * s + D * c; // 沿视线方向的半深
    const h = this.canvas.clientHeight || window.innerHeight;
    const ins = this.getInsets();
    const usableV = Math.max(0.35, 1 - (ins.top + ins.bottom) / h);
    const near = Math.max(halfW / (0.96 * tanH), (halfD * Math.sin(el)) / (usableV * tanV));
    return near + halfD * Math.cos(el);
  }

  // 杆后视角的相机距离：保证沿瞄准方向最远的库边也落在顶栏下方。
  // HUD 占画面越多（窗口越窄）就往后拉；距离不随瞄准方向变化，避免画面“呼吸”。
  // 推导：俯仰 el、距离 a 时，前方 L 处的库边在画面上的偏移为 sin(el)·L / (a + cos(el)·L)，
  // 要小于可用高度比例乘以 tan(半视场角)。
  cueDist() {
    const h = this.canvas.clientHeight || window.innerHeight;
    const ins = this.getInsets();
    const usableV = Math.max(0.35, 1 - (ins.top + ins.bottom) / h);
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const s = Math.sin(CUE_EL);
    const c = Math.cos(CUE_EL);
    const need = (s * CUE_FAR) / (Math.max(0.3, usableV - 0.02) * tanV) - c * CUE_FAR;
    return Math.min(2.6, Math.max(CUE_DIST, need));
  }

  applyPreset(name, snap = false) {
    this.preset = name;
    this.nearRoom.visible = name === 'first';
    this.camera.near = name === 'first' ? 0.012 : 0.05;
    this.camera.fov = name === 'first' ? 62 : 36;
    this.resize();
    if (name === 'first') return;
    const g = this.goal;
    if (name === 'cue') {
      // 杆后视角：方位与观察点由跟随目标决定（见 setFollow），这里只给初始值
      this.cueZoom = 1;
      this.cueEl = CUE_EL;
      g.el = CUE_EL;
      g.dist = this.cueDist();
      if (this.follow) {
        this.followGoal();
      } else {
        // 还没开始瞄准（例如球正在滚动）：先从开球区一端看向球堆
        g.az = -Math.PI / 2;
        g.tx = 0;
        g.tz = 0;
      }
    } else {
      g.az = name === 'end' ? -Math.PI / 2 : 0;
      g.tx = 0;
      g.tz = 0;
      g.el = name === 'top' ? EL_MAX : name === 'broadcast' ? 0.42 : 0.85;
      g.dist = this.fitDist(g.el, g.az);
    }
    if (snap) Object.assign(this.orbit, g);
  }

  // 杆后视角的跟随目标：{ x, z, dirX, dirZ }；传 null 表示保持当前机位不动
  setFollow(f) {
    this.follow = f;
  }

  // 杆后视角下摆放母球：临时拉高到全景，方便看清整张台；摆好后自动回到母球后方
  setOverview(on) {
    this.overview = on;
  }

  // 相机是否由跟随目标决定机位（杆后视角），此时右键 / 滚轮 / 中键只调俯仰与远近
  get following() {
    return this.preset === 'cue' && !this.overview;
  }

  // 杆后视角：相机站在母球后方、朝瞄准方向看
  followGoal() {
    const f = this.follow;
    const g = this.goal;
    const o = this.orbit;
    let az = Math.atan2(-f.dirX, -f.dirZ);
    // 取离当前方位角最近的等效角，避免越过 ±π 时绕远路
    while (az - o.az > Math.PI) az -= Math.PI * 2;
    while (az - o.az < -Math.PI) az += Math.PI * 2;
    g.az = az;
    g.tx = f.x + f.dirX * CUE_AHEAD;
    g.tz = f.z + f.dirZ * CUE_AHEAD;
    g.el = this.cueEl;
    g.dist = this.cueDist() * this.cueZoom;
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    if (this.preset === 'first') {
      this.camera.clearViewOffset();
      this.camera.updateProjectionMatrix();
      return;
    }
    // 把画面中心移到 HUD 之间的空白区域正中（底部面板通常比顶栏高）
    const ins = this.getInsets();
    this.camera.setViewOffset(w, h, 0, Math.round((ins.bottom - ins.top) / 2), w, h);
    this.camera.updateProjectionMatrix();
    if (this.preset !== 'cue') this.goal.dist = this.fitDist(this.goal.el, this.goal.az);
  }

  orbitBy(dAz, dEl) {
    const g = this.goal;
    if (this.following) {
      // 杆后视角的方位由瞄准方向决定，这里只调俯仰
      this.cueEl = Math.min(CUE_EL_MAX, Math.max(CUE_EL_MIN, this.cueEl + dEl));
      g.el = this.cueEl;
      return;
    }
    g.az += dAz;
    g.el = Math.min(EL_MAX, Math.max(EL_MIN, g.el + dEl));
  }

  zoomBy(factor) {
    const g = this.goal;
    if (this.following) {
      this.cueZoom = Math.min(CUE_ZOOM_MAX, Math.max(CUE_ZOOM_MIN, this.cueZoom * factor));
      g.dist = this.cueDist() * this.cueZoom;
      return;
    }
    g.dist = Math.min(8, Math.max(0.8, g.dist * factor));
  }

  // 以屏幕像素为单位平移观察点（沿台面）
  panBy(dxPx, dyPx) {
    if (this.following) return; // 杆后视角始终盯着母球
    const g = this.goal;
    const k = (g.dist * 0.0016) / Math.max(0.35, Math.sin(g.el));
    const sin = Math.sin(g.az);
    const cos = Math.cos(g.az);
    // 相机右方向 (cos, 0, -sin)，台面上“向前” (-sin, 0, -cos)
    g.tx += (-dxPx * cos - dyPx * sin) * k;
    g.tz += (dxPx * sin - dyPx * cos) * k;
    g.tx = Math.min(HX, Math.max(-HX, g.tx));
    g.tz = Math.min(HZ, Math.max(-HZ, g.tz));
  }

  setEyes({ x, y, z, yaw, pitch, fov }) {
    const cam = this.camera;
    if (cam.fov !== fov) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    cam.position.set(x, y, z);
    cam.rotation.set(-pitch, -Math.PI / 2 - yaw, 0, 'YXZ');
    cam.updateMatrixWorld();
  }

  update(dt) {
    if (this.preset === 'first') return;
    const o = this.orbit;
    const g = this.goal;
    if (this.preset === 'cue') {
      if (this.follow) {
        this.followGoal();
      } else if (this.overview) {
        g.az = 0;
        g.tx = 0;
        g.tz = 0;
        g.el = 0.85;
        g.dist = this.fitDist(g.el, 0);
      } else {
        g.dist = this.cueDist() * this.cueZoom; // 机位不动，只保留玩家的缩放
      }
    }
    const k = 1 - Math.exp(-dt * 14);
    o.az += (g.az - o.az) * k;
    o.el += (g.el - o.el) * k;
    o.dist += (g.dist - o.dist) * k;
    o.tx += (g.tx - o.tx) * k;
    o.tz += (g.tz - o.tz) * k;
    const ce = Math.cos(o.el);
    this.camera.position.set(
      o.tx + o.dist * ce * Math.sin(o.az),
      o.dist * Math.sin(o.el),
      o.tz + o.dist * ce * Math.cos(o.az),
    );
    this.camera.lookAt(o.tx, 0, o.tz);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  // 屏幕坐标 → 高度为 planeY 的水平面上的点
  raycast(clientX, clientY, planeY) {
    const rect = this.canvas.getBoundingClientRect();
    this._ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this._ndc, this.camera);
    const ray = this.raycaster.ray;
    if (Math.abs(ray.direction.y) < 1e-6) return null;
    const t = (planeY - ray.origin.y) / ray.direction.y;
    if (t <= 0) return null;
    return {
      x: ray.origin.x + ray.direction.x * t,
      z: ray.origin.z + ray.direction.z * t,
    };
  }

  // 世界坐标 → 屏幕坐标
  project(x, y, z) {
    const rect = this.canvas.getBoundingClientRect();
    const v = this._v.set(x, y, z).project(this.camera);
    return {
      x: rect.left + ((v.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - v.y) / 2) * rect.height,
    };
  }
}

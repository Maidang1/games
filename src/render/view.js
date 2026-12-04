// 场景、灯光、相机与视角控制（右键拖动环绕、滚轮缩放、中键平移、V 切换俯视 / 斜视）。

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { HX, HZ, RAIL_WIDTH } from '../physics/table.js';

const EL_MIN = 0.14;
const EL_MAX = 1.553; // 略小于 90°，避免 lookAt 的 up 向量退化
const HUD_TOP = 104; // 顶栏占用的像素高度
const HUD_BOTTOM = 136; // 底部面板占用的像素高度

export class View {
  constructor(canvas) {
    this.canvas = canvas;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0d11);
    this.scene = scene;

    // 环境反射：让球面有光泽
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.45;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(36, 1, 0.05, 60);

    scene.add(new THREE.HemisphereLight(0xffffff, 0x2a2d33, 0.5));
    const key = new THREE.DirectionalLight(0xfff2dd, 2.5);
    key.position.set(0.5, 3.0, 0.9);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, {
      left: -2.2,
      right: 2.2,
      top: 1.8,
      bottom: -1.8,
      near: 0.5,
      far: 7,
    });
    key.shadow.bias = -0.0003;
    key.shadow.normalBias = 0.003;
    key.shadow.radius = 2.5;
    scene.add(key);

    this.orbit = { az: 0, el: 0.85, dist: 3.4, tx: 0, tz: 0 };
    this.goal = { ...this.orbit };
    this.preset = 'angled';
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
  fitDist(el) {
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const tanH = tanV * this.camera.aspect;
    const W = HX + RAIL_WIDTH + 0.06;
    const D = HZ + RAIL_WIDTH + 0.06;
    const h = this.canvas.clientHeight || window.innerHeight;
    const ins = this.getInsets();
    const usableV = Math.max(0.35, 1 - (ins.top + ins.bottom) / h);
    const near = Math.max(W / (0.96 * tanH), (D * Math.sin(el)) / (usableV * tanV));
    return near + D * Math.cos(el);
  }

  applyPreset(name, snap = false) {
    this.preset = name;
    const g = this.goal;
    g.az = 0;
    g.tx = 0;
    g.tz = 0;
    g.el = name === 'top' ? EL_MAX : 0.85;
    g.dist = this.fitDist(g.el);
    if (snap) Object.assign(this.orbit, g);
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // 把画面中心移到 HUD 之间的空白区域正中（底部面板通常比顶栏高）
    const ins = this.getInsets();
    this.camera.setViewOffset(w, h, 0, Math.round((ins.bottom - ins.top) / 2), w, h);
    this.camera.updateProjectionMatrix();
    this.goal.dist = this.fitDist(this.goal.el);
  }

  orbitBy(dAz, dEl) {
    const g = this.goal;
    g.az += dAz;
    g.el = Math.min(EL_MAX, Math.max(EL_MIN, g.el + dEl));
  }

  zoomBy(factor) {
    const g = this.goal;
    g.dist = Math.min(8, Math.max(0.8, g.dist * factor));
  }

  // 以屏幕像素为单位平移观察点（沿台面）
  panBy(dxPx, dyPx) {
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

  update(dt) {
    const o = this.orbit;
    const g = this.goal;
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

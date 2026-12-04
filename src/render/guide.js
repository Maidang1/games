// 瞄准辅助线：母球行进路线、假想球、目标球去向、母球分离方向，以及合法目标球的提示圈。

import * as THREE from 'three';
import { BALL_RADIUS as R } from '../physics/constants.js';
import { HZ } from '../physics/table.js';

const Y = 0.0025;
const MAX_PTS = 96;

const WHITE = [1, 1, 1];
const YELLOW = [1, 0.8, 0.12];
const GREEN = [0.45, 1, 0.55];
const BLUE = [0.7, 0.88, 1];
const RED = [1, 0.42, 0.42];

// 贴在台面上的半透明带子（按顶点透明度渐隐）
function makeRibbon() {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(MAX_PTS * 2 * 3);
  const col = new Float32Array(MAX_PTS * 2 * 4);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
  const idx = [];
  for (let i = 0; i < MAX_PTS - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.visible = false;
  return { mesh, geo, pos, col };
}

function setRibbon(rb, points, width, a0, a1, color) {
  const total = points.length;
  if (total < 2) {
    rb.mesh.visible = false;
    return;
  }
  rb.mesh.visible = true;
  const n = Math.min(total, MAX_PTS);
  const step = total > MAX_PTS ? (total - 1) / (MAX_PTS - 1) : 1;
  const { pos, col } = rb;
  for (let i = 0; i < n; i++) {
    const k = Math.round(i * step);
    const p = points[k];
    const pa = points[Math.max(0, k - 1)];
    const pb = points[Math.min(total - 1, k + 1)];
    let tx = pb[0] - pa[0];
    let tz = pb[1] - pa[1];
    const l = Math.hypot(tx, tz) || 1;
    tx /= l;
    tz /= l;
    const nx = (-tz * width) / 2;
    const nz = (tx * width) / 2;
    pos[i * 6] = p[0] + nx;
    pos[i * 6 + 1] = Y;
    pos[i * 6 + 2] = p[1] + nz;
    pos[i * 6 + 3] = p[0] - nx;
    pos[i * 6 + 4] = Y;
    pos[i * 6 + 5] = p[1] - nz;
    const a = a0 + (a1 - a0) * (i / (n - 1));
    for (let s = 0; s < 2; s++) {
      const o = i * 8 + s * 4;
      col[o] = color[0];
      col[o + 1] = color[1];
      col[o + 2] = color[2];
      col[o + 3] = a;
    }
  }
  rb.geo.setDrawRange(0, (n - 1) * 6);
  rb.geo.attributes.position.needsUpdate = true;
  rb.geo.attributes.color.needsUpdate = true;
}

export class Guide {
  constructor() {
    this.group = new THREE.Group();
    this.cueLine = makeRibbon();
    this.targetLine = makeRibbon();
    this.afterLine = makeRibbon();

    this.ghost = new THREE.Mesh(
      new THREE.SphereGeometry(R, 28, 18),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
      }),
    );
    this.ghost.renderOrder = 4;
    this.group.add(this.ghost);

    const ringGeo = new THREE.RingGeometry(R * 0.9, R * 1.04, 48);
    this.ghostRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.ghostRing.rotation.x = -Math.PI / 2;
    this.ghostRing.renderOrder = 3;
    this.group.add(this.ghostRing);

    // 合法目标球脚下的提示圈
    this.ringGeo = new THREE.RingGeometry(R * 1.22, R * 1.36, 40);
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.rings = [];

    // 自由球可摆放区域
    this.area = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 2 * HZ),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.07,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.area.rotation.x = -Math.PI / 2;
    this.area.visible = false;
    this.group.add(this.area);

    this.aimGroup = new THREE.Group();
    this.aimGroup.add(this.cueLine.mesh, this.targetLine.mesh, this.afterLine.mesh, this.ghost, this.ghostRing);
    this.group.add(this.aimGroup);
    this.aimGroup.visible = false;
  }

  show() {
    this.aimGroup.visible = true;
  }

  hide() {
    this.aimGroup.visible = false;
  }

  /**
   * @param {object} pred predictShot() 的结果
   * @param {boolean} [foul] 预计先碰到的是不能打的球（路线标红）
   */
  update(pred, foul = false) {
    setRibbon(this.cueLine, pred.cuePath, 0.01, 0.85, 0.65, foul ? RED : WHITE);
    if (pred.ghost) {
      this.ghost.visible = true;
      this.ghost.position.set(pred.ghost.x, R, pred.ghost.z);
      this.ghostRing.visible = true;
      this.ghostRing.position.set(pred.ghost.x, Y, pred.ghost.z);
      setRibbon(
        this.targetLine,
        pred.targetPath,
        0.01,
        0.95,
        0.2,
        pred.targetPocket >= 0 ? GREEN : YELLOW,
      );
      setRibbon(this.afterLine, pred.cueAfter, 0.007, 0.75, 0.1, BLUE);
    } else {
      this.ghost.visible = false;
      this.ghostRing.visible = false;
      this.targetLine.mesh.visible = false;
      this.afterLine.mesh.visible = false;
    }
  }

  // @param {{x:number,z:number}[]} balls
  setTargets(balls) {
    while (this.rings.length < balls.length) {
      const m = new THREE.Mesh(this.ringGeo, this.ringMat);
      m.rotation.x = -Math.PI / 2;
      m.renderOrder = 2;
      this.aimGroup.add(m);
      this.rings.push(m);
    }
    this.rings.forEach((m, i) => {
      const b = balls[i];
      m.visible = !!b;
      if (b) m.position.set(b.x, Y, b.z);
    });
  }

  // @param {[number, number]|null} range 自由球可摆放的 x 范围
  setPlaceArea(range) {
    if (!range) {
      this.area.visible = false;
      return;
    }
    const [x0, x1] = range;
    this.area.visible = true;
    this.area.scale.x = Math.max(0.001, x1 - x0);
    this.area.position.set((x0 + x1) / 2, 0.0015, 0);
  }
}

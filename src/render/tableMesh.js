// 球台模型：台呢、库边（带袋口斜面）、木框（袋口处是真实的缺口）、袋洞、瞄准星、桌身与地面。
// 几何完全由物理层的 table.js 数据生成，画面与碰撞体一一对应。

import * as THREE from 'three';
import { HX, HZ, RAIL_TOP, RAIL_WIDTH, CUSHION_DEPTH } from '../physics/table.js';
import { BALL_RADIUS as R } from '../physics/constants.js';
import { makeClothTexture, makeWoodTexture } from './textures.js';

const NOSE_H = 0.635 * 2 * R; // 库鼻高度（与物理层 CUSHION_NOSE_SIN 对应）
const FLOOR_Y = -0.84;

const same = (ax, az, bx, bz) => Math.abs(ax - bx) < 1e-6 && Math.abs(az - bz) < 1e-6;

// 每条库鼻两端的“袋口斜面末端”
function cushionEnds(table) {
  const noses = table.segments.filter((s) => s.kind === 'nose');
  const facings = table.segments.filter((s) => s.kind === 'facing');
  return noses.map((n) => {
    const fa = facings.find((f) => same(f.ax, f.az, n.ax, n.az));
    const fb = facings.find((f) => same(f.ax, f.az, n.bx, n.bz));
    if (!fa || !fb) throw new Error('库鼻端点缺少袋口斜面');
    return {
      nose: n,
      ends: [
        { tipX: n.ax, tipZ: n.az, endX: fa.bx, endZ: fa.bz },
        { tipX: n.bx, tipZ: n.bz, endX: fb.bx, endZ: fb.bz },
      ],
      mx: (n.ax + n.bx) / 2,
      mz: (n.az + n.bz) / 2,
    };
  });
}

// 沿袋洞外沿从 a 到 b 的圆弧（经过袋口朝外的一侧）
function pocketArc(p, ax, az, bx, bz, n = 18) {
  const a1 = Math.atan2(az - p.cz, ax - p.cx);
  let d = Math.atan2(bz - p.cz, bx - p.cx) - a1;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d <= -Math.PI) d += 2 * Math.PI;
  let rel = Math.atan2(p.dirZ, p.dirX) - a1;
  while (rel > Math.PI) rel -= 2 * Math.PI;
  while (rel <= -Math.PI) rel += 2 * Math.PI;
  // 让“朝外方向”落在弧内
  if (rel > 0 !== d > 0 || Math.abs(rel) > Math.abs(d)) d += d > 0 ? -2 * Math.PI : 2 * Math.PI;
  const pts = [];
  for (let k = 1; k < n; k++) {
    const t = a1 + (d * k) / n;
    pts.push([p.cx + Math.cos(t) * p.r, p.cz + Math.sin(t) * p.r]);
  }
  return pts;
}

// 木框内沿：沿库边背线走，遇到袋口就绕袋洞外沿兜一圈
function innerBoundary(table) {
  const cs = cushionEnds(table);
  cs.forEach((c) => {
    const th = Math.atan2(c.mz, c.mx);
    const tx = -Math.sin(th);
    const tz = Math.cos(th);
    const proj = (e) => (e.endX - c.mx) * tx + (e.endZ - c.mz) * tz;
    c.ends.sort((p, q) => proj(p) - proj(q)); // [进入端, 离开端]
  });
  cs.sort((p, q) => Math.atan2(p.mz, p.mx) - Math.atan2(q.mz, q.mx));

  const pts = [];
  for (let i = 0; i < cs.length; i++) {
    const cur = cs[i];
    const next = cs[(i + 1) % cs.length];
    const out = cur.ends[1];
    const inn = next.ends[0];
    pts.push([out.endX, out.endZ]);
    const pocket = table.pockets.find(
      (p) => same(p.t1x, p.t1z, out.tipX, out.tipZ) || same(p.t2x, p.t2z, out.tipX, out.tipZ),
    );
    if (!pocket) throw new Error('库边之间没有找到袋口');
    pts.push(...pocketArc(pocket, out.endX, out.endZ, inn.endX, inn.endZ));
    pts.push([inn.endX, inn.endZ]);
  }
  return { pts, cushions: cs };
}

function roundedRect(hx, hz, r, seg = 8) {
  const pts = [];
  const corners = [
    [hx - r, hz - r, 0],
    [-hx + r, hz - r, Math.PI / 2],
    [-hx + r, -hz + r, Math.PI],
    [hx - r, -hz + r, (3 * Math.PI) / 2],
  ];
  for (const [cx, cz, a0] of corners) {
    for (let k = 0; k <= seg; k++) {
      const t = a0 + (k / seg) * (Math.PI / 2);
      pts.push(new THREE.Vector2(cx + Math.cos(t) * r, cz + Math.sin(t) * r));
    }
  }
  return pts;
}

function cushionGeometry(c) {
  const n = c.nose;
  const [ea, eb] = c.ends;
  const under = 0.012; // 库鼻下沿向内收（真实库边是上凸的“鼻”）
  const v = [];
  const tri = (a, b, d) => v.push(...a, ...b, ...d);
  const quad = (a, b, d, e) => {
    tri(a, b, d);
    tri(a, d, e);
  };
  const A0 = [ea.tipX - n.nx * under, 0, ea.tipZ - n.nz * under];
  const B0 = [eb.tipX - n.nx * under, 0, eb.tipZ - n.nz * under];
  const A1 = [ea.tipX, NOSE_H, ea.tipZ];
  const B1 = [eb.tipX, NOSE_H, eb.tipZ];
  const FA0 = [ea.endX, 0, ea.endZ];
  const FB0 = [eb.endX, 0, eb.endZ];
  const FA1 = [ea.endX, RAIL_TOP, ea.endZ];
  const FB1 = [eb.endX, RAIL_TOP, eb.endZ];
  quad(A0, B0, B1, A1); // 库鼻面
  quad(A1, B1, FB1, FA1); // 顶面（从库鼻斜向木框）
  quad(A0, FA0, FA1, A1); // 袋口斜面
  quad(B0, FB0, FB1, B1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  const uv = [];
  for (let i = 0; i < v.length; i += 3) uv.push(v[i], v[i + 2]);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

export function createTable(table) {
  const group = new THREE.Group();
  const { pts: inner, cushions } = innerBoundary(table);
  const innerV = inner.map(([x, z]) => new THREE.Vector2(x, -z));

  // ---- 台呢 ----
  const clothTex = makeClothTexture();
  const clothMat = new THREE.MeshStandardMaterial({
    map: clothTex,
    roughness: 0.96,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  const bed = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(innerV)), clothMat);
  bed.rotation.x = -Math.PI / 2;
  bed.receiveShadow = true;
  group.add(bed);

  // ---- 库边 ----
  for (const c of cushions) {
    const m = new THREE.Mesh(cushionGeometry(c), clothMat);
    m.receiveShadow = true;
    m.castShadow = true;
    group.add(m);
  }

  // ---- 木框（带袋口缺口）----
  const outer = new THREE.Shape(roundedRect(HX + RAIL_WIDTH, HZ + RAIL_WIDTH, 0.075));
  outer.holes.push(new THREE.Path(innerV.slice().reverse()));
  const woodTex = makeWoodTexture();
  const woodMat = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.42, metalness: 0.05 });
  const rail = new THREE.Mesh(
    new THREE.ExtrudeGeometry(outer, { depth: RAIL_TOP, bevelEnabled: false, curveSegments: 10 }),
    woodMat,
  );
  rail.rotation.x = -Math.PI / 2;
  rail.receiveShadow = true;
  rail.castShadow = true;
  group.add(rail);

  // ---- 袋洞 ----
  const holeMat = new THREE.MeshBasicMaterial({ color: 0x050505 });
  const holeGeo = new THREE.CircleGeometry(1, 48);
  for (const p of table.pockets) {
    const hole = new THREE.Mesh(holeGeo, holeMat);
    hole.scale.setScalar(p.r);
    hole.rotation.x = -Math.PI / 2;
    hole.position.set(p.cx, 0.0006, p.cz);
    group.add(hole);
  }

  // ---- 台面标记：开球线、置球点 ----
  const markMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  const headLine = new THREE.Mesh(new THREE.PlaneGeometry(0.004, 2 * HZ), markMat);
  headLine.rotation.x = -Math.PI / 2;
  headLine.position.set(-HX / 2, 0.0004, 0);
  group.add(headLine);
  const spotGeo = new THREE.CircleGeometry(0.007, 20);
  for (const x of [-HX / 2, HX / 2]) {
    const s = new THREE.Mesh(spotGeo, markMat);
    s.rotation.x = -Math.PI / 2;
    s.position.set(x, 0.0004, 0);
    group.add(s);
  }

  // ---- 瞄准星（钻石点）----
  const diamondMat = new THREE.MeshStandardMaterial({ color: 0xece4cf, roughness: 0.35 });
  const diamondGeo = new THREE.CylinderGeometry(0.0075, 0.0075, 0.0012, 16);
  const railMid = RAIL_WIDTH - CUSHION_DEPTH / 2 - 0.012;
  const addDiamond = (x, z) => {
    const d = new THREE.Mesh(diamondGeo, diamondMat);
    d.position.set(x, RAIL_TOP + 0.0006, z);
    group.add(d);
  };
  for (const sz of [-1, 1]) {
    for (const k of [1, 2, 3]) {
      addDiamond((-HX * k) / 4, sz * (HZ + railMid));
      addDiamond((HX * k) / 4, sz * (HZ + railMid));
    }
  }
  for (const sx of [-1, 1]) {
    for (const k of [-1, 0, 1]) addDiamond(sx * (HX + railMid), (HZ * k) / 2);
  }

  // ---- 桌身与桌腿 ----
  const bodyMat = new THREE.MeshStandardMaterial({
    map: makeWoodTexture([58, 32, 18], [20, 10, 5]),
    roughness: 0.5,
  });
  const bodyW = 2 * (HX + RAIL_WIDTH) - 0.03;
  const bodyD = 2 * (HZ + RAIL_WIDTH) - 0.03;
  const body = new THREE.Mesh(new THREE.BoxGeometry(bodyW, 0.22, bodyD), bodyMat);
  body.position.y = -0.112;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);
  const legGeo = new THREE.BoxGeometry(0.17, 0.62, 0.17);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(legGeo, bodyMat);
      leg.position.set(sx * (HX - 0.05), -0.22 - 0.31, sz * (HZ - 0.05));
      leg.castShadow = true;
      group.add(leg);
    }
  }

  // ---- 地面 ----
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(16, 16),
    new THREE.MeshStandardMaterial({ color: 0x17191e, roughness: 1 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = FLOOR_Y;
  floor.receiveShadow = true;
  group.add(floor);

  return group;
}

// 球台模型：台呢、库边（带袋口斜面）、木框（袋口处是真实的缺口）、袋洞、瞄准星、桌身与地面。
// 几何完全由物理层的 table.js 数据生成，画面与碰撞体一一对应。

import * as THREE from 'three';
import { HX, HZ, RAIL_TOP, RAIL_WIDTH, CUSHION_DEPTH } from '../physics/table.js';
import { BALL_RADIUS as R } from '../physics/constants.js';
import { FLOOR_Y } from './room.js';
import { makeClothTexture, makeWoodTexture } from './textures.js';

const NOSE_H = 0.635 * 2 * R; // 库鼻高度（与物理层 CUSHION_NOSE_SIN 对应）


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
  // 剖面的最前点就是物理库鼻。两端沿各自的袋口斜面取样，保留袋口角度。
  const profile = [
    [0.21, 0], [0.07, 0.025], [0.009, NOSE_H - 0.003], [0, NOSE_H - 0.001],
    [0.012, NOSE_H], [0.055, NOSE_H + 0.0012], [0.76, RAIL_TOP - 0.0005], [1, RAIL_TOP],
  ];
  const vertices = [], uvs = [], indices = [];
  for (const end of c.ends) {
    const dx = end.endX - end.tipX;
    const dz = end.endZ - end.tipZ;
    for (const [t, y] of profile) {
      const x = end.tipX + t * dx;
      const z = end.tipZ + t * dz;
      vertices.push(x, y, z);
      uvs.push(x * c.nose.dx + z * c.nose.dz, y + t * CUSHION_DEPTH);
    }
  }
  const n = profile.length;
  for (let i = 0; i < n - 1; i++) {
    indices.push(i, i + n, i + n + 1, i, i + n + 1, i + 1);
  }
  for (let side = 0; side < 2; side++) {
    const base = vertices.length / 3;
    const end = c.ends[side];
    vertices.push(end.endX, 0, end.endZ);
    uvs.push(Math.hypot(end.endX - end.tipX, end.endZ - end.tipZ), 0);
    for (let i = 0; i < n; i++) {
      const v = (side * n + i) * 3;
      const [x, y, z] = vertices.slice(v, v + 3);
      vertices.push(x, y, z);
      uvs.push(Math.hypot(x - end.tipX, z - end.tipZ), y);
      if (i > 0 && side === 0) indices.push(base, base + i, base + i + 1);
      if (i > 0 && side === 1) indices.push(base, base + i + 1, base + i);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

// ExtrudeGeometry 的端面和侧面使用不同的 UV。按每块扶手的长轴重新排木纹。
function railGrain(geometry) {
  const pos = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < pos.count; i += 3) {
    const x = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const y = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const alongX = HX - Math.abs(x) > HZ - Math.abs(y);
    for (let j = i; j < i + 3; j++) {
      const length = alongX ? pos.getX(j) : pos.getY(j);
      const across = alongX ? pos.getY(j) : pos.getX(j);
      uv.setXY(j, length * 0.95, (across + pos.getZ(j)) * 1.75);
    }
  }
  return geometry;
}

// 压铸护角与黑色袋领都沿物理袋口的外弧收边，开口内保留完整的下球空间。
function addPocketCap(group, p, metal, rubber) {
  const arc = [[p.e1x, p.e1z], ...pocketArc(p, p.e1x, p.e1z, p.e2x, p.e2z, 36), [p.e2x, p.e2z]];
  const sx = p.sx || 1;
  const local = arc.map(([x, z]) => [x * sx, z * p.sz]);
  const first = local[0];
  const last = local[local.length - 1];
  const outerX = HX + RAIL_WIDTH;
  const outerZ = HZ + RAIL_WIDTH;
  const cap = new THREE.Shape();
  cap.moveTo(...first);
  for (const [x, z] of local.slice(1)) cap.lineTo(x, z);
  if (p.kind === 'corner') {
    cap.lineTo(last[0], last[1] - 0.048);
    cap.lineTo(outerX, last[1] - 0.048);
    cap.lineTo(outerX, outerZ - 0.075);
    cap.absarc(outerX - 0.075, outerZ - 0.075, 0.075, 0, Math.PI / 2, false);
  } else {
    cap.lineTo(last[0] + 0.033, last[1]);
    cap.lineTo(last[0] + 0.033, outerZ);
  }
  const startX = first[0] - (p.kind === 'corner' ? 0.048 : 0.033);
  cap.lineTo(startX, outerZ);
  cap.lineTo(startX, first[1]);
  cap.closePath();

  const plate = new THREE.Mesh(new THREE.ExtrudeGeometry(cap, {
    depth: 0.003, bevelThickness: 0.0011, bevelSize: 0.001, bevelSegments: 2,
  }), metal);
  plate.rotation.x = -Math.PI / 2;
  plate.scale.set(sx, -p.sz, 1);
  plate.position.y = RAIL_TOP;
  plate.receiveShadow = true;
  group.add(plate);

  // 袋领向内探出 2 毫米，遮住木框切面的弦边。
  const lip = new THREE.Shape();
  const cx = p.cx * sx;
  const cz = p.cz * p.sz;
  const innerScale = 1 - 0.002 / p.r;
  const lipEdge = local.map(([x, z]) => [cx + (x - cx) * innerScale, cz + (z - cz) * innerScale]);
  lip.moveTo(...lipEdge[0]);
  for (const [x, z] of lipEdge.slice(1)) lip.lineTo(x, z);
  for (const [x, z] of local.slice().reverse()) {
    const scale = (p.r + 0.007) / p.r;
    lip.lineTo(cx + (x - cx) * scale, cz + (z - cz) * scale);
  }
  lip.closePath();
  const collar = new THREE.Mesh(new THREE.ExtrudeGeometry(lip, {
    depth: RAIL_TOP + 0.006, bevelThickness: 0.0015, bevelSize: 0.0014, bevelSegments: 2,
  }), rubber);
  collar.rotation.copy(plate.rotation);
  collar.scale.copy(plate.scale);
  collar.position.y = -0.0005;
  collar.receiveShadow = true;
  group.add(collar);
}

export function createTable(table) {
  const group = new THREE.Group();
  const { pts: inner, cushions } = innerBoundary(table);
  const innerV = inner.map(([x, z]) => new THREE.Vector2(x, -z));

  // ---- 台呢 ----
  const clothTex = makeClothTexture();
  const clothMat = new THREE.MeshPhysicalMaterial({
    map: clothTex,
    bumpMap: clothTex,
    bumpScale: 0.00014,
    sheen: 0.26,
    sheenColor: 0x649a88,
    sheenRoughness: 0.85,
    roughness: 0.96,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  // 台呢和桌身共用开孔轮廓，低机位也能看到袋壁和下沉中的球。
  const deck = new THREE.Shape(roundedRect(HX + RAIL_WIDTH - 0.015, HZ + RAIL_WIDTH - 0.015, 0.065));
  for (const p of table.pockets) {
    const opening = new THREE.Path();
    opening.absarc(p.cx, -p.cz, p.r, 0, 2 * Math.PI, true);
    deck.holes.push(opening);
  }
  const bed = new THREE.Mesh(new THREE.ShapeGeometry(deck, 24), clothMat);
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
  const woodMat = new THREE.MeshPhysicalMaterial({
    map: woodTex, color: 0xbd8663, roughness: 0.36, clearcoat: 0.6, clearcoatRoughness: 0.24,
  });
  const rail = new THREE.Mesh(
    railGrain(new THREE.ExtrudeGeometry(outer, { depth: RAIL_TOP - 0.002, bevelThickness: 0.001, bevelSize: 0.0015, bevelSegments: 2, curveSegments: 10 })),
    woodMat,
  );
  rail.rotation.x = -Math.PI / 2;
  rail.position.y = 0.001;
  rail.receiveShadow = true;
  rail.castShadow = true;
  group.add(rail);

  // ---- 袋洞 ----
  // 剖面从袋底向上收口。顶点色模拟袋底遮光，六个袋口共享一份网格。
  const profile = [
    [0, -0.19, 0.08], [0.66, -0.19, 0.08], [0.78, -0.12, 0.2],
    [0.89, -0.034, 0.62], [0.94, -0.007, 0.85], [1, 0, 1],
  ];
  const linerGeo = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 48);
  const colors = [];
  for (let i = 0; i < linerGeo.attributes.position.count; i++) {
    const shade = profile[i % profile.length][2];
    colors.push(shade, shade, shade);
  }
  linerGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const leather = new THREE.MeshPhysicalMaterial({
    color: 0x302922, vertexColors: true, roughness: 0.88, specularIntensity: 0.2, side: THREE.DoubleSide,
  });
  const bronze = new THREE.MeshStandardMaterial({ color: 0xae8758, metalness: 0.76, roughness: 0.32 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x282420, roughness: 0.69 });
  for (const p of table.pockets) {
    addPocketCap(group, p, bronze, rubber);
    const liner = new THREE.Mesh(linerGeo, leather);
    liner.scale.set(p.r, 1, p.r);
    liner.position.set(p.cx, 0, p.cz);
    liner.receiveShadow = true;
    group.add(liner);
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
  const diamondGeo = new THREE.CylinderGeometry(0.009, 0.009, 0.0012, 4);
  const railMid = RAIL_WIDTH - CUSHION_DEPTH / 2 - 0.012;
  const addDiamond = (x, z) => {
    const d = new THREE.Mesh(diamondGeo, diamondMat);
    d.scale.set(Math.abs(x) > HX ? 1.5 : 0.65, 1, Math.abs(z) > HZ ? 1.5 : 0.65);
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
    map: woodTex, color: 0x93684d,
    roughness: 0.5,
  });
  const body = new THREE.Mesh(
    railGrain(new THREE.ExtrudeGeometry(deck, { depth: 0.22, bevelEnabled: false, curveSegments: 24 })),
    bodyMat,
  );
  body.rotation.x = -Math.PI / 2;
  body.position.y = -0.222;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);
  // 围板下沿的实木压条，以及桌腿的车木轮廓和金属脚套。
  const molding = new THREE.Shape(roundedRect(HX + RAIL_WIDTH - 0.012, HZ + RAIL_WIDTH - 0.012, 0.068));
  const trim = new THREE.Mesh(railGrain(new THREE.ExtrudeGeometry(molding, {
    depth: 0.016, bevelSize: 0.005, bevelThickness: 0.004, bevelSegments: 3,
  })), bodyMat);
  trim.rotation.x = -Math.PI / 2;
  trim.position.y = -0.225;
  trim.castShadow = true;
  group.add(trim);

  const legProfile = [
    [0.074, 0.035], [0.087, 0.056], [0.087, 0.077], [0.068, 0.09], [0.058, 0.12],
    [0.067, 0.17], [0.089, 0.32], [0.097, 0.39], [0.094, 0.42], [0.077, 0.45],
    [0.075, 0.466], [0.104, 0.474], [0.104, 0.495], [0.092, 0.507], [0.11, 0.63],
  ];
  const legGeo = new THREE.LatheGeometry(legProfile.map(([r, y]) => new THREE.Vector2(r, y)), 40);
  const ferrule = new THREE.CylinderGeometry(0.076, 0.079, 0.04, 40);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(legGeo, bodyMat);
      leg.position.set(sx * (HX - 0.065), FLOOR_Y, sz * (HZ - 0.055));
      leg.castShadow = leg.receiveShadow = true;
      const foot = new THREE.Mesh(ferrule, bronze);
      foot.position.set(leg.position.x, FLOOR_Y + 0.02, leg.position.z);
      group.add(leg, foot);
    }
  }
  return group;
}

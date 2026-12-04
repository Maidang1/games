// 球台几何：库边线段、袋口。
// 坐标系：x 沿球台长边（开球区在 -x，球堆在 +x），z 沿短边，y 向上。
// 库边用“线段 + 朝向台面一侧的法线”表示；袋口处库边切成斜面（facing）。

const DEG = Math.PI / 180;

export const HX = 1.27; // 长边半长（9 英尺台：2.54 m × 1.27 m）
export const HZ = 0.635; // 短边半长

export const CORNER_MOUTH = 0.114; // 角袋袋口宽（两库鼻之间）
export const SIDE_MOUTH = 0.127; // 中袋袋口宽
export const CUSHION_DEPTH = 0.05; // 库边从库鼻到木框的水平深度
export const CORNER_FACING_DEG = 38; // 角袋斜面与库鼻延长线的夹角（库边内侧夹角 142°）
export const SIDE_FACING_DEG = 14; // 中袋斜面与库鼻法线的夹角（库边内侧夹角 104°）
export const CORNER_CAPTURE = 0.022; // 球心越过袋口线多远后判定落袋
export const SIDE_CAPTURE = 0.028;
export const RAIL_TOP = 0.045; // 木框顶面高度
export const RAIL_WIDTH = 0.125; // 木框宽度

function makeSegment(ax, az, bx, bz, nx, nz, kind) {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz);
  return { ax, az, bx, bz, dx: dx / len, dz: dz / len, len, nx, nz, kind };
}

export function buildTable() {
  const segments = [];
  const pockets = [];

  const c = CORNER_MOUTH / Math.SQRT2; // 角袋在每条库边上让出的长度
  const s2 = SIDE_MOUTH / 2;
  const ca = Math.cos(CORNER_FACING_DEG * DEG);
  const sa = Math.sin(CORNER_FACING_DEG * DEG);
  const cs = Math.cos(SIDE_FACING_DEG * DEG);
  const ss = Math.sin(SIDE_FACING_DEG * DEG);
  const D = CUSHION_DEPTH;

  // 斜面：法线取垂直于斜面、并指向所属袋口口中点的一侧
  function addFacing(tipX, tipZ, fx, fz, len, mx, mz) {
    let nx = fz;
    let nz = -fx;
    if (nx * (mx - tipX) + nz * (mz - tipZ) < 0) {
      nx = -nx;
      nz = -nz;
    }
    segments.push(
      makeSegment(tipX, tipZ, tipX + fx * len, tipZ + fz * len, nx, nz, 'facing'),
    );
  }

  for (const sz of [-1, 1]) {
    // ---- 长边库（z = sz * HZ），被中袋分成左右两段 ----
    for (const sx of [-1, 1]) {
      const x0 = sx < 0 ? -HX + c : s2;
      const x1 = sx < 0 ? -s2 : HX - c;
      segments.push(makeSegment(x0, sz * HZ, x1, sz * HZ, 0, -sz, 'nose'));

      // 朝向角袋的斜面
      const cmx = sx * (HX - c / 2);
      const cmz = sz * (HZ - c / 2);
      addFacing(sx * (HX - c), sz * HZ, sx * ca, sz * sa, D / sa, cmx, cmz);

      // 朝向中袋的斜面
      addFacing(sx * s2, sz * HZ, -sx * ss, sz * cs, D / cs, 0, sz * HZ);
    }

    // ---- 中袋 ----
    {
      const e = s2 - D * Math.tan(SIDE_FACING_DEG * DEG); // 斜面末端到袋口中线的距离
      const k = D - s2 * Math.tan(SIDE_FACING_DEG * DEG) + D * Math.tan(SIDE_FACING_DEG * DEG) ** 2;
      const cx = 0;
      const cz = sz * (HZ + k);
      const r = Math.hypot(e, D - k);
      pockets.push({
        id: pockets.length,
        kind: 'side',
        sx: 0,
        sz,
        mx: 0,
        mz: sz * HZ,
        dirX: 0,
        dirZ: sz,
        capture: SIDE_CAPTURE,
        cx,
        cz,
        r,
        t1x: -s2,
        t1z: sz * HZ,
        t2x: s2,
        t2z: sz * HZ,
        e1x: -e,
        e1z: sz * (HZ + D),
        e2x: e,
        e2z: sz * (HZ + D),
      });
    }
  }

  // ---- 短边库（x = ±HX）----
  for (const sx of [-1, 1]) {
    segments.push(makeSegment(sx * HX, -HZ + c, sx * HX, HZ - c, -sx, 0, 'nose'));
    for (const sz of [-1, 1]) {
      const cmx = sx * (HX - c / 2);
      const cmz = sz * (HZ - c / 2);
      addFacing(sx * HX, sz * (HZ - c), sx * sa, sz * ca, D / ca, cmx, cmz);
    }
  }

  // ---- 角袋 ----
  const cot = ca / sa;
  const kCorner = (D / sa - c * ca) / (ca + sa);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const cx = sx * (HX + kCorner);
      const cz = sz * (HZ + kCorner);
      const e1x = sx * (HX - c + D * cot);
      const e1z = sz * (HZ + D);
      pockets.push({
        id: pockets.length,
        kind: 'corner',
        sx,
        sz,
        mx: sx * (HX - c / 2),
        mz: sz * (HZ - c / 2),
        dirX: sx * Math.SQRT1_2,
        dirZ: sz * Math.SQRT1_2,
        capture: CORNER_CAPTURE,
        cx,
        cz,
        r: Math.hypot(cx - e1x, cz - e1z),
        t1x: sx * (HX - c),
        t1z: sz * HZ,
        t2x: sx * HX,
        t2z: sz * (HZ - c),
        e1x,
        e1z,
        e2x: sx * (HX + D),
        e2z: sz * (HZ - c + D * cot),
      });
    }
  }

  return { segments, pockets, hx: HX, hz: HZ };
}

// 常用点位
export const HEAD_SPOT_X = -HX / 2; // 开球点
export const FOOT_SPOT_X = HX / 2; // 置球点（球堆顶点）

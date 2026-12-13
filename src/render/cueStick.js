// 球杆模型与摆位：皮头对准击球点，杆身沿出杆方向向后延伸，蓄力时向后拉。

import * as THREE from 'three';
import { BALL_RADIUS as R } from '../physics/constants.js';
import { HX, HZ } from '../physics/table.js';
import { makeWoodTexture } from './textures.js';

const X_AXIS = new THREE.Vector3(1, 0, 0);

// 沿 +X 排列：皮头在 x = 0，杆尾在 -X
const PARTS = [
  { r1: 0.0057, r2: 0.0062, len: 0.002, color: 0x6489a0, rough: 0.94 }, // 皮头（巧克）
  { r1: 0.0062, r2: 0.0063, len: 0.005, color: 0x594234, rough: 0.85 }, // 皮头侧面
  { r1: 0.0063, r2: 0.0063, len: 0.021, color: 0xe7e1cd, rough: 0.4 }, // 先角
  { r1: 0.0063, r2: 0.0104, len: 0.7, color: 0xe6bb86, rough: 0.35, wood: 'maple' }, // 前肢
  { r1: 0.0104, r2: 0.0105, len: 0.007, color: 0x1f1612, rough: 0.35 },
  { r1: 0.0105, r2: 0.0107, len: 0.016, color: 0xe8d3ad, rough: 0.26, metal: 0.85 }, // 接口
  { r1: 0.0107, r2: 0.0108, len: 0.007, color: 0x1f1612, rough: 0.35 },
  { r1: 0.0108, r2: 0.0142, len: 0.34, color: 0x8d5a40, rough: 0.3, wood: 'walnut' }, // 后把
  { r1: 0.0142, r2: 0.0149, len: 0.28, color: 0x161616, rough: 0.85 }, // 缠线
  { r1: 0.0149, r2: 0.0152, len: 0.05, color: 0x8d5a40, rough: 0.3, wood: 'walnut' }, // 尾堵
];

export const MAX_PULL = 0.34; // 满力时球杆向后拉的距离（米）

// 两条面光源没有实时阴影，补上杆身在台呢上的柔影。杆抬高时半影变宽、变淡。
function shaftShadow() {
  const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(-0.5, 0, 0);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { heights: { value: new THREE.Vector2() } },
    vertexShader: `
      varying vec2 surface;
      void main() {
        surface = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying vec2 surface;
      uniform vec2 heights;
      void main() {
        float h = mix(heights.y, heights.x, surface.x);
        float width = 0.08 + 1.6 * min(0.2, h);
        float d = (surface.y - 0.5) / width;
        float endFade = smoothstep(0.0, 0.05, 1.0 - surface.x) * smoothstep(0.0, 0.05, surface.x);
        gl_FragColor = vec4(0.0, 0.0, 0.0, 0.38 * exp(-d*d - 13.0*h) * endFade);
      }`,
  });
  return new THREE.Mesh(plane, mat);
}

export class CueView {
  constructor() {
    this.group = new THREE.Group();
    this.stick = new THREE.Group();
    this.shadow = shaftShadow();
    this.group.add(this.stick, this.shadow);
    let x = 0;
    for (const p of PARTS) {
      const g = new THREE.CylinderGeometry(p.r1, p.r2, p.len, 32);
      if (p.wood) {
        const uv = g.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) * p.len, uv.getX(i) * 0.36);
      }
      g.rotateZ(-Math.PI / 2); // 圆柱轴 +Y → +X
      g.translate(x - p.len / 2, 0, 0);
      const m = new THREE.Mesh(
        g,
        new THREE.MeshStandardMaterial({
          color: p.color, roughness: p.rough, metalness: p.metal || 0,
          map: p.wood ? makeWoodTexture(p.wood) : null,
        }),
      );
      m.castShadow = true;
      this.stick.add(m);
      x -= p.len;
    }
    this.length = -x;
    this.group.visible = false;
    this._f = new THREE.Vector3();
  }

  show() {
    this.group.visible = true;
  }

  hide() {
    this.group.visible = false;
  }

  /**
   * @param {{x:number,z:number}} ball 母球位置
   * @param {object} s computeStrike() 的结果（fx/fy/fz 为出杆方向，contactX/Y/Z 为击球点相对球心）
   * @param {number} pull 向后拉的距离（米）
   */
  setPose(ball, s, pull) {
    const f = this._f.set(s.fx, s.fy, s.fz);
    this.stick.quaternion.setFromUnitVectors(X_AXIS, f);
    this.stick.position.set(
      ball.x + s.contactX - f.x * pull,
      R + s.contactY - f.y * pull,
      ball.z + s.contactZ - f.z * pull,
    );
    const { x, y, z } = this.stick.position;
    // 将投影截到库边，避免悬在球台外；大角度抬杆只在皮头附近留下阴影。
    const limitX = (HX + Math.sign(f.x) * x) / Math.abs(f.x);
    const limitZ = (HZ + Math.sign(f.z) * z) / Math.abs(f.z);
    const length = Math.min(this.length, limitX, limitZ);
    this.shadow.visible = length > 0 && y < 0.32 && Math.abs(x) <= HX && Math.abs(z) <= HZ;
    if (!this.shadow.visible) return;
    this.shadow.position.set(x, 0.0003, z);
    this.shadow.rotation.y = Math.atan2(-f.z, f.x);
    this.shadow.scale.set(length * Math.hypot(f.x, f.z), 1, 0.14);
    this.shadow.material.uniforms.heights.value.set(y, y - length * f.y);
  }
}

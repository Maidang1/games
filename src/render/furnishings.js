// 第一人称附近的实景物件。相同材质的静态零件合并，沿用球台的灯光。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { FURNITURE, ROOM } from '../game/firstPerson.js';
import { RAIL_TOP, HX } from '../physics/table.js';
import { makeWoodTexture } from './textures.js';

function printTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 980;
  const c = canvas.getContext('2d');
  c.fillStyle = '#e1cf9d';
  c.fillRect(0, 0, 768, 980);
  c.fillStyle = '#173838';
  c.fillRect(34, 34, 700, 912);
  c.strokeStyle = '#bb9253';
  c.lineWidth = 3;
  for (let i = 0; i < 14; i++) {
    c.beginPath();
    c.arc(384, 441, 199 + i * 9, 0, Math.PI * 2);
    c.stroke();
  }
  c.fillStyle = '#e7d9b7';
  c.beginPath();
  c.arc(384, 441, 182, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#b66935';
  c.fillRect(228, 364, 312, 152);
  c.fillStyle = '#e7d9b7';
  c.beginPath();
  c.arc(384, 441, 101, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#0b272b';
  c.textAlign = 'center';
  c.font = 'bold 168px Georgia';
  c.fillText('9', 384, 489);
  c.fillStyle = '#e7d9b7';
  c.font = '52px Georgia';
  c.fillText('B I L L I A R D S', 384, 842);
  c.font = '22px Georgia';
  c.fillText('S O C I A L     C L U B', 384, 904);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function furnishings(floor) {
  const group = new THREE.Group();
  const batches = new Map();
  const mat = (color, options = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.62, ...options });
  const oak = mat(0xb98d6f, { map: makeWoodTexture() });
  const dark = mat(0x3a4848);
  const green = mat(0x244b44);
  const hide = mat(0x874329, { roughness: 0.49 });
  const trim = mat(0xc39251, { metalness: 0.52, roughness: 0.34 });
  const maple = mat(0xd3a976);
  const black = mat(0x100f0d);
  const lamp = mat(0xffdcaa, { emissive: 0xffdda0, emissiveIntensity: 2.6 });
  const print = mat(0xffffff, { map: printTexture() });
  function add(m, geo, x, y, z) {
    if (!batches.has(m)) batches.set(m, []);
    batches.get(m).push(geo.translate(x, y, z));
  }
  function box(m, x, y, z, w, h, d, radius = 0) {
    const geometry = radius ? new RoundedBoxGeometry(w, h, d, 3, radius) : new THREE.BoxGeometry(w, h, d);
    add(m, geometry.index ? geometry.toNonIndexed() : geometry, x, y, z);
  }
  function rod(m, x, y, z, r, h, bottom = r) {
    add(m, new THREE.CylinderGeometry(r, bottom, h, 20).toNonIndexed(), x, y, z);
  }

  // 吊灯下缘在两条面光源之外，不进入俯视、转播等经典镜头。
  box(green, 0, 1.275, 0, 2.32, 0.19, 0.71, 0.04);
  box(trim, 0, 1.19, 0, 2.34, 0.035, 0.73, 0.012);
  box(dark, 0, 1.175, 0, 2.32, 0.028, 0.7);
  box(lamp, 0, 1.157, 0, 2.22, 0.018, 0.615);
  for (let i = -8; i <= 8; i++) box(dark, i * 0.13, 1.144, 0, 0.009, 0.013, 0.63);
  for (const s of [-1, 1]) {
    rod(black, s * 0.81, 2.46, 0, 0.008, 2.25);
    rod(trim, s * 0.81, 1.39, 0, 0.05, 0.08);
    const x = s * ROOM.x;
    box(dark, x, 0.69, 0, 0.09, 3.1, 2 * ROOM.z);
    box(oak, x - s * 0.045, floor + 0.46, 0, 0.06, 0.92, 2 * ROOM.z);
    box(trim, x - s * 0.085, floor + 0.927, 0, 0.05, 0.018, 2 * ROOM.z);
    for (let i = -6; i <= 6; i++) box(oak, x - s * 0.092, floor + 0.46, i * 0.49, 0.05, 0.91, 0.04);
    box(trim, x - s * 0.056, 0.846, 0, 0.04, 0.995, 0.79);
    const frame = new THREE.PlaneGeometry(0.75, 0.96).rotateY(-s * Math.PI / 2).toNonIndexed();
    add(print, frame, x - s * 0.078, 0.846, 0);
    for (const side of [-1, 1]) {
      const z = side * 1.96;
      box(trim, x - s * 0.08, 0.955, z, 0.08, 0.44, 0.1);
      rod(lamp, x - s * 0.19, 0.955, z, 0.054, 0.345);
      for (const dy of [-0.19, 0.19]) rod(trim, x - s * 0.19, 0.955 + dy, z, 0.065, 0.045);
      // 光晕使用径向渐变，避免为每盏壁灯增加实时光源。
      const wash = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.9), new THREE.ShaderMaterial({
        vertexShader: 'varying vec2 v; void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader: 'varying vec2 v; void main(){vec2 p=v-0.5;gl_FragColor=vec4(1.,.59,.22,.38*exp(-22.*dot(p,p)));}',
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      wash.rotation.y = -s * Math.PI / 2;
      wash.position.set(x - s * 0.05, 0.955, z);
      group.add(wash);
    }
    // 长边保留通向全景球房的开口。
    const z = s * ROOM.z;
    box(oak, 0, floor + 0.42, z, ROOM.x * 2, 0.84, 0.11);
    box(trim, 0, floor + 0.86, z, ROOM.x * 2, 0.037, 0.14);
    for (let i = -2; i <= 2; i++) {
      box(oak, i * 1.93, 1.03, z, 0.1, 2.14, 0.11);
      box(trim, i * 1.93, 0.14, z, 0.112, 0.032, 0.126);
    }
    box(oak, 0, 2.05, z, ROOM.x * 2, 0.2, 0.13);
  }
  box(dark, 0, 2.18, 0, ROOM.x * 2, 0.13, ROOM.z * 2);
  for (const { type, x, z, w, d } of FURNITURE) {
    const side = Math.sign(x);
    if (type === 'seat') {
      for (const a of [-0.22, 0.22]) for (const b of [-0.22, 0.22]) rod(oak, x+a, floor+0.155, z+b, 0.036, 0.31);
      box(hide, x, floor + 0.36, z, w, 0.19, d, 0.075);
      box(hide, x + 0.255 * side, floor + 0.64, z, 0.16, 0.57, d, 0.072);
      for (const offset of [-0.302, 0.302]) box(hide, x, floor + 0.51, z + offset, 0.64, 0.26, 0.12, 0.055);
    } else if (type === 'table') {
      rod(dark, x, floor + 0.34, z, 0.04, 0.68);
      rod(dark, x, floor + 0.027, z, 0.12, 0.054, 0.22);
      rod(oak, x, floor + 0.7, z, 0.28, 0.05);
      rod(trim, x, floor + 0.69, z, 0.282, 0.012);
    } else {
      box(oak, x + side * 0.058, floor + 0.995, z, 0.08, 1.83, d);
      for (const y of [0.18,1.31]) box(oak, x, floor + y, z, 0.245, 0.052, d);
      for (let i = -4; i <= 4; i++) {
        const p = z + i * 0.115;
        rod(i % 2 ? green : hide, x - side * 0.045, floor + 0.546, p, 0.011, 0.68, 0.019);
        rod(trim, x - side * 0.045, floor + 0.862, p, 0.012, 0.038);
        rod(maple, x - side * 0.045, floor + 1.268, p, 0.006, 0.77, 0.011);
      }
    }
  }
  box(mat(0x236891), -HX - 0.086, RAIL_TOP + 0.012, 0.411, 0.024, 0.024, 0.024, 0.002);
  box(mat(0xe2cda7), -HX - 0.086, RAIL_TOP + 0.01, 0.411, 0.0245, 0.014, 0.0245);
  for (const [material, parts] of batches) {
    // 使用世界位置对静态物件补暖色间接光，强化墙灯附近与下方的明暗层次。
    material.onBeforeCompile = shader => {
      shader.vertexShader = 'varying vec3 objectPos; varying float objectNormalY;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\n objectPos = position; objectNormalY = normal.y;');
      shader.fragmentShader = 'varying vec3 objectPos; varying float objectNormalY;\n' + shader.fragmentShader.replace(
        '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        vec3 lightDelta = abs(objectPos) - vec3(3.94,0.955,1.96);
        lightDelta.y = objectPos.y - 0.955;
        float wash = 0.5 / (0.3 + dot(lightDelta,lightDelta));
        float bounce = smoothstep(-0.86, -0.2, objectPos.y);
        totalEmissiveRadiance += diffuseColor.rgb * (vec3(1.,0.69,0.42)*wash + 0.05) *
           (0.28+0.72*bounce) * (0.5 + 0.5 * max(0.,objectNormalY));`);
    };
    const mesh = new THREE.Mesh(mergeGeometries(parts), material);
    group.add(mesh);
    parts.forEach(geo => geo.dispose());
  }
  return group;
}

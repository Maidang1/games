// 球房远景、实拍木地板与台灯。全景和反射使用同一间球房、同一朝向。
import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { furnishings } from './furnishings.js';
import { FURNITURE } from '../game/firstPerson.js';
import { HX, HZ } from '../physics/table.js';
import parquetColor from './assets/parquet.webp';
import parquetRoughness from './assets/parquet-rough.webp';
import hallImage from './assets/billiard-hall.webp';
import hallLight from './assets/hall-light.hdr';

export const FLOOR_Y = -0.84;
export const LEG_X = HX - 0.065;
export const LEG_Z = HZ - 0.055;

// Poly Haven 的 Herringbone Parquet 原图覆盖约 3.4 米。
const FLOOR_WIDTH = 20.4;

function floorTile(url) {
  const texture = new THREE.TextureLoader().load(url);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.setScalar(FLOOR_WIDTH / 3.4);
  texture.anisotropy = 8;
  return texture;
}

// 红通道用于桌下的环境光遮蔽，绿通道让地板外缘逐渐过渡到球房远景。
function floorMask() {
  const size = 512;
  const data = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const x = ((col + 0.5) / size - 0.5) * FLOOR_WIDTH;
      const z = ((row + 0.5) / size - 0.5) * FLOOR_WIDTH;
      const dx = Math.abs(x) - LEG_X;
      const dz = Math.abs(z) - LEG_Z;
      const edge = Math.max(0, dx) ** 2 + Math.max(0, dz) ** 2;
      const foot = Math.max(0, Math.hypot(dx, dz) - 0.065);
      const i = (row * size + col) * 4;
      let ambient = 1;
      for (const item of FURNITURE) {
        const dx = Math.max(0, Math.abs(x - item.x) - item.w * 0.42);
        const dz = Math.max(0, Math.abs(z - item.z) - item.d * 0.42);
        ambient *= 1 - 0.84 * Math.exp(-(dx * dx + dz * dz) / 0.046);
      }
      data[i] = 255 * ambient * (1 - 0.87 * Math.exp(-edge / 0.24)) * (1 - 0.92 * Math.exp(-foot * foot / 0.004));
      data[i + 1] = 255 * (1 - THREE.MathUtils.smoothstep(Math.hypot(x, z), 4.2, FLOOR_WIDTH / 2));
      data[i + 3] = 255;
    }
  }
  const mask = new THREE.DataTexture(data, size, size);
  mask.magFilter = mask.minFilter = THREE.LinearFilter;
  mask.needsUpdate = true;
  return mask;
}

export function addBilliardRoom(scene) {
  const panorama = new THREE.TextureLoader().load(hallImage);
  panorama.colorSpace = THREE.SRGBColorSpace;
  panorama.anisotropy = 4;
  panorama.mapping = THREE.EquirectangularReflectionMapping;
  scene.background = panorama;
  scene.backgroundRotation.y = -0.85;
  scene.backgroundIntensity = 0.24;
  scene.backgroundBlurriness = 0.038;

  new RGBELoader().load(hallLight, (map) => {
    map.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = map;
    scene.environmentRotation.copy(scene.backgroundRotation);
  });
  scene.environmentIntensity = 0.22;
  scene.add(new THREE.HemisphereLight(0xfffaf0, 0xb7d1cc, 0.32));

  const map = floorTile(parquetColor);
  map.colorSpace = THREE.SRGBColorSpace;
  const mask = floorMask();
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(FLOOR_WIDTH, FLOOR_WIDTH),
    new THREE.MeshStandardMaterial({
      map, color: 0x777d84, roughnessMap: floorTile(parquetRoughness), roughness: 1,
      aoMap: mask, alphaMap: mask, transparent: true, depthWrite: false,
    }),
  );
  // 面光源没有遮挡测试，把同一张桌底遮蔽图也用于直射光，避免地板在桌脚下发亮。
  floor.material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <aomap_fragment>', `
      #include <aomap_fragment>
      reflectedLight.directDiffuse *= ambientOcclusion;
      reflectedLight.directSpecular *= ambientOcclusion;
    `);
  };
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = FLOOR_Y;
  floor.renderOrder = -1;
  floor.receiveShadow = true;
  scene.add(floor);

  // 灯箱中部负责投影，长边的两条灯管提供大面积柔光。只渲染一张阴影贴图。
  const key = new THREE.SpotLight(0xfff1db, 5.8, 8, 0.88, 0.74);
  key.position.set(0.14, 1.87, -0.12);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = 0.3;
  key.shadow.camera.far = 4.8;
  key.shadow.bias = -0.00012;
  key.shadow.normalBias = 0.0006;
  key.shadow.radius = 4;
  scene.add(key, key.target);

  RectAreaLightUniformsLib.init();
  for (const z of [-0.225, 0.225]) {
    const lamp = new THREE.RectAreaLight(0xfff9ed, 14.2, 2.05, 0.11);
    lamp.position.set(0, 1.16, z);
    lamp.rotation.x = -Math.PI / 2;
    scene.add(lamp);
  }
  const near = furnishings(FLOOR_Y);
  scene.add(near);
  return near;
}

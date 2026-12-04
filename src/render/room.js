// 球房远景、实拍木地板与台灯。全景和反射使用同一间球房、同一朝向。
import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { HX, HZ } from '../physics/table.js';
import parquetColor from './assets/parquet.webp';
import parquetRoughness from './assets/parquet-rough.webp';
import hallImage from './assets/billiard-hall.webp';
import hallLight from './assets/hall-light.hdr';

export const FLOOR_Y = -0.84;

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
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const x = ((col + 0.5) / size - 0.5) * FLOOR_WIDTH;
      const z = ((row + 0.5) / size - 0.5) * FLOOR_WIDTH;
      const dx = Math.max(0, Math.abs(x) - (HX - 0.12));
      const dz = Math.max(0, Math.abs(z) - (HZ - 0.12));
      const i = (row * size + col) * 4;
      data[i] = 255 - 205 * Math.exp(-(dx * dx + dz * dz) / 0.16);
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
  scene.backgroundIntensity = 0.31;

  new RGBELoader().load(hallLight, (map) => {
    map.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = map;
    scene.environmentRotation.copy(scene.backgroundRotation);
  });
  scene.environmentIntensity = 0.35;

  const map = floorTile(parquetColor);
  map.colorSpace = THREE.SRGBColorSpace;
  const mask = floorMask();
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(FLOOR_WIDTH, FLOOR_WIDTH),
    new THREE.MeshStandardMaterial({
      map, color: 0x8d9092, roughnessMap: floorTile(parquetRoughness), roughness: 0.98,
      aoMap: mask, alphaMap: mask, transparent: true, depthWrite: false,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = FLOOR_Y;
  floor.renderOrder = -1;
  floor.receiveShadow = true;
  scene.add(floor);

  const key = new THREE.SpotLight(0xfff3df, 8.2, 9, 0.94, 0.78);
  key.position.set(0.52, 1.7, 0.28);
  key.target.position.set(0.22, 0, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = 0.3;
  key.shadow.camera.far = 4.8;
  key.shadow.bias = -0.00012;
  key.shadow.normalBias = 0.0006;
  key.shadow.radius = 3.5;
  scene.add(key, key.target);

  // 长方形灯罩在树脂球、漆面和金属上形成宽高光。
  RectAreaLightUniformsLib.init();
  const fill = new THREE.RectAreaLight(0xfff5df, 8, 1.82, 0.35);
  fill.position.set(-0.32, 1.25, -0.3);
  fill.lookAt(-0.32, 0, 0);
  scene.add(fill);
}

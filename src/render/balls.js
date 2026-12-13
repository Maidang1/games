// 球的显示：号码贴图、随角速度滚动旋转、落袋与出界动画。

import * as THREE from 'three';
import { BALL_RADIUS as R } from '../physics/constants.js';
import { MOVING, POCKETED, OFF_TABLE } from '../physics/world.js';
import { makeBallTexture } from './textures.js';
import { createBallFinish } from './ballFinish.js';

const DROP_TIME = 0.3;
const OFF_TIME = 0.7;

// 球与台呢之间的窄接触阴影。整副球共用一次绘制，跳球离台时由台灯投影接替。
function createContactShadows() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const shade = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  shade.addColorStop(0, 'rgba(0, 0, 0, 0.98)');
  shade.addColorStop(0.12, 'rgba(0, 0, 0, 0.9)');
  shade.addColorStop(0.29, 'rgba(0, 0, 0, 0.61)');
  shade.addColorStop(0.49, 'rgba(0, 0, 0, 0.32)');
  shade.addColorStop(0.74, 'rgba(0, 0, 0, 0.08)');
  shade.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, 64, 64);
  const geo = new THREE.PlaneGeometry(R * 3.45, R * 3.45);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false,
  });
  const shadows = new THREE.InstancedMesh(geo, mat, 16);
  shadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  shadows.frustumCulled = false;
  shadows.count = 0;
  return shadows;
}

export class BallView {
  constructor(scene) {
    this.scene = scene;
    this.geo = new THREE.SphereGeometry(R, 48, 32);
    this.meshes = [];
    this.finish = createBallFinish();
    this.contacts = createContactShadows();
    this.contactMatrix = new THREE.Matrix4();
    scene.add(this.contacts);
    this.textures = new Map();
    this.anims = new Map(); // 球号 → 落袋 / 出界动画
    this.cueOverride = null; // 摆放母球时的预览：{ x, z, ok }
    this._dq = new THREE.Quaternion();
    this._axis = new THREE.Vector3();
  }

  // 按当前世界重建所有球（开局时调用）
  reset(world) {
    this.world = world;
    for (const m of this.meshes) {
      this.scene.remove(m);
      m.material.dispose();
    }
    this.anims.clear();
    this.cueOverride = null;
    this.meshes = world.balls.map((b, i) => {
      if (!this.textures.has(b.number)) this.textures.set(b.number, makeBallTexture(b.number));
      const mat = this.finish.material(this.textures.get(b.number));
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // 初始朝向各不相同，号码不会都朝同一面
      mesh.quaternion.setFromEuler(new THREE.Euler(i * 1.7 + 0.4, i * 2.3 + 1.1, i * 0.9));
      this.scene.add(mesh);
      return mesh;
    });
    this.sync(0);
  }

  // 落袋：滑向袋洞中心并下沉
  pocket(ballId, pocket) {
    const b = this.world.balls[ballId];
    this.anims.set(b.number, {
      type: 'pocket',
      t: 0,
      x0: b.x,
      z0: b.z,
      x1: pocket.cx,
      z1: pocket.cz,
    });
  }

  // 跳出台面：按抛体运动继续飞一小段，然后消失
  offTable(ballId) {
    const b = this.world.balls[ballId];
    this.anims.set(b.number, {
      type: 'off',
      t: 0,
      x: b.x,
      y: b.y,
      z: b.z,
      vx: b.vx,
      vy: b.vy,
      vz: b.vz,
    });
  }

  // 被放回台面的球（8 号球 / 9 号球 / 出界球）：清掉动画
  clearAnim(number) {
    this.anims.delete(number);
  }

  sync(dt) {
    const balls = this.world.balls;
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      const m = this.meshes[i];
      if (!m) continue;
      const an = this.anims.get(b.number);

      if (an) {
        an.t += dt;
        if (an.type === 'pocket') {
          const k = Math.min(an.t / DROP_TIME, 1);
          const e = 1 - (1 - k) * (1 - k);
          m.position.set(
            an.x0 + (an.x1 - an.x0) * e,
            R - k * k * 0.17,
            an.z0 + (an.z1 - an.z0) * e,
          );
          m.visible = k < 1;
        } else {
          an.vy -= 9.81 * dt;
          an.x += an.vx * dt;
          an.y += an.vy * dt;
          an.z += an.vz * dt;
          m.position.set(an.x, an.y, an.z);
          m.visible = an.t < OFF_TIME && an.y > -0.8;
        }
        continue;
      }

      if (b.state === POCKETED || b.state === OFF_TABLE) {
        m.visible = false;
        continue;
      }
      m.visible = true;
      m.position.set(b.x, b.y, b.z);

      // 按世界系角速度积分滚动姿态
      if (b.state === MOVING && dt > 0) {
        const w = Math.hypot(b.wx, b.wy, b.wz);
        if (w > 1e-6) {
          this._axis.set(b.wx / w, b.wy / w, b.wz / w);
          this._dq.setFromAxisAngle(this._axis, w * dt);
          m.quaternion.premultiply(this._dq);
        }
      }
    }

    // 摆放母球时的预览位置
    const cueMesh = this.meshes[0];
    if (cueMesh && this.cueOverride) {
      const o = this.cueOverride;
      cueMesh.visible = true;
      cueMesh.position.set(o.x, R, o.z);
      cueMesh.material.emissive.setHex(o.ok ? 0x000000 : 0x8a1010);
      cueMesh.material.opacity = o.ok ? 1 : 0.75;
      cueMesh.material.transparent = !o.ok;
    } else if (cueMesh) {
      cueMesh.material.emissive.setHex(0x000000);
      cueMesh.material.transparent = false;
      cueMesh.material.opacity = 1;
    }

    this.finish.sync(this.meshes, balls);
    let count = 0;
    for (const mesh of this.meshes) {
      const { x, y, z } = mesh.position;
      if (!mesh.visible || y < R - 0.001 || y > R * 2.5) continue;
      const { hx, hz } = this.world.table;
      if (Math.abs(x) > hx || Math.abs(z) > hz) continue;
      const surface = 1 - Math.max(0, y - R) / (1.5 * R);
      this.contactMatrix.makeScale(surface, 1, surface).setPosition(x, 0.00025, z);
      this.contacts.setMatrixAt(count++, this.contactMatrix);
    }
    this.contacts.count = count;
    this.contacts.instanceMatrix.needsUpdate = true;
  }
}

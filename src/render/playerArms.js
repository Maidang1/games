import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BALL_RADIUS as R } from '../physics/constants.js';
import { CueView } from './cueStick.js';
import model from './assets/arms.glb';
import skin from './assets/arms.webp';

const v = (x, y, z) => new THREE.Vector3(x, y, z);
const up = v(0, 1, 0);
const basis = (x, y, z) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
const pos = bone => bone.getWorldPosition(v());
const rot = bone => bone.getWorldQuaternion(new THREE.Quaternion());
const direction = (a, b) => b.clone().sub(a).normalize();
const swing = (a, b) => new THREE.Quaternion().setFromUnitVectors(a, b);

function pose(bone, point, quaternion) {
  bone.position.copy(bone.parent.worldToLocal(point.clone()));
  bone.quaternion.copy(rot(bone.parent).invert().multiply(quaternion));
  bone.updateWorldMatrix(false, false);
}

function cuff() {
  const group = new THREE.Group();
  const profile = [[0.037,0], [0.039,0.002], [0.04,0.034], [0.039,0.037], [0.046,0.04],
    [0.048,0.05], [0.047,0.058], [0.053,0.069], [0.059,0.16], [0.065,0.252], [0.064,0.32], [0.062,0.34], [0.043,0.345]];
  const sleeve = new THREE.Mesh(
    new THREE.LatheGeometry(profile.map(p => new THREE.Vector2(...p)), 32),
    new THREE.MeshStandardMaterial({ color: 0x233541, roughness: 0.93, side: THREE.DoubleSide }),
  );
  sleeve.castShadow = sleeve.receiveShadow = true;
  group.add(sleeve);
  for (const y of [0.005, 0.009, 0.032]) {
    const seam = new THREE.Mesh(new THREE.TorusGeometry(0.039, 0.00085, 6, 32),
      new THREE.MeshStandardMaterial({ color: y === 0.009 ? 0xbe945c : 0x3b4954, roughness: 0.8 }));
    seam.rotation.x = Math.PI / 2;
    seam.position.y = y;
    group.add(seam);
  }
  return group;
}

// 原始手臂为独立的手腕控制骨。建立以中指为 X、手背为 Y 的掌心坐标系。
class Arm {
  constructor(root, side, group) {
    const get = name => root.getObjectByName(name + side);
    const wrist = get('hand');
    this.control = root.getObjectByName('hand' + side + 'control');
    this.clavicle = get('clavicle');
    this.upper = get('upper_arm');
    this.shoulderOffset = pos(this.clavicle).sub(pos(this.upper));
    this.forearm = get('forearm');
    const x = direction(pos(wrist), pos(get('f_middle01')));
    const z0 = direction(pos(get('f_pinky01')), pos(get('f_index01'))).multiplyScalar(side === 'L' ? 1 : -1);
    const y = z0.cross(x).normalize();
    const rest = basis(x, y, x.clone().cross(y)).invert();
    this.restControlInverse = rot(this.control).invert();
    this.handRest = rest.clone().multiply(rot(this.control));
    this.upperRest = rot(this.upper);
    this.foreRest = rot(this.forearm);
    this.upperDir = direction(pos(this.upper), pos(this.forearm));
    this.foreDir = direction(pos(this.forearm), pos(wrist));
    this.cuff = cuff();
    group.add(this.cuff);

    // 关节方向在手掌局部空间内指定。左手五指撑开，右手四指绕杆柄弯曲。
    const left = side === 'L';
    const fingers = ['index', 'middle', 'ring', 'pinky'];
    const bends = left ? [-0.28, -0.43, -0.16] : [-0.62, -1.88, -2.95];
    for (const [i, name] of fingers.entries()) {
      const spread = left ? [0.14, -0.08, -0.35, -0.71][i] : 0;
      this.bend(get, 'f_' + name, rest, bends.map(a => v(Math.cos(a), Math.sin(a), spread)));
    }
    this.bend(get, 'thumb', rest, left
      ? [v(0.5,-0.32,0.85), v(1,0.4,0.13), v(1,0.3,-0.24)]
      : [v(0.55,-0.7,-0.4), v(0.68,-0.74,0), v(0.92,-0.34,0.22)]);
  }

  bend(get, prefix, rest, targets) {
    const chain = targets.map((_, i) => get(prefix + '0' + (i + 1)));
    const local = chain.map((b, i) => {
      const child = chain[i + 1] ?? b.children[0];
      const current = direction(pos(b), pos(child));
      const goal = targets[i].normalize().applyQuaternion(rest.clone().invert());
      return swing(current, goal).multiply(rot(b));
    });
    chain.forEach((b, i) => {
      b.quaternion.copy(rot(b.parent).invert().multiply(local[i]));
      b.updateMatrixWorld(true);
    });
  }

  // 双骨 IK，肘部沿身体外侧弯曲，避免手腕跟随肘部翻转。
  update(shoulder, wrist, orientation, pole) {
    const axis = direction(shoulder, wrist);
    const reach = shoulder.distanceTo(wrist);
    const mid = shoulder.clone().lerp(wrist, 0.5);
    const offset = Math.sqrt(Math.max(0, 0.265 ** 2 - (reach / 2) ** 2));
    const elbow = mid.addScaledVector(pole.addScaledVector(axis, -pole.dot(axis)).normalize(), offset);
    const fore = direction(elbow, wrist);
    const q = orientation.clone().multiply(this.handRest);
    const twist = q.clone().multiply(this.restControlInverse);
    const twistDir = this.foreDir.clone().applyQuaternion(twist);
    const foreRotation = swing(twistDir, fore).multiply(twist).multiply(this.foreRest);
    this.clavicle.position.copy(this.clavicle.parent.worldToLocal(shoulder.clone().add(this.shoulderOffset)));
    pose(this.upper, shoulder, swing(this.upperDir, direction(shoulder, elbow)).multiply(this.upperRest));
    pose(this.forearm, elbow, foreRotation);
    this.forearm.scale.y = Math.max(1, elbow.distanceTo(wrist) / 0.267);
    pose(this.control, wrist, q);
    this.cuff.position.copy(wrist).addScaledVector(fore, -0.028);
    this.cuff.quaternion.setFromUnitVectors(up, fore.negate());
  }
}

export class PlayerArms {
  constructor(scene) {
    this.group = new THREE.Group();
    this.cue = new CueView();
    this.group.add(this.cue.group);
    scene.add(this.group);
    const map = new THREE.TextureLoader().load(skin);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;
    this.ready = new GLTFLoader().parseAsync(model.buffer, '').then(({ scene: root }) => {
      const mesh = root.getObjectByProperty('isSkinnedMesh', true);
      mesh.material = new THREE.MeshStandardMaterial({ map, roughness: 0.68, color: 0xffe7d5 });
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      root.updateMatrixWorld(true);
      this.left = new Arm(root, 'L', this.group);
      this.right = new Arm(root, 'R', this.group);
      this.group.add(root);
    });
  }

  update(eye, weight, ball, support, pull) {
    const k = support ? weight : 0;
    const front = v(Math.cos(eye.yaw), 0, Math.sin(eye.yaw));
    const right = front.clone().cross(up);
    const point = (x, y, z) => v(eye.x, eye.y + y, eye.z).addScaledVector(front, x).addScaledVector(right, z);
    const stick = this.cue.stick;
    const grip = point(0.355, -0.445 + eye.bob * 0.013, 0.32);
    const axis = front.clone().multiplyScalar(0.43).addScaledVector(up, 0.89).addScaledVector(right, -0.15).normalize();
    const tip = grip.clone().addScaledVector(axis, 0.92);
    const bridge = point(0.23, -0.72, -0.34);
    this.cue.show();
    if (k > 0) {
      const p = support.pose;
      const dir = v(p.fx, p.fy, p.fz);
      const contact = v(ball.x + p.contactX, R + p.contactY, ball.z + p.contactZ);
      const rest = contact.clone().addScaledVector(dir, -support.bridge);
      rest.y = Math.max(rest.y - 0.01, support.surface + 0.034);
      const steep = THREE.MathUtils.smoothstep(p.elevation, 0.25, 1);
      rest.addScaledVector(right, -0.026 * steep).addScaledVector(front, -0.054 * steep);
      bridge.lerp(rest, k);
      const actual = contact.addScaledVector(dir, -pull);
      grip.lerp(actual.addScaledVector(dir, -1.19), k);
      axis.lerp(dir, k).normalize();
      tip.copy(grip).addScaledVector(axis, 0.92 + k * 0.27);
      this.cue.setPose(ball, p, pull);
    }
    if (k < 1) {
      stick.position.copy(tip);
      stick.quaternion.setFromUnitVectors(v(1, 0, 0), axis);
      this.cue.shadow.visible = false;
    }
    if (!this.left) return;
    const leftRot = basis(front, up, right).multiply(new THREE.Quaternion().setFromAxisAngle(up, -0.22));
    leftRot.multiply(new THREE.Quaternion().setFromAxisAngle(v(0,0,1), -1.25 * (1 - k)));
    const steep = THREE.MathUtils.smoothstep(support?.elevation ?? 0, 0.25, 1);
    leftRot.multiply(new THREE.Quaternion().setFromAxisAngle(up, 1.16 * steep * k));
    const wrist = bridge.add(v(-0.085, 0, -0.046).applyQuaternion(leftRot));
    this.left.update(point(-0.115, -0.19 + k * 0.105, -0.235), wrist, leftRot,
      right.clone().negate().addScaledVector(up, -0.5 + k * 0.44));
    const outer = right.clone().addScaledVector(axis, -right.dot(axis)).normalize();
    const down = axis.clone().cross(outer);
    const rightRot = basis(down, outer, axis.clone().negate());
    const hand = grip.add(v(-0.108, 0.032, 0.005).applyQuaternion(rightRot));
    this.right.update(point(-0.08 - 0.5 * k, -0.19 + k * 0.24, 0.19), hand, rightRot, right.clone().addScaledVector(up, -0.6 + k * 1.6));
  }
}

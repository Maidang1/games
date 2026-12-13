// 在 Three.js 的 PBR 光照上补上球台局部的遮挡、反射和台呢反光。
// 球是解析几何体，可以直接求反射光线的交点，无需每球渲染一张立方体贴图。
import * as THREE from 'three';
import { BALL_RADIUS as R } from '../physics/constants.js';
import { ballCssColor, isStripeNumber } from './textures.js';

const MAX_BALLS = 16;

const declarations = /* glsl */ `
  uniform int ballCount;
  uniform vec3 centers[${MAX_BALLS}];
  uniform vec3 pigments[${MAX_BALLS}];
  uniform vec3 stripeAxes[${MAX_BALLS}];
`;

const reflections = /* glsl */ `
  // 在世界坐标中以球半径为单位计算，旋转号码贴图时灯管和邻球的倒影仍然固定。
  vec3 point = (cameraPosition - (vViewPosition * mat3(viewMatrix))) / ${R};
  vec3 N = inverseTransformDirection(normal, viewMatrix);
  vec3 V = inverseTransformDirection(geometryViewDir, viewMatrix);
  vec3 ray = reflect(-V, N);
  float nearest = 9.0;
  float occlusion = 0.0;
  float coverage = 0.0;
  vec3 reflection = vec3(0.0);
  for (int i = 0; i < ${MAX_BALLS}; ++i) {
    if (i >= ballCount) break;
    vec3 d = centers[i] - point;
    float d2 = dot(d, d);
    float facing = dot(d, N);
    if (facing <= 0.0 || d2 > 100.0) continue;
    // 从表面看邻球所占的立体角，按法线方向加权。
    occlusion += facing * inversesqrt(d2) / max(1.0, d2);
    float t = dot(d, ray);
    float h = 1.0 - (d2 - t * t);
    if (t <= 0.0 || h < -0.15) continue;
    float hit = t - sqrt(max(h, 0.0));
    if (hit >= nearest) continue;
    nearest = hit;
    vec3 otherNormal = hit * ray - d;
    float ivory = smoothstep(0.51, 0.65, abs(dot(otherNormal, stripeAxes[i])));
    vec3 tint = mix(pigments[i], vec3(0.9, 0.86, 0.73), ivory);
    reflection = tint * (0.34 + 2.25 * max(otherNormal.y, 0.0));
    coverage = smoothstep(-0.15, 0.18, h) * (1.0 - smoothstep(3.0, 9.0, hit));
  }
  float fresnel = 0.052 + 0.948 * pow(1.0 - saturate(dot(N, V)), 5.0);
  float cloth = (1.0 - smoothstep(-0.32, -0.02, ray.y)) * (1.0 - coverage);
  float bounce = (1.0 - smoothstep(1.0, 5.0, point.y)) * (1.0 - smoothstep(-0.85, 0.3, N.y));
  totalDiffuse += diffuseColor.rgb * vec3(0.012, 0.069, 0.048) * bounce;
  totalSpecular *= 1.0 - 0.86 * (coverage + cloth);
  totalSpecular += fresnel * (reflection * coverage + vec3(0.014, 0.146, 0.093) * cloth);
  float contact = mix(0.14, 1.0, smoothstep(-0.05, 0.42, point.y));
  float visibility = contact * exp(-1.41 * occlusion);
  totalDiffuse *= visibility;
  totalSpecular *= visibility;
`;

export function createBallFinish() {
  const vectors = () => Array.from({ length: MAX_BALLS }, () => new THREE.Vector3());
  const palette = Array.from({ length: MAX_BALLS }, (_, n) => new THREE.Color(ballCssColor(n)));
  const uniforms = {
    ballCount: { value: 0 },
    centers: { value: vectors() },
    pigments: { value: palette.slice() },
    stripeAxes: { value: vectors() },
  };
  return {
    material(map) {
      // 酚醛树脂的抛光表面只需要一层介质高光。
      const material = new THREE.MeshPhysicalMaterial({ map, roughness: 0.113, ior: 1.56 });
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms);
        shader.fragmentShader = declarations + shader.fragmentShader.replace(
          '#include <transmission_fragment>', reflections + '\n#include <transmission_fragment>',
        );
      };
      return material;
    },
    sync(meshes, balls) {
      // 只上传仍可见的球，忽略落袋后隐藏的球和非法摆放时的半透明预览。
      let count = 0;
      for (let i = 0; i < meshes.length; ++i) {
        const mesh = meshes[i];
        if (!mesh.visible || mesh.material.transparent) continue;
        const n = balls[i].number;
        uniforms.centers.value[count].copy(mesh.position).divideScalar(R);
        uniforms.pigments.value[count] = palette[n];
        const axis = uniforms.stripeAxes.value[count];
        if (isStripeNumber(n)) axis.set(0, 1, 0).applyQuaternion(mesh.quaternion);
        else axis.set(0, 0, 0);
        count++;
      }
      uniforms.ballCount.value = count;
    },
  };
}

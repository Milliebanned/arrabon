import * as THREE from "three";
import { calm, coin, COLOR, drag, stage } from "./scene-kit.js";

const R = 242; // the plain is the top of a very large ball, so its horizon curves
const EYE = new THREE.Vector3(0, 8, 15.7);
const HITS = 10;

const VERTEX = `
uniform float uTime, uSize;
uniform vec4 uHits[${HITS}];
attribute float seed;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec3 p = position;
  float d = length(p.xz);
  vec2 dir = p.xz / max(d, .001);
  float warp = noise(dir * 1.7 + d * .1) * 3.4 + noise(p.xz * .6) * 1.7;
  float ring = .5 + .5 * cos(44. * log(1. + d * .22) + warp - uTime * .55);
  float patches = noise(vec2(atan(p.z, p.x) * 2.4, d * .55) + 7.) * .7 + noise(p.xz * 1.5) * .5;
  float dense = smoothstep(.4, .85, ring) * smoothstep(.2, .72, patches) * 1.5 * smoothstep(60., 6., d) + .035;
  float lift = ring * .06;
  for (int i = 0; i < ${HITS}; i++) {
    float age = uTime - uHits[i].z;
    if (age < 0. || age > 5.) continue;
    float off = distance(p.xz, uHits[i].xy) - age * 5.;
    float w = uHits[i].w * exp(-off * off * 1.6) * exp(-age * .85);
    dense += w * 1.3; lift += w * .75;
  }
  p.y += lift + .03;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
  float low = gl_Position.y / gl_Position.w;
  dense *= smoothstep(-.86, -.35, low);
  gl_PointSize = dense > seed ? uSize * (.75 + .5 * fract(seed * 91.)) : 0.;
  if (dense <= seed) gl_Position = vec4(2., 2., 2., 1.);
}`;
const FRAGMENT = `
uniform vec3 uColor;
void main() { if (length(gl_PointCoord - .5) > .5) discard; gl_FragColor = vec4(uColor, 1.);
#include <colorspace_fragment>
}`;

/** The front picture: a coin standing on a rippling plain. Spin it, tap it, or touch the ground. */
export function hero(host: HTMLElement): void {
  const s = stage(host, 35);
  const { scene, camera } = s;
  camera.position.copy(EYE);
  camera.lookAt(0, -0.35, 0);
  const aim = camera.quaternion.clone();
  camera.updateMatrixWorld();

  const ball = new THREE.Sphere(new THREE.Vector3(0, -R, 0), R);
  const ground = new THREE.Mesh(new THREE.SphereGeometry(R, 256, 128, 0, Math.PI * 2, 0, 0.32), new THREE.MeshBasicMaterial({ color: COLOR.sand }));
  ground.position.y = -R;
  scene.add(ground);

  const uniforms = {
    uTime: { value: 0 },
    uSize: { value: 3 },
    uColor: { value: new THREE.Color(COLOR.bright) },
    uHits: { value: Array.from({ length: HITS }, () => new THREE.Vector4(0, 0, -99, 0)) },
  };
  const grains = new THREE.Points(new THREE.BufferGeometry(), new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT }));
  grains.frustumCulled = false;
  scene.add(grains);
  const ray = new THREE.Raycaster();
  const hit = new THREE.Vector3();
  // Grains are spread evenly over the screen, not over the plain, so they look equally fine near and far.
  let spread = 0;
  s.onSize((w, h) => {
    uniforms.uSize.value = Math.min(devicePixelRatio, 2) * 1.6;
    const key = Math.round((w / h) * 20);
    if (key === spread) return;
    spread = key;
    const want = Math.min(380_000, Math.round(w * h * 0.48));
    const pos = new Float32Array(want * 3);
    const seed = new Float32Array(want);
    const from = camera.position.clone();
    const turn = camera.quaternion.clone();
    camera.position.copy(EYE);
    camera.quaternion.copy(aim);
    camera.updateMatrixWorld();
    let n = 0;
    for (let i = 0; i < want * 2 && n < want; i++) {
      ray.setFromCamera(new THREE.Vector2(Math.random() * 2.3 - 1.15, Math.random() * 2.1 - 1.15), camera);
      if (!ray.ray.intersectSphere(ball, hit)) continue;
      hit.toArray(pos, n * 3);
      seed[n++] = Math.random();
    }
    camera.position.copy(from);
    camera.quaternion.copy(turn);
    grains.geometry.dispose();
    grains.geometry = new THREE.BufferGeometry();
    grains.geometry.setAttribute("position", new THREE.BufferAttribute(pos.subarray(0, n * 3), 3));
    grains.geometry.setAttribute("seed", new THREE.BufferAttribute(seed.subarray(0, n), 1));
  });

  const key = new THREE.DirectionalLight(0xffffff, 1.7);
  key.position.set(-6, 9, 8);
  scene.add(key);
  const piece = coin();
  const flip = new THREE.Group();
  flip.add(piece);
  scene.add(flip);
  const shade = new THREE.Mesh(new THREE.CircleGeometry(1, 48), new THREE.MeshBasicMaterial({ color: COLOR.blue, transparent: true, depthWrite: false }));
  shade.rotation.x = -Math.PI / 2;
  scene.add(shade);

  let next = 0;
  const ripple = (x: number, z: number, power: number) => void uniforms.uHits.value[next++ % HITS]!.set(x, z, uniforms.uTime.value, power);

  let height = calm ? 0 : 9;
  let speed = 0;
  let tumble = 0; // turns still to make in the air
  let yaw = -0.5;
  let spin = calm ? 0 : 7;
  let held = false;
  const toss = () => {
    if (calm || height > 0.05) return;
    speed = 11;
    tumble = Math.PI * 2;
    spin += 5;
  };

  const pointer = new THREE.Vector2(0, 0);
  const point = (e: PointerEvent) => {
    const b = s.canvas.getBoundingClientRect();
    pointer.set(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2);
    ray.setFromCamera(pointer, camera);
  };
  const lastTrail = new THREE.Vector3(99, 0, 99);
  s.canvas.addEventListener("pointermove", (e) => {
    point(e);
    s.canvas.style.cursor = ray.intersectObject(piece).length ? "grab" : "";
    if (!calm && ray.ray.intersectSphere(ball, hit) && hit.distanceTo(lastTrail) > 1.1) {
      lastTrail.copy(hit);
      ripple(hit.x, hit.z, 0.3);
    }
  });
  drag(s.canvas, {
    move: (dx) => {
      held = true;
      yaw += dx * 0.012;
      spin = dx * 0.6;
    },
    end: () => {
      held = false;
    },
    tap: (e) => {
      point(e);
      if (ray.intersectObject(piece).length) toss();
      else if (ray.ray.intersectSphere(ball, hit)) ripple(hit.x, hit.z, 1);
    },
  });

  let idle = 0;
  s.onFrame((dt, now) => {
    idle = held || height > 0 ? 0 : idle + dt;
    if (idle > 7) toss();
    if (!calm) uniforms.uTime.value += dt;
    if (height > 0 || speed > 0) {
      speed -= 26 * dt;
      height += speed * dt;
      if (height <= 0) {
        height = 0;
        ripple(0, 0, Math.min(1.4, -speed / 9));
        speed = speed < -5 ? -speed * 0.28 : 0;
      }
    }
    if (tumble > 0) tumble = Math.max(0, tumble - dt * 7.6);
    if (!held) {
      yaw += spin * dt;
      spin *= Math.exp(-dt * 1.5);
      const rest = -0.45 + (calm ? 0 : Math.sin(now * 0.7) * 0.22);
      const away = Math.atan2(Math.sin(yaw - rest), Math.cos(yaw - rest));
      if (Math.abs(spin) < 1.2) yaw -= away * Math.min(1, dt * 2.2);
    }
    piece.rotation.y = yaw;
    flip.rotation.x = -tumble;
    flip.position.y = 1 + height;
    const high = 1 / (1 + height * 0.35);
    shade.position.set(0.95 + height * 0.25, 0.05, 0.28 + height * 0.1);
    shade.scale.set(1.15 * high, 0.2 * high + 0.06 * Math.abs(Math.sin(yaw)), 1);
    shade.material.opacity = 0.85 * high;
    if (!calm) {
      camera.position.x += (pointer.x * 0.8 - camera.position.x) * Math.min(1, dt * 2.5);
      camera.quaternion.copy(aim);
      camera.rotateY(camera.position.x * 0.06);
    }
  });
}

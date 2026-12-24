import * as THREE from "three";
import { figures, sculpt, type Who } from "./figures.js";
import { calm, COLOR, drag, ease, stage } from "./scene-kit.js";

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

/**
 * The front picture: a person and an AI agent on a rippling plain. Tap one of them or touch the ground.
 * Returns a function that makes one of them step forward.
 */
export function hero(host: HTMLElement): (who: Who) => void {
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
  let pair: ReturnType<typeof figures> | undefined;
  sculpt().then(
    (solids) => {
      pair = figures(solids);
      pair.grain(Math.min(devicePixelRatio, 2));
      pair.show(shown);
      scene.add(pair.group);
    },
    (e) => console.warn("The figures are missing:", e),
  );
  const ray = new THREE.Raycaster();
  const hit = new THREE.Vector3();
  // Grains are spread evenly over the screen, not over the plain, so they look equally fine near and far.
  let spread = 0;
  s.onSize((w, h) => {
    uniforms.uSize.value = Math.min(devicePixelRatio, 2) * 1.6;
    pair?.grain(Math.min(devicePixelRatio, 2));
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

  let next = 0;
  const ripple = (x: number, z: number, power: number) => void uniforms.uHits.value[next++ % HITS]!.set(x, z, uniforms.uTime.value, power);

  /** Where each figure stands, how far through a step it is, and where the step goes. */
  const feet = {
    human: { x: -0.95, z: 0, from: 0, to: 0, t: 1, hop: 0 },
    agent: { x: 0.95, z: 0, from: 0, to: 0, t: 1, hop: 0 },
  };
  const names = ["human", "agent"] as const;
  const step = (who: Who) => {
    for (const n of names) {
      const f = feet[n];
      const to = n === who ? 0.85 : -0.35;
      if (f.to === to) continue;
      Object.assign(f, { from: f.z, to, t: calm ? 1 : 0 });
      if (calm) f.z = to;
    }
  };

  const pointer = new THREE.Vector2(0, 0);
  const point = (e: PointerEvent) => {
    const b = s.canvas.getBoundingClientRect();
    pointer.set(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2);
    ray.setFromCamera(pointer, camera);
  };
  /** The figure under the pointer. A tall box around each is close enough, and far cheaper than its triangles. */
  const box = new THREE.Box3();
  const under = () => names.find((n) => ray.ray.intersectsBox(box.set(new THREE.Vector3(feet[n].x - 0.65, 0, feet[n].z - 0.4), new THREE.Vector3(feet[n].x + 0.65, 3.6, feet[n].z + 0.4))));
  const lastTrail = new THREE.Vector3(99, 0, 99);
  s.canvas.addEventListener("pointermove", (e) => {
    point(e);
    s.canvas.style.cursor = under() ? "pointer" : "";
    if (!calm && ray.ray.intersectSphere(ball, hit) && hit.distanceTo(lastTrail) > 1.1) {
      lastTrail.copy(hit);
      ripple(hit.x, hit.z, 0.3);
    }
  });
  drag(s.canvas, {
    tap: (e) => {
      point(e);
      const who = under();
      if (who) {
        feet[who].hop = 1;
        ripple(feet[who].x, feet[who].z, 1.3);
      } else if (ray.ray.intersectSphere(ball, hit)) ripple(hit.x, hit.z, 1);
    },
  });

  let shown = calm ? 1 : 0;
  let beat = 0;
  const live = (dt: number, now: number) => {
    if (!pair) return;
    if (shown < 1) {
      shown = Math.min(1, shown + dt / 1.9);
      pair.show(shown);
    }
    beat += dt;
    if (!calm && beat > 5) {
      beat = 0;
      for (const n of names) ripple(feet[n].x, feet[n].z, 0.55);
    }
    for (const n of names) {
      const f = feet[n];
      if (f.t < 1) {
        f.t = Math.min(1, f.t + dt / 0.75);
        f.z = f.from + (f.to - f.from) * ease(f.t);
        if (f.t === 1 && f.to > 0) ripple(f.x, f.z, 1.2);
      }
      f.hop = Math.max(0, f.hop - dt * 2.4);
      const up = Math.max(f.t < 1 ? Math.sin(f.t * Math.PI) * 0.09 : 0, Math.sin(f.hop * Math.PI) * 0.28);
      pair.each[n].position.z = f.z;
      const body = pair.each[n].getObjectByName("body")!;
      body.position.y = up;
      body.scale.y = calm ? 1 : 1 + Math.sin(now * 1.5 + f.x) * 0.0035; // breathing
    }
    // The visor glows, and now and then it blinks.
    const blink = calm ? 1 : Math.min(1, Math.abs(((now + 1) % 4.6) - 0.12) * 9);
    pair.visor.scale.set(blink, 1, 1);
    (pair.visor.material as THREE.MeshBasicMaterial).color.setScalar(calm ? 1 : 0.86 + 0.14 * Math.sin(now * 2.2));
  };
  s.onFrame((dt, now) => {
    if (!calm) uniforms.uTime.value += dt;
    live(dt, now);
    if (!calm) {
      camera.position.x += (pointer.x * 0.8 - camera.position.x) * Math.min(1, dt * 2.5);
      camera.quaternion.copy(aim);
      camera.rotateY(camera.position.x * 0.06);
    }
  });
  return step;
}

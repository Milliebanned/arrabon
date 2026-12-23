import * as THREE from "three";
import { calm, coin, stage } from "./scene-kit.js";

const COINS = 22;

/** The closing picture: a ring of coins that travels around the last heading. */
export function orbit(host: HTMLElement): void {
  const s = stage(host, 32);
  const { scene, camera } = s;
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.position.set(-4, 6, 8);
  scene.add(key);
  const ring = new THREE.Group();
  scene.add(ring);
  const one = coin();
  const rnd = (i: number, k: number) => Math.abs(Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1;
  const coins = Array.from({ length: COINS }, (_, i) => {
    const c = one.clone();
    ring.add(c);
    return { c, size: 0.3 + rnd(i, 1) * 0.34, at: (i / COINS) * Math.PI * 2 + rnd(i, 2) * 0.2, out: 0.93 + rnd(i, 3) * 0.2, up: (rnd(i, 4) - 0.5) * 0.9, turn: 0.5 + rnd(i, 5) * 1.1 };
  });
  let [rx, ry] = [6, 3];
  s.onSize(() => {
    camera.position.set(0, 0, 14);
    const half = 14 * Math.tan((camera.fov * Math.PI) / 360);
    // On a phone the ring runs off both sides, so coins pass above and below the words, never over them.
    const narrow = camera.aspect < 1;
    rx = half * camera.aspect * (narrow ? 1.9 : 0.8);
    ry = half * (narrow ? 0.84 : 0.76);
    for (const x of coins) x.c.scale.setScalar(x.size * (narrow ? 0.75 : 1));
  });
  let [px, py] = [0, 0];
  addEventListener("pointermove", (e) => {
    px = (e.clientX / innerWidth) * 2 - 1;
    py = (e.clientY / innerHeight) * 2 - 1;
  }, { passive: true });
  let time = 0;
  s.onFrame((dt) => {
    if (!calm) time += dt;
    ring.rotation.y += (px * 0.16 - ring.rotation.y) * Math.min(1, dt * 3);
    ring.rotation.x += (py * 0.12 - ring.rotation.x) * Math.min(1, dt * 3);
    for (const { c, at, out, up, turn } of coins) {
      const a = at + time * 0.11;
      c.position.set(Math.cos(a) * rx * out, Math.sin(a) * ry * out + up * 0.4, Math.sin(a * 2 + at) * 1.4);
      c.rotation.set(0.25 * Math.sin(time * 0.6 + at * 3), at * 5 + time * turn, 0.3 * Math.cos(at * 7));
    }
  });
}

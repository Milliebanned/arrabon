import * as THREE from "three";
import { calm, COLOR, drag, stage } from "./scene-kit.js";

const NODES = 130;

/** A picture of the network: tap it and a payment spreads from computer to computer. */
export function network(host: HTMLElement): void {
  const s = stage(host, 30);
  const { scene, camera } = s;
  camera.position.z = 7.4;
  const light = new THREE.DirectionalLight(0xffffff, 1.6);
  light.position.set(-3, 5, 6);
  scene.add(light);
  const ball = new THREE.Group();
  ball.rotation.set(0.35, 0, 0.12);
  scene.add(ball);

  const at = Array.from({ length: NODES }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / NODES;
    const t = i * Math.PI * (3 - Math.sqrt(5));
    const r = Math.sqrt(1 - y * y);
    return new THREE.Vector3(Math.cos(t) * r, y, Math.sin(t) * r).multiplyScalar(1.7);
  });
  const dots = new THREE.InstancedMesh(new THREE.SphereGeometry(0.036, 16, 12), new THREE.MeshBasicMaterial(), NODES);
  const lines: number[] = [];
  at.forEach((a, i) => {
    for (let j = i + 1; j < NODES; j++) if (a.distanceTo(at[j]!) < 0.6) lines.push(...a.toArray(), ...at[j]!.toArray());
  });
  const web = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(lines, 3));
  ball.add(dots, new THREE.LineSegments(web, new THREE.LineBasicMaterial({ color: COLOR.sand, transparent: true, opacity: 0.4 })));
  // An almost solid core hides the far side a little, so the ball reads as a ball.
  ball.add(new THREE.Mesh(new THREE.SphereGeometry(1.62, 48, 32), new THREE.MeshStandardMaterial({ color: 0x03318f, transparent: true, opacity: 0.86, roughness: 0.75, metalness: 0 })));

  const spread = Array.from({ length: 4 }, () => ({ from: new THREE.Vector3(), t: 99 }));
  let next = 0;
  const pay = (from: THREE.Vector3) => {
    const p = spread[next++ % spread.length]!;
    p.from.copy(from);
    p.t = 0;
  };
  const ray = new THREE.Raycaster();
  let spin = 0;
  s.canvas.style.cursor = "pointer";
  drag(s.canvas, {
    move: (dx) => {
      ball.rotation.y += dx * 0.008;
      spin = dx * 0.35;
    },
    tap: (e) => {
      const b = s.canvas.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2), camera);
      const p = ray.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), 1.7), new THREE.Vector3());
      pay(p ? ball.worldToLocal(p) : at[Math.floor(Math.random() * NODES)]!);
    },
  });

  const m = new THREE.Matrix4();
  const tone = new THREE.Color();
  const quiet = new THREE.Color(0x9db4e6);
  const lit = new THREE.Color(0xffffff);
  let wait = 0.6;
  s.onFrame((dt) => {
    if (!calm) {
      ball.rotation.y += (0.12 + spin) * dt;
      spin *= Math.exp(-dt * 2);
      wait -= dt;
      if (wait < 0) {
        wait = 4.2;
        pay(at[Math.floor(Math.random() * NODES)]!);
      }
    }
    for (const p of spread) p.t += dt;
    at.forEach((a, i) => {
      let glow = 0;
      for (const p of spread) {
        const behind = p.t * 1.9 - a.distanceTo(p.from);
        if (behind > 0) glow = Math.max(glow, Math.exp(-behind * 1.3));
      }
      m.makeScale(1 + glow * 1.5, 1 + glow * 1.5, 1 + glow * 1.5).setPosition(a);
      dots.setMatrixAt(i, m);
      dots.setColorAt(i, tone.lerpColors(quiet, lit, glow));
    });
    dots.instanceMatrix.needsUpdate = true;
    dots.instanceColor!.needsUpdate = true;
  });
}

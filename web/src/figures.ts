import * as THREE from "three";
import { COLOR } from "./scene-kit.js";
import type { Solid } from "./sculpt.js";

export type Who = "human" | "agent";
/** Height of the slot in the agent's helmet (see sculpt.ts). */
const VISOR = 3.29;

/** Shape both figures in the background. */
export const sculpt = (): Promise<Record<Who, Solid>> =>
  new Promise((done, fail) => {
    const w = new Worker("sculptor.js");
    w.onmessage = (e: MessageEvent<Record<Who, Solid>>) => {
      done(e.data);
      w.terminate();
    };
    w.onerror = () => fail(new Error("the figures could not be shaped"));
  });

/** Late light from the left. */
const SUN = "normalize(vec3(-.75, .55, .45))";
const NOISE = "float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }";

/** Drawn with grains like the ground: the more light, the more pale grains. `uShow` lets the figure gather out of loose grains. */
const grains = (dark: number, bias: number, shared: Record<string, THREE.IUniform>) =>
  new THREE.ShaderMaterial({
    uniforms: { ...shared, uDark: { value: new THREE.Color(dark) }, uLight: { value: new THREE.Color(0xf3e7cd) }, uBias: { value: bias } },
    vertexShader: `varying vec3 vNormal2, vWorld;
void main() { vNormal2 = mat3(modelMatrix) * normal; vec4 p = modelMatrix * vec4(position, 1.); vWorld = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }`,
    fragmentShader: `uniform vec3 uDark, uLight; uniform float uBias, uGrain, uShow; varying vec3 vNormal2, vWorld;
${NOISE}
void main() {
  vec2 cell = floor(gl_FragCoord.xy / uGrain);
  if (hash(cell + 41.) > uShow * 1.6 - vWorld.y * .17) discard;
  vec3 N = normalize(vNormal2), V = normalize(cameraPosition - vWorld);
  float sun = pow(max(dot(N, ${SUN}), 0.), 1.6) * .78;
  float shine = pow(max(dot(N, normalize(${SUN} + V)), 0.), 22.) * .5;
  float rim = pow(1. - max(dot(N, V), 0.), 3.) * smoothstep(-.2, .7, N.y * .6 - N.x) * .35;
  gl_FragColor = vec4(mix(uDark, uLight, step(hash(cell) * .92 + .04, sun + shine + rim + uBias)), 1.);
#include <colorspace_fragment>
}`,
  });

/** Two figures side by side with long shadows. Each group's own position moves its shadow along. */
export function figures(solids: Record<Who, Solid>): { group: THREE.Group; each: Record<Who, THREE.Group>; visor: THREE.Mesh; show: (t: number) => void; grain: (px: number) => void } {
  const shared = { uGrain: { value: 1 }, uShow: { value: 1 } };
  // Flattens a figure onto the ground, away from the sun.
  const fall = new THREE.Matrix4().set(1, 0.95, 0, 0, 0, 0, 0, 0.09, 0, 0.42, 1, 0, 0, 0, 0, 1);
  const shade = new THREE.ShaderMaterial({
    uniforms: { ...shared, uColor: { value: new THREE.Color(COLOR.blue) } },
    vertexShader: "void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
    fragmentShader: `uniform vec3 uColor; uniform float uGrain, uShow;
${NOISE}
void main() { if (hash(floor(gl_FragCoord.xy / uGrain)) > uShow * uShow) discard; gl_FragColor = vec4(uColor, 1.);
#include <colorspace_fragment>
}`,
  });
  const stand = (solid: Solid, m: THREE.Material, x: number, turn: number) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(solid.position, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(solid.normal, 3));
    geo.setIndex(new THREE.BufferAttribute(solid.index, 1));
    const g = new THREE.Group();
    const body = new THREE.Mesh(geo, m);
    body.name = "body";
    body.rotation.y = turn;
    body.updateMatrix();
    const shadow = new THREE.Mesh(geo, shade);
    shadow.matrixAutoUpdate = false;
    shadow.matrix.multiplyMatrices(fall, body.matrix);
    g.position.x = x;
    g.add(body, shadow);
    return g;
  };
  const human = stand(solids.human, grains(0x031549, 0.02, shared), -0.95, 0.5);
  const agent = stand(solids.agent, grains(COLOR.blue, -0.1, shared), 0.95, -0.38);
  const glass = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.MeshBasicMaterial({ color: 0x031549 }));
  glass.scale.set(0.215, 0.075, 0.06);
  glass.position.set(0, VISOR, 0.185);
  const visor = new THREE.Mesh(new THREE.CapsuleGeometry(0.02, 0.23, 8, 16), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  visor.rotation.z = Math.PI / 2;
  visor.position.set(0, VISOR, 0.24);
  agent.getObjectByName("body")!.add(glass, visor);
  const group = new THREE.Group();
  group.add(human, agent);
  return {
    group,
    each: { human, agent },
    visor,
    show: (t) => {
      shared.uShow.value = t;
      glass.visible = visor.visible = t > 0.85;
    },
    grain: (px) => {
      shared.uGrain.value = px;
    },
  };
}

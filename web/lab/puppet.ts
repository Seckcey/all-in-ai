// Look-dev bench: one puppet from several sides under studio light. Not part of the shipped app.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { cloth } from '../src/stage/materials.ts';
import { buildRig, loadPuppetMesh } from '../src/stage/puppet-mesh.ts';

const q = new URLSearchParams(location.search);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.25;
document.body.append(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(q.get('bg') ?? '#8d8578');
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.45;
const key = new THREE.DirectionalLight('#ffe2bd', 3.2);
key.position.set(1.4, 2.2, 1.8);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -1, right: 1, top: 1.4, bottom: -0.8, near: 0.5, far: 6 });
key.shadow.bias = -0.0005; key.shadow.normalBias = 0.006;
scene.add(key, new THREE.DirectionalLight('#9db7ff', 1.2).translateX(-2).translateZ(-1.5).translateY(1.5));

const mesh = await loadPuppetMesh(`/models/${q.get('m') ?? 'llama'}.bin`);
const rig = buildRig(mesh, cloth({ sculpted: true }));
scene.add(rig.root);
for (const e of mesh.eyes) {
  const ball = new THREE.Mesh(new THREE.SphereGeometry(e.radius, 32, 24), new THREE.MeshPhysicalMaterial({ color: e.white, roughness: 0.12, clearcoat: 1 }));
  ball.position.fromArray(e.at);
  const pupil = new THREE.Mesh(new THREE.SphereGeometry(e.radius * 0.72, 32, 24), new THREE.MeshPhysicalMaterial({ color: e.iris, roughness: 0.08, clearcoat: 1 }));
  pupil.position.fromArray(e.facing).normalize().multiplyScalar(e.radius * 0.36);
  ball.add(pupil);
  rig.root.add(ball);
}
if (q.has('pose')) {
  // Arms down and forward, roughly as they sit at a table.
  for (const [s, k] of [['L', 1], ['R', -1]] as const) {
    rig.bone[`upper${s}`].rotation.set(0, -0.9 * k, -0.95 * k, 'YZX');
    rig.bone[`fore${s}`].rotation.set(0, -0.85 * k, 0.35 * k);
  }
}
const views: [number, number, number, number, number, number][] = q.has('face')
  ? [[0.55, 0.12, 0.62, 0, 0.9, 0.06], [0, 0.05, 0.85, 0, 0.9, 0.06], [0.85, 0.05, 0.1, 0, 0.9, 0.06]].map(([x, y, z, a, b, c]) => [x, y + Number(q.get('y') ?? 0.9), z, a, Number(q.get('y') ?? b), c])
  : [[1.75, 0.95, 2.2, 0, 0.42, 0.1], [0, 0.75, 2.8, 0, 0.42, 0], [2.8, 0.6, 0.3, 0, 0.42, 0.1]];
views.forEach(([x, y, z, tx, ty, tz], i) => {
  const w = Math.floor(innerWidth / views.length);
  const camera = new THREE.PerspectiveCamera(q.has('face') ? 32 : 28, w / innerHeight, 0.05, 20);
  camera.position.set(x, y, z);
  camera.lookAt(tx, ty, tz);
  renderer.setViewport(i * w, 0, w, innerHeight);
  renderer.setScissor(i * w, 0, w, innerHeight);
  renderer.setScissorTest(true);
  renderer.render(scene, camera);
});
document.title = 'ready';

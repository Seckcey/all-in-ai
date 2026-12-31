import * as THREE from 'three';
import { EffectComposer, EffectPass, RenderPass } from 'postprocessing';
import { Actor, type Pose } from './actor.ts';
import { GradeEffect } from './grade.ts';
import { loadPuppetMesh } from './puppet-mesh.ts';
import { surroundings, WIDE } from './room.ts';

/** How everybody who can be on the leaderboard sits for the picture: which way the eyes go, and how the head is held. */
const SITTERS: Record<string, { look: [number, number]; tilt: number }> = {
  quail: { look: [0.35, 0.1], tilt: 0.05 }, llama: { look: [0.3, 0.02], tilt: -0.05 }, fox: { look: [0.35, 0], tilt: 0.06 },
  badger: { look: [0.3, 0.05], tilt: 0 }, raven: { look: [0.45, 0.08], tilt: 0.05 }, hare: { look: [0.3, 0.05], tilt: -0.04 },
};
const vec = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** One square picture of each of them on a clear background. Only tools/portraits.ts asks for them, never the site. */
export async function portraits(size: number): Promise<Record<string, string>> {
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, preserveDrawingBuffer: true, stencil: false, depth: false });
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setClearColor(0, 0);
  const scene = new THREE.Scene();
  scene.environment = surroundings(renderer);
  scene.environmentIntensity = 0.62;
  const camera = new THREE.PerspectiveCamera(17, 1, 0.3, 14);
  const key = new THREE.SpotLight('#fff1dd', 40, 0, 0.4, 0.8, 2), rim = new THREE.DirectionalLight('#9cc0ff', 1.6), warm = new THREE.PointLight('#ffb467', 2.4, 0, 2);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(2048);
  key.shadow.camera.near = 1; key.shadow.camera.far = 7; key.shadow.bias = -0.0004; key.shadow.normalBias = 0.011; key.shadow.radius = 4;
  scene.add(key, key.target, rim, warm);
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 8 });
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new EffectPass(camera, new GradeEffect({ exposure: 1.06 })));
  composer.setSize(size * 2, size * 2);

  const small = document.createElement('canvas');
  small.width = small.height = size;
  const out: Record<string, string> = {};
  for (const [name, { look, tilt }] of Object.entries(SITTERS)) {
    const actor = new Actor(await loadPuppetMesh(`/models/${name}.bin`), 0, WIDE), { root } = actor.rig;
    scene.add(root);
    root.position.set(0, 0, 0);
    root.rotation.y = 0.42;
    root.updateMatrixWorld(true);
    const rest = (side: 1 | -1) => ({ at: vec(side * 0.3, 0.12, 0.24), aim: vec(side * 0.2, -0.9, 0.3).normalize(), back: vec(side * 0.4, 0.2, 0.9).normalize(), curl: 0.3, thumb: 0.2 });
    const pose = (head: THREE.Vector3): Pose => ({
      lean: 0.03, twist: 0, shrug: 0, look: head.clone().add(vec(look[0], look[1], 2.2)), follow: 0.8, nod: 0, tilt, lids: 0, ears: 1, breath: 0, near: rest(-1), far: rest(1),
    });
    for (let i = 0; i < 6; i++) actor.update(pose(actor.headAt()), 1 / 60, 1, true);
    root.updateMatrixWorld(true);
    // Frame whatever is above the collar, however long the ears are.
    const mesh = actor.rig.mesh, at = mesh.geometry.getAttribute('position'), p = vec(0, 0, 0), box = new THREE.Box3(), from = actor.headAt().y - 0.16;
    for (let i = 0; i < at.count; i += 7) { p.fromBufferAttribute(at, i); mesh.applyBoneTransform(i, p); p.applyMatrix4(mesh.matrixWorld); if (p.y > from) box.expandByPoint(p); }
    const top = box.max.y, middle = (box.min.x + box.max.x) / 2, tall = Math.max(top - from, (box.max.x - box.min.x) * 0.94) * 1.06;
    const look2 = vec(middle, top + tall * 0.03 - tall / 2, 0), away = tall / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    camera.position.copy(look2).add(vec(0, 0.06, away));
    camera.lookAt(look2);
    camera.updateMatrixWorld(true);
    key.position.copy(look2).add(vec(-1.4, 1.7, 2.5)); key.target.position.copy(look2); key.target.updateMatrixWorld();
    rim.position.copy(look2).add(vec(1.4, 1.1, -1.8)); rim.target = key.target;
    warm.position.copy(look2).add(vec(0.9, -0.2, 0.9));
    composer.render(0);
    composer.render(0);
    const g = small.getContext('2d')!;
    g.clearRect(0, 0, size, size);
    g.imageSmoothingQuality = 'high';
    g.drawImage(canvas, 0, 0, size, size);
    out[name] = small.toDataURL('image/webp', 0.86);
    root.removeFromParent();
  }
  return out;
}

/**
 * world.ts — Three.js presentation layer for the factory sim.
 * All geometry is parametric (boxes/cylinders/cones, shared materials);
 * no external assets. Belts scroll a chevron texture, drills spin,
 * smelters breathe and puff smoke, the exporter hologram bobs.
 */

import * as THREE from "three";
import { BELT_SPEED, COLORS, GRID_H, GRID_W } from "./config";
import { DIRS, type Sim } from "./sim";
import type { ItemKind, Machine, MachineType } from "./types";

// ---------------------------------------------------------------------------
// Coordinate helpers
// ---------------------------------------------------------------------------

const _v = new THREE.Vector3();

export function tileCenter(x: number, y: number, out: THREE.Vector3): THREE.Vector3 {
  return out.set(x - GRID_W / 2 + 0.5, 0, y - GRID_H / 2 + 0.5);
}

export function worldToTile(wx: number, wz: number): { x: number; y: number } | null {
  const x = Math.floor(wx + GRID_W / 2);
  const y = Math.floor(wz + GRID_H / 2);
  return x >= 0 && x < GRID_W && y >= 0 && y < GRID_H ? { x, y } : null;
}

// ---------------------------------------------------------------------------
// Shared materials
// ---------------------------------------------------------------------------

const MAT = {
  base: new THREE.MeshStandardMaterial({ color: 0x55636f, roughness: 0.5, metalness: 0.4 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x333d49, roughness: 0.65, metalness: 0.3 }),
  amber: new THREE.MeshStandardMaterial({
    color: 0xd8952f,
    roughness: 0.35,
    metalness: 0.65,
    emissive: 0x3a2405,
    emissiveIntensity: 0.6,
  }),
  cyan: new THREE.MeshStandardMaterial({
    color: 0x59d6ff,
    roughness: 0.3,
    metalness: 0.5,
    emissive: 0x0e3a4d,
    emissiveIntensity: 0.9,
  }),
  green: new THREE.MeshStandardMaterial({
    color: 0x6fe38b,
    roughness: 0.4,
    metalness: 0.3,
    emissive: 0x1d4d2c,
    emissiveIntensity: 1.0,
  }),
  furnace: new THREE.MeshStandardMaterial({
    color: 0xff7a1a,
    emissive: 0xff6a00,
    emissiveIntensity: 1.4,
    roughness: 0.5,
  }),
  beltTop: null as THREE.MeshStandardMaterial | null, // created with chevron texture
};

const GHOST_OK = new THREE.MeshBasicMaterial({
  color: 0x6fe38b,
  transparent: true,
  opacity: 0.4,
  depthWrite: false,
});
const GHOST_BAD = new THREE.MeshBasicMaterial({
  color: 0xff5d5d,
  transparent: true,
  opacity: 0.45,
  depthWrite: false,
});

// ---------------------------------------------------------------------------
// Particle system (pooled, zero per-frame allocation)
// ---------------------------------------------------------------------------

const PARTICLE_CAP = 600;

class Particles {
  readonly points: THREE.Points;
  private pos = new Float32Array(PARTICLE_CAP * 3);
  private vel = new Float32Array(PARTICLE_CAP * 3);
  private col = new Float32Array(PARTICLE_CAP * 3);
  private base = new Float32Array(PARTICLE_CAP * 3);
  private life = new Float32Array(PARTICLE_CAP);
  private maxLife = new Float32Array(PARTICLE_CAP);
  private grav = new Float32Array(PARTICLE_CAP);
  private cursor = 0;
  private budget = PARTICLE_CAP; // quality tier can lower this

  constructor(scene: THREE.Scene) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(this.col, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.17,
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    for (let i = 0; i < PARTICLE_CAP; i++) this.pos[i * 3 + 1] = -999;
    scene.add(this.points);
  }

  setBudget(n: number): void {
    this.budget = Math.min(n, PARTICLE_CAP);
  }

  spawn(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    life: number, r: number, g: number, b: number, grav = 0,
  ): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.budget;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.base[i * 3] = r;
    this.base[i * 3 + 1] = g;
    this.base[i * 3 + 2] = b;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.grav[i] = grav;
  }

  burst(x: number, y: number, z: number, n: number, color: [number, number, number], spread = 1.6, up = 2.2): void {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const s = (0.3 + Math.random() * 0.7) * spread;
      this.spawn(
        x, y, z,
        Math.cos(a) * s, up * (0.4 + Math.random() * 0.6), Math.sin(a) * s,
        0.45 + Math.random() * 0.35,
        color[0], color[1], color[2], 4.5,
      );
    }
  }

  puff(x: number, y: number, z: number): void {
    this.spawn(
      x + (Math.random() - 0.5) * 0.1, y, z + (Math.random() - 0.5) * 0.1,
      (Math.random() - 0.5) * 0.15, 0.55 + Math.random() * 0.25, (Math.random() - 0.5) * 0.15,
      1.4 + Math.random() * 0.6,
      0.28, 0.3, 0.34, -0.15,
    );
  }

  update(dt: number): void {
    const { pos, vel, col, base, life, maxLife, grav } = this;
    for (let i = 0; i < PARTICLE_CAP; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt;
      if (life[i] <= 0) {
        pos[i * 3 + 1] = -999;
        col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = 0;
        continue;
      }
      vel[i * 3 + 1] -= grav[i] * dt;
      pos[i * 3] += vel[i * 3] * dt;
      pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
      pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      if (pos[i * 3 + 1] < 0.02 && grav[i] > 0) {
        pos[i * 3 + 1] = 0.02;
        vel[i * 3 + 1] *= -0.35;
        vel[i * 3] *= 0.7;
        vel[i * 3 + 2] *= 0.7;
      }
      const f = life[i] / maxLife[i];
      col[i * 3] = base[i * 3] * f;
      col[i * 3 + 1] = base[i * 3 + 1] * f;
      col[i * 3 + 2] = base[i * 3 + 2] * f;
    }
    (this.points.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    (this.points.geometry.getAttribute("color") as THREE.BufferAttribute).needsUpdate = true;
  }
}

// ---------------------------------------------------------------------------
// Machine visuals
// ---------------------------------------------------------------------------

export interface MachineVisual {
  group: THREE.Group;
  update: (dt: number, t: number, m: Machine, world: World) => void;
}

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

// geometries shared across all machines of a type
const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  post: new THREE.BoxGeometry(0.09, 0.55, 0.09),
  drill: new THREE.ConeGeometry(0.17, 0.55, 8),
  cylinder: new THREE.CylinderGeometry(1, 1, 1, 16),
  chimney: new THREE.CylinderGeometry(0.09, 0.12, 0.5, 10),
  gear: new THREE.CylinderGeometry(0.28, 0.28, 0.12, 12),
  gearNotch: new THREE.BoxGeometry(0.1, 0.06, 0.1),
  pad: new THREE.CylinderGeometry(0.56, 0.62, 0.14, 24),
  ring: new THREE.TorusGeometry(0.44, 0.035, 8, 28),
  holo: new THREE.ConeGeometry(0.2, 0.34, 4),
  gem: new THREE.OctahedronGeometry(0.09),
  arrow: new THREE.ConeGeometry(0.09, 0.22, 4),
};

function makeExtractor(): MachineVisual {
  const g = new THREE.Group();
  const base = mesh(GEO.box, MAT.dark, 0, 0.09, 0);
  base.scale.set(0.86, 0.18, 0.86);
  g.add(base);
  const posts: THREE.Mesh[] = [];
  for (const [px, pz] of [[-0.34, -0.34], [0.34, -0.34], [-0.34, 0.34], [0.34, 0.34]]) {
    const p = mesh(GEO.post, MAT.base, px, 0.42, pz);
    posts.push(p);
    g.add(p);
  }
  const top = mesh(GEO.box, MAT.base, 0, 0.72, 0);
  top.scale.set(0.78, 0.09, 0.78);
  g.add(top);
  const drill = mesh(GEO.drill, MAT.amber, 0, 0.45, 0);
  drill.rotation.x = Math.PI; // point down
  g.add(drill);
  // output arrow (+X local front)
  const arrow = mesh(GEO.arrow, MAT.amber, 0.5, 0.14, 0);
  arrow.rotation.z = -Math.PI / 2;
  g.add(arrow);
  const gem = mesh(GEO.gem, MAT.cyan, -0.3, 0.85, -0.3);
  gem.visible = false;
  g.add(gem);

  let smokeT = 0;
  return {
    group: g,
    update: (dt, t, m, world) => {
      drill.rotation.y += dt * 7;
      drill.position.y = 0.45 + Math.sin(t * 9) * 0.04;
      smokeT -= dt;
      if (smokeT <= 0) {
        smokeT = 0.5 + Math.random() * 0.3;
        tileCenter(m.x, m.y, _v);
        world.particles.puff(_v.x, 0.95, _v.z);
      }
    },
  };
}

function makeBelt(): MachineVisual {
  const g = new THREE.Group();
  const body = mesh(GEO.box, MAT.dark, 0, 0.04, 0);
  body.scale.set(0.96, 0.08, 0.96);
  g.add(body);
  for (const rz of [-0.45, 0.45]) {
    const rail = mesh(GEO.box, MAT.base, 0, 0.1, rz);
    rail.scale.set(0.96, 0.1, 0.07);
    g.add(rail);
  }
  const topGeo = new THREE.PlaneGeometry(0.9, 0.9);
  const topMat = MAT.beltTop ?? (MAT.beltTop = makeBeltMaterial());
  const top = new THREE.Mesh(topGeo, topMat);
  top.rotation.x = -Math.PI / 2;
  top.position.y = 0.086;
  top.receiveShadow = true;
  g.add(top);
  return { group: g, update: () => {} };
}

function makeSmelter(): MachineVisual {
  const g = new THREE.Group();
  const body = mesh(GEO.box, MAT.base, 0, 0.38, 0);
  body.scale.set(0.88, 0.76, 0.88);
  g.add(body);
  const win = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.3), MAT.furnace);
  win.position.set(0.445, 0.32, 0);
  win.rotation.y = Math.PI / 2;
  g.add(win);
  const chimney = mesh(GEO.chimney, MAT.dark, -0.22, 0.98, -0.22);
  g.add(chimney);
  const arrow = mesh(GEO.arrow, MAT.furnace, 0.52, 0.12, 0);
  arrow.rotation.z = -Math.PI / 2;
  g.add(arrow);
  const gem = mesh(GEO.gem, MAT.cyan, -0.3, 0.85, 0.3);
  gem.visible = false;
  g.add(gem);

  let smokeT = 0;
  return {
    group: g,
    update: (dt, t, m, world) => {
      const active = m.inBuf > 0 || m.progress > 0;
      MAT.furnace.emissiveIntensity = active ? 1.2 + Math.sin(t * 6) * 0.5 : 0.35;
      smokeT -= dt;
      if (smokeT <= 0) {
        smokeT = active ? 0.28 : 0.9;
        tileCenter(m.x, m.y, _v);
        world.particles.puff(_v.x - 0.22, 1.25, _v.z - 0.22);
      }
    },
  };
}

function makeAssembler(): MachineVisual {
  const g = new THREE.Group();
  const body = mesh(GEO.box, MAT.base, 0, 0.28, 0);
  body.scale.set(0.88, 0.56, 0.88);
  g.add(body);
  const gear = mesh(GEO.gear, MAT.cyan, 0, 0.63, 0);
  g.add(gear);
  const notch = mesh(GEO.gearNotch, MAT.dark, 0.24, 0.7, 0);
  g.add(notch);
  const strip = mesh(GEO.box, MAT.cyan, 0.445, 0.3, 0);
  strip.scale.set(0.03, 0.3, 0.6);
  g.add(strip);
  const arrow = mesh(GEO.arrow, MAT.cyan, 0.52, 0.12, 0);
  arrow.rotation.z = -Math.PI / 2;
  g.add(arrow);
  const gem = mesh(GEO.gem, MAT.cyan, -0.3, 0.75, -0.3);
  gem.visible = false;
  g.add(gem);
  return {
    group: g,
    update: (dt, _t, m) => {
      gear.rotation.y += dt * (m.inBuf > 0 ? 3.2 : 0.8);
      notch.rotation.y = gear.rotation.y;
    },
  };
}

function makeSeller(): MachineVisual {
  const g = new THREE.Group();
  const pad = mesh(GEO.pad, MAT.dark, 0, 0.07, 0);
  g.add(pad);
  const ring = mesh(GEO.ring, MAT.green, 0, 0.62, 0);
  ring.rotation.x = Math.PI / 2;
  g.add(ring);
  for (const [px, pz] of [[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]]) {
    const p = mesh(GEO.post, MAT.base, px, 0.31, pz);
    p.scale.y = 1.1;
    g.add(p);
  }
  const holoMat = new THREE.MeshBasicMaterial({
    color: 0x6fe38b,
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const holo = new THREE.Mesh(GEO.holo, holoMat);
  holo.rotation.x = Math.PI; // point up
  holo.position.y = 0.42;
  g.add(holo);
  const gem = mesh(GEO.gem, MAT.cyan, 0, 0.85, 0);
  gem.visible = false;
  g.add(gem);
  return {
    group: g,
    update: (dt, t, _m) => {
      holo.position.y = 0.42 + Math.sin(t * 2.4) * 0.06;
      holo.rotation.y += dt * 1.6;
      const s = 1 + Math.sin(t * 4) * 0.08;
      holo.scale.set(s, s, s);
    },
  };
}

const BUILDERS: Record<MachineType, () => MachineVisual> = {
  extractor: makeExtractor,
  belt: makeBelt,
  smelter: makeSmelter,
  assembler: makeAssembler,
  seller: makeSeller,
};

function makeBeltMaterial(): THREE.MeshStandardMaterial {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#1b2129";
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = "#3d4a5c";
  ctx.lineWidth = 7;
  ctx.lineCap = "round";
  for (const ox of [20, 74]) {
    ctx.beginPath();
    ctx.moveTo(ox, 30);
    ctx.lineTo(ox + 26, 64);
    ctx.lineTo(ox, 98);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.75,
    metalness: 0.25,
  });
}

function makeGroundTexture(): THREE.CanvasTexture {
  const cell = 64;
  const c = document.createElement("canvas");
  c.width = GRID_W * cell;
  c.height = GRID_H * cell;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#151b24";
  ctx.fillRect(0, 0, c.width, c.height);
  // subtle checker
  ctx.fillStyle = "rgba(255,255,255,0.022)";
  for (let y = 0; y < GRID_H; y++) {
    for (let x = 0; x < GRID_W; x++) {
      if ((x + y) % 2 === 0) ctx.fillRect(x * cell, y * cell, cell, cell);
    }
  }
  ctx.strokeStyle = "rgba(90,120,160,0.28)";
  ctx.lineWidth = 2;
  for (let x = 0; x <= GRID_W; x++) {
    ctx.beginPath();
    ctx.moveTo(x * cell, 0);
    ctx.lineTo(x * cell, c.height);
    ctx.stroke();
  }
  for (let y = 0; y <= GRID_H; y++) {
    ctx.beginPath();
    ctx.moveTo(0, y * cell);
    ctx.lineTo(c.width, y * cell);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// ---------------------------------------------------------------------------
// Item meshes (one per occupied belt, pooled per kind)
// ---------------------------------------------------------------------------

const ITEM_STYLE: Record<ItemKind, { geo: THREE.BufferGeometry; mat: THREE.Material }> = {
  ore: {
    geo: new THREE.DodecahedronGeometry(0.14),
    mat: new THREE.MeshStandardMaterial({ color: 0x9aa7b5, roughness: 0.6, metalness: 0.5 }),
  },
  ingot: {
    geo: new THREE.BoxGeometry(0.26, 0.11, 0.14),
    mat: new THREE.MeshStandardMaterial({
      color: 0xffb648,
      roughness: 0.3,
      metalness: 0.8,
      emissive: 0x40260a,
      emissiveIntensity: 0.5,
    }),
  },
  part: {
    geo: new THREE.OctahedronGeometry(0.15),
    mat: new THREE.MeshStandardMaterial({
      color: 0x59d6ff,
      roughness: 0.25,
      metalness: 0.6,
      emissive: 0x0e3a4d,
      emissiveIntensity: 0.9,
    }),
  },
};

// ---------------------------------------------------------------------------
// Camera rig
// ---------------------------------------------------------------------------

export class CameraRig {
  readonly target = new THREE.Vector3(0, 0, 0);
  yaw = 0.0;
  readonly pitch = 0.92;
  dist = 15;

  constructor(private camera: THREE.PerspectiveCamera) {}

  pan(moveX: number, moveZ: number, dt: number): void {
    const speed = this.dist * 0.85;
    // camera forward on the ground plane (right-handed: yaw=0 looks toward -Z)
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    // camera right = forward x up
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    this.target.x += (fx * moveZ + rx * moveX) * speed * dt;
    this.target.z += (fz * moveZ + rz * moveX) * speed * dt;
    const bx = GRID_W / 2 + 3;
    const bz = GRID_H / 2 + 3;
    this.target.x = Math.max(-bx, Math.min(bx, this.target.x));
    this.target.z = Math.max(-bz, Math.min(bz, this.target.z));
  }

  rotate(delta: number): void {
    this.yaw -= delta;
  }

  zoom(delta: number): void {
    this.dist = Math.max(7, Math.min(30, this.dist + delta));
  }

  apply(): void {
    const cp = Math.cos(this.pitch);
    this.camera.position.set(
      this.target.x + Math.sin(this.yaw) * cp * this.dist,
      Math.sin(this.pitch) * this.dist,
      this.target.z + Math.cos(this.yaw) * cp * this.dist,
    );
    this.camera.lookAt(this.target.x, 0, this.target.z);
  }
}

// ---------------------------------------------------------------------------
// World
// ---------------------------------------------------------------------------

export class World {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly rig: CameraRig;
  readonly particles: Particles;
  private sun: THREE.DirectionalLight;
  private renderer: THREE.WebGLRenderer;

  private visuals = new Map<number, MachineVisual>();
  private itemMeshes = new Map<number, THREE.Mesh>();
  private itemPool: Record<ItemKind, THREE.Mesh[]> = { ore: [], ingot: [], part: [] };

  private hoverMesh: THREE.Mesh;
  private ringMesh: THREE.Mesh;
  private ghost: { type: MachineType; group: THREE.Group } | null = null;
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.45;

    this.scene.background = new THREE.Color(COLORS.background);
    this.scene.fog = new THREE.Fog(COLORS.background, 42, 85);

    this.camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 200);
    this.rig = new CameraRig(this.camera);
    this.rig.apply();

    const hemi = new THREE.HemisphereLight(0xbdd2ee, 0x3a2e20, 1.15);
    this.scene.add(hemi);
    const fill = new THREE.DirectionalLight(0x7fa8d8, 0.5);
    fill.position.set(-10, 12, -8);
    this.scene.add(fill);
    this.sun = new THREE.DirectionalLight(0xffe2b8, 2.5);
    this.sun.position.set(14, 20, 8);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.left = -16;
    this.sun.shadow.camera.right = 16;
    this.sun.shadow.camera.top = 16;
    this.sun.shadow.camera.bottom = -16;
    this.sun.shadow.camera.far = 60;
    this.sun.shadow.bias = -0.0004;
    this.scene.add(this.sun);

    // apron beyond the buildable grid
    const apron = new THREE.Mesh(
      new THREE.PlaneGeometry(90, 90),
      new THREE.MeshStandardMaterial({ color: 0x0c1016, roughness: 1 }),
    );
    apron.rotation.x = -Math.PI / 2;
    apron.position.y = -0.02;
    apron.receiveShadow = true;
    this.scene.add(apron);

    // buildable grid
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(GRID_W, GRID_H),
      new THREE.MeshStandardMaterial({ map: makeGroundTexture(), roughness: 0.9, metalness: 0.1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // amber border frame around the buildable grid
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x8a6a2f,
      emissive: 0x664d1e,
      emissiveIntensity: 0.5,
      roughness: 0.5,
      metalness: 0.6,
    });
    for (const [fx, fz, sx, sz] of [
      [0, -GRID_H / 2 - 0.15, GRID_W + 0.6, 0.3],
      [0, GRID_H / 2 + 0.15, GRID_W + 0.6, 0.3],
      [-GRID_W / 2 - 0.15, 0, 0.3, GRID_H + 0.6],
      [GRID_W / 2 + 0.15, 0, 0.3, GRID_H + 0.6],
    ] as const) {
      const f = mesh(GEO.box, frameMat, fx, 0.06, fz);
      f.scale.set(sx, 0.12, sz);
      f.castShadow = false;
      this.scene.add(f);
    }

    this.particles = new Particles(this.scene);

    // hover tile highlight
    this.hoverMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.98, 0.98),
      new THREE.MeshBasicMaterial({
        color: COLORS.accentCyan,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      }),
    );
    this.hoverMesh.rotation.x = -Math.PI / 2;
    this.hoverMesh.position.y = 0.015;
    this.hoverMesh.visible = false;
    this.scene.add(this.hoverMesh);

    // selection ring
    this.ringMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.52, 0.68, 32),
      new THREE.MeshBasicMaterial({
        color: COLORS.accentAmber,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.ringMesh.rotation.x = -Math.PI / 2;
    this.ringMesh.position.y = 0.03;
    this.ringMesh.visible = false;
    this.scene.add(this.ringMesh);
  }

  setSize(w: number, h: number): void {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setQuality(low: boolean): void {
    this.renderer.shadowMap.enabled = !low;
    this.sun.castShadow = !low;
    this.particles.setBudget(low ? 180 : 600);
    // force material recompile for shadow toggle
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.material) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) mat.needsUpdate = true;
      }
    });
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    Object.values(MAT).forEach((m) => m && (m as THREE.Material).dispose());
    this.renderer.dispose();
  }

  // ---------------------------------------------------------------- picking

  /** Ray from camera through screen point onto the ground plane. Returns tile or null. */
  pickTile(clientX: number, clientY: number): { x: number; y: number } | null {
    const ndc = new THREE.Vector2(
      (clientX / window.innerWidth) * 2 - 1,
      -(clientY / window.innerHeight) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, hit)) return null;
    return worldToTile(hit.x, hit.z);
  }

  /** World position of a tile -> screen pixels (for floating HUD text). */
  toScreen(x: number, y: number, z: number): { x: number; y: number } {
    _v.set(x, y, z).project(this.camera);
    return {
      x: (_v.x * 0.5 + 0.5) * window.innerWidth,
      y: (-_v.y * 0.5 + 0.5) * window.innerHeight,
    };
  }

  // -------------------------------------------------------------- indicators

  setHover(tile: { x: number; y: number } | null): void {
    if (!tile) {
      this.hoverMesh.visible = false;
      return;
    }
    tileCenter(tile.x, tile.y, _v);
    this.hoverMesh.position.set(_v.x, 0.015, _v.z);
    this.hoverMesh.visible = true;
  }

  setSelected(m: Machine | null): void {
    if (!m) {
      this.ringMesh.visible = false;
      return;
    }
    tileCenter(m.x, m.y, _v);
    this.ringMesh.position.set(_v.x, 0.03, _v.z);
    this.ringMesh.visible = true;
  }

  pulseRing(t: number): void {
    if (this.ringMesh.visible) {
      const s = 1 + Math.sin(t * 5) * 0.06;
      this.ringMesh.scale.set(s, s, s);
    }
  }

  // ------------------------------------------------------------------ ghost

  setGhost(type: MachineType | null, tile: { x: number; y: number } | null, rot: number, valid: boolean): void {
    if (this.ghost && this.ghost.type !== type) {
      this.scene.remove(this.ghost.group);
      this.ghost = null;
    }
    if (!type) return;
    if (!this.ghost) {
      const group = new THREE.Group();
      const visual = BUILDERS[type]();
      visual.group.traverse((o) => {
        const mm = o as THREE.Mesh;
        if (mm.isMesh) mm.material = GHOST_OK;
      });
      group.add(visual.group);
      this.scene.add(group);
      this.ghost = { type, group };
    }
    if (tile) {
      tileCenter(tile.x, tile.y, _v);
      this.ghost.group.position.copy(_v);
      this.ghost.group.visible = true;
    } else {
      this.ghost.group.visible = false;
    }
    this.ghost.group.rotation.y = -rot * (Math.PI / 2);
    const mat = valid ? GHOST_OK : GHOST_BAD;
    this.ghost.group.traverse((o) => {
      const mm = o as THREE.Mesh;
      if (mm.isMesh) mm.material = mat;
    });
  }

  // -------------------------------------------------------------------- sync

  private obtainItem(kind: ItemKind): THREE.Mesh {
    const pool = this.itemPool[kind];
    const m = pool.pop() ?? new THREE.Mesh(ITEM_STYLE[kind].geo, ITEM_STYLE[kind].mat);
    m.visible = true;
    m.castShadow = true;
    return m;
  }

  private releaseItem(m: THREE.Mesh): void {
    m.visible = false;
    this.scene.remove(m);
    for (const kind of Object.keys(this.itemPool) as ItemKind[]) {
      if (m.geometry === ITEM_STYLE[kind].geo) {
        this.itemPool[kind].push(m);
        return;
      }
    }
  }

  sync(sim: Sim, dt: number, t: number): void {
    // add/update visuals
    for (const m of sim.machines) {
      let v = this.visuals.get(m.id);
      if (!v) {
        v = BUILDERS[m.type]();
        tileCenter(m.x, m.y, _v);
        v.group.position.copy(_v);
        v.group.rotation.y = -m.rot * (Math.PI / 2);
        this.scene.add(v.group);
        this.visuals.set(m.id, v);
      }
      const wantRot = -m.rot * (Math.PI / 2);
      if (v.group.rotation.y !== wantRot) v.group.rotation.y = wantRot;
      v.update(dt, t, m, this);
      // level gem
      const gem = v.group.children.find((c) => c instanceof THREE.Mesh && c.geometry === GEO.gem);
      if (gem) {
        gem.visible = m.level >= 2;
        (gem as THREE.Mesh).material = m.level >= 3 ? MAT.green : MAT.cyan;
      }
    }
    // remove stale visuals
    for (const [id, v] of this.visuals) {
      if (!sim.machines.some((m) => m.id === id)) {
        this.scene.remove(v.group);
        this.visuals.delete(id);
      }
    }
    // belt items
    for (const m of sim.machines) {
      if (m.type !== "belt") continue;
      const existing = this.itemMeshes.get(m.id);
      if (m.beltItem) {
        let itemMesh = existing;
        if (!itemMesh) {
          itemMesh = this.obtainItem(m.beltItem.kind);
          this.itemMeshes.set(m.id, itemMesh);
          this.scene.add(itemMesh);
        }
        const [dx, dz] = DIRS[m.rot];
        tileCenter(m.x, m.y, _v);
        const p = m.beltItem.progress;
        itemMesh.position.set(_v.x + dx * (p - 0.5), 0.22, _v.z + dz * (p - 0.5));
        itemMesh.rotation.y += dt * 2.5;
      } else if (existing) {
        this.releaseItem(existing);
        this.itemMeshes.delete(m.id);
      }
    }
    for (const [id, mesh] of this.itemMeshes) {
      if (!sim.machines.some((m) => m.id === id)) {
        this.releaseItem(mesh);
        this.itemMeshes.delete(id);
      }
    }
    // conveyor scroll (shared texture, one update)
    if (MAT.beltTop?.map) {
      MAT.beltTop.map.offset.x -= dt * BELT_SPEED;
    }
    this.particles.update(dt);
    this.pulseRing(t);
  }
}

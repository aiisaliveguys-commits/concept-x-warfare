import * as THREE from "three";
import type { World } from "./world";

interface P {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  life: number; max: number; s0: number; s1: number; rot: number; vr: number;
  r: number; g: number; b: number; a: number; grav: number; drag: number; fadeIn: number;
}

const vert = /* glsl */ `
attribute vec4 aPos; attribute vec4 aCol; attribute float aRot;
varying vec2 vUv; varying vec4 vCol; varying float vFog;
uniform float fogDensity;
void main(){
  vUv = uv; vCol = aCol;
  vec4 mv = viewMatrix * vec4(aPos.xyz, 1.0);
  float c = cos(aRot), s = sin(aRot);
  mv.xy += mat2(c, s, -s, c) * position.xy * aPos.w;
  vFog = exp(-pow(fogDensity * length(mv.xyz), 2.0));
  gl_Position = projectionMatrix * mv;
}`;
const frag = /* glsl */ `
uniform sampler2D map; uniform vec3 fogColor; uniform float additive;
varying vec2 vUv; varying vec4 vCol; varying float vFog;
void main(){
  float t = texture2D(map, vUv).a;
  float a = t * vCol.a;
  if (a < 0.003) discard;
  vec3 c = mix(mix(fogColor, vCol.rgb, vFog), vCol.rgb * vFog, additive);
  gl_FragColor = vec4(c, a);
}`;

function puff(soft: boolean) {
  const n = 128;
  const c = document.createElement("canvas");
  c.width = c.height = n;
  const g = c.getContext("2d")!;
  const blob = (x: number, y: number, r: number, a: number) => {
    const q = g.createRadialGradient(x, y, 0, x, y, r);
    q.addColorStop(0, `rgba(255,255,255,${a})`);
    q.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = q;
    g.fillRect(0, 0, n, n);
  };
  if (soft)
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * 7, r = Math.random() * 30;
      blob(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 14 + Math.random() * 18, 0.22);
    }
  else {
    blob(64, 64, 62, 0.55);
    blob(64, 64, 24, 1);
  }
  return new THREE.CanvasTexture(c);
}

class Pool {
  list: P[] = [];
  mesh: THREE.Mesh;
  private pos: THREE.InstancedBufferAttribute;
  private col: THREE.InstancedBufferAttribute;
  private rot: THREE.InstancedBufferAttribute;
  private geo = new THREE.InstancedBufferGeometry();
  constructor(private cap: number, additive: boolean, fog: number, density: number) {
    const q = new THREE.PlaneGeometry(1, 1);
    this.geo.index = q.index;
    this.geo.attributes.position = q.attributes.position;
    this.geo.attributes.uv = q.attributes.uv;
    const mk = (n: number) => new THREE.InstancedBufferAttribute(new Float32Array(cap * n), n).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    this.geo.setAttribute("aPos", (this.pos = mk(4)));
    this.geo.setAttribute("aCol", (this.col = mk(4)));
    this.geo.setAttribute("aRot", (this.rot = mk(1)));
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({
      vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { map: { value: puff(!additive) }, fogColor: { value: new THREE.Color(fog) }, fogDensity: { value: density }, additive: { value: additive ? 1 : 0 } },
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 6 : 5;
  }
  add(p: P) {
    if (this.list.length >= this.cap) this.list.shift();
    this.list.push(p);
  }
  update(dt: number) {
    let w = 0;
    const l = this.list;
    for (let i = 0; i < l.length; i++) {
      const p = l[i];
      p.life += dt;
      if (p.life >= p.max) continue;
      const k = Math.exp(-p.drag * dt);
      p.vx *= k; p.vz *= k;
      p.vy = p.vy * k - p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.grav > 1 && p.y < 0.03) { p.y = 0.03; p.vy *= -0.3; p.vx *= 0.6; p.vz *= 0.6; }
      p.rot += p.vr * dt;
      const t = p.life / p.max;
      const s = p.s0 + (p.s1 - p.s0) * (1 - (1 - t) * (1 - t));
      const a = p.a * Math.min(1, t / p.fadeIn) * (1 - t) ** 1.2;
      this.pos.setXYZW(w, p.x, p.y, p.z, s);
      this.col.setXYZW(w, p.r, p.g, p.b, a);
      this.rot.setX(w, p.rot);
      l[w++] = p;
    }
    l.length = w;
    this.geo.instanceCount = w;
    this.pos.needsUpdate = this.col.needsUpdate = this.rot.needsUpdate = true;
  }
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export class Fx {
  group = new THREE.Group();
  private smoke: Pool;
  private glow: Pool;
  private tracers: { mesh: THREE.Mesh; from: THREE.Vector3; dir: THREE.Vector3; len: number; t: number }[] = [];
  private lights: { l: THREE.PointLight; t: number; max: number; i: number }[] = [];
  private fireLights: THREE.PointLight[] = [];
  private decals: THREE.InstancedMesh;
  private decalN = 0;
  private shells: THREE.InstancedMesh;
  private shellData: { p: THREE.Vector3; v: THREE.Vector3; r: number; t: number }[] = [];
  private shellN = 0;
  private scorch: THREE.InstancedMesh;
  private scorchN = 0;
  private acc = 0;
  private o = new THREE.Object3D();

  constructor(private world: World, fog: number, density: number) {
    this.smoke = new Pool(700, false, fog, density);
    this.glow = new Pool(600, true, fog, density);
    this.group.add(this.smoke.mesh, this.glow.mesh);
    const tg = new THREE.CylinderGeometry(0.012, 0.012, 1, 5);
    tg.rotateX(Math.PI / 2);
    for (let i = 0; i < 32; i++) {
      const mesh = new THREE.Mesh(tg, new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 3.4, 1.7), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.tracers.push({ mesh, from: new THREE.Vector3(), dir: new THREE.Vector3(), len: 0, t: 0 });
    }
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xffb066, 0, 16, 1.8);
      this.group.add(l);
      this.lights.push({ l, t: 1, max: 0.1, i: 0 });
    }
    for (const f of world.fires) {
      const l = new THREE.PointLight(0xff7a33, 14, 13, 1.7);
      l.position.copy(f).y += 1;
      this.group.add(l);
      this.fireLights.push(l);
    }
    const spot = (inner: string, hole: boolean) => {
      const c = document.createElement("canvas");
      c.width = c.height = 64;
      const g = c.getContext("2d")!;
      const q = g.createRadialGradient(32, 32, 1, 32, 32, 31);
      q.addColorStop(0, inner);
      q.addColorStop(hole ? 0.22 : 0.4, hole ? "rgba(20,18,16,.95)" : "rgba(18,16,14,.75)");
      if (hole) q.addColorStop(0.3, "rgba(170,160,145,.55)");
      q.addColorStop(1, "rgba(90,85,78,0)");
      g.fillStyle = q;
      g.fillRect(0, 0, 64, 64);
      return new THREE.CanvasTexture(c);
    };
    const dm = (tex: THREE.Texture) => new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 1 });
    const inst = (g: THREE.BufferGeometry, m: THREE.Material, n: number) => {
      const im = new THREE.InstancedMesh(g, m, n);
      im.count = 0;
      im.frustumCulled = false;
      this.group.add(im);
      return im;
    };
    this.decals = inst(new THREE.PlaneGeometry(1, 1), dm(spot("rgba(8,8,8,1)", true)), 180);
    this.scorch = inst(new THREE.PlaneGeometry(1, 1), dm(spot("rgba(10,9,8,.9)", false)), 24);
    const sg = new THREE.CylinderGeometry(0.006, 0.007, 0.03, 7);
    this.shells = inst(sg, new THREE.MeshStandardMaterial({ color: 0xd9a34a, metalness: 1, roughness: 0.3 }), 50);
  }

  private s(x: number, y: number, z: number, v: [number, number, number], max: number, s0: number, s1: number, c: number, a: number, o: Partial<P> = {}) {
    const k = new THREE.Color(c);
    this.smoke.add({ x, y, z, vx: v[0], vy: v[1], vz: v[2], life: 0, max, s0, s1, rot: Math.random() * 6, vr: rnd(-0.5, 0.5), r: k.r, g: k.g, b: k.b, a, grav: 0, drag: 1.4, fadeIn: 0.06, ...o });
  }
  private e(x: number, y: number, z: number, v: [number, number, number], max: number, s0: number, s1: number, rgb: [number, number, number], a = 1, o: Partial<P> = {}) {
    this.glow.add({ x, y, z, vx: v[0], vy: v[1], vz: v[2], life: 0, max, s0, s1, rot: Math.random() * 6, vr: 0, r: rgb[0], g: rgb[1], b: rgb[2], a, grav: 0, drag: 1, fadeIn: 0.01, ...o });
  }
  light(p: THREE.Vector3, intensity: number, max: number, dist = 16) {
    const q = this.lights.reduce((a, b) => (a.t / a.max > b.t / b.max ? a : b));
    q.l.position.copy(p);
    q.l.distance = dist;
    q.t = 0;
    q.max = max;
    q.i = intensity;
  }
  muzzle(p: THREE.Vector3, d: THREE.Vector3, scale = 1) {
    this.e(p.x, p.y, p.z, [0, 0, 0], 0.045, 0.32 * scale, 0.5 * scale, [6, 3.6, 1.5]);
    this.e(p.x + d.x * 0.14, p.y + d.y * 0.14, p.z + d.z * 0.14, [d.x * 3, d.y * 3, d.z * 3], 0.04, 0.2 * scale, 0.34 * scale, [6, 3, 1]);
    for (let i = 0; i < 2; i++) this.s(p.x, p.y, p.z, [d.x * 2 + rnd(-0.3, 0.3), 0.4, d.z * 2 + rnd(-0.3, 0.3)], 0.6, 0.08, 0.6, 0xb9b4aa, 0.16);
    this.light(p, 16 * scale, 0.06, 11);
  }
  tracer(from: THREE.Vector3, to: THREE.Vector3) {
    const t = this.tracers.find((q) => !q.mesh.visible);
    if (!t) return;
    t.from.copy(from);
    t.dir.copy(to).sub(from);
    t.len = t.dir.length();
    if (t.len < 3) return;
    t.dir.normalize();
    t.t = 0;
    t.mesh.visible = true;
    t.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), t.dir);
    this.placeTracer(t);
  }
  private placeTracer(t: (typeof this.tracers)[number]) {
    const l = Math.min(5, t.len * 0.4);
    const h = Math.min(t.len, t.t * 230 + l);
    t.mesh.scale.set(1, 1, l);
    t.mesh.position.copy(t.from).addScaledVector(t.dir, h - l / 2);
  }
  impact(p: THREE.Vector3, n: THREE.Vector3) {
    for (let i = 0; i < 4; i++) this.s(p.x, p.y, p.z, [n.x * rnd(0.5, 2.2) + rnd(-0.5, 0.5), n.y * rnd(0.5, 2) + rnd(0, 0.8), n.z * rnd(0.5, 2.2) + rnd(-0.5, 0.5)], rnd(0.4, 0.9), 0.08, rnd(0.4, 0.8), 0xb5a994, 0.4, { drag: 3 });
    for (let i = 0; i < 4; i++) this.e(p.x, p.y, p.z, [n.x * 3 + rnd(-2, 2), n.y * 3 + rnd(0, 3), n.z * 3 + rnd(-2, 2)], rnd(0.12, 0.35), 0.035, 0.01, [5, 2.8, 1], 1, { grav: 9 });
    this.o.position.copy(p).addScaledVector(n, 0.012);
    this.o.lookAt(p.x + n.x * 2, p.y + n.y * 2, p.z + n.z * 2);
    this.o.rotateZ(Math.random() * 6);
    this.o.scale.setScalar(rnd(0.11, 0.18));
    this.stamp(this.decals, this.decalN++, 180);
  }
  private stamp(im: THREE.InstancedMesh, n: number, cap: number) {
    this.o.updateMatrix();
    im.setMatrixAt(n % cap, this.o.matrix);
    im.count = Math.min(cap, Math.max(im.count, (n % cap) + 1));
    im.instanceMatrix.needsUpdate = true;
  }
  /** Dust puff when a round strikes armour */
  armour(p: THREE.Vector3) {
    for (let i = 0; i < 4; i++) this.s(p.x, p.y, p.z, [rnd(-1, 1), rnd(0, 1.2), rnd(-1, 1)], 0.4, 0.07, 0.42, 0x7d7468, 0.5, { drag: 3 });
    for (let i = 0; i < 3; i++) this.e(p.x, p.y, p.z, [rnd(-2, 2), rnd(0, 3), rnd(-2, 2)], 0.2, 0.03, 0.01, [5, 3, 1.4], 1, { grav: 9 });
  }
  shell(p: THREE.Vector3, v: THREE.Vector3) {
    const d = { p: p.clone(), v: v.clone(), r: Math.random() * 6, t: 0 };
    if (this.shellData.length < 50) this.shellData.push(d);
    else this.shellData[this.shellN % 50] = d;
    this.shellN++;
    this.shells.count = this.shellData.length;
  }
  explosion(p: THREE.Vector3, size = 1) {
    this.e(p.x, p.y + 0.4, p.z, [0, 0, 0], 0.13, 3 * size, 6 * size, [7, 5, 3]);
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * 7, q = rnd(1, 5) * size;
      this.e(p.x, p.y + 0.4, p.z, [Math.cos(a) * q, rnd(1, 5) * size, Math.sin(a) * q], rnd(0.25, 0.6), 1 * size, 2.3 * size, [3.4, 1.3, 0.35], 0.75, { drag: 4 });
    }
    for (let i = 0; i < 34; i++) {
      const a = Math.random() * 7, q = rnd(4, 15) * size;
      this.e(p.x, p.y + 0.3, p.z, [Math.cos(a) * q, rnd(3, 13) * size, Math.sin(a) * q], rnd(0.5, 1.3), 0.09, 0.02, [6, 2.8, 0.8], 1, { grav: 13, drag: 0.7 });
    }
    for (let i = 0; i < 20; i++) {
      const a = Math.random() * 7, q = rnd(0.5, 5) * size;
      this.s(p.x, p.y + 0.4, p.z, [Math.cos(a) * q, rnd(1, 5) * size, Math.sin(a) * q], rnd(1.8, 4.2), 1 * size, rnd(3, 5.5) * size, i % 2 ? 0x4a4641 : 0x7d756a, 0.6, { drag: 2.2 });
    }
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      this.s(p.x, p.y + 0.15, p.z, [Math.cos(a) * 9 * size, 0.3, Math.sin(a) * 9 * size], 1.5, 0.6, 2.6 * size, 0xa09682, 0.38, { drag: 3 });
    }
    this.light(new THREE.Vector3(p.x, p.y + 1.5, p.z), 160 * size, 0.4, 34);
    if (p.y < 0.6) {
      this.o.position.set(p.x, 0.06, p.z);
      this.o.rotation.set(-Math.PI / 2, 0, Math.random() * 6);
      this.o.scale.setScalar(3.6 * size);
      this.stamp(this.scorch, this.scorchN++, 24);
    }
  }
  dust(x: number, y: number, z: number, n = 2) {
    for (let i = 0; i < n; i++) this.s(x + rnd(-0.2, 0.2), y + 0.05, z + rnd(-0.2, 0.2), [rnd(-0.4, 0.4), 0.3, rnd(-0.4, 0.4)], 0.8, 0.15, 0.7, 0xa59c8b, 0.15);
  }

  update(dt: number, t: number, cam: THREE.Vector3) {
    this.acc += dt;
    while (this.acc > 0.07) {
      this.acc -= 0.07;
      for (const f of this.world.fires) {
        if (Math.random() < 0.8) this.e(f.x + rnd(-0.5, 0.5), f.y, f.z + rnd(-0.4, 0.4), [0.2, rnd(1, 2.2), 0], rnd(0.5, 0.95), 0.9, 0.25, [2.8, 1.0, 0.24], 0.6, { fadeIn: 0.15 });
        if (Math.random() < 0.25) this.e(f.x, f.y + 0.6, f.z, [rnd(-0.6, 1.2), rnd(1.4, 3), rnd(-0.6, 0.6)], rnd(1, 2.4), 0.05, 0.02, [5, 1.9, 0.5], 1, { grav: -0.2 });
      }
      for (const s of this.world.smokes)
        if (Math.random() < 0.24) this.s(s.x, s.y, s.z, [rnd(0.4, 1), rnd(1.6, 2.6), rnd(-0.2, 0.3)], rnd(6, 9), 1.2, rnd(5, 8), 0x45423f, 0.36, { drag: 0.1, fadeIn: 0.15 });
      // drifting ash close to the viewer
      if (Math.random() < 0.6) this.s(cam.x + rnd(-13, 13), rnd(0.5, 7), cam.z + rnd(-13, 13), [rnd(0.2, 0.7), rnd(-0.35, 0), rnd(-0.2, 0.2)], rnd(3, 6), 0.03, 0.03, 0xd9d2c6, 0.75, { drag: 0, fadeIn: 0.3 });
      if (Math.random() < 0.05) this.s(cam.x + rnd(-16, 16), 0.5, cam.z - rnd(4, 24), [0.5, 0.05, 0], 8, 4, 8, 0xc2bcb0, 0.09, { drag: 0, fadeIn: 0.4 });
    }
    this.smoke.update(dt);
    this.glow.update(dt);
    for (const q of this.tracers) {
      if (!q.mesh.visible) continue;
      q.t += dt;
      if (q.t * 230 > q.len) q.mesh.visible = false;
      else this.placeTracer(q);
    }
    for (const l of this.lights) {
      l.t += dt;
      l.l.intensity = l.t < l.max ? l.i * (1 - l.t / l.max) : 0;
    }
    this.fireLights.forEach((l, i) => (l.intensity = 12 + Math.sin(t * 13 + i) * 2 + Math.sin(t * 29) * 2));
    if (this.shellData.length) {
      this.shellData.forEach((d, i) => {
        d.t += dt;
        if (d.t < 2.5) {
          d.v.y -= 9.8 * dt;
          d.p.addScaledVector(d.v, dt);
          d.r += dt * 18 * Math.max(0, 1 - d.t / 1.2);
          if (d.p.y < 0.1) { d.p.y = 0.1; d.v.y *= -0.35; d.v.x *= 0.5; d.v.z *= 0.5; }
        }
        this.o.position.copy(d.p);
        this.o.rotation.set(Math.PI / 2, d.r, d.r * 0.7);
        this.o.scale.setScalar(1);
        this.o.updateMatrix();
        this.shells.setMatrixAt(i, this.o.matrix);
      });
      this.shells.instanceMatrix.needsUpdate = true;
    }
  }
}

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Assets, ModelName, SurfaceName } from "./assets";

export interface Box {
  x0: number; x1: number; z0: number; z1: number; y0: number; y1: number;
}
export interface Cover {
  x: number; z: number; nx: number; nz: number; high: boolean; taken: number;
}

export const SUN = new THREE.Vector3(-0.72, 0.62, -0.32).normalize();
export const FOG = 0x9aa3ab;
export const RELAY = new THREE.Vector3(0, 0, -38);

function rng(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}
const R = rng(90217);
const rr = (a: number, b: number) => a + (b - a) * R();

type MatKey = SurfaceName | "glass" | "frame" | "paint" | "dark" | "lit" | "tram" | "rust" | "cloth";
const TILE: Partial<Record<MatKey, number>> = { asphalt: 5, plaster: 4, plaster2: 4, pavement: 2.6, brick: 2.4, debris: 2.2, iron: 2 };

export class World {
  group = new THREE.Group();
  boxes: Box[] = [];
  covers: Cover[] = [];
  fires: THREE.Vector3[] = [];
  smokes: THREE.Vector3[] = [];
  mast = new THREE.Group();
  mastLight!: THREE.Mesh;
  private lists = new Map<MatKey, THREE.BufferGeometry[]>();
  private mats = {} as Record<MatKey, THREE.MeshStandardMaterial>;
  private banners: { mesh: THREE.Mesh; base: Float32Array; ph: number }[] = [];
  private cranes: THREE.Object3D[] = [];
  private dome!: THREE.Mesh;
  // nav grid, 1 m cells
  static readonly X0 = -42;
  static readonly Z0 = -82;
  static readonly W = 84;
  static readonly H = 164;
  private walk = new Uint8Array(World.W * World.H);
  private g = new Float32Array(World.W * World.H);
  private from = new Int32Array(World.W * World.H);
  private stamp = new Int32Array(World.W * World.H);
  private closed = new Int32Array(World.W * World.H);
  private run = 0;

  constructor(private assets: Assets) {
    this.materials();
    this.ground();
    this.city();
    this.street();
    this.plaza();
    this.backdrop();
    this.bake();
    this.buildNav();
    this.buildCovers();
  }

  // ---------------------------------------------------------------- helpers
  private materials() {
    const s = this.assets.surfaces;
    const mk = (k: SurfaceName, o: THREE.MeshStandardMaterialParameters = {}) => {
      for (const t of Object.values(s[k])) t.repeat.setScalar(1 / TILE[k]!);
      this.mats[k] = new THREE.MeshStandardMaterial({ ...s[k], vertexColors: true, metalness: 0, ...o });
    };
    mk("asphalt", { roughness: 0.92 });
    mk("plaster");
    mk("plaster2");
    mk("pavement");
    mk("brick");
    mk("debris");
    mk("iron", { metalness: 0.45 });
    const st = (k: MatKey, o: THREE.MeshStandardMaterialParameters) =>
      (this.mats[k] = new THREE.MeshStandardMaterial({ vertexColors: true, ...o }));
    st("glass", { color: 0x1c262c, roughness: 0.12, metalness: 0.35, envMapIntensity: 1.3 });
    st("frame", { color: 0xffffff, roughness: 0.75 });
    st("paint", { color: 0xe6e0d0, roughness: 0.85, transparent: true, opacity: 0.42, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false });
    st("dark", { color: 0x2a2d2f, roughness: 0.55, metalness: 0.6 });
    st("lit", { color: 0x3a2a18, emissive: 0xffa552, emissiveIntensity: 1.15 });
    st("tram", { color: 0xffffff, roughness: 0.42, metalness: 0.25 });
    st("cloth", { color: 0xffffff, roughness: 1 });
    st("rust", { color: 0x6b4028, roughness: 0.9, metalness: 0.4 });
  }
  private add(k: MatKey, geo: THREE.BufferGeometry, tint = 0xffffff, m?: THREE.Matrix4) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (m) g.applyMatrix4(m);
    const n = g.attributes.position.count;
    const c = new THREE.Color(tint);
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.toArray(col, i * 3);
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    if (!this.lists.has(k)) this.lists.set(k, []);
    this.lists.get(k)!.push(g);
  }
  /** Axis-aligned box by centre-x, base-y, centre-z with UVs in metres */
  private box(k: MatKey, w: number, h: number, d: number, x: number, y: number, z: number, tint = 0xffffff, solid = false, rot?: THREE.Euler) {
    const g = new THREE.BoxGeometry(w, h, d);
    const uv = g.attributes.uv;
    const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    const ou = (x + z) * 0.37;
    for (let i = 0; i < 24; i++) {
      const [a, b] = dims[i >> 2];
      uv.setXY(i, uv.getX(i) * a + ou, uv.getY(i) * b + y);
    }
    const m = new THREE.Matrix4();
    if (rot) m.makeRotationFromEuler(rot);
    m.setPosition(x, y + h / 2, z);
    this.add(k, g, tint, m);
    if (solid) this.solid(x, z, w, d, y, y + h);
  }
  private solid(x: number, z: number, w: number, d: number, y0: number, y1: number) {
    this.boxes.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2, y0, y1 });
  }
  /** Place a scanned model as instanced meshes; returns nothing, adds optional collision */
  private place(name: ModelName, spots: { x: number; z: number; y?: number; r?: number; s?: number; rx?: number; tint?: number }[], col?: [number, number, number]) {
    const scene = this.assets.models[name].scene;
    scene.updateMatrixWorld(true);
    const d = new THREE.Object3D();
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const im = new THREE.InstancedMesh(mesh.geometry, mesh.material, spots.length);
      spots.forEach((s, i) => {
        d.position.set(s.x, s.y ?? 0, s.z);
        d.rotation.set(s.rx ?? 0, s.r ?? 0, 0);
        d.scale.setScalar(s.s ?? 1);
        d.updateMatrix();
        im.setMatrixAt(i, m.multiplyMatrices(d.matrix, mesh.matrixWorld));
        im.setColorAt(i, c.set(s.tint ?? 0xffffff));
      });
      im.castShadow = im.receiveShadow = true;
      this.group.add(im);
    });
    if (col)
      for (const s of spots) {
        const k = s.s ?? 1;
        const cs = Math.abs(Math.cos(s.r ?? 0));
        const sn = Math.abs(Math.sin(s.r ?? 0));
        this.solid(s.x, s.z, (col[0] * cs + col[2] * sn) * k, (col[0] * sn + col[2] * cs) * k, s.y ?? 0, (s.y ?? 0) + col[1] * k);
      }
  }

  // ---------------------------------------------------------------- terrain
  private ground() {
    const g = new THREE.PlaneGeometry(300, 340, 1, 1);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 300, uv.getY(i) * 340);
    g.rotateX(-Math.PI / 2);
    this.add("asphalt", g, 0xc4c4c2);
    // pavements along the main street, broken by side roads
    for (const sx of [-1, 1])
      for (const [a, b] of [[74, 26], [14, -25], [-51, -78]])
        this.box("pavement", 3, 0.09, a - b, sx * 7.6, 0, (a + b) / 2, 0xb9b4aa);
    this.box("pavement", 30, 0.05, 22, 0, 0, -38, 0xa9a59c);
    // lane paint
    const line = (w: number, d: number, x: number, z: number) => {
      const p = new THREE.PlaneGeometry(w, d);
      p.rotateX(-Math.PI / 2);
      p.translate(x, 0.012, z);
      this.add("paint", p);
    };
    for (let z = 70; z > -24; z -= 5) if (z < 13 || z > 28) line(0.14, 2.6, 0, z);
    for (const z of [28.5, 11.5]) for (let x = -5.2; x <= 5.3; x += 1.15) line(0.55, 2.6, x, z);
    for (const x of [-5.7, 5.7]) { line(0.1, 44, x, 52); line(0.1, 34, x, -7); }
    // tram rails
    for (const x of [-2.72, -1.28]) this.box("dark", 0.07, 0.022, 98, x, 0, 25, 0x9aa0a4);
    // puddles pick up the sky
    for (const [x, z, s] of [[3, 60, 1.6], [-3.6, 44, 1.2], [4.4, 33, 1.9], [1.8, 18, 2.2], [-4.6, 7, 1.3], [3.7, -9, 1.7], [-7, -31, 1.8], [7, -46, 2.0], [2, -62, 1.5], [25, 22, 1.7], [-25, 2, 1.4]]) {
      const pts: THREE.Vector2[] = [];
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2;
        const q = s * (0.65 + 0.35 * Math.sin(a * 2 + x) + rr(-0.08, 0.08));
        pts.push(new THREE.Vector2(Math.cos(a) * q * 1.3, Math.sin(a) * q));
      }
      const pg = new THREE.ShapeGeometry(new THREE.Shape(new THREE.SplineCurve([...pts, pts[0]]).getPoints(60)));
      pg.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(pg, new THREE.MeshStandardMaterial({ color: 0x23282b, roughness: 0.06, metalness: 0, envMapIntensity: 0.7, transparent: true, opacity: 0.62, depthWrite: false }));
      m.position.set(x, z < -26 && z > -50 ? 0.056 : 0.015, z);
      m.receiveShadow = true;
      this.group.add(m);
    }
  }

  // ---------------------------------------------------------------- buildings
  private building(cx: number, cz: number, w: number, d: number, floors: number, o: { wall?: SurfaceName; tint?: number; ruin?: boolean; shop?: number; faces?: string } = {}) {
    const wall = o.wall ?? "plaster";
    const tint = new THREE.Color(o.tint ?? 0xffffff).lerp(new THREE.Color(0xd9d5cc), 0.5).getHex();
    const fh = 3.3;
    const g0 = 3.9;
    const full = o.ruin ? floors - 1 : floors;
    const h = g0 + (full - 1) * fh;
    this.box(wall, w, h, d, cx, 0, cz, tint);
    this.solid(cx, cz, w, d, 0, h + (o.ruin ? 1 : 0.5));
    const trim = new THREE.Color(tint).multiplyScalar(0.72).getHex();
    this.box("pavement", w + 0.14, 0.55, d + 0.14, cx, 0, cz, 0x837e76);
    this.box("pavement", w + 0.3, 0.2, d + 0.3, cx, g0 - 0.25, cz, trim);
    if (!o.ruin) {
      this.box("pavement", w + 0.5, 0.28, d + 0.5, cx, h - 0.1, cz, trim);
      for (const s of [-1, 1]) {
        this.box(wall, 0.25, 0.7, d, cx + s * (w / 2 - 0.12), h, cz, tint);
        this.box(wall, w, 0.7, 0.25, cx, h, cz + s * (d / 2 - 0.12), tint);
      }
      // rooftop plant
      for (let i = 0; i < 3; i++) this.box("iron", rr(0.9, 2), rr(0.7, 1.5), rr(0.9, 2), cx + rr(-w / 3, w / 3), h, cz + rr(-d / 3, d / 3), 0xb0b0aa);
      this.box("dark", 0.05, 3.2, 0.05, cx + w / 4, h, cz - d / 4);
      this.box("dark", 0.9, 0.03, 0.03, cx + w / 4, h + 2.7, cz - d / 4);
    } else this.ruin(cx, cz, w, d, h, wall, tint);

    const faces = o.faces ?? "xXzZ";
    if (faces.includes("X")) this.facade(cx + w / 2, cz, d, 1, 0, full, tint, o.shop);
    if (faces.includes("x")) this.facade(cx - w / 2, cz, d, -1, 0, full, tint, o.shop);
    if (faces.includes("Z")) this.facade(cx, cz + d / 2, w, 0, 1, full, tint);
    if (faces.includes("z")) this.facade(cx, cz - d / 2, w, 0, -1, full, tint);
  }
  private facade(x: number, z: number, len: number, nx: number, nz: number, floors: number, tint: number, shop?: number) {
    const onX = nx !== 0;
    // local box: along the wall, up, out of the wall
    const b = (k: MatKey, along: number, up: number, out: number, a: number, y: number, off: number, c = 0xffffff, rot?: THREE.Euler) =>
      this.box(k, onX ? out : along, up, onX ? along : out, x + (onX ? nx * off : a), y, z + (onX ? a : nz * off), c, false, rot);
    const bays = Math.max(1, Math.floor((len - 1) / 2.7));
    const trim = new THREE.Color(tint).multiplyScalar(0.46).getHex();
    const shutters = [0x4f6468, 0x6d5a47, 0x59635a][Math.floor(R() * 3)];
    for (let f = 0; f < floors; f++) {
      const y = f === 0 ? 0 : 3.9 + (f - 1) * 3.3;
      for (let i = 0; i < bays; i++) {
        const a = (i - (bays - 1) / 2) * (len / bays);
        if (f === 0) {
          if (!onX) continue;
          const wide = len / bays - 0.7;
          const t = R();
          if (t < 0.4) b("iron", wide, 2.6, 0.06, a, 0.1, 0.03, 0x9aa19c);
          else if (t < 0.8) {
            b("glass", wide, 2.0, 0.04, a, 0.75, 0.02);
            b("frame", wide, 0.65, 0.1, a, 0.1, 0.05, trim);
            for (const s of [-1, 0, 1]) b("frame", 0.07, 2.05, 0.1, a + (s * wide) / 2, 0.75, 0.05, trim);
          } else {
            b("dark", 1.1, 2.5, 0.06, a, 0.1, 0.03, 0x8a7a68);
            b("frame", 1.35, 0.12, 0.16, a, 2.6, 0.08, trim);
          }
          b("frame", wide + 0.25, 0.14, 0.2, a, 2.78, 0.1, trim);
          if (shop !== undefined && R() < 0.5)
            b("frame", wide, 0.05, 1.3, a, 2.62, 0.62, shop, new THREE.Euler(onX ? 0 : 0.3 * nz, 0, onX ? -0.3 * nx : 0));
          continue;
        }
        const ww = 1.15;
        const wh = 1.75;
        const wy = y + 0.8;
        const t = R();
        b(t < 0.07 ? "lit" : "glass", ww, wh, 0.03, a, wy, 0.012);
        for (const s of [-1, 1]) b("frame", 0.12, wh + 0.2, 0.16, a + (s * (ww + 0.12)) / 2, wy - 0.05, 0.08, trim);
        b("frame", ww + 0.4, 0.14, 0.2, a, wy + wh, 0.1, trim);
        b("pavement", ww + 0.4, 0.1, 0.3, a, wy - 0.1, 0.15, 0xc9c4ba);
        b("frame", 0.05, wh, 0.05, a, wy, 0.035, 0x77736a);
        b("frame", ww, 0.05, 0.05, a, wy + wh * 0.62, 0.035, 0x77736a);
        if (t > 0.62) {
          for (const s of [-1, 1]) if (R() > 0.2) b("frame", 0.55, wh, 0.05, a + s * (ww / 2 + 0.4), wy, 0.03, shutters);
        } else if (t > 0.5) {
          b("rust", ww, 0.24, 0.05, a, wy + 0.4, 0.07, 0xc9a27c);
          b("rust", ww, 0.24, 0.05, a, wy + 1.05, 0.07, 0xb38c68);
        }
        if (onX && t > 0.24 && t < 0.4) {
          b("pavement", 2.1, 0.13, 0.95, a, y + 0.55, 0.5, 0xb9b4aa);
          b("dark", 2.1, 0.05, 0.05, a, y + 1.6, 0.93);
          for (let q = 0; q < 9; q++) b("dark", 0.025, 0.95, 0.025, a - 1 + q * 0.25, y + 0.66, 0.93);
        }
      }
    }
    if (onX) b("dark", 0.1, 3.9 + (floors - 1) * 3.3, 0.1, len / 2 - 0.35, 0, 0.09, 0x8a8f90);
  }
  private ruin(cx: number, cz: number, w: number, d: number, h: number, wall: SurfaceName, tint: number) {
    this.box("pavement", w + 0.2, 0.3, d + 0.2, cx, h - 0.1, cz, 0x8d887f);
    const seg = 0.8;
    const side = (len: number, fx: (a: number) => [number, number], onX: boolean) => {
      const ph = R() * 9;
      for (let a = -len / 2 + seg / 2; a < len / 2; a += seg) {
        const [x, z] = fx(a);
        const q = Math.max(0, 1.6 + 1.7 * Math.sin(a * 0.55 + ph) + rr(-0.45, 0.45));
        if (q < 0.2) continue;
        this.box(wall, onX ? 0.3 : seg + 0.01, q, onX ? seg + 0.01 : 0.3, x, h, z, tint);
      }
    };
    side(d, (a) => [cx + w / 2 - 0.15, cz + a], true);
    side(d, (a) => [cx - w / 2 + 0.15, cz + a], true);
    side(w, (a) => [cx + a, cz + d / 2 - 0.15], false);
    side(w, (a) => [cx + a, cz - d / 2 + 0.15], false);
    for (let i = 0; i < 26; i++)
      this.box("rust", 0.025, rr(0.5, 1.7), 0.025, cx + rr(-w / 2, w / 2), h, cz + (R() < 0.5 ? -1 : 1) * (d / 2 - 0.1), 0xffffff, false, new THREE.Euler(rr(-0.4, 0.4), 0, rr(-0.4, 0.4)));
    this.rubble(cx, cz, 60, w * 0.35, h + 0.15, 0.4);
  }
  private rubble(x: number, z: number, n: number, spread: number, y = 0, max = 0.5) {
    for (let i = 0; i < n; i++) {
      const s = 0.07 + Math.pow(R(), 3) * max;
      const g = new THREE.BoxGeometry(s * rr(0.7, 1.9), s * rr(0.5, 1), s * rr(0.7, 1.6));
      const p = g.attributes.position;
      const h = [rr(0.75, 1.1), rr(0.75, 1.1), rr(0.6, 1.1)];
      for (let k = 0; k < p.count; k++) if (p.getX(k) > 0 !== p.getZ(k) > 0) p.setXYZ(k, p.getX(k) * h[0], p.getY(k) * h[1], p.getZ(k) * h[2]);
      g.computeVertexNormals();
      const a = R() * 7;
      const q = Math.sqrt(R()) * spread;
      const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rr(-0.6, 0.6), R() * 6, rr(-0.6, 0.6)));
      m.setPosition(x + Math.cos(a) * q, y + s * 0.25, z + Math.sin(a) * q);
      this.add("debris", g, R() < 0.2 ? 0xb8816a : 0xd2ccc2, m);
    }
  }
  /** Heap of collapsed masonry that works as low cover */
  private heap(x: number, z: number, r: number, h: number) {
    const g = new THREE.SphereGeometry(1, 22, 9, 0, Math.PI * 2, 0, Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const X = p.getX(i), Y = p.getY(i), Z = p.getZ(i);
      const n = 1 + 0.16 * Math.sin(X * 6 + x) * Math.cos(Z * 7 + z) + 0.09 * Math.sin(X * 15 + Z * 13);
      p.setXYZ(i, X * r * n, Math.pow(Y, 1.25) * h * n - 0.02, Z * r * 0.8 * n);
      g.attributes.uv.setXY(i, X * r, Z * r);
    }
    g.computeVertexNormals();
    this.add("debris", g, 0xc7c0b6, new THREE.Matrix4().makeTranslation(x, 0, z));
    this.rubble(x, z, 46, r * 1.35, 0.05, 0.55);
    for (let i = 0; i < 12; i++) {
      const a = R() * 7, q = R() * r * 0.6;
      this.box("debris", rr(0.3, 0.9), rr(0.15, 0.3), rr(0.3, 0.7), x + Math.cos(a) * q, h * (0.8 - (q / r) * 0.8), z + Math.sin(a) * q, 0xd6cfc4, false, new THREE.Euler(rr(-0.5, 0.5), R() * 6, rr(-0.5, 0.5)));
    }
    this.solid(x, z, r * 1.3, r * 1.05, 0, h * 0.85);
  }

  private city() {
    const L = -15.6;
    const Rr = 15.6;
    const cream = 0xe8dcc4, rose = 0xd9b8a4, sage = 0xb9c4b4, stone = 0xcfcbc2, ochre = 0xdcc08c, blue = 0xa9bac2;
    // [cx, zTop, zBottom, floors, options]
    const row: [number, number, number, number, Parameters<World["building"]>[5]][] = [
      [L, 76, 51, 4, { wall: "plaster2", tint: cream, shop: 0x3f6b66 }],
      [L, 47, 26, 5, { wall: "brick", tint: 0xe6d2c4, shop: 0x9a5a3a }],
      [L, 14, -4, 4, { wall: "plaster", tint: ochre, ruin: true, shop: 0x6a4a42 }],
      [L, -8, -26, 3, { wall: "plaster2", tint: sage, shop: 0x35565e }],
      [L, -50, -78, 4, { wall: "brick", tint: 0xd8c8bc }],
      [Rr, 76, 57, 3, { wall: "plaster", tint: rose, ruin: true, shop: 0x8a6a3a }],
      [Rr, 53, 26, 4, { wall: "plaster2", tint: stone, shop: 0x7d4438 }],
      [Rr, 14, -9, 5, { wall: "plaster2", tint: blue, shop: 0x4a6a58 }],
      [Rr, -13, -26, 4, { wall: "plaster", tint: cream, ruin: true }],
      [Rr, -50, -78, 3, { wall: "plaster2", tint: ochre, ruin: true }],
    ];
    for (const [cx, a, b, f, o] of row) this.building(cx, (a + b) / 2, 13, a - b, f, o);
    // outer rows behind the service lanes
    const tints = [stone, rose, cream, blue, sage, ochre];
    let k = 0;
    for (const s of [-1, 1])
      for (const [a, b] of [[80, 52], [51, 25], [15, -12], [-13, -27], [-49, -82]])
        this.building(s * 34.5, (a + b) / 2, 13, a - b, 3 + ((k * 7) % 4), { wall: k % 3 ? "plaster2" : "brick", tint: tints[k++ % 6], faces: s < 0 ? "XzZ" : "xzZ" });
    // map ends
    this.building(0, 86, 60, 12, 4, { wall: "plaster", tint: stone, faces: "z" });
    this.building(-24, -87, 34, 12, 5, { wall: "plaster2", tint: rose, faces: "Z" });
    this.building(24, -87, 34, 12, 4, { wall: "brick", tint: cream, faces: "Z" });
    // cross-street and plaza ends
    for (const s of [-1, 1]) {
      this.building(s * 46, 20, 10, 14, 4, { wall: "plaster2", tint: ochre, faces: s < 0 ? "X" : "x" });
      this.building(s * 47, -38, 12, 26, 3, { wall: "brick", tint: stone, faces: s < 0 ? "X" : "x" });
      this.solid(s * 41.5, 0, 1, 170, 0, 12);
    }
    this.solid(0, -81.8, 90, 1, 0, 12);
    // extraction gate
    for (const s of [-1, 1]) this.box("pavement", 1.4, 6, 1.6, s * 6.4, 0, -79, 0xb4aea3, true);
    this.box("pavement", 14.2, 1.1, 1.8, 0, 6, -79, 0xa8a297);

    // the ferry waiting beyond the gate
    this.box("tram", 44, 5, 9, 4, 0, -104, 0x2f7f7a);
    this.box("tram", 44.2, 0.6, 9.2, 4, 5, -104, 0xe9dfc8);
    this.box("tram", 30, 3, 7, 2, 5.6, -104, 0xe9dfc8);
    this.box("tram", 14, 2.6, 6, -4, 8.6, -104, 0xe9dfc8);
    for (let i = 0; i < 14; i++) this.box("lit", 1.2, 0.9, 0.1, -11 + i * 2, 6.8, -100.45);
    this.box("tram", 2.6, 4, 2.6, 8, 8.6, -104, 0xb5482f);

    this.sign("MOLO CAFFÈ", -9.0, 3.35, 62, Math.PI / 2, 4.2, "#24413f", "#efe3c6");
    this.sign("HARBOUR BREAD", -9.0, 3.35, 36, Math.PI / 2, 5, "#7a3b28", "#f3e7cf");
    this.sign("NETS · ROPE · OIL", 9.0, 3.35, 42, -Math.PI / 2, 5.4, "#1f3440", "#e9dcc0");
    this.sign("VEYRA TRANSIT", 9.0, 3.35, 4, -Math.PI / 2, 5, "#8c5a1e", "#fbf1da");
    this.sign("SALT EXCHANGE", -9.0, 3.35, -16, Math.PI / 2, 5, "#3c3a35", "#e6dcc7");
    this.sign("PIER 9 →", 0, 6.12, -78.05, 0, 5.5, "#22363d", "#f2e9d5");
  }
  private sign(text: string, x: number, y: number, z: number, ry: number, w: number, bg: string, fg: string) {
    const c = document.createElement("canvas");
    c.width = 1024;
    c.height = 160;
    const g = c.getContext("2d")!;
    g.fillStyle = bg;
    g.fillRect(0, 0, 1024, 160);
    g.strokeStyle = fg;
    g.lineWidth = 5;
    g.strokeRect(14, 14, 996, 132);
    g.fillStyle = fg;
    g.font = "700 96px 'Saira Condensed', sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, 512, 86, 940);
    g.globalCompositeOperation = "destination-out";
    for (let i = 0; i < 260; i++) {
      g.globalAlpha = R() * 0.4;
      g.beginPath();
      g.arc(R() * 1024, R() * 160, R() * 5, 0, 7);
      g.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, w * 0.156, 0.08), new THREE.MeshStandardMaterial({ map: t, roughness: 0.7 }));
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.castShadow = true;
    this.group.add(m);
  }

  // ---------------------------------------------------------------- street dressing
  private street() {
    const bs: { x: number; z: number; r?: number; tint?: number }[] = [];
    const line = (x: number, z: number, n: number, dx: number, dz: number) => {
      for (let i = 0; i < n; i++) bs.push({ x: x + dx * i, z: z + dz * i, r: dz ? Math.PI / 2 : 0, tint: i % 3 ? 0xffffff : 0xd8d2c6 });
    };
    line(-4.6, 58, 2, 1.62, 0);
    line(3.0, 50, 2, 1.62, 0);
    line(-5.4, 39, 3, 1.62, 0);
    line(2.6, 31, 3, 1.62, 0);
    line(-6.5, 25, 2, 0, -1.62);
    line(6.2, 17, 2, 0, -1.62);
    line(3.4, -4, 2, 1.62, 0);
    line(-5.4, -14, 3, 1.62, 0);
    line(2.4, -21, 3, 1.62, 0);
    line(-7.6, -34, 2, 0, -1.62);
    line(6.4, -40, 2, 0, -1.62);
    line(-3.2, -46, 2, 1.62, 0);
    line(1.6, -57, 3, 1.62, 0);
    line(-6, -66, 3, 1.62, 0);
    this.place("concrete_road_barrier", bs, [1.54, 0.85, 0.6]);

    this.place("covered_car", [
      { x: 4.4, z: 63, r: 0.05, tint: 0xc9d2d0 }, { x: -4.5, z: 49, r: Math.PI + 0.08, tint: 0xd9c6aa },
      { x: 4.7, z: 39, r: -0.06 }, { x: -20, z: 20.5, r: Math.PI / 2 }, { x: 20, z: 18, r: -Math.PI / 2, tint: 0xd9c6aa },
      { x: 4.6, z: -14, r: 0.04, tint: 0xc9d2d0 }, { x: -24.6, z: 38, r: 0.03 }, { x: 25, z: -2, r: 0.05 },
      { x: -4.5, z: -59, r: 0.1 }, { x: 17, z: -45, r: Math.PI / 2 },
    ], [1.8, 1.42, 4.35]);

    this.place("wooden_military_crate", [
      { x: -6.6, z: 53 }, { x: -6.6, z: 53, y: 0.465, r: 0.2 }, { x: 7.2, z: 45, r: 1.5 }, { x: 1.5, z: 23.4, r: 0.1 }, { x: 1.5, z: 23.4, y: 0.465, r: -0.1 },
      { x: -7, z: 9, r: 1.5 }, { x: -7, z: 9, y: 0.465, r: 1.7 }, { x: 7, z: -24, r: 0.2 }, { x: -11, z: -37, r: 0.4 }, { x: -11, z: -37, y: 0.465, r: 0.2 },
      { x: 11, z: -33, r: 1.4 }, { x: 11, z: -33, y: 0.465, r: 1.6 }, { x: 24, z: 32, r: 1.5 }, { x: 24, z: 32, y: 0.465, r: 1.4 }, { x: -25, z: -16 }, { x: -25, z: -16, y: 0.465 },
    ], [1.24, 0.465, 0.52]);
    this.place("barrel_03", [
      { x: 7.6, z: 56 }, { x: 8.2, z: 55.4 }, { x: -7.8, z: 33 }, { x: 24, z: 44 }, { x: 24.6, z: 44.6 }, { x: 7.8, z: -2 }, { x: 8.3, z: -2.7 }, { x: -7.8, z: -20 },
      { x: 13, z: -42 }, { x: 13.7, z: -42.4 }, { x: 13.2, z: -43 }, { x: -24, z: 9 }, { x: -14, z: -44 }, { x: 7.4, z: -63 },
    ], [0.64, 0.93, 0.64]);
    const lamps = [68, 46, 30, 8, -10, -24, -54, -70].flatMap((z, i) => [{ x: i % 2 ? 6.4 : -6.4, z, s: 1.35, r: Math.PI / 2 }]);
    this.place("street_lamp_01", lamps, [0.3, 3.8, 0.3]);
    this.place("utility_box_01", [{ x: -8.6, z: 40, r: Math.PI / 2 }, { x: 8.6, z: 11, r: -Math.PI / 2 }, { x: 8.6, z: -18, r: -Math.PI / 2 }, { x: -22.6, z: 30, r: -1.57, s: 1.3 }], [0.52, 1.12, 0.42]);
    this.place("trashbag", [[-8.2, 44], [-7.7, 44.4], [8, 34], [8.3, 33.4], [-8.2, 2], [22.7, 12], [23.1, 12.4], [-22.6, -5], [8.2, -12]].map(([x, z], i) => ({ x, z, r: i * 1.7 })));
    this.place("ammo_box", [{ x: -5.9, z: 53.9, r: 0.4 }, { x: 0.5, z: 23.3, y: 0, r: 1 }, { x: 10.2, z: -33.4, r: 0.3 }, { x: -3.3, z: 57.2, r: 1.2 }, { x: 3.5, z: -20.2 }]);
    this.place("medical_box", [{ x: -5.6, z: 53.3, r: 1.1 }, { x: 6.2, z: -23.6, r: 0.4 }]);

    this.heap(7.0, 66, 1.7, 1.15);
    this.heap(-6.4, 16.5, 2.0, 1.2);
    this.heap(-6.9, 0, 2.2, 1.4);
    this.heap(6.6, -31, 1.9, 1.1);
    this.heap(6.8, -55, 2.1, 1.3);
    this.heap(-24.5, 24, 1.6, 1);
    this.heap(25, -20, 1.8, 1.1);
    for (const [x, z, n, s] of [[0, 34, 40, 6], [2, 5, 70, 7], [-2, -28, 50, 8], [0, -60, 50, 7], [0, 55, 26, 6], [-25, -2, 26, 3], [25, 40, 22, 3]]) this.rubble(x, z, n, s, 0, 0.18);

    this.sandbags(-2.6, 22.5, 3.2, 0);
    this.sandbags(4.6, 24.5, 2.6, 0);
    this.sandbags(0.2, -31.5, 3.4, 0);
    this.sandbags(-5, -41, 2.8, Math.PI / 2);
    this.sandbags(4.4, -45, 2.8, 0);
    this.sandbags(-1, -69, 3.2, 0);
    this.sandbags(24.5, 8, 2.2, 0);
    this.sandbags(-24.5, -10, 2.2, 0);

    this.tram(1.8, 3.4);
    // sagging tram wires and cross-spans
    const wire = (a: THREE.Vector3, b: THREE.Vector3, sag: number, r = 0.013) => {
      const mid = a.clone().lerp(b, 0.5);
      mid.y -= sag;
      const c = new THREE.QuadraticBezierCurve3(a, mid, b);
      this.add("dark", new THREE.TubeGeometry(c, 14, r, 4), 0x33363a);
    };
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    for (let z = 70; z > 14; z -= 13) wire(V(-2, 5.9, z), V(-2, 5.9, z - 13), 0.25);
    for (const z of [70, 57, 44, 31, 12, -4, -18]) wire(V(-9, 7.4, z), V(9, 7.2, z + 1), 2.2);
    wire(V(-2, 5.9, 18), V(1, 3.5, 6), 1.2);
    for (const z of [40, 2, -20]) wire(V(-9, 9.5, z), V(9, 10.4, z - 3), 1.1, 0.02);

    this.banner(-9.3, 9.4, 51, 0x2f6f6a);
    this.banner(9.3, 8.6, 30, 0xb5482f);
    this.banner(-9.3, 8.2, -7, 0xb5482f);
    this.banner(9.3, 9.6, -11, 0xb5482f);
  }
  private sandbags(x: number, z: number, len: number, r: number) {
    const m = new THREE.Matrix4();
    const rot = new THREE.Matrix4().makeRotationY(r);
    rot.setPosition(x, 0, z);
    const n = Math.floor(len / 0.52);
    for (let row = 0; row < 5; row++)
      for (let i = 0; i < n - (row % 2 ? 1 : 0); i++) {
        const g = new THREE.CapsuleGeometry(0.135, 0.33, 4, 10);
        g.rotateZ(Math.PI / 2);
        g.scale(1, 0.84, 1.55);
        g.rotateY(rr(-0.12, 0.12));
        m.copy(rot).multiply(new THREE.Matrix4().makeTranslation((i - (n - 1) / 2) * 0.52 + (row % 2 ? 0.26 : 0) + rr(-0.03, 0.03), 0.09 + row * 0.175, rr(-0.04, 0.04)));
        const uv = g.attributes.uv;
        for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * 0.4, uv.getY(k) * 0.4);
        this.add("cloth", g, [0x9c8b68, 0x8d7d5c, 0xaa9a76][Math.floor(R() * 3)], m);
      }
    const cs = Math.abs(Math.cos(r)), sn = Math.abs(Math.sin(r));
    this.solid(x, z, len * cs + 0.4 * sn, len * sn + 0.4 * cs, 0, 0.95);
  }
  /** The street's landmark: a harbour tram knocked off its rails */
  private tram(cx: number, cz: number) {
    const L = 11.5, W = 2.5;
    const M = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.07, 0.05, 0.015));
    M.setPosition(cx, 0.1, cz);
    const b = (k: MatKey, w: number, h: number, d: number, x: number, y: number, z: number, c = 0xffffff) => {
      const g = new THREE.BoxGeometry(w, h, d);
      g.translate(x, y + h / 2, z);
      this.add(k, g, c, M);
    };
    const teal = 0x2f7f7a, ivory = 0xe9dfc8;
    b("tram", L, 0.95, W, 0, 0.45, 0, teal);
    b("tram", L + 0.05, 0.1, W + 0.05, 0, 1.4, 0, ivory);
    b("tram", L, 0.28, W, 0, 2.45, 0, ivory);
    b("tram", L - 0.5, 0.16, W - 0.35, 0, 2.73, 0, 0xc8bea8);
    b("dark", L - 0.6, 0.35, W - 0.3, 0, 0.1, 0);
    for (let i = 0; i <= 8; i++) for (const s of [-1, 1]) b("tram", 0.14, 0.95, 0.1, -L / 2 + 0.07 + (i * (L - 0.14)) / 8, 1.5, s * (W / 2 - 0.05), ivory);
    for (let i = 0; i < 8; i++) for (const s of [-1, 1]) if (R() > 0.35) b("glass", L / 8 - 0.14, 0.95, 0.03, -L / 2 + ((i + 0.5) * L) / 8, 1.5, s * (W / 2 - 0.06));
    for (const s of [-1, 1]) {
      b("glass", 0.03, 0.95, W - 0.3, s * (L / 2 - 0.03), 1.5, 0);
      b("tram", 0.12, 0.3, W * 0.8, s * (L / 2 + 0.04), 0.5, 0, ivory);
      for (const q of [-1, 1]) b("lit", 0.05, 0.16, 0.2, s * (L / 2 + 0.02), 0.95, q * 0.85);
    }
    for (let i = 0; i < 6; i++) b("rust", 0.9, 0.08, 0.5, -4.4 + i * 1.7, 0.95, 0.65, 0xb98a5a);
    for (const x of [-3.7, -2.7, 2.7, 3.7])
      for (const s of [-1, 1]) {
        const w = new THREE.CylinderGeometry(0.34, 0.34, 0.12, 18);
        w.rotateX(Math.PI / 2);
        w.translate(x, 0.2, s * 0.8);
        this.add("dark", w, 0xffffff, M);
      }
    // bent pantograph
    const pg = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(-1, 2.9, -0.4), new THREE.Vector3(0.2, 3.5, -0.2), new THREE.Vector3(-0.8, 4.0, 0.2), new THREE.Vector3(-0.9, 4.0, 1.1)]), 20, 0.03, 5);
    this.add("dark", pg, 0xffffff, M);
    this.solid(cx, cz, L + 0.1, W + 0.3, 0, 2.9);
    this.fires.push(new THREE.Vector3(cx + 4.4, 2.6, cz));
    this.smokes.push(new THREE.Vector3(cx + 4.4, 3.4, cz));
  }
  private banner(x: number, y: number, z: number, color: number) {
    const g = new THREE.PlaneGeometry(1.3, 3.4, 6, 12);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: 0.9 }));
    m.position.set(x + (x < 0 ? 0.75 : -0.75), y - 1.7, z);
    m.castShadow = true;
    this.group.add(m);
    this.box("dark", 1.6, 0.05, 0.05, x + (x < 0 ? 0.7 : -0.7), y, z);
    this.banners.push({ mesh: m, base: (g.attributes.position.array as Float32Array).slice(), ph: z });
  }

  // ---------------------------------------------------------------- relay plaza
  private plaza() {
    const m = this.mast;
    const mat = new THREE.MeshStandardMaterial({ color: 0x6d7674, metalness: 0.7, roughness: 0.45 });
    const add = (g: THREE.BufferGeometry, mt: THREE.Material = mat) => {
      const o = new THREE.Mesh(g, mt);
      o.castShadow = o.receiveShadow = true;
      m.add(o);
      return o;
    };
    const strut = (a: THREE.Vector3, b: THREE.Vector3, r: number) => {
      const d = b.clone().sub(a);
      const o = add(new THREE.CylinderGeometry(r, r, d.length(), 6));
      o.position.copy(a).addScaledVector(d, 0.5);
      o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    };
    const at = (i: number, y: number) => {
      const a = (i / 3) * Math.PI * 2 + 0.5;
      const r = 1.15 * (1 - y / 15);
      return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
    };
    for (let y = 0.4; y < 12; y += 1.45)
      for (let i = 0; i < 3; i++) {
        strut(at(i, y), at(i, y + 1.45), 0.055);
        strut(at(i, y), at(i + 1, y + 1.45), 0.025);
        strut(at(i, y + 1.45), at(i + 1, y + 1.45), 0.025);
      }
    for (const [y, a] of [[8.2, 0.4], [9.8, 2.4], [6.8, 4.2]]) {
      const dish = add(new THREE.SphereGeometry(0.75, 20, 8, 0, Math.PI * 2, 0, 0.9), new THREE.MeshStandardMaterial({ color: 0xc9c5b8, roughness: 0.6, side: THREE.DoubleSide }));
      dish.position.set(Math.cos(a) * 0.9, y, Math.sin(a) * 0.9);
      dish.rotation.set(0, -a, Math.PI / 2);
    }
    this.mastLight = add(new THREE.SphereGeometry(0.13, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.8, 0.4) }));
    this.mastLight.position.y = 13;
    const base = add(new THREE.BoxGeometry(2.6, 0.5, 2.6));
    base.position.y = 0.25;
    const cab = add(new THREE.BoxGeometry(1.1, 1.5, 0.7), new THREE.MeshStandardMaterial({ color: 0x7f5a34, roughness: 0.6, metalness: 0.3 }));
    cab.position.set(0, 1.2, 1.0);
    const scr = add(new THREE.PlaneGeometry(0.5, 0.3), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 2, 1.8) }));
    scr.position.set(0, 1.5, 1.36);
    m.position.copy(RELAY);
    this.group.add(m);
    this.solid(RELAY.x, RELAY.z, 2.6, 2.8, 0, 2);

    const cont = (x: number, z: number, along: boolean, c: number, y = 0) => {
      const w = along ? 6 : 2.4, d = along ? 2.4 : 6;
      this.box("iron", w, 2.55, d, x, y, z, c, true);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) this.box("dark", 0.14, 2.6, 0.14, x + (sx * w) / 2, y, z + (sz * d) / 2, 0xa0a0a0);
      for (const sy of [0, 2.48]) for (const s of [-1, 1]) {
        this.box("dark", along ? w : 0.12, 0.12, along ? 0.12 : d, x + (along ? 0 : (s * w) / 2), y + sy, z + (along ? (s * d) / 2 : 0), 0xa0a0a0);
      }
    };
    cont(-14.5, -31, true, 0xd98a5e);
    cont(-14, -30.6, true, 0x7fb0ae, 2.6);
    cont(15, -38, false, 0x7fb0ae);
    cont(-19, -42, false, 0xd8c48a);
    cont(22, -30, true, 0xc46a52);
    // fuel tanks
    for (const [x, z] of [[-27, -34], [-27, -41]]) {
      const g = new THREE.CylinderGeometry(2.2, 2.2, 4.6, 32);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 13.8, uv.getY(i) * 4.6);
      this.add("iron", g, 0xd6d2c6, new THREE.Matrix4().makeTranslation(x, 2.3, z));
      this.add("dark", new THREE.TorusGeometry(2.24, 0.06, 6, 36).rotateX(Math.PI / 2), 0xffffff, new THREE.Matrix4().makeTranslation(x, 4.55, z));
      this.solid(x, z, 3.9, 3.9, 0, 4.6);
    }
    this.fires.push(new THREE.Vector3(24.5, 0.2, -36));
    this.rubble(24.5, -36, 30, 1.6, 0, 0.4);
    this.smokes.push(new THREE.Vector3(24.5, 1, -36), new THREE.Vector3(-34, 17, 40), new THREE.Vector3(34, 15, -65));
  }

  private backdrop() {
    const s = this.assets.sky;
    s.repeat.x = -1;
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(420, 48, 24, 0, Math.PI * 2, 0, Math.PI * 0.55),
      new THREE.MeshBasicMaterial({ map: s, side: THREE.BackSide, fog: false, depthWrite: false, color: new THREE.Color(1.35, 1.32, 1.3) }),
    );
    this.dome.rotation.y = 3.34;
    this.dome.renderOrder = -10;
    this.group.add(this.dome);
    // harbour cranes on the horizon
    const mat = new THREE.MeshStandardMaterial({ color: 0x5c6a72, roughness: 0.9 });
    for (const [x, z, k] of [[-36, -128, 1], [14, -140, 1.15], [58, -122, 0.95], [-88, -70, 1]]) {
      const c = new THREE.Group();
      const jib = new THREE.Group();
      const bx = (g: THREE.Object3D, w: number, h: number, d: number, X: number, Y: number, Z: number) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        m.position.set(X, Y, Z);
        g.add(m);
      };
      for (const a of [-5, 5]) for (const b of [-4, 4]) bx(c, 1, 30, 1, a, 15, b);
      bx(c, 11, 1.2, 9, 0, 14, 0);
      bx(c, 11, 1.4, 9, 0, 30, 0);
      bx(jib, 52, 1.3, 1.6, 12, 32, 0);
      bx(jib, 5, 4, 5, -8, 34, 0);
      bx(jib, 0.8, 12, 0.8, 0, 38, 0);
      const stay = new THREE.Mesh(new THREE.BoxGeometry(33, 0.35, 0.35), mat);
      stay.position.set(15.5, 38.6, 0);
      stay.rotation.z = -0.34;
      jib.add(stay);
      bx(jib, 0.25, 14, 0.25, 26, 25, 0);
      c.add(jib);
      c.scale.setScalar(k);
      c.position.set(x, 0, z);
      this.group.add(c);
      this.cranes.push(jib);
    }
  }

  private bake() {
    for (const [k, l] of this.lists) {
      const m = new THREE.Mesh(mergeGeometries(l), this.mats[k]);
      m.castShadow = k !== "paint" && k !== "asphalt";
      m.receiveShadow = true;
      this.group.add(m);
    }
    this.lists.clear();
  }

  update(t: number, camera: THREE.Camera) {
    this.dome.position.set(camera.position.x, 0, camera.position.z);
    for (const b of this.banners) {
      const p = b.mesh.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const y = b.base[i * 3 + 1];
        const k = (1.7 - y) / 3.4;
        p.setZ(i, k * (Math.sin(t * 1.7 + b.ph + y * 1.6 + b.base[i * 3] * 0.8) * 0.3 + 0.15));
        p.setX(i, b.base[i * 3] + k * Math.sin(t * 1.1 + y) * 0.06);
      }
      p.needsUpdate = true;
      b.mesh.geometry.computeVertexNormals();
    }
    this.cranes.forEach((c, i) => (c.rotation.y = 0.6 * i + Math.sin(t * 0.05 + i * 2) * 0.35));
    this.mastLight.visible = Math.sin(t * 4) > -0.2;
  }

  // ---------------------------------------------------------------- queries
  /** Nearest hit distance along a ray, or Infinity. Optionally writes the surface normal. */
  ray(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number, n?: THREE.Vector3): number {
    let best = max;
    let hit = false;
    if (dy < -1e-6) {
      const t = -oy / dy;
      if (t < best) { best = t; hit = true; n?.set(0, 1, 0); }
    }
    for (const b of this.boxes) {
      let t0 = 0, t1 = best, axis = -1;
      let a: number, c: number;
      if (Math.abs(dx) < 1e-7) { if (ox < b.x0 || ox > b.x1) continue; }
      else {
        a = (b.x0 - ox) / dx; c = (b.x1 - ox) / dx; if (a > c) { const q = a; a = c; c = q; }
        if (a > t0) { t0 = a; axis = 0; } if (c < t1) t1 = c; if (t0 > t1) continue;
      }
      if (Math.abs(dz) < 1e-7) { if (oz < b.z0 || oz > b.z1) continue; }
      else {
        a = (b.z0 - oz) / dz; c = (b.z1 - oz) / dz; if (a > c) { const q = a; a = c; c = q; }
        if (a > t0) { t0 = a; axis = 2; } if (c < t1) t1 = c; if (t0 > t1) continue;
      }
      if (Math.abs(dy) < 1e-7) { if (oy < b.y0 || oy > b.y1) continue; }
      else {
        a = (b.y0 - oy) / dy; c = (b.y1 - oy) / dy; if (a > c) { const q = a; a = c; c = q; }
        if (a > t0) { t0 = a; axis = 1; } if (c < t1) t1 = c; if (t0 > t1) continue;
      }
      if (axis < 0) continue;
      best = t0;
      hit = true;
      n?.set(axis === 0 ? -Math.sign(dx) : 0, axis === 1 ? -Math.sign(dy) : 0, axis === 2 ? -Math.sign(dz) : 0);
    }
    return hit ? best : Infinity;
  }
  clear(a: THREE.Vector3, b: THREE.Vector3) {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    return this.ray(a.x, a.y, a.z, dx / d, dy / d, dz / d, d - 0.05) === Infinity;
  }
  /** Push a vertical cylinder out of solids and return the ground height below it */
  collide(p: THREE.Vector3, r: number, height: number): number {
    let floor = 0;
    for (const b of this.boxes) {
      if (p.x < b.x0 - r || p.x > b.x1 + r || p.z < b.z0 - r || p.z > b.z1 + r) continue;
      const cx = Math.max(b.x0, Math.min(p.x, b.x1));
      const cz = Math.max(b.z0, Math.min(p.z, b.z1));
      const dx = p.x - cx, dz = p.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (p.y >= b.y1 - 0.32) { floor = Math.max(floor, b.y1); continue; }
      if (p.y + height <= b.y0) continue;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        p.x = cx + (dx / d) * r;
        p.z = cz + (dz / d) * r;
      } else {
        const l = p.x - b.x0, q = b.x1 - p.x, f = p.z - b.z0, k = b.z1 - p.z;
        const m = Math.min(l, q, f, k);
        if (m === l) p.x = b.x0 - r; else if (m === q) p.x = b.x1 + r; else if (m === f) p.z = b.z0 - r; else p.z = b.z1 + r;
      }
    }
    return floor;
  }

  // ---------------------------------------------------------------- navigation
  private buildNav() {
    const { X0, Z0, W, H } = World;
    this.walk.fill(1);
    for (const b of this.boxes) {
      if (b.y0 > 1.6 || b.y1 < 0.35) continue;
      const m = 0.42;
      const i0 = Math.max(0, Math.ceil(b.x0 - m - X0 - 0.5)), i1 = Math.min(W - 1, Math.floor(b.x1 + m - X0 - 0.5));
      const j0 = Math.max(0, Math.ceil(b.z0 - m - Z0 - 0.5)), j1 = Math.min(H - 1, Math.floor(b.z1 + m - Z0 - 0.5));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.walk[j * W + i] = 0;
    }
    // only keep cells connected to the player's start
    const s = this.cell(0, 66);
    const seen = new Uint8Array(W * H);
    const q = [s];
    seen[s] = 1;
    while (q.length) {
      const c = q.pop()!;
      const i = c % W;
      for (const n of [i > 0 ? c - 1 : -1, i < W - 1 ? c + 1 : -1, c - W, c + W])
        if (n >= 0 && n < W * H && !seen[n] && this.walk[n]) { seen[n] = 1; q.push(n); }
    }
    this.walk.set(seen);
  }
  private cell(x: number, z: number) {
    const i = Math.max(0, Math.min(World.W - 1, Math.floor(x - World.X0)));
    const j = Math.max(0, Math.min(World.H - 1, Math.floor(z - World.Z0)));
    return j * World.W + i;
  }
  walkable(x: number, z: number) {
    return this.walk[this.cell(x, z)] === 1;
  }
  private nearest(x: number, z: number) {
    const c = this.cell(x, z);
    if (this.walk[c]) return c;
    for (let r = 1; r < 9; r++)
      for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
        const n = this.cell(x + i, z + j);
        if (this.walk[n]) return n;
      }
    return -1;
  }
  snap(x: number, z: number): [number, number] {
    const c = this.nearest(x, z);
    if (c < 0) return [x, z];
    return [(c % World.W) + World.X0 + 0.5, Math.floor(c / World.W) + World.Z0 + 0.5];
  }
  private straight(ax: number, az: number, bx: number, bz: number) {
    const d = Math.hypot(bx - ax, bz - az);
    const n = Math.ceil(d / 0.35);
    for (let i = 1; i < n; i++) if (!this.walkable(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n)) return false;
    return true;
  }
  /** A* with string pulling. `flank` biases the route away from the main street. */
  path(ax: number, az: number, bx: number, bz: number, flank = false): THREE.Vector2[] {
    const { W, H, X0, Z0 } = World;
    const s = this.nearest(ax, az), e = this.nearest(bx, bz);
    if (s < 0 || e < 0) return [];
    const run = ++this.run;
    const ex = e % W, ez = Math.floor(e / W);
    const hc: number[] = [], hf: number[] = [];
    const push = (c: number, f: number) => {
      let i = hc.length;
      hc.push(c); hf.push(f);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (hf[p] <= f) break;
        hc[i] = hc[p]; hf[i] = hf[p]; i = p;
      }
      hc[i] = c; hf[i] = f;
    };
    const pop = () => {
      const r = hc[0];
      const c = hc.pop()!, f = hf.pop()!;
      const n = hc.length;
      if (n) {
        let i = 0;
        for (;;) {
          let k = i * 2 + 1;
          if (k >= n) break;
          if (k + 1 < n && hf[k + 1] < hf[k]) k++;
          if (hf[k] >= f) break;
          hc[i] = hc[k]; hf[i] = hf[k]; i = k;
        }
        hc[i] = c; hf[i] = f;
      }
      return r;
    };
    this.g[s] = 0; this.stamp[s] = run; this.from[s] = -1;
    push(s, 0);
    let ok = false;
    while (hc.length) {
      const c = pop();
      if (c === e) { ok = true; break; }
      if (this.closed[c] === run) continue;
      this.closed[c] = run;
      const i = c % W, j = Math.floor(c / W);
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
        const n = nj * W + ni;
        if (!this.walk[n] || this.closed[n] === run) continue;
        if (di && dj && (!this.walk[c + di] || !this.walk[c + dj * W])) continue;
        let cost = di && dj ? 1.414 : 1;
        if (flank && Math.abs(ni + X0) < 9) cost *= 3.5;
        const g = this.g[c] + cost;
        if (this.stamp[n] === run && this.g[n] <= g) continue;
        this.stamp[n] = run; this.g[n] = g; this.from[n] = c;
        push(n, g + Math.hypot(ni - ex, nj - ez));
      }
    }
    if (!ok) return [];
    const raw: THREE.Vector2[] = [];
    for (let c = e; c >= 0; c = this.from[c]) raw.push(new THREE.Vector2((c % W) + X0 + 0.5, Math.floor(c / W) + Z0 + 0.5));
    raw.reverse();
    const out: THREE.Vector2[] = [];
    let k = 0;
    while (k < raw.length - 1) {
      let n = Math.min(raw.length - 1, k + 14);
      while (n > k + 1 && !this.straight(raw[k].x, raw[k].y, raw[n].x, raw[n].y)) n--;
      out.push(raw[n]);
      k = n;
    }
    return out;
  }

  private buildCovers() {
    for (const b of this.boxes) {
      const h = b.y1;
      if (b.y0 > 0.1 || h < 0.75) continue;
      const w = b.x1 - b.x0, d = b.z1 - b.z0;
      if (w > 60 || d > 60) continue;
      const high = h > 1.6;
      const add = (x: number, z: number, nx: number, nz: number) => {
        if (Math.abs(z) < 79 && this.walkable(x, z)) this.covers.push({ x, z, nx, nz, high, taken: 0 });
      };
      const o = 0.62;
      if (!high) {
        for (let q = 0.5; q < w + 0.3; q += 1.3) { const x = Math.min(b.x0 + q, b.x1); add(x, b.z0 - o, 0, 1); add(x, b.z1 + o, 0, -1); }
        for (let q = 0.5; q < d + 0.3; q += 1.3) { const z = Math.min(b.z0 + q, b.z1); add(b.x0 - o, z, 1, 0); add(b.x1 + o, z, -1, 0); }
      } else {
        // corners: stand just inside the edge and step out to fire
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          const X = sx < 0 ? b.x0 : b.x1, Z = sz < 0 ? b.z0 : b.z1;
          add(X - sx * 0.45, Z + sz * o, 0, -sz);
          add(X + sx * o, Z - sz * 0.45, -sx, 0);
        }
      }
    }
  }
}

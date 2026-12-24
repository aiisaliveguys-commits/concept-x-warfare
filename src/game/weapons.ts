import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export type WeaponId = "tern" | "brack" | "pica";

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  kind: string;
  mag: number;
  reserve: number;
  rpm: number;
  auto: boolean;
  damage: number;
  headMult: number;
  range: number;
  pellets: number;
  hipSpread: number;
  adsSpread: number;
  recoil: number;
  reload: number;
  adsFov: number;
  adsTime: number;
}

export const WEAPONS: Record<WeaponId, WeaponSpec> = {
  tern: {
    id: "tern", name: "Tern-4", kind: "Carbine", mag: 30, reserve: 180, rpm: 720, auto: true, damage: 34, headMult: 2.2,
    range: 70, pellets: 1, hipSpread: 0.028, adsSpread: 0.0015, recoil: 0.011, reload: 2.1, adsFov: 48, adsTime: 0.2,
  },
  brack: {
    id: "brack", name: "Brack 12", kind: "Shotgun", mag: 8, reserve: 40, rpm: 95, auto: false, damage: 19, headMult: 1.4,
    range: 20, pellets: 9, hipSpread: 0.055, adsSpread: 0.032, recoil: 0.045, reload: 2.6, adsFov: 58, adsTime: 0.24,
  },
  pica: {
    id: "pica", name: "Pica", kind: "Sidearm", mag: 15, reserve: 75, rpm: 420, auto: false, damage: 30, headMult: 2.4,
    range: 40, pellets: 1, hipSpread: 0.02, adsSpread: 0.003, recoil: 0.017, reload: 1.4, adsFov: 58, adsTime: 0.13,
  },
};

export interface GunModel {
  group: THREE.Group;
  mag: THREE.Object3D;
  slide: THREE.Object3D;
  muzzle: THREE.Vector3;
  eject: THREE.Vector3;
  sightY: number;
  /** palm anchor points in gun space */
  grip: THREE.Vector3;
  fore: THREE.Vector3;
  magHand: THREE.Vector3;
}

const mats = {
  metal: new THREE.MeshStandardMaterial({ color: 0x23272b, metalness: 0.85, roughness: 0.42 }),
  poly: new THREE.MeshStandardMaterial({ color: 0x3b4144, metalness: 0.05, roughness: 0.72 }),
  tan: new THREE.MeshStandardMaterial({ color: 0x8b7a5e, metalness: 0.05, roughness: 0.68 }),
  steel: new THREE.MeshStandardMaterial({ color: 0x8d949a, metalness: 1, roughness: 0.3 }),
  mark: new THREE.MeshStandardMaterial({ color: 0xff6a4a, roughness: 0.6 }),
};
type MatKey = keyof typeof mats;

/** Collects parts per material and bakes them into as few meshes as possible. */
class Parts {
  private lists = new Map<MatKey, THREE.BufferGeometry[]>();
  add(m: MatKey, g: THREE.BufferGeometry) {
    const flat = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(flat.attributes)) if (k !== "position" && k !== "normal") flat.deleteAttribute(k);
    if (!this.lists.has(m)) this.lists.set(m, []);
    this.lists.get(m)!.push(flat);
    return this;
  }
  /** Box: width x, height y, length z; centre given as (x, y, forward) */
  box(m: MatKey, w: number, h: number, l: number, x: number, y: number, f: number, tilt = 0) {
    const g = new THREE.BoxGeometry(w, h, l);
    g.rotateX(tilt);
    g.translate(x, y, -f);
    return this.add(m, g);
  }
  tube(m: MatKey, r: number, len: number, x: number, y: number, f: number, r2 = r, seg = 14) {
    const g = new THREE.CylinderGeometry(r2, r, len, seg);
    g.rotateX(-Math.PI / 2);
    g.translate(x, y, -f);
    return this.add(m, g);
  }
  /** Side profile drawn as [forward, up] points, extruded across the width */
  prof(m: MatKey, pts: [number, number][], width: number, bevel = 0.004, x = 0) {
    const s = new THREE.Shape(pts.map(([a, b]) => new THREE.Vector2(a, b)));
    const depth = Math.max(0.001, width - bevel * 2);
    const g = new THREE.ExtrudeGeometry(s, {
      depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, steps: 1,
    });
    g.translate(0, 0, -depth / 2);
    g.rotateY(Math.PI / 2);
    g.translate(x, 0, 0);
    return this.add(m, g);
  }
  build() {
    const grp = new THREE.Group();
    for (const [m, l] of this.lists) {
      const mesh = new THREE.Mesh(mergeGeometries(l), mats[m]);
      mesh.castShadow = true;
      grp.add(mesh);
    }
    return grp;
  }
}

let reticle: THREE.Texture | null = null;
function reticleTexture() {
  if (reticle) return reticle;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  g.strokeStyle = g.fillStyle = "#ff7a55";
  g.lineWidth = 5;
  g.lineJoin = "round";
  g.beginPath();
  g.moveTo(44, 84);
  g.lineTo(64, 64);
  g.lineTo(84, 84);
  g.stroke();
  g.beginPath();
  g.arc(64, 64, 4.5, 0, 7);
  g.fill();
  g.lineWidth = 2.5;
  g.beginPath();
  g.arc(64, 64, 46, Math.PI * 0.8, Math.PI * 1.2);
  g.moveTo(64 + 46 * Math.cos(-0.2 * Math.PI), 64 + 46 * Math.sin(-0.2 * Math.PI));
  g.arc(64, 64, 46, -0.2 * Math.PI, 0.2 * Math.PI);
  g.stroke();
  return (reticle = new THREE.CanvasTexture(c));
}

function optic(sightY: number, forward: number) {
  const p = new Parts();
  const b = sightY;
  p.box("metal", 0.034, 0.014, 0.07, 0, b - 0.034, forward);
  p.box("metal", 0.005, 0.048, 0.03, -0.024, b - 0.004, forward + 0.012);
  p.box("metal", 0.005, 0.048, 0.03, 0.024, b - 0.004, forward + 0.012);
  p.box("metal", 0.053, 0.005, 0.034, 0, b + 0.022, forward + 0.012);
  p.box("metal", 0.05, 0.007, 0.05, 0, b - 0.026, forward + 0.006);
  p.box("mark", 0.004, 0.008, 0.012, 0.0285, b - 0.022, forward + 0.004);
  const g = p.build();
  const glass = new THREE.Mesh(
    new THREE.PlaneGeometry(0.044, 0.044),
    new THREE.MeshBasicMaterial({ color: 0x9fd8d0, transparent: true, opacity: 0.07, depthWrite: false }),
  );
  glass.position.set(0, b - 0.002, -(forward + 0.02));
  const ret = new THREE.Mesh(
    new THREE.PlaneGeometry(0.02, 0.02),
    new THREE.MeshBasicMaterial({
      map: reticleTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      color: new THREE.Color(2.2, 2.2, 2.2),
    }),
  );
  ret.position.set(0, b, -(forward + 0.021));
  g.add(glass, ret);
  return g;
}

export function buildGun(id: WeaponId, withOptic = true): GunModel {
  const group = new THREE.Group();
  const p = new Parts();
  const mp = new Parts();
  const sp = new Parts();
  const v = (x: number, y: number, f: number) => new THREE.Vector3(x, y, -f);

  if (id === "tern") {
    // One-piece angular receiver with a skeleton stock: an original design
    p.prof("poly", [[-0.09, 0.0], [0.03, -0.006], [0.05, -0.02], [0.115, -0.02], [0.125, 0.0], [0.2, 0.004], [0.21, 0.04], [-0.1, 0.044]], 0.042);
    p.prof("metal", [[-0.11, 0.04], [0.235, 0.04], [0.235, 0.076], [0.2, 0.084], [-0.09, 0.084], [-0.115, 0.07]], 0.038);
    p.prof("poly", [[-0.05, 0.0], [0.005, 0.0], [-0.022, -0.105], [-0.07, -0.1], [-0.075, -0.085]], 0.034, 0.006);
    for (let i = 0; i < 4; i++) p.box("metal", 0.037, 0.004, 0.03, 0, -0.03 - i * 0.018, -0.037 - i * 0.005);
    p.prof("tan", [[0.21, 0.018], [0.42, 0.028], [0.425, 0.07], [0.41, 0.08], [0.215, 0.08]], 0.044, 0.006);
    for (let i = 0; i < 5; i++) {
      p.box("metal", 0.0465, 0.011, 0.022, 0, 0.056, 0.245 + i * 0.036);
      p.box("metal", 0.03, 0.005, 0.02, 0, 0.022 + i * 0.001, 0.24 + i * 0.036);
    }
    p.tube("metal", 0.0095, 0.15, 0, 0.055, 0.49);
    p.tube("metal", 0.0155, 0.06, 0, 0.055, 0.545);
    for (let i = 0; i < 3; i++) p.tube("steel", 0.0162, 0.004, 0, 0.055, 0.53 + i * 0.014);
    for (let i = 0; i < 24; i++) p.box("metal", 0.022, 0.006, 0.008, 0, 0.087, -0.085 + i * 0.021);
    p.box("metal", 0.016, 0.005, 0.5, 0, 0.083, 0.16);
    // stock
    p.tube("metal", 0.013, 0.13, 0, 0.055, -0.155);
    p.prof("poly", [[-0.17, 0.075], [-0.305, 0.075], [-0.31, -0.045], [-0.285, -0.05], [-0.268, 0.01], [-0.17, 0.035]], 0.032, 0.006);
    p.box("metal", 0.034, 0.125, 0.012, 0, 0.014, -0.314);
    // receiver detail: ejection port, seams, pins
    p.box("metal", 0.0405, 0.018, 0.06, 0, 0.06, 0.075);
    p.box("metal", 0.0435, 0.0025, 0.29, 0, 0.041, 0.055);
    p.box("metal", 0.0435, 0.04, 0.002, 0, 0.02, 0.05);
    p.box("poly", 0.0405, 0.006, 0.1, 0, 0.066, 0.17);
    for (const [y, f] of [[0.028, -0.06], [0.028, 0.12], [0.028, 0.185], [0.052, -0.08]]) {
      const pin = new THREE.CylinderGeometry(0.0035, 0.0035, 0.045, 10).rotateZ(Math.PI / 2).translate(0, y, -f);
      p.add("steel", pin);
    }
    // trigger, guard, controls, folding rear sight
    p.box("metal", 0.012, 0.004, 0.06, 0, -0.036, 0.022);
    p.box("metal", 0.012, 0.022, 0.004, 0, -0.026, 0.05);
    p.box("steel", 0.006, 0.022, 0.005, 0, -0.018, 0.017, 0.25);
    p.box("steel", 0.003, 0.018, 0.055, 0.0195, 0.058, 0.075);
    p.box("steel", 0.006, 0.006, 0.014, -0.022, 0.022, -0.01);
    p.box("mark", 0.045, 0.004, 0.008, 0, 0.03, -0.075);
    // angled fore support + rail light
    p.prof("poly", [[0.29, 0.02], [0.36, 0.022], [0.34, -0.02], [0.32, -0.024]], 0.026, 0.005);
    p.tube("metal", 0.011, 0.065, 0.033, 0.06, 0.38);
    p.tube("steel", 0.0085, 0.004, 0.033, 0.06, 0.414);
    mp.prof("tan", [[0.055, 0.0], [0.108, 0.0], [0.122, -0.09], [0.142, -0.155], [0.09, -0.168], [0.068, -0.09]], 0.024, 0.003);
    for (let i = 0; i < 3; i++) mp.box("poly", 0.027, 0.004, 0.05, 0, -0.05 - i * 0.03, 0.09 + i * 0.008);
    sp.box("metal", 0.012, 0.007, 0.014, -0.022, 0.066, -0.06);
  } else if (id === "brack") {
    p.prof("metal", [[-0.12, 0.0], [0.17, -0.012], [0.18, 0.06], [0.14, 0.078], [-0.08, 0.078], [-0.13, 0.055]], 0.046, 0.006);
    p.prof("tan", [[-0.1, 0.02], [-0.04, 0.005], [-0.045, -0.09], [-0.09, -0.095], [-0.1, -0.03], [-0.34, -0.065], [-0.345, 0.05], [-0.12, 0.06]], 0.036, 0.008);
    p.box("metal", 0.036, 0.12, 0.014, 0, -0.008, -0.352);
    p.tube("metal", 0.0135, 0.42, 0, 0.055, 0.385);
    p.tube("metal", 0.0145, 0.34, 0, 0.021, 0.345);
    p.tube("steel", 0.0155, 0.014, 0, 0.021, 0.515);
    p.box("metal", 0.03, 0.05, 0.012, 0, 0.038, 0.48);
    p.tube("steel", 0.0165, 0.03, 0, 0.055, 0.6);
    p.box("metal", 0.012, 0.004, 0.06, 0, -0.045, 0.0);
    p.box("steel", 0.006, 0.022, 0.005, 0, -0.02, -0.008, 0.25);
    p.box("steel", 0.003, 0.02, 0.07, 0.0235, 0.045, 0.06);
    for (let i = 0; i < 9; i++) p.box("metal", 0.02, 0.005, 0.01, 0, 0.084, -0.05 + i * 0.024);
    for (let i = 0; i < 4; i++) p.tube("mark", 0.0095, 0.05, -0.034, 0.012 + i * 0.0001, -0.03 + i * 0.056);
    sp.prof("tan", [[0.25, -0.004], [0.41, 0.0], [0.41, 0.045], [0.25, 0.045]], 0.05, 0.008);
    for (let i = 0; i < 6; i++) sp.box("poly", 0.053, 0.03, 0.007, 0, 0.018, 0.27 + i * 0.024);
    mp.tube("mark", 0.009, 0.055, 0, -0.02, 0.1);
  } else {
    p.prof("poly", [[-0.045, 0.02], [0.1, 0.02], [0.1, 0.002], [0.045, -0.002], [0.02, -0.02], [-0.002, -0.095], [-0.052, -0.09], [-0.035, -0.01]], 0.028, 0.004);
    p.box("poly", 0.012, 0.004, 0.05, 0, -0.03, 0.042);
    p.box("poly", 0.012, 0.028, 0.005, 0, -0.016, 0.068);
    p.box("steel", 0.006, 0.02, 0.005, 0, -0.014, 0.036, 0.25);
    p.tube("steel", 0.007, 0.03, 0, 0.036, 0.13);
    p.box("tan", 0.03, 0.045, 0.026, 0, -0.045, -0.025);
    sp.prof("metal", [[-0.055, 0.02], [0.125, 0.02], [0.128, 0.046], [0.12, 0.054], [-0.05, 0.054], [-0.058, 0.046]], 0.027, 0.004);
    for (let i = 0; i < 6; i++) sp.box("steel", 0.0285, 0.02, 0.003, 0, 0.037, -0.045 + i * 0.008);
    sp.box("metal", 0.006, 0.01, 0.006, -0.008, 0.061, -0.045);
    sp.box("metal", 0.006, 0.01, 0.006, 0.008, 0.061, -0.045);
    sp.box("mark", 0.004, 0.009, 0.005, 0, 0.0605, 0.115);
    mp.prof("metal", [[-0.03, -0.01], [0.008, -0.01], [-0.006, -0.105], [-0.05, -0.1]], 0.018, 0.002);
  }

  const mag = mp.build();
  const slide = sp.build();
  group.add(p.build(), mag, slide);

  if (id === "pica")
    return { group, mag, slide, muzzle: v(0, 0.036, 0.15), eject: v(0.015, 0.05, 0.03), sightY: 0.066,
      grip: v(0, -0.04, -0.02), fore: v(-0.012, -0.055, -0.005), magHand: v(0, -0.12, -0.02) };
  const sightY = id === "tern" ? 0.135 : 0.13;
  if (withOptic) group.add(optic(sightY, id === "tern" ? 0.06 : 0.04));
  if (id === "brack")
    return { group, mag, slide, muzzle: v(0, 0.055, 0.63), eject: v(0.03, 0.05, 0.06), sightY,
      grip: v(0, -0.035, -0.06), fore: v(0, 0.0, 0.33), magHand: v(0, -0.03, 0.09) };
  return { group, mag, slide, muzzle: v(0, 0.055, 0.59), eject: v(0.024, 0.06, 0.07), sightY,
    grip: v(0, -0.04, -0.035), fore: v(0, 0.012, 0.31), magHand: v(0, -0.12, 0.11) };
}

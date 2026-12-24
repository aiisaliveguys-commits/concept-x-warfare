import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { buildGun, type GunModel, type WeaponId } from "./weapons";

const Y = new THREE.Vector3(0, 1, 0);
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3(), v5 = new THREE.Vector3();
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion();
const m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4();

const wpos = (o: THREE.Object3D, out: THREE.Vector3) => out.setFromMatrixPosition(o.matrixWorld);

/** Rotate a bone by a world-space quaternion */
function rotateWorld(bone: THREE.Object3D, q: THREE.Quaternion) {
  bone.getWorldQuaternion(q2).premultiply(q);
  bone.parent!.getWorldQuaternion(q3).invert();
  bone.quaternion.copy(q3.multiply(q2));
  bone.updateMatrixWorld(true);
}

/** Analytic two-bone IK in world space */
function twoBone(a: THREE.Object3D, b: THREE.Object3D, c: THREE.Object3D, target: THREE.Vector3, pole: THREE.Vector3) {
  const A = wpos(a, v1), B = wpos(b, v2), C = wpos(c, v3);
  const l1 = A.distanceTo(B), l2 = B.distanceTo(C);
  const dir = v4.copy(target).sub(A);
  const d = Math.min(dir.length(), (l1 + l2) * 0.998);
  dir.normalize();
  const cos = THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const bend = v5.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
  const elbow = bend.multiplyScalar(l1 * Math.sqrt(1 - cos * cos)).addScaledVector(dir, l1 * cos);
  const cur = B.sub(A).normalize();
  q1.setFromUnitVectors(cur, elbow.normalize());
  rotateWorld(a, q1);
  wpos(b, v2);
  wpos(c, v3).sub(v2).normalize();
  v4.copy(target).sub(v2).normalize();
  q1.setFromUnitVectors(v3, v4);
  rotateWorld(b, q1);
}

const thumbAxis = new THREE.Vector3(0, 0, 1);
const basis = (x: THREE.Vector3, up: THREE.Vector3, out: THREE.Matrix4) => {
  const f = x.clone().normalize();
  const u = up.clone().addScaledVector(f, -up.dot(f)).normalize();
  return out.makeBasis(f, u, f.clone().cross(u));
};

export interface Rig {
  root: THREE.Object3D;
  b: Record<string, THREE.Object3D>;
}
const bone = (r: Rig, n: string) => r.b["mixamorig" + n];

export function makeRig(gltf: GLTF): Rig {
  const root = cloneSkinned(gltf.scene);
  const b: Rig["b"] = {};
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone) b[o.name] = o;
    const m = o as THREE.Mesh;
    if (m.isMesh) m.castShadow = m.receiveShadow = true;
  });
  return { root, b };
}

function orientHand(r: Rig, side: "Left" | "Right", fingers: THREE.Vector3, thumb: THREE.Vector3) {
  const h = bone(r, side + "Hand");
  wpos(h, v1);
  const f = wpos(bone(r, side + "HandMiddle1"), v2).sub(v1).clone();
  const t = wpos(bone(r, side + "HandThumb2"), v3).sub(v1).clone();
  basis(f, t, m1);
  basis(fingers, thumb, m2);
  q1.setFromRotationMatrix(m2.multiply(m1.transpose()));
  rotateWorld(h, q1);
}

function curl(r: Rig, side: "Left" | "Right", amounts: [number, number, number, number], thumb: number) {
  (["Index", "Middle", "Ring", "Pinky"] as const).forEach((f, i) => {
    for (let k = 1; k <= 3; k++) bone(r, `${side}Hand${f}${k}`)?.quaternion.setFromAxisAngle(v1.set(1, 0, 0), amounts[i] * (k === 1 ? 0.85 : 1.1));
  });
  for (let k = 2; k <= 3; k++) bone(r, `${side}HandThumb${k}`)?.quaternion.setFromAxisAngle(thumbAxis, (side === "Left" ? 1 : -1) * thumb);
}

/** Put both hands on a gun. `left` overrides the support hand position (gun space). */
export function holdGun(r: Rig, gun: GunModel, pistol: boolean, left?: THREE.Vector3) {
  const g = gun.group;
  g.updateWorldMatrix(true, true);
  g.getWorldQuaternion(q1);
  const dir = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyQuaternion(g.getWorldQuaternion(new THREE.Quaternion()));
  // the wrist sits behind and beside the palm
  const rt = g.localToWorld(gun.grip.clone().add(new THREE.Vector3(0.022, -0.004, 0.088)));
  twoBone(bone(r, "RightArm"), bone(r, "RightForeArm"), bone(r, "RightHand"), rt, dir(0.75, -1, 0.35));
  orientHand(r, "Right", dir(-0.2, -0.12, -1), dir(-0.35, 1, 0));
  curl(r, "Right", [0.45, 1.15, 1.2, 1.2], 0.35);
  const lp = (left ?? gun.fore).clone().add(pistol ? new THREE.Vector3(-0.035, -0.015, 0.07) : new THREE.Vector3(-0.016, -0.058, 0.06));
  const lt = g.localToWorld(lp);
  twoBone(bone(r, "LeftArm"), bone(r, "LeftForeArm"), bone(r, "LeftHand"), lt, dir(-0.3, -1, 0.15));
  if (pistol) orientHand(r, "Left", dir(0.5, -0.1, -1), dir(0.3, 1, -0.2));
  else orientHand(r, "Left", dir(0.45, 0.25, -1), dir(-1, 0.5, 0));
  curl(r, "Left", pistol ? [1, 1, 1, 1] : [0.75, 0.8, 0.85, 0.9], 0.2);
}

/** First-person arms: the real soldier mesh, trimmed to triangles driven by arm bones */
export function makeArms(gltf: GLTF): Rig {
  const rig = makeRig(gltf);
  const drop: THREE.Object3D[] = [];
  rig.root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    if (/visor/i.test(m.name)) return void drop.push(m);
    const keep = m.skeleton.bones.map((b) => /(ForeArm|Hand|Left?Arm$|RightArm$)/.test(b.name));
    const g = m.geometry.clone();
    const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    const ok = (i: number) => {
      let w = 0;
      for (let k = 0; k < 4; k++) if (keep[si.getComponent(i, k)]) w += sw.getComponent(i, k);
      return w > 0.6;
    };
    const idx: number[] = [];
    const src = g.index!;
    for (let i = 0; i < src.count; i += 3) {
      const a = src.getX(i), b = src.getX(i + 1), c = src.getX(i + 2);
      if (ok(a) && ok(b) && ok(c)) idx.push(a, b, c);
    }
    g.setIndex(idx);
    m.geometry = g;
    m.frustumCulled = false;
    m.castShadow = false;
    m.receiveShadow = false;
    const mat = (m.material as THREE.MeshStandardMaterial).clone();
    mat.color.set(0x9fb0ac);
    mat.roughness = 0.85;
    mat.metalness = 0;
    m.material = mat;
  });
  drop.forEach((d) => d.removeFromParent());
  return rig;
}

export type Team = "ally" | "enemy";
export type Kind = "rifle" | "rush" | "heavy";

const matCache = new Map<string, THREE.Material>();
function tinted(src: THREE.Material, key: string, color: number) {
  const k = src.name + key;
  if (!matCache.has(k)) {
    const m = (src as THREE.MeshStandardMaterial).clone();
    m.color.set(color);
    m.metalness = Math.min(m.metalness, 0.2);
    m.roughness = Math.max(m.roughness, 0.6);
    matCache.set(k, m);
  }
  return matCache.get(k)!;
}
const kit = {
  ally: new THREE.MeshStandardMaterial({ color: 0x2f7f7a, roughness: 0.8 }),
  enemy: new THREE.MeshStandardMaterial({ color: 0xb5482f, roughness: 0.8 }),
  pack: new THREE.MeshStandardMaterial({ color: 0x4b4a40, roughness: 0.95 }),
};
const packGeo = new THREE.BoxGeometry(0.3, 0.36, 0.15, 2, 2, 2);
const rollGeo = new THREE.CapsuleGeometry(0.055, 0.24, 4, 10).rotateZ(Math.PI / 2);
const bandGeo = new THREE.CylinderGeometry(0.068, 0.064, 0.075, 14, 1, true);

/** Visual body of one combatant, posed procedurally on top of its locomotion clips */
export class Body {
  group = new THREE.Group();
  rig: Rig;
  gun: GunModel;
  yaw = 0;
  aimYaw = 0;
  aimPitch = 0;
  crouch = 0;
  ready = 0;
  recoil = 0;
  deadT = -1;
  private fallDir = 1;
  private fallTwist = 0;
  private mixer: THREE.AnimationMixer;
  private act: Record<string, THREE.AnimationAction> = {};
  private w = { Idle: 1, Walk: 0, Run: 0 } as Record<string, number>;
  private pistol: boolean;
  private rand = Math.random() * 10;
  private feet = [new THREE.Vector3(), new THREE.Vector3()];

  constructor(gltf: GLTF, team: Team, kind: Kind, weapon: WeaponId) {
    this.rig = makeRig(gltf);
    this.pistol = weapon === "pica";
    const col = team === "ally" ? 0xa9c4bb : kind === "heavy" ? 0x8a7466 : kind === "rush" ? 0xd8b48c : 0xc09a80;
    this.rig.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.material = tinted(m.material as THREE.Material, team + kind, col);
    });
    this.group.add(this.rig.root);
    if (kind === "heavy") this.rig.root.scale.multiplyScalar(1.09);
    this.group.updateMatrixWorld(true);
    const attach = (n: string, mesh: THREE.Mesh, p: [number, number, number], alongTo?: string) => {
      const b = bone(this.rig, n);
      mesh.castShadow = true;
      if (alongTo) {
        const a = wpos(b, new THREE.Vector3()), c = wpos(bone(this.rig, alongTo), new THREE.Vector3());
        mesh.position.copy(a).lerp(c, 0.5);
        mesh.quaternion.setFromUnitVectors(Y, c.sub(a).normalize());
      } else mesh.position.copy(wpos(b, new THREE.Vector3())).add(new THREE.Vector3(...p));
      this.group.add(mesh);
      mesh.updateMatrixWorld(true);
      b.attach(mesh);
    };
    attach("LeftArm", new THREE.Mesh(bandGeo, kit[team]), [0, 0, 0], "LeftForeArm");
    attach("RightArm", new THREE.Mesh(bandGeo, kit[team]), [0, 0, 0], "RightForeArm");
    attach("Spine2", new THREE.Mesh(packGeo, kit.pack), [0, 0.02, 0.21]);
    attach("Spine2", new THREE.Mesh(rollGeo, kit[team]), [0, 0.23, 0.2]);

    this.gun = buildGun(weapon, weapon !== "pica");
    this.group.add(this.gun.group);
    this.mixer = new THREE.AnimationMixer(this.rig.root);
    for (const n of ["Idle", "Walk", "Run"]) {
      const c = gltf.animations.find((a) => a.name === n)!;
      const a = this.mixer.clipAction(c);
      a.play();
      a.setEffectiveWeight(n === "Idle" ? 1 : 0);
      a.time = Math.random() * c.duration;
      this.act[n] = a;
    }
  }
  setGun(id: WeaponId) {
    this.group.remove(this.gun.group);
    this.gun = buildGun(id, id !== "pica");
    this.pistol = id === "pica";
    this.group.add(this.gun.group);
  }
  die(fromYaw: number) {
    if (this.deadT >= 0) return;
    this.deadT = 0;
    this.fallDir = Math.cos(fromYaw - this.yaw) > 0 ? 1 : -1;
    this.fallTwist = (Math.random() - 0.5) * 1.1;
  }
  revive() {
    this.deadT = -1;
    this.group.rotation.set(0, this.yaw, 0);
  }
  muzzle(out: THREE.Vector3) {
    return this.gun.group.localToWorld(out.copy(this.gun.muzzle));
  }

  /** speed is signed: negative plays the stride in reverse */
  update(dt: number, pos: THREE.Vector3, speed: number) {
    const dead = this.deadT >= 0;
    const s = dead ? 0 : Math.abs(speed);
    const run = THREE.MathUtils.smoothstep(s, 2, 3.6);
    const want: Record<string, number> = { Idle: s < 0.25 ? 1 : 0, Walk: s < 0.25 ? 0 : 1 - run, Run: s < 0.25 ? 0 : run };
    for (const n in want) {
      this.w[n] += (want[n] - this.w[n]) * Math.min(1, dt * 9);
      this.act[n].setEffectiveWeight(this.w[n]);
    }
    const sg = speed < 0 ? -1 : 1;
    this.act.Walk.timeScale = sg * THREE.MathUtils.clamp(s / 1.6, 0.6, 1.8);
    this.act.Run.timeScale = sg * THREE.MathUtils.clamp(s / 4.6, 0.7, 1.35);
    this.mixer.update(dead ? 0 : dt);
    this.recoil *= Math.exp(-dt * 16);

    const g = this.group;
    g.position.copy(pos);
    g.rotation.set(0, this.yaw, 0);
    let slump = 0;
    if (dead) {
      this.deadT += dt;
      const t = Math.min(1, this.deadT / 0.75);
      const e = t * t * (3 - 2 * t);
      slump = Math.sin(Math.min(1, t * 1.15) * Math.PI) * 0.8;
      g.rotation.order = "YXZ";
      g.rotation.set(this.fallDir * e * 1.5, this.yaw + e * this.fallTwist, 0);
      g.position.y += 0.13 * e + (t >= 1 ? 0 : Math.sin(t * Math.PI) * 0.04);
    }
    g.updateMatrixWorld(true);

    const fwd = v1.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).clone();
    // crouch: plant the feet, lower the hips, solve the legs
    const drop = dead ? slump * 0.4 : this.crouch * 0.46;
    if (drop > 0.01) {
      const sides = ["Left", "Right"];
      sides.forEach((n, i) => wpos(bone(this.rig, n + "Foot"), this.feet[i]));
      if (!dead && s < 0.25) {
        this.feet[0].addScaledVector(fwd, 0.2 * this.crouch);
        this.feet[1].addScaledVector(fwd, -0.24 * this.crouch);
      }
      const hips = bone(this.rig, "Hips");
      hips.position.z -= drop * 100;
      hips.updateMatrixWorld(true);
      const pole = fwd.clone().applyAxisAngle(Y, 0.1);
      if (dead) pole.set(0, 1, 0).addScaledVector(fwd, 0.4);
      sides.forEach((n, i) => twoBone(bone(this.rig, n + "UpLeg"), bone(this.rig, n + "Leg"), bone(this.rig, n + "Foot"), this.feet[i], pole));
      if (!dead) {
        const right = v1.crossVectors(fwd, Y).clone();
        rotateWorld(bone(this.rig, "Spine"), new THREE.Quaternion().setFromAxisAngle(right, -0.28 * this.crouch));
      }
    }

    // aim: twist the spine towards the target
    const aimW = dead ? 0 : this.ready;
    let dy = Math.atan2(Math.sin(this.aimYaw - this.yaw), Math.cos(this.aimYaw - this.yaw));
    dy = THREE.MathUtils.clamp(dy, -1.25, 1.25) * aimW;
    if (Math.abs(dy) > 0.01) {
      const q = new THREE.Quaternion().setFromAxisAngle(Y, dy * 0.5);
      rotateWorld(bone(this.rig, "Spine"), q);
      rotateWorld(bone(this.rig, "Spine2"), q);
    }
    const chest = wpos(bone(this.rig, "Spine2"), new THREE.Vector3());
    const gy = this.yaw + dy + (1 - aimW) * 0.55;
    const gp = dead ? -0.5 : this.aimPitch * aimW - (1 - aimW) * 0.55 + this.recoil * 0.12;
    const gun = this.gun.group;
    const qw = new THREE.Quaternion().setFromEuler(new THREE.Euler(gp, gy, 0, "YXZ"));
    const off = this.pistol ? new THREE.Vector3(0.04, 0.2, -0.46) : new THREE.Vector3(0.1, 0.13 - (1 - aimW) * 0.08, -0.32 + (1 - aimW) * 0.05);
    off.z += this.recoil * 0.04;
    off.y += Math.sin(this.rand + performance.now() * 0.002) * 0.004;
    const gw = chest.add(off.applyQuaternion(qw));
    g.getWorldQuaternion(q1).invert();
    if (dead) {
      if (this.deadT < 0.1) { gun.position.copy(g.worldToLocal(gw)); gun.quaternion.copy(q1.multiply(qw)); }
      return;
    }
    gun.position.copy(g.worldToLocal(gw));
    gun.quaternion.copy(q1.multiply(qw));
    // head follows the sights
    if (aimW > 0.1) {
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(qw);
      rotateWorld(bone(this.rig, "Head"), new THREE.Quaternion().setFromAxisAngle(right, this.aimPitch * 0.6 * aimW - 0.08));
    }
    holdGun(this.rig, this.gun, this.pistol);
  }
}

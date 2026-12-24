import * as THREE from "three";
import { Body, type Kind, type Team } from "./soldier";
import type { Cover, World } from "./world";
import type { WeaponId } from "./weapons";

/** Anything that can be seen, shot at and killed. */
export interface Combatant {
  team: Team;
  name: string;
  pos: THREE.Vector3;
  hp: number;
  alive: boolean;
  /** 0 standing, 1 crouched */
  crouch: number;
  isPlayer: boolean;
}
export const eye = (c: Combatant, out: THREE.Vector3) => out.set(c.pos.x, c.pos.y + 1.62 - c.crouch * 0.52, c.pos.z);
export const chest = (c: Combatant, out: THREE.Vector3) => out.set(c.pos.x, c.pos.y + 1.22 - c.crouch * 0.46, c.pos.z);

export interface Battle {
  world: World;
  time: number;
  foesOf(t: Team): Combatant[];
  fire(s: Soldier, target: THREE.Vector3, spread: number): void;
  throwGrenade(s: Soldier, target: THREE.Vector3): boolean;
  /** where this soldier's side wants to be, and how loosely */
  goal(s: Soldier): { x: number; z: number; r: number };
  say(s: Soldier, kind: "contact" | "reload" | "grenade" | "kill" | "down"): void;
}

type Mode = "move" | "hide" | "peek" | "hold";
const KINDS: Record<Kind, { hp: number; speed: number; burst: [number, number]; gap: number; pause: [number, number]; mag: number; gun: WeaponId; range: number }> = {
  rifle: { hp: 100, speed: 4.2, burst: [3, 6], gap: 0.1, pause: [0.5, 1.1], mag: 30, gun: "tern", range: 60 },
  rush: { hp: 85, speed: 5.1, burst: [1, 2], gap: 0.6, pause: [0.5, 0.9], mag: 8, gun: "brack", range: 16 },
  heavy: { hp: 230, speed: 2.7, burst: [9, 16], gap: 0.085, pause: [0.7, 1.4], mag: 80, gun: "tern", range: 60 },
};
const a = new THREE.Vector3(), b = new THREE.Vector3();
const rnd = (x: number, y: number) => x + Math.random() * (y - x);

/**
 * Squad AI: perceive -> decide -> act.
 * Soldiers remember where threats were last seen, reserve cover that breaks line of
 * sight, alternate hiding with peeking, get pinned by near misses, flank through the
 * service lanes and flush out stationary targets with grenades.
 */
export class Soldier implements Combatant {
  pos = new THREE.Vector3();
  hp: number;
  maxHp: number;
  alive = true;
  crouch = 0;
  isPlayer = false;
  body: Body;
  target: Combatant | null = null;
  lastSeen = new THREE.Vector3();
  seenAt = -99;
  visible = false;
  suppress = 0;
  flank = false;
  spotted = -99;
  removeAt = 0;
  downUntil = 0;
  mode: Mode = "move";
  private aware = 0;
  private path: THREE.Vector2[] = [];
  private cover: Cover | null = null;
  private modeUntil = 0;
  private thinkAt = Math.random() * 0.3;
  private burst = 0;
  private nextShot = 0;
  private ammo: number;
  private reloadUntil = 0;
  private stationary = 0;
  private wantCrouch = 0;
  private speed = 0;
  private stuck = 0;
  private strafe = 0;
  readonly k: (typeof KINDS)[Kind];

  constructor(gltf: ConstructorParameters<typeof Body>[0], public team: Team, public kind: Kind, public name: string) {
    this.k = KINDS[kind];
    this.hp = this.maxHp = team === "ally" ? 160 : this.k.hp;
    this.ammo = this.k.mag;
    this.body = new Body(gltf, team, kind, this.k.gun);
  }
  place(x: number, z: number, yaw: number) {
    this.pos.set(x, 0, z);
    this.body.yaw = this.body.aimYaw = yaw;
  }
  releaseCover() {
    if (this.cover) this.cover.taken--;
    this.cover = null;
  }
  alert(from: THREE.Vector3, time: number) {
    if (time - this.seenAt > 1.5) {
      this.lastSeen.copy(from);
      this.seenAt = time;
    }
    this.aware = 1;
  }

  update(dt: number, B: Battle) {
    if (!this.alive) {
      this.body.update(dt, this.pos, 0);
      return;
    }
    this.suppress = Math.max(0, this.suppress - dt * 0.45);
    if (B.time > this.thinkAt) {
      this.thinkAt = B.time + rnd(0.14, 0.24);
      this.perceive(B);
      this.decide(B);
    }
    this.act(dt, B);
  }

  private perceive(B: Battle) {
    let best: Combatant | null = null;
    let score = Infinity;
    eye(this, a);
    for (const f of B.foesOf(this.team)) {
      if (!f.alive) continue;
      const d = f.pos.distanceTo(this.pos);
      if (d > 75) continue;
      const bearing = Math.atan2(-(f.pos.x - this.pos.x), -(f.pos.z - this.pos.z));
      const off = Math.abs(Math.atan2(Math.sin(bearing - this.body.aimYaw), Math.cos(bearing - this.body.aimYaw)));
      if (off > 1.3 && this.aware < 0.5 && d > 5) continue;
      if (!B.world.clear(a, eye(f, b)) && !B.world.clear(a, chest(f, b))) continue;
      const s = d * (f === this.target ? 0.75 : 1) + (f.isPlayer ? 3 : 0);
      if (s < score) { score = s; best = f; }
    }
    if (best) {
      const first = B.time - this.seenAt > 8;
      this.aware = Math.min(1, this.aware + 0.2 * (1.5 - Math.min(1, best.pos.distanceTo(this.pos) / 70)));
      if (this.target !== best) this.nextShot = Math.max(this.nextShot, B.time + rnd(0.2, 0.5));
      this.stationary = this.lastSeen.distanceTo(best.pos) < 1.2 ? this.stationary + 0.2 : 0;
      this.target = best;
      this.lastSeen.copy(best.pos);
      this.seenAt = B.time;
      if (first) B.say(this, "contact");
    } else if (B.time - this.seenAt > 12) {
      this.target = null;
      this.aware = Math.max(0, this.aware - 0.05);
    }
    this.visible = !!best && this.aware > 0.45;
  }

  private threat() {
    return this.target || this.seenAt > 0 ? this.lastSeen : null;
  }
  private pickCover(B: Battle, goal: { x: number; z: number; r: number }) {
    const th = this.threat();
    let best: Cover | null = null;
    let score = Infinity;
    for (const c of B.world.covers) {
      if (c.taken > 0 && c !== this.cover) continue;
      const dg = Math.hypot(c.x - goal.x, c.z - goal.z);
      if (dg > goal.r + 6) continue;
      let s = Math.hypot(c.x - this.pos.x, c.z - this.pos.z) * 0.7 + Math.max(0, dg - goal.r * 0.5) * 1.6 + Math.random() * 4;
      if (th) {
        const dx = th.x - c.x, dz = th.z - c.z;
        const d = Math.hypot(dx, dz) || 1;
        const face = (dx * c.nx + dz * c.nz) / d;
        if (face < 0.35) continue;
        s += (1 - face) * 8;
        const ideal = this.kind === "rush" ? 7 : 20;
        if (d < 5) s += 25;
        s += Math.abs(d - ideal) * (this.kind === "rush" ? 0.7 : 0.25);
        if (this.flank) s -= Math.min(10, Math.abs(c.x - th.x)) * 1.1;
      }
      if (c === this.cover) s += this.stationary > 5 ? 12 : 2;
      if (s < score) { score = s; best = c; }
    }
    return best;
  }
  private go(B: Battle, x: number, z: number) {
    this.path = B.world.path(this.pos.x, this.pos.z, x, z, this.flank);
    this.mode = "move";
    this.stuck = 0;
  }
  private relocate(B: Battle) {
    const g = B.goal(this);
    const c = this.pickCover(B, g);
    this.releaseCover();
    if (c) {
      this.cover = c;
      c.taken++;
      this.go(B, c.x, c.z);
    } else {
      const ang = Math.random() * 7, q = Math.random() * g.r * 0.6;
      const [x, z] = B.world.snap(g.x + Math.cos(ang) * q, g.z + Math.sin(ang) * q);
      this.go(B, x, z);
    }
    this.modeUntil = B.time + rnd(6, 11);
  }

  private decide(B: Battle) {
    const t = B.time;
    const g = B.goal(this);
    const far = Math.hypot(this.pos.x - g.x, this.pos.z - g.z) > g.r + 7;
    if (this.mode === "move") {
      if (!this.path.length) {
        if (this.cover && Math.hypot(this.cover.x - this.pos.x, this.cover.z - this.pos.z) < 1.4) {
          this.mode = "hide";
          this.modeUntil = t + rnd(0.3, 0.9);
        } else {
          this.mode = "hold";
          this.modeUntil = t + rnd(1.2, 2.6);
        }
      }
      return;
    }
    if (far) return this.relocate(B);

    // flush a dug-in target
    if (this.visible && this.target && this.stationary > 3.5) {
      const d = this.target.pos.distanceTo(this.pos);
      if (d > 9 && d < 30 && Math.random() < 0.09 && B.throwGrenade(this, this.target.pos)) B.say(this, "grenade");
    }
    // cover no longer protects: a foe has the angle
    if (this.cover && this.visible && this.mode === "hide") {
      const dx = this.lastSeen.x - this.cover.x, dz = this.lastSeen.z - this.cover.z;
      const d = Math.hypot(dx, dz) || 1;
      if ((dx * this.cover.nx + dz * this.cover.nz) / d < 0.1) return this.relocate(B);
    }
    if (t < this.modeUntil) return;
    switch (this.mode) {
      case "hide":
        if (this.suppress > 0.75) { this.modeUntil = t + rnd(0.4, 0.9); break; }
        if (t < this.reloadUntil) { this.modeUntil = this.reloadUntil; break; }
        this.mode = "peek";
        this.strafe = 0;
        this.modeUntil = t + rnd(1.8, 3.6);
        break;
      case "peek":
        // push on if nothing is in sight, otherwise duck back
        if (!this.visible && Math.random() < 0.4) return this.relocate(B);
        this.mode = "hide";
        this.modeUntil = t + rnd(0.8, 1.9) + this.suppress;
        break;
      default:
        this.relocate(B);
    }
  }

  private act(dt: number, B: Battle) {
    const t = B.time;
    const engaged = this.visible && !!this.target;
    let vx = 0, vz = 0, want = 0;
    if (this.mode === "move" && this.path.length) {
      const n = this.path[0];
      const dx = n.x - this.pos.x, dz = n.y - this.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < (this.path.length > 1 ? 0.6 : 0.3)) this.path.shift();
      else {
        const slow = engaged && this.target!.pos.distanceTo(this.pos) < this.k.range && this.kind !== "rush";
        want = this.k.speed * (slow ? 0.52 : 1);
        vx = dx / d; vz = dz / d;
      }
      this.wantCrouch = 0;
    } else if (this.mode === "hide") {
      this.wantCrouch = this.cover?.high ? 0.35 : 1;
    } else if (this.mode === "peek") {
      this.wantCrouch = this.cover?.high ? 0 : 0.12;
      // step out from tall cover until the threat is in view
      if (this.cover?.high && !engaged && this.strafe < 1.1) {
        const th = this.threat();
        if (th) {
          const sx = -this.cover.nz, sz = this.cover.nx;
          const s = Math.sign((th.x - this.pos.x) * sx + (th.z - this.pos.z) * sz) || 1;
          vx = sx * s; vz = sz * s; want = 1.5;
          this.strafe += dt * 1.5;
        }
      }
    } else this.wantCrouch = this.suppress > 0.5 ? 1 : 0;

    this.crouch += (this.wantCrouch - this.crouch) * Math.min(1, dt * 7);
    this.speed += (want - this.speed) * Math.min(1, dt * 7);
    const ox = this.pos.x, oz = this.pos.z;
    if (this.speed > 0.05 && want > 0) {
      this.pos.x += vx * this.speed * dt;
      this.pos.z += vz * this.speed * dt;
    }
    B.world.collide(this.pos, 0.34, 1.7);
    this.pos.y = 0;
    const moved = Math.hypot(this.pos.x - ox, this.pos.z - oz) / Math.max(dt, 1e-4);
    if (this.mode === "move" && want > 0 && moved < want * 0.25) {
      this.stuck += dt;
      if (this.stuck > 1) this.relocate(B);
    } else this.stuck = 0;

    // facing
    const body = this.body;
    const th = this.threat();
    const fresh = th && t - this.seenAt < 6;
    let aim = body.yaw, pitch = 0;
    if (fresh) {
      const hy = engaged ? chest(this.target!, b).y : 1.2;
      const dx = th.x - this.pos.x, dz = th.z - this.pos.z;
      aim = Math.atan2(-dx, -dz);
      pitch = Math.atan2(hy - (this.pos.y + 1.42 - this.crouch * 0.46), Math.hypot(dx, dz));
    } else if (want > 0.2) aim = Math.atan2(-vx, -vz);
    const turn = (from: number, to: number, r: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * Math.min(1, dt * r);
    body.aimYaw = turn(body.aimYaw, aim, 9);
    body.aimPitch += (pitch - body.aimPitch) * Math.min(1, dt * 9);
    let face = aim;
    let sign = 1;
    if (want > 0.2) {
      face = Math.atan2(-vx, -vz);
      if (fresh && Math.abs(Math.atan2(Math.sin(aim - face), Math.cos(aim - face))) > 1.75) { face += Math.PI; sign = -1; }
    }
    body.yaw = turn(body.yaw, face, 8);
    const canAim = fresh && !(this.speed > this.k.speed * 0.8) && this.mode !== "hide" && t > this.reloadUntil;
    body.ready += ((canAim ? 1 : fresh ? 0.35 : 0) - body.ready) * Math.min(1, dt * 8);
    body.crouch = this.crouch;
    body.update(dt, this.pos, this.speed * sign * (want > 0 ? 1 : 0));

    // trigger discipline
    if (this.ammo <= 0 && t > this.reloadUntil) {
      this.reloadUntil = t + (this.kind === "heavy" ? 3.6 : 2.3);
      this.ammo = this.k.mag;
      this.burst = 0;
      B.say(this, "reload");
      if (this.mode === "peek") { this.mode = "hide"; this.modeUntil = this.reloadUntil; }
    }
    const suppressive = !engaged && this.kind === "heavy" && !!this.target && t - this.seenAt < 3;
    if ((engaged || suppressive) && canAim && body.ready > 0.8 && t > this.nextShot && t > this.reloadUntil) {
      const d = this.lastSeen.distanceTo(this.pos);
      if (d > this.k.range) return;
      if (this.burst <= 0) this.burst = Math.round(rnd(...this.k.burst));
      this.burst--;
      this.ammo--;
      this.nextShot = t + (this.burst > 0 ? this.k.gap * rnd(0.9, 1.15) : rnd(...this.k.pause) * (1 + d / 60));
      const spread = (this.speed > 1 ? 0.05 : 0.022) + this.suppress * 0.03;
      if (this.target && engaged) chest(this.target, a);
      else a.copy(this.lastSeen).setY(1.2);
      body.recoil = 1;
      B.fire(this, a.clone(), spread);
    }
  }
}

import * as THREE from "three";
import type { Combatant, Soldier } from "./ai";
import type { World } from "./world";

export interface OverlayState {
  hit: number;
  hitHead: boolean;
  hitKill: boolean;
  dmg: { x: number; z: number; t: number }[];
  sweep: number;
}
interface Frame {
  w: number; h: number; cam: THREE.PerspectiveCamera; phase: string; yaw: number; me: Combatant; soldiers: Soldier[]; world: World;
  time: number; spread: number; ads: number; fov: number; objective: { x: number; z: number; r: number }; stage: number;
  grenades: THREE.Vector3[]; crates: number[][]; contested: boolean;
}
export const INK = { bone: "#f1e9d8", ally: "#7fd6c8", foe: "#ff7a55", gold: "#ffc36b" };
const v = new THREE.Vector3();
let map: HTMLCanvasElement | null = null;
const S = 5; // minimap pixels per metre

function mapImage(world: World) {
  if (map) return map;
  map = document.createElement("canvas");
  map.width = 100 * S;
  map.height = 180 * S;
  const g = map.getContext("2d")!;
  g.translate(50 * S, 90 * S);
  g.scale(S, S);
  g.fillStyle = "rgba(241,233,216,.10)";
  g.fillRect(-50, -90, 100, 180);
  for (const b of world.boxes) {
    if (b.x1 - b.x0 > 80 || b.z1 - b.z0 > 100) continue;
    const big = b.y1 > 4;
    g.fillStyle = big ? "rgba(18,26,30,.82)" : "rgba(241,233,216,.4)";
    g.fillRect(b.x0, b.z0, b.x1 - b.x0, b.z1 - b.z0);
    if (big) { g.strokeStyle = "rgba(241,233,216,.28)"; g.lineWidth = 0.25; g.strokeRect(b.x0, b.z0, b.x1 - b.x0, b.z1 - b.z0); }
  }
  return map;
}

function project(f: Frame, x: number, y: number, z: number) {
  v.set(x, y, z).project(f.cam);
  const behind = v.z > 1;
  let px = (v.x * 0.5 + 0.5) * f.w, py = (-v.y * 0.5 + 0.5) * f.h;
  if (behind) { px = f.w - px; py = f.h * 0.8; }
  return { x: px, y: py, on: !behind && px > 0 && px < f.w && py > 0 && py < f.h, behind };
}

export function drawOverlay(g: CanvasRenderingContext2D, o: OverlayState, f: Frame) {
  g.clearRect(0, 0, f.w, f.h);
  if (f.phase !== "play" && f.phase !== "orbit") return;
  const cx = f.w / 2, cy = f.h / 2;
  const text = (t: string, x: number, y: number, size: number, c: string, align: CanvasTextAlign = "center", weight = 600) => {
    g.font = `${weight} ${size}px "Saira Condensed", sans-serif`;
    g.textAlign = align;
    g.textBaseline = "middle";
    g.shadowColor = "rgba(0,0,0,.7)";
    g.shadowBlur = 4;
    g.fillStyle = c;
    g.fillText(t, x, y);
    g.shadowBlur = 0;
  };

  // teammates and marked hostiles
  for (const s of f.soldiers) {
    if (!s.alive) continue;
    const d = s.pos.distanceTo(f.me.pos);
    if (s.team === "ally") {
      const p = project(f, s.pos.x, 2.12 - s.crouch * 0.5, s.pos.z);
      if (p.on && d < 28) {
        g.globalAlpha = 0.9;
        text(s.name, p.x, p.y - 8, 14, INK.ally);
        g.fillStyle = INK.ally;
        g.beginPath();
        g.moveTo(p.x - 4, p.y); g.lineTo(p.x + 4, p.y); g.lineTo(p.x, p.y + 5);
        g.fill();
        g.globalAlpha = 1;
      }
    } else if (o.sweep > 0) {
      const p = project(f, s.pos.x, 1.1, s.pos.z);
      if (p.on) {
        const r = Math.max(5, 260 / Math.max(6, d));
        g.strokeStyle = INK.foe;
        g.lineWidth = 1.5;
        g.globalAlpha = 0.85;
        g.strokeRect(p.x - r / 2, p.y - r, r, r * 2);
        g.globalAlpha = 1;
      }
    }
  }

  // objective marker, pinned to the screen edge when out of view
  const ob = f.objective;
  const od = Math.hypot(ob.x - f.me.pos.x, ob.z - f.me.pos.z);
  if (od > ob.r) {
    const p = project(f, ob.x, 3.4, ob.z);
    const x = THREE.MathUtils.clamp(p.x, 60, f.w - 60), y = THREE.MathUtils.clamp(p.y, f.h * 0.17, f.h - 190);
    g.save();
    g.translate(x, y);
    g.rotate(Math.PI / 4);
    g.fillStyle = "rgba(16,22,25,.7)";
    g.strokeStyle = INK.gold;
    g.lineWidth = 2;
    g.fillRect(-10, -10, 20, 20);
    g.strokeRect(-10, -10, 20, 20);
    g.restore();
    text(String(f.stage + 1), x, y + 1, 15, INK.gold, "center", 700);
    text(`${Math.round(od)} m`, x, y + 25, 14, INK.bone);
  }

  // grenade warning
  for (const p of f.grenades) {
    const d = p.distanceTo(f.me.pos);
    if (d > 11) continue;
    const s = project(f, p.x, p.y + 0.3, p.z);
    const x = THREE.MathUtils.clamp(s.x, 80, f.w - 80), y = THREE.MathUtils.clamp(s.y, 90, f.h - 150);
    const k = 1 + Math.sin(f.time * 18) * 0.12;
    g.strokeStyle = INK.foe;
    g.lineWidth = 3;
    g.beginPath();
    g.arc(x, y, 15 * k, 0, 7);
    g.stroke();
    text("FRAG", x, y + 30, 15, INK.foe, "center", 700);
    g.fillStyle = INK.foe;
    g.beginPath();
    g.arc(x, y, 5, 0, 7);
    g.fill();
  }
  if (f.phase === "orbit") return;

  // crosshair: four ticks that open with spread
  const px = f.h / 2 / Math.tan(THREE.MathUtils.degToRad(f.fov / 2));
  if (f.spread >= 0 && f.ads < 0.7) {
    const gap = 3 + f.spread * px;
    g.globalAlpha = 1 - f.ads / 0.7;
    for (const [c, w] of [["rgba(0,0,0,.45)", 4], [INK.bone, 2]] as const) {
      g.strokeStyle = c;
      g.lineWidth = w;
      g.beginPath();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1]]) { g.moveTo(cx + dx * gap, cy + dy * gap); g.lineTo(cx + dx * (gap + 9), cy + dy * (gap + 9)); }
      g.stroke();
    }
    g.fillStyle = INK.bone;
    g.fillRect(cx - 1, cy - 1, 2, 2);
    g.globalAlpha = 1;
  }
  // hit confirmation
  if (o.hit > 0) {
    const r = 8 + (1 - o.hit) * 5;
    const l = o.hitKill ? 13 : 8;
    g.globalAlpha = Math.min(1, o.hit * 1.6);
    g.strokeStyle = o.hitKill ? INK.foe : o.hitHead ? INK.gold : "#fff";
    g.lineWidth = o.hitKill ? 3 : 2;
    g.beginPath();
    for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { g.moveTo(cx + a * r, cy + b * r); g.lineTo(cx + a * (r + l), cy + b * (r + l)); }
    g.stroke();
    g.globalAlpha = 1;
  }
  // direction of incoming fire
  for (const d of o.dmg) {
    const a = Math.atan2(d.x - f.me.pos.x, -(d.z - f.me.pos.z)) + f.yaw - Math.PI / 2;
    const R = Math.min(f.h * 0.24, 190);
    g.globalAlpha = Math.min(1, d.t * 1.4);
    g.strokeStyle = INK.foe;
    g.lineWidth = 7;
    g.beginPath();
    g.arc(cx, cy, R, a - 0.22, a + 0.22);
    g.stroke();
    g.globalAlpha = 1;
  }

  // compass
  const small = f.w < 760;
  const W = small ? 200 : 380;
  const top = 26;
  const deg = ((-f.yaw * 180) / Math.PI + 3600) % 360;
  const mark = (b: number) => {
    const q = ((b - deg + 540) % 360) - 180;
    return Math.abs(q) < 60 ? cx + (q / 60) * (W / 2) : null;
  };
  for (let b = 0; b < 360; b += 15) {
    const x = mark(b);
    if (x === null) continue;
    g.globalAlpha = 1 - Math.pow(Math.abs(x - cx) / (W / 2), 2);
    const name = ({ 0: "N", 45: "NE", 90: "E", 135: "SE", 180: "S", 225: "SW", 270: "W", 315: "NW" } as Record<number, string>)[b];
    if (name) text(name, x, top, name.length === 1 ? 18 : 14, INK.bone, "center", 700);
    else { g.fillStyle = INK.bone; g.fillRect(x - 0.75, top - 4, 1.5, 8); }
  }
  g.globalAlpha = 1;
  const om = mark((Math.atan2(ob.x - f.me.pos.x, -(ob.z - f.me.pos.z)) * 180) / Math.PI + 360);
  if (om !== null) {
    g.save();
    g.translate(om, top + 19);
    g.rotate(Math.PI / 4);
    g.fillStyle = INK.gold;
    g.fillRect(-4, -4, 8, 8);
    g.restore();
  }

  // minimap: rotates with the player
  const R = small ? 52 : 82;
  const mx = 24 + R, my = 24 + R;
  const zoom = small ? 1.7 : 2.5;
  g.save();
  g.beginPath();
  g.arc(mx, my, R, 0, 7);
  g.fillStyle = "rgba(16,22,25,.58)";
  g.fill();
  g.clip();
  g.translate(mx, my);
  g.rotate(f.yaw);
  g.scale(zoom, zoom);
  g.translate(-f.me.pos.x, -f.me.pos.z);
  g.drawImage(mapImage(f.world), -50, -90, 100, 180);
  g.strokeStyle = INK.gold;
  g.lineWidth = 0.7;
  g.beginPath();
  g.arc(ob.x, ob.z, ob.r, 0, 7);
  g.stroke();
  g.fillStyle = INK.bone;
  for (const [x, z] of f.crates) g.fillRect(x - 0.8, z - 0.8, 1.6, 1.6);
  for (const s of f.soldiers) {
    if (!s.alive) continue;
    const seen = s.team === "ally" || o.sweep > 0 || f.time - s.spotted < 2.5;
    if (!seen) continue;
    g.fillStyle = s.team === "ally" ? INK.ally : INK.foe;
    g.beginPath();
    g.arc(s.pos.x, s.pos.z, 1.35, 0, 7);
    g.fill();
  }
  g.restore();
  if (o.sweep > 0) {
    g.strokeStyle = INK.ally;
    g.globalAlpha = 0.7 * (1 - (f.time % 1.6) / 1.6);
    g.lineWidth = 2;
    g.beginPath();
    g.arc(mx, my, R * ((f.time % 1.6) / 1.6), 0, 7);
    g.stroke();
    g.globalAlpha = 1;
  }
  g.strokeStyle = "rgba(241,233,216,.45)";
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(mx, my, R, 0, 7);
  g.stroke();
  g.fillStyle = INK.bone;
  g.beginPath();
  g.moveTo(mx, my - 7); g.lineTo(mx + 5, my + 6); g.lineTo(mx, my + 3); g.lineTo(mx - 5, my + 6);
  g.fill();
}

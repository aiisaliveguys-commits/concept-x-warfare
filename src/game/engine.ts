import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import type { Assets } from "./assets";
import { chest, eye, Soldier, type Battle, type Combatant } from "./ai";
import { Body, holdGun, makeArms, type Kind, type Rig, type Team } from "./soldier";
import { Sound } from "./audio";
import { Fx } from "./fx";
import { drawOverlay, type OverlayState } from "./overlay";
import { FOG, RELAY, SUN, World } from "./world";
import { buildGun, WEAPONS, type GunModel, type WeaponId } from "./weapons";

export type Phase = "menu" | "play" | "orbit" | "paused" | "dead" | "won" | "lost";
export type Difficulty = "recruit" | "regular" | "veteran";
export type Order = "follow" | "hold" | "push";
export type Support = "sweep" | "mortar" | "wasp";
export const SUPPORTS: { id: Support; name: string; need: number; key: string }[] = [
  { id: "sweep", name: "Echo sweep", need: 3, key: "4" },
  { id: "mortar", name: "Rainfall", need: 5, key: "5" },
  { id: "wasp", name: "Wasp drone", need: 8, key: "6" },
];

export interface Snapshot {
  phase: Phase;
  hp: number;
  weapon: WeaponId;
  mag: number;
  reserve: number;
  slots: WeaponId[];
  frags: number;
  reloading: boolean;
  score: number;
  kills: number;
  streak: number;
  ready: Support[];
  targeting: boolean;
  stage: number;
  stageTitle: string;
  stageText: string;
  progress: number;
  contested: boolean;
  timer: number | null;
  lives: number;
  prompt: string | null;
  promptFill: number;
  order: Order;
  squad: { name: string; hp: number; state: string }[];
  feed: { id: number; killer: string; victim: string; weapon: string; ally: boolean; head: boolean }[];
  popups: { id: number; text: string; pts: number }[];
  radio: { id: number; who: string; text: string } | null;
  banner: { id: number; title: string; sub: string } | null;
  respawn: number;
  stats: { accuracy: number; heads: number; time: number; deaths: number };
}

const DIFF: Record<Difficulty, { spread: number; dmg: number; extra: number }> = {
  recruit: { spread: 2.1, dmg: 7, extra: -1 },
  regular: { spread: 1.45, dmg: 10, extra: 0 },
  veteran: { spread: 1, dmg: 15, extra: 2 },
};
interface Stage {
  title: string; text: string; type: "capture" | "plant" | "survive" | "reach";
  x: number; z: number; r: number; alive: number; reinforce: number; time?: number;
  spawns: [number, number][]; brief: [string, string];
}
const STAGES: Stage[] = [
  { title: "Take the crossroads", text: "Clear the sandbags and hold the crossing", type: "capture", x: 0, z: 20, r: 7.5, alive: 6, reinforce: 12,
    spawns: [[0, -6], [-7, -12], [7, -8], [30, 20], [-30, 20], [-25, -4], [25, -6]], brief: ["Imre", "Crossroads ahead. They've dug in around the tram. Use the side lanes if the street gets hot."] },
  { title: "Cut the relay", text: "Reach the mast and plant the charge", type: "plant", x: RELAY.x, z: RELAY.z, r: 4.2, alive: 7, reinforce: 16,
    spawns: [[-30, -46], [30, -46], [0, -60], [-7, -56], [6, -64], [-25, -24], [25, -26]], brief: ["Sunniva", "That mast is blinding the whole harbour. Put a charge on it and the fleet can see us again."] },
  { title: "Hold the plaza", text: "Stay near the plaza until the boats dock", type: "survive", x: 0, z: -38, r: 16, alive: 8, reinforce: 99, time: 70,
    spawns: [[0, -70], [-5, -74], [5, -74], [-25, -14], [25, -14], [0, -12], [-36, -38], [36, -30]], brief: ["Teodor", "Every Ashmark in the district heard that. Boats are a minute out. Dig in!"] },
  { title: "Get to Pier 9", text: "Move through the gate to the boats", type: "reach", x: 0, z: -76, r: 4.5, alive: 6, reinforce: 10,
    spawns: [[0, -73], [-7, -72], [7, -72], [-25, -56], [25, -58]], brief: ["Imre", "Boats are in. Gate's at the end of the street. Move, move!"] },
];
const SQUAD = ["Imre", "Sunniva", "Teodor"];
const NAMES = ["Vark", "Dressel", "Corvane", "Hask", "Morrow", "Pell", "Rusk", "Tannic", "Brandt", "Ostler", "Quill", "Sable", "Jarn", "Keld"];
const LINES: Record<string, string[]> = {
  contact: ["Eyes on hostiles!", "Movement, front!", "Got one in the open.", "They're on us!"],
  reload: ["Changing mags!", "Dry! Cover me.", "Reloading."],
  grenade: ["Frag going out!", "Flushing them!"],
  kill: ["He's down.", "One less.", "Clean hit.", "That's mine."],
  down: ["I'm hit! Need a minute!", "I'm down, keep going!"],
};

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, hurt: { value: 0 }, time: { value: 0 }, ads: { value: 0 }, flash: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
  uniform sampler2D tDiffuse; uniform float hurt, time, ads, flash; varying vec2 vUv;
  float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)) + time) * 43758.5453); }
  void main(){
    vec2 d = vUv - 0.5; float r = dot(d, d);
    vec2 o = d * r * (0.006 + hurt * 0.03);
    vec3 c = vec3(texture2D(tDiffuse, vUv - o).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv + o).b);
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(l), c, 1.1 - hurt * 0.75);
    c *= mix(vec3(0.95, 1.0, 1.04), vec3(1.05, 1.0, 0.95), smoothstep(0.02, 0.7, l));
    c *= 1.0 - smoothstep(0.12, 0.62, r) * (0.42 + ads * 0.25);
    c = mix(c, vec3(0.35, 0.03, 0.02) * (0.4 + l), smoothstep(0.1, 0.5, r) * hurt * 0.8);
    c += flash * vec3(1.0, 0.95, 0.85);
    c += (h(vUv * 700.0) - 0.5) * 0.022;
    gl_FragColor = vec4(max(c, 0.0), 1.0);
  }`,
};

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(l: T[]) => l[Math.floor(Math.random() * l.length)];
const damp = THREE.MathUtils.damp;

interface Grenade { mesh: THREE.Mesh; p: THREE.Vector3; v: THREE.Vector3; t: number; team: Team; mine: boolean }

export class Engine implements Battle {
  world: World;
  time = 0;
  sound = new Sound();
  onChange: (s: Snapshot) => void = () => {};
  sensitivity = 1;
  phase: Phase = "menu";

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private vmScene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(72, 1, 0.06, 900);
  private vmCam = new THREE.PerspectiveCamera(55, 1, 0.01, 10);
  private orbitCam = new THREE.PerspectiveCamera(48, 1, 0.1, 900);
  private orbit: OrbitControls;
  private composer: EffectComposer;
  private worldPass: RenderPass;
  private vmPass: RenderPass;
  private grade: ShaderPass;
  private bloom: UnrealBloomPass;
  private sun: THREE.DirectionalLight;
  private vmFlash = new THREE.PointLight(0xffb066, 0, 3, 1.5);
  private fx: Fx;
  private ctx: CanvasRenderingContext2D;
  private raf = 0;
  private last = 0;
  private frameAvg = 16;
  private ratio = 1;
  private ratioAt = 0;
  private disposed = false;
  private abort = new AbortController();

  private soldiers: Soldier[] = [];
  private diff: Difficulty = "regular";
  private keys = new Set<string>();
  private touch = { x: 0, y: 0, fire: false, ads: false };
  private mouse = { fire: false, ads: false };
  private trigger = false;

  // player
  private me: Combatant = { team: "ally", name: "You", pos: new THREE.Vector3(0, 0, 66), hp: 100, alive: true, crouch: 0, isPlayer: true };
  private vel = new THREE.Vector3();
  private yaw = 0;
  private pitch = 0;
  private ground = true;
  private slide = 0;
  private toggleCrouch = false;
  private ads = 0;
  private sprint = 0;
  private bob = 0;
  private stepAt = 0;
  private hurtAt = -99;
  private shake = 0;
  private kick = { p: 0, y: 0 };
  private recoil = { z: 0, r: 0 };
  private sway = { x: 0, y: 0 };
  private flash = 0;
  private body: Body;
  private arms: Rig;
  private guns = {} as Record<WeaponId, GunModel>;
  private gunRoot = new THREE.Group();
  private slots: WeaponId[] = ["tern", "brack", "pica"];
  private weapon: WeaponId = "tern";
  private ammo = {} as Record<WeaponId, { mag: number; reserve: number }>;
  private frags = 3;
  private nextShot = 0;
  private reloadT = -1;
  private swapT = 1;
  private swapTo: WeaponId | null = null;
  private meleeT = 1;
  private throwT = 1;
  private bloomSpread = 0;

  private grenades: Grenade[] = [];
  private stage = 0;
  private progress = 0;
  private contested = false;
  private stageTimer = 0;
  private budget = 0;
  private spawnAt = 0;
  private lives = 3;
  private respawnAt = 0;
  private order: Order = "follow";
  private holdPoint = { x: 0, z: 60 };
  private score = 0;
  private kills = 0;
  private streak = 0;
  private ready: Support[] = [];
  private targeting = false;
  private targetRing: THREE.Mesh;
  private sweepUntil = 0;
  private shells: { x: number; z: number; at: number }[] = [];
  private wasp: { g: THREE.Group; until: number; next: number; a: number } | null = null;
  private stats = { shots: 0, hits: 0, heads: 0, start: 0, deaths: 0, end: 0 };
  private feed: Snapshot["feed"] = [];
  private popups: Snapshot["popups"] = [];
  private radio: Snapshot["radio"] = null;
  private radioAt = 0;
  private banner: Snapshot["banner"] = null;
  private uid = 1;
  private prompt: string | null = null;
  private emitAt = 0;
  private zone: THREE.Group;
  private ov: OverlayState = { hit: 0, hitHead: false, hitKill: false, dmg: [], sweep: 0 };
  private resupplyAt: number[] = [];
  private readonly boxes = [[-5.9, 53.9], [0.5, 23.3], [10.2, -33.4], [3.5, -20.2]];

  constructor(canvas: HTMLCanvasElement, private overlay: HTMLCanvasElement, private assets: Assets) {
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" }));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.02;
    this.ctx = overlay.getContext("2d")!;

    const pm = new THREE.PMREMGenerator(r);
    const env = pm.fromEquirectangular(assets.hdr).texture;
    pm.dispose();
    for (const s of [this.scene, this.vmScene]) {
      s.environment = env;
      s.environmentIntensity = 0.75;
      s.environmentRotation.y = 3.34;
    }
    this.scene.fog = new THREE.FogExp2(FOG, 0.0095);
    this.scene.background = new THREE.Color(FOG);

    // low golden sun, cool sky fill
    this.sun = new THREE.DirectionalLight(0xffd3a1, 3.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.radius = 3.5;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -38;
    sc.right = sc.top = 38;
    sc.near = 1;
    sc.far = 150;
    this.scene.add(this.sun, this.sun.target, new THREE.HemisphereLight(0xb9cede, 0x6d6152, 0.75));
    const vs = new THREE.DirectionalLight(0xffd3a1, 2.4);
    vs.position.copy(SUN);
    this.vmScene.add(vs, new THREE.HemisphereLight(0xb9cede, 0x6d6152, 1), this.vmFlash);

    this.world = new World(assets);
    this.fx = new Fx(this.world, FOG, 0.0095);
    this.scene.add(this.world.group, this.fx.group);

    this.arms = makeArms(assets.models.soldier);
    this.vmScene.add(this.arms.root, this.gunRoot);
    for (const id of this.slots) {
      this.guns[id] = buildGun(id);
      this.gunRoot.add(this.guns[id].group);
    }
    this.body = new Body(assets.models.soldier, "ally", "rifle", "tern");
    this.scene.add(this.body.group);

    // objective ring
    this.zone = new THREE.Group();
    const zm = new THREE.MeshBasicMaterial({ color: 0xffc36b, transparent: true, opacity: 0.55, depthWrite: false });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.975, 1, 72), zm);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.11;
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.9, 72, 1, true), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { c: { value: new THREE.Color(0xffc36b) } },
      vertexShader: `varying float h; void main(){ h = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 c; varying float h; void main(){ gl_FragColor = vec4(c, pow(1.0 - h, 2.5) * 0.22); }`,
    }));
    wall.position.y = 0.5;
    this.zone.add(ring, wall);
    this.scene.add(this.zone);
    this.targetRing = new THREE.Mesh(new THREE.RingGeometry(5.6, 6, 60), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.9, 0.5), transparent: true, opacity: 0.8, depthTest: false }));
    this.targetRing.rotation.x = -Math.PI / 2;
    this.targetRing.visible = false;
    this.scene.add(this.targetRing);

    this.orbit = new OrbitControls(this.orbitCam, overlay);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.06;
    this.orbit.minDistance = 3;
    this.orbit.maxDistance = 45;
    this.orbit.maxPolarAngle = 1.48;
    this.orbit.autoRotate = true;
    this.orbit.autoRotateSpeed = 0.35;

    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(r, rt);
    this.worldPass = new RenderPass(this.scene, this.camera);
    this.vmPass = new RenderPass(this.vmScene, this.vmCam);
    this.vmPass.clear = false;
    this.vmPass.clearDepth = true;
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.32, 0.55, 1.15);
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.worldPass);
    this.composer.addPass(this.vmPass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.composer.addPass(this.grade);

    this.resetAmmo();
    this.bind();
    this.resize();
    this.toMenu();
    r.compile(this.scene, this.camera);
    this.raf = requestAnimationFrame(this.loop);
  }

  // ================================================================ lifecycle
  toMenu() {
    this.clearSoldiers();
    this.phase = "menu";
    this.stage = 0;
    this.stageTimer = 0;
    this.me.pos.set(0, 0, 66);
    this.me.alive = false;
    this.spawnSquad();
    this.budget = 999;
    this.spawnAt = 0;
    this.orbit.target.set(-0.5, 1.6, 27);
    this.orbitCam.position.set(8.4, 4.6, 45);
    this.orbit.autoRotate = true;
    this.releasePointer();
    this.emit(true);
  }
  start(d: Difficulty) {
    this.diff = d;
    this.sound.start();
    this.clearSoldiers();
    for (const g of this.grenades) this.scene.remove(g.mesh);
    this.grenades = [];
    this.shells = [];
    this.dropWasp();
    this.resetAmmo();
    this.score = this.kills = this.streak = 0;
    this.ready = [];
    this.feed = [];
    this.popups = [];
    this.lives = 3;
    this.frags = 3;
    this.order = "follow";
    this.sweepUntil = 0;
    this.targeting = false;
    this.stats = { shots: 0, hits: 0, heads: 0, start: this.time, deaths: 0, end: 0 };
    this.world.mast.rotation.set(0, 0, 0);
    this.spawnPlayer(0.8, 68);
    this.spawnSquad();
    this.beginStage(0);
    this.phase = "play";
    this.grabPointer();
  }
  resume() {
    this.phase = "play";
    this.grabPointer();
    this.emit(true);
  }
  pause() {
    if (this.phase !== "play" && this.phase !== "orbit") return;
    this.phase = "paused";
    this.releasePointer();
    this.emit(true);
  }
  toggleOrbit() {
    if (this.phase === "orbit") return this.resume();
    if (this.phase !== "play") return;
    this.phase = "orbit";
    this.releasePointer();
    const p = this.me.pos;
    this.orbit.target.set(p.x, 1.4, p.z);
    this.orbitCam.position.set(p.x + Math.sin(this.yaw + 0.5) * 6, 3.4, p.z + Math.cos(this.yaw + 0.5) * 6);
    this.orbit.autoRotate = true;
    this.emit(true);
  }
  private grabPointer() {
    if (matchMedia("(pointer: coarse)").matches) return;
    try {
      const p = this.overlay.requestPointerLock() as unknown as Promise<void> | undefined;
      p?.catch?.(() => {});
    } catch { /* embedded frames may refuse; unlocked mouse look still works */ }
  }
  private releasePointer() {
    this.keys.clear();
    this.mouse.fire = this.mouse.ads = this.touch.fire = this.touch.ads = false;
    if (document.pointerLockElement) document.exitPointerLock();
  }
  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.abort.abort();
    this.orbit.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
  private resetAmmo() {
    for (const id of ["tern", "brack", "pica"] as const) this.ammo[id] = { mag: WEAPONS[id].mag, reserve: WEAPONS[id].reserve };
    this.weapon = "tern";
    this.reloadT = -1;
    this.swapT = 0;
    this.swapTo = null;
  }
  private clearSoldiers() {
    for (const s of this.soldiers) { s.releaseCover(); this.scene.remove(s.body.group); }
    this.soldiers = [];
  }
  private spawnPlayer(x: number, z: number) {
    this.me.pos.set(x, 0, z);
    this.me.hp = 100;
    this.me.alive = true;
    this.me.crouch = 0;
    this.vel.set(0, 0, 0);
    this.yaw = this.pitch = 0;
    this.kick.p = this.kick.y = 0;
    this.toggleCrouch = false;
    this.reloadT = -1;
    this.body.revive();
  }
  private spawnSquad() {
    SQUAD.forEach((n, i) => {
      const s = new Soldier(this.assets.models.soldier, "ally", "rifle", n);
      const x = [-3, 3.4, -1.2][i], z = this.phase === "menu" ? [33, 34, 36][i] : [64, 62.5, 70][i];
      s.place(x, z, 0);
      this.soldiers.push(s);
      this.scene.add(s.body.group);
    });
  }

  // ================================================================ input
  private bind() {
    const o = { signal: this.abort.signal };
    addEventListener("resize", () => this.resize(), o);
    addEventListener("keydown", (e) => {
      if (this.phase === "menu" || e.repeat) return;
      if (["Space", "Tab", "ArrowUp", "ArrowDown"].includes(e.code)) e.preventDefault();
      this.press(e.code);
    }, o);
    addEventListener("keyup", (e) => this.keys.delete(e.code), o);
    addEventListener("blur", () => { this.keys.clear(); if (this.phase === "play") this.pause(); }, o);
    document.addEventListener("pointerlockchange", () => {
      if (!document.pointerLockElement && this.phase === "play") this.pause();
    }, o);
    addEventListener("mousemove", (e) => {
      if (this.phase !== "play") return;
      this.look(e.movementX, e.movementY);
    }, o);
    this.overlay.addEventListener("mousedown", (e) => {
      if (this.phase !== "play") return;
      if (!document.pointerLockElement) this.grabPointer();
      if (e.button === 0) { if (this.targeting) this.callMortar(); else this.mouse.fire = this.trigger = true; }
      if (e.button === 2) { if (this.targeting) this.targeting = false; else this.mouse.ads = true; }
    }, o);
    addEventListener("mouseup", (e) => {
      if (e.button === 0) this.mouse.fire = false;
      if (e.button === 2) this.mouse.ads = false;
    }, o);
    this.overlay.addEventListener("contextmenu", (e) => e.preventDefault(), o);
    addEventListener("wheel", (e) => {
      if (this.phase !== "play") return;
      const i = this.slots.indexOf(this.swapTo ?? this.weapon);
      this.swap(this.slots[(i + (e.deltaY > 0 ? 1 : 2)) % 3]);
    }, { ...o, passive: true });
  }
  press(code: string) {
    if (code === "KeyO") return this.toggleOrbit();
    if (code === "Escape" || code === "KeyP") return this.phase === "paused" ? this.resume() : this.pause();
    if (this.phase !== "play") return;
    this.keys.add(code);
    switch (code) {
      case "KeyR": this.reload(); break;
      case "Digit1": this.swap("tern"); break;
      case "Digit2": this.swap("brack"); break;
      case "Digit3": this.swap("pica"); break;
      case "KeyG": this.throwFrag(); break;
      case "KeyV": this.melee(); break;
      case "KeyC":
        if (this.sprint > 0.6 && this.ground && this.slide <= 0) { this.slide = 0.75; this.toggleCrouch = true; this.fx.dust(this.me.pos.x, 0, this.me.pos.z, 5); }
        else this.toggleCrouch = !this.toggleCrouch;
        break;
      case "Space": this.jump(); break;
      case "KeyZ": {
        this.order = this.order === "follow" ? "hold" : this.order === "hold" ? "push" : "follow";
        if (this.order === "hold") this.holdPoint = { x: this.me.pos.x, z: this.me.pos.z };
        const line = { follow: "Moving with you.", hold: "Holding this position.", push: "Pushing the objective!" }[this.order];
        this.talk(pick(SQUAD), line, true);
        break;
      }
      case "Digit4": this.support("sweep"); break;
      case "Digit5": this.support("mortar"); break;
      case "Digit6": this.support("wasp"); break;
    }
  }
  release(code: string) { this.keys.delete(code); }
  look(dx: number, dy: number) {
    if (this.phase !== "play" || !this.me.alive) return;
    dx = THREE.MathUtils.clamp(dx, -250, 250);
    dy = THREE.MathUtils.clamp(dy, -250, 250);
    const s = 0.0021 * this.sensitivity * (1 - this.ads * 0.42);
    this.yaw -= dx * s;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * s, -1.45, 1.45);
    this.sway.x = THREE.MathUtils.clamp(this.sway.x - dx * 0.00012, -0.035, 0.035);
    this.sway.y = THREE.MathUtils.clamp(this.sway.y + dy * 0.00012, -0.03, 0.03);
  }
  setTouch(p: Partial<typeof this.touch>) {
    if (p.fire && !this.touch.fire) { if (this.targeting) return this.callMortar(); this.trigger = true; }
    Object.assign(this.touch, p);
  }
  private jump() {
    if (!this.ground || !this.me.alive) return;
    if (this.toggleCrouch) { this.toggleCrouch = false; return; }
    this.vel.y = 5.1;
    this.ground = false;
    this.sound.step(true);
  }

  // ================================================================ Battle interface
  foesOf(t: Team): Combatant[] {
    const l: Combatant[] = this.soldiers.filter((s) => s.team !== t && s.alive);
    if (t === "enemy" && this.me.alive && this.phase !== "menu" && this.phase !== "won") l.push(this.me);
    return l;
  }
  goal(s: Soldier) {
    const st = STAGES[this.stage];
    if (this.phase === "menu") return s.team === "ally" ? { x: 0, z: 34, r: 9 } : { x: 0, z: 14, r: 12 };
    if (s.team === "enemy") {
      if (s.kind === "rush" && this.me.alive) return { x: this.me.pos.x, z: this.me.pos.z, r: 9 };
      return { x: st.x, z: st.z, r: st.r + 7 };
    }
    if (this.order === "hold") return { ...this.holdPoint, r: 7 };
    if (this.order === "push") return { x: st.x, z: st.z, r: st.r + 2 };
    const f = this.me.pos;
    return { x: f.x - Math.sin(this.yaw) * 3, z: f.z - Math.cos(this.yaw) * 3, r: 4 };
  }
  say(s: Soldier, kind: "contact" | "reload" | "grenade" | "kill" | "down") {
    if (s.team !== "ally" || this.phase === "menu") return;
    if (kind !== "down" && kind !== "grenade" && Math.random() > 0.35) return;
    this.talk(s.name, pick(LINES[kind]));
  }
  fire(s: Soldier, target: THREE.Vector3, spread: number) {
    const from = s.body.muzzle(new THREE.Vector3());
    const o = eye(s, new THREE.Vector3());
    o.y -= 0.12;
    const heavy = s.k.gun === "brack";
    const n = heavy ? 5 : 1;
    const vsMe = s.target?.isPlayer;
    if (vsMe) spread *= DIFF[this.diff].spread * (Math.hypot(this.vel.x, this.vel.z) > 4.5 ? 1.5 : 1);
    s.spotted = this.time;
    this.fx.muzzle(from, target.clone().sub(from).normalize());
    this.sound.shot(s.k.gun, s.pos);
    for (let i = 0; i < n; i++) {
      const d = target.clone().sub(o).normalize();
      const g = () => (Math.random() + Math.random() + Math.random() - 1.5) * 1.3 * (heavy ? spread + 0.03 : spread);
      d.x += g(); d.y += g() * 0.7; d.z += g();
      d.normalize();
      this.bullet(o, d, 80, from, s, s.team === "ally" ? 17 : heavy ? 7 : vsMe ? 12 : 9, s.k.gun, Math.random() < 0.7);
    }
  }
  throwGrenade(s: Soldier, target: THREE.Vector3) {
    if (this.grenades.length > 1 || this.phase === "menu") return false;
    const p = eye(s, new THREE.Vector3());
    const d = Math.hypot(target.x - p.x, target.z - p.z);
    const T = 0.55 + d * 0.035;
    this.addGrenade(p, new THREE.Vector3((target.x - p.x) / T * 0.9, (4.9 * T * T - p.y) / T, (target.z - p.z) / T * 0.9), s.team, false, 2.9);
    return true;
  }

  // ================================================================ ballistics
  /** Ray vs a combatant's head sphere and body capsule */
  private hitTest(c: Combatant, o: THREE.Vector3, d: THREE.Vector3): { t: number; head: boolean } | null {
    const hy = c.pos.y + 1.66 - c.crouch * 0.52;
    const sph = (x: number, y: number, z: number, r: number) => {
      const ox = o.x - x, oy = o.y - y, oz = o.z - z;
      const b = ox * d.x + oy * d.y + oz * d.z;
      const q = b * b - (ox * ox + oy * oy + oz * oz - r * r);
      return q < 0 ? Infinity : -b - Math.sqrt(q);
    };
    const h = sph(c.pos.x, hy, c.pos.z, 0.155);
    if (h > 0 && h < Infinity) return { t: h, head: true };
    const ox = o.x - c.pos.x, oz = o.z - c.pos.z;
    const A = d.x * d.x + d.z * d.z;
    if (A < 1e-6) return null;
    const B = ox * d.x + oz * d.z;
    const q = B * B - A * (ox * ox + oz * oz - 0.0784);
    if (q < 0) return null;
    const t = (-B - Math.sqrt(q)) / A;
    const y = o.y + d.y * t;
    return t > 0 && y > c.pos.y && y < hy - 0.1 ? { t, head: false } : null;
  }
  private bullet(o: THREE.Vector3, d: THREE.Vector3, max: number, muzzle: THREE.Vector3, by: Soldier | null, dmg: number, gun: WeaponId | "wasp", trace = true) {
    const n = new THREE.Vector3();
    const wall = this.world.ray(o.x, o.y, o.z, d.x, d.y, d.z, max, n);
    let best = Math.min(wall, max);
    let hit: Combatant | null = null;
    let head = false;
    const team: Team = by ? by.team : "ally";
    for (const f of this.foesOf(team)) {
      const h = this.hitTest(f, o, d);
      if (h && h.t < best) { best = h.t; hit = f; head = h.head; }
    }
    const end = o.clone().addScaledVector(d, best);
    if (trace) this.fx.tracer(muzzle, end);
    // near misses pin soldiers and crack past the player
    for (const f of this.foesOf(team)) {
      if (f === hit) continue;
      const c = chest(f, new THREE.Vector3());
      const along = c.clone().sub(o).dot(d);
      if (along < 0 || along > best + 1.2) continue;
      if (c.distanceTo(o.clone().addScaledVector(d, along)) < 1.3) {
        if (f instanceof Soldier) { f.suppress = Math.min(1.3, f.suppress + (by ? 0.12 : 0.24)); if (!by) f.alert(this.me.pos, this.time); }
        else this.sound.whiz();
      }
    }
    if (hit) {
      if (hit.isPlayer) this.hurtMe(DIFF[this.diff].dmg * (dmg / 12), by!.pos, by!.name);
      else {
        this.fx.armour(end);
        this.damage(hit as Soldier, dmg * (head ? (by ? 1.6 : WEAPONS[gun as WeaponId]?.headMult ?? 2) : 1), by, gun, head);
        return { hit: true, head };
      }
    } else if (wall < max) {
      this.fx.impact(end, n);
      this.sound.impact(end);
    }
    return { hit: false, head: false };
  }
  private damage(s: Soldier, dmg: number, by: Soldier | null, gun: string, head: boolean, from?: THREE.Vector3) {
    if (!s.alive) return;
    s.hp -= dmg;
    s.suppress = Math.min(1.4, s.suppress + 0.4);
    const src = from ?? (by ? by.pos : this.me.pos);
    s.alert(src, this.time);
    const mine = !by;
    if (mine && gun !== "wasp") { this.ov.hit = 1; this.ov.hitHead = head; this.ov.hitKill = s.hp <= 0; this.sound.hit(head); }
    if (s.hp > 0) return;
    s.alive = false;
    s.releaseCover();
    s.body.die(Math.atan2(-(s.pos.x - src.x), -(s.pos.z - src.z)));
    if (s.team === "ally") {
      s.downUntil = this.time + 14;
      this.talk(s.name, pick(LINES.down));
    } else s.removeAt = this.time + 9;
    const label = { tern: "Tern-4", brack: "Brack 12", pica: "Pica", frag: "Frag", mortar: "Rainfall", wasp: "Wasp", melee: "Strike" }[gun] ?? gun;
    if (this.phase !== "menu") {
      this.feed.push({ id: this.uid++, killer: mine ? "You" : by!.name, victim: s.name, weapon: label, ally: s.team === "enemy", head });
      if (this.feed.length > 5) this.feed.shift();
    }
    if (by && by.team === "ally") this.say(by, "kill");
    if (mine && this.phase !== "menu") {
      this.kills++;
      this.streak++;
      if (head) this.stats.heads++;
      this.pop(head ? "Headshot" : gun === "melee" ? "Close quarters" : s.kind === "heavy" ? "Heavy down" : "Hostile down", head ? 150 : s.kind === "heavy" ? 200 : 100);
      this.sound.kill();
      for (const u of SUPPORTS) if (this.streak === u.need && !this.ready.includes(u.id)) {
        this.ready.push(u.id);
        this.showBanner(`${u.name} ready`, `Press ${u.key} to call it in`);
      }
    }
  }
  private hurtMe(d: number, from: THREE.Vector3, who: string) {
    if (!this.me.alive || this.phase !== "play") return;
    this.me.hp -= d;
    this.hurtAt = this.time;
    this.shake = Math.min(1, this.shake + 0.22);
    this.sound.hurt();
    this.ov.dmg.push({ x: from.x, z: from.z, t: 1 });
    if (this.me.hp > 0) return;
    this.me.hp = 0;
    this.me.alive = false;
    this.streak = 0;
    this.stats.deaths++;
    this.targeting = false;
    this.feed.push({ id: this.uid++, killer: who, victim: "You", weapon: "Tern-4", ally: false, head: false });
    this.body.yaw = this.yaw;
    this.body.die(Math.atan2(-(this.me.pos.x - from.x), -(this.me.pos.z - from.z)));
    this.lives--;
    if (this.lives < 0) { this.lives = 0; this.finish(false); return; }
    this.phase = "dead";
    this.respawnAt = this.time + 3.5;
    this.emit(true);
  }
  private explode(p: THREE.Vector3, r: number, dmg: number, team: Team, mine: boolean, gun: string, size = 1) {
    this.fx.explosion(p, size);
    this.sound.boom(p, size);
    const src = p.clone();
    src.y += 0.4;
    const c = new THREE.Vector3();
    for (const s of this.soldiers) {
      if (!s.alive || s.team === team) continue;
      const d = chest(s, c).distanceTo(src);
      if (d < r && this.world.clear(src, c)) this.damage(s, dmg * (1 - (d / r) * 0.75), mine ? null : (this.soldiers.find((q) => q.team === team) ?? null), gun, false, p);
      else if (d < r * 2) s.suppress = 1.3;
    }
    const pd = this.me.pos.distanceTo(p);
    if (this.phase === "play") {
      this.shake = Math.min(1.6, this.shake + size * 1.5 / (1 + pd * 0.12));
      if (pd < r && this.me.alive && this.world.clear(src, chest(this.me, c))) this.hurtMe((team === "enemy" ? 95 : 60) * (1 - pd / r), p, "Blast");
    }
  }
  private addGrenade(p: THREE.Vector3, v: THREE.Vector3, team: Team, mine: boolean, fuse: number) {
    const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.038, 0.04, 4, 10), new THREE.MeshStandardMaterial({ color: 0x59604c, roughness: 0.6, metalness: 0.3 }));
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.04, 8), new THREE.MeshStandardMaterial({ color: 0xff6a4a }));
    cap.position.y = 0.065;
    mesh.add(cap);
    mesh.castShadow = true;
    this.scene.add(mesh);
    this.grenades.push({ mesh, p, v, t: fuse, team, mine });
  }

  // ================================================================ player actions
  private get spec() { return WEAPONS[this.weapon]; }
  private busy() { return this.swapTo !== null || this.swapT < 1 || this.meleeT < 1 || this.throwT < 0.6; }
  private reload() {
    const a = this.ammo[this.weapon];
    if (this.reloadT >= 0 || this.busy() || a.mag >= this.spec.mag || a.reserve <= 0 || !this.me.alive) return;
    this.reloadT = 0;
    this.sound.click(1500);
  }
  private swap(id: WeaponId) {
    if (id === this.weapon && !this.swapTo) return;
    this.reloadT = -1;
    this.swapTo = id;
    this.swapT = 0;
    this.sound.click(900, 0.2);
  }
  private throwFrag() {
    if (this.frags <= 0 || this.throwT < 1 || !this.me.alive) return;
    this.reloadT = -1;
    this.frags--;
    this.throwT = 0;
    this.sound.click(3200, 0.25);
    setTimeout(() => {
      if (!this.me.alive || this.disposed) return;
      const d = new THREE.Vector3(0, 0.22, -1).normalize().applyEuler(new THREE.Euler(this.pitch, this.yaw, 0, "YXZ"));
      const p = this.camera.position.clone().addScaledVector(d, 0.4);
      this.addGrenade(p, d.multiplyScalar(17).add(this.vel.clone().multiplyScalar(0.6)), "ally", true, 2.4);
    }, 230);
  }
  private melee() {
    if (this.meleeT < 1 || !this.me.alive) return;
    this.reloadT = -1;
    this.meleeT = 0;
    this.sound.click(500, 0.4);
    const f = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    for (const s of this.soldiers) {
      if (!s.alive || s.team !== "enemy") continue;
      const d = s.pos.clone().sub(this.me.pos);
      const l = d.length();
      if (l < 2.3 && d.normalize().dot(f) > 0.6) { this.damage(s, 140, null, "melee", false); this.shake += 0.2; break; }
    }
  }
  private shoot() {
    const s = this.spec;
    const a = this.ammo[this.weapon];
    if (a.mag <= 0) {
      this.sound.click(2600);
      this.trigger = false;
      this.reload();
      return;
    }
    if (this.reloadT >= 0) {
      if (this.weapon !== "brack") return;
      this.reloadT = -1; // shells can be interrupted
    }
    a.mag--;
    this.stats.shots++;
    this.nextShot = this.time + 60 / s.rpm;
    if (!s.auto) this.trigger = false;
    const d0 = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const move = Math.min(1, Math.hypot(this.vel.x, this.vel.z) / 5) * 0.02;
    const spread = THREE.MathUtils.lerp(s.hipSpread + move + this.bloomSpread, s.adsSpread, this.ads) * (this.me.crouch > 0.5 ? 0.75 : 1);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const muzzle = this.camera.position.clone().addScaledVector(d0, 0.9).addScaledVector(right, 0.13 * (1 - this.ads)).addScaledVector(up, -0.1);
    let any = false;
    for (let i = 0; i < s.pellets; i++) {
      const ang = Math.random() * 7, q = Math.sqrt(Math.random()) * spread;
      const d = d0.clone().addScaledVector(right, Math.cos(ang) * q).addScaledVector(up, Math.sin(ang) * q).normalize();
      const r = this.bullet(this.camera.position, d, 160, muzzle, null, s.damage, this.weapon, i % 2 === 0);
      any ||= r.hit;
    }
    if (any) this.stats.hits++;
    this.sound.shot(this.weapon);
    this.fx.light(muzzle, 20, 0.06, 13);
    this.vmFlash.intensity = 5;
    this.flash = 1;
    const k = s.recoil * (1 - this.ads * 0.3) * (this.me.crouch > 0.5 ? 0.8 : 1);
    this.kick.p += k;
    this.kick.y += (Math.random() - 0.45) * k * 0.6;
    this.recoil.z = Math.min(0.09, this.recoil.z + (this.weapon === "brack" ? 0.08 : 0.026));
    this.recoil.r += (Math.random() - 0.5) * 0.05;
    this.bloomSpread = Math.min(0.03, this.bloomSpread + 0.005);
    this.shake = Math.min(1, this.shake + (this.weapon === "brack" ? 0.2 : 0.035));
    this.fx.shell(this.camera.position.clone().addScaledVector(d0, 0.4).addScaledVector(right, 0.14).addScaledVector(up, -0.12), right.clone().multiplyScalar(rnd(1.6, 2.6)).addScaledVector(up, rnd(1.2, 2)).add(this.vel));
  }

  // ---------------------------------------------------------------- support abilities
  support(id: Support) {
    if (this.phase !== "play") return;
    if (!this.ready.includes(id) || !this.me.alive) return;
    if (id === "mortar") { this.targeting = !this.targeting; return; }
    this.ready = this.ready.filter((r) => r !== id);
    if (id === "sweep") {
      this.sweepUntil = this.time + 18;
      this.talk("Harbour", "Echo sweep up. Marking everything that moves.", true);
    } else {
      this.dropWasp();
      const g = new THREE.Group();
      const m = new THREE.MeshStandardMaterial({ color: 0x3d4a4a, metalness: 0.4, roughness: 0.5 });
      g.add(new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.4, 5, 12).rotateX(Math.PI / 2), m));
      for (const [x, z] of [[-0.5, -0.4], [0.5, -0.4], [-0.5, 0.4], [0.5, 0.4]]) {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 0.62), m);
        arm.position.set(x / 2, 0.04, z / 2);
        arm.lookAt(x, 0.04, z);
        const rotor = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.01, 0.04), new THREE.MeshStandardMaterial({ color: 0xe9dfc8 }));
        rotor.position.set(x, 0.12, z);
        rotor.name = "rotor";
        g.add(arm, rotor);
      }
      const l = new THREE.Mesh(new THREE.SphereGeometry(0.05), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 4, 3.6) }));
      l.position.set(0, -0.1, -0.3);
      g.add(l);
      g.traverse((o) => (o.castShadow = true));
      this.scene.add(g);
      this.wasp = { g, until: this.time + 28, next: this.time + 1.5, a: 0 };
      this.talk("Harbour", "Wasp is overhead. It'll pick its own targets.", true);
    }
  }
  private callMortar() {
    if (!this.targeting) return;
    this.targeting = false;
    this.ready = this.ready.filter((r) => r !== "mortar");
    const p = this.targetRing.position;
    for (let i = 0; i < 9; i++) {
      const a = Math.random() * 7, q = Math.sqrt(Math.random()) * 5.5;
      this.shells.push({ x: p.x + Math.cos(a) * q, z: p.z + Math.sin(a) * q, at: this.time + 1.8 + i * 0.32 + Math.random() * 0.15 });
    }
    this.sound.whistle(p, 1.9);
    this.talk("Harbour", "Rainfall inbound. Heads down!", true);
  }
  private dropWasp() {
    if (this.wasp) this.scene.remove(this.wasp.g);
    this.wasp = null;
  }

  // ================================================================ mission
  private beginStage(i: number) {
    this.stage = i;
    const s = STAGES[i];
    this.progress = 0;
    this.budget = s.reinforce + DIFF[this.diff].extra * 2;
    this.stageTimer = s.time ?? 0;
    this.spawnAt = this.time + (i === 0 ? 0 : 1.5);
    this.showBanner(s.title, s.text);
    this.talk(s.brief[0], s.brief[1], true, 6);
    this.sound.objective();
    if (i === 0) for (let k = 0; k < 5; k++) this.spawnEnemy([[0, 15], [-6, 12], [6, 13], [2, 25.6], [-2.5, 20]][k] as [number, number]);
  }
  private completeStage() {
    this.pop("Objective complete", 500);
    this.frags = Math.min(3, this.frags + 1);
    if (this.stage === 1) {
      this.explode(RELAY.clone().setY(0.3), 9, 160, "ally", true, "frag", 1.6);
      this.showBanner("Relay down", "The harbour is back on the net");
    }
    if (this.stage < STAGES.length - 1) this.beginStage(this.stage + 1);
    else this.finish(true);
  }
  private finish(win: boolean) {
    this.phase = win ? "won" : "lost";
    this.stats.end = this.time;
    this.sound.objective(win);
    this.releasePointer();
    const p = this.me.pos;
    this.orbit.target.set(p.x, 1.3, p.z);
    this.orbitCam.position.set(p.x + 5, 3.2, p.z + 6);
    this.orbit.autoRotate = true;
    this.emit(true);
  }
  private spawnEnemy(at?: [number, number]) {
    const st = STAGES[this.stage];
    let p = at;
    if (!p) {
      const e = this.camera.position;
      const c = new THREE.Vector3();
      const opts = st.spawns.filter(([x, z]) => this.phase === "menu" || (Math.hypot(x - e.x, z - e.z) > 17 && !this.world.clear(e, c.set(x, 1.4, z))));
      const far = st.spawns.filter(([x, z]) => Math.hypot(x - e.x, z - e.z) > 30);
      p = pick(opts.length ? opts : far.length ? far : st.spawns);
    }
    const r = Math.random();
    const kind: Kind = this.phase === "menu" ? "rifle" : r < 0.2 ? "rush" : r < 0.3 && this.stage > 0 ? "heavy" : "rifle";
    const s = new Soldier(this.assets.models.soldier, "enemy", kind, pick(NAMES));
    const [x, z] = this.world.snap(p[0] + rnd(-1.5, 1.5), p[1] + rnd(-1.5, 1.5));
    s.place(x, z, Math.PI);
    s.flank = Math.random() < 0.35;
    this.soldiers.push(s);
    this.scene.add(s.body.group);
  }
  private director(dt: number) {
    const st = STAGES[this.stage];
    const enemies = this.soldiers.filter((s) => s.team === "enemy" && s.alive);
    const cap = this.phase === "menu" ? 4 : st.alive + DIFF[this.diff].extra;
    if (enemies.length < cap && this.budget > 0 && this.time > this.spawnAt) {
      this.spawnEnemy();
      this.budget--;
      this.spawnAt = this.time + (enemies.length < 3 ? 1 : rnd(2, 4));
    }
    for (let i = this.soldiers.length - 1; i >= 0; i--) {
      const s = this.soldiers[i];
      if (s.alive) continue;
      if (s.team === "enemy" && this.time > s.removeAt) { this.scene.remove(s.body.group); this.soldiers.splice(i, 1); }
      else if (s.team === "ally" && this.time > s.downUntil) { s.alive = true; s.hp = s.maxHp * 0.75; s.body.revive(); s.mode = "hold"; }
    }
    if (this.phase === "menu") return;

    // allies slowly patch themselves up
    for (const s of this.soldiers) if (s.team === "ally" && s.alive && s.suppress < 0.1) s.hp = Math.min(s.maxHp, s.hp + dt * 5);
    // stragglers left behind by the front line push forward
    this.prompt = null;
    if (!this.me.alive) return;
    const d = Math.hypot(this.me.pos.x - st.x, this.me.pos.z - st.z);
    const inside = d < st.r;
    const near = enemies.filter((e) => Math.hypot(e.pos.x - st.x, e.pos.z - st.z) < st.r);
    this.contested = false;
    if (st.type === "capture") {
      this.contested = inside && near.length > 0;
      if (inside && !this.contested) this.progress += dt / 9;
      else if (!inside) this.progress = Math.max(0, this.progress - dt / 30);
      if (this.progress >= 1) this.completeStage();
    } else if (st.type === "plant") {
      if (inside) {
        this.prompt = "Hold F to plant the charge";
        if (this.keys.has("KeyF")) { this.progress += dt / 3.2; if (Math.random() < dt * 8) this.sound.click(rnd(1500, 3000), 0.12); }
        else this.progress = Math.max(0, this.progress - dt);
        if (this.progress >= 1) this.completeStage();
      } else this.progress = 0;
    } else if (st.type === "survive") {
      if (inside) this.stageTimer -= dt;
      this.contested = !inside;
      this.progress = 1 - this.stageTimer / st.time!;
      if (this.stageTimer <= 0) this.completeStage();
    } else if (inside) this.completeStage();

    // ammo crates
    this.boxes.forEach(([x, z], i) => {
      if (Math.hypot(this.me.pos.x - x, this.me.pos.z - z) > 2.1 || this.prompt) return;
      const wait = (this.resupplyAt[i] ?? 0) - this.time;
      if (wait > 0) return;
      this.prompt = "Press F to resupply";
      if (this.keys.has("KeyF")) {
        for (const id of this.slots) this.ammo[id].reserve = WEAPONS[id].reserve;
        this.frags = 3;
        this.resupplyAt[i] = this.time + 25;
        this.sound.click(1200, 0.5);
        this.pop("Resupplied", 0);
      }
    });
  }
  private showBanner(title: string, sub: string) {
    const id = this.uid++;
    this.banner = { id, title, sub };
    setTimeout(() => { if (this.banner?.id === id) this.banner = null; }, 4200);
  }
  private pop(text: string, pts: number) {
    this.score += pts;
    const id = this.uid++;
    this.popups.push({ id, text, pts });
    if (this.popups.length > 4) this.popups.shift();
    setTimeout(() => (this.popups = this.popups.filter((p) => p.id !== id)), 1900);
  }
  private talk(who: string, text: string, force = false, hold = 3.2) {
    if (!force && this.time < this.radioAt) return;
    const id = this.uid++;
    this.radio = { id, who, text };
    this.radioAt = this.time + hold;
    this.sound.radio();
    setTimeout(() => { if (this.radio?.id === id) this.radio = null; }, hold * 1000);
  }

  // ================================================================ frame
  private loop = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const raw = Math.min(0.25, (now - (this.last || now)) / 1000);
    this.last = now;
    this.frameAvg += (raw * 1000 - this.frameAvg) * 0.05;
    this.adapt(now);
    this.step(Math.min(0.05, raw));
  };
  /** Trade resolution for frame rate on slower machines */
  private adapt(now: number) {
    if (now < this.ratioAt) return;
    this.ratioAt = now + 1600;
    const max = Math.min(devicePixelRatio, 1.75);
    let r = this.ratio;
    if (this.frameAvg > 25) r = Math.max(0.55, r * 0.84);
    else if (this.frameAvg < 14.5) r = Math.min(max, r * 1.1);
    if (Math.abs(r - this.ratio) > 0.02) { this.ratio = r; this.resize(); }
  }
  private resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.ratio);
    this.composer.setSize(w, h);
    const dpr = Math.min(devicePixelRatio, 2);
    this.overlay.width = w * dpr;
    this.overlay.height = h * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.vmCam.fov = w < h ? 92 : 55; // keep the weapon in frame on upright phones
    for (const c of [this.camera, this.vmCam, this.orbitCam]) { c.aspect = w / h; c.updateProjectionMatrix(); }
  }

  step(real: number) {
    const slow = this.phase === "orbit" ? 0.12 : this.phase === "paused" ? 0 : this.phase === "won" || this.phase === "lost" ? 0.35 : 1;
    const dt = real * slow;
    this.time += dt;
    if (dt > 0) {
      this.director(dt);
      if (this.phase === "play") this.player(dt);
      for (const s of this.soldiers) s.update(dt, this);
      this.separate();
      this.projectiles(dt);
      if (this.phase === "dead" && this.time > this.respawnAt) {
        const st = STAGES[this.stage];
        const [x, z] = this.stage === 0 ? [0.8, 68] : this.stage === 1 ? [0.5, 28] : this.world.snap(0, st.z + (this.stage === 2 ? 14 : 34));
        this.spawnPlayer(x, z);
        this.frags = Math.max(1, this.frags);
        this.phase = "play";
        if (!document.pointerLockElement) this.grabPointer();
      }
    }
    this.view(real, dt);
    this.world.update(this.time, this.activeCam());
    this.fx.update(dt, this.time, this.activeCam().position);
    this.render(real);
    if (this.time > this.emitAt || slow < 1) { this.emitAt = this.time + 0.08; this.emit(); }
  }
  private activeCam() { return this.phase === "play" || this.phase === "paused" ? this.camera : this.orbitCam; }

  private player(dt: number) {
    const k = this.keys;
    const me = this.me;
    let mx = (k.has("KeyD") || k.has("ArrowRight") ? 1 : 0) - (k.has("KeyA") || k.has("ArrowLeft") ? 1 : 0) + this.touch.x;
    let mz = (k.has("KeyS") || k.has("ArrowDown") ? 1 : 0) - (k.has("KeyW") || k.has("ArrowUp") ? 1 : 0) + this.touch.y;
    const l = Math.hypot(mx, mz);
    if (l > 1) { mx /= l; mz /= l; }
    const wantAds = (this.mouse.ads || this.touch.ads) && this.reloadT < 0 && !this.busy();
    const firing = this.mouse.fire || this.touch.fire;
    const sprinting = (k.has("ShiftLeft") || k.has("ShiftRight") || this.touch.y < -0.92) && mz < -0.3 && !wantAds && !firing;
    if (sprinting && this.toggleCrouch && this.slide <= 0) this.toggleCrouch = false;
    this.sprint = damp(this.sprint, sprinting && l > 0.1 && this.slide <= 0 ? 1 : 0, 10, dt);
    this.ads = damp(this.ads, wantAds ? 1 : 0, 3.2 / this.spec.adsTime, dt);
    me.crouch = damp(me.crouch, this.toggleCrouch ? 1 : 0, 11, dt);

    const sp = 4.3 * (1 + this.sprint * 0.55) * (1 - me.crouch * 0.48) * (1 - this.ads * 0.42);
    const sn = Math.sin(this.yaw), cs = Math.cos(this.yaw);
    let tx = (mx * cs + mz * sn) * sp, tz = (-mx * sn + mz * cs) * sp;
    if (this.slide > 0) {
      this.slide -= dt;
      const v = 9.4 * Math.max(0.35, this.slide / 0.75);
      tx = -sn * v; tz = -cs * v;
    }
    const acc = this.ground ? 13 : 2.5;
    this.vel.x = damp(this.vel.x, tx, acc, dt);
    this.vel.z = damp(this.vel.z, tz, acc, dt);
    this.vel.y -= 14 * dt;
    me.pos.addScaledVector(this.vel, dt);
    const floor = this.world.collide(me.pos, 0.34, 1.75 - me.crouch * 0.6);
    if (me.pos.y <= floor + 0.001 || (this.ground && this.vel.y <= 0 && me.pos.y - floor < 0.3)) {
      if (!this.ground && this.vel.y < -4) { this.sound.step(true); this.shake += 0.12; this.fx.dust(me.pos.x, floor, me.pos.z, 3); }
      me.pos.y = me.pos.y < floor ? Math.min(floor, me.pos.y + dt * 6) : floor;
      this.vel.y = 0;
      this.ground = true;
    } else this.ground = false;
    const sv = Math.hypot(this.vel.x, this.vel.z);
    if (this.ground && this.slide <= 0) this.bob += sv * dt * 1.75;
    if (this.bob > this.stepAt && sv > 1) { this.stepAt = this.bob + Math.PI; this.sound.step(this.sprint > 0.5); }

    // weapon timers
    const s = this.spec;
    this.bloomSpread = Math.max(0, this.bloomSpread - dt * 0.05);
    if (this.swapT < 1) {
      const before = this.swapT;
      this.swapT = Math.min(1, this.swapT + dt / 0.5);
      if (before < 0.45 && this.swapT >= 0.45 && this.swapTo) { this.weapon = this.swapTo; this.swapTo = null; this.body.setGun(this.weapon); }
    }
    this.meleeT = Math.min(1, this.meleeT + dt / 0.55);
    this.throwT = Math.min(1, this.throwT + dt / 0.7);
    if (this.reloadT >= 0) {
      const b = this.reloadT;
      this.reloadT += dt / s.reload;
      for (const [at, f] of [[0.22, 1100], [0.66, 1700], [0.86, 2400]]) if (b < at && this.reloadT >= at) this.sound.click(f, 0.4);
      if (this.reloadT >= 1) {
        const a = this.ammo[this.weapon];
        const n = Math.min(s.mag - a.mag, a.reserve);
        a.mag += n;
        a.reserve -= n;
        this.reloadT = -1;
      }
    }
    if ((s.auto ? firing || this.trigger : this.trigger) && this.time > this.nextShot && !this.busy() && this.sprint < 0.45) this.shoot();
    if (s.auto && !firing) this.trigger = false;

    // recovery
    if (this.time - this.hurtAt > 4.5) me.hp = Math.min(100, me.hp + dt * 26);
    if (me.hp < 38) this.sound.heartbeat();

    if (this.targeting) {
      const o = this.camera.position;
      const d = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
      const t = Math.min(60, this.world.ray(o.x, o.y, o.z, d.x, d.y, d.z, 60));
      this.targetRing.position.set(o.x + d.x * t, 0.15, o.z + d.z * t);
    }
    this.targetRing.visible = this.targeting;
    this.sound.listen(me.pos.x, me.pos.z, this.yaw);
  }

  private separate() {
    const l = this.soldiers;
    for (let i = 0; i < l.length; i++) {
      if (!l[i].alive) continue;
      for (let j = i + 1; j <= l.length; j++) {
        const o = j < l.length ? l[j] : this.me;
        if (!o.alive) continue;
        const dx = l[i].pos.x - o.pos.x, dz = l[i].pos.z - o.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.72 || d < 1e-4) continue;
        const k = (0.72 - d) / d;
        const w = o.isPlayer ? 1 : 0.5;
        l[i].pos.x += dx * k * w; l[i].pos.z += dz * k * w;
        if (!o.isPlayer) { o.pos.x -= dx * k * 0.5; o.pos.z -= dz * k * 0.5; }
      }
    }
  }

  private projectiles(dt: number) {
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const g = this.grenades[i];
      g.t -= dt;
      g.v.y -= 9.8 * dt;
      const l = g.v.length() * dt;
      if (l > 1e-5) {
        const d = g.v.clone().normalize();
        const n = new THREE.Vector3();
        const t = this.world.ray(g.p.x, g.p.y, g.p.z, d.x, d.y, d.z, l + 0.06, n);
        if (t < Infinity) {
          g.p.addScaledVector(d, Math.max(0, t - 0.06));
          if (g.v.length() > 2) this.sound.impact(g.p);
          g.v.addScaledVector(n, -1.42 * g.v.dot(n)).multiplyScalar(0.72);
        } else g.p.addScaledVector(d, l);
        if (g.p.y < 0.05) g.p.y = 0.05;
      }
      g.mesh.position.copy(g.p);
      g.mesh.rotation.x += g.v.length() * dt * 2;
      g.mesh.rotation.z += g.v.length() * dt;
      if (g.t <= 0) {
        this.scene.remove(g.mesh);
        this.grenades.splice(i, 1);
        this.explode(g.p, 7, 190, g.team, g.mine, "frag");
      }
    }
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      if (this.time < s.at) continue;
      this.shells.splice(i, 1);
      this.explode(new THREE.Vector3(s.x, 0.2, s.z), 7.5, 230, "ally", true, "mortar", 1.25);
    }
    const w = this.wasp;
    if (w) {
      w.a += dt * 0.5;
      const p = this.me.pos;
      w.g.position.lerp(new THREE.Vector3(p.x + Math.cos(w.a) * 4, 6.5 + Math.sin(this.time * 1.4) * 0.3, p.z - 4 + Math.sin(w.a) * 4), Math.min(1, dt * 1.5));
      w.g.children.forEach((c) => { if (c.name === "rotor") c.rotation.y += dt * 60; });
      let best: Combatant | null = null, bd = 38;
      const c = new THREE.Vector3();
      for (const f of this.foesOf("ally")) {
        const d = f.pos.distanceTo(w.g.position);
        if (d < bd && this.world.clear(w.g.position, chest(f, c))) { bd = d; best = f; }
      }
      if (best) {
        chest(best, c);
        w.g.lookAt(w.g.position.clone().multiplyScalar(2).sub(c));
        if (this.time > w.next) {
          w.next = this.time + 0.16;
          const d = c.sub(w.g.position).normalize();
          d.x += rnd(-0.025, 0.025); d.y += rnd(-0.025, 0.025); d.z += rnd(-0.025, 0.025);
          this.fx.muzzle(w.g.position, d, 0.6);
          this.sound.shot("pica", w.g.position);
          this.bullet(w.g.position.clone(), d.normalize(), 60, w.g.position, null, 15, "wasp");
        }
      }
      if (this.time > w.until) this.dropWasp();
    }
  }

  // ================================================================ cameras & view model
  private view(real: number, dt: number) {
    const me = this.me;
    const orbiting = this.activeCam() === this.orbitCam;
    this.orbit.enabled = orbiting && this.phase !== "dead";
    this.shake = Math.max(0, this.shake - dt * 2.6);
    this.kick.p = damp(this.kick.p, 0, this.mouse.fire ? 2.5 : 8, dt);
    this.kick.y = damp(this.kick.y, 0, 6, dt);

    // first-person camera
    const c = this.camera;
    const run = this.sprint;
    const by = Math.sin(this.bob * 2) * (0.012 + run * 0.022) * (1 - this.ads * 0.8);
    const bx = Math.cos(this.bob) * (0.01 + run * 0.018) * (1 - this.ads * 0.8);
    const h = 1.66 - me.crouch * 0.56 - (this.slide > 0 ? 0.2 : 0);
    c.position.set(me.pos.x + Math.cos(this.yaw) * bx, me.pos.y + h + by, me.pos.z - Math.sin(this.yaw) * bx);
    const sh = this.shake * this.shake * 0.05;
    c.rotation.set(this.pitch + this.kick.p + rnd(-sh, sh), this.yaw + this.kick.y + rnd(-sh, sh), rnd(-sh, sh) + (this.slide > 0 ? 0.05 : 0) - bx * 0.25, "YXZ");
    const fov = THREE.MathUtils.lerp(72 + run * 6, this.spec.adsFov, this.ads);
    if (Math.abs(fov - c.fov) > 0.02) { c.fov = fov; c.updateProjectionMatrix(); }

    if (orbiting) {
      if (this.phase === "dead") {
        this.orbit.target.lerp(new THREE.Vector3(me.pos.x, 0.8, me.pos.z), 0.1);
        this.orbitCam.position.lerp(new THREE.Vector3(me.pos.x + Math.sin(this.yaw) * 4.5, 4.2, me.pos.z + Math.cos(this.yaw) * 4.5), Math.min(1, real * 1.6));
        this.orbitCam.lookAt(this.orbit.target);
      } else {
        this.orbit.update(real);
        // keep the lens out of masonry and the street in frame
        const p = this.orbitCam.position, t = this.orbit.target;
        p.y = Math.max(0.5, p.y);
        const d = p.clone().sub(t);
        const len = d.length();
        d.normalize();
        const hit = this.world.ray(t.x, t.y, t.z, d.x, d.y, d.z, len + 0.4);
        if (hit < len + 0.4 && hit > 2) p.copy(t).addScaledVector(d, hit - 0.4);
      }
    } else if (this.phase === "play") this.orbitCam.position.copy(c.position);

    // third-person body for shadows, orbit view and the fall camera
    this.body.group.visible = orbiting && this.phase !== "menu";
    if (this.body.group.visible) {
      if (me.alive) { this.body.yaw = this.body.aimYaw = this.yaw; this.body.aimPitch = this.pitch; this.body.ready = 1; this.body.crouch = me.crouch; }
      this.body.update(dt, me.pos, Math.hypot(this.vel.x, this.vel.z) * (dt > 0 ? 1 : 0));
    }

    const f = this.activeCam().position;
    const sx = Math.round(f.x / 2) * 2, sz = Math.round((this.activeCam() === c ? f.z - Math.cos(this.yaw) * 16 : this.orbit.target.z) / 2) * 2;
    this.sun.target.position.set(sx, 0, sz);
    this.sun.position.copy(this.sun.target.position).addScaledVector(SUN, 75);

    const st = STAGES[this.stage];
    this.zone.visible = this.phase !== "menu" && this.phase !== "won";
    this.zone.position.set(st.x, 0, st.z);
    this.zone.scale.set(st.r, 1 + Math.sin(this.time * 2) * 0.12, st.r);
    if (!orbiting) this.viewModel(dt);
  }

  private viewModel(dt: number) {
    const g = this.guns[this.weapon];
    for (const id of this.slots) this.guns[id].group.visible = id === this.weapon;
    const pistol = this.weapon === "pica";
    const a = this.ads * this.ads * (3 - 2 * this.ads);
    this.recoil.z = damp(this.recoil.z, 0, 13, dt);
    this.recoil.r = damp(this.recoil.r, 0, 12, dt);
    this.sway.x = damp(this.sway.x, 0, 9, dt);
    this.sway.y = damp(this.sway.y, 0, 9, dt);
    const t = this.time;
    const breathe = Math.sin(t * 1.5) * 0.0022 * (1 - a * 0.7);
    const run = this.sprint * (1 - a);
    const hip = pistol ? [0.1, -0.13, -0.36] : [0.115, -0.15, -0.31];
    const aim = [0, -g.sightY, pistol ? -0.36 : -0.24];
    const p = this.gunRoot;
    p.position.set(
      THREE.MathUtils.lerp(hip[0], aim[0], a) + Math.cos(this.bob) * (0.005 + run * 0.024) * (1 - a * 0.85) + this.sway.x * (1 - a * 0.8),
      THREE.MathUtils.lerp(hip[1], aim[1], a) - Math.abs(Math.sin(this.bob)) * (0.005 + run * 0.016) * (1 - a * 0.85) + breathe + this.sway.y * (1 - a * 0.8) - run * 0.02,
      THREE.MathUtils.lerp(hip[2], aim[2], a) + this.recoil.z,
    );
    let rx = this.recoil.z * (a > 0.5 ? 0.25 : 1.1) - run * 0.2, ry = this.sway.x * 1.4 * (1 - a) + run * 0.65, rz = this.recoil.r * (1 - a * 0.7) + run * 0.12 + this.sway.x;

    // swap dips the weapon out of view
    if (this.swapT < 1) {
      const d = this.swapT < 0.45 ? this.swapT / 0.45 : 1 - (this.swapT - 0.45) / 0.55;
      const e = d * d * (3 - 2 * d);
      p.position.y -= e * 0.28;
      rx -= e * 0.9;
    }
    // melee thrust
    if (this.meleeT < 1) {
      const m = Math.sin(this.meleeT * Math.PI);
      p.position.z -= m * 0.16;
      p.position.x -= m * 0.08;
      ry += m * 0.9; rz += m * 0.7;
    }
    let left: THREE.Vector3 | undefined;
    const smooth = THREE.MathUtils.smoothstep;
    g.mag.position.set(0, 0, 0);
    g.slide.position.set(0, 0, 0);
    if (this.reloadT >= 0) {
      const q = this.reloadT;
      const tilt = smooth(q, 0, 0.14) * (1 - smooth(q, 0.86, 1));
      rz += tilt * (pistol ? 0.25 : -0.42);
      rx += tilt * (pistol ? 0.25 : 0.2);
      p.position.y += tilt * 0.025;
      if (this.weapon === "brack") {
        const n = 4;
        const cyc = (q * n) % 1;
        const at = g.magHand.clone();
        at.y -= Math.cos(cyc * Math.PI * 2) * 0.07 + 0.07;
        left = g.fore.clone().lerp(at, tilt);
        g.mag.visible = cyc < 0.6;
        g.mag.position.set(0, left.y - g.magHand.y, 0);
      } else {
        const out = smooth(q, 0.22, 0.38) * (1 - smooth(q, 0.5, 0.66));
        g.mag.position.set(-out * 0.05, -out * 0.32, out * 0.1);
        const reach = smooth(q, 0.05, 0.2) * (1 - smooth(q, 0.68, 0.8));
        left = g.fore.clone().lerp(g.magHand.clone().add(g.mag.position), reach);
        const rack = smooth(q, 0.8, 0.86) * (1 - smooth(q, 0.88, 0.93));
        g.slide.position.z = rack * 0.035;
      }
    } else {
      g.mag.visible = true;
      const cyc = this.weapon === "brack" ? Math.sin(Math.PI * smooth(1 - (this.nextShot - this.time) / 0.6, 0.25, 0.95)) * 0.1 : this.recoil.z * 0.7;
      if (this.time < this.nextShot || this.weapon !== "brack") g.slide.position.z = Math.max(0, cyc);
      if (this.weapon === "brack" && g.slide.position.z > 0) left = g.fore.clone().add(new THREE.Vector3(0, 0, g.slide.position.z));
    }
    if (this.throwT < 1) {
      const m = Math.sin(Math.min(1, this.throwT * 1.2) * Math.PI);
      left = g.fore.clone().add(new THREE.Vector3(-0.14 * m, 0.1 * m, -0.2 * Math.sin(this.throwT * Math.PI * 2) * m));
      rz -= m * 0.15;
      p.position.y -= m * 0.03;
    }
    p.rotation.set(rx, ry, rz, "YXZ");
    // arms: shoulders sit just under the lens
    this.arms.root.position.set(p.position.x * 0.5 - 0.02, (pistol ? -1.6 : -1.68) + p.position.y * 0.3, (pistol ? -0.06 : -0.17) + this.recoil.z * 0.5);
    this.vmScene.updateMatrixWorld(true);
    holdGun(this.arms, g, pistol, left);
    // light the weapon as if it shared the world: rotate the sun into camera space
    const q = this.camera.quaternion.clone().invert();
    (this.vmScene.children.find((o) => (o as THREE.DirectionalLight).isDirectionalLight) as THREE.DirectionalLight).position.copy(SUN).applyQuaternion(q);
    this.vmFlash.intensity *= Math.exp(-dt * 45);
    this.flash *= Math.exp(-dt * 50);
    this.vmFlash.position.copy(p.localToWorld(g.muzzle.clone()));
    this.updateFlash(g);
  }
  private flashMesh: THREE.Group | null = null;
  private updateFlash(g: GunModel) {
    if (!this.flashMesh) {
      const c = document.createElement("canvas");
      c.width = c.height = 128;
      const x = c.getContext("2d")!;
      x.translate(64, 64);
      for (let i = 0; i < 9; i++) {
        x.rotate(0.7);
        const l = 34 + ((i * 37) % 28);
        const q = x.createLinearGradient(0, 0, l, 0);
        q.addColorStop(0, "rgba(255,240,200,.9)");
        q.addColorStop(1, "rgba(255,120,30,0)");
        x.fillStyle = q;
        x.beginPath();
        x.moveTo(0, -8);
        x.lineTo(l, 0);
        x.lineTo(0, 8);
        x.fill();
      }
      const m = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, color: new THREE.Color(5, 4, 3) });
      this.flashMesh = new THREE.Group();
      const f = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.26), m);
      const s = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.12), m);
      s.rotation.y = Math.PI / 2;
      s.position.z = -0.1;
      this.flashMesh.add(f, s);
      this.gunRoot.add(this.flashMesh);
    }
    this.flashMesh.visible = this.flash > 0.25;
    this.flashMesh.position.copy(g.muzzle);
    if (this.flash > 0.9) this.flashMesh.rotation.z = Math.random() * 6;
    this.flashMesh.scale.setScalar(this.weapon === "brack" ? 1.5 : this.weapon === "pica" ? 0.7 : 1);
  }

  private render(real: number) {
    const cam = this.activeCam();
    this.worldPass.camera = cam;
    this.vmPass.enabled = cam === this.camera;
    const u = this.grade.uniforms;
    const hurt = this.phase === "play" || this.phase === "dead" ? 1 - this.me.hp / 100 : 0;
    u.hurt.value = damp(u.hurt.value, hurt * hurt, 6, real);
    u.time.value = (u.time.value + real) % 10;
    u.ads.value = cam === this.camera ? this.ads : 0;
    this.composer.render(real);

    // 2D overlay
    this.ov.hit = Math.max(0, this.ov.hit - real * 4.5);
    this.ov.dmg = this.ov.dmg.filter((d) => (d.t -= real * 0.8) > 0);
    this.ov.sweep = Math.max(0, this.sweepUntil - this.time);
    drawOverlay(this.ctx, this.ov, {
      w: innerWidth, h: innerHeight, cam, phase: this.phase, yaw: this.yaw, me: this.me, soldiers: this.soldiers, world: this.world, time: this.time,
      spread: this.sprint > 0.4 || this.reloadT >= 0 || this.busy() || this.targeting ? -1 : (this.spec.hipSpread + this.bloomSpread + Math.min(0.02, Math.hypot(this.vel.x, this.vel.z) * 0.003)) * (1 - this.me.crouch * 0.25),
      ads: this.ads, fov: this.camera.fov, objective: STAGES[this.stage], stage: this.stage, grenades: this.grenades.filter((g) => g.team === "enemy").map((g) => g.p),
      crates: this.boxes, contested: this.contested,
    });
  }

  private emit(force = false) {
    void force;
    const st = STAGES[this.stage];
    const a = this.ammo[this.weapon];
    this.onChange({
      phase: this.phase, hp: this.me.hp, weapon: this.weapon, mag: a.mag, reserve: a.reserve, slots: this.slots, frags: this.frags,
      reloading: this.reloadT >= 0, score: this.score, kills: this.kills, streak: this.streak, ready: this.ready, targeting: this.targeting,
      stage: this.stage, stageTitle: st.title, stageText: st.text, progress: this.progress, contested: this.contested,
      timer: st.type === "survive" ? Math.max(0, this.stageTimer) : null, lives: this.lives,
      prompt: this.prompt, promptFill: st.type === "plant" ? this.progress : 0, order: this.order,
      squad: this.soldiers.filter((s) => s.team === "ally").map((s) => ({ name: s.name, hp: Math.max(0, s.hp / s.maxHp), state: !s.alive ? "Down" : s.mode === "move" ? "Moving" : s.visible ? "Engaging" : "Covering" })),
      feed: [...this.feed], popups: [...this.popups], radio: this.radio, banner: this.banner,
      respawn: Math.max(0, this.respawnAt - this.time),
      stats: { accuracy: this.stats.shots ? this.stats.hits / this.stats.shots : 0, heads: this.stats.heads, time: (this.stats.end || this.time) - this.stats.start, deaths: this.stats.deaths },
    });
  }
}

/** Every sound is synthesised at runtime: no samples. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private volume = 0.7;
  private listener = { x: 0, z: 0, yaw: 0 };
  private last: Record<string, number> = {};

  start() {
    if (this.ctx) return void this.ctx.resume();
    try {
      this.ctx = new AudioContext();
    } catch {
      return;
    }
    const c = this.ctx;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 6;
    this.master = c.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(comp).connect(c.destination);
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.ambience();
  }
  setVolume(v: number) {
    this.volume = v;
    if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }
  listen(x: number, z: number, yaw: number) {
    this.listener = { x, z, yaw };
  }

  private ambience() {
    const c = this.ctx!;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 260;
    const g = c.createGain();
    g.gain.value = 0.09;
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.08;
    const lg = c.createGain();
    lg.gain.value = 0.045;
    lfo.connect(lg).connect(g.gain);
    lfo.start();
    s.connect(f).connect(g).connect(this.master);
    s.start();
  }

  /** Output node with distance falloff, stereo placement and air absorption */
  private at(gain: number, pos?: { x: number; z: number }): { node: AudioNode; t: number } | null {
    if (!this.ctx) return null;
    const c = this.ctx;
    const g = c.createGain();
    let t = c.currentTime;
    if (!pos) {
      g.gain.value = gain;
      g.connect(this.master);
      return { node: g, t };
    }
    const dx = pos.x - this.listener.x;
    const dz = pos.z - this.listener.z;
    const d = Math.hypot(dx, dz);
    if (d > 130) return null;
    g.gain.value = gain / (1 + d * 0.09);
    const right = dx * Math.cos(this.listener.yaw) - dz * Math.sin(this.listener.yaw);
    const p = c.createStereoPanner();
    p.pan.value = Math.max(-0.85, Math.min(0.85, right / (d + 2)));
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 14000 / (1 + d * 0.07);
    g.connect(f).connect(p).connect(this.master);
    t += d / 340;
    return { node: g, t };
  }
  private burst(out: AudioNode, t: number, dur: number, freq: number, vol: number, type: BiquadFilterType = "lowpass", end = freq * 0.3, q = 0.8) {
    const c = this.ctx!;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(30, end), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    s.connect(f).connect(g).connect(out);
    s.start(t, Math.random() * 1.2, dur + 0.05);
  }
  private tone(out: AudioNode, t: number, dur: number, f0: number, f1: number, vol: number, type: OscillatorType = "sine") {
    const c = this.ctx!;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + dur + 0.02);
  }
  private limit(key: string, gap: number) {
    const now = performance.now();
    if (now - (this.last[key] ?? 0) < gap) return true;
    this.last[key] = now;
    return false;
  }

  shot(id: string, pos?: { x: number; z: number }) {
    if (pos && this.limit("shot", 28)) return;
    const o = this.at(pos ? 0.75 : 0.62, pos);
    if (!o) return;
    const heavy = id === "brack" ? 1.5 : id === "pica" ? 0.75 : 1;
    const r = 0.94 + Math.random() * 0.12;
    this.burst(o.node, o.t, 0.045, 6500 * r, 0.9, "highpass", 2500);
    this.burst(o.node, o.t, 0.13 * heavy, 2600 * r, 1.0 * heavy, "lowpass", 300);
    this.burst(o.node, o.t + 0.02, 0.5 * heavy, 750, 0.24 * heavy, "lowpass", 130);
    this.tone(o.node, o.t, 0.12 * heavy, 170 * r, 42, 0.9 * heavy);
  }
  boom(pos: { x: number; z: number }, size = 1) {
    const o = this.at(1.5 * size, pos);
    if (!o) return;
    this.burst(o.node, o.t, 0.16, 5000, 1, "lowpass", 600);
    this.burst(o.node, o.t, 1.5, 900, 1.1, "lowpass", 60);
    this.burst(o.node, o.t + 0.25, 2.2, 300, 0.35, "lowpass", 50);
    this.tone(o.node, o.t, 0.8, 95, 24, 1.4);
  }
  impact(pos: { x: number; z: number }) {
    if (this.limit("impact", 45)) return;
    const o = this.at(0.3, pos);
    if (o) this.burst(o.node, o.t, 0.07, 1800 + Math.random() * 2600, 0.8, "bandpass", 700, 1.4);
  }
  whiz() {
    if (this.limit("whiz", 90)) return;
    const o = this.at(0.3);
    if (o) this.burst(o.node, o.t, 0.12, 5200, 0.6, "bandpass", 1500, 5);
  }
  hit(head: boolean) {
    const o = this.at(0.35);
    if (!o) return;
    this.tone(o.node, o.t, 0.05, head ? 1900 : 1250, head ? 1500 : 950, 0.6, "triangle");
    if (head) this.tone(o.node, o.t + 0.045, 0.08, 2500, 2300, 0.4, "triangle");
  }
  kill() {
    const o = this.at(0.4);
    if (!o) return;
    this.tone(o.node, o.t, 0.1, 620, 590, 0.6, "triangle");
    this.tone(o.node, o.t + 0.07, 0.18, 930, 910, 0.5, "triangle");
  }
  hurt() {
    const o = this.at(0.6);
    if (!o) return;
    this.tone(o.node, o.t, 0.16, 150, 55, 0.9);
    this.burst(o.node, o.t, 0.09, 900, 0.5);
  }
  click(f = 2200, vol = 0.3) {
    const o = this.at(vol);
    if (!o) return;
    this.burst(o.node, o.t, 0.03, f, 1, "bandpass", f * 0.6, 3);
    this.tone(o.node, o.t, 0.03, f * 0.4, f * 0.2, 0.25, "square");
  }
  step(run: boolean) {
    const o = this.at(run ? 0.2 : 0.11);
    if (!o) return;
    this.burst(o.node, o.t, 0.08, 700 + Math.random() * 350, 0.8, "lowpass", 160);
    this.burst(o.node, o.t + 0.015, 0.05, 3000, 0.16, "bandpass", 1800, 1);
  }
  radio() {
    const o = this.at(0.09);
    if (!o) return;
    this.tone(o.node, o.t, 0.05, 1500, 1500, 0.6, "square");
    this.burst(o.node, o.t + 0.05, 0.14, 2400, 0.7, "bandpass", 2000, 2);
  }
  objective(win = false) {
    const o = this.at(0.3);
    if (!o) return;
    const notes = win ? [294, 370, 440, 587] : [294, 440];
    notes.forEach((n, i) => {
      this.tone(o.node, o.t + i * 0.16, 0.9, n, n, 0.4, "triangle");
      this.tone(o.node, o.t + i * 0.16, 0.9, n / 2, n / 2, 0.3);
    });
  }
  whistle(pos: { x: number; z: number }, dur: number) {
    const o = this.at(0.5, pos);
    if (o) this.tone(o.node, o.t, dur, 1500, 420, 0.25);
  }
  heartbeat() {
    if (this.limit("heart", 780)) return;
    const o = this.at(0.6);
    if (!o) return;
    this.tone(o.node, o.t, 0.11, 62, 38, 0.9);
    this.tone(o.node, o.t + 0.17, 0.12, 54, 34, 0.6);
  }
}

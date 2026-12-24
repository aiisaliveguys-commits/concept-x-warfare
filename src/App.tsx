import { useEffect, useRef, useState, type ReactNode } from "react";
import { loadAssets } from "./game/assets";
import { Engine, type Difficulty, type Snapshot } from "./game/engine";
import { Hud, TouchControls } from "./Hud";
import { cn } from "./utils/cn";

const LEVELS: { id: Difficulty; name: string; note: string }[] = [
  { id: "recruit", name: "Recruit", note: "Poor enemy aim, light damage" },
  { id: "regular", name: "Regular", note: "A fair fight" },
  { id: "veteran", name: "Veteran", note: "Sharp aim, more of them" },
];
const CONTROLS: [string, string][] = [
  ["W A S D", "Move"], ["Shift", "Sprint"], ["C", "Crouch, or slide while sprinting"], ["Space", "Jump"],
  ["Mouse", "Look, left fires, right aims"], ["R", "Reload"], ["1 2 3", "Weapons"], ["G", "Throw frag"],
  ["V", "Melee"], ["F", "Use"], ["Z", "Squad orders"], ["4 5 6", "Support"], ["O", "Orbit camera"], ["Esc", "Pause"],
];
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export default function App() {
  const gl = useRef<HTMLCanvasElement>(null);
  const ov = useRef<HTMLCanvasElement>(null);
  const eng = useRef<Engine | null>(null);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [load, setLoad] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState<Difficulty>("regular");
  const [sens, setSens] = useState(1);
  const [vol, setVol] = useState(0.7);
  const [coarse] = useState(() => matchMedia("(pointer: coarse)").matches);

  useEffect(() => {
    let dead = false;
    Promise.all([loadAssets((p) => !dead && setLoad(p)), document.fonts.load("700 20px 'Saira Condensed'").catch(() => null)])
      .then(([assets]) => {
        if (dead || !gl.current || !ov.current) return;
        const e = new Engine(gl.current, ov.current, assets);
        eng.current = e;
        e.onChange = setSnap;
        if (import.meta.env.DEV || location.hash === "#debug") (window as unknown as { engine: Engine }).engine = e;
      })
      .catch((e: unknown) => {
        console.error(e);
        if (!dead) setError("The battlefield couldn't start. This game needs WebGL 2. Turn on hardware acceleration in your browser settings, then reload.");
      });
    return () => {
      dead = true;
      eng.current?.dispose();
      eng.current = null;
    };
  }, []);
  useEffect(() => { if (eng.current) eng.current.sensitivity = sens; }, [sens, snap?.phase]);
  useEffect(() => eng.current?.sound.setVolume(vol), [vol, snap?.phase]);

  const e = eng.current;
  const phase = snap?.phase;
  const settings = (
    <div className="flex flex-col gap-3 sm:flex-row sm:gap-8">
      <Slider label="Look speed" min={0.3} max={2.5} value={sens} set={setSens} />
      <Slider label="Volume" min={0} max={1} value={vol} set={setVol} />
    </div>
  );

  return (
    <main className="fixed inset-0 overflow-hidden bg-ink">
      <canvas ref={gl} className="absolute inset-0 h-full w-full" />
      <canvas ref={ov} className="absolute inset-0 h-full w-full touch-none" />

      {!snap && (
        <div className="absolute inset-0 flex flex-col justify-end bg-ink p-8 md:p-14">
          <h1 className="font-display text-6xl font-bold leading-none md:text-8xl">Saltline</h1>
          {error ? <p className="mt-4 max-w-lg text-lg text-ember">{error}</p> : (
            <>
              <p className="mt-3 text-bone/80">Loading Port Veyra</p>
              <div className="mt-4 h-1 max-w-md bg-bone/15"><div className="h-full bg-lamp transition-[width]" style={{ width: `${load * 100}%` }} /></div>
              <p className="mt-3 text-xs font-semibold uppercase tracking-[0.35em] text-bone/60">by Concept X</p>
            </>
          )}
        </div>
      )}

      {phase === "menu" && e && (
        <div className="pointer-events-none absolute inset-0 overflow-y-auto bg-gradient-to-r from-ink/90 via-ink/50 to-transparent">
          <div className="flex min-h-full max-w-xl flex-col justify-end gap-7 p-6 md:p-14">
            <header>
              <p className="mb-2 text-sm font-semibold uppercase tracking-[0.35em] text-lamp">Concept X presents</p>
              <h1 className="font-display text-7xl font-bold leading-[0.85] md:text-9xl">Saltline</h1>
              <p className="mt-4 max-w-md text-lg leading-relaxed text-bone/90">The Ashmark Legion holds Port Veyra. Lead Kestrel Squad up the tram street, cut their relay and reach the boats.</p>
            </header>
            <div className="pointer-events-auto">
              <div className="grid grid-cols-3 gap-px bg-bone/25" role="radiogroup" aria-label="Difficulty">
                {LEVELS.map((l) => (
                  <button key={l.id} role="radio" aria-checked={level === l.id} onClick={() => setLevel(l.id)}
                    className={cn("p-3 text-left transition-colors", level === l.id ? "bg-bone text-ink" : "bg-ink/85 hover:bg-ink/60")}>
                    <span className="block font-display text-xl font-bold leading-tight">{l.name}</span>
                    <span className="mt-0.5 block text-[13px] leading-snug opacity-85">{l.note}</span>
                  </button>
                ))}
              </div>
              <button onClick={() => e.start(level)} className="mt-3 w-full bg-ember py-4 font-display text-3xl font-bold text-ink transition-colors hover:bg-lamp">Deploy</button>
            </div>
            <div className="pointer-events-auto">{settings}</div>
            {!coarse && (
              <details className="pointer-events-auto">
                <summary className="cursor-pointer font-display text-lg font-semibold">Controls</summary>
                <div className="mt-3"><Controls /></div>
              </details>
            )}
            <p className="pointer-events-none text-xs uppercase tracking-[0.3em] text-bone/50">Concept X</p>
          </div>
        </div>
      )}

      {snap && phase === "play" && <Hud s={snap} coarse={coarse} />}
      {snap && e && phase === "play" && coarse && <TouchControls e={e} s={snap} />}

      {phase === "orbit" && e && (
        <div className="hud pointer-events-none absolute inset-x-0 bottom-0 flex flex-wrap items-end justify-between gap-4 p-6 md:p-10">
          <div>
            <h2 className="font-display text-4xl font-bold leading-none">Orbit camera</h2>
            <p className="mt-2 max-w-md text-bone/90">Time is slowed. Drag to orbit, scroll or pinch to zoom, right-drag to pan.</p>
          </div>
          <Btn onClick={() => e.resume()}>Back to the fight{coarse ? "" : " (O)"}</Btn>
        </div>
      )}

      {phase === "paused" && e && (
        <Panel title="Paused">
          <div className="flex flex-wrap gap-3">
            <Btn onClick={() => e.resume()}>Resume</Btn>
            <Btn quiet onClick={() => { e.resume(); e.toggleOrbit(); }}>Orbit camera</Btn>
            <Btn quiet onClick={() => e.toMenu()}>Leave battle</Btn>
          </div>
          {settings}
          {!coarse && <Controls />}
        </Panel>
      )}

      {phase === "dead" && snap && (
        <div className="hud pointer-events-none absolute inset-x-0 bottom-[14%] text-center">
          <h2 className="font-display text-6xl font-bold leading-none text-ember md:text-7xl">You're down</h2>
          <p className="mt-3 text-lg">Back in {Math.ceil(snap.respawn)}. {snap.lives === 0 ? "This is your last life." : `${snap.lives} ${snap.lives === 1 ? "life" : "lives"} left after this one.`}</p>
        </div>
      )}

      {(phase === "won" || phase === "lost") && snap && e && (
        <Panel title={phase === "won" ? "Port Veyra is open" : "The line broke"}>
          <p className="max-w-md text-lg text-bone/90">{phase === "won" ? "Kestrel Squad is on the boats and the relay is scrap." : `You were stopped at "${snap.stageTitle}". The Ashmark still hold the harbour.`}</p>
          <dl className="grid grid-cols-3 gap-x-8 gap-y-4 font-display">
            {([["Score", snap.score.toLocaleString()], ["Kills", snap.kills], ["Headshots", snap.stats.heads], ["Accuracy", `${Math.round(snap.stats.accuracy * 100)}%`], ["Deaths", snap.stats.deaths], ["Time", clock(snap.stats.time)]] as const).map(([k, v]) => (
              <div key={k}><dt className="text-base text-bone/80">{k}</dt><dd className="text-4xl font-bold leading-none tabular-nums">{v}</dd></div>
            ))}
          </dl>
          <div className="flex gap-3"><Btn onClick={() => e.start(level)}>Fight again</Btn><Btn quiet onClick={() => e.toMenu()}>Main menu</Btn></div>
          <p className="text-xs uppercase tracking-[0.3em] text-bone/50">Concept X</p>
        </Panel>
      )}
    </main>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-y-auto bg-gradient-to-r from-ink/95 via-ink/65 to-transparent">
      <div className="pointer-events-auto flex min-h-full max-w-xl flex-col justify-center gap-7 p-6 md:p-14">
        <h2 className="font-display text-6xl font-bold leading-none md:text-7xl">{title}</h2>
        {children}
      </div>
    </div>
  );
}
function Btn({ children, onClick, quiet }: { children: ReactNode; onClick: () => void; quiet?: boolean }) {
  return (
    <button onClick={onClick} className={cn("pointer-events-auto px-6 py-3 font-display text-xl font-bold transition-colors [text-shadow:none]", quiet ? "border border-bone/50 bg-ink/50 hover:bg-bone hover:text-ink" : "bg-ember text-ink hover:bg-lamp")}>
      {children}
    </button>
  );
}
function Slider({ label, value, set, min, max }: { label: string; value: number; set: (v: number) => void; min: number; max: number }) {
  return (
    <label className="flex flex-1 items-center gap-3 text-[15px]">
      <span className="whitespace-nowrap">{label}</span>
      <input type="range" min={min} max={max} step={0.05} value={value} onChange={(e) => set(+e.target.value)} className="h-6 w-full accent-lamp" />
    </label>
  );
}
function Controls() {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
      {CONTROLS.map(([k, v]) => (
        <div key={k} className="flex gap-3"><dt className="w-16 shrink-0 font-display text-[15px] font-bold text-lamp">{k}</dt><dd className="text-bone/90">{v}</dd></div>
      ))}
    </dl>
  );
}

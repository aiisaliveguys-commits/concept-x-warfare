import { useRef, type PointerEvent as RPointer, type ReactNode } from "react";
import { SUPPORTS, type Engine, type Snapshot } from "./game/engine";
import { WEAPONS } from "./game/weapons";
import { cn } from "./utils/cn";

const ORDER = { follow: "Follow me", hold: "Hold position", push: "Push objective" };
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function Hud({ s, coarse }: { s: Snapshot; coarse: boolean }) {
  const w = WEAPONS[s.weapon];
  const low = s.mag <= w.mag * 0.25;
  return (
    <div className="hud pointer-events-none absolute inset-0 font-display">
      {/* objective, under the map */}
      <div className="absolute left-6 top-[142px] w-52 md:top-[206px] md:w-64">
        <div className="text-lg font-bold leading-tight text-lamp">{s.stageTitle}</div>
        <div className="text-[15px] leading-snug text-bone/90">{s.stageText}</div>
        {(s.progress > 0 || s.timer !== null) && (
          <div className="mt-2">
            <div className="h-1.5 bg-black/45">
              <div className={cn("h-full", s.contested ? "bg-ember" : "bg-lamp")} style={{ width: `${Math.min(100, s.progress * 100)}%` }} />
            </div>
            <div className="mt-1 flex justify-between text-sm font-semibold">
              <span className={s.contested ? "text-ember" : ""}>
                {s.contested ? (s.timer !== null ? "Get back to the plaza" : "Contested") : s.timer !== null ? "Holding" : `${Math.round(s.progress * 100)}%`}
              </span>
              {s.timer !== null && <span className="tabular-nums">{clock(s.timer)}</span>}
            </div>
          </div>
        )}
      </div>

      {/* kill feed */}
      <div className="absolute right-6 top-6 hidden flex-col items-end gap-1 text-[15px] font-semibold md:flex">
        {s.feed.map((f) => (
          <div key={f.id} className="a-rise bg-ink/55 px-2.5 py-0.5">
            <span className={f.ally ? "text-tide" : "text-ember"}>{f.killer}</span>
            <span className="mx-2 text-bone/75">{f.weapon}{f.head ? " (head)" : ""}</span>
            <span className={f.ally ? "text-ember" : "text-tide"}>{f.victim}</span>
          </div>
        ))}
      </div>

      {s.banner && (
        <div key={s.banner.id} className="a-banner absolute inset-x-0 top-[17%] text-center">
          <div className="text-4xl font-bold leading-none md:text-6xl">{s.banner.title}</div>
          <div className="mt-2 text-lg font-medium text-bone/90 md:text-xl">{s.banner.sub}</div>
        </div>
      )}

      {/* score events beside the reticle */}
      <div className="absolute left-1/2 top-1/2 ml-14 -mt-16 flex flex-col-reverse md:ml-24">
        {s.popups.map((p) => (
          <div key={p.id} className="a-popup text-lg font-semibold leading-tight">
            {p.pts > 0 && <span className="mr-2 font-bold text-lamp">+{p.pts}</span>}
            {p.text}
          </div>
        ))}
      </div>

      {s.prompt && (
        <div className="absolute inset-x-0 top-[62%] flex flex-col items-center">
          <div className="bg-ink/65 px-4 py-1.5 text-xl font-semibold">{coarse ? s.prompt.replace(/ F /, " Use ") : s.prompt}</div>
          {s.promptFill > 0 && <div className="mt-1.5 h-1.5 w-56 bg-black/50"><div className="h-full bg-lamp" style={{ width: `${s.promptFill * 100}%` }} /></div>}
        </div>
      )}
      {s.targeting && <div className="absolute inset-x-0 top-[62%] text-center text-xl font-semibold text-ember">Aim at the ground, then fire to call Rainfall</div>}
      {!s.prompt && !s.targeting && s.mag === 0 && !s.reloading && (
        <div className="absolute inset-x-0 top-[62%] text-center text-xl font-semibold text-ember">{s.reserve ? "Reload" : "Out of ammo. Switch weapon"}</div>
      )}

      {s.radio && (
        <div key={s.radio.id} className={cn("a-rise absolute inset-x-0 mx-auto max-w-xl px-6 text-center font-body text-[15px] font-medium md:bottom-[13%] md:text-lg", coarse ? "bottom-[47%]" : "bottom-[22%]")}>
          <span className="text-tide">{s.radio.who}: </span>{s.radio.text}
        </div>
      )}

      {/* squad */}
      <div className={cn("absolute bottom-6 left-6 w-44", coarse && "hidden")}>
        {s.squad.map((m) => (
          <div key={m.name} className="mb-2">
            <div className="flex justify-between text-[15px] font-semibold leading-tight">
              <span className={m.state === "Down" ? "text-ember" : "text-tide"}>{m.name}</span>
              <span className="text-bone/80">{m.state}</span>
            </div>
            <div className="mt-0.5 h-1 bg-black/45"><div className="h-full bg-tide" style={{ width: `${m.hp * 100}%` }} /></div>
          </div>
        ))}
        <div className="mt-3 text-[15px] font-medium text-bone/90"><Key>Z</Key> {ORDER[s.order]}</div>
      </div>

      {/* weapon block */}
      <div className={cn("absolute right-6 text-right", coarse ? "top-6" : "bottom-6")}>
        {!coarse && (
          <div className="mb-4 flex flex-col items-end gap-1">
            {SUPPORTS.map((u) => {
              const on = s.ready.includes(u.id);
              return (
                <div key={u.id} className={cn("flex items-center gap-2 text-[15px] font-semibold", on ? "text-lamp" : "text-bone/75")}>
                  <span>{u.name}</span>
                  <span className="w-14 tabular-nums">{on ? "Ready" : `${Math.min(s.streak, u.need)} / ${u.need}`}</span>
                  <Key lit={on}>{u.key}</Key>
                </div>
              );
            })}
          </div>
        )}
        <div className="flex items-end justify-end gap-2 leading-none">
          <span className={cn("text-6xl font-bold tabular-nums md:text-7xl", low && "text-ember")}>{s.mag}</span>
          <span className="mb-1.5 text-2xl font-medium tabular-nums text-bone/85">{s.reserve}</span>
        </div>
        <div className="mt-1 text-lg font-semibold">{w.name} <span className="font-medium text-bone/80">{s.reloading ? "Reloading" : w.kind}</span></div>
        <div className="text-[15px] font-medium text-bone/90">Frags {s.frags}<span className="ml-4">Score {s.score.toLocaleString()}</span></div>
      </div>

      {s.hp < 99 && (
        <div className="absolute bottom-6 left-1/2 w-56 -translate-x-1/2">
          <div className="h-1.5 bg-black/50"><div className={cn("h-full", s.hp < 38 ? "bg-ember" : "bg-bone")} style={{ width: `${s.hp}%` }} /></div>
          {s.hp < 38 && <div className="mt-1 text-center text-base font-semibold text-ember">Get to cover</div>}
        </div>
      )}
    </div>
  );
}

function Key({ children, lit }: { children: ReactNode; lit?: boolean }) {
  return <span className={cn("inline-block min-w-6 border px-1.5 text-center text-sm font-bold leading-5", lit ? "border-lamp bg-lamp text-ink [text-shadow:none]" : "border-bone/50")}>{children}</span>;
}

/** Touch layout: left thumb moves, right side looks, buttons act */
export function TouchControls({ e, s }: { e: Engine; s: Snapshot }) {
  const stick = useRef<{ id: number; x: number; y: number } | null>(null);
  const knob = useRef<HTMLDivElement>(null);
  const eye = useRef<{ id: number; x: number; y: number } | null>(null);
  const move = (x: number, y: number) => {
    e.setTouch({ x, y });
    if (knob.current) knob.current.style.transform = `translate(${x * 38}px, ${y * 38}px)`;
  };
  const drag = (ev: RPointer) => {
    if (eye.current?.id !== ev.pointerId) return;
    e.look((ev.clientX - eye.current.x) * 2.2, (ev.clientY - eye.current.y) * 2.2);
    eye.current = { id: ev.pointerId, x: ev.clientX, y: ev.clientY };
  };
  const btn = "pointer-events-auto absolute grid place-items-center rounded-full border border-bone/50 bg-ink/45 font-display text-[15px] font-semibold active:bg-bone active:text-ink touch-none select-none";
  const tap = (code: string) => ({ onPointerDown: () => e.press(code), onPointerUp: () => e.release(code), onPointerCancel: () => e.release(code) });
  return (
    <div className="absolute inset-0 touch-none">
      <div
        className="absolute inset-y-0 right-0 w-1/2 touch-none"
        onPointerDown={(ev) => { eye.current = { id: ev.pointerId, x: ev.clientX, y: ev.clientY }; ev.currentTarget.setPointerCapture(ev.pointerId); }}
        onPointerMove={drag}
        onPointerUp={() => (eye.current = null)}
      />
      <div
        className="absolute bottom-8 left-6 grid h-32 w-32 touch-none place-items-center rounded-full border border-bone/40 bg-ink/35"
        onPointerDown={(ev) => { const r = ev.currentTarget.getBoundingClientRect(); stick.current = { id: ev.pointerId, x: r.x + r.width / 2, y: r.y + r.height / 2 }; ev.currentTarget.setPointerCapture(ev.pointerId); }}
        onPointerMove={(ev) => {
          const o = stick.current;
          if (o?.id !== ev.pointerId) return;
          const dx = (ev.clientX - o.x) / 50, dy = (ev.clientY - o.y) / 50, l = Math.max(1, Math.hypot(dx, dy));
          move(dx / l, dy / l);
        }}
        onPointerUp={() => { stick.current = null; move(0, 0); }}
        onPointerCancel={() => { stick.current = null; move(0, 0); }}
      >
        <div ref={knob} className="h-12 w-12 rounded-full bg-bone/70" />
      </div>
      <button className={cn(btn, "bottom-16 right-6 h-20 w-20 border-ember text-lg")}
        onPointerDown={(ev) => { eye.current = { id: ev.pointerId, x: ev.clientX, y: ev.clientY }; ev.currentTarget.setPointerCapture(ev.pointerId); e.setTouch({ fire: true }); }}
        onPointerMove={drag} onPointerUp={() => { eye.current = null; e.setTouch({ fire: false }); }} onPointerCancel={() => { eye.current = null; e.setTouch({ fire: false }); }}>Fire</button>
      <Aim e={e} className={cn(btn, "bottom-40 right-6 h-14 w-14")} />
      <button className={cn(btn, "bottom-28 right-28 h-14 w-14")} {...tap("KeyR")}>Load</button>
      <button className={cn(btn, "bottom-10 right-28 h-14 w-14")} {...tap("KeyC")}>Duck</button>
      <button className={cn(btn, "bottom-44 right-24 h-12 w-12")} {...tap("Space")}>Jump</button>
      <button className={cn(btn, "bottom-56 right-6 h-12 w-12")} {...tap("KeyG")}>Frag</button>
      <button className={cn(btn, "bottom-56 right-20 h-12 w-12")} onPointerDown={() => e.press(s.weapon === "tern" ? "Digit2" : s.weapon === "brack" ? "Digit3" : "Digit1")}>Swap</button>
      {s.prompt && <button className={cn(btn, "bottom-44 left-14 h-14 w-14 border-lamp")} {...tap("KeyF")}>Use</button>}
      <button className={cn(btn, "left-6 top-60 h-11 w-16")} onPointerDown={() => e.pause()}>Pause</button>
      <button className={cn(btn, "left-24 top-60 h-11 w-16")} onPointerDown={() => e.toggleOrbit()}>Orbit</button>
      {SUPPORTS.filter((u) => s.ready.includes(u.id)).map((u, i) => (
        <button key={u.id} className={cn(btn, "right-6 h-11 w-28 border-lamp text-lamp")} style={{ top: 160 + i * 52 }} onPointerDown={() => e.support(u.id)}>{u.name}</button>
      ))}
    </div>
  );
}
function Aim({ e, className }: { e: Engine; className: string }) {
  const on = useRef(false);
  return <button className={className} onPointerDown={() => { on.current = !on.current; e.setTouch({ ads: on.current }); }}>Aim</button>;
}

import { useRef, type PointerEvent, type ReactNode } from "react";
import { AUTO_LOOP_BEATS, formatTime } from "../audio/math";
import { SAMPLE_NAMES } from "../audio/samples";
import { cueDown, cueUp, jogEnd, jogMove, jogStart, keyLock, padDown, padUp, position, setPadMode, setTempo, sync, togglePlay, toggleShiftLatch } from "../dj";
import { useStore, type DeckState, type PadMode } from "../store";
import { Fader, LedButton, ShiftLabel } from "./controls";
import { useDeckDrop, useFrame } from "./hooks";
import { KEYS } from "../keys";
import { PlayPause, ToStart } from "./icons";

const MODES: [PadMode, string, string?][] = [
  ["hot-cue", "HOT CUE", "HOTCUE 5-8"],
  ["auto-loop", "AUTO LOOP", "ROLL"],
  ["manual-loop", "MANUAL LOOP"],
  ["sampler", "SAMPLER"],
];
const MANUAL = ["IN", "OUT", "EXIT", "1/2X"];

function padState(d: DeckState, n: number): { label: string; lit: boolean } {
  switch (d.padMode) {
    case "hot-cue": {
      const cue = d.hotCues[d.hotCueBank * 4 + n];
      return { label: cue === null ? String(d.hotCueBank * 4 + n + 1) : formatTime(cue), lit: cue !== null };
    }
    case "auto-loop": {
      const beats = AUTO_LOOP_BEATS[n];
      return { label: `${beats} BEAT${beats > 1 ? "S" : ""}`, lit: !!d.loop?.active && d.loop.beats === beats };
    }
    case "manual-loop":
      return { label: MANUAL[n], lit: (n === 0 && d.loopIn !== null) || (n === 2 && !!d.loop?.active) };
    case "sampler":
      return { label: SAMPLE_NAMES[n], lit: false };
  }
}

function Jog({ i }: { i: number }) {
  const jog = useRef<HTMLDivElement>(null);
  const last = useRef<number | null>(null);
  const touched = useStore((s) => s.decks[i].trackId !== null);

  useFrame(() => {
    // 33⅓ rpm = 200° per second of track time.
    jog.current?.style.setProperty("--jog-angle", `${(position(i) * 200) % 360}deg`);
  });

  const angle = (e: PointerEvent) => {
    const r = jog.current!.getBoundingClientRect();
    return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
  };

  return (
    <div
      ref={jog}
      className="jog"
      onPointerDown={(e) => {
        if (!touched) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.toggleAttribute("data-touched", true);
        last.current = angle(e);
        jogStart(i);
      }}
      onPointerMove={(e) => {
        if (last.current === null) return;
        const a = angle(e);
        let delta = a - last.current;
        if (delta > Math.PI) delta -= 2 * Math.PI;
        if (delta < -Math.PI) delta += 2 * Math.PI;
        last.current = a;
        jogMove(i, delta / (2 * Math.PI));
      }}
      onPointerUp={(e) => {
        if (last.current === null) return;
        last.current = null;
        e.currentTarget.removeAttribute("data-touched");
        jogEnd(i);
      }}
      onPointerCancel={(e) => {
        last.current = null;
        e.currentTarget.removeAttribute("data-touched");
        jogEnd(i);
      }}
    >
      <span className="jog-ring" />
      <span className="jog-platter">
        <span className="jog-marker" />
      </span>
      <span className="jog-hub" />
      <span className="jog-cap">{i ? "B" : "A"}</span>
    </div>
  );
}

function Transport({ kind, tag, keycap, pressed, shift, onDown, onUp }: { kind: string; tag: ReactNode; keycap: string; pressed?: boolean; shift?: ReactNode; onDown: () => void; onUp?: () => void }) {
  return (
    <button
      type="button"
      className="transport-button"
      data-kind={kind}
      data-pressed={pressed || undefined}
      aria-pressed={pressed}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        onDown();
      }}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onKeyDown={(e) => {
        if ((e.key === "Enter" || e.key === " ") && !e.repeat) {
          e.preventDefault();
          onDown();
        }
      }}
      onKeyUp={(e) => (e.key === "Enter" || e.key === " ") && onUp?.()}
    >
      <span className="transport-tag">{tag}</span>
      {shift && <span className="transport-shift">{shift}</span>}
      <kbd className="keycap">{keycap}</kbd>
    </button>
  );
}

export function Deck({ i }: { i: number }) {
  const d = useStore((s) => s.decks[i]);
  const shiftKey = useStore((s) => s.shiftKey);
  const keys = KEYS[i];
  const shift = shiftKey || d.shiftLatch;
  const { over, handlers } = useDeckDrop(i);
  const side = i ? "right" : "left";

  return (
    <section className="deck" data-deck={i + 1} data-side={side} data-drag-over={over || undefined} {...handlers}>
      <div className="deck-rail">
        <div className="tempo">
          <span className="print">TEMPO</span>
          <div className="tempo-scale">
            {i === 1 && <Fader label={`Deck B tempo`} value={d.tempo} min={-1} max={1} reset={0} invert length={270} ticks={16} onChange={(v) => setTempo(i, v)} />}
            <span className="tempo-marks" aria-hidden>
              <span>+</span>
              <span>0</span>
              <span>−</span>
            </span>
            {i === 0 && <Fader label={`Deck A tempo`} value={d.tempo} min={-1} max={1} reset={0} invert length={270} ticks={16} onChange={(v) => setTempo(i, v)} />}
          </div>
        </div>
        <div className="rail-button">
          <span className="print">KEY LOCK</span>
          <LedButton label="Key lock" pressed={d.keyLock} onClick={() => keyLock(i)} />
          <ShiftLabel active={shift}>TEMPO RANGE</ShiftLabel>
        </div>
        <div className="rail-spacer" />
        <div className="model-plate">
          {i === 1 && (
            <>
              <span className="print print-dim">PERFORMANCE</span>
              <span className="print print-dim">DJ CONTROLLER</span>
              <strong>Two Deck</strong>
            </>
          )}
        </div>
      </div>
      <div className="deck-main">
        <div className="jog-field">
          <div className="jog-frame">
            <span className="jog-label print print-dim" data-pos="search">
              − <ShiftLabel active={shift}>SEARCH</ShiftLabel> +
            </span>
            <Jog i={i} />
            <span className="jog-label print print-dim" data-pos="rev">
              − REV
            </span>
            <span className="jog-label print print-dim" data-pos="fwd">
              FWD +
            </span>
          </div>
        </div>
        <div className="deck-perform">
          <div className="pads">
            {MODES.map(([mode, label]) => (
              <button key={mode} type="button" className="mode-button" data-mode={mode} aria-pressed={d.padMode === mode} data-active={d.padMode === mode || undefined} onClick={() => setPadMode(i, mode)}>
                {label}
              </button>
            ))}
            {MODES.map(([mode, , shiftLabel], n) => (
              <div className="pad-sub" key={mode}>
                <span className="print print-dim">{MANUAL[n]}</span>
                {shiftLabel && <ShiftLabel active={shift || (mode === "hot-cue" ? d.hotCueBank === 1 : d.roll)}>{shiftLabel}</ShiftLabel>}
              </div>
            ))}
            {keys.pads.map((key, n) => {
              const pad = padState(d, n);
              return (
                <button
                  key={key}
                  type="button"
                  className="pad"
                  data-mode={d.padMode}
                  data-lit={pad.lit || undefined}
                  aria-label={`Deck ${i ? "B" : "A"} pad ${n + 1}: ${pad.label}`}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    padDown(i, n);
                  }}
                  onPointerUp={() => padUp(i, n)}
                  onPointerCancel={() => padUp(i, n)}
                >
                  <kbd className="keycap">{key}</kbd>
                  <span className="pad-label">{pad.label}</span>
                </button>
              );
            })}
          </div>
          <div className="transport">
            <Transport kind="play" tag={<PlayPause />} keycap={keys.play} pressed={d.playing && !d.previewing} onDown={() => togglePlay(i)} />
            <Transport
              kind="cue"
              tag="CUE"
              keycap={keys.cue}
              pressed={d.previewing}
              shift={
                <ShiftLabel active={shift}>
                  <ToStart />
                </ShiftLabel>
              }
              onDown={() => cueDown(i)}
              onUp={() => cueUp(i)}
            />
            <Transport kind="sync" tag="SYNC" keycap={keys.sync} pressed={d.sync} shift={<ShiftLabel active={shift}>OFF</ShiftLabel>} onDown={() => sync(i)} />
            <Transport kind="shift" tag="SHIFT" keycap="⇧" pressed={shift} onDown={() => toggleShiftLatch(i)} />
          </div>
        </div>
      </div>
    </section>
  );
}

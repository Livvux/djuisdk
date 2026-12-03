import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { boot, getEngine, setHelp } from "./dj";
import { setState, useStore } from "./store";
import { useKeyboard } from "./keyboard";
import { Center } from "./components/Center";
import { Deck } from "./components/Deck";
import { KEYS } from "./keys";
import { Display } from "./components/Display";
import { Mixer } from "./components/Mixer";
import { Close } from "./components/icons";

const WIDTH = 1517;
const HEIGHT = 1120;

function useStageScale() {
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / (WIDTH + 48), window.innerHeight / (HEIGHT + 48)));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return scale;
}

function Shortcuts() {
  const open = useStore((s) => s.help);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    if (!open && dialog.current?.open) dialog.current.close();
  }, [open]);

  const row = (label: string, keys: string[], note?: string) => (
    <li key={label}>
      <span>
        {label}
        {note && <em>{note}</em>}
      </span>
      <span className="shortcut-keys">
        {keys.map((k) => (
          <kbd key={k}>{k}</kbd>
        ))}
      </span>
    </li>
  );

  return (
    <dialog ref={dialog} className="shortcuts" aria-labelledby="shortcuts-title" onClose={() => setHelp(false)} onClick={(e) => e.target === e.currentTarget && setHelp(false)}>
      <div className="shortcuts-head">
        <h2 id="shortcuts-title" className="shortcuts-title">
          Keyboard shortcuts
        </h2>
        <button type="button" className="screen-button" aria-label="Close" onClick={() => setHelp(false)}>
          <Close />
        </button>
      </div>
      <p className="shortcuts-description">
        Each control's key is printed on it. The small colored labels are second functions: hold Shift while you press, or tap a deck's SHIFT button first.
      </p>
      <div className="shortcuts-grid">
        {KEYS.map((k, i) => (
          <section key={i} data-deck={i + 1}>
            <h3>Deck {i ? "B" : "A"}</h3>
            <ul>
              {row("Play / pause", [k.play])}
              {row("Cue", [k.cue], "hold to preview, Shift jumps to start")}
              {row("Sync", [k.sync], "Shift turns it off")}
              {row("Pads 1–4", k.pads, "hot cues, loops or samples")}
              {row("Pitch bend − / +", k.bend, "nudge to line up beats")}
            </ul>
          </section>
        ))}
        <section>
          <h3>Mixer and library</h3>
          <ul>
            {row("Crossfader", ["←", "→"], "Shift moves it further")}
            {row("Browse the library", ["↑", "↓"])}
            {row("Load to deck A / B", ["[", "]"])}
            {row("Show effects", ["F"])}
            {row("This list", ["?"])}
          </ul>
        </section>
        <section>
          <h3>Mouse</h3>
          <ul>
            {row("Knobs and faders", ["Drag"], "double-click resets, Shift for fine control")}
            {row("Jog wheel", ["Drag"], "scratch; with Shift, search")}
            {row("Load a track", ["Drop"], "files or library rows onto a deck")}
          </ul>
        </section>
      </div>
    </dialog>
  );
}

export default function App() {
  const scale = useStageScale();
  const error = useStore((s) => s.error);
  const ready = useStore((s) => s.ready);
  useKeyboard();

  useEffect(() => {
    void boot();
  }, []);

  return (
    <main className="stage" onPointerDownCapture={() => getEngine()?.resume()}>
      <div className="stage-scaler" style={{ width: WIDTH, height: HEIGHT, transform: `translate(-50%, -50%) scale(${scale})` }}>
        <div className="console" aria-busy={!ready}>
          <span className="grille" aria-hidden />
          <div className="screen">
            <Display i={0} />
            <Center />
            <Display i={1} />
          </div>
          <Deck i={0} />
          <Mixer />
          <Deck i={1} />
        </div>
      </div>
      {error && (
        <div className="toast" role="alert">
          {error}
          <button type="button" className="screen-button" aria-label="Dismiss" onClick={() => setState({ error: null })}>
            <Close />
          </button>
        </div>
      )}
      <Shortcuts />
    </main>
  );
}

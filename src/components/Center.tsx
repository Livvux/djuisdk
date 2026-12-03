import { useEffect, useRef, useState } from "react";
import { FX_BEATS, FX_TYPES, formatTime, fxSettings, type FxType } from "../audio/math";
import { addFiles, loadTrack, setFx, setHelp, setOutputs, setTab } from "../dj";
import { getState, setState, useStore, type Tab } from "../store";
import { Knob, LedButton } from "./controls";
import { Keyboard, Plus } from "./icons";


export function Center() {
  const tab = useStore((s) => s.tab);
  const count = useStore((s) => s.library.length);
  const importing = useStore((s) => s.importing);
  const picker = useRef<HTMLInputElement>(null);
  const tabs: [Tab, string, string?][] = [
    ["library", "Library", String(count)],
    ["fx", "FX", "F"],
    ["audio", "Audio"],
  ];

  return (
    <section className="display display-center">
      <div className="center-tabs">
        <header className="library-head">
          <div className="screen-tabs" role="tablist">
            {tabs.map(([id, label, hint]) => (
              <button key={id} type="button" role="tab" className="screen-tab" aria-selected={tab === id} data-selected={tab === id || undefined} onClick={() => setTab(id)}>
                {label}
                {hint && (id === "library" ? <em>{hint}</em> : <kbd>{hint}</kbd>)}
              </button>
            ))}
          </div>
          <span className="library-actions">
            {importing > 0 && <span className="importing">Analysing {importing}…</span>}
            <button type="button" className="screen-button" aria-label="Add audio files" onClick={() => picker.current?.click()}>
              <Plus />
            </button>
            <button type="button" className="screen-button" aria-label="Keyboard shortcuts" aria-keyshortcuts="Shift+Slash" onClick={() => setHelp(true)}>
              <Keyboard />
            </button>
          </span>
          <input
            ref={picker}
            type="file"
            accept="audio/*"
            multiple
            hidden
            onChange={(e) => {
              void addFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
        </header>
        <div className="center-panel">
          {tab === "library" && <Library onAdd={() => picker.current?.click()} />}
          {tab === "fx" && <Fx />}
          {tab === "audio" && <Outputs />}
        </div>
      </div>
    </section>
  );
}

function Library({ onAdd }: { onAdd: () => void }) {
  const library = useStore((s) => s.library);
  const selected = useStore((s) => s.selected);
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    list.current?.querySelector(`[data-index="${selected}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  if (!library.length) {
    return (
      <button type="button" className="library-empty" onClick={onAdd}>
        <Plus />
        <span>Drop audio files here or click to add</span>
      </button>
    );
  }
  return (
    <ol className="library-list" ref={list}>
      {library.map((t, index) => (
        <li
          key={t.id}
          data-index={index}
          data-selected={index === selected || undefined}
          draggable
          onDragStart={(e) => e.dataTransfer.setData("application/x-dj-track", t.id)}
          onClick={() => setState({ selected: index })}
        >
          <button type="button" className="load-chip" data-deck="1" aria-label={`Load ${t.title} to deck A`} title="Load to deck A  [" onClick={() => loadTrack(0, t.id)}>
            A
          </button>
          <span className="library-text">
            <span className="library-title">{t.title}</span>
            <span className="library-artist">{t.artist || "Unknown artist"}</span>
          </span>
          <span className="library-meta">{t.bpm ? Math.round(t.bpm) : "—"}</span>
          <span className="library-meta">{formatTime(t.duration).slice(0, -2)}</span>
          <button type="button" className="load-chip" data-deck="2" aria-label={`Load ${t.title} to deck B`} title="Load to deck B  ]" onClick={() => loadTrack(1, t.id)}>
            B
          </button>
        </li>
      ))}
    </ol>
  );
}

const timeLabel = (type: FxType, beats: number) => {
  if (type === "reverb") return `${fxSettings(beats, 0, 120).decay.toFixed(1)} S`;
  if (type === "echo") return `${beats < 1 ? `${beats * 4}/4` : "1"} BEAT`;
  return `${beats * 16} BEATS`;
};
const AMOUNT_LABEL: Record<FxType, string> = { echo: "FEEDBACK", reverb: "TONE", flanger: "FEEDBACK", phaser: "DEPTH" };

function Fx() {
  const fx = [useStore((s) => s.decks[0].fx), useStore((s) => s.decks[1].fx)];
  return (
    <div className="fx-panel">
      {fx.map((f, i) => {
        const deck = i ? "B" : "A";
        return (
          <div className="fx-unit" data-deck={i + 1} key={i}>
            <span className="fx-unit-title">{deck}</span>
            <Knob size="sm" scale="arc" label={`FX mix deck ${deck}`} title="MIX" value={f.mix} min={0} max={1} reset={0.5} onChange={(mix) => setFx(i, { mix })} />
            <Knob
              size="sm"
              label={`FX time deck ${deck}`}
              title={timeLabel(f.type, f.beats)}
              value={FX_BEATS.indexOf(f.beats as (typeof FX_BEATS)[number])}
              min={0}
              max={FX_BEATS.length - 1}
              reset={3}
              onChange={(v) => setFx(i, { beats: FX_BEATS[Math.round(v)] })}
            />
            <Knob size="sm" label={`FX ${AMOUNT_LABEL[f.type].toLowerCase()} deck ${deck}`} title={AMOUNT_LABEL[f.type]} value={f.amount} min={0} max={0.9} reset={0.45} onChange={(amount) => setFx(i, { amount })} />
            <div className="fx-slot">
              <button
                type="button"
                className="fx-type print"
                aria-label={`Deck ${deck} effect: ${f.type}, click for next`}
                onClick={() => setFx(i, { type: FX_TYPES[(FX_TYPES.indexOf(f.type) + 1) % FX_TYPES.length] })}
              >
                {f.type}
              </button>
              <LedButton label={`${f.type} on deck ${deck}`} pressed={f.on} onClick={() => setFx(i, { on: !f.on })} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Outputs() {
  const outputs = useStore((s) => s.outputs);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const supported = typeof HTMLMediaElement.prototype.setSinkId === "function";

  useEffect(() => {
    void navigator.mediaDevices?.enumerateDevices().then((all) => setDevices(all.filter((d) => d.kind === "audiooutput")));
  }, []);

  if (!supported) return <p className="setup-note">This browser can't pick audio outputs. Master plays on the system output; headphone cue needs Chrome or Edge.</p>;
  const name = (d: MediaDeviceInfo, n: number) => d.label || (d.deviceId === "default" ? "System default" : `Output ${n + 1}`);
  return (
    <div className="setup">
      <label className="setup-field">
        <span className="print">MASTER</span>
        <select className="setup-trigger" value={outputs.master} onChange={(e) => void setOutputs({ ...getState().outputs, master: e.target.value })}>
          <option value="">System default</option>
          {devices.map((d, n) => (
            <option key={d.deviceId} value={d.deviceId}>
              {name(d, n)}
            </option>
          ))}
        </select>
      </label>
      <label className="setup-field">
        <span className="print">HEADPHONES</span>
        <select className="setup-trigger" value={outputs.phones} onChange={(e) => void setOutputs({ ...getState().outputs, phones: e.target.value })}>
          <option value="">Off</option>
          {devices.map((d, n) => (
            <option key={d.deviceId} value={d.deviceId}>
              {name(d, n)}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

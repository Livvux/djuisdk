import { useRef } from "react";
import {
  getEngine,
  loadSelected,
  setCrossfader,
  setEq,
  setFader,
  setFilter,
  setMaster,
  setPhonesLevel,
  setPhonesMix,
  setTab,
  toggleCue,
  toggleFaderStart,
  toggleFilterFade,
} from "../dj";
import { getState, setState, useStore, type Tab } from "../store";
import { Fader, Knob, LedButton, ShiftLabel } from "./controls";
import { useFrame } from "./hooks";
import { ChevronLeft, ChevronRight, Headphones } from "./icons";

const TABS: Tab[] = ["library", "fx", "audio"];

function Channel({ i }: { i: number }) {
  const d = useStore((s) => s.decks[i]);
  const name = i ? "B" : "A";
  return (
    <div className="channel" data-deck={i + 1}>
      {(["high", "mid", "low"] as const).map((band) => (
        <Knob
          key={band}
          label={`Deck ${name} EQ ${band}`}
          title={band === "high" ? "HI" : band.toUpperCase()}
          value={d.eq[band]}
          reset={0}
          ends={["MIN", "MAX"]}
          onChange={(v) => setEq(i, band, v)}
        />
      ))}
      <Knob label={`Deck ${name} filter`} title="FILTER" scale="arc" value={d.filter} reset={0} ends={["LPF", "HPF"]} onChange={(v) => setFilter(i, v)} />
      <div className="headphones-cue">
        <span className="print">
          <Headphones /> CUE
        </span>
        <LedButton label={`Deck ${name} headphone cue`} pressed={d.cue} onClick={() => toggleCue(i)} />
      </div>
    </div>
  );
}

function ChannelFader({ i }: { i: number }) {
  const fader = useStore((s) => s.decks[i].fader);
  const faderStart = useStore((s) => s.decks[i].faderStart);
  return (
    <div className="channel" data-deck={i + 1}>
      <span className="channel-number">{i + 1}</span>
      <Fader label={`Channel ${i + 1} volume`} value={fader} reset={0.8} length={210} ticks={10} fill onChange={(v) => setFader(i, v)} />
      <ShiftLabel active={faderStart} onClick={() => toggleFaderStart(i)}>
        CH FADER START
      </ShiftLabel>
    </div>
  );
}

function MasterMeter() {
  const ref = useRef<HTMLSpanElement>(null);
  useFrame(() => {
    const level = getEngine()?.masterLevel() ?? 0;
    ref.current?.style.setProperty("--level", String(Math.min(1, level * 2.2)));
  });
  return <span className="master-meter" ref={ref} aria-hidden />;
}

export function Mixer() {
  const s = useStore((st) => st);
  const selectedRatio = s.library.length > 1 ? s.selected / (s.library.length - 1) : 0;
  const shift = s.shiftKey;

  return (
    <section className="mixer">
      <div className="rule-v" />
      <div className="mixer-body">
        <div className="browse">
          <span className="browse-title print">BROWSE</span>
          <div className="load-row">
            <div className="load">
              <span className="print print-dim">LOAD</span>
              <LedButton label="Load selected track to deck A" shape="plain" keycap="[" onClick={() => loadSelected(0)}>
                <ChevronLeft />
              </LedButton>
            </div>
            <div className="load">
              <span className="print print-dim">FX</span>
              <LedButton label="Show effects" pressed={s.tab === "fx"} keycap="F" led="var(--chart-1)" onClick={() => setTab(s.tab === "fx" ? "library" : "fx")} />
            </div>
            <div className="load">
              <span className="print print-dim">LOAD</span>
              <LedButton label="Load selected track to deck B" shape="plain" keycap="]" onClick={() => loadSelected(1)}>
                <ChevronRight />
              </LedButton>
            </div>
          </div>
        </div>
        <div className="mixer-grid">
          <Channel i={0} />
          <div className="mixer-center">
            <Knob
              size="lg"
              scale="none"
              label="Browse library"
              value={selectedRatio}
              min={0}
              max={1}
              reset={0}
              onChange={(v) => setState({ selected: Math.round(v * Math.max(0, getState().library.length - 1)) })}
            />
            <div className="rail-button">
              <span className="print">BACK</span>
              <LedButton
                label="Back to library"
                onClick={() => setTab(getState().shiftKey ? TABS[(TABS.indexOf(getState().tab) + 1) % TABS.length] : "library")}
              />
              <ShiftLabel active={shift}>PANEL</ShiftLabel>
            </div>
            <div className="master-well">
              <Knob size="sm" label="Master level" title="MASTER LEVEL" scale="spectrum" value={s.master} min={0} max={1} reset={0.85} ends={["−∞", "0"]} onChange={setMaster} />
              <MasterMeter />
              <Knob size="sm" label="Headphones mix" title="HEADPHONES MIX" value={s.phonesMix} reset={0} ends={["CUE", "MASTER"]} onChange={setPhonesMix} />
              <Knob size="sm" label="Headphones level" title="HEADPHONES LEVEL" value={s.phonesLevel} min={0} max={1} reset={0.7} ends={["MIN", "MAX"]} onChange={setPhonesLevel} />
            </div>
          </div>
          <Channel i={1} />
        </div>
        <div className="faders-row">
          <ChannelFader i={0} />
          <div className="brand">
            <span className="brand-name">Two Deck</span>
            <span className="brand-bar" />
          </div>
          <ChannelFader i={1} />
        </div>
        <div className="crossfader">
          <div className="rail-button">
            <span className="print">FILTER FADE</span>
            <LedButton label="Filter fade" shape="round" pressed={s.filterFade} onClick={toggleFilterFade} />
          </div>
          <Fader label="Crossfader" orientation="horizontal" value={s.crossfader} min={-1} max={1} reset={0} length={230} ticks={10} onChange={setCrossfader} />
        </div>
      </div>
      <div className="rule-v" />
    </section>
  );
}

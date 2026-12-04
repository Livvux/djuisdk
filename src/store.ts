import { useSyncExternalStore } from "react";
import { TEMPO_RANGES, type FxType, type Grid } from "./audio/math";

export type PadMode = "hot-cue" | "auto-loop" | "manual-loop" | "sampler";
export type Tab = "library" | "fx" | "audio";

export type Track = {
  id: string;
  title: string;
  artist: string;
  duration: number;
  bpm: number | null;
  offset: number;
  /** The analyzer's grid, for Reset after manual edits. */
  autoGrid: Grid | null;
  peaks: Float32Array;
  buffer: AudioBuffer;
};

export type Loop = { start: number; end: number; active: boolean; beats: number | null; roll: boolean };

export type DeckState = {
  trackId: string | null;
  loading: boolean;
  playing: boolean;
  previewing: boolean;
  cuePoint: number;
  hotCues: (number | null)[];
  hotCueBank: 0 | 1;
  loop: Loop | null;
  loopIn: number | null;
  tempo: number;
  range: number;
  bend: number;
  keyLock: boolean;
  sync: boolean;
  padMode: PadMode;
  roll: boolean;
  shiftLatch: boolean;
  gridEdit: boolean;
  eq: { high: number; mid: number; low: number };
  filter: number;
  fader: number;
  cue: boolean;
  faderStart: boolean;
  fx: { on: boolean; type: FxType; mix: number; beats: number; amount: number };
};

export type State = {
  ready: boolean;
  error: string | null;
  library: Track[];
  importing: number;
  selected: number;
  tab: Tab;
  help: boolean;
  shiftKey: boolean;
  decks: [DeckState, DeckState];
  crossfader: number;
  filterFade: boolean;
  master: number;
  phonesMix: number;
  phonesLevel: number;
  outputs: { master: string; phones: string };
};

export const initialDeck = (): DeckState => ({
  trackId: null,
  loading: false,
  playing: false,
  previewing: false,
  cuePoint: 0,
  hotCues: Array(8).fill(null),
  hotCueBank: 0,
  loop: null,
  loopIn: null,
  tempo: 0,
  range: TEMPO_RANGES[1],
  bend: 0,
  keyLock: false,
  sync: false,
  padMode: "hot-cue",
  roll: false,
  shiftLatch: false,
  gridEdit: false,
  eq: { high: 0, mid: 0, low: 0 },
  filter: 0,
  fader: 0.8,
  cue: false,
  faderStart: false,
  fx: { on: false, type: "echo", mix: 0.5, beats: 0.75, amount: 0.45 },
});

let state: State = {
  ready: false,
  error: null,
  library: [],
  importing: 0,
  selected: 0,
  tab: "library",
  help: false,
  shiftKey: false,
  decks: [initialDeck(), initialDeck()],
  crossfader: 0,
  filterFade: false,
  master: 0.85,
  phonesMix: -0.4,
  phonesLevel: 0.7,
  outputs: { master: "", phones: "" },
};

const listeners = new Set<() => void>();

export const getState = () => state;

export function setState(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function setDeck(i: number, patch: Partial<DeckState>) {
  const decks = [...state.decks] as State["decks"];
  decks[i] = { ...decks[i], ...patch };
  setState({ decks });
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useStore = <T,>(selector: (s: State) => T) => useSyncExternalStore(subscribe, () => selector(state));

export const deckRate = (d: DeckState) => 1 + d.tempo * d.range + d.bend;

import { detectBpm, peaks } from "./audio/analyze";
import { Engine } from "./audio/engine";
import { AUTO_LOOP_BEATS, TEMPO_RANGES, autoLoop, clamp, fxSettings, phaseShift } from "./audio/math";
import { deckRate, getState, initialDeck, setDeck, setState, type DeckState, type PadMode, type Tab, type Track } from "./store";

let engine: Engine | null = null;
const roll: [{ start: number; at: number } | null, { start: number; at: number } | null] = [null, null];

export const getEngine = () => engine;

let booting: Promise<void> | null = null;

export const boot = () => (booting ??= start());

async function start() {
  try {
    engine = await Engine.create();
    engine.decks.forEach((d, i) => {
      d.onReport = () => {
        if (d.report.playing !== deck(i).playing) setDeck(i, { playing: d.report.playing });
      };
    });
    applyMixer();
    setState({ ready: true });
  } catch (error) {
    setState({ error: error instanceof Error ? error.message : String(error) });
  }
}

const deck = (i: number) => getState().decks[i];
const audio = (i: number) => engine?.decks[i];
const trackOf = (d: DeckState) => getState().library.find((t) => t.id === d.trackId) ?? null;
const beatInfo = (d: DeckState) => {
  const t = trackOf(d);
  return { bpm: t?.bpm ?? 120, offset: t?.offset ?? 0 };
};

export function position(i: number) {
  return audio(i)?.position(deckRate(deck(i))) ?? 0;
}

const wake = () => engine?.resume();
const seek = (i: number, position: number) => audio(i)?.send({ type: "seek", position: Math.max(0, position) });
const play = (i: number, playing: boolean) => {
  wake();
  audio(i)?.send({ type: "play", playing });
};

export const isShift = (i: number) => getState().shiftKey || deck(i).shiftLatch;
/** A latched SHIFT button applies to one control press only. */
const takeShift = (i: number) => {
  const on = isShift(i);
  if (deck(i).shiftLatch) setDeck(i, { shiftLatch: false });
  return on;
};

// ---------------------------------------------------------------- library

function parseName(name: string) {
  const base = name.replace(/\.[^.]+$/, "").replace(/_/g, " ").trim();
  const dash = base.indexOf(" - ");
  return dash > 0 ? { artist: base.slice(0, dash), title: base.slice(dash + 3) } : { artist: "", title: base };
}

export async function addFiles(files: File[]) {
  const audioFiles = files.filter((f) => f.type.startsWith("audio/") || /\.(mp3|wav|ogg|m4a|aac|flac|aiff?)$/i.test(f.name));
  if (!engine || !audioFiles.length) return [];
  setState({ importing: getState().importing + audioFiles.length });
  const added: Track[] = [];
  for (const file of audioFiles) {
    try {
      const buffer = await engine.decode(file);
      const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, c) => buffer.getChannelData(c));
      const beat = detectBpm(channels, buffer.sampleRate);
      const track: Track = {
        id: crypto.randomUUID(),
        ...parseName(file.name),
        duration: buffer.duration,
        bpm: beat?.bpm ?? null,
        offset: beat?.offset ?? 0,
        peaks: peaks(channels, buffer.sampleRate),
        buffer,
      };
      added.push(track);
      setState({ library: [...getState().library, track] });
    } catch {
      setState({ error: `Could not decode ${file.name}` });
    } finally {
      setState({ importing: getState().importing - 1 });
    }
  }
  return added;
}

export function loadTrack(i: number, id: string) {
  const track = getState().library.find((t) => t.id === id);
  const a = audio(i);
  if (!track || !a) return;
  wake();
  const channels = Array.from({ length: Math.min(2, track.buffer.numberOfChannels) }, (_, c) => track.buffer.getChannelData(c));
  a.send({ type: "load", channels });
  const keep = deck(i);
  roll[i] = null;
  setDeck(i, {
    ...initialDeck(),
    trackId: id,
    tempo: keep.tempo,
    range: keep.range,
    keyLock: keep.keyLock,
    padMode: keep.padMode,
    roll: keep.roll,
    grid: keep.grid,
    eq: keep.eq,
    filter: keep.filter,
    fader: keep.fader,
    cue: keep.cue,
    faderStart: keep.faderStart,
    fx: keep.fx,
    cuePoint: track.offset,
  });
  seek(i, track.offset);
  applyRate(i);
  applyFx(i);
}

export function loadSelected(i: number) {
  const { library, selected } = getState();
  if (library[selected]) loadTrack(i, library[selected].id);
}

export function browse(delta: number) {
  const { library, selected } = getState();
  if (library.length) setState({ selected: clamp(selected + delta, 0, library.length - 1) });
}

export const setTab = (tab: Tab) => setState({ tab });
export const setHelp = (help: boolean) => setState({ help });

// ---------------------------------------------------------------- transport

export function togglePlay(i: number) {
  if (!deck(i).trackId) return;
  takeShift(i);
  setDeck(i, { previewing: false });
  play(i, !deck(i).playing);
}

export function cueDown(i: number) {
  const d = deck(i);
  if (!d.trackId) return;
  if (takeShift(i)) {
    seek(i, 0);
    return;
  }
  if (d.playing) {
    play(i, false);
    seek(i, d.cuePoint);
  } else if (Math.abs(position(i) - d.cuePoint) < 0.02) {
    setDeck(i, { previewing: true });
    play(i, true);
  } else {
    setDeck(i, { cuePoint: position(i) });
  }
}

export function cueUp(i: number) {
  if (!deck(i).previewing) return;
  setDeck(i, { previewing: false });
  play(i, false);
  seek(i, deck(i).cuePoint);
}

export function sync(i: number) {
  if (takeShift(i)) {
    setDeck(i, { sync: false });
    return;
  }
  const me = deck(i);
  const other = deck(1 - i);
  const mine = trackOf(me);
  const theirs = trackOf(other);
  if (!mine?.bpm || !theirs?.bpm) return;
  setDeck(i, { sync: true });
  matchTempo(i);
  if (me.playing && other.playing) {
    seek(i, position(i) + phaseShift(position(i), mine.bpm, mine.offset, position(1 - i), theirs.bpm, theirs.offset));
  }
}

function matchTempo(i: number) {
  const me = deck(i);
  const mine = trackOf(me)?.bpm;
  const theirs = trackOf(deck(1 - i))?.bpm;
  if (!mine || !theirs) return;
  const other = deck(1 - i);
  const rate = (theirs * (1 + other.tempo * other.range)) / mine;
  setDeck(i, { tempo: clamp((rate - 1) / me.range, -1, 1) });
  applyRate(i);
}

function applyRate(i: number) {
  audio(i)?.setRate(deckRate(deck(i)));
  applyFx(i);
}

export function setTempo(i: number, tempo: number) {
  setDeck(i, { tempo, sync: false });
  applyRate(i);
  if (deck(1 - i).sync) matchTempo(1 - i);
}

export function bend(i: number, direction: -1 | 0 | 1) {
  setDeck(i, { bend: direction * 0.04 });
  applyRate(i);
}

export function keyLock(i: number) {
  if (takeShift(i)) {
    const d = deck(i);
    const next = TEMPO_RANGES[(TEMPO_RANGES.indexOf(d.range as (typeof TEMPO_RANGES)[number]) + 1) % TEMPO_RANGES.length];
    setDeck(i, { range: next });
    applyRate(i);
    return;
  }
  setDeck(i, { keyLock: !deck(i).keyLock });
  audio(i)?.setKeyLock(deck(i).keyLock);
}

export const toggleShiftLatch = (i: number) => setDeck(i, { shiftLatch: !deck(i).shiftLatch });
export const toggleGrid = (i: number) => setDeck(i, { grid: !deck(i).grid });

// ---------------------------------------------------------------- jog

const jogLast = [0, 0];

export function jogStart(i: number) {
  jogLast[i] = performance.now();
  if (!isShift(i)) audio(i)?.send({ type: "scratch", active: true, rate: 0 });
}

/** `turns` = platter revolutions since the last call. 33⅓ rpm is normal speed. */
export function jogMove(i: number, turns: number) {
  const now = performance.now();
  const dt = Math.max(1, now - jogLast[i]) / 1000;
  jogLast[i] = now;
  if (isShift(i)) {
    seek(i, position(i) + turns * 8);
    return;
  }
  audio(i)?.send({ type: "scratch", active: true, rate: turns / dt / (100 / 3 / 60) });
}

export function jogEnd(i: number) {
  if (deck(i).shiftLatch) setDeck(i, { shiftLatch: false });
  audio(i)?.send({ type: "scratch", active: false, rate: 0 });
}

// ---------------------------------------------------------------- pads

export function setPadMode(i: number, mode: PadMode) {
  const shift = takeShift(i);
  const d = deck(i);
  if (mode === "hot-cue" && shift) setDeck(i, { padMode: mode, hotCueBank: d.hotCueBank ? 0 : 1 });
  else if (mode === "auto-loop") setDeck(i, { padMode: mode, roll: shift });
  else setDeck(i, { padMode: mode });
}

function setLoop(i: number, loop: DeckState["loop"]) {
  setDeck(i, { loop });
  const active = loop?.active ? loop : { start: 0, end: 0 };
  audio(i)?.send({ type: "loop", start: active.start, end: active.end });
}

export function padDown(i: number, n: number) {
  const d = deck(i);
  if (d.padMode === "sampler") {
    wake();
    engine?.playSample(n);
    return;
  }
  if (!d.trackId) return;
  const shift = takeShift(i);
  const pos = position(i);
  const { bpm, offset } = beatInfo(d);

  if (d.padMode === "hot-cue") {
    const slot = d.hotCueBank * 4 + n;
    const hotCues = [...d.hotCues];
    if (shift) hotCues[slot] = null;
    else if (hotCues[slot] === null) hotCues[slot] = pos;
    else seek(i, hotCues[slot]);
    setDeck(i, { hotCues });
    return;
  }

  if (d.padMode === "auto-loop") {
    const beats = AUTO_LOOP_BEATS[n];
    if (d.roll) {
      roll[i] = { start: pos, at: performance.now() };
      setLoop(i, { ...autoLoop(pos, bpm, offset, beats), active: true, beats, roll: true });
    } else if (d.loop?.active && d.loop.beats === beats) {
      setLoop(i, { ...d.loop, active: false });
    } else {
      setLoop(i, { ...autoLoop(pos, bpm, offset, beats), active: true, beats, roll: false });
    }
    return;
  }

  // manual loop: IN, OUT, EXIT / RELOOP, 1/2X (shift: 2X)
  const loop = d.loop;
  if (n === 0) {
    setDeck(i, { loopIn: pos });
    if (loop?.active && pos < loop.end) setLoop(i, { ...loop, start: pos, beats: null });
  } else if (n === 1) {
    const start = d.loopIn ?? loop?.start;
    if (start !== undefined && pos > start + 0.01) setLoop(i, { start, end: pos, active: true, beats: null, roll: false });
  } else if (n === 2 && loop) {
    if (loop.active) setLoop(i, { ...loop, active: false });
    else {
      setLoop(i, { ...loop, active: true });
      seek(i, loop.start);
    }
  } else if (n === 3 && loop) {
    const length = (loop.end - loop.start) * (shift ? 2 : 0.5);
    if (length > 0.01) setLoop(i, { ...loop, end: loop.start + length, beats: loop.beats && loop.beats * (shift ? 2 : 0.5) });
  }
}

export function padUp(i: number, n: number) {
  const d = deck(i);
  const r = roll[i];
  if (d.padMode !== "auto-loop" || !r || !d.loop?.roll || d.loop.beats !== AUTO_LOOP_BEATS[n]) return;
  roll[i] = null;
  setLoop(i, null);
  // Return to where the track would be had the roll never happened.
  if (d.playing) seek(i, r.start + ((performance.now() - r.at) / 1000) * deckRate(d));
}

// ---------------------------------------------------------------- mixer

export function setEq(i: number, band: keyof DeckState["eq"], value: number) {
  setDeck(i, { eq: { ...deck(i).eq, [band]: value } });
  audio(i)?.setEq(band, value);
}

export function setFilter(i: number, value: number) {
  setDeck(i, { filter: value });
  audio(i)?.setFilter(value);
}

export function setFader(i: number, value: number) {
  const before = deck(i).fader;
  setDeck(i, { fader: value });
  audio(i)?.setFader(value);
  const d = deck(i);
  if (!d.faderStart || !d.trackId) return;
  if (before === 0 && value > 0 && !d.playing) play(i, true);
  if (before > 0 && value === 0 && d.playing) {
    play(i, false);
    seek(i, d.cuePoint);
  }
}

export const toggleFaderStart = (i: number) => setDeck(i, { faderStart: !deck(i).faderStart });

export function toggleCue(i: number) {
  setDeck(i, { cue: !deck(i).cue });
  audio(i)?.setCue(deck(i).cue);
}

export function setCrossfader(x: number) {
  setState({ crossfader: clamp(x, -1, 1) });
  applyCrossfader();
}

export function toggleFilterFade() {
  setState({ filterFade: !getState().filterFade });
  applyCrossfader();
}

function applyCrossfader() {
  const { crossfader, filterFade } = getState();
  engine?.setCrossfader(crossfader);
  engine?.decks[0].setFadeFilter(filterFade ? Math.max(0, crossfader) : 0);
  engine?.decks[1].setFadeFilter(filterFade ? Math.max(0, -crossfader) : 0);
}

export function setMaster(value: number) {
  setState({ master: value });
  engine?.setMaster(value);
}

export function setPhonesMix(value: number) {
  setState({ phonesMix: value });
  engine?.setPhonesMix(value);
}

export function setPhonesLevel(value: number) {
  setState({ phonesLevel: value });
  engine?.setPhonesLevel(value);
}

export async function setOutputs(outputs: { master: string; phones: string }) {
  setState({ outputs });
  try {
    await engine?.setOutputs(outputs.master, outputs.phones);
  } catch (error) {
    setState({ error: error instanceof Error ? error.message : String(error) });
  }
}

// ---------------------------------------------------------------- fx

export function setFx(i: number, patch: Partial<DeckState["fx"]>) {
  setDeck(i, { fx: { ...deck(i).fx, ...patch } });
  applyFx(i);
}

function applyFx(i: number) {
  const d = deck(i);
  const { bpm } = beatInfo(d);
  audio(i)?.setFx(d.fx.type, d.fx.on, d.fx.mix, d.fx.amount, fxSettings(d.fx.beats, d.fx.amount, bpm * deckRate(d)));
}

function applyMixer() {
  const s = getState();
  s.decks.forEach((d, i) => {
    (["high", "mid", "low"] as const).forEach((band) => audio(i)?.setEq(band, d.eq[band]));
    audio(i)?.setFilter(d.filter);
    audio(i)?.setFader(d.fader);
    audio(i)?.setCue(d.cue);
    applyFx(i);
  });
  applyCrossfader();
  engine?.setMaster(s.master);
  engine?.setPhonesMix(s.phonesMix);
  engine?.setPhonesLevel(s.phonesLevel);
}

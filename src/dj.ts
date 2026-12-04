import { detectGrid, peaks } from "./audio/analyze";
import { Engine } from "./audio/engine";
import { AUTO_LOOP_BEATS, TEMPO_RANGES, autoLoop, clamp, fxSettings, gridFromTaps, gridWithBpm, matchFactor, normalizeGrid, rangeFor, syncOffset, type Grid } from "./audio/math";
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
    void loadStarterTracks();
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
      const grid = await detectGrid(channels, buffer.sampleRate);
      const track: Track = {
        id: crypto.randomUUID(),
        ...parseName(file.name),
        duration: buffer.duration,
        bpm: grid?.bpm ?? null,
        offset: grid?.offset ?? 0,
        autoGrid: grid,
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

const STARTER_TRACKS = ["shadcndesign.com - Behaviors First.mp3", "shadcndesign.com - Own Every Line.mp3"];

/** Opens the console with one track on each deck (CC BY 4.0, see public/tracks/LICENSE.md). */
async function loadStarterTracks() {
  try {
    const files = await Promise.all(
      ["behaviors-first", "own-every-line"].map(async (slug, k) => {
        const response = await fetch(`${import.meta.env.BASE_URL}tracks/${slug}.mp3`);
        if (!response.ok) throw new Error(`${response.status}`);
        return new File([await response.blob()], STARTER_TRACKS[k], { type: "audio/mpeg" });
      }),
    );
    const added = await addFiles(files);
    added.forEach((track, i) => {
      if (!deck(i).trackId) loadTrack(i, track.id);
    });
  } catch {
    // The console works without them: drop your own files.
  }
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
    eq: keep.eq,
    filter: keep.filter,
    fader: keep.fader,
    cue: keep.cue,
    faderStart: keep.faderStart,
    fx: keep.fx,
    cuePoint: track.offset,
  });
  a.setTrim(0);
  seek(i, track.offset);
  applyRate(i);
  // A new leader track can need the synced deck at another tempo, or at half or double time.
  const own = gridOf(deck(1 - i));
  if (deck(1 - i).sync && own && track.bpm) {
    syncFactor[1 - i] = matchFactor(own.bpm, track.bpm * deckRate(deck(i)));
    matchTempo(1 - i);
  }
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
  if (deck(i).playing) play(i, false);
  else startDeck(i);
}

/** Starts a deck; a synced deck starts on the leader's bar. */
function startDeck(i: number) {
  if (deck(i).sync && deck(1 - i).playing) alignToLeader(i, 4);
  play(i, true);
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

// ---------------------------------------------------------------- sync

const gridOf = (d: DeckState): Grid | null => {
  const t = trackOf(d);
  return t?.bpm ? { bpm: t.bpm, offset: t.offset } : null;
};
const clockOf = (i: number) => {
  const grid = gridOf(deck(i));
  return grid ? { grid, position: position(i), rate: deckRate(deck(i)) } : null;
};
/** Whether the synced deck runs at the same, half or double time of the leader; fixed while synced. */
const syncFactor = [1, 1];

/** Moves a deck onto the other deck's beats (or bars, with beats = 4). */
function alignToLeader(i: number, beats: number) {
  const leader = clockOf(1 - i);
  const follower = clockOf(i);
  if (leader && follower) audio(i)?.send({ type: "seek-by", seconds: syncOffset(leader, follower, beats) });
}

/** Puts a deck on a playback rate, widening its tempo range when the slider can't reach it. */
function showRate(i: number, rate: number) {
  const range = rangeFor(rate, deck(i).range);
  setDeck(i, { range, tempo: clamp((rate - 1 - deck(i).bend) / range, -1, 1) });
  applyRate(i);
}

function matchTempo(i: number) {
  const own = gridOf(deck(i));
  const leader = gridOf(deck(1 - i));
  if (!own || !leader) return;
  showRate(i, (leader.bpm * deckRate(deck(1 - i)) * syncFactor[i]) / own.bpm + deck(i).bend);
}

export function sync(i: number) {
  if (takeShift(i)) {
    setDeck(i, { sync: false });
    audio(i)?.setTrim(0);
    return;
  }
  const own = gridOf(deck(i));
  const leader = gridOf(deck(1 - i));
  if (!own || !leader) return;
  setDeck(1 - i, { sync: false });
  audio(1 - i)?.setTrim(0);
  syncFactor[i] = matchFactor(own.bpm, leader.bpm * deckRate(deck(1 - i)));
  setDeck(i, { sync: true });
  matchTempo(i);
  if (deck(1 - i).playing) alignToLeader(i, deck(i).playing ? 1 : 4);
  startPhaseLock();
}

function applyRate(i: number) {
  audio(i)?.setRate(deckRate(deck(i)));
  applyFx(i);
}

/** On a synced deck the slider sets the shared tempo: the leader moves, and the synced deck follows. */
export function setTempo(i: number, tempo: number) {
  const own = gridOf(deck(i));
  const leader = gridOf(deck(1 - i));
  if (deck(i).sync && own && leader) {
    const bpm = own.bpm * (1 + tempo * deck(i).range);
    showRate(1 - i, bpm / syncFactor[i] / leader.bpm);
    matchTempo(i);
    return;
  }
  setDeck(i, { tempo });
  applyRate(i);
  if (deck(1 - i).sync) matchTempo(1 - i);
}

export function bend(i: number, direction: -1 | 0 | 1) {
  handsOn(i);
  setDeck(i, { bend: direction * 0.04 });
  applyRate(i);
}

export function keyLock(i: number) {
  if (takeShift(i)) {
    const d = deck(i);
    const next = TEMPO_RANGES[(TEMPO_RANGES.indexOf(d.range as (typeof TEMPO_RANGES)[number]) + 1) % TEMPO_RANGES.length];
    // A synced deck keeps its rate; the range only changes the slider's scale around it.
    if (d.sync) {
      setDeck(i, { range: rangeFor(deckRate(d) - d.bend, next) });
      showRate(i, deckRate(d));
    } else {
      setDeck(i, { range: next });
      applyRate(i);
    }
    return;
  }
  setDeck(i, { keyLock: !deck(i).keyLock });
  audio(i)?.setKeyLock(deck(i).keyLock);
}

// ---------------------------------------------------------------- phase lock

const LOCK_INTERVAL = 40;
/** Errors under this are jitter in the position estimate, not drift: leave them alone. */
const DEADBAND = 0.003;
/** Drift is trimmed out over this many seconds, with a rate change too small to hear. */
const CORRECTION_SECONDS = 1.5;
const MAX_TRIM = 0.005;
/** An error past this, held for SNAP_HOLD_MS, is jumped (with a crossfade) instead of trimmed. */
const SNAP = 0.012;
const SNAP_HOLD_MS = 150;
const SNAP_GAP_MS = 1000;
const SMOOTHING = 0.25;
/** Jog and pitch bend belong to the DJ: the lock lets go this long after a touch. */
const HANDS_OFF_MS = 1200;

let lockTimer = 0;
const touchedAt = [0, 0];
const lock = { smoothed: null as number | null, farSince: 0, lastSnap: 0 };

function handsOn(i: number) {
  touchedAt[i] = performance.now();
  audio(i)?.setTrim(0);
  lock.smoothed = null;
}

function releaseLock(i: number) {
  audio(i)?.setTrim(0);
  lock.smoothed = null;
  lock.farSince = 0;
}

/**
 * Keeps a synced deck on the beat. Tempo matching does most of the work; this removes real drift:
 * tiny errors are ignored, small ones trimmed out, big ones (after a jump or grid edit) jumped.
 */
function lockPhase() {
  const i = deck(0).sync ? 0 : deck(1).sync ? 1 : -1;
  if (i < 0) {
    window.clearInterval(lockTimer);
    lockTimer = 0;
    return;
  }
  const me = deck(i);
  const other = deck(1 - i);
  const now = performance.now();
  if (!me.playing || !other.playing || me.loop?.active || other.loop?.active || now - Math.max(touchedAt[0], touchedAt[1]) < HANDS_OFF_MS) return releaseLock(i);
  const leader = clockOf(1 - i);
  const own = clockOf(i);
  if (!leader || !own) return releaseLock(i);
  // Only lock when the tempos really match, or every correction would fight the drift.
  const leaderBpm = leader.grid.bpm * leader.rate * syncFactor[i];
  if (Math.abs(own.grid.bpm * own.rate - leaderBpm) / leaderBpm > 0.002) return releaseLock(i);

  const offset = syncOffset(leader, own);
  if (Math.abs(offset) > SNAP) {
    lock.farSince ||= now;
    if (now - lock.farSince >= SNAP_HOLD_MS && now - lock.lastSnap >= SNAP_GAP_MS) {
      releaseLock(i);
      lock.lastSnap = now;
      audio(i)?.send({ type: "seek-by", seconds: offset });
    }
    return;
  }
  lock.farSince = 0;
  lock.smoothed = lock.smoothed === null ? offset : lock.smoothed + (offset - lock.smoothed) * SMOOTHING;
  audio(i)?.setTrim(Math.abs(lock.smoothed) < DEADBAND ? 0 : clamp(lock.smoothed / CORRECTION_SECONDS, -MAX_TRIM, MAX_TRIM));
}

function startPhaseLock() {
  if (!lockTimer) lockTimer = window.setInterval(lockPhase, LOCK_INTERVAL);
}

// ---------------------------------------------------------------- beat grid

const FALLBACK_GRID: Grid = { bpm: 120, offset: 0 };

function editGrid(i: number, make: (grid: Grid) => Grid | null) {
  const track = trackOf(deck(i));
  if (!track) return;
  const made = make(gridOf(deck(i)) ?? FALLBACK_GRID);
  if (!made || !(made.bpm >= 40 && made.bpm <= 250)) return;
  const grid = normalizeGrid(made);
  setState({ library: getState().library.map((t) => (t.id === track.id ? { ...t, bpm: grid.bpm, offset: grid.offset } : t)) });
  // A new tempo can change whether the synced deck runs at the same, half or double time.
  const synced = deck(i).sync ? i : deck(1 - i).sync ? 1 - i : -1;
  if (synced >= 0) {
    const own = gridOf(deck(synced));
    const leader = gridOf(deck(1 - synced));
    if (own && leader) syncFactor[synced] = matchFactor(own.bpm, leader.bpm * deckRate(deck(1 - synced)));
    matchTempo(synced);
  }
  lock.smoothed = null;
  applyFx(i);
}

export const nudgeGrid = (i: number, seconds: number) => editGrid(i, (g) => ({ ...g, offset: g.offset + seconds }));
export const setDownbeat = (i: number) => editGrid(i, (g) => ({ ...g, offset: position(i) }));
export const setGridBpm = (i: number, bpm: number) => editGrid(i, (g) => gridWithBpm(g, Math.round(bpm * 1000) / 1000, position(i)));
/** Half or double time keeps every downbeat where it was. */
export const scaleGrid = (i: number, factor: number) => editGrid(i, (g) => ({ bpm: g.bpm * factor, offset: g.offset }));
export function resetGrid(i: number) {
  const auto = trackOf(deck(i))?.autoGrid;
  if (auto) editGrid(i, () => auto);
}

const TAP_GAP_MS = 2000;
const taps: { at: number; position: number }[][] = [[], []];

/** Tap along: while playing, taps set tempo and beat one; while paused they set the tempo only. */
export function tapTempo(i: number) {
  const d = deck(i);
  if (!d.trackId) return;
  const now = performance.now();
  const list = taps[i];
  if (list.length && now - list[list.length - 1].at > TAP_GAP_MS) list.length = 0;
  list.push({ at: now, position: position(i) });
  if (list.length > 16) list.shift();
  if (list.length < 4) return;
  if (d.playing) return editGrid(i, () => gridFromTaps(list.map((t) => t.position)));
  const fromClock = gridFromTaps(list.map((t) => t.at / 1000));
  if (fromClock) editGrid(i, (g) => gridWithBpm(g, fromClock.bpm / deckRate(d), position(i)));
}

export const toggleShiftLatch = (i: number) => setDeck(i, { shiftLatch: !deck(i).shiftLatch });
export const toggleGridEdit = (i: number) => setDeck(i, { gridEdit: !deck(i).gridEdit });

// ---------------------------------------------------------------- jog

const jogLast = [0, 0];

export function jogStart(i: number) {
  handsOn(i);
  jogLast[i] = performance.now();
  if (!isShift(i)) audio(i)?.send({ type: "scratch", active: true, rate: 0 });
}

/** `turns` = platter revolutions since the last call. 33⅓ rpm is normal speed. */
export function jogMove(i: number, turns: number) {
  const now = performance.now();
  handsOn(i);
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
  if (before === 0 && value > 0 && !d.playing) startDeck(i);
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

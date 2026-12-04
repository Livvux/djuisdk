export const TEMPO_RANGES = [0.06, 0.1, 0.16, 0.5] as const;
export const AUTO_LOOP_BEATS = [1, 2, 4, 8] as const;
export const FX_TYPES = ["echo", "reverb", "flanger", "phaser"] as const;
export type FxType = (typeof FX_TYPES)[number];
export const FX_BEATS = [0.125, 0.25, 0.5, 0.75, 1] as const;

/**
 * One time knob (`beats`, from FX_BEATS) and one amount knob (0–0.9) drive every effect:
 * echo delay, reverb decay, and a modulation sweep of 2–16 beats for flanger and phaser.
 */
export function fxSettings(beats: number, amount: number, bpm: number) {
  return {
    delay: (beats * 60) / bpm,
    decay: 0.6 + beats * 3,
    lfoHz: bpm / 60 / (beats * 16),
    damp: 12000 * Math.pow(1500 / 12000, amount / 0.9),
  };
}

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** One output-sample step of the player head, in samples. Wraps inside an active loop. */
export function advance(pos: number, speed: number, length: number, loopStart: number, loopEnd: number) {
  let next = pos + speed;
  if (loopEnd > loopStart) {
    const span = loopEnd - loopStart;
    if (speed > 0 && pos < loopEnd && next >= loopEnd) next -= span;
    else if (speed < 0 && pos >= loopStart && next < loopStart) next += span;
  }
  return clamp(next, 0, Math.max(0, length - 1));
}

/**
 * Where the head belongs when a loop is set. The UI's playhead estimate trails the worklet,
 * so a head that already overshot the new end by less than one loop length is folded back in.
 */
export function enterLoop(pos: number, loopStart: number, loopEnd: number) {
  const span = loopEnd - loopStart;
  if (span <= 0 || pos < loopEnd || pos >= loopEnd + span) return pos;
  return loopStart + ((pos - loopStart) % span);
}

/** Equal-power crossfader: x in [-1, 1], -1 = full deck A. */
export function crossfadeGains(x: number): [number, number] {
  const t = ((clamp(x, -1, 1) + 1) / 2) * (Math.PI / 2);
  return [Math.cos(t), Math.sin(t)];
}

/** EQ knob in [-1, 1] to dB: full left is a kill, full right is +6 dB. */
export const eqGainDb = (v: number) => (v < 0 ? v * 40 : v * 6);

/** Filter knob in [-1, 1]: left sweeps a low-pass down, right sweeps a high-pass up. */
export function filterFreqs(v: number) {
  const dead = 0.02;
  const lowpass = v < -dead ? 20000 * Math.pow(100 / 20000, (-v - dead) / (1 - dead)) : 22050;
  const highpass = v > dead ? 20 * Math.pow(8000 / 20, (v - dead) / (1 - dead)) : 10;
  return { lowpass, highpass };
}

/** Grid position of `pos` in beats, given the first beat at `offset`. */
export const beatIndex = (pos: number, bpm: number, offset: number) => ((pos - offset) * bpm) / 60;

export type Grid = { bpm: number; offset: number };
export type DeckClock = { grid: Grid; position: number; rate: number };

/** Keeps the first downbeat between zero and one bar, so the same grid always looks the same. */
export function normalizeGrid({ bpm, offset }: Grid): Grid {
  const bar = (60 / bpm) * 4;
  return { bpm, offset: ((offset % bar) + bar) % bar };
}

/** A new tempo that leaves the beat nearest `anchor`, and its place in the bar, where it was. */
export function gridWithBpm(grid: Grid, bpm: number, anchor: number): Grid {
  const beat = 60 / grid.bpm;
  const beats = Math.round((anchor - grid.offset) / beat);
  const inBar = ((beats % 4) + 4) % 4;
  return normalizeGrid({ bpm, offset: grid.offset + beats * beat - inBar * (60 / bpm) });
}

/** Tempo and downbeat from tap times in seconds (a line fit, so uneven taps average out); the first tap is beat one. */
export function gridFromTaps(taps: number[]): Grid | null {
  if (taps.length < 4) return null;
  const n = taps.length;
  const meanIndex = (n - 1) / 2;
  const meanTap = taps.reduce((sum, t) => sum + t, 0) / n;
  let covariance = 0;
  let variance = 0;
  taps.forEach((t, k) => {
    covariance += (k - meanIndex) * (t - meanTap);
    variance += (k - meanIndex) ** 2;
  });
  const beat = covariance / variance;
  if (!(beat > 60 / 220 && beat < 60 / 50)) return null;
  return normalizeGrid({ bpm: Math.round((60 / beat) * 100) / 100, offset: meanTap - meanIndex * beat });
}

/** Same, half or double time: whichever needs the smallest tempo change to match `targetBpm`. */
export function matchFactor(bpm: number, targetBpm: number) {
  return [1, 0.5, 2].reduce((best, f) => (Math.abs(Math.log2((targetBpm * f) / bpm)) < Math.abs(Math.log2((targetBpm * best) / bpm)) ? f : best));
}

/**
 * Seconds the follower's playhead must move to put its beats (or, with beats = 4, its bars) on the
 * leader's. Works in playback time, so different tempos and half or double time line up too.
 */
export function syncOffset(leader: DeckClock, follower: DeckClock, beats = 1) {
  const unit = Math.max(60 / (leader.grid.bpm * leader.rate), 60 / (follower.grid.bpm * follower.rate)) * beats;
  const phase = (c: DeckClock) => {
    const turns = (c.position - c.grid.offset) / c.rate / unit;
    return turns - Math.floor(turns);
  };
  let delta = phase(leader) - phase(follower);
  if (delta > 0.5) delta -= 1;
  if (delta < -0.5) delta += 1;
  return delta * unit * follower.rate;
}

/** Smallest tempo range that fits a playback rate, so a synced slider stays on its scale. */
export function rangeFor(rate: number, current: number) {
  const needed = Math.abs(rate - 1);
  if (needed <= current + 1e-9) return current;
  return TEMPO_RANGES.find((r) => needed <= r + 1e-9) ?? TEMPO_RANGES[TEMPO_RANGES.length - 1];
}

/** Loop of `beats` beats starting at the grid beat at or before `pos`. */
export function autoLoop(pos: number, bpm: number, offset: number, beats: number) {
  const beat = 60 / bpm;
  const start = offset + Math.floor(beatIndex(pos, bpm, offset) + 1e-6) * beat;
  return { start, end: start + beats * beat };
}

export function formatTime(seconds: number) {
  const tenths = Math.round(Math.max(0, seconds) * 10);
  const m = Math.floor(tenths / 600);
  return `${m}:${((tenths % 600) / 10).toFixed(1).padStart(4, "0")}`;
}

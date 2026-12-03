export const TEMPO_RANGES = [0.06, 0.1, 0.16] as const;
export const AUTO_LOOP_BEATS = [1, 2, 4, 8] as const;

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

/** Seconds to add to the follower so its beat phase matches the leader's, the shortest way. */
export function phaseShift(pos: number, bpm: number, offset: number, leaderPos: number, leaderBpm: number, leaderOffset: number) {
  const mine = beatIndex(pos, bpm, offset);
  const theirs = beatIndex(leaderPos, leaderBpm, leaderOffset);
  let delta = (theirs - mine) % 1;
  if (delta >= 0.5) delta -= 1;
  if (delta < -0.5) delta += 1;
  return (delta * 60) / bpm;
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

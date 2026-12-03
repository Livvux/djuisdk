const ENV_RATE = 400;

function mono(channels: Float32Array[]) {
  if (channels.length === 1) return channels[0];
  const [l, r] = channels;
  const out = new Float32Array(l.length);
  for (let i = 0; i < l.length; i++) out[i] = (l[i] + r[i]) / 2;
  return out;
}

/** Max-abs peaks at `perSecond` resolution, used for both waveforms. */
export function peaks(channels: Float32Array[], sampleRate: number, perSecond = 150) {
  const data = mono(channels);
  const hop = sampleRate / perSecond;
  const out = new Float32Array(Math.ceil(data.length / hop));
  for (let i = 0; i < out.length; i++) {
    let max = 0;
    for (let j = Math.floor(i * hop), end = Math.min(data.length, Math.floor((i + 1) * hop)); j < end; j++) {
      const v = Math.abs(data[j]);
      if (v > max) max = v;
    }
    out[i] = max;
  }
  let top = 0;
  for (const v of out) top = Math.max(top, v);
  if (top > 0) for (let i = 0; i < out.length; i++) out[i] /= top;
  return out;
}

/** Positive energy flux at ENV_RATE, the onset curve tempo detection runs on. */
function onsets(data: Float32Array, sampleRate: number) {
  const hop = sampleRate / ENV_RATE;
  const n = Math.floor(data.length / hop);
  const env = new Float32Array(n);
  let lp = 0;
  const a = Math.exp((-2 * Math.PI * 200) / sampleRate); // one-pole low-pass favours kicks
  let j = 0;
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (const end = Math.floor((i + 1) * hop); j < end; j++) {
      lp = a * lp + (1 - a) * data[j];
      sum += lp * lp;
    }
    env[i] = Math.sqrt(sum / hop);
  }
  const flux = new Float32Array(n);
  for (let i = 1; i < n; i++) flux[i] = Math.max(0, env[i] - env[i - 1]);
  return flux;
}

function autocorr(x: Float32Array, lag: number) {
  const i0 = Math.floor(lag);
  const f = lag - i0;
  let sum = 0;
  for (let i = 0; i + i0 + 1 < x.length; i++) sum += x[i] * (x[i + i0] * (1 - f) + x[i + i0 + 1] * f);
  return sum;
}

/** Tempo (80–160 BPM) and the time of the first beat, or null for silence. */
export function detectBpm(channels: Float32Array[], sampleRate: number): { bpm: number; offset: number } | null {
  // shortcut: analyses at most the first 3 minutes; tempo changes later in a track are ignored.
  const data = mono(channels).subarray(0, sampleRate * 180);
  const flux = onsets(data, sampleRate);
  let energy = 0;
  for (const v of flux) energy += v;
  if (energy < 1e-6) return null;

  const score = (bpm: number) => {
    const lag = (60 / bpm) * ENV_RATE;
    let s = 0;
    for (const m of [1, 2, 4]) if (lag * m < flux.length - 2) s += autocorr(flux, lag * m);
    return s;
  };
  let best = 0;
  let bestScore = -1;
  for (let bpm = 80; bpm <= 160; bpm += 0.5) {
    const s = score(bpm);
    if (s > bestScore) [best, bestScore] = [bpm, s];
  }
  for (let bpm = best - 0.5; bpm <= best + 0.5; bpm += 0.02) {
    const s = score(bpm);
    if (s > bestScore) [best, bestScore] = [bpm, s];
  }
  const rounded = Math.round(best);
  const bpm = Math.abs(best - rounded) < 0.2 ? rounded : Math.round(best * 10) / 10;

  const beat = (60 / bpm) * ENV_RATE;
  let offset = 0;
  let offsetScore = -1;
  for (let o = 0; o < beat; o++) {
    let s = 0;
    for (let t = o; t < flux.length; t += beat) s += flux[Math.round(t)] ?? 0;
    if (s > offsetScore) [offset, offsetScore] = [o, s];
  }
  return { bpm, offset: offset / ENV_RATE };
}

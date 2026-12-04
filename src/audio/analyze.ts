import BeatWorker from "./beat-worker.ts?worker";
import { analyzeBeats, prepareForAnalysis, type BeatAnalysis } from "./beat-grid";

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

let worker: Worker | null = null;
let nextJob = 0;
const jobs = new Map<number, (result: BeatAnalysis | null) => void>();

function analyzeOffThread(mono: Float32Array, sampleRate: number) {
  if (typeof Worker === "undefined") return Promise.resolve(analyzeBeats(mono, sampleRate));
  if (!worker) {
    worker = new BeatWorker();
    worker.onmessage = ({ data }: MessageEvent<{ id: number; result: BeatAnalysis | null }>) => {
      jobs.get(data.id)?.(data.result);
      jobs.delete(data.id);
    };
  }
  const id = nextJob++;
  const thread = worker;
  return new Promise<BeatAnalysis | null>((resolve) => {
    jobs.set(id, resolve);
    thread.postMessage({ id, mono, sampleRate }, [mono.buffer]);
  });
}

/** Tempo and first downbeat, worked out in a background thread; null for silence or very short files. */
export async function detectGrid(channels: Float32Array[], sampleRate: number) {
  const prepared = prepareForAnalysis(channels, sampleRate);
  const result = await analyzeOffThread(prepared.mono, prepared.sampleRate);
  return result ? { bpm: result.bpm, offset: result.offset } : null;
}

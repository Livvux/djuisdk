import { analyzeBeats } from "./beat-grid";

type Job = { id: number; mono: Float32Array; sampleRate: number };

self.onmessage = ({ data: { id, mono, sampleRate } }: MessageEvent<Job>) => {
  let result = null;
  try {
    result = analyzeBeats(mono, sampleRate);
  } catch {
    result = null;
  }
  self.postMessage({ id, result });
};

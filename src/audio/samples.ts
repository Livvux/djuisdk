export const SAMPLE_NAMES = ["Kick", "Snare", "Hat", "Clap"] as const;
type SampleName = (typeof SAMPLE_NAMES)[number];

/** Small drum one-shots computed in place, so the sampler needs no audio files. */
export function synthSample(context: BaseAudioContext, name: SampleName) {
  const rate = context.sampleRate;
  const length = Math.round(rate * (name === "Hat" ? 0.12 : 0.45));
  const buffer = context.createBuffer(1, length, rate);
  const out = buffer.getChannelData(0);
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    const noise = Math.random() * 2 - 1;
    switch (name) {
      case "Kick":
        phase += (2 * Math.PI * (45 + 110 * Math.exp(-t * 30))) / rate;
        out[i] = Math.sin(phase) * Math.exp(-t * 7);
        break;
      case "Snare":
        phase += (2 * Math.PI * 190) / rate;
        out[i] = (Math.sin(phase) * 0.5 * Math.exp(-t * 25) + noise * 0.6 * Math.exp(-t * 14)) * 0.9;
        break;
      case "Hat":
        out[i] = (noise - (i > 0 ? out[i - 1] * 0.6 : 0)) * 0.4 * Math.exp(-t * 45);
        break;
      case "Clap": {
        const burst = [0, 0.011, 0.022].some((s) => t >= s && t < s + 0.008) ? 1 : 0;
        out[i] = noise * (burst * 0.8 + 0.6 * Math.exp(-t * 18) * (t > 0.022 ? 1 : 0));
        break;
      }
    }
  }
  return buffer;
}

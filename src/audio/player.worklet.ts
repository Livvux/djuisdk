import { advance, enterLoop } from "./math";

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

export type PlayerMessage =
  | { type: "load"; channels: Float32Array[] }
  | { type: "play"; playing: boolean }
  | { type: "seek"; position: number }
  | { type: "seek-by"; seconds: number }
  | { type: "trim"; amount: number }
  | { type: "rate"; rate: number }
  | { type: "scratch"; active: boolean; rate: number }
  | { type: "loop"; start: number; end: number };

export type PlayerReport = { position: number; playing: boolean };

const REPORT_EVERY = Math.round(sampleRate / 60);

class DeckPlayer extends AudioWorkletProcessor {
  left: Float32Array | null = null;
  right: Float32Array | null = null;
  pos = 0;
  speed = 0;
  rate = 1;
  playing = false;
  scratching = false;
  scratchRate = 0;
  loopStart = 0;
  loopEnd = 0;
  sinceReport = 0;
  /** Phase-lock correction added to the rate, a fraction of a percent. */
  trim = 0;
  /** A jump while audible crossfades from where it left for 5 ms, so seeks and sync snaps don't click. */
  fadeFrom = 0;
  fadeLeft = 0;
  readonly fadeFrames = Math.round(0.005 * sampleRate);

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<PlayerMessage>) => {
      switch (data.type) {
        case "load":
          [this.left, this.right = data.channels[0]] = data.channels;
          this.pos = this.speed = 0;
          this.playing = false;
          this.loopStart = this.loopEnd = 0;
          this.fadeLeft = 0;
          break;
        case "play":
          this.playing = data.playing;
          break;
        case "seek":
        case "seek-by":
          if (Math.abs(this.speed) > 0.01) {
            this.fadeFrom = this.pos;
            this.fadeLeft = this.fadeFrames;
          }
          this.pos = Math.max(0, data.type === "seek" ? data.position * sampleRate : this.pos + data.seconds * sampleRate);
          break;
        case "trim":
          this.trim = data.amount;
          break;
        case "rate":
          this.rate = data.rate;
          break;
        case "scratch":
          this.scratching = data.active;
          this.scratchRate = data.rate;
          break;
        case "loop":
          this.loopStart = data.start * sampleRate;
          this.loopEnd = data.end * sampleRate;
          this.pos = enterLoop(this.pos, this.loopStart, this.loopEnd);
          break;
      }
      this.report();
    };
  }

  report() {
    this.sinceReport = 0;
    this.port.postMessage({ position: this.pos / sampleRate, playing: this.playing } satisfies PlayerReport);
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
    const [outL, outR = outL] = outputs[0];
    const { left, right } = this;
    if (!left || !right) return true;
    const length = left.length;
    const target = this.scratching ? this.scratchRate : this.playing ? this.rate + this.trim : 0;
    // Scratch follows the hand closely; play/stop ramps like a turntable motor.
    const k = this.scratching ? 0.01 : 0.0015;
    for (let i = 0; i < outL.length; i++) {
      this.speed += (target - this.speed) * k;
      const i0 = Math.floor(this.pos);
      const f = this.pos - i0;
      const i1 = Math.min(i0 + 1, length - 1);
      outL[i] = left[i0] + (left[i1] - left[i0]) * f;
      outR[i] = right[i0] + (right[i1] - right[i0]) * f;
      if (this.fadeLeft > 0) {
        const old = this.fadeLeft-- / this.fadeFrames;
        const j0 = Math.floor(this.fadeFrom);
        const g = this.fadeFrom - j0;
        const j1 = Math.min(j0 + 1, length - 1);
        outL[i] = outL[i] * (1 - old) + (left[j0] + (left[j1] - left[j0]) * g) * old;
        outR[i] = outR[i] * (1 - old) + (right[j0] + (right[j1] - right[j0]) * g) * old;
        this.fadeFrom = Math.min(Math.max(0, this.fadeFrom + this.speed), length - 1);
      }
      this.pos = advance(this.pos, this.speed, length, this.loopStart, this.loopEnd);
      if (this.playing && this.pos >= length - 1) this.playing = false;
    }
    this.sinceReport += outL.length;
    if (this.sinceReport >= REPORT_EVERY) this.report();
    return true;
  }
}

registerProcessor("deck-player", DeckPlayer);

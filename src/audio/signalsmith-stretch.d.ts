declare module "signalsmith-stretch" {
  export interface StretchNode extends AudioWorkletNode {
    start(when?: number): void;
    stop(when?: number): void;
    schedule(change: { output?: number; active?: boolean; semitones?: number; rate?: number }): void;
    latency(): Promise<number>;
  }
  export default function SignalsmithStretch(context: BaseAudioContext, options?: AudioWorkletNodeOptions): Promise<StretchNode>;
}

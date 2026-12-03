import SignalsmithStretch, { type StretchNode } from "signalsmith-stretch";
import playerUrl from "./player.worklet.ts?worker&url";
import type { PlayerMessage, PlayerReport } from "./player.worklet";
import { crossfadeGains, eqGainDb, filterFreqs } from "./math";
import { SAMPLE_NAMES, synthSample } from "./samples";

const RAMP = 0.015;

function ramp(param: AudioParam, value: number, context: BaseAudioContext) {
  param.setTargetAtTime(value, context.currentTime, RAMP);
}

/** One channel strip: player → key lock → EQ → filters → echo → fader → crossfader. */
export class DeckAudio {
  readonly player: AudioWorkletNode;
  readonly report: PlayerReport = { position: 0, playing: false };
  /** context time of the last report, to extrapolate the playhead between reports */
  reportedAt = 0;
  onReport?: () => void;

  private stretch: StretchNode | null = null;
  private dry: GainNode;
  private keyed: GainNode;
  private low: BiquadFilterNode;
  private mid: BiquadFilterNode;
  private high: BiquadFilterNode;
  private lowpass: BiquadFilterNode;
  private highpass: BiquadFilterNode;
  private fadeHighpass: BiquadFilterNode;
  private echoDelay: DelayNode;
  private echoFeedback: GainNode;
  private echoWet: GainNode;
  private fader: GainNode;
  readonly crossfade: GainNode;
  private cueSend: GainNode;
  private keyLock = false;
  private rate = 1;

  private context: AudioContext;

  constructor(context: AudioContext, master: AudioNode, cueBus: AudioNode) {
    const c = (this.context = context);
    this.player = new AudioWorkletNode(c, "deck-player", { numberOfInputs: 0, outputChannelCount: [2] });
    this.player.port.onmessage = ({ data }: MessageEvent<PlayerReport>) => {
      Object.assign(this.report, data);
      this.reportedAt = c.currentTime;
      this.onReport?.();
    };
    this.dry = new GainNode(c);
    this.keyed = new GainNode(c, { gain: 0 });
    const trim = new GainNode(c);
    this.low = new BiquadFilterNode(c, { type: "lowshelf", frequency: 220 });
    this.mid = new BiquadFilterNode(c, { type: "peaking", frequency: 1000, Q: 0.7 });
    this.high = new BiquadFilterNode(c, { type: "highshelf", frequency: 3500 });
    this.lowpass = new BiquadFilterNode(c, { type: "lowpass", frequency: 22050, Q: 1.2 });
    this.highpass = new BiquadFilterNode(c, { type: "highpass", frequency: 10, Q: 1.2 });
    this.fadeHighpass = new BiquadFilterNode(c, { type: "highpass", frequency: 10 });
    this.echoDelay = new DelayNode(c, { maxDelayTime: 2, delayTime: 0.375 });
    this.echoFeedback = new GainNode(c, { gain: 0.45 });
    this.echoWet = new GainNode(c, { gain: 0 });
    const preFader = new GainNode(c);
    this.fader = new GainNode(c);
    this.crossfade = new GainNode(c);
    this.cueSend = new GainNode(c, { gain: 0 });

    this.player.connect(this.dry).connect(trim);
    this.keyed.connect(trim);
    trim.connect(this.low).connect(this.mid).connect(this.high).connect(this.lowpass).connect(this.highpass).connect(this.fadeHighpass);
    this.fadeHighpass.connect(preFader);
    this.fadeHighpass.connect(this.echoDelay).connect(this.echoFeedback).connect(this.echoDelay);
    this.echoDelay.connect(this.echoWet).connect(preFader);
    preFader.connect(this.fader).connect(this.crossfade).connect(master);
    preFader.connect(this.cueSend).connect(cueBus);
  }

  async initKeyLock() {
    this.stretch = await SignalsmithStretch(this.context, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    this.player.connect(this.stretch).connect(this.keyed);
    this.stretch.start();
    this.applyPitch();
  }

  get hasKeyLock() {
    return this.stretch !== null;
  }

  send(message: PlayerMessage) {
    this.player.port.postMessage(message);
  }

  /** Playhead in seconds, extrapolated from the last worklet report. */
  position(rate: number) {
    const { position, playing } = this.report;
    return playing ? position + (this.context.currentTime - this.reportedAt) * rate : position;
  }

  setRate(rate: number) {
    this.rate = rate;
    this.send({ type: "rate", rate });
    this.applyPitch();
  }

  setKeyLock(on: boolean) {
    this.keyLock = on;
    this.applyPitch();
  }

  private applyPitch() {
    const keyed = this.keyLock && this.stretch !== null;
    ramp(this.dry.gain, keyed ? 0 : 1, this.context);
    ramp(this.keyed.gain, keyed ? 1 : 0, this.context);
    // shortcut: key lock pitch-shifts the live player output, so it lags the dry signal by the stretch latency (~0.1 s); fine for a mix, not for beat-exact cueing.
    this.stretch?.schedule({ semitones: -12 * Math.log2(Math.max(0.05, Math.abs(this.rate))) });
  }

  setEq(band: "low" | "mid" | "high", value: number) {
    ramp(this[band].gain, eqGainDb(value), this.context);
  }

  setFilter(value: number) {
    const { lowpass, highpass } = filterFreqs(value);
    ramp(this.lowpass.frequency, lowpass, this.context);
    ramp(this.highpass.frequency, highpass, this.context);
  }

  setFadeFilter(amount: number) {
    ramp(this.fadeHighpass.frequency, 10 * Math.pow(400, amount), this.context);
  }

  setFader(value: number) {
    ramp(this.fader.gain, value * value, this.context);
  }

  setCrossfade(gain: number) {
    ramp(this.crossfade.gain, gain, this.context);
  }

  setCue(on: boolean) {
    ramp(this.cueSend.gain, on ? 1 : 0, this.context);
  }

  setEcho(on: boolean, mix: number, seconds: number, feedback: number) {
    ramp(this.echoWet.gain, on ? mix : 0, this.context);
    this.echoDelay.delayTime.setTargetAtTime(Math.min(2, seconds), this.context.currentTime, 0.05);
    ramp(this.echoFeedback.gain, feedback, this.context);
  }
}

export class Engine {
  readonly decks: [DeckAudio, DeckAudio];
  private master: GainNode;
  private meter: AnalyserNode;
  private meterData = new Float32Array(1024);
  private phonesCue: GainNode;
  private phonesMaster: GainNode;
  private phonesLevel: GainNode;
  private phonesAudio = new Audio();
  private samples: AudioBuffer[];
  private sampler: GainNode;

  static async create() {
    const context = new AudioContext({ latencyHint: "interactive" });
    await context.audioWorklet.addModule(playerUrl);
    const engine = new Engine(context);
    // Key lock is optional: without the stretch worklet the decks still play, the button just stays inert.
    await Promise.all(engine.decks.map((d) => d.initKeyLock().catch((error: unknown) => console.warn("Key lock unavailable", error))));
    return engine;
  }

  readonly context: AudioContext;

  private constructor(context: AudioContext) {
    const c = (this.context = context);
    this.master = new GainNode(c);
    this.meter = new AnalyserNode(c, { fftSize: 1024 });
    this.phonesCue = new GainNode(c);
    this.phonesMaster = new GainNode(c, { gain: 0 });
    this.phonesLevel = new GainNode(c, { gain: 0.7 });
    this.sampler = new GainNode(c, { gain: 0.8 });
    this.samples = SAMPLE_NAMES.map((name) => synthSample(c, name));
    const cueBus = new GainNode(c);
    const phonesOut = new MediaStreamAudioDestinationNode(c);
    this.master.connect(this.meter);
    this.master.connect(c.destination);
    this.sampler.connect(this.master);
    cueBus.connect(this.phonesCue).connect(this.phonesLevel);
    this.master.connect(this.phonesMaster).connect(this.phonesLevel);
    this.phonesLevel.connect(phonesOut);
    this.phonesAudio.srcObject = phonesOut.stream;
    this.decks = [new DeckAudio(c, this.master, cueBus), new DeckAudio(c, this.master, cueBus)];
  }

  resume() {
    if (this.context.state === "suspended") void this.context.resume();
  }

  async decode(file: Blob) {
    return this.context.decodeAudioData(await file.arrayBuffer());
  }

  setCrossfader(x: number) {
    const gains = crossfadeGains(x);
    this.decks.forEach((d, i) => d.setCrossfade(gains[i]));
  }

  setMaster(value: number) {
    ramp(this.master.gain, value * value, this.context);
  }

  setPhonesMix(value: number) {
    const [cue, master] = crossfadeGains(value);
    ramp(this.phonesCue.gain, cue, this.context);
    ramp(this.phonesMaster.gain, master, this.context);
  }

  setPhonesLevel(value: number) {
    ramp(this.phonesLevel.gain, value * value, this.context);
  }

  masterLevel() {
    this.meter.getFloatTimeDomainData(this.meterData);
    let sum = 0;
    for (const v of this.meterData) sum += v * v;
    return Math.sqrt(sum / this.meterData.length);
  }

  playSample(index: number) {
    const source = new AudioBufferSourceNode(this.context, { buffer: this.samples[index] });
    source.connect(this.sampler);
    source.start();
  }

  /** Routes the cue bus to a second output device; an empty id turns headphones off. */
  async setOutputs(masterId: string, phonesId: string) {
    const ctx = this.context as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    await ctx.setSinkId?.(masterId);
    if (!phonesId) {
      this.phonesAudio.pause();
      return;
    }
    await this.phonesAudio.setSinkId(phonesId);
    await this.phonesAudio.play();
  }
}

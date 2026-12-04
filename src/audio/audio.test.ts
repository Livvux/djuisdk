import { describe, expect, it } from "vitest";
import { detectGrid, peaks } from "./analyze";
import { analyzeBeats, prepareForAnalysis } from "./beat-grid";
import { advance, autoLoop, crossfadeGains, enterLoop, filterFreqs, formatTime, fxSettings, gridFromTaps, gridWithBpm, matchFactor, rangeFor, syncOffset } from "./math";

function clickTrack(bpm: number, seconds: number, sampleRate = 44100, start = 0.25) {
  const out = new Float32Array(seconds * sampleRate);
  for (let t = start; t < seconds; t += 60 / bpm) {
    const i0 = Math.round(t * sampleRate);
    for (let i = 0; i < 2000 && i0 + i < out.length; i++) {
      out[i0 + i] = Math.sin((2 * Math.PI * 60 * i) / sampleRate) * Math.exp(-i / 400);
    }
  }
  return out;
}

describe("analyzeBeats", () => {
  const analyze = (data: Float32Array) => {
    const { mono, sampleRate } = prepareForAnalysis([data], 44100);
    return analyzeBeats(mono, sampleRate);
  };

  it.each([120, 128, 92, 174])("finds %d BPM with beats on the kicks", (bpm) => {
    const result = analyze(clickTrack(bpm, 30));
    const beat = 60 / bpm;
    expect(Math.abs((result?.bpm ?? 0) - bpm)).toBeLessThan(0.05);
    const phase = (((result!.offset - 0.25) % beat) + beat) % beat;
    expect(Math.min(phase, beat - phase)).toBeLessThan(0.005);
  });

  it("gives no grid for audio without a beat", async () => {
    // Seeded: this exact noise once ended in a one-beat section whose NaN slope hung the analyzer.
    let x = (3 * 2654435761) % 4294967296;
    const noise = new Float32Array(44100 * 20).map(() => (x = (x * 1664525 + 1013904223) % 4294967296) / 2147483648 - 1);
    expect(await detectGrid([noise], 44100)).toBeNull();
    expect(await detectGrid([new Float32Array(44100 * 5)], 44100)).toBeNull();
    expect((await detectGrid([clickTrack(120, 20)], 44100))?.bpm).toBeCloseTo(120, 1);
  });
});

describe("peaks", () => {
  it("normalises to 1", () => {
    const p = peaks([clickTrack(120, 4)], 44100, 100);
    expect(p.length).toBe(400);
    expect(Math.max(...p)).toBeCloseTo(1);
  });
});

describe("advance", () => {
  it("wraps forward and backward inside a loop", () => {
    expect(advance(99.5, 1, 1000, 50, 100)).toBeCloseTo(50.5);
    expect(advance(50.2, -1, 1000, 50, 100)).toBeCloseTo(99.2);
  });

  it("ignores the loop when the head starts outside it", () => {
    expect(advance(120, 1, 1000, 50, 100)).toBe(121);
  });

  it("folds a head that just overshot a new loop end back into the loop", () => {
    expect(enterLoop(105, 50, 100)).toBe(55);
    expect(enterLoop(80, 50, 100)).toBe(80);
    expect(enterLoop(160, 50, 100)).toBe(160);
  });

  it("clamps to the track", () => {
    expect(advance(0.5, -1, 1000, 0, 0)).toBe(0);
    expect(advance(999, 2, 1000, 0, 0)).toBe(999);
  });
});

describe("mixer math", () => {
  it("crossfader is equal power", () => {
    const [a, b] = crossfadeGains(0);
    expect(a * a + b * b).toBeCloseTo(1);
    expect(crossfadeGains(-1)).toEqual([1, 0]);
    expect(crossfadeGains(1)[0]).toBeCloseTo(0);
  });

  it("filter centre is transparent, edges sweep", () => {
    expect(filterFreqs(0)).toEqual({ lowpass: 22050, highpass: 10 });
    expect(filterFreqs(-1).lowpass).toBeCloseTo(100);
    expect(filterFreqs(1).highpass).toBeCloseTo(8000);
  });
});

describe("fx settings", () => {
  it("syncs echo and modulation to the beat", () => {
    const fx = fxSettings(0.5, 0, 120);
    expect(fx.delay).toBeCloseTo(0.25);
    expect(fx.lfoHz).toBeCloseTo(0.25); // one sweep every 8 beats at 120 BPM
    expect(fx.decay).toBeCloseTo(2.1);
  });

  it("amount darkens the reverb from 12 kHz to 1.5 kHz", () => {
    expect(fxSettings(1, 0, 120).damp).toBeCloseTo(12000);
    expect(fxSettings(1, 0.9, 120).damp).toBeCloseTo(1500);
  });
});

describe("beat math", () => {
  it("auto loop snaps to the grid beat at or before the head", () => {
    expect(autoLoop(1.3, 120, 0.25, 4)).toEqual({ start: 1.25, end: 3.25 });
    expect(autoLoop(1.25, 120, 0.25, 1)).toEqual({ start: 1.25, end: 1.75 });
  });

  it("sync offset takes the shortest way, at any rate", () => {
    const clock = (position: number, bpm = 120, rate = 1) => ({ grid: { bpm, offset: 0 }, position, rate });
    expect(syncOffset(clock(2.0), clock(1.1))).toBeCloseTo(-0.1);
    expect(syncOffset(clock(2.0), clock(1.4))).toBeCloseTo(0.1);
    // A 100 BPM track at 1.2× plays at 120 BPM: its beats are 0.5 s apart in playback time.
    expect(syncOffset(clock(2.0), clock(0.6 + 0.06, 100, 1.2))).toBeCloseTo(-0.06);
    expect(syncOffset(clock(2.0), clock(2.0 + 0.5, 120), 4)).toBeCloseTo(-0.5);
  });

  it("matches at same, half or double time, whichever is closest", () => {
    expect(matchFactor(126, 124)).toBe(1);
    expect(matchFactor(70, 140)).toBe(0.5);
    expect(matchFactor(172, 87)).toBe(2);
  });

  it("widens the tempo range only when needed", () => {
    expect(rangeFor(1.05, 0.1)).toBe(0.1);
    expect(rangeFor(1.12, 0.1)).toBe(0.16);
    expect(rangeFor(0.7, 0.06)).toBe(0.5);
  });

  it("taps give tempo and beat one", () => {
    expect(gridFromTaps([1, 1.5, 2])).toBeNull();
    const grid = gridFromTaps([10, 10.5, 11.01, 11.49, 12]);
    expect(grid?.bpm).toBeCloseTo(120, 0);
    expect(grid!.offset % 0.5).toBeCloseTo(0, 1);
  });

  it("a new BPM keeps the beat at the playhead and its place in the bar", () => {
    const grid = gridWithBpm({ bpm: 120, offset: 0.1 }, 125, 10.1);
    // Beat 20 (bar position 0) sat at 10.1 s; it still does.
    const beats = (10.1 - grid.offset) / (60 / 125);
    expect(beats - Math.round(beats)).toBeCloseTo(0, 6);
    expect(((Math.round(beats) % 4) + 4) % 4).toBe(0);
  });

  it("formats time", () => {
    expect(formatTime(61.25)).toBe("1:01.3");
    expect(formatTime(0)).toBe("0:00.0");
    expect(formatTime(59.97)).toBe("1:00.0");
  });
});

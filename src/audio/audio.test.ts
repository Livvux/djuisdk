import { describe, expect, it } from "vitest";
import { detectBpm, peaks } from "./analyze";
import { advance, autoLoop, crossfadeGains, enterLoop, filterFreqs, formatTime, fxSettings, phaseShift } from "./math";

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

describe("detectBpm", () => {
  it.each([120, 128, 92])("finds %d BPM and the first beat", (bpm) => {
    const result = detectBpm([clickTrack(bpm, 30)], 44100);
    expect(result?.bpm).toBe(bpm);
    expect(Math.abs((result?.offset ?? 0) - 0.25)).toBeLessThan(0.02);
  });

  it("returns null for silence", () => {
    expect(detectBpm([new Float32Array(44100 * 5)], 44100)).toBeNull();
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

  it("phase shift takes the shortest way", () => {
    expect(phaseShift(1.1, 120, 0, 2.0, 120, 0)).toBeCloseTo(-0.1);
    expect(phaseShift(1.4, 120, 0, 2.0, 120, 0)).toBeCloseTo(0.1);
  });

  it("formats time", () => {
    expect(formatTime(61.25)).toBe("1:01.3");
    expect(formatTime(0)).toBe("0:00.0");
    expect(formatTime(59.97)).toBe("1:00.0");
  });
});

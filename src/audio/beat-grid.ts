// Ported from UI SDK DJ (https://github.com/mateusz-wierzbicki/ui-sdk-dj), src/audio/beat-grid.ts.
// Copyright (c) 2026 shadcndesign.com. MIT License, full text in THIRD_PARTY_NOTICES.md.

type BeatAnalysis = {
  bpm: number
  /** Time of the first downbeat, in seconds, at or after zero. */
  offset: number
  /** Every beat's time, when the tempo moves or the beat shifts; null when one steady grid fits. */
  beats: number[] | null
  /** How clearly the beats line up with the grid, roughly 1 (none) to 10+ (very clear). */
  confidence: number
}

type Envelope = { onset: Float32Array; low: Float32Array; fps: number }

const HOP = 64
const MIN_BPM = 70
const MAX_BPM = 180

const WINDOW = 512
/** New energy registers as a hit enters the window, about a third of a window before its center. */
const WINDOW_SKEW = 0.33

/** Moves an envelope later by a fractional number of frames. */
function delay(values: Float32Array, frames: number) {
  const copy = Float32Array.from(values)
  const whole = Math.floor(frames)
  const part = frames - whole
  for (let i = 0; i < values.length; i++) {
    const a = copy[i - whole] ?? 0
    const b = copy[i - whole - 1] ?? 0
    values[i] = a * (1 - part) + b * part
  }
}

/** In-place radix-2 FFT over separate real and imaginary arrays. */
function fft(re: Float32Array, im: Float32Array) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const step = (-2 * Math.PI) / size
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < size / 2; k++) {
        const angle = step * k
        const cos = Math.cos(angle)
        const sin = Math.sin(angle)
        const a = start + k
        const b = a + size / 2
        const tr = re[b] * cos - im[b] * sin
        const ti = re[b] * sin + im[b] * cos
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
      }
    }
  }
}

/**
 * Spectral flux: how much new energy appears at each moment, summed over frequencies, from
 * overlapping 46 ms windows every 5.8 ms. The bass band is kept apart too, since kicks carry the
 * beat and mark the downbeat. Windows are centered on their frame, so frame times are real times.
 */
function onsetEnvelope(mono: Float32Array, sampleRate: number): Envelope {
  const frames = Math.floor(mono.length / HOP)
  const hann = new Float32Array(WINDOW)
  for (let i = 0; i < WINDOW; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW)
  const binHz = sampleRate / WINDOW
  const lowTop = Math.max(2, Math.round(150 / binHz))
  const fullTop = Math.min(WINDOW / 2, Math.round(5000 / binHz))
  const re = new Float32Array(WINDOW)
  const im = new Float32Array(WINDOW)
  let previous = new Float32Array(fullTop)
  let current = new Float32Array(fullTop)
  const lowFlux = new Float32Array(frames)
  const fullFlux = new Float32Array(frames)

  for (let frame = 0; frame < frames; frame++) {
    const start = frame * HOP - WINDOW / 2
    for (let i = 0; i < WINDOW; i++) {
      const index = start + i
      re[i] = index >= 0 && index < mono.length ? mono[index] * hann[i] : 0
      im[i] = 0
    }
    fft(re, im)
    let low = 0
    let full = 0
    for (let bin = 1; bin < fullTop; bin++) {
      const magnitude = Math.log1p(100 * Math.sqrt(re[bin] * re[bin] + im[bin] * im[bin]))
      current[bin] = magnitude
      const rise = magnitude - previous[bin]
      if (rise > 0) {
        full += rise
        if (bin < lowTop) low += rise
      }
    }
    if (frame > 0) {
      lowFlux[frame] = low
      fullFlux[frame] = full
    }
    ;[previous, current] = [current, previous]
  }

  const normalize = (values: Float32Array) => {
    const sorted = Float32Array.from(values).sort()
    const scale = sorted[Math.floor(sorted.length * 0.98)] || 1
    for (let i = 0; i < values.length; i++) values[i] /= scale
    return values
  }
  normalize(lowFlux)
  normalize(fullFlux)
  delay(lowFlux, (WINDOW * WINDOW_SKEW) / HOP)
  delay(fullFlux, (WINDOW * WINDOW_SKEW) / HOP)

  const fps = sampleRate / HOP
  const combined = new Float32Array(frames)
  for (let frame = 0; frame < frames; frame++) combined[frame] = 0.5 * fullFlux[frame] + 0.5 * lowFlux[frame]
  const onset = new Float32Array(frames)
  const window = Math.max(1, Math.round(fps * 0.25))
  let running = 0
  for (let frame = 0; frame < frames; frame++) {
    running += combined[frame]
    if (frame >= window) running -= combined[frame - window]
    onset[frame] = Math.max(0, combined[frame] - running / Math.min(frame + 1, window))
  }
  return { onset, low: lowFlux, fps }
}

/** Folds the envelope onto one beat period: a sharp peak means the period fits the music. */
function fold(onset: Float32Array, period: number, bins: number) {
  const histogram = new Float32Array(bins)
  for (let frame = 0; frame < onset.length; frame++) {
    const value = onset[frame]
    if (value === 0) continue
    const phase = frame / period
    histogram[Math.floor((phase - Math.floor(phase)) * bins) % bins] += value
  }
  return histogram
}

function sharpness(histogram: Float32Array) {
  let sum = 0
  let best = 0
  const bins = histogram.length
  for (let bin = 0; bin < bins; bin++) {
    const smoothed = histogram[(bin + bins - 1) % bins] * 0.25 + histogram[bin] * 0.5 + histogram[(bin + 1) % bins] * 0.25
    sum += histogram[bin]
    if (smoothed > best) best = smoothed
  }
  return sum > 0 ? best / (sum / bins) : 0
}

function tempoPrior(bpm: number) {
  const octaves = Math.log2(bpm / 118)
  return Math.exp(-0.5 * (octaves / 0.75) ** 2)
}

/**
 * Tries every tempo in range against the whole song, then refines the best few. Folding is
 * cheap, and scanning everything avoids locking onto a related tempo like 4/5 or 2/3 of the beat.
 */
function bestTempo(onset: Float32Array, fps: number) {
  const scored: { bpm: number; score: number }[] = []
  for (let bpm = MIN_BPM; bpm <= MAX_BPM; bpm += 0.1) {
    scored.push({ bpm, score: sharpness(fold(onset, (60 * fps) / bpm, 96)) * (0.85 + 0.15 * tempoPrior(bpm)) })
  }
  scored.sort((a, b) => b.score - a.score)
  let best = { bpm: scored[0].bpm, score: 0 }
  for (const candidate of scored.slice(0, 3)) {
    for (let bpm = candidate.bpm - 0.15; bpm <= candidate.bpm + 0.15; bpm += 0.005) {
      const score = sharpness(fold(onset, (60 * fps) / bpm, 96)) * (0.85 + 0.15 * tempoPrior(bpm))
      if (score > best.score) best = { bpm, score }
    }
  }
  return best
}

/** Where in the beat the hits land, interpolated between histogram bins. */
function beatPhase(onset: Float32Array, period: number) {
  const bins = 192
  const histogram = fold(onset, period, bins)
  const smoothed = new Float32Array(bins)
  for (let bin = 0; bin < bins; bin++) {
    smoothed[bin] = histogram[(bin + bins - 1) % bins] * 0.25 + histogram[bin] * 0.5 + histogram[(bin + 1) % bins] * 0.25
  }
  let peak = 0
  for (let bin = 1; bin < bins; bin++) if (smoothed[bin] > smoothed[peak]) peak = bin
  const before = smoothed[(peak + bins - 1) % bins]
  const after = smoothed[(peak + 1) % bins]
  const curve = before - 2 * smoothed[peak] + after
  const shift = curve !== 0 ? (0.5 * (before - after)) / curve : 0
  return (((peak + 0.5 + shift) / bins) % 1 + 1) % 1
}

/** Which beat of four is the downbeat: the one where the bass hits hardest on average. */
/**
 * Which of the first four beats starts the bar: the one with the most bass. `preferred` (the
 * song's first clear hit) wins unless another beat carries clearly more bass, since most songs
 * open on beat one.
 */
function downbeatIndex(low: Float32Array, fps: number, firstBeat: number, beat: number, preferred?: number) {
  const sums = [0, 0, 0, 0]
  const counts = [0, 0, 0, 0]
  for (let n = 0; ; n++) {
    const frame = Math.round((firstBeat + n * beat) * fps)
    if (frame >= low.length) break
    let value = 0
    for (let f = Math.max(0, frame - 2); f <= Math.min(low.length - 1, frame + 2); f++) value = Math.max(value, low[f])
    sums[n % 4] += value
    counts[n % 4]++
  }
  const mean = (k: number) => sums[k] / Math.max(1, counts[k])
  let best = 0
  for (let k = 1; k < 4; k++) if (mean(k) > mean(best) * 1.04) best = k
  if (preferred !== undefined && mean(best) <= mean(preferred) * 1.15) return preferred
  return best
}

/** Average low-band (kick) strength at the beats of a grid, within an optional time range. */
function kickStrength(low: Float32Array, fps: number, first: number, beat: number, from = 0, to = Infinity) {
  if (!(beat > 0) || !Number.isFinite(first)) return 0
  let sum = 0
  let count = 0
  for (let n = Math.ceil((from - first) / beat); ; n++) {
    const time = first + n * beat
    const frame = Math.round(time * fps)
    if (time > to || frame >= low.length) break
    if (frame < 0) continue
    let value = 0
    for (let f = Math.max(0, frame - 2); f <= Math.min(low.length - 1, frame + 2); f++) value = Math.max(value, low[f])
    sum += value
    count++
  }
  return count ? sum / count : 0
}

/**
 * A beat tracker can lock onto the offbeat when the hi-hats or the bassline are as busy as the
 * kicks. Beats belong on the kicks: the hits with the sharpest attacks and the most bass. The grid
 * moves half a beat when the in-between points win on both together by a clear margin.
 */
function onKicks(low: Float32Array, fps: number, levels: Levels, first: number, beat: number, from = 0, to = Infinity) {
  const on = kickStrength(low, fps, first, beat, from, to)
  const off = kickStrength(low, fps, first + beat / 2, beat, from, to)
  const hitOn = attackStrength(levels, first, beat, from, to)
  const hitOff = attackStrength(levels, first + beat / 2, beat, from, to)
  const offbeatWins = (hitOff / Math.max(hitOn, 1e-6)) * (off / Math.max(on, 1e-6))
  return offbeatWins > 1.3 ? first + beat / 2 : first
}

/** Spreads each onset over a little time, so beats a few milliseconds early or late still count. */
function localScore(onset: Float32Array, period: number) {
  const radius = Math.max(1, Math.round(period / 2))
  const window = new Float32Array(radius * 2 + 1)
  for (let k = -radius; k <= radius; k++) window[k + radius] = Math.exp(-0.5 * ((k * 32) / period) ** 2)
  let mean = 0
  for (const value of onset) mean += value
  mean /= onset.length
  let variance = 0
  for (const value of onset) variance += (value - mean) ** 2
  const scale = 1 / Math.sqrt(variance / onset.length || 1)
  const out = new Float32Array(onset.length)
  for (let t = 0; t < onset.length; t++) {
    let sum = 0
    for (let k = -radius; k <= radius; k++) {
      const i = t + k
      if (i >= 0 && i < onset.length) sum += onset[i] * window[k + radius]
    }
    out[t] = sum * scale
  }
  return out
}

/**
 * Follows the beat through the whole song (Ellis 2007, as librosa does): each beat is where the
 * music hits hardest, chained to the previous beat by a penalty for straying from the tempo.
 * Tempo changes and shifted sections come out as they are instead of being forced onto one grid.
 */
function trackBeats(onset: Float32Array, fps: number, bpm: number) {
  const period = (60 * fps) / bpm
  const score = localScore(onset, period)
  const n = score.length
  const cumulative = new Float64Array(n)
  const previous = new Int32Array(n).fill(-1)
  const tightness = 100
  const from = Math.round(2 * period)
  const to = Math.max(1, Math.round(period / 2))
  for (let t = 0; t < n; t++) {
    let best = -Infinity
    let arg = -1
    for (let gap = to; gap <= from; gap++) {
      const before = t - gap
      if (before < 0) break
      const value = cumulative[before] - tightness * Math.log(gap / period) ** 2
      if (value > best) {
        best = value
        arg = before
      }
    }
    cumulative[t] = score[t] + (arg >= 0 ? Math.max(0, best) : 0)
    previous[t] = arg >= 0 && best > 0 ? arg : -1
  }

  let peak = 0
  for (let t = 0; t < n; t++) if (cumulative[t] > peak) peak = cumulative[t]
  let last = n - 1
  const tail = Math.max(0, n - Math.round(period * 1.5))
  let tailBest = -Infinity
  for (let t = tail; t < n; t++) {
    if (cumulative[t] > tailBest) {
      tailBest = cumulative[t]
      last = t
    }
  }
  const frames: number[] = []
  for (let t = last; t >= 0; t = previous[t]) frames.push(t)
  frames.reverse()

  const strength = frames.map((frame) => score[frame])
  const typical = [...strength].sort((x, y) => x - y)[Math.floor(strength.length / 2)] ?? 0
  let start = 0
  let end = frames.length - 1
  while (start < end && strength[start] < typical * 0.4) start++
  while (end > start && strength[end] < typical * 0.4) end--

  return frames.slice(start, end + 1).map((frame) => {
    const before = score[frame - 1] ?? score[frame]
    const after = score[frame + 1] ?? score[frame]
    const curve = before - 2 * score[frame] + after
    const shift = curve < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (before - after)) / curve)) : 0
    return (frame + 0.5 + shift) / fps
  })
}

/** A straight line through the beat times: its slope is the beat length, its spread how steady they are. */
function fitLine(times: number[]) {
  const n = times.length
  const meanIndex = (n - 1) / 2
  const meanTime = times.reduce((sum, time) => sum + time, 0) / n
  let covariance = 0
  let variance = 0
  times.forEach((time, index) => {
    covariance += (index - meanIndex) * (time - meanTime)
    variance += (index - meanIndex) ** 2
  })
  const slope = covariance / variance
  const intercept = meanTime - slope * meanIndex
  const residuals = times.map((time, index) => Math.abs(time - (intercept + slope * index)))
  const sorted = [...residuals].sort((x, y) => x - y)
  return { slope, intercept, spread: sorted[Math.floor(n * 0.9)] ?? 0 }
}

const STEADY_SECONDS = 0.008
const SECTION_TOLERANCE = 0.016
const MIN_SECTION_BEATS = 8
const LONG_SECTION_BEATS = 16
const STEADY_SONG_SECONDS = 0.02

/** fitLine for beats that aren't consecutive: a line through (index, time) points. */
function fitPoints(points: { index: number; time: number }[]) {
  const n = points.length
  const meanIndex = points.reduce((sum, point) => sum + point.index, 0) / n
  const meanTime = points.reduce((sum, point) => sum + point.time, 0) / n
  let covariance = 0
  let variance = 0
  for (const point of points) {
    covariance += (point.index - meanIndex) * (point.time - meanTime)
    variance += (point.index - meanIndex) ** 2
  }
  const slope = covariance / variance
  return { slope, intercept: meanTime - slope * meanIndex }
}

type Section = { start: number; end: number; slope: number; intercept: number }

/**
 * Splits the tracked beats into sections that each keep one steady tempo, so tracking jitter is
 * removed while real tempo changes and shifted sections stay. Each section is a straight grid.
 */
function sectionsOf(times: number[]): Section[] {
  const sections: Section[] = []
  let start = 0
  while (start < times.length) {
    let end = Math.min(times.length, start + MIN_SECTION_BEATS)
    let fit = fitLine(times.slice(start, end))
    while (end < times.length) {
      const next = fitLine(times.slice(start, end + 1))
      if (next.spread > SECTION_TOLERANCE) break
      fit = next
      end++
    }
    // A lone trailing beat has no slope of its own (NaN would hang the beat loops): it joins the last section.
    if (end - start < 2 && sections.length) {
      sections[sections.length - 1].end = end
      break
    }
    sections.push({ start, end, slope: fit.slope, intercept: fit.intercept })
    start = end
  }
  return sections
}

function straighten(times: number[], sections: Section[]) {
  const out = new Array<number>(times.length)
  for (const section of sections) {
    for (let i = section.start; i < section.end; i++) out[i] = section.intercept + section.slope * (i - section.start)
  }
  return out
}

/**
 * The onset curve finds beats to a few milliseconds; DJ grids sit on the very start of each kick.
 * This measures, sample by sample, where the attack of the hit nearest each grid line starts (where
 * the level first climbs 30% of the way from what came before to the hit), then fits the grid
 * through the clearest attacks: the phase, and the tempo too when it only needs a nudge.
 */
const ATTACK_BLOCK = 0.0005
const ATTACK_SEARCH = 0.035
const ATTACK_OUTLIER = 0.004

type Levels = { level: Float32Array; blockSeconds: number }

/** Peak level in half-millisecond blocks: fine enough to see where a hit starts. */
function blockLevels(mono: Float32Array, sampleRate: number): Levels {
  const size = Math.max(1, Math.round(sampleRate * ATTACK_BLOCK))
  const blocks = Math.floor(mono.length / size)
  const level = new Float32Array(blocks)
  for (let b = 0; b < blocks; b++) {
    let peak = 0
    for (let k = b * size; k < (b + 1) * size; k++) peak = Math.max(peak, Math.abs(mono[k]))
    level[b] = peak
  }
  return { level, blockSeconds: size / sampleRate }
}

/** How much the level jumps over what came just before it, at block j. */
function jumpAt(level: Float32Array, j: number) {
  let prior = 0
  for (let k = j - 10; k < j - 2; k++) prior += (level[k] ?? 0) / 8
  return { jump: (level[j] ?? 0) - prior, prior }
}

/** Average sharpest attack within 10 ms of each beat of a grid, within an optional time range. */
function attackStrength({ level, blockSeconds }: Levels, first: number, beat: number, from = 0, to = Infinity) {
  if (!(beat > 0) || !Number.isFinite(first)) return 0
  const reach = Math.round(0.01 / blockSeconds)
  let sum = 0
  let count = 0
  for (let n = Math.ceil((from - first) / beat); ; n++) {
    const time = first + n * beat
    const center = Math.round(time / blockSeconds)
    if (time > to || center + reach >= level.length) break
    if (center - reach < 10) continue
    let best = 0
    for (let j = center - reach; j <= center + reach; j++) best = Math.max(best, jumpAt(level, j).jump)
    sum += best
    count++
  }
  return count ? sum / count : 0
}

/** The number of the first beat (counting from `first`) that lands on a clear hit. */
function firstClearBeat({ level, blockSeconds }: Levels, first: number, beat: number) {
  const reach = Math.round(0.01 / blockSeconds)
  const jumps: number[] = []
  for (let n = 0; ; n++) {
    const center = Math.round((first + n * beat) / blockSeconds)
    if (center + reach >= level.length) break
    let best = 0
    for (let j = Math.max(0, center - reach); j <= center + reach; j++) best = Math.max(best, jumpAt(level, j).jump)
    jumps.push(best)
  }
  const median = [...jumps].sort((x, y) => x - y)[Math.floor(jumps.length / 2)] ?? 0
  const found = jumps.findIndex((jump) => jump >= median * 0.6)
  return Math.max(0, found)
}

function snapToAttacks({ level, blockSeconds }: Levels, bpm: number, offset: number, from = 0, to = Infinity) {
  const blocks = level.length
  const beat = 60 / bpm
  const search = Math.round(ATTACK_SEARCH / blockSeconds)
  const hits: { index: number; time: number; jump: number }[] = []
  const last = Math.min(to, blocks * blockSeconds - ATTACK_SEARCH)
  for (let n = Math.ceil((Math.max(from, ATTACK_SEARCH) - offset) / beat); offset + n * beat <= last; n++) {
    const center = Math.round((offset + n * beat) / blockSeconds)
    let best = -1
    let bestJump = 0
    let bestPrior = 0
    for (let j = center - search; j <= center + search; j++) {
      const { jump, prior } = jumpAt(level, j)
      if (jump > bestJump) {
        best = j
        bestJump = jump
        bestPrior = prior
      }
    }
    if (best < 0) continue
    let start = best
    while (start > best - search && level[start - 1] - bestPrior > bestJump * 0.3) start--
    hits.push({ index: n, time: start * blockSeconds, jump: bestJump })
  }
  const unchanged = { bpm, offset }
  if (hits.length < 8) return unchanged
  const jumps = hits.map((hit) => hit.jump).sort((x, y) => x - y)
  let clear = hits.filter((hit) => hit.jump >= jumps[Math.floor(jumps.length / 2)] * 0.5)
  // Start from the grid moved by the median shift, then fit and drop stray hits twice.
  const shifts = clear.map((hit) => hit.time - (offset + hit.index * beat)).sort((x, y) => x - y)
  let line = { slope: beat, intercept: offset + shifts[Math.floor(shifts.length / 2)] }
  for (let round = 0; round < 2; round++) {
    const kept = clear.filter((hit) => Math.abs(hit.time - (line.intercept + line.slope * hit.index)) < ATTACK_OUTLIER)
    if (kept.length < 8) break
    clear = kept
    line = fitPoints(clear.map((hit) => ({ index: hit.index, time: hit.time })))
  }
  // A tempo change this small is a correction; anything bigger means the attacks fooled the fit.
  if (Math.abs(line.slope / beat - 1) > 0.0005) line = { slope: beat, intercept: offset + shifts[Math.floor(shifts.length / 2)] }
  if (Math.abs(line.intercept - offset) > ATTACK_SEARCH) return unchanged
  return { bpm: 60 / line.slope, offset: line.intercept }
}

/**
 * Tempo, the first downbeat and, when the song doesn't keep one steady tempo, every beat. Steady
 * songs get an exact straight grid; the rest keep the beats the tracker found.
 */
function analyzeBeats(mono: Float32Array, sampleRate: number): BeatAnalysis | null {
  if (mono.length < sampleRate * 4) return null
  const { onset, low, fps } = onsetEnvelope(mono, sampleRate)
  const levels = blockLevels(mono, sampleRate)
  const tempo = bestTempo(onset, fps)
  if (!tempo.score) return null
  const tracked = trackBeats(onset, fps, tempo.bpm)
  const intervals = tracked.slice(1).map((time, i) => time - tracked[i])
  const median = [...intervals].sort((x, y) => x - y)[Math.floor(intervals.length / 2)]
  /** One exact grid: beats on the kicks, on the attacks, and bar one on the song's first hit. */
  const steady = (bpm: number): BeatAnalysis => {
    const exact = Math.abs(bpm - tempo.bpm) < 0.05 ? tempo.bpm : bpm
    const period = (60 * fps) / exact
    const firstBeat = onKicks(low, fps, levels, (beatPhase(onset, period) * period) / fps, 60 / exact)
    const snapped = snapToAttacks(levels, exact, firstBeat)
    const beat = 60 / snapped.bpm
    const start = snapped.offset - Math.floor(snapped.offset / beat) * beat
    const downbeat = start + downbeatIndex(low, fps, start, beat, firstClearBeat(levels, start, beat) % 4) * beat
    const bar = beat * 4
    return { bpm: Math.round(snapped.bpm * 1000) / 1000, offset: ((downbeat % bar) + bar) % bar, beats: null, confidence: tempo.score }
  }
  if (tracked.length < 8 || !median) return steady(tempo.bpm)

  const line = fitLine(tracked)
  if (line.spread < STEADY_SECONDS) return steady(60 / line.slope)

  // Long sections that all sit on one straight line mean a steady song whose tracking wobbled in
  // a quiet or busy stretch; only long sections that disagree are a real tempo change or shift.
  const sections = sectionsOf(tracked)
  // A stretch tracked on the offbeat is the same grid half a beat out, not a different grid.
  for (const section of sections) {
    const start = tracked[section.start]
    const end = tracked[section.end - 1]
    if (onKicks(low, fps, levels, start, section.slope, start, end) === start) continue
    section.intercept += section.slope / 2
    for (let i = section.start; i < section.end; i++) tracked[i] += section.slope / 2
  }
  const long = sections.filter((section) => section.end - section.start >= LONG_SECTION_BEATS)
  const covered = long.reduce((sum, section) => sum + section.end - section.start, 0)
  if (long.length && covered >= tracked.length * 0.6) {
    // Number beats by time from the longest section, not by position in the list: a stray extra
    // or missing beat in a break would otherwise put every later beat one number off.
    const anchor = long.reduce((best, section) => (section.end - section.start > best.end - best.start ? section : best))
    const anchorTime = anchor.intercept
    const number = (time: number) => Math.round((time - anchorTime) / anchor.slope)
    const points = long.flatMap((section) => Array.from({ length: section.end - section.start }, (_, k) => ({ index: number(tracked[section.start + k]), time: tracked[section.start + k] })))
    const global = fitPoints(points)
    const agrees = long.every((section) => {
      const residuals = []
      for (let i = section.start; i < section.end; i++) residuals.push(Math.abs(tracked[i] - (global.intercept + global.slope * number(tracked[i]))))
      residuals.sort((x, y) => x - y)
      return residuals[Math.floor(residuals.length * 0.9)] < STEADY_SONG_SECONDS
    })
    if (agrees) return steady(60 / global.slope)
  }

  const beats = straighten(tracked, sections)
  const sums = [0, 0, 0, 0]
  const counts = [0, 0, 0, 0]
  beats.forEach((time, index) => {
    const frame = Math.round(time * fps)
    let value = 0
    for (let f = Math.max(0, frame - 2); f <= Math.min(low.length - 1, frame + 2); f++) value = Math.max(value, low[f])
    sums[index % 4] += value
    counts[index % 4]++
  })
  let first = 0
  for (let k = 1; k < 4; k++) if (sums[k] / Math.max(1, counts[k]) > (sums[first] / Math.max(1, counts[first])) * 1.04) first = k
  // The console's grid is one tempo and phase, so it follows the longest steady stretch; the
  // per-beat times stay in `beats` for anything that wants the whole picture.
  const longest = sections.reduce((best, section) => (section.end - section.start > best.end - best.start ? section : best))
  const downbeat = longest.start + ((((first - longest.start) % 4) + 4) % 4)
  const fitted = longest.intercept + longest.slope * (downbeat - longest.start)
  const snapped = snapToAttacks(levels, 60 / longest.slope, fitted, beats[longest.start], beats[longest.end - 1])
  const offset = snapped.offset
  const snappedBar = (60 / snapped.bpm) * 4
  return { bpm: Math.round(snapped.bpm * 1000) / 1000, offset: ((offset % snappedBar) + snappedBar) % snappedBar, beats, confidence: tempo.score }
}

const ANALYSIS_RATE = 11025

/**
 * Mono at exactly 11025 Hz: plenty for finding beats, and the same on every computer, whether the
 * browser decoded the song at 44.1 kHz, 48 kHz or anything else. Each output sample averages the
 * input over one output period centred on its own time, which also filters out what can't be kept.
 */
function prepareForAnalysis(channels: Float32Array[], sampleRate: number) {
  const length = channels[0].length
  const mono = new Float32Array(length)
  for (const channel of channels) for (let i = 0; i < length; i++) mono[i] += channel[i] / channels.length
  if (sampleRate <= ANALYSIS_RATE) return { mono, sampleRate }
  const step = sampleRate / ANALYSIS_RATE
  const sum = new Float64Array(length + 1)
  for (let i = 0; i < length; i++) sum[i + 1] = sum[i] + mono[i]
  const until = (x: number) => {
    const clamped = Math.min(Math.max(0, x), length)
    const whole = Math.floor(clamped)
    return sum[whole] + (whole < length ? (clamped - whole) * mono[whole] : 0)
  }
  const out = new Float32Array(Math.floor(length / step))
  for (let i = 0; i < out.length; i++) {
    const from = i * step - step / 2
    const to = from + step
    out[i] = (until(to) - until(from)) / step
  }
  return { mono: out, sampleRate: ANALYSIS_RATE }
}

export { analyzeBeats, prepareForAnalysis, type BeatAnalysis }

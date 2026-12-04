import { useEffect, useRef, useState } from "react";
import { beatIndex, formatTime } from "../audio/math";
import { isShift, nudgeGrid, position, resetGrid, scaleGrid, setDownbeat, setGridBpm, tapTempo, toggleGridEdit } from "../dj";
import { useDeckDrop, useFrame } from "./hooks";
import { deckRate, getState, useStore, type Track } from "../store";
import { Note } from "./icons";

const DECK_COLORS = ["oklch(84% 0.11 335)", "oklch(80% 0.085 268)"];
const PEAKS_PER_SECOND = 150;
const ZOOM_SECONDS = 6;
const PLAYHEAD = 0.4;

function setupCanvas(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d")!;
  const w = canvas.clientWidth * 2;
  const h = canvas.clientHeight * 2;
  if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

function drawZoom(canvas: HTMLCanvasElement, track: Track, i: number, pos: number) {
  const { ctx, w, h } = setupCanvas(canvas);
  const d = getState().decks[i];
  const color = DECK_COLORS[i];
  const px = w * PLAYHEAD;
  const toX = (t: number) => px + ((t - pos) / ZOOM_SECONDS) * w;
  const t0 = pos - PLAYHEAD * ZOOM_SECONDS;

  if (d.loop?.active) {
    ctx.fillStyle = "oklch(100% 0 0 / 0.07)";
    ctx.fillRect(toX(d.loop.start), 0, toX(d.loop.end) - toX(d.loop.start), h);
  }
  if (track.bpm) {
    const first = Math.ceil(beatIndex(t0, track.bpm, track.offset));
    for (let k = first; ; k++) {
      const x = toX(track.offset + (k * 60) / track.bpm);
      if (x > w) break;
      ctx.fillStyle = k % 4 === 0 ? "oklch(100% 0 0 / 0.32)" : "oklch(100% 0 0 / 0.12)";
      ctx.fillRect(Math.round(x), 0, 2, h);
    }
  }
  const mid = h / 2;
  ctx.fillStyle = color;
  for (let x = 0; x < w; x += 2) {
    const t = t0 + (x / w) * ZOOM_SECONDS;
    const peak = t < 0 ? 0 : (track.peaks[Math.floor(t * PEAKS_PER_SECOND)] ?? 0);
    ctx.globalAlpha = t < pos ? 0.45 : 1;
    const bar = Math.max(1, peak * mid * 0.92);
    ctx.fillRect(x, mid - bar, 2, bar * 2);
  }
  ctx.globalAlpha = 1;
  d.hotCues.forEach((cue, n) => {
    if (cue === null) return;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(toX(cue) - 7, 0);
    ctx.lineTo(toX(cue) + 7, 0);
    ctx.lineTo(toX(cue), 10);
    ctx.fill();
    ctx.fillRect(toX(cue) - 1, 0, 2, h);
    ctx.font = "600 16px Geist Mono Variable, monospace";
    ctx.fillText(String(n + 1), toX(cue) + 5, 26);
  });
  ctx.fillStyle = "oklch(90% 0.13 95)";
  ctx.fillRect(toX(d.cuePoint) - 1, h - 10, 2, 10);
  ctx.fillStyle = "oklch(98% 0 0)";
  ctx.fillRect(px - 1, 0, 3, h);
}

function drawOverview(canvas: HTMLCanvasElement, track: Track, i: number, pos: number) {
  const { ctx, w, h } = setupCanvas(canvas);
  const d = getState().decks[i];
  const color = DECK_COLORS[i];
  const per = track.peaks.length / w;
  const playX = (pos / track.duration) * w;
  for (let x = 0; x < w; x += 2) {
    let peak = 0;
    for (let j = Math.floor(x * per), end = Math.floor((x + 2) * per); j < end; j++) peak = Math.max(peak, track.peaks[j]);
    ctx.fillStyle = x < playX ? color : "oklch(100% 0 0 / 0.28)";
    const bar = Math.max(1, peak * h * 0.45);
    ctx.fillRect(x, h / 2 - bar, 2, bar * 2);
  }
  ctx.fillStyle = color;
  d.hotCues.forEach((cue) => cue !== null && ctx.fillRect((cue / track.duration) * w - 1, 0, 2, h));
  ctx.fillStyle = "oklch(98% 0 0)";
  ctx.fillRect(playX - 1, 0, 3, h);
}

function GridTools({ i, track }: { i: number; track: Track }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const bpm = Number(draft);
    if (draft !== null && Number.isFinite(bpm)) setGridBpm(i, bpm);
    setDraft(null);
  };
  return (
    <div className="grid-tools" role="group" aria-label={`Deck ${i ? "B" : "A"} beat grid`}>
      <button type="button" aria-label="Move grid earlier" title="5 ms earlier (Shift: 1 ms)" onClick={() => nudgeGrid(i, isShift(i) ? -0.001 : -0.005)}>
        ‹
      </button>
      <button type="button" aria-label="Move grid later" title="5 ms later (Shift: 1 ms)" onClick={() => nudgeGrid(i, isShift(i) ? 0.001 : 0.005)}>
        ›
      </button>
      <button type="button" title="Beat one at the playhead" onClick={() => setDownbeat(i)}>
        SET 1
      </button>
      <input
        type="number"
        aria-label="Grid BPM"
        min={40}
        max={250}
        step={0.01}
        value={draft ?? track.bpm?.toFixed(2) ?? ""}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") setDraft(null);
        }}
      />
      <button type="button" title="Half tempo" onClick={() => scaleGrid(i, 0.5)}>
        ½×
      </button>
      <button type="button" title="Double tempo" onClick={() => scaleGrid(i, 2)}>
        2×
      </button>
      <button type="button" title="Tap along: sets the tempo, and beat one while playing" onClick={() => tapTempo(i)}>
        TAP
      </button>
      <button type="button" title="Back to the analyzer's grid" disabled={!track.autoGrid} onClick={() => resetGrid(i)}>
        RESET
      </button>
    </div>
  );
}

export function Display({ i }: { i: number }) {
  const d = useStore((s) => s.decks[i]);
  const track = useStore((s) => s.library.find((t) => t.id === s.decks[i].trackId) ?? null);
  const zoom = useRef<HTMLCanvasElement>(null);
  const overview = useRef<HTMLCanvasElement>(null);
  const elapsed = useRef<HTMLSpanElement>(null);
  const remaining = useRef<HTMLSpanElement>(null);
  const meter = useRef<HTMLSpanElement>(null);
  const { over, handlers } = useDeckDrop(i);
  const rate = deckRate(d);

  useFrame(() => {
    if (!track || !zoom.current || !overview.current) return;
    const pos = position(i);
    drawZoom(zoom.current, track, i, pos);
    drawOverview(overview.current, track, i, pos);
    if (elapsed.current) elapsed.current.textContent = formatTime(pos);
    if (remaining.current) remaining.current.textContent = `−${formatTime(track.duration - pos)}`;
    const beat = track.bpm ? Math.floor(beatIndex(pos, track.bpm, track.offset)) : -1;
    [...meter.current!.children].forEach((el, k) => el.toggleAttribute("data-on", beat >= 0 && ((beat % 4) + 4) % 4 === k));
  });

  useEffect(() => {
    if (track) return;
    for (const canvas of [zoom.current, overview.current]) if (canvas) setupCanvas(canvas);
  }, [track]);

  const percent = (rate - 1) * 100;
  return (
    <section className="display" data-deck={i + 1} data-drag-over={over || undefined} {...handlers}>
      <header className="display-head">
        <span className="display-art">
          <Note />
        </span>
        <span className="display-title">
          <strong>{track?.title ?? (d.loading ? "Loading…" : "No track loaded")}</strong>
          <span>{track ? track.artist || "Unknown artist" : "Drop a file or load from the library"}</span>
        </span>
        <button type="button" className="grid-toggle" aria-pressed={d.gridEdit} data-on={d.gridEdit || undefined} disabled={!track} onClick={() => toggleGridEdit(i)}>
          GRID
        </button>
        <span className="beat-meter" ref={meter} aria-hidden>
          <span />
          <span />
          <span />
          <span />
        </span>
        <span className="display-bpm">
          <strong>{track?.bpm ? (track.bpm * rate).toFixed(1) : "—"}</strong>
          <span>BPM</span>
        </span>
      </header>
      <canvas className="display-zoom" ref={zoom} />
      <canvas className="display-overview" ref={overview} />
      {d.gridEdit && track ? (
        <GridTools i={i} track={track} />
      ) : (
      <footer className="display-status">
        <span className="display-time" ref={elapsed}>
          0:00.0
        </span>
        <span className="display-time display-time-dim" ref={remaining}>
          {track ? `−${formatTime(track.duration)}` : "−0:00.0"}
        </span>
        <span className="display-pill">
          {percent >= 0 ? "+" : "−"}
          {Math.abs(percent).toFixed(2)}%<em>±{Math.round(d.range * 100)}</em>
        </span>
        <span className="display-pill" data-on={d.keyLock || undefined}>
          KEY
        </span>
        <span className="display-pill" data-on={d.sync || undefined}>
          SYNC
        </span>
        <span className="display-pill" data-on={d.loop?.active || undefined}>
          LOOP
        </span>
        <span className="display-fx">
          FX {d.fx.on ? d.fx.type.toUpperCase() : "OFF"} <em>{i + 1}/2</em>
        </span>
      </footer>
      )}
    </section>
  );
}

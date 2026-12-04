import { FX_TYPES, clamp } from "./audio/math";
import { keyLock, loadTrack, position, setCrossfader, setEq, setFader, setFilter, setFx, setMaster, setTempo, sync, togglePlay, unsync } from "./dj";
import { deckRate, getState } from "./store";

const DECKS = ["A", "B"] as const;
const DECK_ACTIONS = ["play", "pause", "sync", "unsync", "load", "tempo", "key_lock", "eq_low", "eq_mid", "eq_high", "filter", "volume", "fx"] as const;
type DeckAction = (typeof DECK_ACTIONS)[number];

/** What an agent sees: the library and both decks, in units a DJ uses. */
export function djState() {
  const s = getState();
  const round = (v: number, digits = 2) => Number(v.toFixed(digits));
  return {
    library: s.library.map((t) => ({ id: t.id, title: t.title, artist: t.artist, bpm: t.bpm, seconds: round(t.duration, 1) })),
    decks: s.decks.map((d, i) => {
      const track = s.library.find((t) => t.id === d.trackId);
      return {
        deck: DECKS[i],
        track: track ? { id: track.id, title: track.title, artist: track.artist } : null,
        playing: d.playing,
        position: round(position(i), 1),
        bpm: track?.bpm ? round(track.bpm * deckRate(d), 1) : null,
        tempo: round(d.tempo),
        sync: d.sync,
        keyLock: d.keyLock,
        eq: { low: round(d.eq.low), mid: round(d.eq.mid), high: round(d.eq.high) },
        filter: round(d.filter),
        volume: round(d.fader),
        fx: { on: d.fx.on, type: d.fx.type },
        loop: d.loop?.active ? { beats: d.loop.beats } : null,
      };
    }),
    crossfader: round(s.crossfader),
    master: round(s.master),
  };
}

const fail = (message: string) => ({ ok: false as const, error: message });
const number = (value: unknown, min: number, max: number) => (typeof value === "number" && Number.isFinite(value) ? clamp(value, min, max) : null);

/** Play state comes back from the audio thread a few ms later; wait for it so the reply is true. */
async function settle(done: () => boolean) {
  for (let waited = 0; !done() && waited < 500; waited += 20) await new Promise((r) => setTimeout(r, 20));
}

/** Runs one deck action. Input comes from an agent, so every field is checked here. */
export async function deckAction(input: { deck?: unknown; action?: unknown; value?: unknown }) {
  const i = DECKS.indexOf(input.deck as (typeof DECKS)[number]);
  if (i < 0) return fail('deck must be "A" or "B"');
  const action = input.action as DeckAction;
  if (!DECK_ACTIONS.includes(action)) return fail(`action must be one of ${DECK_ACTIONS.join(", ")}`);
  const d = getState().decks[i];
  const needsTrack = action !== "load" && !action.startsWith("eq_") && !["filter", "volume", "fx"].includes(action);
  if (needsTrack && !d.trackId) return fail(`deck ${DECKS[i]} has no track; load one first`);

  if (action === "play" || action === "pause") {
    if (d.playing !== (action === "play")) togglePlay(i);
    await settle(() => getState().decks[i].playing === (action === "play"));
  } else if (action === "sync") {
    sync(i);
    if (!getState().decks[i].sync) return fail("sync needs a beat grid on both decks");
  } else if (action === "unsync") unsync(i);
  else if (action === "key_lock") {
    if (typeof input.value !== "boolean") return fail("value must be true or false");
    if (d.keyLock !== input.value) keyLock(i);
  } else if (action === "load") {
    if (!getState().library.some((t) => t.id === input.value)) return fail("value must be a track id from the library");
    loadTrack(i, input.value as string);
  } else if (action === "fx") {
    if (input.value === false || input.value === "off") setFx(i, { on: false });
    else if (FX_TYPES.includes(input.value as (typeof FX_TYPES)[number])) setFx(i, { on: true, type: input.value as (typeof FX_TYPES)[number] });
    else return fail(`value must be false or one of ${FX_TYPES.join(", ")}`);
  } else {
    const bipolar = action !== "volume";
    const value = number(input.value, bipolar ? -1 : 0, 1);
    if (value === null) return fail(`value must be a number from ${bipolar ? -1 : 0} to 1`);
    if (action === "tempo") setTempo(i, value);
    else if (action === "filter") setFilter(i, value);
    else if (action === "volume") setFader(i, value);
    else setEq(i, action.slice(3) as "low" | "mid" | "high", value);
  }
  return { ok: true as const, state: djState() };
}

export function mixerAction(input: { crossfader?: unknown; master?: unknown }) {
  const crossfader = input.crossfader === undefined ? undefined : number(input.crossfader, -1, 1);
  const master = input.master === undefined ? undefined : number(input.master, 0, 1);
  if (crossfader === null || master === null || (crossfader === undefined && master === undefined)) {
    return fail("give crossfader (-1 = deck A … 1 = deck B) and/or master (0–1) as numbers");
  }
  if (crossfader !== undefined) setCrossfader(crossfader);
  if (master !== undefined) setMaster(master);
  return { ok: true as const, state: djState() };
}

type ModelContext = {
  registerTool(
    tool: { name: string; title: string; description: string; inputSchema: object; annotations?: object; execute: (input: object) => Promise<unknown> },
    options?: { signal?: AbortSignal },
  ): Promise<void> | void;
};

/** Offers the console to browser agents through WebMCP, where the browser supports it. */
export function registerAgentTools() {
  // The current draft puts it on document; earlier drafts and shipped previews use navigator.
  const context = ((document as { modelContext?: ModelContext }).modelContext ?? (navigator as { modelContext?: ModelContext }).modelContext) as ModelContext | undefined;
  if (!context) return () => {};
  const controller = new AbortController();
  const tools = [
    {
      name: "dj_state",
      title: "Read the DJ console",
      description: "Returns the track library and both decks: track, playing, position (s), BPM, tempo, sync, key lock, EQ, filter, volume, effect, loop; plus crossfader and master.",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
      execute: async () => djState(),
    },
    {
      name: "dj_deck",
      title: "Control a deck",
      description:
        "Runs one action on deck A or B. play/pause/sync/unsync take no value. load: value = track id from dj_state. tempo, eq_low, eq_mid, eq_high, filter: value -1 to 1 (0 is neutral). volume: 0 to 1. key_lock: true/false. fx: echo, reverb, flanger, phaser or false. Returns the new state.",
      inputSchema: {
        type: "object",
        properties: {
          deck: { type: "string", enum: DECKS },
          action: { type: "string", enum: DECK_ACTIONS },
          value: { type: ["number", "string", "boolean"] },
        },
        required: ["deck", "action"],
      },
      execute: async (input: object) => deckAction(input),
    },
    {
      name: "dj_mixer",
      title: "Set crossfader and master",
      description: "Sets the crossfader (-1 = only deck A, 0 = both, 1 = only deck B) and/or the master level (0 to 1). Returns the new state.",
      inputSchema: {
        type: "object",
        properties: { crossfader: { type: "number", minimum: -1, maximum: 1 }, master: { type: "number", minimum: 0, maximum: 1 } },
      },
      execute: async (input: object) => mixerAction(input),
    },
  ];
  for (const tool of tools) {
    try {
      void Promise.resolve(context.registerTool(tool, { signal: controller.signal })).catch((error: unknown) => console.warn("WebMCP tool not registered", tool.name, error));
    } catch (error) {
      console.warn("WebMCP tool not registered", tool.name, error);
    }
  }
  return () => controller.abort();
}

// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deckAction, djState, mixerAction, registerAgentTools } from "./agent";
import { Display } from "./components/Display";
import { useKeyboard } from "./keyboard";
import { getState, initialDeck, setState, type Track } from "./store";

// jsdom has no canvas: a context whose every method does nothing is enough for the waveforms.
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: () => () => {} })) as never;

const track = (id: string, bpm: number | null): Track => ({
  id,
  title: `Track ${id}`,
  artist: "Artist",
  duration: 120,
  bpm,
  offset: 0.1,
  autoGrid: bpm ? { bpm, offset: 0.1 } : null,
  peaks: new Float32Array(100),
  buffer: {} as AudioBuffer,
});

beforeEach(() => {
  setState({ library: [track("a", 124), track("b", null)], decks: [{ ...initialDeck(), trackId: "a" }, initialDeck()], help: false, shiftKey: false, crossfader: 0 });
});
afterEach(cleanup);

const libraryBpm = (id: string) => getState().library.find((t) => t.id === id)?.bpm;

describe("beat grid editor", () => {
  it("opens from GRID and edits the track's grid", () => {
    render(<Display i={0} />);
    expect(screen.queryByRole("group", { name: "Deck A beat grid" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "GRID" }));
    expect(screen.getByRole("group", { name: "Deck A beat grid" })).toBeTruthy();

    const bpm = screen.getByLabelText<HTMLInputElement>("Grid BPM");
    fireEvent.change(bpm, { target: { value: "126.5" } });
    fireEvent.blur(bpm);
    expect(libraryBpm("a")).toBe(126.5);

    fireEvent.click(screen.getByRole("button", { name: "½×" }));
    expect(libraryBpm("a")).toBe(63.25);
    fireEvent.click(screen.getByRole("button", { name: "RESET" }));
    expect(libraryBpm("a")).toBe(124);
  });

  it("ignores a BPM outside 40–250", () => {
    render(<Display i={0} />);
    fireEvent.click(screen.getByRole("button", { name: "GRID" }));
    const bpm = screen.getByLabelText<HTMLInputElement>("Grid BPM");
    fireEvent.change(bpm, { target: { value: "900" } });
    fireEvent.blur(bpm);
    expect(libraryBpm("a")).toBe(124);
  });
});

describe("keyboard", () => {
  function Keys() {
    useKeyboard();
    return null;
  }

  it("? opens the shortcuts and Shift is tracked", () => {
    render(<Keys />);
    act(() => void fireEvent.keyDown(window, { key: "?" }));
    expect(getState().help).toBe(true);
    act(() => void fireEvent.keyDown(window, { key: "Shift" }));
    expect(getState().shiftKey).toBe(true);
    act(() => void fireEvent.keyUp(window, { key: "Shift" }));
    expect(getState().shiftKey).toBe(false);
  });

  it("arrow keys move the crossfader", () => {
    render(<Keys />);
    act(() => void fireEvent.keyDown(window, { key: "ArrowRight", code: "ArrowRight" }));
    expect(getState().crossfader).toBeCloseTo(0.1);
  });
});

describe("agent tools", () => {
  it("reads the library and both decks", () => {
    const state = djState();
    expect(state.library.map((t) => t.id)).toEqual(["a", "b"]);
    expect(state.decks[0]).toMatchObject({ deck: "A", track: { id: "a" }, bpm: 124, playing: false });
    expect(state.decks[1].track).toBeNull();
  });

  it("rejects bad input with a reason", async () => {
    expect(await deckAction({ deck: "C", action: "play" })).toMatchObject({ ok: false });
    expect(await deckAction({ deck: "A", action: "explode" })).toMatchObject({ ok: false });
    expect((await deckAction({ deck: "B", action: "play" })).ok).toBe(false);
    expect((await deckAction({ deck: "A", action: "load", value: "missing" })).ok).toBe(false);
    expect((await deckAction({ deck: "A", action: "eq_low", value: "loud" })).ok).toBe(false);
    expect((await deckAction({ deck: "A", action: "fx", value: "distortion" })).ok).toBe(false);
    expect(mixerAction({}).ok).toBe(false);
  });

  it("changes the mix and clamps values", async () => {
    expect((await deckAction({ deck: "A", action: "eq_low", value: -1 })).ok).toBe(true);
    expect((await deckAction({ deck: "A", action: "volume", value: 3 })).ok).toBe(true);
    expect((await deckAction({ deck: "A", action: "fx", value: "reverb" })).ok).toBe(true);
    expect(mixerAction({ crossfader: -1, master: 0.5 }).ok).toBe(true);
    const deck = getState().decks[0];
    expect(deck.eq.low).toBe(-1);
    expect(deck.fader).toBe(1);
    expect(deck.fx).toMatchObject({ on: true, type: "reverb" });
    expect(getState()).toMatchObject({ crossfader: -1, master: 0.5 });
  });

  it("sync fails without a grid on the other deck", async () => {
    expect((await deckAction({ deck: "A", action: "sync" })).ok).toBe(false);
  });

  it("registers three WebMCP tools and removes them on unregister", async () => {
    const registered: { name: string; execute: (input: object) => Promise<unknown>; signal?: AbortSignal }[] = [];
    const registerTool = vi.fn((tool: { name: string; execute: (input: object) => Promise<unknown> }, options?: { signal?: AbortSignal }) => {
      registered.push({ ...tool, signal: options?.signal });
      return Promise.resolve();
    });
    Object.defineProperty(document, "modelContext", { value: { registerTool }, configurable: true });
    const unregister = registerAgentTools();
    expect(registered.map((t) => t.name)).toEqual(["dj_state", "dj_deck", "dj_mixer"]);
    expect(await registered[0].execute({})).toMatchObject({ decks: [{ deck: "A" }, { deck: "B" }] });
    unregister();
    expect(registered.every((t) => t.signal?.aborted)).toBe(true);
    Reflect.deleteProperty(document, "modelContext");
  });
});

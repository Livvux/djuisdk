<img src="assets/icon.svg" width="64" height="64" alt="">

# Two Deck

A two-deck DJ controller in the browser, built with React and the Web Audio API.

<img width="1529" height="1041" alt="dj-ui-sdk" src="https://github.com/user-attachments/assets/c899730b-3f4f-4120-9e0d-c3b57bb69355" />

- Opens with two tracks loaded. Load your own audio files (drop them anywhere, or use **+** in the library). Tempo and the bar's downbeat are detected on import, in a background thread.
- Per deck: play, CDJ-style cue, phase-locked sync, tempo fader (±6/10/16/50 %), key lock, pitch bend, jog wheel scratch and search, hot cues 1–8, auto loops and loop rolls, manual loops, sampler, effects (echo, reverb, flanger, phaser).
- Mixer: 3-band EQ with kill, filter, channel faders with fader start, crossfader with filter fade, master level and a headphone cue bus that can go to a second output device (Chrome/Edge).
- Press <kbd>?</kbd> for the keyboard shortcuts.
- Sync matches tempo (at same, half or double time) and keeps the beats locked: drift under 3 ms is left alone, small drift is trimmed with an inaudible rate change, bigger jumps snap back with a 5 ms crossfade. A synced deck starts on the bar; moving its tempo fader moves both decks.
- Beat grid editor: press **GRID** on a deck's display. ‹ › move the grid 5 ms (1 ms with Shift), **SET 1** puts beat one at the playhead, the BPM field takes an exact tempo, **½×** / **2×** fix half or double readings, **TAP** sets the tempo from taps (and beat one while playing), **RESET** returns to the analyzer's grid.

Try it at https://two-deck.info-0f4.workers.dev.

## AI agents

In browsers with [WebMCP](https://webmachinelearning.github.io/webmcp/) (`document.modelContext`), the page offers three tools (`src/agent.ts`):

- `dj_state`: library and both decks (track, playing, position, BPM, tempo, sync, key lock, EQ, filter, volume, effect, loop), crossfader and master.
- `dj_deck`: one action on deck A or B: `play`, `pause`, `sync`, `unsync`, `load` (track id), `tempo`, `eq_low` / `eq_mid` / `eq_high`, `filter` (-1 to 1), `volume` (0 to 1), `key_lock` (true/false), `fx` (echo, reverb, flanger, phaser or false).
- `dj_mixer`: crossfader (-1 = deck A, 1 = deck B) and master level.

Each call returns the new state, or an error that says what to fix.

## Development

```bash
pnpm install
pnpm dev
```

Checks: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`. Deploy: `pnpm build && pnpm dlx wrangler deploy` (Cloudflare Workers static assets, `wrangler.jsonc`).

Audio playback runs in an AudioWorklet (`src/audio/player.worklet.ts`); key lock uses [signalsmith-stretch](https://www.npmjs.com/package/signalsmith-stretch). The console is laid out at a fixed 1517 × 1120 and scaled to fit the window.



Credits:
Original by matsu.design. The beat analyzer is ported from [UI SDK DJ](https://github.com/mateusz-wierzbicki/ui-sdk-dj) (MIT, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)). Starter tracks by shadcndesign.com, CC BY 4.0 ([public/tracks/LICENSE.md](public/tracks/LICENSE.md)).

<img src="assets/icon.svg" width="64" height="64" alt="">

# Two Deck

A two-deck DJ controller in the browser, built with React and the Web Audio API.

<img width="1529" height="1041" alt="dj-ui-sdk" src="https://github.com/user-attachments/assets/c899730b-3f4f-4120-9e0d-c3b57bb69355" />

- Load your own audio files (drop them anywhere, or use **+** in the library). Tempo and the first beat are detected on import.
- Per deck: play, CDJ-style cue, sync, tempo fader (±6/10/16 %), key lock, pitch bend, jog wheel scratch and search, hot cues 1–8, auto loops and loop rolls, manual loops, sampler, effects (echo, reverb, flanger, phaser).
- Mixer: 3-band EQ with kill, filter, channel faders with fader start, crossfader with filter fade, master level and a headphone cue bus that can go to a second output device (Chrome/Edge).
- Press <kbd>?</kbd> for the keyboard shortcuts.

## Development

```bash
pnpm install
pnpm dev
```

Checks: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.

Audio playback runs in an AudioWorklet (`src/audio/player.worklet.ts`); key lock uses [signalsmith-stretch](https://www.npmjs.com/package/signalsmith-stretch). The console is laid out at a fixed 1517 × 1120 and scaled to fit the window.



Credits:
Original by matsu.design

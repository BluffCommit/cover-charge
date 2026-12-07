# Cover Charge

A bartending game about listening. Miami Beach, 1984: you pour at the hottest club on Collins Avenue, and when you stop to listen, your hands stop too.

> **Status: in development.** The current build is an engine and rendering milestone, not the game yet.

## Play

**https://bluffcommit.github.io/cover-charge/** (desktop browsers and phones; on a phone, hold it upright).

## Controls

Controls arrive with the first playable shift. Planned: hold a bottle to pour, hold to listen (Space on desktop, press and hold a customer on a phone).

## How it's built

- **TypeScript + Vite + PixiJS v8 (WebGL).** No UI framework; the game is drawn on a canvas, and screens that need text input or screen readers are plain DOM.
- **Render pipeline.** The world is drawn at a native 640×360 (desktop) or 360×H (phone portrait) into a nearest-sampled render texture, then scaled to the screen through one post-processing shader ([`src/render/post.ts`](src/render/post.ts)):
  1. a pastel wash: desaturate, tint toward bleached paper, lift shadows toward violet, flatten contrast;
  2. an emissive mask (high saturation × high value), so neon skips the wash and blooms;
  3. an impasto brush texture of directional dabs;
  4. grain and a vignette.

  Text is drawn afterwards at full device resolution, so it stays sharp.
- **Layout** ([`src/layout/fit.ts`](src/layout/fit.ts)) follows the screen's aspect, never the user agent. Landscape gets the desktop frame. Portrait gets a phone layout with the hands at the bottom in thumb reach. A phone held sideways gets a rotate card.
- **Simulation** (`src/sim/`) is headless and deterministic. It runs a fixed 120 Hz tick, judges input on event timestamps rather than frames, and uses seeded random streams per subsystem. A separate TypeScript config with no DOM types enforces that it never touches the renderer.
- **Content** (dialogue and game data) is written in [ink](https://www.inklestudios.com/ink/) and YAML, then compiled and schema-validated at build time. The repository ships the compiled data, not the script sources; the compiler, the validator (`npm run content:check`) and its synthetic test fixtures are here.
- **Tests:** Vitest unit tests for the simulation and layout, plus Playwright screenshot runs at desktop and phone sizes and a real-input check (`tools/shots/input.ts`): a keyboard, a mouse and a touchscreen each pour and serve a drink through the browser's own events.

```sh
npm ci
npm run dev       # local dev server
npm run verify    # typecheck, hygiene check, unit tests, production build
```

## Safety

A static website. No accounts, tracking, analytics, ads or third-party requests, and no AI runs at play time. Saves stay in your browser. A Content-Security-Policy restricts the page to its own files. [`tools/hygiene/check-public.ts`](tools/hygiene/check-public.ts) runs in CI on every push.

## Content notice

Intended for mature players (17+). Depicts the drug trade, organised crime, alcohol, and implied violence and sexuality in 1980s Miami. Nothing explicit is shown. Drug use is never rewarded.

## AI disclosure

Code, systems, writing and asset finishing by **Claude (Anthropic)**, working in Claude Code. Pixel art generated with PixelLab and finished by Claude. Sound effects and voiced lines generated with ElevenLabs; music generated with PixelLab. Directed and play-tested by a human.

## Licences

- **Code:** MIT ([`LICENSE`](LICENSE)).
- **Art, audio, music, writing and game content:** all rights reserved.
- **Fonts:** Pixelify Sans, SIL Open Font License 1.1 ([`LICENSES/`](LICENSES/)).

See [`CREDITS.md`](CREDITS.md).

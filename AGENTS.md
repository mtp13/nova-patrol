# AGENTS.md

Guidance for AI coding agents (Claude Code, Gemini CLI, Codex, etc.) working in
this repo. `CLAUDE.md` and `GEMINI.md` just import this file, so edit this one.

## Project

Nova Patrol, a game for ages 9 and up: a wave-based space shooter: blast alien
waves, grab power-ups and beat a boss every fifth wave. It is served at
`https://mike.pullen.dev/nova-patrol/` by the `mtp13/mike.pullen.dev` hub, which
proxies `/nova-patrol/…` to this repo's Vercel project.

Canvas game in `game.js`: waves of eight enemy types (including Mecha Bots,
Drone Carriers and Laser Mechs), a boss every 5th wave, eight power-ups
(including Mega Laser, Wingman Bot and Freeze Pulse), bombs, a combo multiplier,
and a high score in `localStorage`. Sound effects come from a tiny Web Audio
synth. Two-player co-op is unfinished and lives on the `feat/two-player-coop`
branch.

- **There must never be a build step.** The browser loads `game.js` directly as
  a classic `<script>`, and `game.js` imports the ES modules in `scene/`.
  Runtime libraries are fine when they are self-hosted in `vendor/`.
- Every asset path is **relative** (`style.css`, `fonts/…`, `favicon.png`) so
  the game works both on its own Vercel domain and under `/nova-patrol/` on the
  hub. Never use root-absolute paths like `/style.css`.
- The page loads nothing from third parties. The tests fail on any `http(s)://`
  URL in a `<link>` or `<script>`.

## Commands

```sh
npm test                                        # node --test tests/*.test.js
npm run format                                  # prettier --write .
npm run lint                                    # npm run format:check && npm run lint:html
for f in game.js scene/*.js; do node --check "$f"; done   # syntax check (CI runs this too)
python3 -m http.server 4321
```

CI (`.github/workflows/ci.yml`) runs `npm ci`, `npm run lint`, the syntax check
and `npm test` on Node 22 for pull requests and pushes to `master`. Dependabot
opens monthly grouped PRs for the npm dev dependencies and GitHub Actions.

## Layout

| File                                                 | Purpose                                                                                                                     |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `index.html`                                         | Markup                                                                                                                      |
| `style.css`                                          | Styles, including the `@font-face` rules                                                                                    |
| `game.js`                                            | Game rules, input, HUD, Web Audio synth, and event hooks into `scene/`                                                      |
| `scene/`                                             | three.js renderer: `scene.js` (entry), `models.js`, `rocks.js`, `sky.js`, `effects.js`, `post.js`, `passes.js`, `themes.js` |
| `vendor/`                                            | Self-hosted three.js (one minified ES module) and its MIT license                                                           |
| `fonts/`                                             | Self-hosted Roboto Mono (woff2) and its `OFL.txt` license                                                                   |
| `favicon.svg`, `favicon.png`, `apple-touch-icon.png` | The game's own icon: SVG, a 48×48 PNG fallback, and an opaque 180×180 iOS icon                                              |
| `vercel.json`, `.vercelignore`                       | CSP and cache headers, deploy rule, and deploy exclusion list                                                               |
| `tests/vercel.test.js`                               | Guards the branch-deployment rule (only `master` deploys)                                                                   |
| `manifest.webmanifest`                               | Home-screen manifest: opens full screen (`display: standalone`)                                                             |
| `tests/site.test.js`                                 | Checks assets, relative paths, the CSP, no inline code, and the phone guards                                                |

## Phones and tablets

Young kids play this on iPhones, so `game.js` and `style.css` guard against what
little hands do by accident. Keep these when you change the game:

- **Zoom:** `html { touch-action: manipulation }` stops double-tap zoom, a
  `touchend` handler blocks a second tap within 350 ms (except on links and
  buttons), and `gesturestart` is cancelled to stop Safari's pinch zoom.
  `overscroll-behavior: none` stops pull-to-refresh.
- **Back swipes:** a `touchstart` within 24 px of the left or right edge is
  cancelled (except on links and buttons), since that is how Safari's
  back/forward swipe starts. Once a game starts, `guardHistory()` pushes a
  history entry and re-pushes it on `popstate`, so a back swipe that gets
  through lands back on the game. The ← link still leaves.
- **Sound:** iOS only lets audio start from a finished tap (`touchend`/`click`),
  not `pointerdown`, so `wakeAudio()` resumes the `AudioContext` on every
  finished tap and key press.
- **Landscape:** on a touch screen held sideways (a phone, or a folding phone
  opened up), `style.css` moves the buttons to a slim column on the left and
  `game.js` widens the play area to fill the screen: it stays 720 units tall and
  grows from 480 up to `MAX_W` (1400) units wide. Waves get more enemies (by the
  square root of the width ratio) so a wide field stays busy, and `setWidth()`
  rescales everything's x position when the width changes mid-game. The score
  text scales up when the game is drawn small. Desktop and portrait keep the
  classic 480×720 layout. The media query
  `(orientation: landscape) and (pointer: coarse)` appears in both files and a
  test keeps them in sync. `viewport-fit=cover` plus `env(safe-area-inset-*)`
  padding keeps the game clear of notches and rounded corners.
- **Home screen:** `manifest.webmanifest` (`display: standalone`) and the
  `apple-mobile-web-app-capable` meta let the game be added to the Home Screen,
  where it opens full screen with no browser back swipe at all.

## How `scene/` works

- The camera is placed so that one world unit at `z = 0` is exactly one game
  unit, keeping the 3D models lined up with the collision circles in both
  480×720 and wide landscape layouts.
- Everything is generated at load: rock meshes from 3D noise and craters, nebula
  and noise textures from shaders, metal panel textures on offscreen canvases,
  and all ships, enemies, boss, wingman, and power-ups from three.js geometry.
- The scene renders to a half-float target, then `post.js` adds bloom, shockwave
  distortion, freeze vignette, flash tint, tone mapping and grain.
- `themes.js` sets five sector themes (including a crimson dread sector for
  every 5th boss wave).
- The number of lights is fixed so three.js never recompiles shaders mid-game.
- In shaders, clamp anything passed to `pow()` and keep `smoothstep()` edges
  ordered so desktop and Apple GPUs render identically.
- `watchSpeed()` lowers resolution (and below 0.7 turns off antialiasing) based
  on median frame time, and rolls back if fps does not improve (such as iOS Low
  Power Mode's 30 fps cap).
- The `webglcontextrestored` handler rebakes noise, environment, sky, and canvas
  textures.

To update three.js, run this in an empty folder and copy the result over
`vendor/three.module.min.js` (currently 0.188.0):

```sh
npm pack three@<version> && tar xzf three-*.tgz
npx esbuild package/build/three.module.js --bundle --minify --format=esm \
  --legal-comments=inline --outfile=three.module.min.js
```

## Headers (`vercel.json`)

`/(.*)` gets a strict CSP (`'self'` only, no `'unsafe-inline'`, and
`connect-src 'none'` because the game makes no network requests), `nosniff`,
`Referrer-Policy` and `Permissions-Policy`. Because of the CSP, never add an
inline `<script>`, `<style>` or `style=""` attribute (setting `element.style`
from `game.js` is fine). `/`, `index.html`, `game.js`, `style.css`,
`manifest.webmanifest`, `scene/*` and `vendor/*` are sent with
`Cache-Control: public, max-age=0, must-revalidate` so updates show up straight
away.

Only `master` deploys (`git.deploymentEnabled`: keep `"**": false` and
`"master": true`), because the Vercel Hobby plan caps deployments at 100/day.
Test on localhost instead.

## Git & GitHub

- `master` is the default branch. Work on a feature branch (`feat/…`, `fix/…`,
  `chore/…`), run `npm run format`, `npm run lint` and `npm test`, then open a
  pull request against `master`. Never push to `master` directly.
- Push once per unit of work: every push to `master` is a Vercel deployment.

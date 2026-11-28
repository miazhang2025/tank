# AQUARIA.TANK — Technical Write-up

> As of 2026-10-14

Crèche Tank (repo name `aquaria-tank`) is the one-page site for Crèche, a creative tech/media studio. The whole site is one WebGL aquarium that you scroll down through. Two characters, an axolotl and an octopus, chat in glass bubbles pinned above their heads. The camera sinks through four sections: main → about → work → more.

It is built with Vite 8, React 19, three.js 0.185 and GSAP 3.15. There are about 10,400 lines across 20 source files, and the production build is a single 985 kB JS chunk (281 kB gzipped). GLB, GIF and audio assets stream in separately.

Three decisions shape the code:

1. **Three.js stays imperative.** It does not use React Three Fiber. One factory function, `createAquarium()`, builds the whole scene. React and GSAP drive it by writing to a plain `controls` object.
2. **Scroll is one number.** The browser never scrolls the page. Wheel, touch and key input move one spring-smoothed track position. Camera, creatures, lighting and copy are all pure functions of that position.
3. **All text is DOM; the 3D is the tank.** Chat bubbles, labels and panels are HTML glass placed over the canvas. Each frame they follow screen anchors that the scene projects from 3D positions.

## Architecture

**Scroll moves one number; the scene and the DOM both derive from it.**

```mermaid
flowchart LR
  input["<b>Input</b><br/>wheel · touch · keys<br/>page never scrolls"]
  nav["<b>scrollNav.js</b><br/>one track position x<br/>critically damped spring"]
  stage["<b>Stage.jsx</b><br/>maps x to section P + project index<br/>lerps camera, mood, creature paths"]
  choreo["<b>choreography.js</b><br/>STAGE + CROSSINGS<br/>anchors, paths, poses"]
  controls["<b>controls (plain object)</b><br/>camera · mood · creatures<br/>projectP · activeSection"]
  scene["<b>createAquarium.js (rAF tick)</b><br/>places creatures, fish, orbs from controls<br/>scene → depth of field → crisp overlay → glass<br/>projects head + orb anchors to CSS px<br/>routes taps: knock, poke, orb clicks"]
  dom["<b>React DOM overlay</b><br/>Section chat · Work rail + panel<br/>SocialOrbs · Loader · Sidebar<br/>pinned to anchors on gsap.ticker<br/>copy from sections.js + JSON"]
  sfx["<b>sfx.js</b><br/>Web Audio: bed, hits, mute"]

  input --> nav --> stage
  choreo -- data --> stage
  stage -- writes --> controls
  controls -- read each frame --> scene
  scene -- anchors --> dom
  dom -- orb lists --> scene
  scene -- taps, hovers --> sfx

  style controls stroke-width:2px
```

Input never touches the scene directly. Stage turns the track position into values on `controls`, the rAF loop renders from them, and the DOM overlay reads projected anchors back on the same frame clock. React only pushes lists (which orbs exist and in what order) and the case-study panel's rectangle.

## Stack and build

The runtime has five dependencies. There is no router, no state library and no CSS framework.

| Package | Version | Role |
| --- | --- | --- |
| three | ^0.185.0 | The scene, custom GLSL materials, and a hand-built post-processing stack |
| react / react-dom | ^19.2.7 | DOM overlay: chat, labels, rail, panel, loader |
| gsap | ^3.15.0 | UI tweens, plus `gsap.ticker` as the shared frame clock for every DOM-follow loop |
| @vercel/analytics | ^2.0.1 | Page analytics, mounted in `main.jsx` |
| vite + @vitejs/plugin-react | ^8.1.0 / ^6.0.3 | Dev server and build, plus a custom SEO plugin (see [Loading, performance, SEO and deployment](#loading-performance-seo-and-deployment)) |

The scripts are the Vite defaults: `dev`, `build`, `preview`.

| Path | What lives there |
| --- | --- |
| `src/scene/createAquarium.js` | The whole three.js scene, 2,747 lines: lights, environment, fish, creatures, bubbles, orbs, in-scene title, post stack, input, teardown |
| `src/scene/scrollNav.js` | The scroll engine: input → track position → spring |
| `src/scene/choreography.js` | Authored data: per-section anchors, camera and mood, plus the crossing paths between sections |
| `src/scene/sfx.js` | Web Audio: ambience bed, one-shot hits, mute |
| `src/scene/shaders.js` | Shared GLSL noise, fbm and caustic functions |
| `src/components/` | React layer: `Stage` (motion owner), `Section`, `Work`, `ProjectRail`, `ProjectPanel`, `SocialOrbs`, `Loader`, `Sidebar`, `DiveHint`, `SoundToggle`, `Aquarium` (mount) |
| `src/content/` | Editable copy: `sections.js` (dialogue), `projects.js` (normaliser for the project JSON), `social.js` |
| `public/creche-projects.json` | Single source of truth for the 8 projects, fetched at runtime |
| `public/models`, `public/project UI` | Creature, fish and lineup GLBs |

Dev tooling is small:

- `.shot.mjs` is a Playwright screenshot harness. It runs headless Chromium on SwiftShader WebGL and reads `VIEWPORT`, `GOTO`, `MOUSE` and `CLIP` env vars. It drives the page through a dev-only `window.__aquaria` hook that exposes `scrollToSection`, the nav and the live anchors.
- `scripts/extract-glb.cjs` is a one-shot script. It pulled the base64 fish model out of the original single-file prototype (`reference/aquarium.html`) and saved it as a real `.glb`.
- There are no automated tests, linter config or CI. Verification has been by Playwright screenshots, as the plan docs record.

## The 3D scene

One function, `createAquarium(container)`, builds everything and returns a small API. The API has `controls`, `anchors`, `orbAnchors`, `whenReady`, `burstFromBottom`, `setOrbs` / `setOrbOrder` / `setOrbClickHandler`, `setRippleRect`, `onPoke` and `dispose`. The scene was ported from a single-file three.js r128 prototype. To keep that prototype's look, `THREE.ColorManagement` is turned off and every custom shader does its own sRGB↔linear conversion.

### Render pipeline

Each frame goes through four steps:

1. **Scene → `rtScene`.** The main scene renders to a render target that has a `DepthTexture`.
2. **Depth of field → `rtDOF`.** A full-screen pass computes a circle of confusion from linearised depth. The focus is `controls.focusDist` (6.0) and the range is 1.9. It then gathers a golden-angle spiral: 24 taps on desktop, 10 on low-power devices. Pixels with CoC < 0.6 return early.
3. **Crisp overlay.** `fxScene` holds the cursor bubbles and the big in-scene title. It is drawn onto `rtDOF` *after* the blur, so these elements are never blurred.
4. **Glass composite → screen.** A barrel warp is applied only near the frame edges, with chromatic aberration, rim light, vignette, an ACES tonemap and gamma. The same pass carries two interactive effects: the cursor ripple behind the case-study panel and the knock shockwave on the home section.

Because the creatures, the selected orb and the bubble plane all sit on the focal plane, "in focus" works as the site's layout system. Anything placed deeper (fish, unselected orbs, the back wall) is softened automatically by the same pass.

### What is in the tank

| Element | Implementation | Notes |
| --- | --- | --- |
| Water, fog, light | `FogExp2` (#0E3A3C, density 0.055); hemisphere + warm key + cool fill + ambient lights | Fog colour and light intensities are re-tinted every frame from `controls.envR/G/B`, `stageLight` and `deepGlow` |
| Floor, back wall, surface | `ShaderMaterial` planes using shared fbm caustics (`shaders.js`) | Hidden outright once `camY < -1.2`, because the opaque planes would swing into frame during deep dives |
| Light shafts + window glow | 5 additive noise-streaked planes, plus one tapered "stage spotlight" cone | The spotlight follows the camera and fades in with `stageLight` (the `work` section) |
| Pale deep bed | A third caustic plane at y = −13.4 in brand cream | Source of the bright `more` section. Fog thins by up to 55% as it fades in |
| Fish school | 40 instances (18 on low power) of 2 GLBs, as `InstancedMesh` | Lissajous paths. Depth is clamped every frame to stay ≥ 0.8 behind the focal plane. A knock adds a decaying flee offset |
| Axolotl + octopus | Rigged GLBs on a custom skinned "candy" material: desaturated base, faux-environment clear-coat, tight specular, fog | See [Creatures](#creatures) |
| Food flecks | 320 `Points` (140 on low power) | Drift down and recycle |
| Bubbles | Ring buffer of 520 points (260 on low power) in `fxScene` | Emitted along the cursor path on the focal plane; they swirl, shrink and pop at y = 6 |
| "Creche Tank" title | Canvas-rasterised Quedami text on a camera-facing quad in `fxScene` | Occlusion is a manual depth test against `rtScene`'s depth texture, so creatures swim in front of the letters |
| Orbs | Two groups sharing one rig: the `work` project lineup and the `more` social cluster | Spheres that swap to a small GLB per project once decoded |

### Creatures

The creatures are placed in **screen space**. Each one has a target `(sx, sy)` from the choreography. Every frame, `screenToWorld()` places it at that screen point, `focusDist` in front of the camera. It is then pushed back by half its view-facing depth so the *face*, not the centre, lands on the focal plane. Scale is compensated so on-screen size stays the same. Yaw is recomputed each frame to face the live camera, which keeps both creatures looking out through the camera dives.

Animation uses an `AnimationMixer` that crossfades idle ↔ swim by on-screen speed. Two project-triggered beats sit on top:

- When **Cassette Jury** is the selected project, an `attackFX` state machine runs: idle → turning → striking → returning. The octopus turns and plays its Attack clip as a one-shot, and the axolotl gets a procedural knockback.
- When **Flâneur** is selected, the axolotl plays its embedded dance clip in bursts and pans toward the lineup.

After positioning, each creature projects two anchors to CSS pixels: a point above its head for the chat bubbles, and a body centre plus radius for poke hit-tests. Hit-testing works in screen space throughout, comparing distances to these discs. Neither creatures nor orbs are raycast per frame.

### Orb rig

The lineup is driven by one fractional number, `controls.projectP`. The orb in slot *i* sits at `sy + spread·(i − P)`, bows out by `bend·(i − P)²`, and recedes `depth·|i − P|` behind the focal plane. That recession is all it takes for the selected orb to be the sharp one. The hover magnet also works in screen space: the pull starts at 1.9 radii and closes 24% of the gap, capped at 30 px. Starting before the cursor touches the ball is the point of the effect, and a raycast can only answer on/off. Lineup GLBs (all under 110 kB) are decoded once, cached as templates and cloned per orb.

### Interaction on the home section

All home-only effects are gated by `mainAmt`, an eased 0..1 factor that is high only on `main` after the intro. Because it eases, gaze, knocks and pokes fade out instead of cutting off at the boundary.

- **Gaze.** The creatures turn their heads toward the cursor.
- **Knock.** A click on empty water writes into 3 round-robin shockwave slots in the composite shader. Rings wobble, dent each other, and fade linearly over 1.5 s. Fish within 5 units scatter.
- **Poke.** A click on a creature disc makes it react. The reaction line is sent to React through `onPoke`.
- **Easter egg.** Five knocks, each within 1.2 s of the last, dive straight to `more`.

### Resilience

`LOW_POWER` is resolved once, from `screen` size or a coarse pointer, and baked into shader source and buffer sizes. On low-power devices it caps the pixel ratio at 1.5, cuts DOF taps and particle counts, and disables the ripple and knock rings. GLB source materials have their unused normal/roughness/AO maps released immediately, including `ImageBitmap.close()`, to save iOS memory. The rAF loop pauses on `webglcontextlost` and when the tab is hidden, and resumes on restore. `dispose()` removes every listener, frees GPU resources and calls `forceContextLoss()`, so React StrictMode's double mount doesn't leak a context.

## Scroll and choreography

Scroll position equals choreography position, 1:1. The body never scrolls. `scrollNav.js` keeps a single **track position** `x`. Every frame, `Stage.jsx` maps `x` to a fractional section index `P` and a fractional project index, and derives everything on screen from those two numbers. Scrolling backwards plays the same choreography in reverse for free.

This model replaced an earlier one-gesture-one-section pager (Lenis + ScrollTrigger + Observer, with a 1.6 s self-playing dive) on 2026-09-26. Testers found the pager awkward.

### The track

| Station | Track position | Camera y | Mood |
| --- | --- | --- | --- |
| main | 0 | 0 | Default teal tank, in-scene title |
| about | 1.5 | 0 | Same tank. Copy on the left, creatures on the right |
| work (8 projects) | 5.1 → 7.55 | −3.5 | Dark "lit stage" (`stageLight` 1), spotlight cone, project lineup |
| more | 10.55 | −9 | Cream environment, pale bed below (`deepGlow` 1), social orbs |

Crossings have authored lengths: main→about 1.5, about→work 3.6, work→more 3. Longer swims get more scroll, so the creatures keep a walking pace. Inside `work`, each project is its own station 0.35 apart, so scrolling walks the lineup and then walks out of either end. The camera only ever sinks, which keeps the descent metaphor consistent.

### Input → spring

- **Wheel:** 700 px of delta per track unit, about 7 notches per section. Firefox line-mode deltas are converted at 33 px per line. `target` may lead `x` by at most 0.6, which tames trackpad flings.
- **Touch:** 0.9 viewport heights of finger travel per unit. While dragging, the picture sticks to the finger (ω = 30). On release, the velocity coasts for 0.35 s.
- **Keys:** arrows step one station; PgUp, PgDn and Space step one section; Home and End jump to the ends. Programmatic jumps (sidebar, hint, knock egg, rail) use a softer spring that scales with distance, so long hops travel instead of teleporting.
- **Smoothing:** `x` chases `target` on an exact critically-damped spring update. It is stable at any `dt` and never overshoots. ω = 12 is just enough to melt wheel notches. `prefers-reduced-motion` raises it to 60.

**Minimal snap.** The first and last 15% of each crossing are hold zones where the section is fully formed. A stop inside one stays put. A stop within 12% of a hold zone slides into it after 220 ms of wheel silence. A stop genuinely mid-crossing is left where it is, since any frame of the choreography is a valid resting place.

While the case study is open, `setLocked(true)` hands wheel, touch and keys to the panel's native scroller. When the category filter changes the project count, `setWorkCount()` re-lays out the track and carries the current position across.

### Authored crossings

`choreography.js` is plain data. `STAGE` and `STAGE_MOBILE` hold per-section creature anchors, camera, environment colour and lineup/social anchors. `CROSSINGS` and `CROSSINGS_MOBILE` describe the swim between neighbours:

- **Staggered windows.** The lead creature swims over 6–72% of the crossing, the follower over 24–90%. They set off and arrive at different times and never cross paths.
- **Paths.** A path is either a quadratic Bézier through one control point, or a Catmull–Rom spline through `via` waypoints. The spline is resampled by arc length (120 samples, cached in a `WeakMap`) so the swim runs at an even pace.
- **Pose and spin.** Keyframes add `pitch`, `tilt` and `zoom`, so about→work dives nose-first and swoops up to the glass at 1.6×. `spin` adds whole-body turns; work→more loops in open water.
- **Camera and mood.** Camera, environment colour, `stageLight` and `deepGlow` run across the whole crossing on a 65/35 blend of smoothstep and linear. The linear share keeps the picture drifting under your hand even inside hold zones.
- **Copy.** Section copy fades out over 15–37% and in over 63–85%, so the middle third belongs to the tank alone. It also drifts with a 0.16 vh-per-unit parallax.

Two different notions of "current section" are kept on purpose. React's `activeIndex` follows where the visitor is *heading* (the spring target), so its re-render lands when motion starts and the picture is slow. The scene's `activeSection` and `inTransit` follow what is actually on screen, and section-keyed extras (orbs, big title, chat) hold off until arrival. Layer style writes are quantised and diffed, so the spring's long tail doesn't cause a style recalc every frame.

## UI layer

React owns *what* is shown, while the scene and the frame loop own *where*. Components hand data to the scene through its API and read anchors back on the shared `gsap.ticker`. They never re-render per frame.

### App flow

1. `App` mounts `<Aquarium>`, which calls `createAquarium()` once and passes the instance up. It also fetches `creche-projects.json`, which is not bundled so it can be edited without a rebuild.
2. `<Loader>` shows a filling tank: two scrolling SVG wave sheets and indeterminate GSAP fill toward 90%. When `scene.whenReady()` fires (fish + both creatures loaded, or failed), it tops up to the brim and shows **Enter**.
3. The Enter click is the audio-unlock gesture. It primes the SFX buffers and starts the ambience bed. Then the loader overflows and fades while `burstFromBottom()` and a 2.6 s tween of `controls.introY` (1 → 0) drop the camera into the tank.
4. When the tween completes, `active` becomes true and scroll input is released.

### Components

| Component | Responsibility |
| --- | --- |
| `Stage` | Owns scrollNav and the per-frame mapping described in [Scroll and choreography](#scroll-and-choreography). Renders one `.section-layer` per section. Exposes `scene.scrollToSection` and `scene.setScrollLock` |
| `Section` (memoised) | Chat stacks pinned to creature anchors; about's plain copy; mounts `Work` or `SocialOrbs`. Receives only `isActive` and `near` booleans, so sections that aren't entering or leaving skip re-rendering |
| `Work` | Category filter state. Pushes orbs to the scene (`setOrbs` once per catalog, `setOrbOrder` per filter). Tells the track the project count, follows `projectP` for the active index, positions orb labels, opens the panel |
| `ProjectRail` | Category chips, project list, a draggable progress track and a `01 / 08` counter |
| `ProjectPanel` | Translucent cream case study over the right two-thirds: summary, a 16:9 media slot (YouTube/Vimeo iframe for Video projects, preview GIF otherwise) and a magnetic CTA. Closes on ✕, Esc or an outside click. Sends its rect to `setRippleRect` |
| `SocialOrbs` | Social links as the second orb group, with labels riding the anchors. `mailto:` replaces the location; other links open in a new tab |
| `Sidebar` | Frosted-glass blob menu. The SVG mask is built inline as a data URI; refraction uses the `#glassWarp` SVG filter in `index.html` |
| `DiveHint` | Cycling "scroll to dive / knock on the glass / poke a creature" caption on `main`, with touch wording on phones. Retires for the session once you leave |
| `SoundToggle` | Mute switch mirroring the state held in `sfx.js` |
| `ContentCloud` | Frosted "thought bubble" left over from v1. No current section uses it (see [Open issues and risks](#open-issues-and-risks)) |

### Chat bubbles

The conversation is a shared two-column timeline. Each column holds every line in order. It has real bubbles for its own speaker and invisible `.spacer` twins for the other speaker's lines, so replies land at the right height. Lines reveal one at a time at the bottom, by the creature's head, and the older bubbles slide up by the new bubble's height. On `main` the beat is irregular (1.3–2.3 s) and the conversation loops forever: the oldest line retires off the top and re-enters at the bottom. Other sections play once and stay. A poke adds the creature's reaction from `POKE_LINES` as the next bubble, in two reserved reaction slots per column, without repeating the previous line. On mobile, chat-only sections collapse to one iMessage-style column.

The about copy is split into per-character spans, with spaces left as text nodes so wrapping is unchanged. The block rises and pulls from an 18 px blur into focus while the characters resolve in random order.

### Conventions that hold the layer together

- **`.ui-surface`.** Any DOM element that should swallow clicks carries this class. The scene's window-level tap handlers (knock, bubble burst, orb hit-test) skip events inside it, and the magnet pauses over it.
- **One clock.** Stage's step, chat placement, orb labels and lineup following all run on `gsap.ticker`. That way, DOM elements read the anchors produced in the same frame. A separate rAF loop made bubbles shimmer one frame behind the heads they were pinned to.
- **Glass material.** One frosted surface everywhere: `--glass-bg` gradient + `backdrop-filter` blur on a masked `::before`, never on the text element itself. Chat bubbles use a 9-slice `mask-border` of the bubble SVG, so width stays fixed and height stretches. That rendering is Chromium-only; other browsers fall back to plain blur.
- **Body classes as a channel.** `nav-open`, `panel-open` and `bright-stage` flip fixed chrome, which sits outside the stage's stacking context. For example, light text turns dark ink in the cream `more` section.

### Content model

- `sections.js` holds the four sections' dialogue (`who`: axolotl, octopus or a bubble-less "regulars" beat), the about copy, `POKE_LINES` and the menu.
- `creche-projects.json` holds the 8 projects. `projects.js` normalises them: it flattens `brief` from either string or object form, converts youtu.be and `watch?v=` links to embed URLs, and assigns a palette colour and lineup GLB per id. It builds category chips from `tagVocabulary`, keeping only categories some project uses. `status: "wip"` projects can be selected but have no panel.
- `social.js` holds the five social links. An empty `href` shows a dimmed, inert orb.
- Type: Quedami (display and the in-scene title), Glasset Demo (wordmark), IBM Plex Mono (dialogue and UI), Crimson Text (body).

## Sound

`sfx.js` is a small Web Audio module with no dependencies. Everything routes through one master gain node, so muting is a single 0.25 s ramp that covers both the ambience bed and the hits.

| Sound | File | Trigger |
| --- | --- | --- |
| Underwater bed | `underwater.mp3` (716 kB) | Starts on Enter at volume 0.3 with a 4 s exponential fade-in, then loops for the whole visit |
| Bubble pops | `bubble1–5.mp3` | Any tap in the water, in any section; one of five chosen at random |
| Poke | `poke.mp3` | Tapping a creature on `main` |
| Hover ping | `hover.mp3` | The cursor landing on a lineup orb. Hysteresis (on at pull > 0.9, off below 0.5) plus a 120 ms gap turns a sweep into a run of notes rather than a chord |

Details worth knowing:

- **Autoplay policy.** The AudioContext is created inside the Enter click. As a fallback for Safari, the next `pointerdown`, `touchstart` or `keydown` anywhere also resumes it.
- **Missing files are fine.** The loader tries `.mp3`, then `.wav`. A 404 is remembered as "absent" and later plays are silent no-ops, so interaction code could ship before the audio did.
- **Seamless loop.** The bed is a decoded `AudioBufferSourceNode` with `loop = true`, because `<audio loop>` leaves a gap on MP3.
- **Variation.** Each hit gets ±7% random `playbackRate` jitter, so rapid repeats don't sound identical.
- **Good citizen.** Mute is saved in `localStorage` (`tank:muted`), with a try/catch for private mode. The context suspends when the tab is hidden.

## Loading, performance, SEO and deployment

The gate to the experience is about 7.3 MB of GLB: two creatures (2.2 + 1.8 MB) and two fish (1.8 + 1.5 MB). JS is smaller than that. Everything else loads after Enter or on demand.

| Payload | Size | When it loads |
| --- | --- | --- |
| JS bundle (single chunk) | 985 kB (281 kB gzip) | Up front. Vite warns about the chunk size; nothing is code-split |
| CSS | 22 kB (5.5 kB gzip) | Up front |
| Creature + fish GLBs | ~7.3 MB | During the loader. `whenReady` waits for all four |
| Lineup GLBs (8) | 4–108 kB each | When `work` builds its orbs. A placeholder sphere shows until each decodes |
| Preview GIFs (3) | 3.9–4.6 MB each | Only while a case-study panel is open (`<img loading="lazy">` exists only then) |
| Ambience + SFX | ~0.9 MB | On the Enter click |
| Fonts | Quedami 80 kB (preloaded), Glasset 88 kB, plus Google Fonts | Up front |

### Where the frame budget goes

Every post pass is full-screen, so pixel ratio and DOF tap count are the main costs. The project manages this with `LOW_POWER` (pixel ratio 1.5, 10 DOF taps, halved particle pools, no ripple or knock rings), plus cheap early-outs:

- The DOF returns early for in-focus pixels.
- `uKnockOn` and `uRipOn` gates make idle effects cost one uniform compare per pixel.
- Fish are instanced.
- There are no per-frame raycasts.

On the DOM side, style writes are diffed and quantised, sections are memoised, and chat and label loops run only for the active section or its neighbours. Per the dev plan, a measured perf pass over several sections with bubbles on screen is still open.

### SEO / GEO

The site is a client-rendered canvas whose copy is fetched at runtime, so a crawler that doesn't run JS would see an empty `<div id="root">`. A custom Vite plugin, `creche-seo` in `vite.config.js`, generates everything from the real content files, so metadata can't drift from the site:

- **`transformIndexHtml`** injects:
    - description from the about copy, canonical link, robots and theme-color meta;
    - Open Graph and Twitter tags (`og:image` only if `public/og.png` exists);
    - JSON-LD with `Organization` + `WebSite` + an `ItemList` of every project as `CreativeWork`, with a `VideoObject` for the films;
    - a `<noscript>` block with the studio blurb and every project as plain HTML.
- **`generateBundle`** emits `sitemap.xml` (one URL, `lastmod` from the JSON's `updated` field) and `llms.txt`, a plain-text digest for answer engines.
- **`public/robots.txt`** allows everything. Answer-engine crawlers are listed explicitly, and training crawlers are grouped separately so they can be refused with a one-word edit.

All URLs come from one constant, `SITE = 'https://crechetank.com'`. A wrong canonical can drop a site from the index, so this needs checking before deploy.

### Deployment

`npm run build` produces a static `dist/`. `public/` is copied in whole, and the SEO files are added. `@vercel/analytics` is mounted in `main.jsx`, which suggests Vercel hosting, but the repo has no Vercel or other deploy config. Single-page, single-URL output needs no rewrites.

## Open issues and risks

The code is in good shape: heavily commented, defensive about mobile memory, and consistent in its patterns. The main risks are leftovers from the v1 → v2 restructure and documents that have fallen behind the code. Ordered by impact:

| Issue | Where | Impact | Suggested fix |
| --- | --- | --- | --- |
| About 8 MB of unreferenced v1 models ship to production: `cassette-jury.glb` (2.6 MB), `flaneur.glb` (3.6 MB), `santa-beer.glb`, `red fish.glb` (1.8 MB) | `public/models/` | Deploy size. Not downloaded by visitors, but copied into `dist/` | Delete them, or move them out of `public/` |
| Docs describe the old architecture. AWWWARDS.md lists Lenis 1.3, ScrollTrigger and Observer as the stack; DESIGN_SYSTEM.md says Darker Grotesque headings and Lenis + ScrollTrigger snap; README describes only the original port. Code comments still mention Lenis and the v1 section ids | `AWWWARDS.md`, `DESIGN_SYSTEM.md`, `README.md`, `Section.jsx`, `createAquarium.js` | The Awwwards tech list would be wrong if pasted as is | Refresh the three docs from this write-up and sweep the stale comments |
| `ContentCloud` is dead (no section has a cloud) but is still imported, pulling in GSAP SplitText and ~170 lines of CSS | `Section.jsx`, `ContentCloud.jsx`, `index.css` | Bundle weight, reader confusion | Remove it, or lazy-import it if clouds may come back |
| No tests, lint config or CI. Verification is by hand-run Playwright screenshots, and `.shot.mjs` hard-codes a local Windows Chromium path | Repo-wide | Regressions in choreography or input handling are caught only by eye | Commit the screenshot harness as a smoke script with a configurable browser path, and add a few `scrollNav` unit tests (`map`/`unmap`, `restPoint`) |
| `createAquarium.js` is one 2,747-line closure. This was a deliberate choice: the orb rig needs a dozen internals | `src/scene/` | Hard to test or reason about in isolation | If it grows further, the post stack and orb rig are the cleanest seams to extract |
| Single 985 kB JS chunk | build | Slower first paint on slow networks; the GLBs still dominate | Split the scene from the loader so the loader paints while three.js parses |
| Scroll feel not yet tuned on real hardware (Windows mouse, Mac trackpad, phones). Lineup orbs only appear inside the hold zone | `NAV`, `CROSSINGS` | Feel | The open checklist items in DEV_PLAN.md |
| `SITE` was inferred from the contact email | `vite.config.js` | A wrong canonical can deindex the site | Confirm the production domain before launch |
| Data gaps: Flâneur and Ep0ch.art have no `year` (so no `datePublished`); Ep0ch.art has no preview GIF; `LEGACY_PREVIEWS` still points at a deleted `santa-beer.gif` (harmless, since Santa Beer shows its video) | `creche-projects.json`, `projects.js` | Minor | Fill in the data; drop the dead entry |
| Refraction (`#glassWarp`) and bubble `mask-border` are Chromium-only | CSS | Firefox and Safari get plain frosted glass | Accepted trade-off; just keep it documented |

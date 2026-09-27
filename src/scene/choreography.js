/**
 * CRÈCHE — per-section stage choreography (TUNABLE).
 * ------------------------------------------------------------------
 * Keyed by section id (see src/content/sections.js). One entry per section.
 * v2 is FOUR sections: main → about → work → more.
 *
 *   axolotl / octopus : target screen anchor, normalised.
 *       sx 0 = left edge … 1 = right edge
 *       sy 0 = top edge  … 1 = bottom edge
 *     The animals are placed CAMERA-RELATIVE at `focusDist` in front of the
 *     camera and re-projected to this screen point every frame — so they keep
 *     their on-screen spot (and stay on the focal plane = always sharp) no
 *     matter how the camera moves on z.
 *
 *   cameraZ  : camera world-z for this section. Lowering it pushes the camera
 *     deeper into the tank. Held constant from `about` onward — camY carries
 *     the movement instead.
 *
 *   camY : world-y offset (default 0) for the camera position. Going negative
 *     sinks the rig straight down — no sideways turning at all. The look-at
 *     target mostly follows, so the tilt stays modest at any depth.
 *     v2 sinks MONOTONICALLY: 0 → 0 → −3.5 → −9. The descent never reverses;
 *     `more` gets brighter while still going down (see deepGlow).
 *
 *   focusDist: view-space distance of the animals + the mouse-bubble plane.
 *     Fish are confined BEHIND this; DOF keeps everything past it blurred.
 *
 *   envColor: environment tint (default: the base teal fog colour baked into
 *     createAquarium, #0E3A3C). Recoloring the fog/background retints
 *     everything depth-fades into (floor, back wall, water surface, fish,
 *     creatures) since they all mix toward this colour.
 *
 *   stageLight: 0..1, default 0. At 1 the scene reads as a lit stage: the
 *     overall lighting dims and the hero creatures pick up an overhead key
 *     light (plus a soft spotlight beam) instead of the usual window-left
 *     lighting.
 *
 *   camFollow: 0..1, default 0.72 — how much the look-at target follows camY.
 *     Sinking the camera below a FIXED target is what tilts the view upward as
 *     a section gets deeper; raising this flattens that tilt back out. `more`
 *     runs it near 1 so the view looks straight ahead at the pale bed instead
 *     of up past it (a steep tilt showed the bed only in the frame's corners).
 *
 *   deepGlow: 0..1, default 0. Fades in the pale light pool that sits BELOW
 *     the stage depth. This is how `more` gets bright while the camera keeps
 *     sinking: the shallow-water shell (water surface at y=6.2, floor at
 *     y=−5.2) is far above and stays hidden at these depths, so brightness
 *     can't come from restoring it — it comes from a new light source further
 *     down, which the camera descends INTO. See REDESIGN_PLAN.md §2b.
 *
 *   bigTitle: optional { text, sx, sy, h, maxW } — a wordmark-scale name
 *     rendered INSIDE the scene, behind the creatures, so they swim in front of
 *     the letters (DOM can never paint under WebGL). `h` is the glyph height as
 *     a fraction of the viewport; `maxW` caps its width the same way.
 *
 *   social: `more` only — where the social-link orb cluster sits on screen.
 *     { sx, sy } is the cluster's centre, `spread` how far the outliers sit
 *     from it (in screen fractions), `depth` how far they stagger back in
 *     world-z, `scale` their size relative to a project orb.
 *
 *   lineup: `work` only — where the project-orb arc sits on screen.
 *     { sx, sy } is the ACTIVE orb's anchor (it lands on the focal plane, so
 *     it's the sharp one); `spread` is the on-screen distance between
 *     neighbours along the arc, `bend` how far the arc bows outward, `depth`
 *     how far each step recedes in world-z (that recession is what lets the
 *     existing DOF soften the non-active orbs).
 */

export const FOCUS_DIST = 6.0; // shared focal-plane depth (animals + mouse bubbles)

// Darker shade of the brand teal (--c-teal #6FAFAD / scene fog #0E3A3C — see
// DESIGN_SYSTEM.md) — the "lit stage" environment tint for `work`.
const STAGE_ENV = 0x0a2224;
// Brand cream (--c-cream #FDF5E7 — see DESIGN_SYSTEM.md). `more` fades to this
// as it descends: warm light at the bottom instead of the tank's cold teal.
const BRIGHT_ENV = 0xfdf5e7;

export const STAGE = {
  // sx 0..1 across the screen.
  'main':   {
    axolotl: { sx: 0.36, sy: 0.80 }, octopus: { sx: 0.64, sy: 0.82 }, cameraZ: 9.4, camY: 0,
    bigTitle: { text: 'Creche Tank', sx: 0.5, sy: 0.7, h: 0.26, maxW: 0.86 },
  },
  // about splits the frame: copy on the left, the pair (and their chat) pushed
  // over to the right half — see .about-block in index.css
  'about':  { axolotl: { sx: 0.63, sy: 0.80 }, octopus: { sx: 0.83, sy: 0.80 }, cameraZ: 9.0, camY: 0 },
  // work: both creatures crowd the lower LEFT (the old cassette-jury framing),
  // leaving the right two thirds to the project lineup — and to the case-study
  // panel that opens over it. camX/camTargetX/cameraZ never move from here on,
  // so there's no turning, just a deeper and deeper vertical drop.
  'work':   {
    // far enough left that the octopus's chat bubbles (236px wide, centred on
    // it) still clear the case-study panel's edge at 33.4vw when it opens
    axolotl: { sx: 0.22, sy: 0.83 }, octopus: { sx: 0.345, sy: 0.85 },
    cameraZ: 9.0, camY: -3.5, envColor: STAGE_ENV, stageLight: 1,
    lineup: { sx: 0.70, sy: 0.46, spread: 0.175, bend: 0.022, depth: 1.5 },
  },
  // more: keeps descending (camY −9) but the environment turns pale and the
  // light pool below fades in — bright at the bottom, not on the way back up.
  'more':   {
    axolotl: { sx: 0.16, sy: 0.74 }, octopus: { sx: 0.30, sy: 0.77 },
    cameraZ: 9.0, camY: -9.0, envColor: BRIGHT_ENV, stageLight: 0, deepGlow: 1, camFollow: 0.96,
    social: { sx: 0.68, sy: 0.48, spread: 0.14, depth: 1.1, scale: 0.72 },
  },
};

/**
 * Mobile variant of STAGE. Portrait aspect makes the world-space gap between
 * two screen fractions much narrower than on desktop (screenToWorld scales
 * horizontal spread by camera.aspect) — same sx deltas that read fine on
 * desktop put the two creatures nose-to-nose on a phone. Pushed further
 * apart here (and nudged in sy) so they keep clear water between them.
 */
export const STAGE_MOBILE = {
  'main':   {
    axolotl: { sx: 0.30, sy: 0.78 }, octopus: { sx: 0.66, sy: 0.84 }, cameraZ: 9.4, camY: 0,
    // portrait can't hold "Creche Tank" on one line at any readable size, so it
    // sits smaller and higher, above the pair rather than behind them
    bigTitle: { text: 'Creche Tank', sx: 0.5, sy: 0.56, h: 0.09, maxW: 0.9 },
  },
  // portrait keeps the copy above and the pair below (no left/right split)
  'about':  { axolotl: { sx: 0.28, sy: 0.81 }, octopus: { sx: 0.69, sy: 0.85 }, cameraZ: 9.0, camY: 0 },
  // portrait has no room for a left-third / right-two-thirds split: the
  // creatures drop to the bottom edge and the lineup runs up the middle above
  // them, so the orbs never land on top of the animals.
  'work':   {
    axolotl: { sx: 0.24, sy: 0.88 }, octopus: { sx: 0.70, sy: 0.90 },
    cameraZ: 9.0, camY: -3.5, envColor: STAGE_ENV, stageLight: 1,
    // left of centre: the rail owns the right edge, and each orb's label sits
    // under it, so the arc has to leave that column free
    lineup: { sx: 0.40, sy: 0.22, spread: 0.20, bend: 0.018, depth: 1.5, scale: 0.5 },
  },
  'more':   {
    axolotl: { sx: 0.26, sy: 0.84 }, octopus: { sx: 0.68, sy: 0.88 },
    cameraZ: 9.0, camY: -9.0, envColor: BRIGHT_ENV, stageLight: 0, deepGlow: 1, camFollow: 0.96,
    // Portrait: the cluster sits above the creatures rather than beside them —
    // and high enough that its lowest orbs clear the chat bubbles, which run
    // across the bottom third here instead of down one side.
    social: { sx: 0.50, sy: 0.34, spread: 0.16, depth: 1.1, scale: 0.62 },
  },
};

/** Section ids in scroll order (mirrors SECTIONS order; used by the scroll rig). */
export const STAGE_ORDER = ['main', 'about', 'work', 'more'];

/**
 * How the two leads get from one section's anchors to the next — keyed
 * 'from|to' in scroll order (scrolling back plays the same path in reverse,
 * since it's all a function of scroll position).
 *
 *   length      how much scroll the crossing takes (1 ≈ 7 mouse-wheel notches).
 *               Longer journeys get more, so the creatures keep a walking pace.
 *   lead        which creature sets off first; the other follows a beat behind
 *               (pick the one on the side they're heading, so they never
 *               swim through each other)
 *   windows     optional { lead: [a, b], follow: [a, b] } — the fraction of the
 *               crossing each creature swims over (default: Stage.jsx's
 *               CREATURE_WINDOW)
 *   axolotl / octopus — the path, in the same 0..1 screen fractions as the
 *               anchors. Either:
 *                 { cx, cy }   one control point: a simple arc
 *                 { via: [[sx, sy], …] }  waypoints for a longer route (a
 *                              smooth spline through them, travelled at an
 *                              even speed)
 *               plus optional `spin`: whole turns of the body over the swim
 *               (negative = the other way). Leave a creature out for a gentle
 *               default arc.
 *               Optional `pose`: keyframes [[f, { pitch, tilt, zoom }], …] over
 *               the crossing's own fraction f (0..1, NOT the creature's swim
 *               window), eased between keys. pitch = head down (+, radians),
 *               tilt = lean in the screen plane (+ = counter-clockwise),
 *               zoom = size multiplier (swimming up to the glass). Missing
 *               fields are neutral (0 / 0 / 1); start and end on a neutral key.
 */
export const CROSSINGS = {
  'main|about': {
    length: 1.5,
    lead: 'octopus',
    axolotl: { cx: 0.5, cy: 0.72 },
    octopus: { cx: 0.8, cy: 0.68 },
  },
  // the longest swim (right side → lower-left) and the first drop. They look
  // down, then dive nose-first after the sinking camera, leaning into the turn
  // — swooping right up to the glass mid-screen as they pass it — and level
  // out to land in the lower-left corner of the stage.
  'about|work': {
    length: 3.6,
    lead: 'axolotl',
    axolotl: {
      via: [[0.57, 0.68], [0.45, 0.56], [0.32, 0.64]],
      pose: [
        [0, {}],
        [0.1, { pitch: 0.35 }], // look down
        [0.3, { pitch: 0.75, tilt: 0.55, zoom: 1.15 }], // dive, leaning left
        [0.5, { pitch: 0.45, tilt: 0.35, zoom: 1.6 }], // right up at the glass
        [0.72, { pitch: 0.2, tilt: 0.12, zoom: 1.1 }],
        [0.86, {}], // level, landed
      ],
    },
    octopus: {
      via: [[0.76, 0.68], [0.62, 0.6], [0.48, 0.7]],
      pose: [
        [0, {}],
        [0.17, { pitch: 0.3 }],
        [0.38, { pitch: 0.7, tilt: 0.5, zoom: 1.1 }],
        [0.58, { pitch: 0.4, tilt: 0.3, zoom: 1.5 }],
        [0.78, { pitch: 0.18, tilt: 0.1, zoom: 1.08 }],
        [0.88, {}],
      ],
    },
  },
  // down to the bright bed: they lift off out of the lineup's corner, loop
  // round each other in open water (turning on the spot as they go), then
  // come down to land
  'work|more': {
    length: 3,
    lead: 'axolotl',
    windows: { lead: [0.04, 0.84], follow: [0.1, 0.86] },
    axolotl: {
      via: [[0.28, 0.62], [0.42, 0.42], [0.34, 0.24], [0.18, 0.3], [0.16, 0.5]],
      spin: 1,
    },
    octopus: {
      via: [[0.46, 0.68], [0.62, 0.48], [0.56, 0.26], [0.4, 0.3], [0.34, 0.56]],
      spin: -1,
    },
  },
};

// portrait: the pair stays in the bottom band, so the arcs stay shallow and
// the loop is tighter (and keeps below the social cluster at sy≈0.34)
export const CROSSINGS_MOBILE = {
  'main|about': { length: 1.5, lead: 'octopus' },
  'about|work': {
    length: 3.6,
    lead: 'axolotl',
    // same dive, smaller swoop: portrait has less room to grow into
    axolotl: {
      pose: [[0, {}], [0.1, { pitch: 0.35 }], [0.3, { pitch: 0.75, tilt: 0.45, zoom: 1.1 }], [0.5, { pitch: 0.45, tilt: 0.3, zoom: 1.3 }], [0.72, { pitch: 0.2, tilt: 0.1, zoom: 1.05 }], [0.86, {}]],
    },
    octopus: {
      pose: [[0, {}], [0.17, { pitch: 0.3 }], [0.38, { pitch: 0.7, tilt: 0.4, zoom: 1.08 }], [0.58, { pitch: 0.4, tilt: 0.25, zoom: 1.25 }], [0.78, { pitch: 0.18, tilt: 0.08, zoom: 1.04 }], [0.88, {}]],
    },
  },
  'work|more': {
    length: 3,
    lead: 'axolotl',
    windows: { lead: [0.04, 0.84], follow: [0.1, 0.86] },
    axolotl: { via: [[0.2, 0.72], [0.3, 0.56], [0.44, 0.62], [0.38, 0.76]], spin: 1 },
    octopus: { via: [[0.74, 0.72], [0.64, 0.56], [0.52, 0.64], [0.6, 0.78]], spin: -1 },
  },
};

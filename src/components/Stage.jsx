import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { SECTIONS, WORDMARK } from '../content/sections.js';
import {
  STAGE,
  STAGE_MOBILE,
  STAGE_ORDER,
  CROSSINGS,
  CROSSINGS_MOBILE,
} from '../scene/choreography.js';
import { createScrollNav, NAV } from '../scene/scrollNav.js';
import Section from './Section.jsx';
import DiveHint from './DiveHint.jsx';

const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);
const smoothstep = (t) => t * t * (3 - 2 * t);
const N = STAGE_ORDER.length;

// Everything between two sections is a function of f, the fraction of the
// way across (0 = at the first, 1 = at the second), and the scroll sets f
// directly — so each crossing is one continuous piece of choreography the
// visitor scrubs through, not a transition that plays once a threshold trips.
//
//   camera + mood   the whole crossing, mostly eased but with a linear share
//                   so even the hold zones at either end still drift under
//                   the hand (the page never feels frozen)
//   the two leads   each swims a curved path (CROSSINGS in choreography.js) in
//                   its own window: the lead over the first ~2/3, the other
//                   over the last ~2/3, so they set off and arrive staggered
//   section copy    fades out early, fades in late — the middle third belongs
//                   to the tank and the creatures alone — and drifts with the
//                   scroll the whole time (DRIFT) so text moves under the hand
const CAM_LINEAR = 0.35;
const CREATURE_WINDOW = { lead: [0.06, 0.72], follow: [0.24, 0.9] };
const FADE_OUT = [NAV.HOLD, NAV.HOLD + 0.22];
const FADE_IN = [1 - NAV.HOLD - 0.22, 1 - NAV.HOLD];
const DRIFT = 0.16; // copy parallax, in viewport heights per section of scroll
// |P − station| beyond this counts as "travelling": section-keyed extras
// (orbs, the big title, bubbles, pokes) hold off until arrival
const TRANSIT = NAV.HOLD;

const windowed = (f, [a, b]) => smoothstep(clamp01((f - a) / (b - a)));
// quadratic Bézier from p0 to p2 through control c
const bez = (p0, c, p2, t) => {
  const u = 1 - t;
  return u * u * p0 + 2 * u * t * c + t * t * p2;
};

// A `via` route: a Catmull-Rom spline through [from, …via, to], resampled by
// arc length so the swim runs at an even pace however unevenly the waypoints
// are spaced. Built once per route (each route object only ever sits between
// the same two anchors, so the route object itself is the cache key).
const PATH_SAMPLES = 120;
const _paths = new WeakMap();
const buildPath = (pts) => {
  const seg = pts.length - 1;
  const out = [];
  let len = 0;
  let px = 0;
  let py = 0;
  for (let n = 0; n <= PATH_SAMPLES; n++) {
    const u = (n / PATH_SAMPLES) * seg;
    const i = Math.min(seg - 1, Math.floor(u));
    const t = u - i;
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(seg, i + 2)];
    const cr = (a, b, c, d) =>
      0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
    const x = cr(p0[0], p1[0], p2[0], p3[0]);
    const y = cr(p0[1], p1[1], p2[1], p3[1]);
    if (n) len += Math.hypot(x - px, y - py);
    out.push([x, y, len]);
    px = x;
    py = y;
  }
  return out;
};
// `pose` keyframes [[f, {pitch, tilt, zoom}], …] → the eased pose at f
const POSE_NEUTRAL = { pitch: 0, tilt: 0, zoom: 1 };
const poseAt = (keys, f, field) => {
  const val = (k) => k[1][field] ?? POSE_NEUTRAL[field];
  if (f <= keys[0][0]) return val(keys[0]);
  for (let n = 1; n < keys.length; n++) {
    if (f <= keys[n][0]) {
      const w = smoothstep((f - keys[n - 1][0]) / (keys[n][0] - keys[n - 1][0]));
      return lerp(val(keys[n - 1]), val(keys[n]), w);
    }
  }
  return val(keys[keys.length - 1]);
};
const pathAt = (path, t) => {
  const L = path[path.length - 1][2] * t;
  let k = 1;
  while (k < path.length - 1 && path[k][2] < L) k++;
  const [x0, y0, l0] = path[k - 1];
  const [x1, y1, l1] = path[k];
  const w = l1 > l0 ? (L - l0) / (l1 - l0) : 0;
  return [x0 + (x1 - x0) * w, y0 + (y1 - y0) * w];
};

// fallback environment tint for stages that don't override it (matches the
// base FOG_COLOR baked into createAquarium.js) — unpacked to 0..1 channels so
// the scrubbed lerp drives plain numbers (controls.envR/envG/envB)
const DEFAULT_ENV = 0x0e3a3c;
// memoised: called several times a frame for the same handful of authored
// stage colours, and each miss allocated a fresh array for the GC
const _rgbCache = new Map();
const hexToRgb01 = (hex) => {
  let v = _rgbCache.get(hex);
  if (!v) {
    v = [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
    _rgbCache.set(hex, v);
  }
  return v;
};

/**
 * Owns the page's motion: scrollNav turns input into one spring-smoothed track
 * position, and every frame that position is mapped to a fractional section
 * index P (0…N-1) plus the work lineup's fractional project index. From those
 * two numbers alone it (a) interpolates camera / creatures / mood on the live
 * scene and (b) cross-fades the section layers. There is no native page scroll.
 *
 * @param {object}  props.scene    live scene instance ({ controls, … })
 * @param {boolean} props.active   enable scrolling (true once the intro settles)
 * @param {object}  props.catalog  { projects, categories } from creche-projects.json
 */
export default function Stage({ scene, active, catalog }) {
  const layerRefs = useRef([]);
  const navRef = useRef(null);
  const progressRef = useRef(0); // continuous fractional section index (drives bubble reveal)
  const [activeIndex, setActiveIndex] = useState(0);
  const [mobile, setMobile] = useState(
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 768px)').matches : false,
  );
  const mobileRef = useRef(mobile); // read inside the frame loop without re-binding it

  // track the mobile breakpoint
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 768px)');
    const onChange = () => {
      mobileRef.current = mq.matches;
      setMobile(mq.matches);
    };
    mobileRef.current = mq.matches;
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!scene) return undefined;

    const nav = createScrollNav({
      order: STAGE_ORDER,
      workId: 'work',
      workCount: catalog?.projects?.length || 1,
      lengths: STAGE_ORDER.slice(0, -1).map(
        (id, i) => CROSSINGS[`${id}|${STAGE_ORDER[i + 1]}`]?.length ?? 1,
      ),
    });
    navRef.current = nav;
    scene.nav = nav; // Work drives its lineup through this
    const c = scene.controls;

    // ---- section logic ----
    // React's activeIndex follows where the visitor is HEADING (the target),
    // so the re-render for the next section lands as the move begins — when
    // the picture is slow — instead of mid-crossing at full speed. The scene's
    // own section-keyed state follows what is on screen (P).
    let lastHeading = 0;
    let lastScreenSection = -1;
    const applySection = (P, headingP) => {
      const heading = Math.round(headingP);
      if (heading !== lastHeading) {
        lastHeading = heading;
        setActiveIndex(heading);
      }
      const ai = Math.round(P);
      c.inTransit = Math.abs(P - ai) > TRANSIT;
      const key = mobileRef.current ? ai + 100 : ai;
      if (key === lastScreenSection) return;
      lastScreenSection = key;
      const stage = mobileRef.current ? STAGE_MOBILE : STAGE;
      const s = stage[STAGE_ORDER[ai]];
      c.activeSection = STAGE_ORDER[ai];
      // breakpoint-aware anchors (null outside their section) — createAquarium's
      // orb rigs and in-scene title consume them
      c.lineupAnchor = s.lineup || null;
      c.socialAnchor = s.social || null;
      c.bigTitle = s.bigTitle || null;
    };

    // ---- everything visible ----
    // Last opacity/visibility/pointer-events written per layer: re-writing an
    // unchanged style still costs a style recalc across all N layers.
    const layerStyle = layerRefs.current.map(() => ({ o: '', vis: '', pe: '', dr: '' }));
    let lastP = -1;
    let lastMobile = null;
    const applyVisual = (P, item) => {
      c.projectP = item;
      if (P === lastP && mobileRef.current === lastMobile) return;
      lastP = P;
      lastMobile = mobileRef.current;
      progressRef.current = P;

      const i = Math.min(N - 2, Math.max(0, Math.floor(P)));
      const f = P - i;
      const stage = mobileRef.current ? STAGE_MOBILE : STAGE;
      const idA = STAGE_ORDER[i];
      const idB = STAGE_ORDER[i + 1];
      const a = stage[idA];
      const b = stage[idB];
      const cross = (mobileRef.current ? CROSSINGS_MOBILE : CROSSINGS)[`${idA}|${idB}`] || {};
      const fc = lerp(smoothstep(f), f, CAM_LINEAR);

      c.cameraZ = lerp(a.cameraZ, b.cameraZ, fc);
      c.camY = lerp(a.camY ?? 0, b.camY ?? 0, fc);
      c.camFollow = lerp(a.camFollow ?? 0.72, b.camFollow ?? 0.72, fc);
      const [ar, ag, ab] = hexToRgb01(a.envColor ?? DEFAULT_ENV);
      const [br, bg, bb] = hexToRgb01(b.envColor ?? DEFAULT_ENV);
      c.envR = lerp(ar, br, fc);
      c.envG = lerp(ag, bg, fc);
      c.envB = lerp(ab, bb, fc);
      c.stageLight = lerp(a.stageLight ?? 0, b.stageLight ?? 0, fc);
      c.deepGlow = lerp(a.deepGlow ?? 0, b.deepGlow ?? 0, fc);

      const win = cross.windows || CREATURE_WINDOW;
      for (const who of ['axolotl', 'octopus']) {
        const from = a[who];
        const to = b[who];
        const spec = cross[who];
        const t = windowed(f, (cross.lead || 'axolotl') === who ? win.lead : win.follow);
        const cc = c.creatures[who];
        if (spec && spec.via) {
          let path = _paths.get(spec);
          if (!path) {
            path = buildPath([[from.sx, from.sy], ...spec.via, [to.sx, to.sy]]);
            _paths.set(spec, path);
          }
          [cc.sx, cc.sy] = pathAt(path, t);
        } else {
          const ctl = spec || {
            cx: (from.sx + to.sx) / 2,
            cy: Math.min(from.sy, to.sy) - 0.04, // default: a gentle rise and settle
          };
          cc.sx = bez(from.sx, ctl.cx, to.sx, t);
          cc.sy = bez(from.sy, ctl.cy, to.sy, t);
        }
        cc.spin = (spec?.spin ?? 0) * Math.PI * 2 * t;
        const pose = spec?.pose;
        cc.pitch = pose ? poseAt(pose, f, 'pitch') : 0;
        cc.tilt = pose ? poseAt(pose, f, 'tilt') : 0;
        cc.zoom = pose ? poseAt(pose, f, 'zoom') : 1;
      }

      // each layer: fully in around its own station, out through the middle
      // of a crossing, drifting with the scroll throughout
      const vh = window.innerHeight;
      for (let k = 0; k < layerRefs.current.length; k++) {
        const el = layerRefs.current[k];
        if (!el) continue;
        const d = P - k; // <0: still ahead of us, >0: behind us
        let o;
        if (Math.abs(d) >= 1) o = 0;
        else if (d >= 0) o = 1 - windowed(d, FADE_OUT);
        else o = windowed(1 + d, FADE_IN);
        const s = layerStyle[k] || (layerStyle[k] = { o: '', vis: '', pe: '', dr: '' });
        // quantised: the spring's tail produces changes far below what a
        // compositor can show, and each one would be a fresh style write
        const os = o.toFixed(3);
        const vis = o <= 0.001 ? 'hidden' : 'visible';
        const pe = o > 0.6 ? 'auto' : 'none';
        const dr = vis === 'visible' ? `${Math.round(-d * DRIFT * vh)}px` : s.dr;
        if (s.o !== os) el.style.opacity = s.o = os;
        if (s.vis !== vis) el.style.visibility = s.vis = vis;
        if (s.pe !== pe) el.style.pointerEvents = s.pe = pe;
        if (s.dr !== dr) el.style.setProperty('--drift', (s.dr = dr));
      }
    };

    // Frame-rate independent (the spring integrates real dt), on the shared
    // GSAP ticker so Section/Work loops read this frame's values, not last's.
    const tick = (time, deltaMS) => {
      const dt = Math.min((deltaMS || 16.7) / 1000, 0.05);
      const moved = nav.step(dt);
      if (!moved && lastP !== -1 && mobileRef.current === lastMobile) return;
      const now = nav.map(nav.x);
      applySection(now.P, nav.map(nav.target).P);
      applyVisual(now.P, now.item);
    };
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);
    tick(0, 16.7);

    // Hands input over to a piece of UI (the open case study): wheel, touch and
    // keys go to it natively until released.
    scene.setScrollLock = (locked) => nav.setLocked(locked);

    // sidebar / hint / knock navigation
    scene.scrollToSection = (idx) => nav.toSection(idx);

    // dev-only hook so headless tests can drive the scroll
    if (import.meta.env && import.meta.env.DEV) {
      window.__aquaria = {
        scrollToSection: scene.scrollToSection,
        nav,
        controls: scene.controls,
        anchors: scene.anchors, // live creature screen anchors — lets tests aim a poke
      };
    }

    return () => {
      gsap.ticker.remove(tick);
      nav.destroy();
      navRef.current = null;
      delete scene.nav;
      delete scene.scrollToSection;
      delete scene.setScrollLock;
    };
  }, [scene]);

  // `more` descends into a PALE environment (see choreography's deepGlow), and
  // the fixed DOM chrome — wordmark, corner text — is authored light-on-dark.
  // Mirror the mood onto the body so those few elements can flip to dark ink
  // there (CSS transitions the change).
  useEffect(() => {
    const bright = (STAGE[STAGE_ORDER[activeIndex]]?.deepGlow ?? 0) > 0.5;
    document.body.classList.toggle('bright-stage', bright);
    return () => document.body.classList.remove('bright-stage');
  }, [activeIndex]);

  // hold / release input with the intro
  useEffect(() => {
    navRef.current?.setEnabled(active);
  }, [active, scene]);

  return (
    <>
      <div className="stage">
        <div className="wordmark">{WORDMARK}</div>
        {SECTIONS.map((s, k) => (
          <div
            className="section-layer"
            key={s.id}
            data-section={s.id}
            ref={(el) => {
              layerRefs.current[k] = el;
            }}
          >
            {/* isActive/near rather than the raw activeIndex: with the index,
                every section re-rendered on every crossing. These two only flip
                for the sections actually entering or leaving, so `memo` can
                skip the rest. */}
            <Section
              scene={scene}
              index={k}
              isActive={activeIndex === k}
              near={Math.abs(activeIndex - k) <= 1}
              data={s}
              mobile={mobile}
              progressRef={progressRef}
              active={active}
              catalog={catalog}
            />
          </div>
        ))}
      </div>
      <DiveHint scene={scene} active={active} activeIndex={activeIndex} />
    </>
  );
}

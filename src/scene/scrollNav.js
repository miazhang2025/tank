/**
 * The page's one scroll driver: scroll-scrubbed, with the least snap possible.
 *
 * Everything the visitor sees is a function of a single number, `x` — a
 * position along a "track" through every section. Input moves `target` 1:1
 * (so many wheel pixels or so much finger travel = so much track), and `x`
 * chases `target` on a critically-damped spring, which only exists to iron the
 * wheel's notches into a continuous glide. The choreography between sections
 * is authored along the track (see Stage.jsx), so scrolling IS playing it.
 *
 * Snap: each station has a HOLD zone around it where its section is fully
 * formed (copy in, creatures at rest). Stop anywhere in a hold zone and
 * nothing moves. A stop just short of one (within SNAP_REACH) is tidied into
 * it; a stop genuinely mid-journey is left exactly where it is — that frame of
 * the choreography is as valid a place to rest as any.
 *
 * Track layout: sections sit 1 unit apart by default — a crossing with more
 * ground to cover can ask for a longer stretch (`lengths`), so its
 * choreography plays out over more scroll rather than faster. `work` is also
 * stretched by (count-1) × WORK_STEP so the lineup scrubs through its projects.
 *
 *   main   about        work·0 … work·n-1   more
 *    0       1     1+L(about→work)  …
 */

// All the feel lives here — tune on real hardware.
export const NAV = {
  OMEGA: 12, // scrub smoothing (rad/s) — just enough to melt wheel notches
  SNAP_OMEGA: 6, // the rare settle / programmatic jumps: soft, no hurry
  TOUCH_OMEGA: 30, // finger down: the picture sticks to it
  REDUCED_OMEGA: 60, // prefers-reduced-motion: near-instant
  WHEEL_PX_PER_UNIT: 700, // wheel pixels per section (~7 mouse notches)
  LINE_PX: 33, // deltaMode=1 (Firefox lines) → px
  TOUCH_VH_PER_UNIT: 0.9, // finger travel (fraction of viewport height) per section
  WORK_STEP: 0.35, // track units between two projects inside `work`
  HOLD: 0.15, // fraction of a crossing, at each end, that counts as "at" a station — no snap in here
  SNAP_REACH: 0.12, // fraction of a crossing: a stop this close to a hold zone slides into it
  ITEM_HOLD: 0.05, // same, for a project inside `work`
  MAX_LEAD: 0.6, // how far `target` may run ahead of `x` — caps a huge trackpad fling
  SNAP_IDLE_MS: 220, // wheel silence before a mid-crossing stop settles
  TOUCH_GLIDE_S: 0.35, // release velocity × this = how far a touch fling coasts
};

const REDUCE =
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// Touches that begin on these belong to their own UI (the rail's scrubber, the
// open case study's scroller), not to the page.
const TOUCH_IGNORE = '.project-rail, .panel-scroll, [data-nav-ignore]';

/**
 * @param {object} opts
 * @param {string[]} opts.order     section ids in track order
 * @param {string}   opts.workId    the section that holds the project stations
 * @param {number}   opts.workCount initial number of projects
 * @param {number[]} [opts.lengths] track length of each crossing (i → i+1), default 1
 */
export function createScrollNav({ order, workId, workCount, lengths = [] }) {
  const N = order.length;
  const workIdx = order.indexOf(workId);
  const scrubOmega = REDUCE ? NAV.REDUCED_OMEGA : NAV.OMEGA;
  const snapOmega = REDUCE ? NAV.REDUCED_OMEGA : NAV.SNAP_OMEGA;

  let count = Math.max(1, workCount | 0);
  let start = []; // track position where section i begins (its first station)
  let end = []; // … and ends (== start except for `work`)
  let stations = []; // every station's track position, ascending
  let maxT = 0;

  const layout = () => {
    start = [];
    end = [];
    stations = [];
    let t = 0;
    for (let i = 0; i < N; i++) {
      start[i] = t;
      const len = i === workIdx ? (count - 1) * NAV.WORK_STEP : 0;
      end[i] = t + len;
      if (i === workIdx) for (let k = 0; k < count; k++) stations.push(t + k * NAV.WORK_STEP);
      else stations.push(t);
      t = end[i] + (lengths[i] ?? 1);
    }
    maxT = end[N - 1];
  };
  layout();

  // spring state
  let x = 0;
  let v = 0;
  let target = 0;
  let omega = scrubOmega;

  let enabled = false; // held until the intro settles
  let locked = false; // a piece of UI (the case study) owns input

  /** track position → { P: fractional section index, item: fractional project index } */
  const map = (T) => {
    let P = N - 1;
    for (let i = 0; i < N; i++) {
      if (T < start[i]) {
        P = i - 1 + (T - end[i - 1]) / (start[i] - end[i - 1]);
        break;
      }
      if (T <= end[i]) {
        P = i;
        break;
      }
    }
    const item = workIdx < 0 ? 0 : clamp((T - start[workIdx]) / NAV.WORK_STEP, 0, count - 1);
    return { P, item };
  };

  /** inverse of map, used to carry a position across a re-layout */
  const unmap = (P, item) => {
    const i = Math.min(N - 1, Math.max(0, Math.floor(P)));
    const f = P - i;
    if (f > 0 && i < N - 1) return end[i] + f * (start[i + 1] - end[i]);
    return i === workIdx ? start[i] + clamp(item, 0, count - 1) * NAV.WORK_STEP : start[i];
  };

  const nearestStation = (T) => {
    let best = stations[0];
    for (const s of stations) if (Math.abs(s - T) < Math.abs(best - T)) best = s;
    return best;
  };

  /**
   * Where a stop at T should come to rest: T itself, unless it stopped just
   * short of a hold zone — then that zone's edge. `lean` (a projected
   * position) picks the edge it was heading for.
   */
  const restPoint = (T, lean = T) => {
    // inside `work`: between two projects the lineup is mid-slide
    if (workIdx >= 0 && T >= start[workIdx] && T <= end[workIdx]) {
      const s = nearestStation(lean);
      return Math.abs(T - s) <= NAV.ITEM_HOLD ? T : s;
    }
    for (let i = 0; i < N - 1; i++) {
      const a = end[i];
      const b = start[i + 1];
      if (T <= a || T >= b) continue;
      const hold = NAV.HOLD * (b - a); // hold zones are a share of the crossing, like its choreography
      if (T - a <= hold || b - T <= hold) return T;
      const f = (clamp(lean, a, b) - a) / (b - a);
      const edge = f < 0.5 ? a + hold : b - hold;
      return Math.abs(edge - T) <= NAV.SNAP_REACH * (b - a) ? edge : T;
    }
    return T;
  };

  // ---- targets ----
  let snapTimer = null;
  const clearSnap = () => {
    if (snapTimer) clearTimeout(snapTimer);
    snapTimer = null;
  };
  const settle = () => {
    clearSnap();
    const to = restPoint(target, target + v * 0.2);
    if (to !== target) {
      target = to;
      omega = snapOmega;
    }
  };
  // programmatic jumps (sidebar, keys, the rail): a long hop gets a softer
  // spring so it travels rather than teleports; the next real input resets it
  const jumpTo = (T) => {
    clearSnap();
    target = clamp(T, 0, maxT);
    const dist = Math.abs(target - x);
    omega = snapOmega / Math.pow(Math.max(1, dist), 0.3);
  };

  // ---- wheel ----
  const onWheel = (e) => {
    if (e.ctrlKey) return; // pinch-zoom: the browser's
    if (locked) return; // the case study scrolls natively
    e.preventDefault();
    if (!enabled) return;
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= NAV.LINE_PX;
    else if (e.deltaMode === 2) dy *= window.innerHeight;
    omega = scrubOmega;
    target = clamp(target + dy / NAV.WHEEL_PX_PER_UNIT, 0, maxT);
    target = clamp(target, x - NAV.MAX_LEAD, x + NAV.MAX_LEAD);
    clearSnap();
    snapTimer = setTimeout(settle, NAV.SNAP_IDLE_MS);
  };

  // ---- touch ----
  let touch = null; // { y, T0, lastY, lastAt, vel, moved }
  const onTouchStart = (e) => {
    if (locked || !enabled || e.touches.length !== 1) return;
    if (e.target.closest && e.target.closest(TOUCH_IGNORE)) return;
    clearSnap();
    const y = e.touches[0].clientY;
    touch = { y, T0: x, lastY: y, lastAt: performance.now(), vel: 0, moved: false };
    target = x; // catch the page where it is
  };
  const onTouchMove = (e) => {
    if (!touch) return;
    e.preventDefault();
    const y = e.touches[0].clientY;
    const now = performance.now();
    const unitPx = window.innerHeight * NAV.TOUCH_VH_PER_UNIT;
    const dt = Math.max(1, now - touch.lastAt) / 1000;
    const inst = (touch.lastY - y) / unitPx / dt; // units/s, positive = down the track
    touch.vel = touch.vel * 0.6 + inst * 0.4;
    touch.lastY = y;
    touch.lastAt = now;
    if (Math.abs(y - touch.y) > 4) touch.moved = true;
    omega = REDUCE ? scrubOmega : NAV.TOUCH_OMEGA;
    target = clamp(touch.T0 + (touch.y - y) / unitPx, 0, maxT);
  };
  const onTouchEnd = () => {
    if (!touch) return;
    const t = touch;
    touch = null;
    if (!t.moved) {
      omega = scrubOmega;
      return;
    }
    // a finger lifted mid-hold has no velocity left, however it moved before
    const vel = performance.now() - t.lastAt > 80 ? 0 : t.vel;
    // coast like a native fling, then the same minimal settle as the wheel
    const coast = clamp(target + vel * NAV.TOUCH_GLIDE_S, 0, maxT);
    target = restPoint(coast, coast + vel * 0.1);
    omega = snapOmega;
  };

  // ---- keys ----
  const onKey = (e) => {
    if (locked || !enabled || e.metaKey || e.ctrlKey || e.altKey) return;
    const el = e.target;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    const eps = 1e-3;
    const next = () => stations.find((s) => s > target + eps) ?? maxT;
    const prev = () => [...stations].reverse().find((s) => s < target - eps) ?? 0;
    const nextSec = () => start.find((s) => s > target + eps) ?? maxT;
    const prevSec = () => [...start].reverse().find((s) => s < target - eps) ?? 0;
    let to = null;
    switch (e.key) {
      case 'ArrowDown':
        to = next();
        break;
      case 'ArrowUp':
        to = prev();
        break;
      case 'PageDown':
        to = nextSec();
        break;
      case 'PageUp':
        to = prevSec();
        break;
      case ' ':
        if (el && el.tagName === 'BUTTON') return; // space presses the focused button
        to = e.shiftKey ? prevSec() : nextSec();
        break;
      case 'Home':
        to = 0;
        break;
      case 'End':
        to = maxT;
        break;
      default:
        return;
    }
    e.preventDefault();
    jumpTo(to);
  };

  const attach = () => {
    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd);
    window.addEventListener('touchcancel', onTouchEnd);
    window.addEventListener('keydown', onKey);
  };
  const detach = () => {
    clearSnap();
    window.removeEventListener('wheel', onWheel);
    window.removeEventListener('touchstart', onTouchStart);
    window.removeEventListener('touchmove', onTouchMove);
    window.removeEventListener('touchend', onTouchEnd);
    window.removeEventListener('touchcancel', onTouchEnd);
    window.removeEventListener('keydown', onKey);
  };
  attach();

  return {
    /** advance the spring; returns true while anything is still moving */
    step(dt) {
      if (x === target && v === 0) return false;
      // exact critically-damped update — stable at any dt, no overshoot
      const d = x - target;
      const c = v + omega * d;
      const e = Math.exp(-omega * dt);
      x = target + (d + c * dt) * e;
      v = (v - omega * c * dt) * e;
      if (Math.abs(x - target) < 1e-4 && Math.abs(v) < 1e-3) {
        x = target;
        v = 0;
      }
      return true;
    },
    map,
    get x() {
      return x;
    },
    get target() {
      return target;
    },
    setEnabled(on) {
      enabled = on;
    },
    setLocked(on) {
      locked = on;
      if (on) {
        touch = null;
        clearSnap();
        target = nearestStation(target); // don't park mid-choreography under the panel
        omega = snapOmega;
      }
    },
    /** go to section idx (its first station — for `work`, the first project) */
    toSection(idx) {
      jumpTo(start[clamp(idx, 0, N - 1)]);
    },
    toWorkItem(k) {
      if (workIdx < 0) return;
      jumpTo(start[workIdx] + clamp(k, 0, count - 1) * NAV.WORK_STEP);
    },
    /** the filtered project list changed length — re-lay the track under us */
    setWorkCount(k) {
      k = Math.max(1, k | 0);
      if (k === count) return;
      const at = map(x);
      const to = map(target);
      count = k;
      layout();
      x = unmap(at.P, at.item);
      target = nearestStation(unmap(to.P, to.item));
    },
    destroy: detach,
  };
}

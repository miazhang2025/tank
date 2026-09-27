import { useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { inCategory, isWip } from '../content/projects.js';
import ProjectRail from './ProjectRail.jsx';
import ProjectPanel from './ProjectPanel.jsx';

/**
 * The `work` section's brain.
 *
 * Owns the category filter and pushes the filtered list into the 3D lineup:
 *
 *   scene.setOrbs(list)          one orb per project (built once per catalog)
 *   scene.setOrbOrder(ids)       which orbs are strung on the arc, in order
 *
 * The lineup's position is NOT owned here. Each project is a station on the
 * page's scroll track (see scene/scrollNav.js), so scrolling walks the list
 * and walks straight out of either end; Stage writes the fractional
 * controls.projectP every frame. This component only tells the track how many
 * projects there are, asks it to go to one (rail, orb click), and reads back
 * which one is current for the rail and labels.
 *
 * @param {object}  props.scene
 * @param {{projects: object[], categories: string[]}} props.catalog
 * @param {boolean} props.isActive  the work section is the one being headed to
 */
export default function Work({ scene, catalog, isActive, mobile }) {
  const [category, setCategory] = useState('All');
  const [index, setIndex] = useState(0);
  const [openId, setOpenId] = useState(null); // project whose case study is open
  const labelsRef = useRef(null);

  const projects = catalog.projects;
  const visible = projects.filter((p) => inCategory(p, category));

  // build one orb per project — only when the catalog itself changes, not on
  // every filter change (filtering just re-strings which orbs are on the arc)
  useEffect(() => {
    if (!scene || !scene.setOrbs || !projects.length) return undefined;
    scene.setOrbs(
      'work',
      projects.map((p) => ({
        id: p.id,
        color: p.color,
        model: p.model,
        modelYaw: p.modelYaw,
        modelRoll: p.modelRoll,
        modelScale: p.modelScale,
      })),
    );
    return () => scene.setOrbs('work', []);
  }, [scene, projects]);

  // re-string the arc whenever the filter changes
  useEffect(() => {
    if (!scene || !scene.setOrbOrder) return;
    scene.setOrbOrder('work', visible.map((p) => p.id));
  }, [scene, category, projects]);

  // the track needs one station per visible project; a new filter starts the
  // lineup over at its first project
  const firstRun = useRef(true);
  useEffect(() => {
    if (!scene || !scene.nav) return;
    scene.nav.setWorkCount(visible.length);
    if (firstRun.current) firstRun.current = false;
    else scene.nav.toWorkItem(0);
  }, [scene, category, projects]);

  // follow the scrubbed lineup position — only re-render when the nearest
  // project actually changes
  useEffect(() => {
    if (!scene) return undefined;
    let last = -1;
    const follow = () => {
      const i = Math.round(scene.controls.projectP || 0);
      if (i !== last) {
        last = i;
        setIndex(i);
      }
    };
    gsap.ticker.add(follow);
    follow();
    return () => gsap.ticker.remove(follow);
  }, [scene]);

  const select = useCallback((i) => scene?.nav?.toWorkItem(i), [scene]);

  // Clicking an orb selects it and opens its case study — except for a
  // work-in-progress, which has nothing written yet: it still selects (so you
  // can see it in the lineup) but never opens an empty panel.
  useEffect(() => {
    if (!scene || !scene.setOrbClickHandler) return undefined;
    scene.setOrbClickHandler('work', (id) => {
      const i = visible.findIndex((p) => p.id === id);
      if (i >= 0) select(i);
      const project = visible[i];
      if (project && !isWip(project)) setOpenId(id);
    });
    return () => scene.setOrbClickHandler('work', null);
  }, [scene, visible, select]);

  // While the case study is open the tank hands its input over to it: the page
  // scroll is locked (so the wheel scrolls the panel, not the lineup or the
  // section) and the lineup itself fades back to leave the frame to the reading.
  useEffect(() => {
    if (!scene) return undefined;
    const open = !!openId;
    scene.controls.lineupHidden = open;
    scene.setScrollLock?.(open);
    // the fixed page chrome is outside this component's DOM (and outside the
    // stage's stacking context), so it gets told through the body instead
    document.body.classList.toggle('panel-open', open);
    return () => {
      scene.controls.lineupHidden = false;
      scene.setScrollLock?.(false);
      document.body.classList.remove('panel-open');
    };
  }, [scene, openId]);

  // leaving the section (or changing the filter) closes the case study
  useEffect(() => {
    if (!isActive) setOpenId(null);
  }, [isActive]);
  useEffect(() => {
    setOpenId(null);
  }, [category]);

  // Labels ride their orb's live screen anchor, on the shared GSAP ticker (the
  // same frame that placed the orbs, so they never trail the ball they name).
  useEffect(() => {
    if (!scene || !scene.orbAnchors || !isActive) return undefined;
    const root = labelsRef.current;
    if (!root) return undefined;
    const els = Array.from(root.querySelectorAll('.orb-label'));
    const follow = () => {
      for (const el of els) {
        const a = scene.orbAnchors[el.dataset.id];
        if (!a || !a.visible) {
          el.style.opacity = '0';
          continue;
        }
        // Desktop: to the LEFT of its orb, right-aligned into the gap between
        // the creatures and the lineup (the far right belongs to the rail).
        // Portrait has no such gap — the lineup runs up the middle — so the
        // label goes under the orb instead.
        // (the portrait nudge to the left keeps the widest line of a label clear
        // of the rail, which runs down the right edge at the same height)
        el.style.transform = mobile
          ? `translate(${a.x - 16}px, ${a.y + a.radius + 14}px) translate(-50%, 0)`
          : `translate(${a.x - a.radius - 20}px, ${a.y}px) translate(-100%, -50%)`;
        // the labels ride the orbs' own fade, so the panel opening (which fades
        // the lineup back) takes them with it
        el.style.opacity = String(a.active ? a.alpha : a.alpha * 0.4);
        el.classList.toggle('is-active', !!a.active);
      }
    };
    gsap.ticker.add(follow);
    follow();
    return () => gsap.ticker.remove(follow);
  }, [scene, isActive, visible.length, mobile]);

  // dev hook so headless runs can drive the lineup
  useEffect(() => {
    if (!import.meta.env || !import.meta.env.DEV) return undefined;
    window.__work = { select, setCategory, count: visible.length, index, category };
    return undefined;
  });

  if (!isActive) return null;
  return (
    <>
      <div className="orb-labels" ref={labelsRef} aria-hidden={!isActive}>
        {visible.map((p) => (
          <div className="orb-label" data-id={p.id} key={p.id} style={{ opacity: 0 }}>
            <div className="orb-label-title">{p.title}</div>
            {p.display.length > 0 && (
              <div className="orb-label-tags">{p.display.slice(0, 4).join(' · ')}</div>
            )}
            {p.oneLiner && <div className="orb-label-one">{p.oneLiner}</div>}
          </div>
        ))}
      </div>

      <ProjectRail
        categories={catalog.categories}
        category={category}
        onCategory={setCategory}
        projects={visible}
        index={Math.min(index, Math.max(0, visible.length - 1))}
        onSelect={select}
        hidden={!!openId}
      />

      <ProjectPanel
        project={visible.find((p) => p.id === openId) || null}
        scene={scene}
        onClose={() => setOpenId(null)}
      />
    </>
  );
}

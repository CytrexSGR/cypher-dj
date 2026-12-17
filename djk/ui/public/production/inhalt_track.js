// PRODUCTION (content lane, slice 1, C13): where the lane is drawn and bound.
//   bindeInhalt(ctx)            the binder (production.js BINDER): the C button of an audio track opens ONE lane row directly under the track (layout.js
//                               INHALT_HOEHE); over that row every audio clip of the track gets a canvas that draws its content (public/inhalt/zeichnen.js) and is
//                               bound to the host-neutral surface (public/inhalt/operation.js) through inhalt_adapter.js.
//   bindeInhaltStreifen(ctx, el) the strip of the clip detail (detail.js): the same lane for the selected audio clip, over the width of the detail.
// A clip without content shows one line "No content yet" with an ANALYSE button instead of the lane. The rows themselves (position, height, head) are the
// row table of layout.js; this file only follows it.
import { findeClip } from './draft.js';
import { INHALT_HOEHE, inhaltZeile } from './layout.js';
import { beatZuX, xZuBeat } from './timeline.js';
import { bindeInhaltLane } from '../inhalt/operation.js';
import { baueLane } from '../inhalt/geometrie.js';
import { zeichneLane } from '../inhalt/zeichnen.js';
import { INHALT_TEXT, neuerInhaltAdapter } from './inhalt_adapter.js';

const HOEHE = INHALT_HOEHE - 2;     // the lane inside its row: 1 px air above and below

/** The note under a lane: what to say while the lane itself is not there (loading, nothing found, failed, analysing). '' when the lane shows. */
export function hinweisText(adapter) {
  const z = adapter.zustand();
  if (z.laeuft) return INHALT_TEXT.analysiert;
  if (z.zustand === 'laedt') return INHALT_TEXT.laedt;
  if (z.zustand === 'keiner') return INHALT_TEXT.keiner;
  if (z.zustand === 'fehler') return z.text || 'The content could not be read';
  return '';
}

/** Which keys the note shows: ANALYSE when nothing is analysed and nothing runs, CANCEL as long as an analysis runs. */
export function hinweisKnoepfe(z) {
  return { analyse: z.zustand === 'keiner' && !z.laeuft, abbrechen: !!z.laeuft };
}

/**
 * One clip's lane: a canvas the host places, an optional note element for the states without a lane, and the adapter behind both.
 * `zeichne(ans)`: ans = { breite, von_beat, bis_beat, px_je_beat, hoehe } of the canvas now, or null to hide it; draws only when something changed.
 */
export function neueClipLane(ctx, clipId, canvas, hinweis) {
  let ans = null, schmutzig = true, letzte = '';
  const adapter = neuerInhaltAdapter(ctx, clipId, { ansicht: () => ans });
  const bindung = bindeInhaltLane(canvas, adapter);
  const aus = adapter.abonniere(() => { schmutzig = true; });
  let knopf = null, abbruch = null, textEl = null;
  if (hinweis) {
    textEl = hinweis.ownerDocument.createElement('span');
    knopf = hinweis.ownerDocument.createElement('button');
    knopf.type = 'button'; knopf.textContent = INHALT_TEXT.analyse; knopf.title = INHALT_TEXT.analyse_titel;
    knopf.addEventListener('click', () => { knopf.disabled = true; adapter.analysiere().then(() => { knopf.disabled = false; }); });
    abbruch = hinweis.ownerDocument.createElement('button');
    abbruch.type = 'button'; abbruch.className = 'tb tb-klein'; abbruch.textContent = INHALT_TEXT.abbrechen; abbruch.title = INHALT_TEXT.abbrechen_titel;
    abbruch.addEventListener('click', () => { abbruch.disabled = true; adapter.abbrechen().then(() => { abbruch.disabled = false; }); });
    hinweis.replaceChildren(textEl, knopf, abbruch);
  }
  adapter.projektNeu();
  return {
    adapter,
    zeichne(neu) {
      ans = neu;
      const z = adapter.zustand(), sichtbar = !!neu && z.zustand === 'da' && !z.laeuft;
      const schluessel = JSON.stringify([neu, z, ctx.st.projekt?.taktart]);
      if (!schmutzig && schluessel === letzte) return;
      schmutzig = false; letzte = schluessel;
      canvas.hidden = !sichtbar;
      if (hinweis) {
        const t = neu && !sichtbar ? hinweisText(adapter) : '';
        hinweis.hidden = !t;
        textEl.textContent = t;
        hinweis.classList.toggle('fehler', z.zustand === 'fehler');
        const k = hinweisKnoepfe(z);
        knopf.hidden = !k.analyse; abbruch.hidden = !k.abbrechen;
      }
      if (!sichtbar) return;
      const dpr = globalThis.devicePixelRatio || 1, w = Math.max(1, Math.round(neu.breite)), h = neu.hoehe;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      const g = canvas.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const s = adapter.sicht();
      if (s) zeichneLane(g, baueLane(s), { breite: w, hoehe: h });
    },
    ende() { bindung.beende(); aus(); adapter.ende(); canvas.remove(); hinweis?.remove(); },
  };
}

export function bindeInhalt(ctx) {
  const { st } = ctx;
  const flaeche = ctx.$('flaeche');
  const lanes = new Map();   // clip id -> { lane, spur, canvas, hinweis }

  function entferne(id) { const e = lanes.get(id); if (e) { e.lane.ende(); lanes.delete(id); } }
  function bauen(clip, spur) {
    const d = flaeche.ownerDocument;
    const canvas = d.createElement('canvas'), hinweis = d.createElement('div');
    canvas.className = 'p-inhalt-lane'; hinweis.className = 'p-inhalt-hinweis';
    canvas.setAttribute('aria-label', `Content lane of ${clip.name ?? 'clip'}`);
    flaeche.append(canvas, hinweis);
    const e = { lane: neueClipLane(ctx, clip.id, canvas, hinweis), spur, canvas, hinweis };
    lanes.set(clip.id, e);
    return e;
  }

  // every frame: follow the row table, the view and the clips (cheap when no lane is open)
  ctx.beimBild.push(() => {
    const p = st.projekt;
    if (!p || !st.sichtbar || !st.inhaltOffen?.size) { for (const id of [...lanes.keys()]) entferne(id); return; }
    const tab = ctx.zeilen(), a = st.ansicht, breite = ctx.breite(), jetzt = new Set();
    p.spuren.forEach((spur, i) => {
      const z = spur.art === 'audio' && st.inhaltOffen.has(spur.id) ? inhaltZeile(tab, i) : null;
      if (!z) return;
      for (const clip of spur.clips) {
        if (clip.art !== 'audio') continue;
        jetzt.add(clip.id);
        const e = lanes.get(clip.id) ?? bauen(clip, spur.id);
        const x0 = beatZuX(a, clip.start_beat), x1 = beatZuX(a, clip.start_beat + clip.laenge_beats), links = Math.max(0, x0), rechts = Math.min(x1, breite);
        const ok = rechts - links >= 2;
        for (const el of [e.canvas, e.hinweis]) { el.style.left = `${links}px`; el.style.top = `${z.y + 1}px`; el.style.width = `${Math.max(0, rechts - links)}px`; }
        e.canvas.style.height = `${HOEHE}px`; e.hinweis.style.height = `${HOEHE}px`;
        e.lane.zeichne(ok ? { breite: rechts - links, von_beat: xZuBeat(a, links), bis_beat: xZuBeat(a, rechts), px_je_beat: a.pxProBeat, hoehe: HOEHE } : null);
      }
    });
    for (const id of [...lanes.keys()]) if (!jetzt.has(id)) entferne(id);
  });
  ctx.beimProjekt.push((p, wechsel) => {
    if (wechsel) for (const id of [...lanes.keys()]) entferne(id);
    for (const [id, e] of lanes) { if (p && findeClip(p, id)) e.lane.adapter.projektNeu(); }
  });
  ctx.beimEreignis.push((a, f) => { for (const e of lanes.values()) e.lane.adapter.ereignis(a, f); });
  ctx.inhaltLanes = () => lanes;   // for the browser probe (read only)
}

/** The strip of the clip detail: `zeige(clip)` for the selected audio clip (null hides it). Draws every frame while it is shown. */
export function bindeInhaltStreifen(ctx, behaelter) {
  const d = behaelter.ownerDocument;
  const canvas = d.createElement('canvas'), hinweis = d.createElement('div');
  canvas.className = 'p-inhalt-detail'; canvas.setAttribute('aria-label', 'Content lane of the selected clip');
  hinweis.className = 'p-inhalt-hinweis'; hinweis.style.position = 'static'; hinweis.style.flex = '1';
  behaelter.append(canvas, hinweis);
  let aktuell = null;   // { id, lane }
  function weg() { if (aktuell) { aktuell.lane.ende(); aktuell = null; } behaelter.hidden = true; }
  function zeichne() {
    if (!aktuell) return;
    const f = ctx.st.projekt ? findeClip(ctx.st.projekt, aktuell.id) : null, c = f?.clip;
    const breite = canvas.hidden ? behaelter.clientWidth - 16 : canvas.clientWidth || behaelter.clientWidth - 16;
    if (!c || !(c.laenge_beats > 0) || !(breite > 8)) { aktuell.lane.zeichne(null); return; }
    aktuell.lane.zeichne({ breite, von_beat: c.start_beat, bis_beat: c.start_beat + c.laenge_beats, px_je_beat: breite / c.laenge_beats, hoehe: HOEHE });
  }
  ctx.beimBild.push(() => { if (aktuell && ctx.st.sichtbar) zeichne(); });
  ctx.beimEreignis.push((a, f) => { aktuell?.lane.adapter.ereignis(a, f); });
  ctx.beimProjekt.push(() => { aktuell?.lane.adapter.projektNeu(); });
  return {
    zeige(clip) {
      if (!clip || clip.art !== 'audio') { weg(); return; }
      behaelter.hidden = false;
      if (aktuell?.id === clip.id) return;
      weg(); behaelter.hidden = false;
      aktuell = { id: clip.id, lane: neueClipLane(ctx, clip.id, canvas, hinweis) };
      behaelter.append(canvas, hinweis);   // `ende` of the previous lane removed them
    },
  };
}

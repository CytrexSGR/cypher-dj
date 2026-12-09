// LOWLINE housing (bass machine, one track `M<place>.1`): the head line (name, tempo, bank 1..16, START, STOP, REC, ODUB, UNDO PASS, CHAIN, COPY, CLEAR,
// and the pattern fields direction, length, swing), the sound field k1..k21 drawn from the panel `lowline-stimme` (names, readouts, selectors as selects),
// the step row with its editor (lowline.js) and the strip of the track with the master column. TO DECK and TO STUDIO stay in the frame (gross.js).
// baueLowlineGehaeuse(slot, ctx) -> { zeichne(), schliesse(), gehalten() }; ctx is the face context of gross.js (platz, stand(), projekt(), editMuster(),
// sende, melde, live?(key, value, track), beat(), bpm(), fokus?(id), seite, beiAenderung?()).
// Knobs: while turned `ctx.live('k<n>', position, 1)` lets the sound follow; the cell kit (`regler`) is written once when the gesture ends. A knob of ten
// labels (Mod shape k20, Mod division k21) snaps to the ten stages i/9: the graph itself reads k21 as a continuous number of beats, the housing never
// offers one between two stages. A selector of n options writes its position i/(n-1). Locks: a knob marked `lock` is led by points of the pattern (a lane
// of its own in the cell; the accent switch k25 when a step has an accent), `lock` in its title says so.
import { el } from '../page_state.js';
import { knopf } from '../session/strip.js';
import { steuerungen, parameterVon, vorgabeK, wertText } from '../panel.js';
import { diskretWert, diskretIndex } from '../panel_skala.js';
import { baueKanal, TAKT_FELDER } from './channel.js';
import { baueKetteTaste } from './chain_key.js';
import { baueMusterTasten } from './pattern_key.js';
import { gesteEnde } from './write.js';
import { maschineAnsicht, bearbeitZiel } from './model.js';
import { baueLowlineFace, baueZellenSchreiber, LL_BAHNEN, stufeVon, stufenPos } from './lowline.js';

export const LL_PANEL = 'lowline-stimme';
const taste = (klasse, text, titel) => { const b = el('button', klasse, text); b.setAttribute('type', 'button'); if (titel) b.title = titel; return b; };
const EPS = 1e-6;

const panelHol = new Map();   // panel name -> Promise<{panel, regler} | null>, read once per page load
/** For tests: forget the cached panels. */
export function vergissPanel() { panelHol.clear(); }
function holePanel(name) {
  if (!panelHol.has(name)) panelHol.set(name, (async () => {
    try {
      const r = await fetch(`/graphen/panel?name=${encodeURIComponent(name)}`);
      if (!r.ok) return null;
      const j = await r.json();
      return j?.panel ? { panel: j.panel, regler: j.regler ?? {} } : null;
    } catch { panelHol.delete(name); return null; }   // the page server is gone: ask again at the next open
  })());
  return panelHol.get(name);
}

/** The knob positions of the stage knobs: label count n (> 1) -> snaps to i/(n-1). */
const stufenZahl = (c) => (Array.isArray(c.scale?.labels) && c.scale.labels.length > 1 ? c.scale.labels.length : 0);

export function baueLowlineGehaeuse(slot, ctx) {
  let zu = false, streifenGebaut = false, modus = 'overdub', klangGebaut = false;
  const wurzel = el('div', 'll-gehaeuse');
  const kopf = el('div', 'll-kopf'), kopf1 = el('div', 'll-kopf-reihe'), kopf2 = el('div', 'll-kopf-reihe');
  const titel = el('span', 'll-titel', 'LOWLINE'), tempo = el('span', 'll-tempo', '–');
  const bank = el('div', 'll-bank');
  const startTaste = taste('ll-start', 'START', 'Start the track with the selected pattern');
  const stoppTaste = taste('ll-stopp', 'STOP', 'Stop the track at the grid');
  const recTaste = taste('ll-rec', 'REC', 'Record what you play on the keyboard into the running pattern');
  const modusTaste = taste('ll-modus', 'ODUB', 'Overdub: notes are added to the pattern');
  const undoPass = taste('ll-undo-pass', 'UNDO PASS', 'Take back the newest recorded pass');
  const klang = el('div', 'll-klang'), schritteSlot = el('div', 'll-schritte-slot');
  const unten = el('div', 'll-unten'), streifenSlot = el('div', 'll-streifen'), masterSlot = el('div', 'll-master');
  kopf.append(kopf1, kopf2);
  unten.append(streifenSlot, masterSlot);
  wurzel.append(kopf, klang, schritteSlot, unten);
  slot.append(wurzel);

  const stand = () => ctx.stand();
  const spur0 = () => stand()?.spuren?.[0] ?? null;
  const aufn = () => spur0()?.aufnahme ?? null;
  const modusJetzt = () => aufn()?.modus ?? modus;
  const eigeneSeite = {};   // the pin without ctx.seite
  const pin = () => { const e = ctx.seite ? (ctx.seite.einheiten ??= {}) : eigeneSeite; return (e[1] ??= { gewaehlt: null }); };
  const lauf = () => spur0()?.lauf ?? null;
  const mSlot = () => bearbeitZiel(lauf(), pin().gewaehlt, ctx.editMuster());
  const ansicht = () => maschineAnsicht(stand(), ctx.platz).spuren[0] ?? null;
  const redraw = () => { if (ctx.beiAenderung) ctx.beiAenderung(); else zeichne(); };
  const w = baueZellenSchreiber(ctx, mSlot, redraw);
  const face = baueLowlineFace(schritteSlot, ctx, w);

  // ---------- head line ----------
  const kette = baueKetteTaste({ klasse: 'll-kette', titel: 'Chain: press pattern keys, press again to launch them in turn (Esc clears)',
    sende: (liste) => ctx.sende('/maschine/start', { platz: ctx.platz, kette: liste, spur: 1 }), stand: () => spur0()?.kette ?? null,
    beiAn: () => kopie.escape(), beiAenderung: () => zeichne() });
  const kopie = baueMusterTasten({ klasse: 'll-kopie', beiAn: () => kette.escape(), beiAenderung: () => zeichne(),
    sende: (daten) => ctx.sende('/maschine/muster', { platz: ctx.platz, ...daten, spur: 1, nach_spur: 1 }),
    markiere: (r) => bankTasten?.forEach((b, i) => b.classList.toggle('quelle', r === i + 1)) });
  kopie.kopieren.classList.add('ll-kopie'); kopie.leeren.classList.add('ll-leeren');
  const bankTasten = Array.from({ length: 16 }, (_, i) => {
    const r = i + 1, b = taste('ll-muster', String(r), `Pattern ${r}`);
    b.dataset.muster = String(r);
    b.addEventListener('click', (e) => {
      if (kopie.nimm(r) || kette.nimm(r)) return;
      const startet = !e?.shiftKey && (ansicht()?.muster?.[i]?.zustand ?? 'leer') !== 'leer';
      pin().gewaehlt = startet ? null : r;   // a launch hands the edit target to the play state; shift or an empty key pins
      if (startet) ctx.sende('/maschine/start', { platz: ctx.platz, muster: r, spur: 1 });
      zeichne();
    });
    bank.append(b);
    return b;
  });
  startTaste.addEventListener('click', () => ctx.sende('/maschine/start', { platz: ctx.platz, muster: mSlot(), spur: 1 }));
  stoppTaste.addEventListener('click', () => ctx.sende('/maschine/stopp', { platz: ctx.platz, spur: 1 }));
  recTaste.addEventListener('click', () => {
    if (aufn()) { face.recAus().then(() => ctx.sende('/maschine/aufnahme', { platz: ctx.platz, spur: 1, an: false })); return; }
    ctx.sende('/maschine/aufnahme', { platz: ctx.platz, spur: 1, an: true, modus });
    const id = spur0()?.spur_id;
    if (id) ctx.fokus?.(id);
  });
  modusTaste.addEventListener('click', () => {
    modus = modusJetzt() === 'ersetzen' ? 'overdub' : 'ersetzen';
    if (aufn()) ctx.sende('/maschine/aufnahme', { platz: ctx.platz, spur: 1, an: true, modus });
    zeichne();
  });
  undoPass.addEventListener('click', () => { if (!undoPass.disabled) ctx.sende('/maschine/aufnahme_zurueck', { platz: ctx.platz, spur: 1 }); });
  kopf1.append(titel, tempo, bank);
  kopf2.append(startTaste, stoppTaste, recTaste, modusTaste, undoPass, kette.knoten, kopie.kopieren, kopie.leeren, face.felder);
  wurzel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && (kopie.escape() || kette.escape())) { e.preventDefault?.(); e.stopPropagation?.(); }
  });

  // ---------- sound field ----------
  let flug = 0;   // knob writes in flight: the hand value stays until the write is answered
  const lokalWerte = {}, schmutzig = new Set(), knoepfe = {};   // knoepfe[param] = { c, box, wert, k?, wahl?, schalter? }
  let panelDaten = null;
  const zahl = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const zelleJetzt = () => w.zelle();
  // the value a knob shows: the hand > the value that sounds (stand `werte`) > the cell kit > the panel default
  const reglerWert = (param) => zahl(lokalWerte[param]) ?? zahl(spur0()?.werte?.[param]) ?? zahl(zelleJetzt()?.regler?.[param]);
  function schreibeRegler(param, wert) {
    const alt = zelleJetzt() ?? w.neueZelle();
    schmutzig.delete(param);
    flug++;
    return w.schreibe({ ...alt, regler: { ...(alt.regler ?? {}), [param]: wert } }).then((r) => {
      flug--;
      if (!r?.ok) for (const k of Object.keys(lokalWerte)) delete lokalWerte[k];
      zeichneKlang();   // the hand value is dropped here (not while dirty, held or in flight): the knob shows what sounds again
      return r;
    });
  }
  function beiKnopf(param, v) {
    lokalWerte[param] = v; schmutzig.add(param);
    const e = knoepfe[param];
    if (e) e.wert.textContent = wertText(e.c, param, v, panelDaten?.regler, null);
    ctx.live?.(param, v, 1);
  }
  function baueKlang(daten) {
    panelDaten = daten;
    const { panel } = daten;
    const titelText = new Map((panel.sections ?? []).map((s) => [s.id, s.title ?? s.id]));
    for (const s of panel.sections ?? []) {
      const sek = el('div', 'll-sektion'); sek.dataset.sektion = s.id;
      sek.append(el('span', 'll-sektion-name', String(titelText.get(s.id)).toUpperCase()));
      const reihe = el('div', 'll-sektion-reihe');
      for (const c of steuerungen({ sections: [s] })) {
        const param = parameterVon(c)[0];
        if (!param || !/^k\d+$/.test(param)) continue;
        const box = el('div', `ll-knopf-box ll-${c.type}`); box.dataset.regler = param;
        const name = el('span', 'll-knopf-name', c.label ?? param), wert = el('span', 'll-wert', '');
        const e = { c, box, wert, param };
        if (c.type === 'selector') {
          const n = (c.options ?? []).length;
          const wahl = el('select', 'll-wahl'); wahl.title = c.label ?? param;
          (c.options ?? []).forEach((o, i) => { const op = el('option', '', String(o)); op.setAttribute('value', String(i)); wahl.append(op); });
          wahl.addEventListener('change', () => {
            const i = Number(wahl.value);
            if (!Number.isInteger(i) || i < 0 || i >= n) { zeichneKlang(); return; }
            const v = diskretWert(i, n);
            lokalWerte[param] = v;
            ctx.live?.(param, v, 1);
            schreibeRegler(param, v);
          });
          e.wahl = wahl; box.append(name, wahl);
        } else if (c.type === 'switch') {
          e.schalter = el('span', 'll-schalter', 'OFF');   // the accent switch is led by the steps (k25): a display, not a hand control
          e.schalter.title = 'Set per step with ACCENT (the step row); this shows what the pattern leads';
          box.append(name, e.schalter);
        } else if (c.type === 'knob') {
          const n = stufenZahl(c);
          const neutral = n ? stufenPos(stufeVon(vorgabeK(c), n), n) : vorgabeK(c);
          const k = knopf(reglerWert(param) ?? vorgabeK(c), (v) => beiKnopf(param, v), { klasse: 'knopf ll-knopf', label: c.label ?? param,
            titel: c.label ?? param, min: 0, max: 1, neutral, rund: n ? 1e9 : 1000, schritt: n ? 1 / (n - 1) : 0.02,
            vonX: n ? (x) => stufenPos(stufeVon(x, n), n) : undefined });
          gesteEnde(k.knoten, () => { if (schmutzig.has(param)) schreibeRegler(param, lokalWerte[param]); });
          // the knob itself already ran beiKnopf(neutral) (strip.js dblclick: lokalWerte, ctx.live); this writes the cell
          k.knoten.addEventListener('dblclick', () => schreibeRegler(param, neutral));
          e.k = k; box.append(k.knoten, name, wert);
        } else continue;
        knoepfe[param] = e;
        reihe.append(box);
      }
      sek.append(reihe);
      klang.append(sek);
    }
    klangGebaut = true;
  }
  // a knob is locked when the cell leads it: a lane of its own with points (the accent switch: a step with an accent)
  function sperrenVon(param) {
    const nr = Number(param.slice(1)), z = zelleJetzt();
    const lane = (z?.huellkurven ?? []).find((h) => h.ziel === `geraet.k${nr}`);
    if (!lane?.punkte?.length) return 0;
    const b = LL_BAHNEN.find((x) => x.k === nr);
    if (!b) return lane.punkte.length;
    const neutral = (b.neutral - b.lo) / (b.hi - b.lo);
    return lane.punkte.filter((q) => Math.abs(q.wert - neutral) > EPS).length;
  }
  function zeichneKlang() {
    if (!klangGebaut) return;
    for (const [param, e] of Object.entries(knoepfe)) {
      if (flug === 0 && !schmutzig.has(param) && !e.k?.gegriffen()) delete lokalWerte[param];
      const { c } = e, v = reglerWert(param) ?? vorgabeK(c);
      const sp = sperrenVon(param);
      e.box.classList.toggle('lock', sp > 0);
      e.box.title = sp > 0 ? `${c.label ?? param}: lock, the pattern leads this knob on ${sp} step${sp === 1 ? '' : 's'}` : (c.label ?? param);
      if (e.wahl) { const i = String(diskretIndex(v, (c.options ?? []).length)); if (e.wahl.value !== i) e.wahl.value = i; }
      else if (e.schalter) { const an = sp > 0; e.schalter.textContent = an ? 'ON' : 'OFF'; e.schalter.classList.toggle('an', an); }
      else {
        if (!e.k.gegriffen()) e.k.setze(v);
        e.wert.textContent = wertText(c, param, v, panelDaten?.regler, null);
      }
    }
  }
  holePanel(LL_PANEL).then((d) => { if (zu || !d || klangGebaut) return; baueKlang(d); zeichneKlang(); });

  // ---------- strip and master ----------
  const master = baueKanal(masterSlot, { sende: ctx.sende, platz: ctx.platz, ziel: 'master', melde: ctx.melde, stand: () => stand()?.kanal?.master ?? null });
  const streifen = baueKanal(streifenSlot, { sende: ctx.sende, platz: ctx.platz, ziel: 1, felder: TAKT_FELDER, kopf: 'BASS', melde: ctx.melde,
    stand: () => stand()?.kanal?.['1'] ?? null });
  streifenGebaut = true;

  function zeichne() {
    if (zu) return;
    w.abgleich();
    const bpm = ctx.bpm?.();
    tempo.textContent = Number.isFinite(bpm) ? `${Math.round(bpm * 10) / 10} BPM` : '–';
    const a = aufn(), scharf = a !== null;
    recTaste.classList.toggle('an', scharf); recTaste.setAttribute('aria-pressed', String(scharf));
    modusTaste.textContent = modusJetzt() === 'ersetzen' ? 'REPL' : 'ODUB';
    modusTaste.title = modusJetzt() === 'ersetzen' ? 'Replace: the first pass clears the pattern, then notes are added'
      : 'Overdub: notes are added to the pattern';
    undoPass.disabled = !(a?.schritte > 0);
    const ans = ansicht(), be = mSlot(), l = lauf();
    bankTasten.forEach((b, i) => {
      const m = ans?.muster?.[i], wartetAuf = m?.zustand === 'spielt' && l?.aendert === true;
      b.className = `ll-muster ${m?.zustand ?? 'leer'}${i + 1 === be ? ' bearbeitet' : ''}${wartetAuf ? ' aendert' : ''}`;
      b.title = wartetAuf ? 'Your edit sounds from the next pass' : `Pattern ${i + 1}`;
      b.setAttribute('aria-pressed', String(m?.zustand === 'spielt'));
      if (m?.farbe) b.style.setProperty('--ma-farbe', m.farbe);
    });
    startTaste.disabled = (ans?.muster?.[be - 1]?.zustand ?? 'leer') === 'leer';
    kette.zeichne(); kopie.zeichne();
    zeichneKlang();
    face.zeichne();
    if (streifenGebaut) { streifen.zeichne(stand()?.kanal?.['1'] ?? null); master.zeichne(stand()?.kanal?.master ?? null); }
  }
  function schliesse() {
    if (zu) return;
    zu = true;
    face.schliesse(); streifen.schliesse(); master.schliesse();
    wurzel.remove();
  }
  return { zeichne, schliesse, gehalten: () => false };
}

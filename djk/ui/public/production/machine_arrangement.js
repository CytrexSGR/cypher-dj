// PRODUCTION: MACHINE TO ARRANGEMENT dialog (plan 2026-12-03-maschine-s6-produktion, P4).
// Sources come from GET /proj/maschinen; the dialog builds a chain of pattern numbers (16 bank keys or typed numbers, 1..64 entries) or picks a run
// of the launch history of a live place; POST /proj/maschine_arrangement writes the sequence into the open project as one undo step.
// A chain entry cannot use fill (fill comes only from a recorded run). Pure parts first (tested without a browser), then the binding.
// SKETCH is the second key: the same panel with a box, a form and a length; the server lays the box out as a whole track (project/machine_sketch.ts).
import { beatsProTakt, rasten } from './timeline.js';

export const KETTE_MAX = 64;
export const MUSTER_MAX = 16;
export const GRUPPEN_PRAEFIXE = ['RB-338 ', 'TAKT-16 '];

// reasons of the machine-to-arrangement routes (the page text; merged into FEHLER_TEXT by production.js)
export const MASCHINE_ARRANGEMENT_FEHLER = {
  kein_produktionsprojekt: 'The open project is the live container: open a production project or a workbench module as the target',
  verlauf_leer: 'The machine has no recorded launches yet: launch some patterns first',
  arrangement_leer: 'Nothing in the sequence sounds: no track has a note in any window',
};

// "1 1 2 16" (blanks or commas) -> {kette} | {fehler}
export function ketteParsen(text) {
  const teile = String(text ?? '').split(/[\s,]+/).filter((x) => x !== '');
  if (teile.length === 0) return { fehler: 'The chain is empty: press pattern keys or type numbers' };
  if (teile.length > KETTE_MAX) return { fehler: `A chain holds at most ${KETTE_MAX} entries (${teile.length} given)` };
  const kette = [];
  for (const t of teile) {
    if (!/^\d+$/.test(t)) return { fehler: `"${t}" is not a pattern number` };
    const n = Number(t);
    if (n < 1 || n > MUSTER_MAX) return { fehler: `Pattern ${n} does not exist: use 1 to ${MUSTER_MAX}` };
    kette.push(n);
  }
  return { kette };
}
export const ketteText = (kette) => kette.join(' ');

// one bank key appended to the line text; refused at 64 entries
export function tasteAnhaengen(text, n) {
  const p = ketteParsen(text);
  const alt = p.kette ?? [];
  if (alt.length >= KETTE_MAX) return { text, fehler: `A chain holds at most ${KETTE_MAX} entries` };
  return { text: ketteText([...alt, n]) };
}

// the 16 bank keys of a source: `leer` = a slot without any cell (dimmed, still pressable: it plays silence)
export const bankTasten = (muster) => Array.from({ length: MUSTER_MAX }, (_, i) => ({ nr: i + 1, leer: !(muster ?? []).includes(i + 1) }));

// run labels, newest first as the server lists them: "Run 2: 3 launches, 8 bars, 00:12.0 after the start" -> label of a run
const rund = (x) => Math.round(x * 10) / 10;
export function laufLaenge(lauf, beatsTakt = 4) {
  if (typeof lauf?.stopp_beat !== 'number') return null;   // open run: the length is not known yet
  return Math.max(0, lauf.stopp_beat - lauf.start_beat) / beatsTakt;
}
export function laufTexte(laeufe, beatsTakt = 4) {
  return (laeufe ?? []).map((l) => {
    const takte = laufLaenge(l, beatsTakt);
    const n = l.eintraege?.length ?? 0;
    const fill = (l.fill?.length ?? 0) > 0 ? ', fill' : '';
    const wo = `beat ${rund(l.start_beat)}`;
    const laenge = takte === null ? 'still running' : `${rund(takte)} bar${rund(takte) === 1 ? '' : 's'}`;
    return { nr: l.nr, text: `Run ${l.nr}: ${n} launch${n === 1 ? '' : 'es'}, ${laenge}${fill}, from ${wo}` };
  });
}

// the playhead snapped to the bar (the start marker when no playhead is known)
export function positionVorgabe(kopfBeat, start, taktart) {
  const b = typeof kopfBeat === 'number' ? kopfBeat : (typeof start === 'number' ? start : 0);
  return Math.max(0, rasten(b, beatsProTakt(taktart)));
}
export function positionParsen(text) {
  const t = String(text ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(t)) return { fehler: 'The position is a beat number >= 0' };
  return { beat: Number(t) };
}

// groups made by an earlier insert (name prefix of the type word)
export const einfuegeGruppen = (projekt) => (projekt?.gruppen ?? []).filter((g) => typeof g.name === 'string' && GRUPPEN_PRAEFIXE.some((p) => g.name.startsWith(p)));

// the request body: exactly one of kette / lauf / form, `quelle` as the server names it. A sketch names no start and no group: the server starts it at
// bar 1 of an empty song, else behind what the song holds, always in a new group
export function arrangementKoerper({ rev, quelle, modus, kette, lauf, abBeat, gruppeId, form, minutes }) {
  const q = quelle.art === 'live' ? { art: 'live', platz: quelle.platz } : { art: 'modul', slug: quelle.slug };
  if (modus === 'sketch') return { rev, quelle: q, form, minutes };
  const k = { rev, quelle: q, ab_beat: abBeat };
  if (modus === 'lauf') k.lauf = lauf; else k.kette = kette;
  if (gruppeId) k.gruppe_id = gruppeId;
  return k;
}

// the report as one line plus the hints (silent tracks, RB kit knobs, live turns)
export function berichtZeilen(b) {
  if (!b) return { zeile: 'Machine written to the arrangement (one undo step)', hinweise: [] };
  const spuren = b.spuren ?? [];
  if (b.form) {
    const zeile = `Sketch "${b.form_name}" in group "${b.gruppe_name}": ${b.bars} bars, ${spuren.length} track${spuren.length === 1 ? '' : 's'} (one undo step)`;
    const teile = [(b.sections ?? []).map((s) => `${s.name} ${s.bars}`).join(', '), ...(b.moves?.length ? [`Moves: ${b.moves.join(', ')}`] : []),
      ...(b.stumm?.length ? [`Silent tracks not created: ${b.stumm.join(', ')}`] : []), ...(b.hinweise ?? [])];
    return { zeile, hinweise: teile.filter((x) => x !== '') };
  }
  const clips = spuren.reduce((x, s) => x + s.clips, 0);
  const verbunden = spuren.reduce((x, s) => x + s.verbunde, 0);
  const takte = rund(b.beats);
  const zeile = `Group "${b.gruppe_name}": ${spuren.length} track${spuren.length === 1 ? '' : 's'}, ${clips} clip${clips === 1 ? '' : 's'}`
    + `${verbunden > 0 ? ` (${verbunden} linked)` : ''}, ${takte} beats (one undo step)`;
  const hinweise = [...(b.stumm?.length ? [`Silent tracks not created: ${b.stumm.join(', ')}`] : []), ...(b.hinweise ?? [])];
  return { zeile, hinweise };
}

// the machine type as the page says it (the server's `typ` is the stored name)
const TYPE_TEXT = { rb338: 'RB-338', takt16: 'TAKT-16', lowline: 'LOWLINE', rawline: 'RAWLINE', frei: 'free box' };
export const quellenText = (q) => `${q.art === 'live' ? q.name : `Module ${q.name}`} (${TYPE_TEXT[q.typ] ?? q.typ})`;

export function bindeMaschineArrangement(ctx) {
  const { st, $ } = ctx;
  // the opener sits with the add-track buttons in the corner, not in the transport bar: a wider transport bar wraps and moves the lanes
  const knopf = document.createElement('button');
  knopf.dataset.p = 'ma-oeffnen'; knopf.textContent = '+ MACHINE'; knopf.disabled = true;
  knopf.title = 'Machine to arrangement: write a groove machine sequence (a chain of patterns or a recorded run) into this project as instrument tracks';
  $('neu-kit').after(knopf);
  const skizze = document.createElement('button');
  skizze.dataset.p = 'ma-sketch'; skizze.textContent = 'SKETCH'; skizze.disabled = true;
  skizze.title = 'Sketch a track: a groove box is laid out as intro, groove, build, drop, break, second drop and outro. One undo takes it back';
  knopf.after(skizze);
  const feld = document.createElement('section');
  feld.className = 'p-ma'; feld.hidden = true; feld.dataset.p = 'ma-dialog'; feld.setAttribute('aria-label', 'Machine to arrangement');
  $('verlauf-liste').before(feld);

  let lauf = false, quellen = [], wahl = 0, modus = 'kette', laeufe = [];
  let formen = [], minuten = [], form = null, dauer = 6;   // sketch: form = null takes the one that suits the box
  let fehlerZeile = null;   // the message line of the page lies behind the dialog: a refusal stands in the dialog too
  const nein = (text) => { if (fehlerZeile) fehlerZeile.textContent = text; ctx.melde(text, true); };
  const sperre = () => { knopf.disabled = skizze.disabled = !st.projekt || lauf; };
  ctx.beimProjekt.push(() => sperre());

  const el = (tag, p, text) => { const e = document.createElement(tag); if (p) e.dataset.p = p; if (text !== undefined) e.textContent = text; return e; };
  const schliesse = () => { feld.hidden = true; feld.replaceChildren(); };

  async function ladeLaeufe(q) {
    laeufe = [];
    if (q.art !== 'live') return;
    const r = await ctx.holeGet(`/maschine/verlauf?platz=${q.platz}`);
    if (r.status === 200) laeufe = r.j?.laeufe ?? [];
  }

  async function oeffne(sketch) {
    if (knopf.disabled) return;
    const r = await ctx.holeGet('/proj/maschinen');
    if (r.status !== 200) { ctx.melde(ctx.fehlerText(r), true); return; }
    quellen = r.j?.quellen ?? [];
    if (quellen.length === 0) { ctx.melde('No groove machine found: build one on a deck place or in a studio module first', true); return; }
    formen = r.j?.forms ?? []; minuten = r.j?.minutes ?? [];
    wahl = 0; modus = sketch ? 'sketch' : 'kette'; form = null;
    if (!sketch) await ladeLaeufe(quellen[0]);
    zeige();
  }

  function zeige() {
    const q = quellen[wahl], sketch = modus === 'sketch';
    const kopf = el('div', 'ma-kopf', sketch ? 'SKETCH A TRACK FROM A BOX' : 'MACHINE TO ARRANGEMENT');
    const quelleSel = el('select', 'ma-quelle'); quelleSel.setAttribute('aria-label', 'Machine');
    quellen.forEach((x, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = quellenText(x); o.selected = i === wahl; quelleSel.append(o); });
    quelleSel.addEventListener('change', async () => {
      wahl = Number(quelleSel.value);
      if (modus !== 'sketch') { if (quellen[wahl].art !== 'live') modus = 'kette'; await ladeLaeufe(quellen[wahl]); }
      zeige();
    });
    if (sketch) { zeigeSketch(q, kopf, quelleSel); return; }

    const modi = el('div', 'ma-modi');
    for (const [m, t] of [['kette', 'CHAIN'], ['lauf', 'HISTORY']]) {
      const b = el('button', `ma-modus-${m}`, t); b.setAttribute('aria-pressed', String(modus === m));
      b.disabled = m === 'lauf' && q.art !== 'live';
      b.addEventListener('click', () => { modus = m; zeige(); });
      modi.append(b);
    }

    const koerper = el('div', 'ma-koerper');
    let kettenFeld = null, laufSel = null;
    if (modus === 'kette') {
      kettenFeld = el('input', 'ma-kette'); kettenFeld.placeholder = 'Pattern numbers, e.g. 1 1 2 16'; kettenFeld.setAttribute('aria-label', 'Chain');
      const bank = el('div', 'ma-bank');
      for (const t of bankTasten(q.muster)) {
        const b = el('button', `ma-taste-${t.nr}`, String(t.nr)); b.classList.toggle('leer', t.leer);
        b.title = t.leer ? `Pattern ${t.nr} is empty: it plays silence` : `Append pattern ${t.nr}`;
        b.addEventListener('click', () => { const r = tasteAnhaengen(kettenFeld.value, t.nr); kettenFeld.value = r.text; fehlerZeile.textContent = ''; if (r.fehler) nein(r.fehler); });
        bank.append(b);
      }
      const zurueck = el('button', 'ma-loeschen', 'CLEAR'); zurueck.addEventListener('click', () => { kettenFeld.value = ''; });
      koerper.append(bank, kettenFeld, zurueck);
    } else {
      laufSel = el('select', 'ma-lauf'); laufSel.setAttribute('aria-label', 'Run');
      const texte = laufTexte(laeufe, beatsProTakt(st.projekt?.taktart));
      for (const t of texte) { const o = document.createElement('option'); o.value = String(t.nr); o.textContent = t.text; laufSel.append(o); }
      if (texte.length === 0) { const o = document.createElement('option'); o.textContent = 'No recorded runs yet'; o.disabled = true; laufSel.append(o); }
      koerper.append(laufSel);
    }

    const pos = el('input', 'ma-pos'); pos.value = String(positionVorgabe(st.kopfBeat, st.start, st.projekt?.taktart));
    pos.setAttribute('aria-label', 'Position in beats'); pos.title = 'Start position in beats (the playhead snapped to the bar)';
    const gr = einfuegeGruppen(st.projekt);
    const grSel = el('select', 'ma-gruppe'); grSel.setAttribute('aria-label', 'Into group');
    const neu = document.createElement('option'); neu.value = ''; neu.textContent = 'New group'; grSel.append(neu);
    for (const g of gr) { const o = document.createElement('option'); o.value = g.id; o.textContent = `Into ${g.name}`; grSel.append(o); }
    grSel.hidden = gr.length === 0;
    fehlerZeile = el('p', 'ma-fehler'); fehlerZeile.setAttribute('role', 'alert');
    const los = el('button', 'ma-los', 'WRITE'); const weg = el('button', 'ma-weg', 'CANCEL');
    weg.addEventListener('click', schliesse);
    los.addEventListener('click', () => starte({ q, kettenFeld, laufSel, pos, grSel, los }));
    feld.replaceChildren(kopf, quelleSel, modi, koerper, el('label', null, 'Position (beat)'), pos, grSel, fehlerZeile, los, weg);
    feld.hidden = false;
  }

  // the box, the form (the one that suits the box stands ready) and the length; no position and no group: a sketch never lands on what is there
  function zeigeSketch(q, kopf, quelleSel) {
    const formSel = el('select', 'ma-form'); formSel.setAttribute('aria-label', 'Form');
    const gilt = form ?? q.form ?? formen[0]?.id;
    for (const f of formen) { const o = document.createElement('option'); o.value = f.id; o.textContent = f.name; o.selected = f.id === gilt; formSel.append(o); }
    formSel.value = gilt ?? '';
    formSel.addEventListener('change', () => { form = formSel.value; });
    const laengen = el('div', 'ma-modi');
    for (const m of minuten) {
      const b = el('button', `ma-min-${m}`, `${m} MIN`); b.setAttribute('aria-pressed', String(dauer === m));
      b.addEventListener('click', () => { dauer = m; zeige(); });
      laengen.append(b);
    }
    fehlerZeile = el('p', 'ma-fehler'); fehlerZeile.setAttribute('role', 'alert');
    const los = el('button', 'ma-los', 'WRITE'); const weg = el('button', 'ma-weg', 'CANCEL');
    weg.addEventListener('click', schliesse);
    los.addEventListener('click', () => schreibe({ quelle: q, modus: 'sketch', form: formSel.value, minutes: dauer }, los));
    feld.replaceChildren(kopf, quelleSel, formSel, laengen, fehlerZeile, los, weg);
    feld.hidden = false;
  }

  async function starte({ q, kettenFeld, laufSel, pos, grSel, los }) {
    if (lauf) return;
    const ab = positionParsen(pos.value);
    fehlerZeile.textContent = '';
    if (ab.fehler) { nein(ab.fehler); return; }
    let kette, nr;
    if (modus === 'kette') {
      const p = ketteParsen(kettenFeld.value);
      if (p.fehler) { nein(p.fehler); return; }
      kette = p.kette;
    } else {
      nr = Number(laufSel.value);
      if (!Number.isInteger(nr) || nr < 1) { nein(MASCHINE_ARRANGEMENT_FEHLER.verlauf_leer); return; }
    }
    await schreibe({ quelle: q, modus, kette, lauf: nr, abBeat: ab.beat, gruppeId: grSel.value }, los);
  }

  async function schreibe(wunsch, los) {
    if (lauf) return;
    fehlerZeile.textContent = '';
    lauf = true; los.disabled = true; sperre(); ctx.melde(wunsch.modus === 'sketch' ? 'Sketching the track…' : 'Writing the sequence…');
    try {
      await ctx.schreiber.leerWarten();
      const slug = st.slug, rev = st.projekt?.rev;
      const r = await ctx.holeJson('/proj/maschine_arrangement', arrangementKoerper({ ...wunsch, rev }));
      if (r.status !== 200) { nein(ctx.fehlerText(r)); if (r.status === 409 && r.j?.fehler === 'rev_veraltet') ctx.ladeAktuell(); return; }
      schliesse();
      if (st.slug === slug) ctx.ladeAktuell();
      const b = berichtZeilen(r.j?.bericht);
      ctx.melde([b.zeile, ...b.hinweise].join('. '));
    } finally { lauf = false; sperre(); }
  }

  knopf.addEventListener('click', () => oeffne(false));
  skizze.addEventListener('click', () => oeffne(true));
}

// The tracks of a free box by hand: + TRACK, SWAP (the notes stay) and REMOVE under the track column, and in an empty box the starting sets. The
// instrument comes from the picker the whole page uses (instrument_choice.js): the instruments by group, the RB-338, the factory breaks (each comes
// cut into its slices) and the factory sounds. All writes are POST /maschine/spur and /maschine/satz; a refusal (16 tracks in a box, the graph
// tracks of the studio used up) stays readable under the keys until the next change works. After a change UNDO takes it back, then REDO brings it
// again, while nothing else changed the project; after REMOVE that holds also when other things changed since (the track is asked for by its own
// removal). In an empty box that key stands beside + TRACK. A new track is selected as soon as the stand holds it.
// baueFreiSpuren({ platz, sende, stand(), spur(), waehle(nr), graphVon(nr), holen?, oeffneWahl? }) -> { fuss, leer, zeichne(), schliesse() }
import { el } from '../page_state.js';
import { wahlQuellen } from '../seq_field.js';
import { oeffneInstrumentWahl, schliesseInstrumentWahl } from '../instrument_choice.js';

const taste = (klasse, text, titel) => { const b = el('button', klasse, text); b.setAttribute('type', 'button'); if (titel) b.title = titel; return b; };
// The rows of the factory breaks as GET /maschine/kits answers them: name, the tempo the break was made for and how it feels; the genre is found
// by the search. A break track plays one slice per step, so it follows the studio tempo by itself.
const breakRows = (breaks) => (breaks ?? []).map((b) => ({ name: b.factory, text: [b.label, `${b.bpm} BPM`, b.feel].filter(Boolean).join(' · '),
  tags: ['break', b.genre], factory: b.factory, slices: b.slices }));

export function baueFreiSpuren(opt) {
  const holen = opt.holen ?? ((pfad) => fetch(pfad));
  const oeffne = opt.oeffneWahl ?? oeffneInstrumentWahl;
  // zurueck: what the key takes back or brings again {weg, rev}; wunsch: the new track that waits for the stand
  let zu = false, zurueck = null, wunsch = null, saetzeGeholt = false;
  const fuss = el('div', 'tg-spuren-fuss');
  const neu = taste('tb tb-klein tg-spur-neu', '+ TRACK', 'Add a track and pick its instrument');
  const tausch = taste('tb tb-klein tg-spur-tausch', 'SWAP', 'Another instrument for the selected track; its notes stay');
  const weg = taste('tb tb-klein tg-spur-weg tb-gefahr', 'REMOVE', 'Remove the selected track (UNDO brings it back)');
  const UNDO = { wort: 'UNDO', titel: 'Take back the last change of the tracks', nach: '/proj/redo' };
  const REDO = { wort: 'REDO', titel: 'Bring the change back', nach: '/proj/undo' };
  const undo = taste('tb tb-klein tg-spur-undo', UNDO.wort, UNDO.titel);
  const meldung = el('p', 'tg-spur-meldung', '');
  undo.hidden = true; meldung.hidden = true;
  fuss.append(neu, tausch, weg, undo, meldung);

  const leer = el('div', 'tg-leer');
  const saetze = el('div', 'tg-leer-saetze');
  const leerNeu = taste('tb tg-spur-neu', '+ TRACK', 'Add a track and pick its instrument');
  const leerMeldung = el('p', 'tg-spur-meldung', '');
  leerMeldung.hidden = true;
  leer.append(el('h3', 'tg-leer-kopf', 'FREE BOX'), el('p', 'tg-leer-text', 'Start with something that sounds, or add a track and pick its instrument.'),
    saetze, leerNeu, leerMeldung);

  const zeigeMeldung = (text) => {
    for (const p of [meldung, leerMeldung]) { p.textContent = text; p.hidden = !text; }
  };
  const zeigeTaste = (art) => { undo.textContent = art.wort; undo.title = art.titel; undo.hidden = zurueck === null; };
  const biete = (weg, rev) => {
    zurueck = rev === null ? null : { weg, rev };
    zeigeTaste(weg === '/proj/redo' ? REDO : UNDO);
  };
  // REMOVE is taken back by its own route, not by the undo of the project: it works whatever changed since. {rev} brings the track of that removal
  // back (UNDO), {id} removes it again (REDO).
  const bieteSpur = (angebot) => { zurueck = angebot; zeigeTaste(angebot.rev === undefined ? REDO : UNDO); };
  function entferne(nr) {
    const spuren = opt.stand()?.spuren ?? [], id = spuren[nr - 1]?.spur_id, bleiben = spuren.length - 1;
    return sende('/maschine/spur', { aktion: 'weg', spur: nr }, (j) => {
      if (id && j?.rev != null) bieteSpur({ id, rev: j.rev });
      opt.waehle(Math.max(1, Math.min(nr, bleiben)));
    });
  }
  function spurZurueck(angebot) {
    if (angebot.rev === undefined) {
      const nr = (opt.stand()?.spuren ?? []).findIndex((s) => s.spur_id === angebot.id) + 1;
      if (nr) entferne(nr);
      else zeigeMeldung('That track is gone already.');
      return;
    }
    Promise.resolve(opt.sende('/maschine/spur', { platz: opt.platz, aktion: 'zurueck', rev: angebot.rev })).then((r) => {
      if (zu) return;
      if (!r?.ok) { bieteSpur(angebot); zeigeMeldung(r?.j?.text ?? ''); return; }   // stays offered: a full box can be made room in
      zeigeMeldung('');
      bieteSpur({ id: angebot.id });
      if (r.j?.spur) opt.waehle(r.j.spur);
    });
  }
  /** One write; `danach(j)` after it worked. */
  function sende(pfad, daten, danach) {
    return Promise.resolve(opt.sende(pfad, { platz: opt.platz, ...daten })).then((r) => {
      if (zu) return r;
      if (!r?.ok) { zeigeMeldung(r?.j?.text ?? ''); return r; }
      biete('/proj/undo', r.j?.rev ?? null);
      zeigeMeldung(r.j?.left_out?.length ? `Left out, the studio has no free unit for it: ${r.j.left_out.join(', ')}` : '');
      danach?.(r.j);
      return r;
    });
  }
  undo.addEventListener('click', () => {
    if (!zurueck) return;
    const angebot = zurueck, { weg, rev } = angebot;
    biete('/proj/undo', null);
    if (!weg) { spurZurueck(angebot); return; }
    Promise.resolve(opt.sende(weg, { rev })).then((r) => {
      if (!zu && r?.ok) biete((weg === '/proj/redo' ? REDO : UNDO).nach, r.j?.rev ?? null);
    });
  });

  const lies = async (pfad) => {
    try { const r = await holen(pfad); return r.ok ? await r.json() : null; } catch { return null; }
  };
  // the picker: instruments by group (kits cannot play machine cells), the RB-338, the breaks and the factory sounds
  async function waehle(knopf, behalte, beiWahl) {
    const [g, k] = await Promise.all([lies('/graphen'), lies('/maschine/kits')]);
    if (zu) return;
    const { eintraege, zusatz } = wahlQuellen(g?.graphen ?? [], [], behalte);
    // the picker writes `text ?? name` into a row: a sound carries its name only
    const klaenge = (k?.kits ?? []).flatMap((kit) => (kit.sounds ?? []).map((s) => ({ name: `${kit.name}: ${s.name}`,
      factory: `${kit.slug}/${String(s.role).replace('_', '-')}.flac` })));
    const breaks = breakRows(k?.breaks);
    const r = knopf.getBoundingClientRect?.() ?? { left: 0, bottom: 0 };
    oeffne({ eintraege, zusatz: [...zusatz, ...(breaks.length ? [{ id: 'breaks', name: 'Breaks', eintraege: breaks }] : []),
      { id: 'sample', name: 'Sample', eintraege: klaenge }], behalte, x: r.left, y: r.bottom,
      beiWahl: (e) => {
        if (e.factory) beiWahl({ factory: e.factory, ...(e.slices ? { slices: e.slices } : {}) });
        else beiWahl({ geraet: e.geraet?.name === 'bk' ? `bk:${e.geraet.graph}` : 'rb338' });
      } });
  }
  const fuegeHinzu = (knopf) => waehle(knopf, undefined, (wahl) => sende('/maschine/spur', { aktion: 'neu', ...wahl }, (j) => { wunsch = j.spur; zeichne(); }));
  neu.addEventListener('click', () => fuegeHinzu(neu));
  leerNeu.addEventListener('click', () => fuegeHinzu(leerNeu));
  tausch.addEventListener('click', () => {
    const nr = opt.spur();
    waehle(tausch, opt.graphVon(nr) ?? undefined, (wahl) => sende('/maschine/spur', { aktion: 'tauschen', spur: nr, ...wahl }));
  });
  weg.addEventListener('click', () => entferne(opt.spur()));

  async function holeSaetze() {
    saetzeGeholt = true;
    const j = await lies('/maschine/saetze');
    if (zu) return;
    if (!j?.sets) { saetzeGeholt = false; return; }
    saetze.replaceChildren(...j.sets.map((s) => {
      const b = taste('tb tg-satz', '', s.text);
      b.dataset.satz = s.id;
      b.append(el('span', 'tg-satz-name', s.name), el('span', 'tg-satz-text', s.text));
      b.addEventListener('click', () => sende('/maschine/satz', { satz: s.id }, () => opt.waehle(1)));
      return b;
    }));
  }

  function zeichne() {
    if (zu) return;
    const spuren = opt.stand()?.spuren ?? [];
    if (spuren.length === 0 && !saetzeGeholt) holeSaetze();
    tausch.hidden = weg.hidden = spuren.length === 0;
    neu.hidden = spuren.length === 0;   // the empty box has its own + TRACK
    fuss.classList.toggle('leer', spuren.length === 0);
    // the column is not shown in an empty box: UNDO / REDO stands beside its + TRACK then
    const ort = spuren.length === 0 ? leer : fuss;
    if (undo.parentElement !== ort) { undo.remove(); ort.insertBefore(undo, ort === leer ? leerMeldung : meldung); }
    // a track that was just added: selected once the stand holds it (the housing is drawing now, so after this pass)
    if (wunsch !== null && spuren.length >= wunsch) {
      const nr = wunsch; wunsch = null;
      queueMicrotask(() => { if (!zu) opt.waehle(nr); });
    }
  }
  return { fuss, leer, zeichne, schliesse() { zu = true; schliesseInstrumentWahl(); fuss.remove(); leer.remove(); } };
}

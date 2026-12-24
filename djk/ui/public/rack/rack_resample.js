// Resample onto a pad (POST /rack/resample, areas/rack/resample.ts): the source (the master or the strip of a place), 1, 2 or 4 bars and one button that names its
// target (rack_store.js resampleZiel: the picked pad or empty cell, without a pick the first free cell), under the waveform of the pad in the large view. The take starts on the next bar line and the request answers when it is on the pad, so the row says what it is doing meanwhile.
import { el } from '../page_state.js';
import { chipGruppe } from '../bedien/chip.js';
import { pultContainerPfad, pultPlaceIds, pultPlaceKinds } from '../pult.js';
import { rackApi } from './rack_api.js';
import { padText, teilVonNote } from './rack_model.js';

/** The sources, derived from the generated contract: the master, then every place strip (DECK A ...). */
export const RESAMPLE_QUELLEN = [{ wert: 'master', text: 'MASTER' }, ...pultContainerPfad.map((p, i) => ({ wert: p, text: `${pultPlaceKinds[i].toUpperCase()} ${pultPlaceIds[i]}` }))];
const TAKTE = [1, 2, 4];
const takteText = (n) => `${n} bar${n === 1 ? '' : 's'}`;
// the recorder starts on the next multiple of the take length, so 2 and 4 bars wait for their block, not for the next bar
const startText = (n) => (n === 1 ? 'from the next bar line' : `from the next ${n}-bar block`);
const gross = (t) => t.charAt(0).toUpperCase() + t.slice(1);

/** The row for the store `sp`: { knoten, zeige() }. */
export function baueResample(sp) {
  const w = el('div', 'rack-resample');
  const quelle = el('select', 'rack-rs-quelle');
  quelle.setAttribute('aria-label', 'Resample source'); quelle.title = 'What the resample records';
  quelle.append(...RESAMPLE_QUELLEN.map((q) => { const o = el('option', '', q.text); o.value = q.wert; return o; }));
  quelle.addEventListener('change', () => quelle.blur());   // a menu that keeps the focus would count as an open field and hold the pad selection
  // `laeuft`: the take being recorded, { note, name, kit }, named when it starts: the server writes into the kit of that moment, whatever is picked while it runs
  let takte = 1, laeuft = null;
  const laengen = chipGruppe(TAKTE.map((n) => ({ wert: n, text: String(n), titel: takteText(n) })),
    { art: 'auswahl', klein: true, wert: takte, datenName: 'rackTakte', beschriftung: 'Bars to record', beiWahl: (n) => { takte = n; zeige(); } });
  const knopf = el('button', 'tb tb-klein tb-rec rack-rs-los', 'RESAMPLE');
  knopf.type = 'button';
  const stand = el('div', 'rack-rs-stand');
  stand.setAttribute('role', 'status');
  w.append(quelle, laengen.knoten, el('span', 'rack-rs-einheit', 'bars'), knopf, stand);

  // the target by its name: the pad name, or the empty cell
  const zielName = (note) => { const pad = sp.pad(note); return pad ? padText(pad, sp.z.pads) : `free cell ${note}`; };
  const zeige = () => {
    stand.title = stand.textContent;   // the line is cut where the column is narrow
    const note = sp.z ? sp.resampleZiel() : null;
    knopf.disabled = laeuft !== null || note === null;
    knopf.textContent = laeuft !== null ? `RECORDING → ${laeuft.name} · ${laeuft.kit}` : note === null ? 'RESAMPLE' : `RESAMPLE → ${zielName(note)}`;
    knopf.title = laeuft !== null ? `Recording onto ${laeuft.name} of ${laeuft.kit} (note ${laeuft.note})`
      : note === null ? 'No kit' : `Record onto ${zielName(note)} (note ${note}), ${startText(takte)}`;
    knopf.classList.toggle('wartend', laeuft !== null);
  };
  knopf.addEventListener('click', async () => {
    const note = sp.z ? sp.resampleZiel() : null;
    if (laeuft !== null || note === null) return;
    const wahl = RESAMPLE_QUELLEN.find((q) => q.wert === quelle.value) ?? RESAMPLE_QUELLEN[0];
    const pad = sp.pad(note), name = zielName(note), kit = teilVonNote(sp.z, note).name;
    const ziel = pad ? `${name} · note ${note}` : name;
    laeuft = { note, name, kit };
    stand.textContent = `${gross(startText(takte))}: ${wahl.text}, ${takteText(takte)} onto ${ziel} of ${kit}`;   // the start first: the line is cut at the end
    zeige();
    const r = await rackApi.resample({ strom: sp.strom, note, quelle: wahl.wert, takte });
    laeuft = null;
    // pad and kit first: the line is cut at the end
    stand.textContent = r.ok ? `On the pad: ${pad ? name : `new pad ${r.j.note}`} · ${kit} (${wahl.text}, ${takteText(r.j.takte)} onto note ${r.j.note})`
      : `Not recorded: ${r.j?.text ?? r.j?.fehler ?? r.code}`;
    zeige();
    if (r.ok) sp.hole();
  });
  return { knoten: w, zeige };
}

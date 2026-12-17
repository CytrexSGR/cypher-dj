// The play-in bar of the drum rack (plan 2026-12-16, W3-D): play the pads, get Strudel text. REC arms the stream; the pad hits of the pass are quantised on the page
// server (areas/live/rack_recording.ts) and written as the marked take block at the end of the stream text (project/rack_take.ts). Built only from the masters of
// bedien/: keys (`.tb`), choice and switch chips (`chipGruppe`); rack_einspiel.css only places them. The keys are the ones of the machines (maschine/recording_leiste.js):
// REC, ODUB / REPL, UNDO PASS, QUANT LAST; the setting lives on the server per stream, this bar reads GET /rack/aufnahme and posts POST /rack/aufnahme.
// There is no CELL / OFF raster, no STRENGTH and no SWING: a take of the rack lands on a step grid, so the raster IS the grid.
//
// baueEinspiel(strom, opt?) -> { wurzel, auffrische(), zeichne(), stand() }   `auffrische` is called by the 250 ms follow-up of the large view and asks the server
// at most every `opt.takt` ms (600) while the bar is on screen; `opt.api` replaces the requests (tests).
import { el } from '../page_state.js';
import { chipGruppe } from '../bedien/chip.js';

export const PFAD = '/rack/aufnahme';
export const RASTER_WAHL = [['1/4', '1/4'], ['1/8', '1/8'], ['1/8T', '1/8T'], ['1/16', '1/16'], ['1/16T', '1/16T'], ['1/32', '1/32']];
export const TAKTE_WAHL = [1, 2, 4];
export const START_WAHL = [['sofort', 'NOW'], ['loop', 'LOOP'], ['vorz', 'COUNT-IN']];
export const VEL_WAHL = [['roh', 'RAW'], ['weich', 'SOFT'], ['hart', 'HARD'], ['100', '100']];
export const ANFANG = Object.freeze({ strom: 1, an: false, art: 'odub', raster: '1/16', vel: 'roh', takte: 1, start: 'sofort', ab_beat: null, einzaehl: null, pass: 0, offen: 0,
  schritte: 0, letzter_take: false, klick: false, fehler: null });

const RASTER_TITEL = { '1/4': 'Quarter notes', '1/8': 'Eighth notes', '1/8T': 'Eighth triplets', '1/16': 'Sixteenth notes', '1/16T': 'Sixteenth triplets', '1/32': 'Thirty-second notes' };
const START_TITEL = { sofort: 'Record from the first hit', loop: 'Wait for the next pass, then record', vorz: 'Count in, then record' };
const FEHLER_TEXT = {
  keine_uhr: 'the core clock is not known yet', ki_gestoppt: 'Cypher is stopped', nichts_zurueck: 'nothing to take back', kein_letzter_take: 'no take to quantise again',
  block_veraendert: 'the take block was edited by hand: the rack leaves it alone', strichpunkt: 'the code above the take ends in ";"',
  raster_zu_fein: 'the raster is too fine for this grid', argument_ungueltig: 'setting refused',
};

/** The stand of the server, completed with the defaults for what is missing (a stand from an older server, or none yet). */
export function einspielSicht(stand) { return { ...ANFANG, ...(stand && typeof stand === 'object' ? stand : {}) }; }

/** The status line: count-in number, waiting for the start, pass, hits waiting for the end of the pass, the refusal that keeps them. '' when idle and quiet. */
export function statusText(stand) {
  const s = einspielSicht(stand), teile = [];
  if (s.an) {
    if (Number.isFinite(s.einzaehl)) teile.push(`COUNT-IN ${s.einzaehl}`);
    else if (s.ab_beat !== null && s.pass === 0) teile.push('waiting for the start');
    else if (s.pass > 0) teile.push(`PASS ${s.pass}`);
    if (s.offen > 0) teile.push(`${s.offen} hit${s.offen === 1 ? '' : 's'} waiting`);
    if (teile.length === 0) teile.push('REC');
  } else if (s.offen > 0) teile.push(`${s.offen} hit${s.offen === 1 ? '' : 's'} waiting`);
  if (s.fehler) teile.push(FEHLER_TEXT[s.fehler] ?? String(s.fehler));
  return teile.join(' · ');
}
/** The text of a refused request (`{ fehler, text }` of the server) for the status line. */
export function fehlerText(j) { return j?.text ?? FEHLER_TEXT[j?.fehler] ?? (j?.fehler ? String(j.fehler) : 'refused'); }

async function frageStandard(pfad, opt) {
  try {
    const r = await fetch(pfad, opt);
    let j = null;
    try { j = await r.json(); } catch { j = null; }
    return { ok: r.ok && j?.ok !== false, code: r.status, j: j ?? { text: `no answer (${r.status})` } };
  } catch (e) { return { ok: false, code: 0, j: { text: `The page server does not answer: ${e.message}` } }; }
}
const apiStandard = {
  hole: (strom) => frageStandard(`${PFAD}?strom=${strom}`),
  sende: (koerper) => frageStandard(PFAD, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(koerper) }),
};

const taste = (klasse, text, titel) => { const b = el('button', klasse, text); b.setAttribute('type', 'button'); if (titel) b.title = titel; return b; };

export function baueEinspiel(strom, opt = {}) {
  const api = opt.api ?? apiStandard, takt = opt.takt ?? 600;
  let stand = einspielSicht(null), meldung = '', zuletzt = -Infinity, offen = false;
  const wurzel = el('div', 're-leiste');
  wurzel.dataset.strom = String(strom);
  const tasten = el('div', 're-reihe re-tasten'), einst = el('div', 're-reihe re-einst'), start = el('div', 're-reihe re-start');

  // ----- keys -----
  const rec = taste('tb tb-rec re-rec', 'REC', 'Record the pad hits into the pattern text of this stream');
  const art = taste('tb re-art', 'ODUB', 'Overdub: hits are added to the take');
  const zurueck = taste('tb re-zurueck', 'UNDO PASS', 'Take back the newest written pass');
  const nachQuant = taste('tb re-nachquant', 'QUANT LAST', 'Write the newest pass again with the raster now in force');
  tasten.append(rec, art, zurueck, nachQuant);

  // a request: the stand is the answer itself (`{ ok, ...stand }`), a refusal is shown in the status line until the next answer
  async function sende(koerper) {
    const r = await api.sende({ strom, ...koerper });
    if (r.ok) { stand = einspielSicht(r.j); meldung = ''; } else meldung = fehlerText(r.j);
    zeichne();
    return r;
  }
  rec.addEventListener('click', () => sende(stand.an ? { aktion: 'stopp' } : { aktion: 'start' }));
  art.addEventListener('click', () => sende({ aktion: 'einstellen', art: stand.art === 'repl' ? 'odub' : 'repl' }));
  zurueck.addEventListener('click', () => { if (!zurueck.disabled) sende({ aktion: 'zurueck' }); });
  nachQuant.addEventListener('click', () => { if (!nachQuant.disabled) sende({ aktion: 'nachquant' }); });

  // ----- setting: raster, bars, velocity -----
  const wahl = (liste, was, wert, beschriftung, daten, titel) => chipGruppe(liste.map(([w, t]) => ({ wert: w, text: t, titel: titel?.[w] ?? '' })),
    { wert, beschriftung, datenName: daten, klein: true, beiWahl: (w) => sende({ aktion: 'einstellen', [was]: w }) });
  const raster = wahl(RASTER_WAHL, 'raster', stand.raster, 'Quantise raster', 'raster', RASTER_TITEL);
  const takte = chipGruppe(TAKTE_WAHL.map((n) => ({ wert: n, text: String(n), titel: n === 1 ? 'One bar per pass' : `${n} bars per pass` })),
    { wert: stand.takte, beschriftung: 'Bars per pass', datenName: 'takte', klein: true, beiWahl: (w) => sende({ aktion: 'einstellen', takte: w }) });
  const vel = wahl(VEL_WAHL, 'vel', stand.vel, 'Velocity curve', 'vel', null);
  einst.append(el('span', 're-name', 'QUANT'), raster.knoten, el('span', 're-name', 'BARS'), takte.knoten, el('span', 're-name', 'VEL'), vel.knoten);

  // ----- start, click, status -----
  const startWahl = wahl(START_WAHL, 'start', stand.start, 'Start of the take', 'start', START_TITEL);
  const klick = chipGruppe([{ wert: 'klick', text: 'CLICK', titel: 'Click track while you play in' }], { art: 'schalter', wert: [], beschriftung: 'Click', datenName: 'klick',
    klein: true, beiWahl: () => sende({ aktion: 'einstellen', klick: !stand.klick }) });
  const status = el('span', 're-status'); status.setAttribute('role', 'status');
  start.append(el('span', 're-name', 'START'), startWahl.knoten, klick.knoten, status);
  wurzel.append(tasten, einst, start);

  function zeichne() {
    const s = stand;
    rec.classList.toggle('an', s.an); rec.setAttribute('aria-pressed', String(s.an));
    art.textContent = s.art === 'repl' ? 'REPL' : 'ODUB';
    art.title = s.art === 'repl' ? 'Replace: a pass clears the range between its first and its last hit, then adds its hits' : 'Overdub: hits are added to the take';
    zurueck.disabled = s.schritte === 0;
    nachQuant.disabled = !s.letzter_take;
    raster.setze(s.raster); takte.setze(s.takte); vel.setze(s.vel); startWahl.setze(s.start); klick.setze(s.klick ? ['klick'] : []);
    status.textContent = meldung || statusText(s);
    status.classList.toggle('re-fehler', Boolean(meldung || s.fehler));
  }
  zeichne();

  /** Asks the server when the last answer is older than `takt` ms and the bar is on screen. */
  async function auffrische() {
    if (!wurzel.isConnected || offen) return;
    const jetzt = Date.now();
    if (jetzt - zuletzt < takt) return;
    zuletzt = jetzt; offen = true;
    try {
      const r = await api.hole(strom);
      if (r.ok) { stand = einspielSicht(r.j); if (meldung && !r.j.fehler) meldung = ''; zeichne(); }
    } finally { offen = false; }
  }
  return { wurzel, auffrische, zeichne, stand: () => stand };
}

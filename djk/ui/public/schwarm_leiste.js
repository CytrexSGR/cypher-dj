// The SWARM row of the Strudel deck: two knobs (MENGE = how many, WEITE = how far) and one line that says what the swarm is doing.
// The knobs post POST /schwarm/knopf (at most 10 times a second while dragged); the line and the knob positions follow GET /schwarm/knopf once a second,
// so a learned controller knob and the AI show up here too. Each knob has the learn key of the page (learn_view.js fills data-lern-platz).
// The row is built once under the streams; schwarm_leiste.css places it in each view.
import { $, jsonPost, BUCHSTABE } from './page_state.js';
import { neueKnopfZelle, drosselProKnopf } from './button_list.js';
import { taktSichtbar } from './sichtbar_bar.js';

const REASONS = {
  kein_liveprojekt: 'open a live project first',
  taktart_nicht_4_4: 'the swarm needs 4/4',
  keine_uhr: 'the clock is not running',
  kein_freier_strom: 'no free stream: the swarm takes none of yours',
  kein_erzeuger: 'the stream has no pattern player',
  kein_strudel_platz: 'no free place for the Strudel module',
  klang_fehlt: 'the drum kit did not load',
  start_fehlgeschlagen: 'could not start, see the log',
};

/** The two texts of the row for a state body of GET /schwarm/knopf: [headline, explanation]. */
export function swarmTexts(f) {
  if (f.startet) return ['starting', 'it comes in on the next bar'];
  if (f.steht) return ['holding', 'the last hits stay · MENGE to the bottom silences them'];
  if (!f.an) return ['off', REASONS[f.hinweis] ?? 'turn MENGE to start'];
  if (f.hinweis === 'platz_zu') return [`place ${BUCHSTABE[f.platz] ?? f.platz} fader closed`, 'the swarm plays into nothing'];
  if (f.hinweis === 'kein_erzeuger') return ['not heard', `stream ${f.strom} has no pattern player`];
  if (f.hinweis === 'auto_aus') return ['paused', `AUTO is off on stream ${f.strom}`];
  if (f.schlaege === null) return ['playing', `stream ${f.strom} · started by the AI, turn a knob to take it`];
  const head = f.schlaege === 0 ? 'resting' : `playing · ${f.schlaege} hits`;
  if (f.menge <= 0.05) return [head, 'goes off after 32 bars'];
  return [head, `stream ${f.strom} · ${f.frei} free steps · never on the kick`];
}

let cells = null;

async function read() {
  try { const r = await fetch('/schwarm/knopf'); return r.ok ? await r.json() : null; }
  catch { return null; }
}

function show(row, f) {
  if (!f || typeof f.menge !== 'number') return;
  for (const name of ['menge', 'weite']) if (!cells[name].belegt()) cells[name].setze(f[name]);
  const [head, text] = swarmTexts(f);
  $('.sw-kopf', row).textContent = head;
  const line = $('.sw-text', row);
  line.textContent = text; line.title = text;
  row.dataset.an = String(f.an === true);
}

/** Builds the row once. Without a real DOM (the stand-in of a page test) there is no row. */
export function bindeSchwarmLeiste() {
  const deck = $('#deck-c');
  if (!deck || typeof document.createElementNS !== 'function' || $('.sw-leiste', deck)) return;
  const row = document.createElement('section');
  row.className = 'sw-leiste'; row.setAttribute('aria-label', 'Swarm');
  row.innerHTML = '<span class="sw-titel" title="Extra percussion that fills the gaps around the kick and your patterns">SWARM</span>'
    + '<span class="sw-knoepfe"></span><span class="sw-kopf" role="status">off</span><span class="sw-text">turn MENGE to start</span>';
  const send = drosselProKnopf(async (x, v) => {
    try { const r = await jsonPost('/schwarm/knopf', { [x.name]: v }); if (r.ok) show(row, await r.json()); }
    catch { $('.sw-text', row).textContent = 'page server unreachable, nothing sent'; }
  }, 100);
  const knob = (name, label, value, hint) => {
    const x = { name };
    const c = neueKnopfZelle({ name: label, wert: value, vorgabe: value, titel: hint, lernPlatz: `modul/schwarm/${name}`, beiWert: (v) => send(x, v) });
    $('.sw-knoepfe', row).append(c.zelle);
    return c;
  };
  cells = { menge: knob('menge', 'MENGE', 0, 'MENGE: how many hits the swarm adds'), weite: knob('weite', 'WEITE', 0.4, 'WEITE: how far its voices wander from home') };
  deck.append(row);
  const follow = async () => { if (row.offsetParent !== null || deck.classList.contains('gross')) show(row, await read()); };
  taktSichtbar(follow, 1000);
  follow();
}

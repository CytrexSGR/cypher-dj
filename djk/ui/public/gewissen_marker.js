// The counter per voice on the page (wave 28 U1): the pure rules. GET /gewissen answers one row per playing stream with its `urteil`; the stream strip shows a
// small mark for every judgement but `frisch`, and a click on it opens the human's menu (praised, too much, leave it, the role of the stream).
// The rules here have no DOM; strudel_gewissen.js draws them.

/** Judgement -> strength of the mark (0: no mark). `gelassen` is the human's own "leave it": a pause mark, not a warning. */
export const STUFE = Object.freeze({ frisch: 0, faellig: 1, ruhen: 2, ueberfaellig: 3, gelassen: 1 });
const URTEIL_WORT = Object.freeze({ faellig: 'due', ruhen: 'time to rest', ueberfaellig: 'overdue', gelassen: 'left alone' });
/** The roles of a stream as the server knows them, in the words the human reads. */
export const ROLLEN = Object.freeze([
  ['geruest', 'Beat frame'], ['bass', 'Bass'], ['perkussion', 'Percussion'], ['figur', 'Figure'], ['textur', 'Texture'], ['lead', 'Lead'],
]);
/** How often the page asks (`rate`: beats per ms of the master clock): every 2 bars of the running clock, never faster than 2 s or slower than 8 s (a stopped clock: 4 s). */
export function abfrageMs(proTakt, rate) {
  if (!(rate > 0)) return 4000;
  return Math.min(8000, Math.max(2000, Math.round((2 * proTakt) / rate)));
}

/** The longest a GET /gewissen may take before the page cuts it (the shortest interval is 2 s): a request that never answers must not freeze the marks. */
export const ABFRAGE_LIMIT_MS = 3000;

/** The page asks only while it can be seen: the browser tab is shown (`tab`: document.visibilityState, undefined without the API) and the Strudel view is (`ansicht`). */
export const darfFragen = ({ tab, ansicht }) => tab !== 'hidden' && ansicht === true;

const bars = (n) => `${n} bar${n === 1 ? '' : 's'}`;

/** The mark of one stream from its row of GET /gewissen: null while fresh (or without a row), else { urteil, stufe, text, titel }. */
export function markeVon(zeile) {
  const u = zeile?.urteil;
  const stufe = STUFE[u] ?? 0;
  if (stufe === 0) return null;
  const alt = Number.isFinite(zeile.takte_alt) ? zeile.takte_alt : null;
  const text = u === 'gelassen' ? `‖${alt !== null ? ` ${bars(alt)}` : ''}` : (alt !== null ? bars(alt) : URTEIL_WORT[u]);
  const rolle = zeile.rolle ? ` (${zeile.rolle})` : '';
  if (zeile.unhoerbar === true) {   // nobody hears it: it still counts, but the mark is dimmed and never as strong as a voice that is heard
    const titel = `Stream ${zeile.strom}${rolle} is behind a closed fader: nobody hears it, so it is never named as the next one to work on (${u === 'gelassen' ? 'left alone' : `counter ${zeile.gewissen}, ${URTEIL_WORT[u]}`}). Click for the menu.`;
    return { urteil: u, stufe: Math.min(stufe, 1), text, titel, unhoerbar: true };
  }
  const titel = u === 'gelassen'
    ? `Stream ${zeile.strom}${rolle}: you said to leave it, its counter is paused. Click for the menu.`
    : `Stream ${zeile.strom}${rolle} has played the same material for ${alt ?? '?'} bars: counter ${zeile.gewissen} (${URTEIL_WORT[u]}). Click for the menu.`;
  return { urteil: u, stufe, text, titel };
}

/** The entries of the menu of stream n: what the human can say. Each carries the body of the POST /gewissen it sends. */
export function menuePunkte(n, zeile) {
  const rolle = zeile?.rolle ?? null;
  return [
    { id: 'gelobt', text: 'Praised: all counters to 0', titel: 'The human liked what plays: every counter starts again', body: { aktion: 'gelobt' } },
    { id: 'zu_viel', text: 'Too much: this stream', titel: 'This stream has played too long: its counter goes to overdue at once', body: { aktion: 'zu_viel', strom: n } },
    { id: 'lassen', text: 'Leave it: this stream', titel: 'Keep this stream as it is: its counter is paused for a while', body: { aktion: 'lassen', strom: n } },
    ...ROLLEN.map(([r, wort]) => ({ id: `rolle_${r}`, text: `Role: ${wort}`, aktiv: r === rolle, titel: 'The weight of the counter follows the role', body: { aktion: 'rolle', strom: n, rolle: r } })),
  ];
}

/** The sentence a refused or failed request leaves in the menu: the server's own text, else a plain one. */
export function fehlerSatz(antwort, code) {
  if (typeof antwort?.text === 'string' && antwort.text !== '') return antwort.text;
  return `the page server refused the request (${code ?? 'no answer'})`;
}

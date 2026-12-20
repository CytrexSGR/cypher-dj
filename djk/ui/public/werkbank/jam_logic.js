// STUDIO jam (package C1), the pure part: the texts, the source rule of a track and the status line. Browser and node, no DOM, no fetch.
// The source rule is the page's copy of jamQuelle in project/jam_state.ts (I-M): 'strudel' iff the loop clip has `muster` without `hand`, 'hand' iff it has
// notes and is not 'strudel', 'leer' otherwise.
// the short reasons of `ohne_ziel_gruende` (the answer's own long text names the next step; the status line stays one line)
const GRUND_TEXT = { kein_send: 'no send to a hall return', kein_filter: 'no filter knob', kein_knopf: 'no such knob' };
export const JAM_TEXT = {
  spielt: 'plays',
  landet: (n) => `lands at bar ${n}`,
  du: 'you',
  cypher: 'Cypher',
  ignoriert: (f, gruende) => `ignored: ${f.map((x) => (GRUND_TEXT[gruende?.[x]] ? `${x} (${GRUND_TEXT[gruende[x]]})` : x)).join(', ')}`,
  fragen: 'This track has notes made by hand. Replace them with the pattern?',
  titel: 'PATTERN',
  platz: 's("bd*4")',
  senden: 'Ctrl+Enter plays from the next bar',
  schreibgeschuetzt: 'Plays as written here. Switch to STRUDEL to change the text.',
  nurStrudel: 'The text plays this track. Switch to STEP to edit the notes.',
  step: 'STEP',
  strudel: 'STRUDEL',
  chipZuStrudel: 'Play this track from a Strudel text',
  ruhe: 'REST',
  ruhtAb: (n) => `rests from bar ${n}`,
  spieltAb: (n) => `plays from bar ${n}`,
  ruheTitel: 'Rest this track from the next bar; press again to lift it',
  szeneNeu: 'Save the playing state as the next scene',
  szeneTitel: 'Click launches at the next bar; right click: rename, delete; shift click: overwrite',
  umbenennen: 'Rename',
  loeschen: 'Delete',
  ungesendet: 'your edit is not sent',
  szeneAm: (n) => `scene at bar ${n}`,
  szeneWartet: (n) => `bar ${n}`,
  szeneLoeschen: (n) => `Delete scene ${n}?`,
  chipZuStep: 'Edit the notes by hand; the text stays here as the origin',
  produktion: 'TO PRODUCTION',
  produktionTitel: 'Build a song draft in PRODUCTION from a take or from the scenes',
  keineTakes: 'No takes yet',
  ausSzenen: 'From scenes',
  ausSzenenTitel: 'Every saved scene in its order, 8 bars each',
  baut: 'building\u2026',
  laeuftNoch: 'running',
  fertig: (n) => `Draft "${n}" is ready`,
  oeffnen: 'OPEN',
  bleiben: 'STAY',
  zurueck: 'BACK',
  zurueckLabel: 'BAR',
  zurueckTitel: 'Play again what every track played at this bar of the take (the running take, else the last one); it starts at the next bar line',
  zurueckZahl: 'Type the bar to go back to (1 or more)',
  takeBar: (n) => (n === 1 ? '1 bar' : `${n} bars`),
};

const klang = (spur) => (spur?.clips ?? []).find((c) => c.art === 'midi') ?? null;
export const jamClip = klang;
export function jamQuelle(spur) {
  const c = klang(spur);
  if (c?.muster && !c.muster.hand) return 'strudel';
  return (c?.noten ?? []).length > 0 ? 'hand' : 'leer';
}

// What an error answer {fehler, text, detail?} says: the place (`detail`) after a short reason when the server names one, else the general text.
const KURZ = { muster_fehler: 'does not run', muster_zu_gross: 'too large', muster_zeit: 'takes too long' };
export function fehlerMeldung(f) {
  const text = f?.text ?? String(f?.fehler ?? '');
  const detail = typeof f?.detail === 'string' ? f.detail.trim() : '';
  if (detail === '') return text;
  return `${KURZ[f.fehler] ?? text}: ${detail}`;
}

const AUTOR = { andreas: JAM_TEXT.du, cypher: JAM_TEXT.cypher };
const istZahl = (x) => typeof x === 'number' && Number.isFinite(x);

// The line under the field. `spurLage` is the entry of this track in the last JamLage (or null), `antwort` the last answer of POST /proj/jam/muster for it
// (a 200 body, or an error body {fehler, text}) or null. An error wins, then a change that has not landed, then what plays.
export function statusZeile(spurLage, antwort) {
  if (antwort?.fehler) return { text: fehlerMeldung(antwort), art: 'fehler' };
  const a = spurLage?.ausstehend;
  const ab = a?.takt_ab ?? (antwort && antwort.sofort !== true && istZahl(antwort.takt_ab) ? antwort.takt_ab : null);
  if (istZahl(ab)) {
    if (a?.art === 'szene') return { text: JAM_TEXT.szeneAm(ab), art: 'wartet' };
    if (a?.art === 'ruhe') return { text: ruheText(a.ruht === true, ab), art: 'wartet' };
    return { text: JAM_TEXT.landet(ab), art: 'wartet' };
  }
  const teile = [JAM_TEXT.spielt];
  if (spurLage?.bezeichnung) teile.push(spurLage.bezeichnung);
  if (AUTOR[spurLage?.autor]) teile.push(AUTOR[spurLage.autor]);
  if (antwort?.ohne_ziel?.length) teile.push(JAM_TEXT.ignoriert(antwort.ohne_ziel, antwort.ohne_ziel_gruende));
  return { text: teile.join(' · '), art: 'spielt' };
}

export const musterKoerper = (spurId, code, ueberschreiben) => ({ spur_id: spurId, code, ...(ueberschreiben ? { ueberschreiben: true } : {}) });

// The header of the top bar: `TAKE 3 \u00b7 BAR 41` while a take runs, empty otherwise. `l` is {laeuft, take, takt} (a JamLage, or what the bar events built).
export const kopfText = (l) => (l && l.laeuft !== false && istZahl(l.take) && istZahl(l.takt) ? `TAKE ${l.take} \u00b7 BAR ${l.takt}` : '');

// The text of the REST button: what is pending wins (`ziel` true = the track will rest), else REST.
export const ruheText = (ziel, takt) => (istZahl(takt) ? (ziel ? JAM_TEXT.ruhtAb(takt) : JAM_TEXT.spieltAb(takt)) : JAM_TEXT.ruhe);

// The next free scene name: the first letter A..P no scene carries (ignoring case), null when all sixteen letters are taken or 16 scenes exist.
export function naechsterName(szenen) {
  const belegt = new Set((szenen ?? []).map((s) => String(s.name).toLowerCase()));
  if ((szenen ?? []).length >= 16) return null;
  for (let i = 0; i < 16; i++) { const n = String.fromCharCode(65 + i); if (!belegt.has(n.toLowerCase())) return n; }
  return null;
}

// What a scene button shows: the name cut to 12 characters, the bar of a waiting launch in a badge of its own, lit only when it sounds and nothing waits.
export function szenenAnzeige(szene, ab, startet = false) {
  const n = String(szene.name), mitBar = istZahl(ab), wartet = mitBar || startet === true;   // `startet`: sent, the answer is not here yet
  return { name: n.length > 12 ? `${n.slice(0, 11)}\u2026` : n, bar: mitBar ? JAM_TEXT.szeneWartet(ab) : '', wartet, an: szene.klingt === true && !wartet };
}

// The list of the takes (TO PRODUCTION): `Nov 28, 14:05` from the ISO time of the log (local time), empty when the time does not parse.
const MONATE = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function zeitKurz(iso) {
  const d = new Date(iso), z = (n) => String(n).padStart(2, '0');
  return Number.isNaN(d.getTime()) ? '' : `${MONATE[d.getMonth()]} ${d.getDate()}, ${z(d.getHours())}:${z(d.getMinutes())}`;
}
// One row: `TAKE 2 \u00b7 24 bars \u00b7 Nov 28, 14:30 \u00b7 you + Cypher`, the running take gets `\u00b7 running`. `t` is an entry of GET /proj/jam/takes.
export function takeZeile(t) {
  const wer = ['andreas', 'cypher'].filter((a) => (t.wer ?? []).includes(a)).map((a) => AUTOR[a]).join(' + ');
  return [`TAKE ${t.take}`, JAM_TEXT.takeBar(t.takte), zeitKurz(t.zeit), wer, t.laeuft ? JAM_TEXT.laeuftNoch : ''].filter((x) => x !== '').join(' \u00b7 ');
}

/** The bar field of BACK: a whole number from 1, else null. */
export function zurueckTakt(text) {
  const t = String(text ?? '').trim();
  if (!/^\d{1,5}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 ? n : null;
}
/** One line for the answer of POST /proj/jam/zurueck {takt, take}: where the tracks go back to and when it lands. */
export function zurueckAntwort(j) {
  const wo = `Back to bar ${j?.takt} of take ${j?.take}`;
  if (j?.hinweis) return `${wo}: ${j.hinweis}`;
  return istZahl(j?.takt_ab) && j.sofort !== true ? `${wo}: lands at bar ${j.takt_ab}` : `${wo}: plays now`;
}

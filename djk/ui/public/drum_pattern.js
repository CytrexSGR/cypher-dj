// BEAT: read the drum pattern of what sounds here. The key of a deck and the entry "Drum pattern" of a loop cell open one small menu: how many bars,
// and where the pattern goes: a place as groove machine, a place as SEQ deck, or the Strudel text into the clipboard. POST /pattern/from_audio does
// the work (a few seconds); nothing is started.
// NOTES: the same for the chords and melody there (POST /pattern/notes_from_audio): a muted pattern on a SEQ deck.
import { el, melde, zustand } from './page_state.js';
import { chipGruppe } from './bedien/chip.js';
import { playerOfPlace, pultFixedPlaces, pultPlaceIds, pultPlaceNumbers } from './pult.js';

const WORDS = { kick: 'kick', snare: 'snare', clap: 'clap', hat: 'closed hat', openhat: 'open hat', ride: 'ride' };
let bars = 2;                    // the last chosen length stays for the next pattern
let open = null;                 // {menu, anchor}
let busy = false;
let liveProject = () => null;
/** live_view.js tells the menu how to read the live project: it says which machine is a drum box. */
export function setBeatProject(read) { liveProject = read; }

// the machine that takes a pattern (as voiceTracks in project/drum_pattern.ts): a free box with one drums-909 track per voice
function isDrumBox(project, group) {
  const tracks = project?.spuren?.filter((s) => s.ausgang?.id === group) ?? [];
  return project?.gruppen?.find((g) => g.id === group)?.maschine?.typ === 'frei' && tracks.length === Object.keys(WORDS).length
    && tracks.every((s) => s.geraet?.graph === 'drums-909');
}

/** The places that can take the pattern as a machine (`type` 'machine') or SEQ deck (`type` 'seq'): those with a drum box or SEQ deck already
 *  first, then the free ones. `project` is the live project behind the places. */
export function targetsOf(places, decks, type, project) {
  if (!places) return [];
  const has = (p) => (type === 'machine' ? p?.typ === 'maschine' && isDrumBox(project, p.gruppe) : p?.typ === 'seq');
  const free = (n) => {
    const t = places[n - 1]?.typ;
    const player = playerOfPlace(n);
    return t === 'leer' || (t === 'track' && !(player !== null && Number(decks?.[player]?.status) >= 1));
  };
  const usable = pultPlaceNumbers.filter((n) => !pultFixedPlaces.includes(n));
  return [...usable.filter((n) => has(places[n - 1])).map((n) => ({ place: n, has: true })),
    ...usable.filter(free).map((n) => ({ place: n, has: false }))];
}

const CHECK = 'Notes may be wrong or missing: check by ear.';
/** The words for an answer about the notes of chords and melody. */
export function notesText(r) {
  if (r?.status !== 200 || !r.j?.ok) return `No notes: ${r?.j?.text ?? r?.j?.fehler ?? 'page server unreachable'}`;
  const j = r.j;
  if (j.empty) return 'No chords or melody found there.';
  const head = `${j.count} note${j.count > 1 ? 's' : ''}, ${j.bars} bar${j.bars > 1 ? 's' : ''}`;
  const where = j.written ? ` in the muted pattern “${j.written.pattern}” on the SEQ deck ${j.written.letter}` : '';
  return `${head}${where}. ${CHECK}${j.key_warning ? ` ${j.key_warning}` : ''}`;
}

/** The words for an answer of the page server. */
export function beatText(r) {
  if (r?.status !== 200 || !r.j?.ok) return `No drum pattern: ${r?.j?.text ?? r?.j?.fehler ?? 'page server unreachable'}`;
  const j = r.j;
  const bass = bassText(j);
  if (j.empty) return `No drums found there.${bass}`;
  const list = Object.entries(j.counts).map(([v, n]) => `${n} ${WORDS[v] ?? v}`).join(', ');
  const head = `Drum pattern, ${j.bars} bar${j.bars > 1 ? 's' : ''}: ${list}`;
  const w = j.written;
  if (!w) return head;
  if (w.to === 'machine') return `${head}. Pattern ${w.pattern} of the machine on ${w.letter}: press its key ${w.pattern} to play it.`;
  if (!w.pattern) return `No drums found there.${bassText(j, ` on the SEQ deck ${w.letter}`)}`;
  return `${head}. Pattern “${w.pattern}” on the SEQ deck ${w.letter}.${bass}`;
}

// the sentence about the bass line, only where a SEQ deck asked for it (bass_state): what was written, or why nothing was. `where` names the deck
// when no drum pattern did before
function bassText(j, where = '') {
  if (!j.bass_state) return '';
  if (j.bass_state === 'full') return ' Bass not written: no free synth track is left in the studio.';
  if (j.bass_state === 'unsure') return ' Bass not written: its notes cannot be told apart for certain.';
  if (j.bass_state !== 'ok' || !j.written?.bass) return ' No bass found there.';
  const n = j.notes.bass, k = j.bass_unclear;
  const left = k ? `, ${k} unclear one${k > 1 ? 's' : ''} left out` : '';
  return ` Bass: ${n} note${n > 1 ? 's' : ''} in the muted pattern “${j.written.bass}”${where}${left}.`;
}

export function closeBeatMenu() {
  if (!open) return;
  open.menu.remove();
  globalThis.document?.removeEventListener?.('pointerdown', outside, true);
  open = null;
}
function outside(e) { if (open && !open.menu.contains(e.target) && !open.anchor.contains(e.target)) closeBeatMenu(); }

async function post(body, url = '/pattern/from_audio') {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, j: await r.json().catch(() => ({})) };
  } catch (e) { return { status: 0, j: { fehler: `page server unreachable: ${e.message}` } }; }
}

// The text into the clipboard; where the browser does not allow that, it stands in the menu, selected, ready to copy by hand.
async function copy(menu, text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* shown below */ }
  const box = el('textarea', 'beat-text');
  box.value = text; box.setAttribute('readonly', ''); box.setAttribute('aria-label', 'Strudel text of the pattern');
  menu.append(box);
  box.focus?.(); box.select?.();
  return false;
}

async function run(menu, source, to, place) {
  if (busy) { melde('A drum pattern is being read already.'); return; }
  busy = true;
  if (to !== 'show') closeBeatMenu();
  melde('Reading the drum pattern … (a few seconds)', false, true);
  try {
    const r = await post({ ...source, bars, to, ...(place ? { place } : {}) });
    const ok = r.status === 200 && r.j?.ok === true;
    melde(beatText(r), !ok || !!r.j?.empty);
    if (ok && to === 'show' && !r.j.empty) {
      const copied = await copy(menu, r.j.strudel);
      if (copied) { melde(`${beatText(r)}. Strudel text copied.`); closeBeatMenu(); }
    }
  } finally { busy = false; }
}

async function readNotes(source, place) {
  if (busy) { melde('A pattern is being read already.'); return; }
  busy = true;
  closeBeatMenu();
  melde('Reading the notes … (a few seconds)', false, true);
  try {
    const r = await post({ ...source, bars, to: 'seq', place }, '/pattern/notes_from_audio');
    melde(notesText(r), !(r.status === 200 && r.j?.ok === true) || !!r.j?.empty || !!r.j?.key_warning);
  } finally { busy = false; }
}

/** The hits a groove is read from: hats, snare and the rest; the kick only where there is hardly anything else. */
export function grooveHits(voices) {
  const all = Object.entries(voices ?? {});
  const rest = all.filter(([v]) => v !== 'kick').flatMap(([, h]) => h);
  return rest.length >= 4 ? rest : all.flatMap(([, h]) => h);
}

async function lift(source, place) {
  if (busy) { melde('A drum pattern is being read already.'); return; }
  busy = true;
  closeBeatMenu();
  melde('Reading the groove … (a few seconds)', false, true);
  try {
    const r = await post({ ...source, bars, to: 'show' });
    const hits = r.status === 200 && r.j?.ok ? grooveHits(r.j.voices) : [];
    if (!hits.length) { melde(r.j?.ok ? 'No drums found there.' : `No groove: ${r.j?.text ?? r.j?.fehler ?? 'page server unreachable'}`, true); return; }
    const name = String(r.j.source?.title || 'a loop').slice(0, 60);
    const w = await fetch('/maschine/befehle', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ platz: place, label: 'Groove', befehle: [{ befehl: 'maschine_aendern', platz: place, groove: { hits, name } }] }) })
      .then(async (a) => ({ ok: a.ok, j: await a.json().catch(() => ({})) })).catch((e) => ({ ok: false, j: { fehler: e.message } }));
    if (w.ok) melde(`Groove of “${name}” is on the machine on ${pultPlaceIds[place - 1]}. GROOVE under its head sets how much.`);
    else melde(`No groove: ${w.j.text ?? w.j.fehler ?? 'refused'}`, true);
  } finally { busy = false; }
}

function row(menu, title, items) {
  const head = el('div', 'menue-gruppe', title);
  const line = el('div', 'beat-zeile');
  line.append(...items);
  menu.append(head, line);
}
function key(text, title, press) {
  const b = el('button', 'tb tb-klein', text);
  b.setAttribute('type', 'button'); b.title = title;
  b.addEventListener('click', press);
  return b;
}

/** /lage note_pattern false: the page server has no note model; the stylesheet then hides every key that would read notes. */
export function setNotesAvailable(available) {
  const body = document.body ?? document.querySelector('body');
  body.classList.toggle('no-note-pattern', !available);
}

/** /lage drum_pattern false: the page server has no drum model; the stylesheet then hides every key that would read a pattern. */
export function setBeatAvailable(available) {
  const body = document.body ?? document.querySelector('body');
  body.classList.toggle('no-drum-pattern', !available);
}

// the Length row of both menus
function lengthRow(menu) {
  const length = chipGruppe([{ wert: 1, text: '1 bar' }, { wert: 2, text: '2 bars' }, { wert: 4, text: '4 bars' }],
    { wert: bars, beiWahl: (v) => { bars = v; }, beschriftung: 'Length of the pattern', datenName: 'beatBars' });
  row(menu, 'Length', [length.knoten]);
}
function show(menu, anchor) {
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeBeatMenu(); });
  const body = document.body ?? document.querySelector('body');
  body.append(menu);
  open = { menu, anchor };
  place(menu, anchor);
  globalThis.document?.addEventListener?.('pointerdown', outside, true);
  return menu;
}

/** The NOTES menu under `anchor`: how many bars and which SEQ deck. A second press on the same key closes it. */
export function openNotesMenu(anchor, source) {
  const again = open?.anchor === anchor;
  closeBeatMenu();
  if (again) return null;
  const menu = el('div', 'menue beat-menue notes-menue');
  menu.setAttribute('role', 'menu');
  lengthRow(menu);
  const keys = targetsOf(zustand.plaetze, zustand.decks, 'seq', liveProject()).map(({ place: n, has }) => {
    const letter = pultPlaceIds[n - 1];
    const what = has ? `Add them as the next pattern of the SEQ deck on ${letter}` : `New SEQ deck on ${letter}`;
    const b = key(letter, `${what}: chords and melody, muted. ${CHECK}`, () => readNotes(source, n));
    b.dataset.notesTo = 'seq'; b.dataset.place = String(n);
    if (has) b.classList.add('an');
    return b;
  });
  row(menu, 'SEQ deck', keys.length ? keys : [el('span', 'dim', 'no free place')]);
  menu.append(el('div', 'dim', CHECK));
  return show(menu, anchor);
}

/** Opens the menu under `anchor` for a source: {deck} or {loop_track, cell} or {module}. A second press on the same key closes it. */
export function openBeatMenu(anchor, source) {
  const again = open?.anchor === anchor;
  closeBeatMenu();
  if (again) return null;
  const menu = el('div', 'menue beat-menue');
  menu.setAttribute('role', 'menu');
  lengthRow(menu);
  for (const [to, title, word] of [['machine', 'Groove machine', 'machine'], ['seq', 'SEQ deck', 'SEQ deck']]) {
    const keys = targetsOf(zustand.plaetze, zustand.decks, to, liveProject()).map(({ place, has }) => {
      const letter = pultPlaceIds[place - 1];
      const what = to === 'seq' ? ': the beat, and the bass line muted' : '';
      const b = key(letter, (has ? `Add it as the next pattern of the ${word} on ${letter}` : `New ${to === 'machine' ? 'drum box' : 'SEQ deck'} on ${letter}`) + what,
        () => run(menu, source, to, place));
      b.dataset.beatTo = to; b.dataset.place = String(place);
      if (has) b.classList.add('an');
      return b;
    });
    row(menu, title, keys.length ? keys : [el('span', 'dim', 'no free place')]);
  }
  // GROOVE: timing and accents of what sounds here onto the drum tracks of a machine that is there; its patterns and its kick stay as written
  const feel = pultPlaceNumbers.filter((n) => zustand.plaetze?.[n - 1]?.typ === 'maschine').map((n) => {
    const letter = pultPlaceIds[n - 1];
    const b = key(letter, `Lay the feel of this loop over the hats and percussion of the machine on ${letter} (amount: GROOVE under its head)`,
      () => lift(source, n));
    b.dataset.beatTo = 'groove'; b.dataset.place = String(n);
    return b;
  });
  row(menu, 'Groove onto', feel.length ? feel : [el('span', 'dim', 'no groove machine yet')]);
  const text = key('Copy text', 'The pattern as Strudel code into the clipboard', () => run(menu, source, 'show'));
  text.dataset.beatTo = 'show';
  row(menu, 'Strudel', [text]);
  return show(menu, anchor);
}

// under the key, inside the window
function place(menu, anchor) {
  const a = anchor.getBoundingClientRect(), m = menu.getBoundingClientRect();
  const w = globalThis.innerWidth ?? 1920, h = globalThis.innerHeight ?? 1080;
  const top = a.bottom + m.height + 4 <= h ? a.bottom + 4 : Math.max(4, a.top - m.height - 4);
  menu.style.left = `${Math.round(Math.max(4, Math.min(a.left, w - m.width - 4)))}px`;
  menu.style.top = `${Math.round(top)}px`;
}

/** The BEAT key of deck n: on while a track is loaded. */
export function beatKey(n) {
  const b = el('button', 'tb tb-klein beatknopf', 'BEAT');
  b.setAttribute('type', 'button');
  b.dataset.beat = String(n);
  b.title = 'Read the drum pattern of this track (its loop, else 8 bars from here) into a groove machine, a SEQ deck (with the bass line) or Strudel text';
  b.addEventListener('click', () => {
    if (!(Number(zustand.decks[n]?.status) >= 1)) { melde('Load a track on this deck first.'); return; }
    openBeatMenu(b, { deck: n });
  });
  return b;
}

/** The NOTES key of deck n, beside BEAT. */
export function notesKey(n) {
  const b = el('button', 'tb tb-klein noteknopf', 'NOTES');
  b.setAttribute('type', 'button');
  b.dataset.notes = String(n);
  b.title = `Read the chords and melody of this track (its loop, else from here) into a muted SEQ deck pattern. ${CHECK}`;
  b.addEventListener('click', () => {
    if (!(Number(zustand.decks[n]?.status) >= 1)) { melde('Load a track on this deck first.'); return; }
    openNotesMenu(b, { deck: n });
  });
  return b;
}

// HISTORY tab of the library: what ran, grouped by evening, with the place in a REC MIX recording; COPY / SAVE the title list, LOAD a track again.
// A line inside a recording gets 8 MIN TRACK (the set around it becomes a project), a recording gets TRACK (all of it).
import { $, el, LADE_DECKS, melde, zustand } from './page_state.js';
import { ladeKnopf } from './library_view.js';
import { zeigePlaetzeSpaeter } from './slots_view.js';
import { holeHost } from './browser/host.js';
import { setzeAnsicht } from './seitenrahmen.js';

const EMPTY = 'Nothing yet: a track, loop, machine or Strudel set appears here once it was audible on the master for 30 seconds.';
const two = (n) => String(n).padStart(2, '0');
const clock = (ms) => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
const position = (ms) => {
  const s = Math.floor(Math.max(0, ms) / 1000), h = Math.floor(s / 3600);
  return `${h ? `${h}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
};
const day = (date) => new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const WORD = { track: '', loop: 'Loop: ', strudel: 'Strudel: ', machine: 'Machine: ', seq: 'SEQ: ', module: 'Module: ' };
const nameOf = (l) => (l.kind === 'track' && l.artist ? `${l.artist} - ${l.name}` : `${WORD[l.kind] ?? ''}${l.name}`);

function saveText(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const LEAD_BEATS = 64;      // the window starts 16 bars before the line
const conversions = new Map();   // key id -> {busy} or {slug}: a redraw of the tab keeps what a key shows

const inside = (line, x) => x.recording && x.start !== null && x.start !== undefined && line.until >= x.start && line.at <= x.end;

// TRACK and 8 MIN TRACK: turn a recording (or a window of it) into a project, then offer to open it
function trackKey(id, label, title, body) {
  const key = el('button', 'tb tb-klein', label);
  key.dataset.historyTrack = id;
  key.title = title;
  const show = () => {
    const c = conversions.get(id);
    key.textContent = c?.busy ? 'WORKING...' : c?.slug ? 'OPEN TRACK' : label;
    key.disabled = !!c?.busy;
    if (c?.slug) key.title = `Open the project ${c.name}`;
  };
  show();
  key.addEventListener('click', async () => {
    const done = conversions.get(id);
    if (done?.slug) {
      // through the PRODUCTION host, like REC MIX: the DJ view has none of its own and would show nothing
      try {
        const o = await holeHost('produktion').oeffne(done.slug);
        if (o.ok) { melde(`Opened: ${done.name}`); setzeAnsicht('produktion'); }
        else if (o.text) melde(o.text, true);
      } catch (e) { melde(`Not opened: ${e.message}`, true); }
      return;
    }
    conversions.set(id, { busy: true });
    show();
    try {
      const r = await fetch('/mitschnitt/projekt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.text ?? j.fehler ?? String(r.status));
      conversions.set(id, { slug: j.slug, name: j.name });
      melde(`Project ${j.name} is ready`, false);
    } catch (e) {
      conversions.delete(id);
      melde(`No project: ${e.message}`, true);
    }
    loadHistory();
  });
  return key;
}

// COPY and SAVE of one title list
function listKeys(date, x) {
  const of = x.recording ? ` of REC MIX ${x.recording}` : '';
  const copy = el('button', 'tb tb-klein', 'COPY LIST');
  copy.dataset.historyCopy = date; copy.title = `Copy the title list${of}${x.recording ? ', time marks of the mix' : ' with clock times'}`;
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(x.text); melde('Title list copied', false); }
    catch { melde('The browser did not allow copying: use SAVE .TXT', true); }
  });
  const save = el('button', 'tb tb-klein', 'SAVE .TXT');
  save.title = `Save the title list${of} as a text file`;
  save.addEventListener('click', () => saveText(`${x.recording ?? `history-${date}`}.txt`, x.text));
  return [copy, save];
}

function row(line, mix, exports, running) {
  const tr = el('tr');
  const inMix = mix?.start !== null && mix?.start !== undefined && line.until >= mix.start && line.at <= mix.end;
  for (const [klasse, text] of [['history-time', clock(line.at)], ['history-time history-mix', inMix ? position(line.at - mix.start) : ''], ['history-name', nameOf(line)],
    ['', line.camelot ?? ''], ['', line.bpm ? String(Math.round(line.bpm)) : ''], ['history-place', line.place]]) tr.append(el('td', klasse, text));
  const keys = el('td', 'history-load');
  if (line.material_id) {
    const all = zustand.bestand.filter((x) => x.material_id === line.material_id);
    const e = all.find((x) => x.basis_bpm === line.basis_bpm && x.fassung === line.fassung) ?? all[0];
    if (e) for (const n of LADE_DECKS) keys.append(ladeKnopf(n, e));
    else keys.append(el('span', 'dim', 'not prepared'));
  }
  const rec = exports.find((x) => inside(line, x) && running?.name !== x.recording);
  if (rec) {
    const von_s = Math.max(0, Math.round((line.at - rec.start) / 1000 - LEAD_BEATS * 60 / (line.bpm || 128)));
    keys.append(trackKey(`${rec.recording}@${von_s}`, '8 MIN TRACK', `Eight minutes of REC MIX ${rec.recording} from here become a project`,
      { datei: rec.recording, von_s }));
  }
  tr.append(keys);
  return tr;
}

function evening(e, running) {
  const block = el('section', 'history-evening'), head = el('div', 'history-head');
  head.append(el('b', '', day(e.date)));
  const mix = e.exports[0];
  for (const x of e.exports) {
    const what = x.recording ? `REC MIX ${x.recording}${running?.name === x.recording ? ' (running)' : ''}` : 'clock times';
    head.append(el('span', 'dim', what), ...listKeys(e.date, x));
    if (x.recording && running?.name !== x.recording) {
      head.append(trackKey(x.recording, 'TRACK', `The whole set of REC MIX ${x.recording} becomes a project`, { datei: x.recording }));
    }
  }
  const table = el('table'), body = el('tbody');
  for (const l of e.lines) body.append(row(l, mix, e.exports, running));
  table.append(body);
  block.append(head, table);
  return block;
}

export async function loadHistory() {
  const box = $('#history-list');
  if (!box) return;
  let j;
  try {
    const r = await fetch('/history');
    if (!r.ok) throw new Error(String(r.status));
    j = await r.json();
  } catch { box.replaceChildren(el('div', 'dim', 'The history could not be read: the page server does not answer.')); return; }
  if (!j.evenings?.length) { box.replaceChildren(el('div', 'dim', EMPTY)); return; }
  box.replaceChildren(...j.evenings.map((e) => evening(e, j.running)));
  zeigePlaetzeSpaeter();
}

/** A new line arrived: redraw while the tab is open. */
export function historyChanged() {
  const t = $('[data-tabelle="history"]');
  if (t && !t.hidden) loadHistory();
}

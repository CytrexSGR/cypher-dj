// The run in the head of the DJ view (#run): named parts over all places, "A 2x, break 1x, B 3x" or "2x1 1x2". The chip RUN opens it; while it runs, the
// part that plays, the bars left and what comes next stand beside the chip even when it is folded. State: GET /run and the event {a: 'run'}; every key is
// one POST /run, the server moves on bar lines.
import { $, el, jsonPost, melde } from './page_state.js';

const COUNTS = [1, 2, 3, 4, 6, 8, 16];
const END_KEYS = { hold: 'END: HOLD', stop: 'END: STOP', first: 'END: LOOP' };
const END_NEXT = { hold: 'stop', stop: 'first', first: 'hold' };
const END_SAYS = { hold: 'then the last part stays', stop: 'then stop', first: 'then from the top' };

// Pure: the line of these entries, as the server reads it.
export function lineOf(entries) {
  return entries.map((e) => `${e.part}${e.bars ? `:${e.bars}` : ''} ${e.times}x`).join(', ');
}
// Pure: what stands beside the chip; '' while nothing runs.
export function runStatus(view) {
  const r = view?.running;
  if (!r) return '';
  const left = r.left_out?.length ? ' · left out' : '';
  if (r.state === 'waiting') return `${r.part} starts in ${r.bars_left} ${r.bars_left === 1 ? 'bar' : 'bars'}${left}`;
  const next = r.next?.part !== undefined ? `next ${r.next.part}` : END_SAYS[r.next?.end] ?? '';
  return `${r.part} ${r.time}/${r.times} · ${r.bars_left} ${r.bars_left === 1 ? 'bar' : 'bars'} · ${next}${left}`;
}
// Pure: what went wrong, in words: a part that did not start as written, or a run that ended by itself; '' when nothing did.
export function runTrouble(view) {
  const r = view?.running;
  if (r?.left_out?.length) return `run, part ${r.part}: left out: ${r.left_out.join('; ')}`;
  return view?.error ? `the run ended: ${view.error}` : '';
}

let view = null, nodes = null, drawn = '', told = '';

const send = async (body) => {
  try {
    const r = await jsonPost('/run', body), j = await r.json();
    if (!r.ok) return void melde(j.text ?? j.fehler ?? `run: ${r.status}`, true);
    if (j.hint) melde(j.hint, true);
    showRun(j.run);
  } catch (e) { melde(`run: ${e.message}`, true); }
};
const setEntries = (entries) => send({ aktion: 'set', line: lineOf(entries) });

function key(cls, text, title, click) {
  const b = el('button', `tb ${cls}`, text);
  b.type = 'button'; b.title = title;
  b.addEventListener('click', click);
  return b;
}

function build() {
  const root = $('#run');
  if (!root) return null;
  const open = key('run-open', 'RUN', 'The run: named parts over all places, one after the other', () => {
    root.classList.toggle('open');
    if (root.classList.contains('open')) loadRun();
    draw();
  });
  const status = el('span', 'run-status');
  const go = key('run-go tb-bestaetigen', 'GO', 'Start the run on the next bar', () => send({ aktion: 'go' }));
  const again = key('run-again', 'AGAIN', 'Play this part once more', () => send({ aktion: 'again' }));
  const next = key('run-next', 'NEXT', 'Leave this part on the next bar', () => send({ aktion: 'next' }));
  const out = key('run-out', 'OUT', 'Leave the run; what plays goes on', () => send({ aktion: 'out' }));
  const line = el('input', 'run-line');
  line.type = 'text'; line.spellcheck = false; line.placeholder = 'A 2x, break 1x, B 3x   or   2x1 1x2 1x3';
  line.setAttribute('aria-label', 'the line of the run');
  line.addEventListener('keydown', (e) => {
    e.stopPropagation();   // typing is not playing
    if (e.key === 'Enter') { send({ aktion: 'set', line: line.value }); line.blur(); }
    if (e.key === 'Escape') { line.value = view?.line ?? ''; line.blur(); }
  });
  const end = key('run-end', 'END: HOLD', 'What happens after the last part: hold it, stop, or start again', () => send({ aktion: 'set', end: END_NEXT[view?.end ?? 'hold'] }));
  const entries = el('div', 'run-entries'), shelf = el('div', 'run-shelf');
  const editor = el('div', 'run-editor'), row = el('div', 'run-row');
  row.append(line, end);
  editor.append(row, entries, shelf);
  root.append(open, status, go, again, next, out, editor);
  return { root, open, status, go, again, next, out, line, end, entries, shelf };
}

// the chips: the entries (a click plays from there) and the shelf of parts to put behind them
function chips() {
  const list = view?.entries ?? [];
  nodes.entries.replaceChildren(...list.map((e, i) => {
    const box = el('span', 'run-entry');
    box.append(
      key('run-part tb-klein', e.part, `${view.parts?.[e.part] ?? `pattern ${e.part} of the groove machines`}. Click: play from here, on the next bar`,
        () => send({ aktion: 'jump', index: i })),
      key('run-count tb-klein', `${e.times}x`, 'How many times; click to change', () =>
        setEntries(list.map((x, k) => (k === i ? { ...x, times: COUNTS.find((n) => n > x.times) ?? 1 } : x)))),
      key('run-remove tb-klein', '×', 'Take this entry out', () => setEntries(list.filter((_, k) => k !== i))),
    );
    return box;
  }));
  const names = [...Object.keys(view?.parts ?? {}), ...(view?.patterns ?? []).map(String)];
  nodes.shelf.replaceChildren(
    ...names.map((n) => key('run-add tb-klein', `+ ${n}`, view.parts?.[n] ?? `pattern ${n} of the groove machines`, () => setEntries([...list, { part: n, times: 1 }]))),
    key('run-keep tb-klein', '+ NOW', 'Keep what plays now (machine patterns and streams) as a new part and put it at the end',
      () => send({ aktion: 'keep', append: true })),
  );
}

function draw() {
  if (!nodes) return;
  const r = view?.running ?? null, open = nodes.root.classList.contains('open');
  nodes.open.classList.toggle('an', !!r);
  nodes.status.textContent = runStatus(view);
  nodes.status.hidden = !r;
  nodes.status.title = r?.left_out?.join('; ') ?? '';
  nodes.status.classList.toggle('soon', !!r && r.bars_left <= 1);   // the change is on the next bar line
  nodes.go.hidden = !!r || !(view?.entries?.length);
  nodes.again.hidden = nodes.next.hidden = nodes.out.hidden = !r;
  if (!open) return;
  if (document.activeElement !== nodes.line) nodes.line.value = view?.line ?? '';
  nodes.end.textContent = END_KEYS[view?.end ?? 'hold'];
  // the chips are rebuilt only when they differ: a key must not vanish under the hand on every bar
  const what = JSON.stringify([view?.entries, view?.parts, view?.patterns]);
  if (what !== drawn) { drawn = what; chips(); }
  [...nodes.entries.children].forEach((c, i) => c.classList.toggle('now', !!r && r.index === i));
}

export function showRun(v) {
  if (!v) return;
  view = v;
  nodes ??= build();
  if (nodes) nodes.root.hidden = false;
  draw();
  // once per news: the same trouble is not said again on every bar
  const trouble = runTrouble(v);
  if (trouble && trouble !== told) melde(trouble, true);
  told = trouble;
}

export async function loadRun() {
  try {
    const r = await fetch('/run');
    if (r.ok) showRun(await r.json());
  } catch { /* the server is away; the next stream connect reads again */ }
}

// The practice room on the page: the PRACTICE key of the header and a band at the bottom while practising (exercise, channels, one sentence, the
// count, the lamp). The band lies over the page, nothing below it moves. State: GET /practice once, then /strom; the server runs the exercise.
import { $, el, postJson } from './page_state.js';

const SAY_MS = 8000;   // a sentence without practice (a refusal, "left") stays this long

let band = null, away = 0;

function build() {
  const b = el('section', 'practice-band');
  b.id = 'practice-band'; b.hidden = true; b.setAttribute('aria-label', 'Practice room');
  const head = el('div', 'practice-head');
  head.append(el('strong', 'practice-name'), el('span', 'practice-how'));
  const say = el('div', 'practice-say');
  say.setAttribute('role', 'status');
  const keys = el('div', 'practice-keys');
  const next = el('button', 'tb', 'NEXT EXERCISE'), leave = el('button', 'tb', 'LEAVE');
  next.type = leave.type = 'button';
  next.dataset.practice = 'next'; leave.dataset.practice = 'stop';
  keys.append(next, leave);
  b.append(el('span', 'practice-lamp'), head, el('div', 'practice-count'), say, keys);
  b.addEventListener('click', (e) => { const k = e.target.closest('[data-practice]'); if (k) ask(k.dataset.practice); });
  document.body.append(b);
  return b;
}

async function ask(aktion) {
  try { const r = await postJson('/practice', { aktion }); if (r.ok) practiceChanged(r.j); } catch { /* the header indicators show a lost server */ }
}

export function practiceChanged(v) {
  band ??= build();
  clearTimeout(away);
  band.hidden = !v.active && !v.sentence;
  if (!v.active && v.sentence) away = setTimeout(() => { band.hidden = true; }, SAY_MS);
  band.classList.toggle('practice-off', !v.active);
  band.dataset.lamp = v.lamp;
  band.querySelector('.practice-name').textContent = v.active ? `${v.name} · level ${v.level}` : 'Practice';
  band.querySelector('.practice-how').textContent = v.how;
  band.querySelector('.practice-count').textContent = v.count ? String(v.count) : '';
  const say = band.querySelector('.practice-say');
  say.textContent = v.sentence;
  say.dataset.clean = String(v.clean);
  $('#t-practice')?.setAttribute('aria-pressed', String(v.active));
}

$('#t-practice')?.addEventListener('click', (e) => ask(e.currentTarget.getAttribute('aria-pressed') === 'true' ? 'next' : 'start'));
fetch('/practice').then((r) => r.json()).then((v) => { if (v.active) practiceChanged(v); }).catch(() => {});

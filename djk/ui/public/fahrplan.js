// The visible plan in the header: what the AI will do next, one sentence per block, and the NOT key. The row is there only while a plan is.
// The state comes from GET /fahrplan and the `fahrplan` events of the page stream (stream.js sends every event as 'djk:ereignis'); the countdown is
// counted here from the beat clock.
import { proTaktJetzt } from './bar_live.js';
import { postJson, el } from './page_state.js';

const WARUM = { stopp_cypher: 'Stop Cypher', abbruch: 'the AI called off its moves', stille: 'everything was silenced', uhr: 'the clock stopped', neustart: 'the studio restarted', halt: 'the AI held it' };
const BARS = (n) => `${n} ${n === 1 ? 'bar' : 'bars'}`;
const HOEHE = [0, 44, 47, 51, 55, 60];   // height of a block in the row by its energy (the lowest still holds two lines and the bars)

const reihe = document.getElementById('fahrplan');
let plan = null, takt = null;

const setze = (id, text) => { const e = reihe.querySelector(`#fpl-${id}`); e.textContent = text; e.hidden = text === ''; };

function zeige() {
  // the row stays as long as the plan runs, so it never pops out and in under his hand when the next step is laid late; the server ends a plan
  // that stayed empty, and then the header is as before
  const sichtbar = !!plan && (plan.offen > 0 || plan.zustand === 'laeuft');
  reihe.hidden = !sichtbar;
  if (!sichtbar) return;
  const [next, ...danach] = plan.voraus, laeuft = plan.zustand === 'laeuft', gehalten = plan.zustand === 'gehalten';
  const bis = (start) => (laeuft && start !== null && takt !== null ? Math.max(0, start - takt) : null);
  const n = next ? bis(next.start_takt) : null;
  reihe.dataset.zustand = plan.zustand;
  setze('akt', next?.akt || plan.laeuft?.akt || '');
  setze('wann', gehalten ? `held: ${WARUM[plan.halt_grund] ?? 'stopped'}` : !laeuft ? 'ready:' : !next ? '' : n === null ? 'next:' : n === 0 ? 'now:' : `in ${BARS(n)}:`);
  setze('satz', next ? next.text : 'nothing planned');
  const rest = plan.laeuft && takt !== null ? Math.max(0, plan.laeuft.bis_takt - takt) : 0;
  setze('jetzt', gehalten ? 'Nothing starts on its own. Press START.' : !laeuft ? 'Press START.' : !next ? 'Everything keeps sounding.'
    : plan.laeuft && rest > 0 ? `running now: ${plan.laeuft.text} · ${BARS(rest)} left` : '');
  reihe.querySelector('#fpl-lauf').style.width = `${n === null ? 0 : Math.round((1 - Math.min(16, n) / 16) * 100)}%`;
  reihe.querySelector('#fpl-folge').replaceChildren(...danach.slice(0, 3).map((s) => {
    const k = el('div', 'fpl-schritt'), in_ = bis(s.start_takt);
    k.style.height = `${HOEHE[s.energie] ?? HOEHE[3]}px`;
    k.title = s.text;
    k.append(el('span', 'fpl-text', s.text), el('span', 'fpl-bars', in_ === null ? BARS(s.takte) : `in ${BARS(in_)}`));
    return k;
  }));
  const nein = reihe.querySelector('#fpl-not');
  nein.disabled = !next;
  nein.querySelector('small').textContent = next?.statt ? 'swap step' : 'drop step';
  reihe.querySelector('#fpl-start').hidden = laeuft;
  reihe.querySelector('#fpl-leer').hidden = laeuft;
}

async function hole() {
  try {
    const r = await fetch('/fahrplan');
    if (!r.ok) return;
    plan = await r.json();
    takt = plan.takt;
    zeige();
  } catch { /* the page server is away: the header keeps what it shows */ }
}

async function schicke(e, pfad, daten) {
  e.currentTarget.blur();   // Space and Enter stay what they are in the studio: they must not press this key again
  try { await postJson(pfad, daten); } catch { /* the next event or reading shows the state */ }
  await hole();
}

if (reihe) {
  reihe.querySelector('#fpl-not').addEventListener('click', (e) => schicke(e, '/fahrplan/taste', { taste: 'not' }));
  reihe.querySelector('#fpl-start').addEventListener('click', (e) => schicke(e, '/fahrplan', { aktion: 'los' }));
  reihe.querySelector('#fpl-leer').addEventListener('click', (e) => schicke(e, '/fahrplan', { aktion: 'leer' }));
  window.addEventListener('djk:ereignis', (e) => {
    const { a, f } = e.detail ?? {};
    if (a === 'fahrplan') { plan = f; takt = f.takt; zeige(); }
    else if (a === 'stand') hole();
    else if (a === '/uhr' && typeof f?.beat === 'number') {
      const jetzt = Math.floor(f.beat / proTaktJetzt()) + 1;
      if (jetzt !== takt) { takt = jetzt; zeige(); }
    }
  });
  hole();
}

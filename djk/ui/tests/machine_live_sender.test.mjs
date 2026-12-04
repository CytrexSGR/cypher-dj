// Live knob turns: throttled per knob, last value always sent, one request in flight per knob; the pop-up passes place and track.
import test, { before, mock } from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

let neuerLiveSender, neuerNotenSender;
const lives = () => attrappe.anrufe.filter((a) => a.url === '/maschine/live');
const warte = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };

before(async () => {
  installiere({ html: '', antworten: { 'POST /maschine/live': { j: { ok: true } } } });
  ({ neuerLiveSender, neuerNotenSender } = await import('../public/maschine/write.js'));
});

test('ten turns inside 30 ms: the first goes at once, then one request per 30 ms, the last value always', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    attrappe.anrufe.length = 0;
    const s = neuerLiveSender({ melde: () => {} });
    for (let i = 1; i <= 10; i++) s.sende(1, 3, 'k9', i / 10);
    await warte();
    assert.equal(lives().length, 1);
    assert.deepEqual(lives()[0].koerper, { platz: 1, spur: 3, param: 'k9', wert: 0.1 });
    mock.timers.tick(29); await warte();
    assert.equal(lives().length, 1, 'inside the 30 ms nothing more');
    mock.timers.tick(1); await warte();
    assert.equal(lives().length, 2);
    assert.equal(lives()[1].koerper.wert, 1, 'the last value');
    mock.timers.tick(100); await warte();
    assert.equal(lives().length, 2, 'nothing pending: nothing sent');
  } finally { mock.timers.reset(); }
});

test('two knobs are throttled independently', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    attrappe.anrufe.length = 0;
    const s = neuerLiveSender({ melde: () => {} });
    s.sende(1, 1, 'cutoff', 0.2); s.sende(1, 1, 'decay', 0.4); s.sende(1, 2, 'cutoff', 0.6);
    await warte();
    assert.equal(lives().length, 3);
  } finally { mock.timers.reset(); }
});

test('a refusal is shown once with the server text', async () => {
  attrappe.antworten['POST /maschine/live'] = { code: 400, j: { ok: false, text: 'spur_bereich' } };
  const meldungen = [];
  const s = neuerLiveSender({ melde: (t, f) => meldungen.push([t, f]), frist: 0 });
  s.sende(1, 1, 'cutoff', 0.2); await warte();
  s.sende(1, 1, 'cutoff', 0.3); await warte();
  assert.deepEqual(meldungen, [['spur_bereich', true]]);
});

test('note sender keeps every on and off in order', async () => {
  const orig = globalThis.fetch, offen = [];
  const reihe = [];
  globalThis.fetch = (url, opt) => {
    const k = JSON.parse(opt.body);
    reihe.push(`${k.spur}:${k.ton}:${k.vel}`);
    return new Promise((ok) => offen.push(() => ok({ ok: true, json: async () => ({ ok: true }) })));
  };
  try {
    const s = neuerNotenSender({ melde: () => {} });
    s.an(1, 2, 40, 100); s.an(1, 2, 43, 100); s.aus(1, 2, 40); s.aus(1, 2, 43); s.an(1, 3, 36, 127);
    await warte();
    assert.deepEqual(reihe, ['2:40:100', '3:36:127'], 'one in flight per (place, track); another track is independent');
    while (offen.length) { offen.shift()(); await warte(); }
    assert.deepEqual(reihe, ['2:40:100', '3:36:127', '2:43:100', '2:40:0', '2:43:0'], 'nothing merged, nothing dropped, call order');
  } finally { globalThis.fetch = orig; }
});

test('note sender shows a refusal at most once per second and still sends every off', async () => {
  const orig = globalThis.fetch, reihe = [], meldungen = [];
  globalThis.fetch = async (url, opt) => { reihe.push(JSON.parse(opt.body).vel); return { ok: false, json: async () => ({ ok: false, text: 'no clock' }) }; };
  try {
    const s = neuerNotenSender({ melde: (t, f) => meldungen.push([t, f]) });
    s.an(1, 1, 40, 100); s.aus(1, 1, 40); s.an(1, 1, 41, 100); s.aus(1, 1, 41);
    await warte();
    assert.deepEqual(reihe, [100, 0, 100, 0]);
    assert.deepEqual(meldungen, [['no clock', true]]);
  } finally { globalThis.fetch = orig; }
});

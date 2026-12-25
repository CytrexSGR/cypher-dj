// TAKT face part 2: parameter pages from the panel, kit, locks (also through the lock partners of Cutoff/Reso/Volume/Pan), live turns.
// Runs the real face on the DOM stand-in. Elements are compared with `a === b`, never with assert.equal.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

let panelListe = {}, baueTaktFace, vergissPanel, neuerSchreiber, proj, stand, face, wurzelKnoten, spurNr, liveAufrufe, meldungen, panelAntwort;
const warte = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const notenPosts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/noten');
const posts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/zelle');
const alle = (s) => wurzelKnoten.querySelectorAll(s);
const eins = (s) => wurzelKnoten.querySelectorAll(s)[0];
const trig = (i) => alle('button.tk-trig')[i];
const druecke = (b, opt = {}) => { b.dispatch('pointerdown', {}); b.dispatch('pointerup', opt); };
const knopfDe = (nr) => eins(`.tk-knopf[data-regler="k${nr}"]`);
const zieh = (k, von, nach) => { k.dispatch('pointerdown', { clientY: von, pointerId: 1 }); for (const y of [].concat(nach)) k.dispatch('pointermove', { clientY: y }); k.dispatch('pointerup', {}); };
const lane = (z, nr) => (z.huellkurven ?? []).find((h) => h.ziel === `geraet.k${nr}`);
const frischeZelle = () => ({ id: 'z1', name: 'P1', farbe: 0, art: 'midi', laenge_beats: 8, noten: [
  { id: 'a', ton: 36, vel: 110, beat: 0, laenge: 0.25 }, { id: 'c', ton: 40, vel: 90, beat: 1, laenge: 0.25 }, { id: 'd', ton: 43, vel: 90, beat: 1.5, laenge: 0.25 }] });
const ctl = (nr, label) => ({ id: `c${nr}`, type: 'knob', label, bind: { param: `k${nr}` } });
const PANEL = {
  panel: {
    pages: [{ id: 'src', title: 'SRC' }, { id: 'fltr', title: 'FLTR' }, { id: 'amp', title: 'AMP' }],
    sections: [
      { id: 's1', page: 'src', controls: [ctl(1, 'Osc A')] },
      { id: 's2', page: 'fltr', controls: [ctl(9, 'Cutoff'), ctl(11, 'Drive'), ctl(12, 'Wobble')] },
      { id: 's3', page: 'amp', controls: [ctl(23, 'Volume')] },
    ],
  },
  regler: { 9: { rastet: 0, vorgabe: 0.6 }, 11: { rastet: 1, vorgabe: 0.3 }, 12: { rastet: 0, vorgabe: 0.4 }, 1: { rastet: 1, vorgabe: 0.5 }, 23: { rastet: 0, vorgabe: 0.5 } },
};

async function aufbau({ zelle = frischeZelle(), panel = { j: PANEL }, graphen = [], panele = {} } = {}) {
  face?.schliesse();
  vergissPanel();
  panelAntwort = panel; panelListe = panele;
  const spuren = [1, 2, 3].map((nr) => ({ id: `s${nr}`, nr, ausgang: { art: 'gruppe', id: 'g1' }, mzellen: Array(16).fill(null), ...(graphen[nr - 1] !== null ? { geraet: { art: 'intern', name: 'bk', graph: graphen[nr - 1] ?? 'takt-stimme', parameter: {} } } : {}) }));   // undefined: the TAKT voice, null: a device without a graph
  spuren[2].mzellen[0] = zelle;
  proj = { spuren };
  stand = { gruppe_id: 'g1', typ: 'takt16', raster: 'takt', lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: 0 } };
  spurNr = 3; liveAufrufe = []; meldungen = [];
  attrappe.anrufe.length = 0;
  const schreiber = neuerSchreiber({ melde: () => {}, nachher: async () => {} });
  wurzelKnoten = new attrappe.body.constructor('div');
  const ctx = { platz: 1, typ: 'takt16', projekt: () => proj, stand: () => stand, editMuster: () => 1, spur: () => spurNr, sende: schreiber.sende,
    melde: (t, f) => meldungen.push([t, f]), beat: () => 0, bpm: () => 124, live: (k, v) => liveAufrufe.push([k, v]) };
  face = baueTaktFace(wurzelKnoten, ctx);
  face.zeichne();
  await warte();
}

before(async () => {
  installiere({ html: '', antworten: {
    'POST /maschine/zelle': (k) => { proj.spuren[k.spur - 1].mzellen[k.slot - 1] = { ...k.zelle, id: k.zelle.id ?? 'neu' }; return { j: { ok: true } }; },
    'POST /maschine/noten': (k) => {   // a note diff: weg ids leave, dazu notes get ids; the answer is slim: rev and the changed cell
      const sp = proj.spuren[k.spur - 1], alt = sp.mzellen[k.slot - 1], raus = new Set(k.weg);
      sp.mzellen[k.slot - 1] = { ...alt, noten: alt.noten.filter((n) => !raus.has(n.id)).concat(k.dazu.map((n, i) => ({ ...n, id: `d${i}` }))) };
      return { j: { ok: true, rev: 1, zellen: [{ spur: k.spur, slot: k.slot, zelle: structuredClone(sp.mzellen[k.slot - 1]) }] } };   // slim answer
    },
    'GET /graphen/panel': () => panelListe[new URL(attrappe.anrufe.at(-1).url, 'http://x').searchParams.get('name')] ?? panelAntwort,
  } });
  ({ baueTaktFace, vergissPanel } = await import('../public/maschine/bar.js'));
  ({ neuerSchreiber } = await import('../public/maschine/write.js'));
});

test('the panel is read once; the FLTR page shows its knob names; unlatched knobs are marked kit only', async () => {
  await aufbau();
  assert.equal(attrappe.anrufe.filter((a) => a.url.startsWith('/graphen/panel')).length, 1);
  assert.equal(alle('.tk-pknoepfe[data-pseite="fltr"] .tk-knopf-name').map((n) => n.textContent).join(','), 'Cutoff,Drive,Wobble');
  assert.ok(!eins('.tk-pknoepfe[data-pseite="fltr"]').hidden);
  assert.ok(knopfDe(12).classList.contains('nicht-lockbar'));
  assert.equal(knopfDe(12).title, 'Wobble: kit only (not latched in the voice)');
  assert.ok(!knopfDe(11).classList.contains('nicht-lockbar'));
  assert.ok(!knopfDe(9).classList.contains('nicht-lockbar'), 'Cutoff locks through its partner');
  assert.equal(knopfDe(11).getAttribute('aria-valuenow'), '0.30', 'shows the panel default');
});

test('a drag without a held step: live per move, ONE write of regler.k11 at pointer up', async () => {
  await aufbau();
  zieh(knopfDe(11), 100, [90, 80, 70]);
  assert.equal(liveAufrufe.length, 3);
  assert.ok(liveAufrufe.every(([k]) => k === 'k11'));
  assert.equal(posts().length, 0, 'nothing written during the drag');
  await warte();
  assert.equal(posts().length, 1);
  const z = posts()[0].koerper.zelle;
  assert.equal(z.regler.k11, liveAufrufe[2][1]);
  assert.ok(z.regler.k11 > 0.3);
  assert.equal(z.huellkurven, undefined);
  assert.equal(z.noten.length, 3, 'notes untouched');
});

test('hold step 4 and drag knob 11: ONE write, a lane geraet.k11 with the new value on step 4 and the kit value on the other trigs; no live call', async () => {
  await aufbau();
  druecke(trig(4), { shiftKey: true });
  zieh(knopfDe(11), 100, [90, 70]);
  assert.equal(liveAufrufe.length, 0, 'a lock is not heard as a base change');
  await warte();
  assert.equal(posts().length, 1);
  const z = posts()[0].koerper.zelle;
  assert.equal(z.regler?.k11, undefined, 'the kit is untouched');
  const l = lane(z, 11);
  const bei = (beat) => l.punkte.find((q) => Math.abs(q.beat - beat) < 1e-9).wert;
  assert.ok(Math.abs(bei(1) - 0.5) < 1e-9, 'step 4 holds the turned value');
  assert.ok(Math.abs(bei(0) - 0.3) < 1e-9 && Math.abs(bei(1.5) - 0.3) < 1e-9, 'other trig steps hold the kit value (panel default)');
  assert.equal(l.punkte.length, 3);
  assert.ok(trig(4).classList.contains('lock'));
  assert.ok(!trig(0).classList.contains('lock'));
  assert.equal(knopfDe(11).getAttribute('aria-valuenow'), '0.50', 'shows the lock of the held step');
});

test('double click with a held locked step removes the lock; the lane is gone when it was the last', async () => {
  await aufbau();
  druecke(trig(4), { shiftKey: true });
  zieh(knopfDe(11), 100, [70]); await warte();
  assert.ok(lane(posts().at(-1).koerper.zelle, 11));
  attrappe.anrufe.length = 0;
  knopfDe(11).dispatch('dblclick', {}); await warte();
  assert.equal(posts().length, 1);
  assert.equal(lane(posts()[0].koerper.zelle, 11), undefined);
  assert.ok(!trig(4).classList.contains('lock'));
});

test('double click without a held step sets the kit to the panel default (and sends it live)', async () => {
  await aufbau();
  zieh(knopfDe(11), 100, [70]); await warte();
  attrappe.anrufe.length = 0; liveAufrufe.length = 0;
  knopfDe(11).dispatch('dblclick', {}); await warte();
  assert.equal(posts().length, 1);
  assert.equal(posts()[0].koerper.zelle.regler.k11, 0.3);
  assert.deepEqual(liveAufrufe.at(-1), ['k11', 0.3]);
});

test('knob 12 is not latched: with a held step nothing is written and the message shows; without a held step it sets the kit', async () => {
  await aufbau();
  druecke(trig(4), { shiftKey: true });
  zieh(knopfDe(12), 100, [70]); await warte();
  assert.equal(posts().length, 0);
  assert.deepEqual(meldungen.at(-1), ['Wobble cannot be locked; release the trig to change the kit', true]);
  assert.equal(knopfDe(12).getAttribute('aria-valuenow'), '0.40', 'the knob went back');
  eins('.tk-face').dispatch('keydown', { key: 'Escape' });
  zieh(knopfDe(12), 100, [70]); await warte();
  assert.equal(posts().length, 1);
  assert.ok(posts()[0].koerper.zelle.regler.k12 > 0.4);
});

test('Cutoff with a held step locks through k42: an offset against k9, neutral 0.5 on the other trigs', async () => {
  await aufbau();
  druecke(trig(4), { shiftKey: true });
  zieh(knopfDe(9), 100, [70]); await warte();
  assert.equal(posts().length, 1);
  const z = posts()[0].koerper.zelle;
  assert.equal(lane(z, 9), undefined, 'k9 itself gets no lane');
  const l = lane(z, 42);
  const bei = (beat) => l.punkte.find((q) => Math.abs(q.beat - beat) < 1e-9).wert;
  assert.ok(bei(1) > 0.5, 'the cutoff went up: positive offset');
  assert.equal(bei(0), 0.5);
  assert.equal(bei(1.5), 0.5);
  assert.equal(z.regler?.k9, undefined);
  assert.ok(trig(4).classList.contains('lock'));
  assert.ok(Math.abs(Number(knopfDe(9).getAttribute('aria-valuenow')) - 0.8) < 0.01, 'the knob shows k9 + the offset of the held step');
  assert.equal(liveAufrufe.length, 0);
});

test('Volume without a held step is the kit of k23 and is heard live', async () => {
  await aufbau();
  zieh(knopfDe(23), 100, [130]); await warte();
  assert.deepEqual(liveAufrufe.map(([k]) => k), ['k23']);
  assert.ok(posts()[0].koerper.zelle.regler.k23 < 0.5);
});

test('a trig added after a locked step gets the kit value in the lane, not the previous lock', async () => {
  await aufbau();
  druecke(trig(4), { shiftKey: true });
  zieh(knopfDe(11), 100, [70]); await warte();
  eins('.tk-face').dispatch('keydown', { key: 'Escape' });
  attrappe.anrufe.length = 0;
  druecke(trig(9)); await warte();   // a real new trig (beat 2.25)
  const l2 = lane(posts()[0].koerper.zelle, 11);
  const neu = l2.punkte.find((q) => Math.abs(q.beat - 2.25) < 1e-9);
  assert.ok(neu && Math.abs(neu.wert - 0.3) < 1e-9, 'the new trig holds the kit value');
  assert.ok(Math.abs(l2.punkte.find((q) => Math.abs(q.beat - 1) < 1e-9).wert - 0.5) < 1e-9, 'the old lock stays');
  assert.equal(l2.punkte.length, 4);
});

test('a 404 panel: the five pages show the text, TRIG keeps working', async () => {
  await aufbau({ panel: { code: 404, j: { fehler: 'no panel' } } });
  assert.equal(alle('.tk-pknoepfe').length, 0);
  assert.equal(eins('.tk-panelhinweis').textContent, 'No panel for this instrument');
  assert.ok(!eins('.tk-knoepfe').hidden);
  assert.ok(!eins('.tk-trigseite').hidden);
  druecke(trig(9)); await warte();
  assert.equal(notenPosts().length, 1, 'a new trig on an existing cell is a note diff');
});

const panelFetches = () => attrappe.anrufe.filter((a) => a.url.startsWith('/graphen/panel')).map((a) => a.url);

test('panel follows the track\'s graph', async () => {
  await aufbau({ graphen: ['takt-stimme', 'hydra', undefined], panele: { hydra: { j: { panel: { pages: [{ id: 'src', title: 'SRC' }], sections: [
    { id: 'h', page: 'src', controls: [ctl(5, 'Rate')] }] }, regler: { 5: { rastet: 1, vorgabe: 0.2 } } } } } });
  spurNr = 2; attrappe.anrufe.length = 0; face.zeichne(); await warte();
  assert.deepEqual(panelFetches(), ['/graphen/panel?name=hydra']);
  assert.equal(alle('.tk-pknoepfe[data-pseite="src"] .tk-knopf-name').map((n) => n.textContent).join(','), 'Rate', 'only the knobs of hydra');
  assert.equal(alle('.tk-knopf[data-regler="k9"]').length, 0, 'the knobs of the old graph are gone');
  spurNr = 1; attrappe.anrufe.length = 0; face.zeichne(); await warte();
  assert.deepEqual(panelFetches(), [], 'the TAKT panel was cached by the first read');
  assert.equal(alle('.tk-pknoepfe[data-pseite="fltr"] .tk-knopf-name').map((n) => n.textContent).join(','), 'Cutoff,Drive,Wobble');
  spurNr = 2; face.zeichne(); await warte();
  assert.deepEqual(panelFetches(), [], 'switching back fetches nothing new');
});

test('tk graph uses the TAKT panel and its lock partners', async () => {
  await aufbau({ graphen: [undefined, undefined, 'tk-abc123'] });
  assert.deepEqual(panelFetches(), ['/graphen/panel?name=takt-stimme']);
  druecke(trig(4), { shiftKey: true });
  zieh(knopfDe(9), 100, [70]); await warte();
  assert.ok(lane(posts()[0].koerper.zelle, 42), 'Cutoff locks through k42');
  assert.equal(lane(posts()[0].koerper.zelle, 9), undefined);
});

test('a lock on another graph is the plain lane of the latched knob', async () => {
  const panel = { j: { panel: { pages: [{ id: 'fltr', title: 'FLTR' }], sections: [{ id: 'h', page: 'fltr', controls: [ctl(9, 'Tone')] }] },
    regler: { 9: { rastet: 1, vorgabe: 0.6 } } } };
  await aufbau({ graphen: [undefined, undefined, 'hydra'], panele: { hydra: panel } });
  druecke(trig(4), { shiftKey: true });
  zieh(knopfDe(9), 100, [70]); await warte();
  const z = posts()[0].koerper.zelle;
  assert.ok(lane(z, 9), 'k9 gets its own lane');
  assert.equal(lane(z, 42), undefined, 'no partner lane');
});

test('a lock on k42..k45 of another graph is the plain lane and the kit works', async () => {
  const k = (nr, name) => ({ id: 'c' + nr, type: 'knob', label: name, bind: { param: 'k' + nr } });
  const panel = { j: { panel: { pages: [{ id: 'mod', title: 'MOD' }], sections: [{ id: 'h', page: 'mod', controls: [k(42, 'Wob'), k(43, 'Dep')] }] },
    regler: { 42: { rastet: 1, vorgabe: 0.8 }, 43: { rastet: 1, vorgabe: 0.2 } } } };
  await aufbau({ graphen: [undefined, undefined, 'synth-mono'], panele: { 'synth-mono': panel } });
  zieh(knopfDe(42), 100, [30]); await warte();   // kit
  const zk = posts()[0].koerper.zelle;
  assert.ok(zk.regler?.k42 !== undefined && zk.regler.k42 !== 0.8, 'the kit value is written, not swallowed');
  attrappe.anrufe.length = 0;
  druecke(trig(4), { shiftKey: true });
  zieh(knopfDe(43), 100, [70]); await warte();
  const z = posts()[0].koerper.zelle;
  assert.ok(lane(z, 43), 'k43 gets its own lane');
  assert.equal(lane(z, 43).punkte.find((q) => Math.abs(q.beat - 0) < 1e-9)?.wert, 0.2, 'unlocked trigs hold the kit value, not 0.5');
});

test('a device without a graph shows the sentence, not the TAKT knobs', async () => {
  await aufbau({ graphen: [undefined, undefined, null] });
  assert.equal(panelFetches().length, 0);
  assert.equal(alle('.tk-pknoepfe').length, 0);
  assert.equal(eins('.tk-panelhinweis').textContent, 'No panel for this instrument');
});

test('a panel with other page names fills the five pages in panel order', async () => {
  const k = (nr) => ({ id: 'c' + nr, type: 'knob', label: 'N' + nr, bind: { param: 'k' + nr } });
  const panel = { j: { panel: { pages: [{ id: 'main', title: 'Main' }, { id: 'perc', title: 'Perc' }], sections: [
    { id: 'a', page: 'main', controls: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(k) }, { id: 'b', page: 'perc', controls: [20, 21].map(k) }] }, regler: {} } };
  await aufbau({ graphen: [undefined, undefined, 'drums-808'], panele: { 'drums-808': panel } });
  assert.equal(alle('.tk-pknoepfe .tk-knopf[data-regler]').length, 12);
  assert.ok(knopfDe(21));
});

test('graph without panel keeps the trig page', async () => {
  await aufbau({ graphen: [undefined, undefined, 'nopanel'], panele: { nopanel: { code: 404, j: { fehler: 'no panel' } } } });
  assert.equal(alle('.tk-pknoepfe').length, 0);
  assert.equal(eins('.tk-panelhinweis').textContent, 'No panel for this instrument');
  assert.ok(!eins('.tk-trigseite').hidden);
  druecke(trig(9)); await warte();
  assert.equal(notenPosts().length, 1);
});

test('a selector of the panel is a select: it shows the sounding choice, a pick is heard and written as the kit of the cell, a held trig locks it', async () => {
  const panel = { j: { panel: { sections: [{ id: 'h', controls: [ctl(1, 'Pitch'),
    { id: 'm', type: 'selector', label: 'Mode', bind: { param: 'k9' }, options: ['Siren', 'Zap', 'Horn', 'Noise'], default: 0 }] }] }, regler: { 9: { rastet: 1, vorgabe: 0 } } } };
  await aufbau({ graphen: [undefined, undefined, 'dub-siren'], panele: { 'dub-siren': panel } });
  const wahl = () => eins('.tk-knopf-box[data-regler="k9"] select');
  assert.deepEqual(wahl().querySelectorAll('option').map((o) => o.textContent), ['Siren', 'Zap', 'Horn', 'Noise']);
  assert.equal(wahl().value, '0');
  wahl().value = '2'; wahl().dispatch('change'); await warte();
  assert.deepEqual(liveAufrufe, [['k9', 2 / 3]]);
  assert.equal(posts().length, 1);
  assert.equal(posts()[0].koerper.zelle.regler.k9, 2 / 3);
  assert.equal(wahl().value, '2');
  attrappe.anrufe.length = 0; liveAufrufe.length = 0;
  druecke(trig(4), { shiftKey: true });
  wahl().value = '1'; wahl().dispatch('change'); await warte();
  assert.equal(liveAufrufe.length, 0, 'a lock is not heard as a base change');
  const l = lane(posts()[0].koerper.zelle, 9);
  assert.equal(l.punkte.find((q) => Math.abs(q.beat - 1) < 1e-9).wert, 1 / 3);
  assert.equal(l.punkte.find((q) => Math.abs(q.beat) < 1e-9).wert, 2 / 3, 'the other trigs hold the kit');
  assert.equal(wahl().value, '1', 'the held step shows its lock');
});

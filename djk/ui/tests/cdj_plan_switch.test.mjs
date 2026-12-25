// CDJ page: a plan that finishes after another stick was selected belongs to the stick it was made for. It is not shown (and EXPORT not offered) under
// the other one. Stand-in DOM and API; the real page in Chrome is cdj_page.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';

const { baueSeite } = await import('../public/cdj/cdj.js');   // before the stand-in: without a document the module does not boot a page
const { installiere } = await import('./helpers/pages_mock.mjs');
installiere({});

const stick = (id) => ({ id, name: `stick ${id}`, zustand: 'da', da: true, schreibbar: true, rev: 1, mount: `/m/${id}`, plan_hash: null });
const planOf = (id) => ({ id, neu: [{ sha: '1'.repeat(64), titel: `only on ${id}`, kuenstler: null, groesse: 5 }], geaendert: [], entfernt: [], gleich: 0, abgelehnt: [], hinweise: {}, bytes: { neu: 5, frei_danach: 5 } });

function page() {
  const wurzel = { sticks: document.createElement('div'), detail: document.createElement('div'), meldung: document.createElement('div') };
  let answer;
  const api = {
    get: async (p) => {
      if (p === '/cdj/sticks') return { code: 200, j: { sticks: [stick('A'), stick('B')] } };
      const id = /^\/cdj\/stick\/(\w+)/.exec(p)[1];
      if (p.endsWith('/zuordnung')) return { code: 200, j: { zuordnung: { saetze: [], listen: [], shas: [], optionen: {}, rev: 1 }, angebot: { sammlungen: [] }, tracks: [] } };
      if (p.endsWith('/plan')) return { code: 404, j: { fehler: 'plan_fehlt' } };
      return { code: 200, j: { stick: stick(id), inhalt: null } };
    },
    post: () => new Promise((ok) => { answer = ok; }),
  };
  const seite = baueSeite({ doc: document, wurzel, api, bestaetige: async () => true, zeit: { setTimeout: () => 0, clearTimeout: () => {} } });
  const key = (rolle) => wurzel.detail.querySelector(`[data-rolle="${rolle}"]`);
  return { seite, wurzel, key, answer: (r) => answer(r) };
}

test('the plan of stick A that arrives while B is selected is not taken over; B can plan again', async () => {
  const t = page();
  await t.seite.ladeSticks();
  await t.seite.waehle('A');
  const running = t.seite.planen();
  await t.seite.waehle('B');
  assert.equal(t.key('plan-knopf').disabled, true, 'one plan at a time');
  t.answer({ code: 200, j: { plan: planOf('A') } });
  await running;
  assert.equal(t.seite.stand().plan, null);
  assert.equal(t.key('plan-ansicht'), null, 'no lists of A under B');
  assert.equal(t.key('export-knopf').disabled, true);
  assert.equal(t.key('plan-knopf').disabled, false, 'B is redrawn and can plan');
});

test('an error of stick A is not shown under B; switching back to A still shows A\'s fresh plan', async () => {
  const t = page();
  await t.seite.ladeSticks();
  await t.seite.waehle('A');
  let running = t.seite.planen();
  await t.seite.waehle('B');
  t.answer({ code: 409, j: { fehler: 'stick_weg', text: 'The stick is gone' } });
  await running;
  assert.equal(t.wurzel.meldung.textContent, '');
  await t.seite.waehle('A');
  running = t.seite.planen();
  await t.seite.waehle('B');
  await t.seite.waehle('A');
  t.answer({ code: 200, j: { plan: planOf('A') } });
  await running;
  assert.equal(t.seite.stand().plan.id, 'A');
});

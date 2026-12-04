// The confirm dialog of the dock (dock/bestaetigen.js): focus starts on CANCEL, Enter confirms, Escape cancels, a click on a button answers, Tab stays inside, the overlay is gone afterwards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestaetige } from '../public/dock/bestaetigen.js';

// a tiny document: elements with children, listeners, focus
function el(tag) {
  const e = { tag, children: [], dataset: {}, attrs: {}, ls: {}, className: '', textContent: '' };
  e.append = (...k) => { for (const c of k) { c.eltern = e; e.children.push(c); } };
  e.remove = () => { if (e.eltern) e.eltern.children = e.eltern.children.filter((c) => c !== e); e.eltern = null; };
  e.setAttribute = (k, v) => { e.attrs[k] = v; };
  e.addEventListener = (t, f) => { (e.ls[t] ??= []).push(f); };
  e.focus = () => { doc.activeElement = e; };
  e.click = () => (e.ls.click ?? []).forEach((f) => f({ target: e }));
  return e;
}
const alle = (e) => [e, ...e.children.flatMap(alle)];
let doc;
function neu() {
  doc = { body: el('body'), activeElement: null, ls: {}, createElement: el };
  doc.addEventListener = (t, f) => { (doc.ls[t] ??= []).push(f); };
  doc.removeEventListener = (t, f) => { doc.ls[t] = (doc.ls[t] ?? []).filter((x) => x !== f); };
  const opener = el('button'); doc.activeElement = opener;
  return opener;
}
const taste = (key) => { const e = { key, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {}, stopImmediatePropagation() {} }; (doc.ls.keydown ?? []).forEach((f) => f(e)); return e; };
const knopf = (n) => alle(doc.body).find((e) => e.dataset.frage === n);

test('the dialog opens with focus on CANCEL and shows the question', async () => {
  neu();
  const p = bestaetige('Remove the effect Echo?', { doc });
  assert.equal(doc.activeElement, knopf('nein'));
  assert.ok(alle(doc.body).some((e) => e.textContent === 'Remove the effect Echo?'));
  assert.equal(knopf('ja').textContent, 'DELETE');
  taste('Escape'); assert.equal(await p, false);
});

test('Enter confirms, even while the focus sits on CANCEL', async () => {
  neu();
  const p = bestaetige('Delete?', { doc });
  const e = taste('Enter');
  assert.equal(await p, true);
  assert.ok(e.prevented, 'the button default does not answer a second time');
  assert.equal(alle(doc.body).filter((x) => x.className === 'w-frage-huelle').length, 0, 'the overlay is gone');
  assert.equal((doc.ls.keydown ?? []).length, 0, 'the key listener is gone');
});

test('Escape cancels, the buttons answer, Tab cycles between the two, focus returns to the opener', async () => {
  const opener = neu();
  let p = bestaetige('Delete?', { doc });
  taste('Tab'); assert.equal(doc.activeElement, knopf('ja'));
  taste('Tab'); assert.equal(doc.activeElement, knopf('nein'));
  taste('Escape');
  assert.equal(await p, false);
  assert.equal(doc.activeElement, opener);
  p = bestaetige('Delete?', { doc }); knopf('ja').click(); assert.equal(await p, true);
  p = bestaetige('Delete?', { doc }); knopf('nein').click(); assert.equal(await p, false);
});

test('without a document the answer is no (never an unasked delete)', async () => {
  assert.equal(await bestaetige('Delete?', { doc: {} }), false);
});

test('a second ask while a dialog is open answers no and opens nothing', async () => {
  neu();
  const p = bestaetige('Delete?', { doc });
  assert.equal(await bestaetige('Delete?', { doc }), false);
  assert.equal(alle(doc.body).filter((e) => e.dataset.frage === 'ja').length, 1);
  taste('Enter'); assert.equal(await p, true);
  const q = bestaetige('Again?', { doc }); taste('Escape'); assert.equal(await q, false);
});

// Drafts of the listening bench: intake (strict, deduplicated, hidden), queueing on a running bench, and what a verdict does to a draft.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bankAufbau, entwurf, WARTE } from './support/hoerbank_attrappen.mjs';

const mit = (t, o = {}) => bankAufbau(t, { entwuerfe: true, ...o });
const ids = (r) => r.angelegt.map((x) => x.id);

test('a draft is stored hidden: not in the library list, but in the draft list, with an entwurf id', (t) => {
  const s = mit(t);
  const r = s.lager.nimmAuf([entwurf('Dusty Square'), entwurf('Wet Bell', { werte: { knob2: 0.7 } })]);
  assert.deepEqual(ids(r), ['entwurf:baukasten/dusty-square', 'entwurf:baukasten/wet-bell']);
  assert.equal(r.doppelt.length, 0); assert.equal(r.abgelehnt.length, 0);
  assert.equal(s.speicher.liste({ geraet: 'baukasten' }).length, 0, 'the library does not list a draft');
  assert.equal(s.lager.liste().length, 2);
  assert.ok(fs.existsSync(path.join(s.speicher.nutzer, '.entwuerfe', 'baukasten', 'dusty-square.preset.json')));
  assert.equal(s.lager.speicher.lies('nutzer', 'baukasten', 'dusty-square').autor, 'cypher');
});

test('a bad draft is refused with its reason and never stops the others', (t) => {
  const s = mit(t, { renderer: { verweigert: ['entwurf:baukasten/no-render'] } });
  const r = s.lager.nimmAuf([
    entwurf('Fine', { werte: { knob2: 0.11 } }),
    { ...entwurf('Wrong Graph'), graph: 'no-such-graph' },
    entwurf('Ghost Knob', { werte: { knob60: 0.5 } }),
    { ...entwurf('Bad Word'), beschreibung: { ...entwurf('x').beschreibung, genre: ['not-a-genre'] } },
    entwurf('Out Of Range', { werte: { knob1: 3 } }),
    entwurf('No Render', { werte: { knob2: 0.12 } }),
  ]);
  assert.deepEqual(ids(r), ['entwurf:baukasten/fine']);
  const grund = Object.fromEntries(r.abgelehnt.map((x) => [x.name, x.grund]));
  assert.equal(grund['Wrong Graph'], 'graph_unbekannt');
  assert.equal(grund['Ghost Knob'], 'knopf_ohne_regler');
  assert.equal(grund['Bad Word'], 'beschreibung_ungueltig');
  assert.equal(grund['Out Of Range'], 'wert_ungueltig');
  assert.equal(grund['No Render'], 'vorhoeren_nicht_moeglich');
  assert.ok(r.abgelehnt.every((x) => x.text));
  assert.deepEqual(s.lager.liste().map((e) => e.slug), ['fine'], 'a refused draft leaves no file');
  assert.throws(() => s.lager.nimmAuf([]), (e) => e.fehler === 'entwuerfe_ungueltig');
  assert.throws(() => s.lager.nimmAuf('x'), (e) => e.fehler === 'entwuerfe_ungueltig');
});

test('the same sound is reported as doppelt: against the library, against an earlier draft and inside one call', (t) => {
  const s = mit(t);
  const e = entwurf('Library Sound');
  s.speicher.speichere({ ...e, geraet: 'baukasten' });
  const frisch = { werte: { knob3: 0.77 } };
  const r = s.lager.nimmAuf([{ ...e, name: 'Same Again' }, entwurf('Fresh', frisch), entwurf('Fresh Twin', frisch), entwurf('Other', { werte: { knob3: 0.9 } })]);
  assert.deepEqual(r.doppelt, [{ name: 'Same Again', id: 'nutzer:baukasten/library-sound' }, { name: 'Fresh Twin', id: 'entwurf:baukasten/fresh' }]);
  assert.deepEqual(ids(r), ['entwurf:baukasten/fresh', 'entwurf:baukasten/other']);
  const spaeter = s.lager.nimmAuf([entwurf('Fresh Later', frisch)]);
  assert.deepEqual(spaeter.doppelt, [{ name: 'Fresh Later', id: 'entwurf:baukasten/fresh' }], 'a draft that is already waiting is not built twice');
});

test('a name that is taken among the drafts gets a number', (t) => {
  const s = mit(t);
  s.lager.nimmAuf([entwurf('Pad')]);
  const r = s.lager.nimmAuf([entwurf('Pad', { werte: { knob2: 0.4 } })]);
  assert.deepEqual(ids(r), ['entwurf:baukasten/pad-2']);
  assert.equal(r.angelegt[0].name, 'Pad 2');
});

test('drafts start a bench that is not running, and are plain places in its queue', async (t) => {
  const s = mit(t);
  const ids1 = ids(s.lager.nimmAuf([entwurf('One'), entwurf('Two', { werte: { knob2: 0.6 } })]));
  const st = await s.bank.entwurfEinreihen(ids1);
  assert.equal(st.aktiv, true); assert.equal(st.anzahl, 2); assert.equal(st.spielt, true);
  assert.equal(st.aktuell.id, 'entwurf:baukasten/one'); assert.equal(st.aktuell.herkunft, 'entwurf'); assert.equal(st.aktuell.name, 'One');
  assert.equal(st.aktuell.bereit, true);
  assert.deepEqual(s.renderer.aufrufe.slice(0, 2), ['entwurf:baukasten/one', 'entwurf:baukasten/two']);
  await assert.rejects(() => s.bank.entwurfEinreihen(['nutzer:rb338/alpha']), (e) => e.grund === 'ids_ungueltig');
});

test('drafts joining a running bench go to the end and do not disturb what plays; at the end of the queue the bench moves on to them', async (t) => {
  const s = mit(t);
  await s.bank.start({ ids: s.ids.slice(0, 2) });
  await s.bank.weiter();
  const neu = ids(s.lager.nimmAuf([entwurf('Late')]));
  const st = await s.bank.entwurfEinreihen(neu);
  assert.equal(st.index, 1); assert.equal(st.anzahl, 3); assert.equal(st.aktuell.name, 'Bravo');
  const nochmal = await s.bank.entwurfEinreihen(neu);
  assert.equal(nochmal.anzahl, 3, 'an id already in the queue is not added twice');
  await s.bank.urteil('behalten'); await WARTE(5);
  assert.equal((await s.bank.stand()).aktuell.id, 'entwurf:baukasten/late');
  const ende = await s.bank.urteil('verwerfen');
  assert.equal(ende.fertig, true);
  const mehr = ids(s.lager.nimmAuf([entwurf('Later Still', { werte: { knob2: 0.3 } })]));
  const weiter = await s.bank.entwurfEinreihen(mehr);
  assert.equal(weiter.fertig, false); assert.equal(weiter.aktuell.id, 'entwurf:baukasten/later-still'); assert.equal(weiter.spielt, true);
});

test('behalten keeps a draft: it becomes a user preset of Cypher, its verdict follows, the draft is gone and the queue names the new preset', async (t) => {
  const s = mit(t);
  const [id] = ids(s.lager.nimmAuf([entwurf('Keeper')]));
  await s.bank.entwurfEinreihen([id]);
  const r = await s.bank.urteil('behalten', 'warm and dirty');
  assert.deepEqual(r.befoerdert, { von: id, nach: 'nutzer:baukasten/keeper' });
  const p = s.speicher.lies('nutzer', 'baukasten', 'keeper');
  assert.equal(p.autor, 'cypher'); assert.equal(p.graph, 'amiga'); assert.equal(p.werte.knob1, 0.2);
  assert.equal(s.lager.liste().length, 0, 'the draft left the draft store');
  assert.equal(s.urteile.roh(id), null);
  assert.equal(s.urteile.roh('nutzer:baukasten/keeper').urteil, 'behalten');
  assert.equal(s.urteile.roh('nutzer:baukasten/keeper').notiz, 'warm and dirty');
  assert.deepEqual(s.bank.warteschlange(), ['nutzer:baukasten/keeper']);
  assert.equal(r.zaehlung.behalten, 1);
  const wieder = s.lager.nimmAuf([entwurf('Keeper Copy')]);
  assert.deepEqual(wieder.doppelt, [{ name: 'Keeper Copy', id: 'nutzer:baukasten/keeper' }], 'a kept sound is not built again');
});

test('a kept draft leaves the draft store whoever wrote its file: one without the author mark is not offered again', async (t) => {
  const s = mit(t);
  const r = s.lager.speicher.speichere({ ...entwurf('Unsigned'), geraet: 'baukasten' });   // as a script writes it: no autor
  const id = `entwurf:baukasten/${r.slug}`;
  await s.bank.entwurfEinreihen([id]);
  assert.equal((await s.bank.urteil('behalten')).befoerdert.nach, 'nutzer:baukasten/unsigned');
  assert.deepEqual(s.lager.liste(), []);
});

test('behalten with a taken library name numbers the preset', async (t) => {
  const s = mit(t);
  s.speicher.speichere({ ...entwurf('Taken'), geraet: 'baukasten', werte: { knob4: 0.9 } });
  const [id] = ids(s.lager.nimmAuf([entwurf('Taken')]));
  await s.bank.entwurfEinreihen([id]);
  const r = await s.bank.urteil('behalten');
  assert.equal(r.befoerdert.nach, 'nutzer:baukasten/taken-2');
  assert.equal(s.speicher.lies('nutzer', 'baukasten', 'taken-2').name, 'Taken 2');
});

test('ueberarbeiten and verwerfen leave the draft on disk with its verdict; only the library is never touched', async (t) => {
  const s = mit(t);
  const [a, b] = ids(s.lager.nimmAuf([entwurf('Rework'), entwurf('Drop', { werte: { knob2: 0.8 } })]));
  await s.bank.entwurfEinreihen([a, b]);
  const u1 = await s.bank.urteil('ueberarbeiten', 'less buzz');
  assert.equal(u1.befoerdert, undefined);
  const u2 = await s.bank.urteil('verwerfen');
  assert.equal(u2.befoerdert, undefined);
  assert.deepEqual(s.lager.liste().map((e) => e.slug).sort(), ['drop', 'rework']);
  assert.equal(s.urteile.roh(a).urteil, 'ueberarbeiten'); assert.equal(s.urteile.roh(b).urteil, 'verwerfen');
  assert.equal(s.speicher.liste({ geraet: 'baukasten' }).length, 0);
  const wieder = s.lager.nimmAuf([entwurf('Rework Again')]);
  assert.equal(wieder.doppelt.length, 1, 'a sound the listener already heard is not offered again');
});

test('a bench without a draft store refuses drafts', async (t) => {
  const s = bankAufbau(t);
  await assert.rejects(() => s.bank.entwurfEinreihen(['entwurf:baukasten/x']), (e) => e.grund === 'keine_entwuerfe');
});

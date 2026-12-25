// The Hoerbank queue: start by ids, filter or unheard only; prefetch order; verdict then next; output choice and the live-set guard.
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { bankAufbau, WARTE } from './support/hoerbank_attrappen.mjs';
import { HoerbankFehler } from '../presets/hoerbank.ts';
import { klangHash } from '../presets/hoerbank_urteile.ts';
import { benchOutputFile } from '../presets/bench_output.ts';

const grund = (g) => (e) => e instanceof HoerbankFehler && e.grund === g;

test('start by ids queues them in the given order, plays the first as a loop on the headphones and reports the position', async (t) => {
  const x = bankAufbau(t);
  const s = await x.bank.start({ ids: [x.ids[2], x.ids[0], x.ids[1]] });
  assert.equal(s.aktiv, true); assert.equal(s.index, 0); assert.equal(s.anzahl, 3);
  assert.equal(s.aktuell.id, x.ids[2]); assert.equal(s.aktuell.name, 'Charlie');
  assert.equal(s.ausgang, 'kopfhoerer'); assert.equal(s.spielt, true);
  assert.equal(x.kopf.gespielt.length, 1); assert.equal(x.laut.gespielt.length, 0);
  assert.deepEqual(x.kopf.zuletzt, { pfad: '/cache/nutzer_rb338_charlie.wav', typ: 'loop', sha: `k-${x.ids[2]}`, bpm: 128 });
  assert.deepEqual(s.aktuell.genre, ['techno']); assert.equal(s.aktuell.art, 'bass'); assert.ok(s.aktuell.text);
  assert.equal(s.aktuell.bpm, 128); assert.equal(s.aktuell.lufs_i, -18);
});

test('the next previews are rendered ahead, one at a time, current first; a jump re-orders the work', async (t) => {
  const x = bankAufbau(t, { voraus: 2, renderer: { verzoegerung: 10 } });
  await x.bank.start({ ids: x.ids });
  await WARTE(80);
  assert.deepEqual(x.renderer.aufrufe.slice(0, 3), [x.ids[0], x.ids[1], x.ids[2]]);
  const vorher = x.renderer.aufrufe.length;
  await x.bank.gehe(4);
  await WARTE(80);
  const neu = x.renderer.aufrufe.slice(vorher);
  assert.equal(neu[0], x.ids[4], 'the preset jumped to is rendered first');
  assert.ok(!neu.includes(x.ids[3]) || neu.indexOf(x.ids[3]) > 0);
  const s = await x.bank.stand();
  assert.ok(s.vorrat >= 0);
});

test('a verdict is stored and the next preset starts at once; the last verdict ends the queue', async (t) => {
  const x = bankAufbau(t);
  await x.bank.start({ ids: x.ids.slice(0, 3) });
  let s = await x.bank.urteil('behalten', 'nice');
  assert.equal(s.index, 1); assert.equal(s.aktuell.name, 'Bravo'); assert.equal(s.spielt, true);
  assert.equal(x.kopf.gespielt.at(-1).sha, `k-${x.ids[1]}`);
  assert.equal(s.bewertet, 1); assert.equal(s.zaehlung.behalten, 1);
  const k0 = klangHash(x.speicher.lies('nutzer', 'rb338', 'alpha'));
  assert.equal(x.urteile.aktuell(x.ids[0], k0).notiz, 'nice');
  s = await x.bank.urteil('ueberarbeiten');
  s = await x.bank.urteil('verwerfen', 'noisy');
  assert.equal(s.fertig, true); assert.equal(s.aktuell, null); assert.equal(s.spielt, false);
  assert.equal(s.bewertet, 3);
  await assert.rejects(x.bank.urteil('behalten'), grund('leere_liste'));
  s = await x.bank.zurueck();
  assert.equal(s.fertig, false); assert.equal(s.aktuell.name, 'Charlie'); assert.equal(s.aktuell.urteil.urteil, 'verwerfen'); assert.equal(s.aktuell.urteil.aktuell, true);
});

test('bad verdicts are refused and nothing changes', async (t) => {
  const x = bankAufbau(t);
  await x.bank.start({ ids: x.ids });
  await assert.rejects(x.bank.urteil('gut'), grund('urteil_ungueltig'));
  assert.deepEqual(x.urteile.alle(), []);
  assert.equal((await x.bank.stand()).index, 0);
});

test('navigation: next, previous, goto, stay inside the queue; stop and play toggle without moving', async (t) => {
  const x = bankAufbau(t);
  await x.bank.start({ ids: x.ids });
  let s = await x.bank.weiter(); assert.equal(s.index, 1);
  s = await x.bank.zurueck(); assert.equal(s.index, 0);
  s = await x.bank.zurueck(); assert.equal(s.index, 0, 'previous at the start stays');
  s = await x.bank.gehe(3); assert.equal(s.index, 3); assert.equal(s.aktuell.name, 'Delta');
  await assert.rejects(x.bank.gehe(9), grund('index_ungueltig'));
  s = await x.bank.umschalten(); assert.equal(s.spielt, false); assert.equal(s.index, 3);
  const n = x.kopf.gespielt.length;
  s = await x.bank.weiter(); assert.equal(s.index, 4); assert.equal(s.spielt, false, 'stopped stays stopped when moving');
  assert.equal(x.kopf.gespielt.length, n);
  s = await x.bank.umschalten(); assert.equal(s.spielt, true); assert.equal(x.kopf.gespielt.length, n + 1);
  s = await x.bank.weiter(); assert.equal(s.fertig, true);
});

test('start by filter lists what the list shows; nur_ungehoert leaves out current verdicts but keeps presets whose sound changed', async (t) => {
  const x = bankAufbau(t);
  let s = await x.bank.start({ filter: { genre: ['house'] } });
  assert.deepEqual(x.bank.warteschlange(), [x.ids[1], x.ids[3]]);
  await x.bank.ende();
  x.urteile.setze(x.ids[0], klangHash(x.speicher.lies('nutzer', 'rb338', 'alpha')), 'behalten', '');
  x.urteile.setze(x.ids[1], 'f'.repeat(64), 'behalten', 'old sound');
  s = await x.bank.start({ nur_ungehoert: true, filter: {} });
  assert.deepEqual(x.bank.warteschlange(), x.ids.slice(1));
  await x.bank.ende();
  await assert.rejects(x.bank.start({ filter: { q: 'no-such-word-anywhere' } }), grund('leere_liste'));
  await assert.rejects(x.bank.start({ ids: ['../x'] }), grund('ids_ungueltig'));
});

test('presets of a device without a preview are left out of the queue; a start with nothing left says why', async (t) => {
  const x = bankAufbau(t, { renderer: { silent: ['hall'] } });
  const hall = 'werk:hall/vocal-hall', factory = path.join(x.speicher.werk, 'reverb');
  fs.mkdirSync(factory, { recursive: true });
  fs.copyFileSync(new URL('../presets/factory/reverb/vocal-hall.preset.json', import.meta.url), path.join(factory, 'vocal-hall.preset.json'));
  const s = await x.bank.start({ ids: [hall, x.ids[0]] });
  assert.equal(s.anzahl, 1); assert.equal(s.aktuell.id, x.ids[0]); assert.deepEqual(s.uebersprungen, []);
  await x.bank.urteil('behalten');
  await assert.rejects(x.bank.start({ ids: [hall, x.ids[0]], nur_ungehoert: true }), (e) => e.grund === 'leere_liste' && /has your verdict; 1 of this list cannot be heard/.test(e.text));
  await assert.rejects(x.bank.start({ ids: [x.ids[0]], nur_ungehoert: true }), (e) => /every sound of this list has your verdict$/.test(e.text));
});

test('a discarded preset is not queued by a filter, but by id it can be heard again', async (t) => {
  const x = bankAufbau(t);
  x.urteile.setze(x.ids[2], klangHash(x.speicher.lies('nutzer', 'rb338', 'charlie')), 'verwerfen', '');
  await x.bank.start({ filter: {} });
  assert.ok(!x.bank.warteschlange().includes(x.ids[2]));
  await x.bank.ende();
  await x.bank.start({ ids: [x.ids[2]] });
  assert.deepEqual(x.bank.warteschlange(), [x.ids[2]]);
});

test('unknown ids are reported, presets that cannot be previewed or rendered are skipped and listed', async (t) => {
  const x = bankAufbau(t, { renderer: { verweigert: ['nutzer:rb338/alpha'], scheitert: ['nutzer:rb338/bravo'] } });
  let s = await x.bank.start({ ids: ['nutzer:rb338/nope', x.ids[0], x.ids[1], x.ids[2]] });
  assert.equal(s.anzahl, 3);
  assert.equal(s.aktuell.id, x.ids[2], 'the first two could not be heard: the bench landed on the first one that can');
  assert.deepEqual(s.uebersprungen.map((u) => [u.id, u.grund]).sort(), [['nutzer:rb338/alpha', 'vorhoeren_nicht_moeglich'], ['nutzer:rb338/bravo', 'render_fehlgeschlagen'], ['nutzer:rb338/nope', 'preset_unbekannt']].sort());
  assert.equal(x.kopf.gespielt.length, 1);
});

test('output: headphones when connected, else speakers; a chosen output wins; changing it moves the preview', async (t) => {
  const x = bankAufbau(t, { kopfhoerer: false });
  let s = await x.bank.start({ ids: x.ids });
  assert.equal(s.ausgang, 'lautsprecher'); assert.equal(x.laut.gespielt.length, 1); assert.equal(x.kopf.gespielt.length, 0);
  x.kopf.kopfhoerer = true;
  s = await x.bank.ausgangWechseln('kopfhoerer');
  assert.equal(s.ausgang, 'kopfhoerer'); assert.equal(x.kopf.gespielt.length, 1);
  assert.ok(x.laut.gestoppt > 0, 'the speakers fell silent');
  s = await x.bank.ausgangWechseln('auto');
  assert.equal(s.ausgang_gewaehlt, null);
  await assert.rejects(x.bank.ausgangWechseln('bluetooth'), grund('ausgang_unbekannt'));
});

test('the output chosen last is used again by the next session and after a restart; auto forgets it', async (t) => {
  const x = bankAufbau(t, { memory: true });
  assert.equal((await x.bank.start({ ids: x.ids })).ausgang, 'kopfhoerer', 'nothing chosen yet: headphones when connected');
  assert.equal((await x.bank.ausgangWechseln('lautsprecher')).ausgang, 'lautsprecher');
  await x.bank.ende();
  assert.equal((await x.bank.stand()).ausgang, 'lautsprecher');
  let s = await x.bank.start({ ids: x.ids });
  assert.equal(s.ausgang, 'lautsprecher'); assert.equal(s.spielt, true); assert.equal(s.ausgang_gewaehlt, null, 'remembered, not chosen in this session');
  assert.equal(benchOutputFile(x.speicher.nutzer).read(), 'lautsprecher', 'on disk: a restart of the server reads it');
  await x.bank.ausgangWechseln('auto');
  assert.equal(benchOutputFile(x.speicher.nutzer).read(), null);
  await x.bank.ende();
  s = await x.bank.start({ ids: x.ids });
  assert.equal(s.ausgang, 'kopfhoerer');
});

test('remembered speakers step back for headphones while a live set runs through the master, and an agent output for one session is not remembered', async (t) => {
  const x = bankAufbau(t, { memory: true, klingt: true });
  x.memory.write('lautsprecher');
  let s = await x.bank.start({ ids: x.ids });
  assert.equal(s.ausgang, 'kopfhoerer'); assert.equal(s.spielt, true);
  await x.bank.ende(); x.live.an = false;
  s = await x.bank.start({ ids: x.ids, ausgang: 'kopfhoerer' });
  assert.equal(s.ausgang, 'kopfhoerer'); assert.equal(x.memory.read(), 'lautsprecher');
});

test('a damaged output memory means nothing chosen', (t) => {
  const x = bankAufbau(t, { memory: true });
  fs.writeFileSync(path.join(x.speicher.nutzer, 'bench_output.json'), '{"output": 7');
  assert.equal(benchOutputFile(x.speicher.nutzer).read(), null);
});

test('headphones chosen but not connected: nothing plays and the reason is in the state', async (t) => {
  const x = bankAufbau(t, { kopfhoerer: false });
  const { VorhoerFehler } = await import('../prelisten.ts');
  x.kopf.spiele = async () => { throw new VorhoerFehler(409, 'kein_kopfhoerer'); };
  const s = await x.bank.start({ ids: x.ids, ausgang: 'kopfhoerer' });
  assert.equal(s.spielt, false); assert.equal(s.grund, 'kein_kopfhoerer'); assert.equal(s.kopfhoerer_da, false);
});

test('no output at all: the state says kein_ausgang', async (t) => {
  const x = bankAufbau(t, { kopfhoerer: false, ohneLautsprecher: true });
  const s = await x.bank.start({ ids: x.ids });
  assert.equal(s.spielt, false); assert.equal(s.grund, 'kein_ausgang'); assert.equal(s.lautsprecher_da, false);
  await assert.rejects(x.bank.ausgangWechseln('lautsprecher'), grund('kein_lautsprecher'));
});

test('guard: speakers are refused while the master carries a live set, headphones never', async (t) => {
  const x = bankAufbau(t, { kopfhoerer: false, klingt: true });
  let s = await x.bank.start({ ids: x.ids });
  assert.equal(s.spielt, false); assert.equal(s.grund, 'master_belegt'); assert.equal(s.master_belegt, true);
  assert.equal(x.laut.gespielt.length, 0, 'nothing reached the speakers');
  x.kopf.kopfhoerer = true;
  s = await x.bank.ausgangWechseln('kopfhoerer');
  assert.equal(s.spielt, true); assert.equal(s.ausgang, 'kopfhoerer'); assert.equal(s.grund, null);
  s = await x.bank.ausgangWechseln('lautsprecher');
  assert.equal(s.spielt, false); assert.equal(s.grund, 'master_belegt'); assert.equal(x.laut.gespielt.length, 0);
});

test('guard: a live set that starts while a speaker preview plays stops it within the watch interval', async (t) => {
  const x = bankAufbau(t, { kopfhoerer: false });
  let s = await x.bank.start({ ids: x.ids });
  assert.equal(s.spielt, true); assert.equal(s.ausgang, 'lautsprecher');
  const stopps = x.laut.gestoppt;
  x.live.an = true;
  await WARTE(120);
  assert.ok(x.laut.gestoppt > stopps, 'the speaker previewer was stopped by the watcher');
  s = await x.bank.stand();
  assert.equal(s.spielt, false); assert.equal(s.grund, 'master_belegt'); assert.equal(s.index, 0, 'the queue stays where it was');
  x.live.an = false;
  s = await x.bank.spiele();
  assert.equal(s.spielt, true, 'play again once the master is free');
});

test('a live set does not matter for headphones playing', async (t) => {
  const x = bankAufbau(t, { klingt: true });
  const s = await x.bank.start({ ids: x.ids });
  assert.equal(s.spielt, true); assert.equal(s.ausgang, 'kopfhoerer');
  await WARTE(80);
  assert.equal((await x.bank.stand()).spielt, true);
});

test('headphones unplugged during playback: the state says it stopped', async (t) => {
  const x = bankAufbau(t);
  await x.bank.start({ ids: x.ids });
  x.kopf.kopfhoerer = false;
  const s = await x.bank.stand();
  assert.equal(s.spielt, false); assert.equal(s.grund, 'kein_kopfhoerer');
});

test('every call without a running session is refused keine_sitzung; ende clears the queue and stops both outputs', async (t) => {
  const x = bankAufbau(t);
  for (const f of ['weiter', 'zurueck', 'spiele', 'stopp', 'umschalten']) await assert.rejects(x.bank[f](), grund('keine_sitzung'));
  await assert.rejects(x.bank.urteil('behalten'), grund('keine_sitzung'));
  assert.equal((await x.bank.stand()).aktiv, false);
  await x.bank.start({ ids: x.ids });
  const s = await x.bank.ende();
  assert.equal(s.aktiv, false); assert.deepEqual(x.bank.warteschlange(), []);
  assert.ok(x.kopf.beendet >= 1);
});

test('a note typed after the key updates the verdict of the preset it belongs to', async (t) => {
  const x = bankAufbau(t);
  await x.bank.start({ ids: x.ids });
  await assert.rejects(x.bank.notiz('too early'), grund('kein_urteil'));
  await x.bank.urteil('behalten', '');
  await x.bank.zurueck();
  await x.bank.notiz('good after all');
  assert.equal(x.urteile.roh(x.ids[0]).notiz, 'good after all');
  assert.equal(x.urteile.roh(x.ids[0]).urteil, 'behalten');
});

test('a verdict that names the preset the page saw is refused when the bench has moved on; without a name it rates the current one', async (t) => {
  const x = bankAufbau(t);
  await x.bank.start({ ids: x.ids.slice(0, 3) });
  await x.bank.weiter();   // the page still shows ids[0] when its key arrives
  await assert.rejects(x.bank.urteil('behalten', '', x.ids[0]), grund('preset_gewechselt'));
  assert.equal(x.urteile.roh(x.ids[0]), null); assert.equal(x.urteile.roh(x.ids[1]), null);
  const s = await x.bank.urteil('behalten', '', x.ids[1]);
  assert.equal(s.index, 2); assert.equal(s.zaehlung.behalten, 1);
});

test('stand carries a window of the queue around the current place (index, id, name, verdict) so the page can offer a jump', async (t) => {
  const x = bankAufbau(t);
  let s = await x.bank.start({ ids: x.ids });
  assert.deepEqual(s.warteschlange.map((e) => e.index), [0, 1, 2, 3, 4]);
  assert.deepEqual(s.warteschlange.map((e) => e.name), ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo']);
  assert.deepEqual(s.warteschlange.map((e) => e.id), x.ids);
  assert.equal(s.warteschlange.every((e) => e.urteil === null), true);
  s = await x.bank.urteil('verwerfen');
  assert.equal(s.warteschlange[0].urteil, 'verwerfen', 'the verdict of an earlier place is shown');
  assert.equal(s.warteschlange[1].urteil, null);
  s = await x.bank.gehe(4);
  assert.equal(s.index, 4);
  assert.ok(s.warteschlange.some((e) => e.index === 4) && s.warteschlange.some((e) => e.index === 1), 'a few places before the current one stay listed');
});

// The page sends a request per key press and waits for none of them; a browser holds six open requests, so each one must get its answer
test('skipping faster than the renders, and ending the bench, answers every request', async (t) => {
  const x = bankAufbau(t, { namen: Array.from({ length: 12 }, (_, i) => `P${String(i).padStart(2, '0')}`), renderer: { verzoegerung: 40 } });
  let offen = 0;
  const zaehle = (p) => { offen++; return p.finally(() => offen--); };
  const alle = [zaehle(x.bank.start({ ids: x.ids }))];
  await WARTE(5);
  for (let i = 0; i < 7; i++) { alle.push(zaehle(x.bank.weiter())); await WARTE(2); }
  await WARTE(10);
  assert.equal(offen, 1, 'only the request for the current preset still waits for its render');
  alle.push(zaehle(x.bank.ende()));
  await Promise.all(alle);
  alle.push(zaehle(x.bank.start({ ids: x.ids })));
  await WARTE(5);
  await zaehle(x.bank.stopp());
  await WARTE(5);
  assert.equal(offen, 0, 'stop answers the waiting start');
});

// The agent reworks a preset while the bench is open: the old render must not be played (and rated) as the new sound
test('a preset overwritten while the bench is open is rendered again before it plays', async (t) => {
  const x = bankAufbau(t);
  await x.bank.start({ ids: [x.ids[0]] });
  await WARTE(20);
  const g = x.speicher.lies('nutzer', 'rb338', 'alpha');
  x.speicher.speichere({ name: 'Alpha', geraet: 'rb338', werte: { cutoff: 2400 }, beschreibung: g.beschreibung }, { ueberschreiben: true });
  const s = await x.bank.spiele();
  assert.deepEqual(x.renderer.aufrufe.filter((id) => id === x.ids[0]).length, 2);
  assert.equal(s.aktuell.bereit, true);
});

const ueberschreibeAlpha = (x) => {
  const g = x.speicher.lies('nutzer', 'rb338', 'alpha');
  x.speicher.speichere({ name: 'Alpha', geraet: 'rb338', werte: { cutoff: 2400 }, beschreibung: g.beschreibung }, { ueberschreiben: true });
  return klangHash(x.speicher.lies('nutzer', 'rb338', 'alpha'));
};

test('a verdict on a preset overwritten while it played is refused and the new sound plays; then it counts', async (t) => {
  const x = bankAufbau(t);
  await x.bank.start({ ids: [x.ids[0], x.ids[1]] });
  const neu = ueberschreibeAlpha(x);
  await assert.rejects(x.bank.urteil('verwerfen', '', x.ids[0]), grund('preset_geaendert'));
  assert.deepEqual(x.urteile.alle(), [], 'nothing stored for a sound nobody heard');
  assert.equal(x.renderer.aufrufe.filter((id) => id === x.ids[0]).length, 2, 'rendered again');
  const s = await x.bank.stand();
  assert.equal(s.aktuell.id, x.ids[0]); assert.equal(s.spielt, true);
  await x.bank.urteil('verwerfen', '', x.ids[0]);
  assert.equal(x.urteile.aktuell(x.ids[0], neu).urteil, 'verwerfen');
});

test('the same on the way back to a preset that was heard before it changed, also with the preview stopped', async (t) => {
  const x = bankAufbau(t);
  await x.bank.start({ ids: [x.ids[0], x.ids[1]] });
  await x.bank.gehe(1);
  ueberschreibeAlpha(x);
  await x.bank.gehe(0, false);
  await assert.rejects(x.bank.urteil('behalten', '', x.ids[0]), grund('preset_geaendert'));
  assert.deepEqual(x.urteile.alle(), []);
  assert.equal((await x.bank.stand()).spielt, true, 'the new sound is played');
});

test('a preset overwritten during its first render is rendered again before anyone hears it', async (t) => {
  const x = bankAufbau(t, { renderer: { verzoegerung: 80 }, voraus: 0 });
  const render = x.renderer.vorhoer;
  let nr = 0;
  x.renderer.vorhoer = async (id, opt) => { const n = ++nr; return { ...await render(id, opt), schluessel: `render-${n}` }; };
  const start = x.bank.start({ ids: [x.ids[0]] });
  await WARTE(20);
  ueberschreibeAlpha(x);
  await start;
  assert.deepEqual(x.kopf.gespielt.map((e) => e.sha), ['render-2'], 'only the render of the new sound is heard');
});

test('stand: the queue window is bounded for a long queue and keeps the current place inside', async (t) => {
  const namen = Array.from({ length: 60 }, (_, i) => `P${String(i).padStart(2, '0')}`);
  const x = bankAufbau(t, { namen });
  let s = await x.bank.start({ ids: x.ids });
  assert.ok(s.warteschlange.length <= 16, String(s.warteschlange.length));
  assert.equal(s.warteschlange[0].index, 0);
  s = await x.bank.gehe(40);
  assert.ok(s.warteschlange.length <= 16);
  assert.ok(s.warteschlange.some((e) => e.index === 40));
  assert.equal(s.warteschlange.every((e, i, a) => i === 0 || e.index === a[i - 1].index + 1), true, 'consecutive places');
  s = await x.bank.gehe(59);
  assert.ok(s.warteschlange.some((e) => e.index === 59));
});

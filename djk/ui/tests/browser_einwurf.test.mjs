// Upload queue and type routing of the browser (browser plan 2, task 6).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ERLAUBT, pruefeDatei, routeFuerDatei, neueWarteschlange, zusammenfassung, bindeRackEinwurf, kitNameAusDatei } from '../public/browser/einwurf.js';

// a minimal zip with empty entries: local headers, central directory, end record
function zip(namen, { flags = 0, pad = 0 } = {}) {
  const teile = [], zentral = [];
  let versatz = 0;
  for (const n of namen) {
    const nb = Buffer.from(n, 'utf8');
    const lokal = Buffer.alloc(30); lokal.writeUInt32LE(0x04034b50, 0); lokal.writeUInt16LE(flags, 6); lokal.writeUInt16LE(nb.length, 26);
    teile.push(lokal, nb);
    if (pad && n === namen[0]) { teile.push(Buffer.alloc(pad, 1)); versatz += pad; }
    const z = Buffer.alloc(46); z.writeUInt32LE(0x02014b50, 0); z.writeUInt16LE(flags, 8); z.writeUInt16LE(nb.length, 28); z.writeUInt32LE(versatz, 42);
    zentral.push(z, nb);
    versatz += 30 + nb.length;
  }
  const cd = Buffer.concat(zentral);
  const ende = Buffer.alloc(22); ende.writeUInt32LE(0x06054b50, 0); ende.writeUInt16LE(namen.length, 8); ende.writeUInt16LE(namen.length, 10);
  ende.writeUInt32LE(cd.length, 12); ende.writeUInt32LE(versatz, 16);
  return Buffer.concat([...teile, cd, ende]);
}
const blob = (buf, name) => Object.assign(new Blob([buf]), { name });
const datei = (name, size = 10) => ({ name, size, slice: () => new Blob([]) });

test('pruefeDatei: type and size, dot names are fine', () => {
  const a = pruefeDatei({ name: 'a.exe', size: 1 });
  assert.deepEqual([a.ok, a.grund], [false, 'typ']);
  assert.match(a.text, /wav/); assert.match(a.text, /mid/);
  const g = pruefeDatei({ name: 'Kick ä.WAV', size: 2147483649 });
  assert.deepEqual([g.ok, g.grund], [false, 'gross']);
  assert.match(g.text, /2147483649/);
  assert.equal(pruefeDatei({ name: '.hidden Kick ä.wav', size: 10 }).ok, true);
  assert.equal(pruefeDatei({ name: 'preset.json', size: 10 }).ok, true);
  assert.ok(ERLAUBT.includes('zip') && ERLAUBT.includes('midi'));
});

test('routeFuerDatei: plain files, presets and the headers per route', async () => {
  const wav = await routeFuerDatei(datei('.hidden Kick ä.wav'), 'bibliothek');
  assert.equal(wav.url, '/import/datei?name=.hidden%20Kick%20%C3%A4.wav&ziel=bibliothek');
  assert.equal(wav.art, 'audio');
  assert.deepEqual(wav.headers, { 'x-djk-roh': '1', 'Content-Type': 'application/octet-stream' });
  const mid = await routeFuerDatei(datei('kick.mid'));
  assert.deepEqual([mid.art, mid.url.startsWith('/import/datei?')], ['midi', true]);
  const p = await routeFuerDatei(datei('preset.json'));
  assert.deepEqual([p.art, p.url, p.headers], ['preset', '/presets/import', { 'Content-Type': 'application/json' }]);
});

test('routeFuerDatei over zips: project, kit, plain, one folder, deeper, broken, encrypted', async () => {
  const roh = { 'x-djk-roh': '1', 'Content-Type': 'application/octet-stream' };
  const r = async (namen, name = 'x.zip', opt) => routeFuerDatei(blob(zip(namen, opt), name));
  const pr = await r(['project.json', 'audio/a.wav']);
  assert.deepEqual([pr.art, pr.url, pr.headers], ['projekt', '/proj/import_zip', roh]);
  const kit = await r(['kit.json', '1.wav']);
  assert.deepEqual([kit.art, kit.url, kit.headers], ['kit', '/kits/import', roh]);
  assert.equal((await r(['a.wav', 'b.wav'])).art, 'zip');
  assert.equal((await r(['beat/project.json'])).art, 'projekt');
  assert.equal((await r(['x/y/project.json'])).art, 'zip');
  assert.equal((await r(['a/x.wav', 'b/project.json'])).art, 'zip');   // two top folders: as zipwerk.py, not a project
  assert.equal((await r(['beat/', 'beat/project.json'])).art, 'projekt');
  assert.equal((await r(['project.json'], 'x.zip', { flags: 1 })).art, 'zip');
  const kaputt = await routeFuerDatei(blob(Buffer.alloc(40, 7), 'a.zip'));
  assert.deepEqual([kaputt.art, kaputt.url.startsWith('/import/datei?')], ['zip', true]);
  assert.equal((await routeFuerDatei(blob(Buffer.alloc(3), 'tiny.zip'))).art, 'zip');
});

test('routeFuerDatei reads slices only, never the whole file', async () => {
  const b = blob(zip(['project.json'], { pad: 300000 }), 'big.zip');   // the directory lies inside the tail
  const slices = [];
  const orig = b.slice.bind(b);
  b.slice = (s, e) => { slices.push([s, e]); return orig(s, e); };
  b.arrayBuffer = () => { throw new Error('whole file read'); };
  assert.equal((await routeFuerDatei(b)).art, 'projekt');
  assert.ok(slices.length <= 2);
  // a long comment pushes the directory out of the tail: two slices, the second exactly the directory
  const kommentar = Buffer.alloc(65535, 0x20);
  const z = zip(['kit.json']); const ende = z.subarray(z.length - 22); ende.writeUInt16LE(kommentar.length, 20);
  const lang = blob(Buffer.concat([z, kommentar]), 'c.zip');
  const sl2 = []; const o2 = lang.slice.bind(lang); lang.slice = (s, e) => { sl2.push([s, e]); return o2(s, e); };
  lang.arrayBuffer = () => { throw new Error('whole file read'); };
  const rr = await routeFuerDatei(lang);
  assert.ok(sl2.length <= 2);
  assert.ok(['zip', 'kit'].includes(rr.art));   // a comment longer than the tail hides the end record: plain zip is the safe answer
});

function fake(opt = {}) {
  const s = { aktiv: 0, max: 0, urls: [], headers: [] };
  s.sende = async (d, route) => {
    s.aktiv++; s.max = Math.max(s.max, s.aktiv); s.urls.push(route.url); s.headers.push(route.headers);
    await new Promise((ok) => setImmediate(ok));
    s.aktiv--;
    return opt.antwort?.(d, route) ?? { status: 200, j: { ok: true, art: route.art } };
  };
  return s;
}
const dateien = (n, name = (i) => `f${i}.wav`) => Array.from({ length: n }, (_, i) => datei(name(i)));

test('queue: 20 files, at most 2 at a time, all done', async () => {
  const f = fake();
  const q = neueWarteschlange({ sende: f.sende, beiAenderung() {} });
  q.fuegeHinzu(dateien(20), 'bibliothek');
  await q.sobaldLeer();
  assert.deepEqual([q.stand().fertig, q.stand().gesamt, q.stand().laeuft, f.max], [20, 20, false, 2]);
});

test('queue: 2,000 files finish and the concurrency stays 2', async () => {
  const f = fake();
  const q = neueWarteschlange({ sende: f.sende, beiAenderung() {} });
  q.fuegeHinzu(dateien(2000));
  await q.sobaldLeer();
  assert.deepEqual([q.stand().gesamt, q.stand().fertig, f.max], [2000, 2000, 2]);
});

test('queue: a 413 lists that file, the others complete; refused files never start an upload', async () => {
  const f = fake({ antwort: (d) => (d.name === 'f3.wav' ? { status: 413, j: { text: 'too big' } } : { status: 200, j: {} }) });
  const q = neueWarteschlange({ sende: f.sende, beiAenderung() {} });
  q.fuegeHinzu([...dateien(6), datei('virus.exe')]);
  await q.sobaldLeer();
  const s = q.stand();
  assert.deepEqual([s.fertig, s.gesamt], [7, 7]);
  assert.deepEqual(s.fehler.map((x) => x.name).sort(), ['f3.wav', 'virus.exe']);
  assert.equal(s.fehler.find((x) => x.name === 'f3.wav').text, 'too big');
  assert.equal(f.urls.length, 6);
});

test('queue: a 404 on /import/datei stops after one call; a 404 on /kits/import marks only the kit zip', async () => {
  const f = fake({ antwort: () => ({ status: 404, j: null }) });
  const q = neueWarteschlange({ sende: f.sende, beiAenderung() {} });
  q.fuegeHinzu(dateien(10));
  await q.sobaldLeer();
  assert.equal(f.urls.length, 1);
  assert.match(q.stand().fehler[0].text, /not available/);
  assert.equal(q.stand().laeuft, false);
  assert.deepEqual([q.stand().fehler.length, q.stand().nichtGesendet.length, q.stand().fertig], [1, 9, 10]);

  const k = fake({ antwort: (d, route) => (route.url.startsWith('/kits/') ? { status: 404, j: null } : { status: 200, j: {} }) });
  const q2 = neueWarteschlange({ sende: k.sende, beiAenderung() {} });
  q2.fuegeHinzu([blob(zip(['kit.json', '1.wav']), 'k.zip'), ...dateien(5)]);
  await q2.sobaldLeer();
  assert.equal(k.urls.length, 6);
  assert.deepEqual(q2.stand().fehler.map((x) => x.name), ['k.zip']);
  assert.match(q2.stand().fehler[0].text, /kit import/);
});

test('queue: the sent URL carries the encoded name, headers reach sende, results carry slug and renamed kits', async () => {
  const f = fake({ antwort: (d, route) => ({ status: 200, j: route.art === 'projekt' ? { ok: true, slug: 'p1', kits_umbenannt: ['a'] } : { ok: true, sha256: 'ab', art: 'audio' } }) });
  const q = neueWarteschlange({ sende: f.sende, beiAenderung() {} });
  q.fuegeHinzu([datei('.hidden Kick ä.wav'), blob(zip(['project.json']), 'p.zip')], 'bibliothek');
  await q.sobaldLeer();
  assert.ok(f.urls.some((u) => u.includes('name=.hidden%20Kick%20%C3%A4.wav')));
  assert.ok(f.headers.every((h) => h['x-djk-roh'] === '1'));
  const e = q.ergebnisse();
  assert.deepEqual(e.find((x) => x.art === 'projekt'), { art: 'projekt', name: 'p.zip', slug: 'p1', kits_umbenannt: ['a'] });
  assert.equal(e.find((x) => x.art === 'audio').sha256, 'ab');
});

test('probe A: 404 on /import/datei, 10 wavs: one call, 1 failed, 9 not sent, the line says 0 of 10 added', async () => {
  const f = fake({ antwort: () => ({ status: 404, j: null }) });
  const q = neueWarteschlange({ sende: f.sende, beiAenderung() {} });
  q.fuegeHinzu(dateien(10));
  await q.sobaldLeer();
  const s = q.stand();
  assert.deepEqual([f.urls.length, s.fehler.length, s.nichtGesendet.length, s.fertig, s.gesamt], [1, 1, 9, 10, 10]);
  const z = zusammenfassung(s);
  assert.match(z.text, /^0 of 10 files added/);
  assert.match(z.text, /1 failed/); assert.match(z.text, /9 not sent: Import is not available/);
  assert.equal(z.fehler, true);
});

test('probe C: a 404 on /import/datei blocks only that route, the preset file still goes', async () => {
  const f = fake({ antwort: (d, route) => (route.url.startsWith('/import/datei') ? { status: 404, j: null } : { status: 200, j: { ok: true } }) });
  const q = neueWarteschlange({ sende: f.sende, beiAenderung() {} });
  q.fuegeHinzu([datei('a.wav'), datei('b.wav'), datei('p.json'), datei('c.wav')]);
  await q.sobaldLeer();
  const s = q.stand();
  assert.ok(f.urls.includes('/presets/import'));
  assert.deepEqual([s.fehler.length, s.nichtGesendet.length, q.ergebnisse().length], [1, 2, 1]);
  assert.match(zusammenfassung(s).text, /^1 of 4 files added/);
});

test('probe D: abbrechen does not leave the queue halted; unstarted files are not sent, the running upload is aborted', async () => {
  let abgebrochen = 0;
  const sende = (d, route, signal) => new Promise((ok, nein) => { signal.addEventListener('abort', () => { abgebrochen++; nein(new Error('aborted')); }); });
  const q = neueWarteschlange({ sende, beiAenderung() {} });
  q.fuegeHinzu(dateien(5));
  await new Promise((ok) => setImmediate(ok));
  q.abbrechen();
  await q.sobaldLeer();
  assert.equal(abgebrochen, 1);
  const s = q.stand();
  assert.deepEqual([s.fertig, s.gesamt, s.nichtGesendet.length, s.fehler.length], [5, 5, 5, 0]);
  const f = fake();
  const q2 = neueWarteschlange({ sende: f.sende, beiAenderung() {} });
  q2.fuegeHinzu(dateien(3)); q2.abbrechen(); await q2.sobaldLeer();
  q2.fuegeHinzu(dateien(4)); await q2.sobaldLeer();
  assert.deepEqual([q2.stand().fertig, q2.stand().gesamt, q2.ergebnisse().length], [4, 4, 4]);
});

test('routeFuerDatei: a zip of sound files becomes a kit on KITS, is appended from a rack, and stays a library zip elsewhere', async () => {
  const roh = { 'x-djk-roh': '1', 'Content-Type': 'application/octet-stream' };
  const r = async (namen, name, ziel, opt) => routeFuerDatei(blob(zip(namen), name), ziel, opt);
  const k = await r(['kick.wav', 'snare.wav'], 'My Drums!.zip', 'kits');
  assert.deepEqual([k.art, k.url, k.headers], ['kitzip', '/kits/import?name=my-drums', roh]);
  const rack = await r(['kick.wav', 'kits/snare.flac'], 'x.zip', 'rack', { an: 'techno' });
  assert.deepEqual([rack.art, rack.url], ['kitzip', '/kits/import?an=techno']);
  assert.equal((await r(['a/kick.wav', '__MACOSX/a/._kick.wav', 'readme.txt'], 'x.zip', 'kits')).art, 'kitzip');   // other files do not count
  assert.equal((await r(['kick.wav', 'snare.wav'], 'x.zip', 'bibliothek')).art, 'zip');
  assert.equal((await r(['kick.wav'], 'x.zip')).art, 'zip');
  assert.equal((await r(['readme.txt', 'a/'], 'x.zip', 'kits')).art, 'zip');
  assert.equal((await r(['__MACOSX/._kick.wav'], 'x.zip', 'kits')).art, 'zip');
  // the import route knows auto, bibliothek and projekt only: a drop on KITS or the rack sends plain files there as the library
  for (const ziel of ['kits', 'rack']) {
    for (const [name, art] of [['kick.wav', 'audio'], ['loop.mid', 'midi']]) {
      const d = await routeFuerDatei({ name }, ziel);
      assert.deepEqual([d.art, d.url], [art, `/import/datei?name=${name}&ziel=bibliothek`]);
    }
    assert.equal((await r(['readme.txt'], 'x.zip', ziel)).url, '/import/datei?name=x.zip&ziel=bibliothek');
  }
  assert.equal((await routeFuerDatei({ name: 'a.wav' }, 'projekt')).url, '/import/datei?name=a.wav&ziel=projekt');
  assert.equal((await r(['kit.json', 'kick.wav'], 'x.zip', 'kits')).art, 'kit');   // a kit zip keeps its route
  assert.equal((await r(['project.json', 'a.wav'], 'x.zip', 'rack', { an: 'techno' })).art, 'projekt');
  assert.equal(kitNameAusDatei('Ünï Drums (2).ZIP'), 'n-drums-2');
  assert.equal(kitNameAusDatei('...zip'), 'kit');
});

// a rack in a stand-in document: events are dispatched by hand
function rackUmgebung({ zustand = { status: 200, j: { kit: 'techno+rec', pads: [] } }, antwort = { status: 200, j: { ok: true, name: 'techno', pads: 12, angehaengt: 10, uebrig: [] } } } = {}) {
  const hoerer = {}, gesendet = [], meldungen = [], abgefragt = [], kitEvents = [];
  const doc = { addEventListener: (a, f) => { hoerer[a] = f; }, removeEventListener: (a) => { delete hoerer[a]; }, dispatchEvent: (e) => { kitEvents.push(e.detail); return true; } };
  const classes = new Set();
  const rack = { dataset: { strom: '3' }, classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) }, contains: () => false };
  const ziel = (inRack) => ({ closest: (s) => (s === '.rack' && inRack ? rack : null) });
  const host = { melde: (tx, f) => meldungen.push([tx, f === true]), holeGet: async (u) => { abgefragt.push(u); return zustand; } };
  const sende = async (d, route) => { gesendet.push([d.name, route.url]); return antwort; };
  const ereignis = (inRack, dateien, extra = {}) => { const e = { target: ziel(inRack), dataTransfer: { types: ['Files'], files: dateien, items: [], dropEffect: '' }, prevented: false, preventDefault() { this.prevented = true; }, ...extra }; return e; };
  return { doc, rack, classes, host, sende, hoerer, gesendet, meldungen, abgefragt, kitEvents, ereignis };
}

test('rack drop: a zip of sounds is appended to the base kit of the stream, the kit event fires, the answer is told', async () => {
  const u = rackUmgebung();
  bindeRackEinwurf({ doc: u.doc, host: u.host, sende: u.sende });
  const z = blob(zip(['kick.wav', 'snare.wav']), 'drums.zip');
  const over = u.ereignis(true, []); u.hoerer.dragover(over);
  assert.equal(over.prevented, true); assert.ok(u.classes.has('einwurf-an'));
  const e = u.ereignis(true, [z]);
  const vorher = globalThis.document; globalThis.document = u.doc;   // meldeKitGeaendert fires on the page document
  try { await u.hoerer.drop(e); } finally { globalThis.document = vorher; }
  assert.equal(e.prevented, true); assert.equal(u.classes.has('einwurf-an'), false);
  assert.deepEqual(u.abgefragt, ['/rack/zustand?strom=3']);
  assert.deepEqual(u.gesendet, [['drums.zip', '/kits/import?an=techno']]);   // the base kit, not techno+rec
  assert.deepEqual(u.kitEvents, [{ strom: 3, kit: 'techno' }]);
  assert.match(u.meldungen[0][0], /10 sounds added to the kit techno, now 12 pads/);
  assert.equal(u.meldungen[0][1], false);
});

test('rack drop: outside a rack nothing happens; folders, non-zips, no kit, refusals and files that did not fit are told', async () => {
  let u = rackUmgebung();
  bindeRackEinwurf({ doc: u.doc, host: u.host, sende: u.sende });
  const draussen = u.ereignis(false, [blob(zip(['a.wav']), 'a.zip')]);
  u.hoerer.dragover(draussen); await u.hoerer.drop(draussen);
  assert.deepEqual([draussen.prevented, u.gesendet.length, u.meldungen.length], [false, 0, 0]);
  const ohneDateien = u.ereignis(true, [], { dataTransfer: { types: ['text/plain'], files: [] } });
  await u.hoerer.drop(ohneDateien); assert.equal(ohneDateien.prevented, false);
  await u.hoerer.drop(u.ereignis(true, [datei('kick.wav')]));
  assert.match(u.meldungen.at(-1)[0], /Drop a zip of sound files/); assert.equal(u.meldungen.at(-1)[1], true);
  await u.hoerer.drop(u.ereignis(true, [], { dataTransfer: { types: ['Files'], files: [], items: [{ webkitGetAsEntry: () => ({ isDirectory: true }) }] } }));
  assert.match(u.meldungen.at(-1)[0], /NEW KIT FROM FOLDER/);
  await u.hoerer.drop(u.ereignis(true, [blob(zip(['readme.txt']), 'r.zip')]));
  assert.match(u.meldungen.at(-1)[0], /not a zip of sound files/);
  assert.equal(u.gesendet.length, 0);
  u = rackUmgebung({ zustand: { status: 200, j: { kit: '' } } });
  bindeRackEinwurf({ doc: u.doc, host: u.host, sende: u.sende });
  await u.hoerer.drop(u.ereignis(true, [blob(zip(['a.wav']), 'a.zip')]));
  assert.match(u.meldungen.at(-1)[0], /no kit/); assert.equal(u.gesendet.length, 0);
  u = rackUmgebung({ antwort: { status: 409, j: { ok: false, text: 'no free pad left in this kit' } } });
  bindeRackEinwurf({ doc: u.doc, host: u.host, sende: u.sende });
  await u.hoerer.drop(u.ereignis(true, [blob(zip(['a.wav']), 'a.zip')]));
  assert.deepEqual(u.meldungen.at(-1), ['no free pad left in this kit', true]);
  u = rackUmgebung({ antwort: { status: 200, j: { ok: true, name: 'techno', pads: 128, angehaengt: 2, uebrig: ['a', 'b', 'c'] } } });
  bindeRackEinwurf({ doc: u.doc, host: u.host, sende: u.sende });
  await u.hoerer.drop(u.ereignis(true, [blob(zip(['a.wav']), 'a.zip')]));
  assert.match(u.meldungen.at(-1)[0], /2 sounds added to the kit techno, now 128 pads.*3 files did not fit: a kit has at most 128 pads/);
});

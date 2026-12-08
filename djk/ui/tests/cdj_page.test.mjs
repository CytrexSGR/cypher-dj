// The CDJ page (plan task 24) in a real page: headless Chrome against the real /cdj area (real Router, real registry in a temp folder, the plan and the run in
// this process behind the seam to systemd, the generated fixture library, folders that stand for sticks), served together with the static page files.
// The journey is done by clicking: list the sticks, read a foreign one (read only), name an unnamed one, assign a playlist, plan, export with progress and
// report, remove after a confirm click, wipe after a confirm click, the music refusal text instead of a spinner.
// Screenshots go to CYPHERDJ_CDJ_BILDER (default: none).
// Without google-chrome or ffmpeg the browser tests are skipped; the pure helpers of the page run everywhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

process.env.CYPHERDJ_INSTANZ = 'g';
delete process.env.CYPHERDJ_CDJ;

const HIER = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HIER, '..', 'public');
const { Router } = await import('../http/router.ts');
const { postAbgewiesen } = await import('../http/transport.ts');
const { cdjBereich } = await import('../areas/cdj/area.ts');
const { GRUND_TEXT, textVon } = await import('../../cdj/reasons.ts');
const { baueFixtur, mitCues, LISTE } = await import('../../cdj/tests/fixtur.ts');
const { werkstatt, mountTabelle, fakeKontext, ProzessNaht, bauTemplate } = await import('../../cdj/tests/area_helpers.mjs');
const { starteBrowser } = await import('../check/cdp.mjs');
const modell = await import('../public/cdj/cdj.js');

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const FFMPEG = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const BILDER = process.env.CYPHERDJ_CDJ_BILDER ?? null;
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- the pure helpers ---------------------------------------------------------------------------------------------------------------------

test('byte sizes read in binary units with one decimal', () => {
  assert.equal(modell.bytesText(0), '0 B');
  assert.equal(modell.bytesText(1023), '1023 B');
  assert.equal(modell.bytesText(1536), '1.5 KiB');
  assert.equal(modell.bytesText(5 * 1024 ** 2), '5.0 MiB');
  assert.equal(modell.bytesText(29.7 * 1024 ** 3), '29.7 GiB');
  assert.equal(modell.bytesText(null), '-');
});

test('the page texts for hints and reasons are the very texts of the reason table', () => {
  for (const [code, text] of Object.entries(modell.HINWEIS_TEXT)) assert.equal(text, GRUND_TEXT[code], `text of ${code}`);
  for (const code of ['welle_fehlt', 'zeitbasis_ungeprueft', 'cover_unlesbar', 'kein_raster', 'tempo_fehlt', 'deck_cues_naeherung']) {
    assert.ok(code in modell.HINWEIS_TEXT, `${code} has a page text`);
  }
  for (const art of ['tags', 'cues', 'raster', 'cover', 'welle', 'datei', 'pfad', 'optionen']) assert.ok(modell.WARUM_TEXT[art], `${art} has a reason text`);
});

test('the fit verdict names what is needed and what stays free', () => {
  assert.deepEqual(modell.passtText({ neu: 100, frei_danach: 50 }), { passt: true, text: 'Fits: needs 100 B, 50 B stay free' });
  const nicht = modell.passtText({ neu: 100, frei_danach: -20 });
  assert.equal(nicht.passt, false);
  assert.match(nicht.text, /does not fit/);
  assert.match(nicht.text, /20 B/);
  assert.equal(modell.passtText(null).passt, null);
});

test('the writer of a stick is told from its state', () => {
  assert.equal(modell.schreiberText({ zustand: 'da' }), 'this tool');
  assert.equal(modell.schreiberText({ zustand: 'fremd' }), 'rekordbox or another tool');
  assert.equal(modell.schreiberText({ zustand: 'unbenannt' }), 'nothing of this tool yet');
  assert.equal(modell.schreiberText({ zustand: 'abwesend' }), 'this tool');
});

test('index.html carries the CDJ button and app.js opens /cdj/index.html through the shared window opener', () => {
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  assert.match(html, /<button[^>]*id="cdj-knopf"[^>]*>CDJ<\/button>/);
  const app = fs.readFileSync(path.join(PUBLIC, 'app.js'), 'utf8');
  assert.match(app, /oeffneFensterRoh\(\{ adresse: '\/cdj\/index\.html', name: 'cdj'/);
  const seite = fs.readFileSync(path.join(PUBLIC, 'cdj', 'index.html'), 'utf8');
  assert.match(seite, /<title>CDJ<\/title>/);
  assert.match(seite, /src="cdj\.js"/);
  assert.match(seite, /href="cdj\.css"/);
});

// ---- the page in Chrome -------------------------------------------------------------------------------------------------------------------

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

/** The real area and the page files behind one loopback server. `zustand.musik` switches the music gate. */
async function starteUmgebung(w, { sticks, quelle, zustand }) {
  const { ctx } = fakeKontext();
  const naht = new ProzessNaht(quelle);
  const register = w.neuerOrdner('register');
  const bereich = cdjBereich(ctx, {
    register, musikLaeuft: () => zustand.musik, quellen: () => quelle, systemd: naht, sticks: mountTabelle(sticks),
    intervallMs: 20, planPollMs: 5, umgebung: () => ({ CYPHERDJ_INSTANZ: 'g' }),
  });
  const router = new Router();
  router.melde(bereich);
  let port = 0;   // the own origin of the loopback server, known after listen
  const server = http.createServer((q, a) => {
    const u = new URL(q.url ?? '/', 'http://127.0.0.1');
    const route = router.finde(q.method ?? 'GET', u.pathname);
    if (route === null) {
      const datei = path.join(PUBLIC, decodeURIComponent(u.pathname));
      if (datei.startsWith(PUBLIC + path.sep) && fs.existsSync(datei) && fs.statSync(datei).isFile()) {
        a.writeHead(200, { 'content-type': MIME[path.extname(datei)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
        a.end(fs.readFileSync(datei));
      } else { a.writeHead(404, { 'content-type': 'application/json' }); a.end('{"fehler":"nicht_gefunden"}'); }
      return;
    }
    if (route.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
    Promise.resolve(route.handler(q, a, u)).catch((e) => { a.writeHead(500); a.end(JSON.stringify({ fehler: String(e) })); });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
  const basis = `http://127.0.0.1:${port}`;
  const ruf = async (methode, pfad, body) => {
    const r = await fetch(basis + pfad, { method: methode, headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body) });
    return { code: r.status, j: await r.json() };
  };
  return { basis, ruf, naht, register, zu: async () => { await naht.warte(); await new Promise((ok) => server.close(ok)); } };
}

/** A headless Chrome with small helpers: evaluate, wait for a condition in the page, click, type, screenshot. */
async function starteChrome(breite = 1280, hoehe = 900) {
  const b = await starteBrowser({ breite, hoehe });
  const s = {
    b,
    w: (x) => b.werte(x),
    async bis(ausdruck, ok = (v) => !!v, cap = 30000) {
      let v;
      for (const t0 = Date.now(); ; await warte(15)) {
        v = await b.werte(ausdruck);
        if (ok(v) || Date.now() - t0 > cap) return v;
      }
    },
    async sei(ausdruck, soll, text) { assert.deepEqual(await s.bis(ausdruck, (v) => JSON.stringify(v) === JSON.stringify(soll)), soll, text); },
    klick: (sel) => b.klick(sel),
    async tippe(sel, text) {
      await b.werte(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); e.value = ${JSON.stringify(text)};
      e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    },
    async bild(name) { if (BILDER) await b.bild(path.join(BILDER, name)); },
    // a 404 of the stored-plan route is the area's honest "no plan yet" and Chrome logs every 404 fetch
    fehler: () => b.konsole.filter((k) => !(/\/cdj\/stick\/[0-9a-f]+\/plan$/.test(k.url ?? '') && /404/.test(k.text ?? '')))
      .filter((k) => k.typ === 'exception' || k.typ === 'error' || /is not defined|Cannot read|before initialization/.test(k.text ?? '')),
    zu: () => b.zu(),
  };
  return s;
}
const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
const qa = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})]`;
const text = (sel) => `(${q(sel)}?.textContent ?? null)`;
const da = (sel) => `!!${q(sel)}`;

const GRUPPEN = ['neu', 'geaendert', 'entfernt', 'gleich'];
const anz = (g) => text(`[data-gruppe="${g}"] [data-rolle="anzahl"]`);

const skip = (!CHROME && 'no google-chrome') || (!FFMPEG && 'no ffmpeg');

test('the journey by clicking: sticks, foreign stick read only, name, assign, plan, export, remove after a confirm, wipe after a confirm', { skip },
  async (t) => {
  const w = werkstatt('cdj-seite-');
  const fixtur = await baueFixtur(w.neuerOrdner('fixtur'));
  const quelle = mitCues(fixtur);
  const frei = w.neuerOrdner('stick');           // an unnamed stick
  const fremd = await bauTemplate(w, quelle, '0123456789abcdef0123456789abcdef', fixtur.tracks.slice(0, 3).map((x) => x.sha));
  fs.rmSync(path.join(fremd, 'PIONEER', 'cdj-stick.json'));   // a database and no marker of ours: written by another tool
  const zustand = { musik: false };
  const u = await starteUmgebung(w, { sticks: [frei, fremd], quelle, zustand });
  const s = await starteChrome();
  t.after(async () => { await s.zu(); await u.zu(); w.raeume(); });
  await s.b.oeffne(`${u.basis}/cdj/index.html`);
  await s.bis(`${da('[data-rolle="stick"]')}`);

  // the list: two sticks with state, capacity and free space
  await s.sei(`${qa('[data-rolle="stick"]')}.length`, 2, 'two sticks listed');
  const feldText = (rolle) => `e.querySelector('[data-rolle="${rolle}"]').textContent`;
  const zeilen = await s.w(`${qa('[data-rolle="stick"]')}.map((e) => ({ z: ${feldText('zustand')}, k: ${feldText('kapazitaet')}, f: ${feldText('frei')},
    sch: ${feldText('schreiber')}, id: e.dataset.stick }))`);
  assert.deepEqual(zeilen.map((x) => x.z).sort(), ['FOREIGN', 'UNNAMED']);
  for (const z of zeilen) { assert.match(z.k, /GiB|MiB/); assert.match(z.f, /GiB|MiB/); }
  assert.ok(zeilen.find((x) => x.z === 'FOREIGN').sch.includes('rekordbox'));
  await s.bild('1-liste-1280.png');

  // the foreign stick: content read only, no write button anywhere
  await s.klick(`[data-rolle="stick"][data-stick="${zeilen.find((x) => x.z === 'FOREIGN').id}"] [data-rolle="waehle"]`);
  await s.sei(`${qa('[data-rolle="track"]')}.length`, 3, 'the three tracks of the foreign stick');
  assert.match(await s.w(text('[data-rolle="fremd-hinweis"]')), /read only/i);
  const spuren = await s.w(`${qa('[data-rolle="track"]')}.map((e) => ({ cues: e.dataset.cues, raster: e.dataset.raster, welle: e.dataset.welle,
    gesund: e.dataset.gesund }))`);
  for (const x of spuren) { assert.equal(x.raster, 'ja'); assert.equal(x.welle, 'ja'); assert.equal(x.gesund, 'ja'); }
  assert.ok(spuren.some((x) => Number(x.cues) > 0), 'the track with a cue file shows its cue count');
  for (const r of ['name-knopf', 'plan-knopf', 'export-knopf', 'leeren-knopf', 'wahl']) assert.equal(await s.w(da(`[data-rolle="${r}"]`)), false,
    `${r} is absent on a foreign stick`);
  await s.bild('2-fremd-1280.png');

  // the unnamed stick: name it
  await s.klick(`[data-rolle="stick"][data-stick="${zeilen.find((x) => x.z === 'UNNAMED').id}"] [data-rolle="waehle"]`);
  await s.bis(da('[data-rolle="name-knopf"]'));
  assert.equal(await s.w(`${q('[data-rolle="plan-knopf"]')}?.disabled ?? true`), true, 'an unnamed stick cannot be planned');
  await s.tippe('[data-rolle="name-feld"]', 'Journey stick');
  await s.klick('[data-rolle="name-knopf"]');
  await s.sei(`${qa('[data-rolle="stick"] [data-rolle="zustand"]')}.map((e) => e.textContent).sort()`, ['FOREIGN', 'PRESENT'], 'the stick is present now');
  assert.ok(fs.existsSync(path.join(frei, 'PIONEER', 'cdj-stick.json')), 'the marker is on the stick');
  assert.ok((await s.w(`document.body.textContent`)).includes('Journey stick'));

  // the assignment: the playlist is offered, the memory cue switch is on by default
  await s.bis(da(`[data-rolle="wahl"][data-slug="${LISTE}"]`));
  assert.equal(await s.w(`${q('[data-rolle="opt-memory"]')}.checked`), true, 'memory cues default on');
  assert.equal(await s.w(`${q('[data-rolle="opt-spiegeln"]')}.checked`), true, 'mirroring defaults on');
  assert.equal(await s.w(`${q(`[data-rolle="wahl"][data-slug="${LISTE}"]`)}.checked`), false);
  await s.klick(`[data-rolle="wahl"][data-slug="${LISTE}"]`);
  const id = (await u.ruf('GET', '/cdj/sticks')).j.sticks.find((x) => x.zustand === 'da').id;
  await s.bis(`fetch('/cdj/stick/${id}/zuordnung').then((r) => r.json()).then((j) => j.zuordnung.listen.length)`, (v) => v === 1);
  assert.deepEqual((await u.ruf('GET', `/cdj/stick/${id}/zuordnung`)).j.zuordnung.listen, [LISTE], 'the choice is stored in the registry');

  // the memory cue switch is stored too
  await s.klick('[data-rolle="opt-memory"]');
  await s.bis(`fetch('/cdj/stick/${id}/zuordnung').then((r) => r.json()).then((j) => j.zuordnung.optionen.memoryAbleiten)`, (v) => v === false);
  await s.klick('[data-rolle="opt-memory"]');
  await s.bis(`fetch('/cdj/stick/${id}/zuordnung').then((r) => r.json()).then((j) => j.zuordnung.optionen.memoryAbleiten)`, (v) => v === true);

  // plan: four groups, fit
  assert.equal(await s.w(`${q('[data-rolle="export-knopf"]')}.disabled`), true, 'no export without a plan');
  await s.klick('[data-rolle="plan-knopf"]');
  await s.bis(da('[data-gruppe="neu"]'));
  await s.sei(`[${GRUPPEN.map(anz).join(',')}]`, ['6', '0', '0', '0'], 'six new tracks');
  assert.match(await s.w(text('[data-rolle="passt"]')), /^Fits:/);
  assert.equal(await s.w(`${qa('[data-gruppe="neu"] [data-rolle="plan-zeile"]')}.length`), 6);
  assert.equal(await s.w(`${q('[data-rolle="export-knopf"]')}.disabled`), false);
  await s.bild('3-plan-1280.png');

  // export: a row per track, then the report
  await s.klick('[data-rolle="export-knopf"]');
  await s.bis(da('[data-rolle="lauf-zeile"]'));
  assert.equal(await s.w(`${qa('[data-rolle="lauf-zeile"]')}.length`), 6, 'a row per track of the plan');
  await s.bis(da('[data-rolle="bericht"]'));
  assert.match(await s.w(text('[data-rolle="bericht-ende"]')), /done/i);
  assert.equal(await s.w(text('[data-rolle="bericht-geschrieben"]')), '6');
  await s.sei(`${qa('[data-rolle="track"]')}.length`, 6, 'the content view shows the six tracks of the stick');
  const nachher = await s.w(`${qa('[data-rolle="track"]')}.map((e) => e.dataset.cues)`);
  assert.ok(nachher.some((x) => Number(x) > 0), 'cue counts are shown');
  assert.ok((await s.w(`${qa('[data-rolle="liste"]')}.length`)) >= 1, 'the written playlist is listed');
  await s.sei(`${text('[data-rolle="letzter-export"]')} !== null && ${text('[data-rolle="letzter-export"]')} !== 'never'`, true,
    'the last export time is shown');
  await s.bild('4-bericht-1280.png');

  // remove: the plan removes everything (nothing assigned), the confirm names count and names; cancel keeps the stick
  await s.klick(`[data-rolle="wahl"][data-slug="${LISTE}"]`);
  await s.bis(`fetch('/cdj/stick/${id}/zuordnung').then((r) => r.json()).then((j) => j.zuordnung.listen.length)`, (v) => v === 0);
  assert.equal(await s.w(`${q('[data-rolle="export-knopf"]')}.disabled`), true, 'a changed assignment makes the shown plan stale');
  await s.klick('[data-rolle="plan-knopf"]');
  await s.sei(`${text('[data-gruppe="entfernt"] [data-rolle="anzahl"]')}`, '6', 'six leave');
  await s.klick('[data-rolle="export-knopf"]');
  await s.bis(da('.w-frage'));
  const frage = await s.w(text('.w-frage-text'));
  assert.match(frage, /6 tracks/);
  for (const x of fixtur.tracks) assert.ok(frage.includes(x.titel.slice(0, 20)), `the dialog names ${x.titel.slice(0, 20)}`);
  await s.bild('5-bestaetigen-1280.png');
  await s.klick('.w-frage [data-frage="nein"]');
  await s.sei(da('.w-frage'), false, 'the dialog is gone');
  assert.equal((await u.ruf('GET', `/cdj/stick/${id}`)).j.inhalt.tracks.length, 6, 'cancel changed nothing');
  await s.klick('[data-rolle="export-knopf"]');
  await s.bis(da('.w-frage'));
  await s.klick('.w-frage [data-frage="ja"]');
  await s.bis(`${da('[data-rolle="bericht"]')} && ${text('[data-rolle="bericht-ende"]')}`);
  await s.sei(`${qa('[data-rolle="track"]')}.length`, 0, 'the stick is empty after the confirmed removal');

  // wipe: assign again, export, then WIPE after a confirm click that names the tracks
  await s.klick(`[data-rolle="wahl"][data-slug="${LISTE}"]`);
  await s.bis(`fetch('/cdj/stick/${id}/zuordnung').then((r) => r.json()).then((j) => j.zuordnung.listen.length)`, (v) => v === 1);
  await s.klick('[data-rolle="plan-knopf"]');
  await s.bis(`${text('[data-gruppe="neu"] [data-rolle="anzahl"]')} === '6'`);
  await s.klick('[data-rolle="export-knopf"]');
  await s.sei(`${qa('[data-rolle="track"]')}.length`, 6, 'six tracks again');
  await s.klick('[data-rolle="leeren-knopf"]');
  await s.bis(da('.w-frage'));
  assert.match(await s.w(text('.w-frage-text')), /6 tracks/);
  await s.klick('.w-frage [data-frage="nein"]');
  assert.equal((await u.ruf('GET', `/cdj/stick/${id}`)).j.inhalt.tracks.length, 6, 'cancel keeps the tracks');
  await s.klick('[data-rolle="leeren-knopf"]');
  await s.bis(da('.w-frage'));
  await s.klick('.w-frage [data-frage="ja"]');
  await s.sei(`${qa('[data-rolle="track"]')}.length`, 0, 'the wipe emptied the stick');
  assert.deepEqual(s.fehler(), [], 'no error in the console');
});

test('during music the plan shows the refusal text, never a spinner; the stored plan stays readable', { skip }, async (t) => {
  const w = werkstatt('cdj-seite-musik-');
  const fixtur = await baueFixtur(w.neuerOrdner('fixtur'));
  const quelle = mitCues(fixtur);
  const stick = w.neuerOrdner('stick');
  const zustand = { musik: true };
  const u = await starteUmgebung(w, { sticks: [stick], quelle, zustand });
  const s = await starteChrome();
  t.after(async () => { await s.zu(); await u.zu(); w.raeume(); });
  // name and assign through the routes, the page is for looking
  const handle = (await u.ruf('GET', '/cdj/sticks')).j.sticks[0].id;
  const id = (await u.ruf('POST', `/cdj/stick/${handle}/benennen`, { name: 'Quiet stick' })).j.stick.id;
  await u.ruf('POST', `/cdj/stick/${id}/zuordnung`, { saetze: [], listen: [LISTE], shas: [], optionen: { memoryAbleiten: true, rasterLos: 'auslassen',
    spiegeln: true }, rev: 0 });
  await s.b.oeffne(`${u.basis}/cdj/index.html`);
  await s.bis(da('[data-rolle="stick"]'));
  await s.klick('[data-rolle="stick"] [data-rolle="waehle"]');
  await s.bis(da('[data-rolle="plan-knopf"]'));
  await s.klick('[data-rolle="plan-knopf"]');
  await s.bis(`${text('[data-rolle="meldung"]')}.includes(${JSON.stringify(textVon('musik_laeuft'))})`);
  assert.equal(await s.w(da('[data-rolle="spinner"]')), false, 'no spinner after the refusal');
  assert.equal(u.naht.starts.length, 0, 'no unit was started');
  assert.equal(await s.w(da('[data-gruppe="neu"]')), false, 'no plan is shown');
  await s.bild('6-musik-1280.png');

  // the same plan once the music stops; then the music starts again and the stored plan is still read
  zustand.musik = false;
  await s.klick('[data-rolle="plan-knopf"]');
  await s.bis(da('[data-gruppe="neu"]'));
  zustand.musik = true;
  await s.b.oeffne(`${u.basis}/cdj/index.html`);
  await s.bis(da('[data-rolle="stick"]'));
  await s.klick('[data-rolle="stick"] [data-rolle="waehle"]');
  await s.bis(da('[data-gruppe="neu"]'));
  assert.equal(await s.w(text('[data-gruppe="neu"] [data-rolle="anzahl"]')), '6', 'the stored plan is shown during music');
  assert.equal(await s.w(da('[data-rolle="spinner"]')), false);
});

test('refusals and hints are shown in the plan and in the report with their English texts, the other tracks are written', { skip }, async (t) => {
  const w = werkstatt('cdj-seite-abl-');
  const fixtur = await baueFixtur(w.neuerOrdner('fixtur'));
  const basis = mitCues(fixtur);
  const ohneRaster = fixtur.tracks[5], aendert = fixtur.tracks[3];
  const zustandQuelle = { veraendert: false };
  const UNBEKANNT = 'ffffffffffffffff';
  // a track without a beat grid (refused at planning), a playlist post nobody knows (refused at planning), and a source file that changes after
  // planning (refused by the run)
  const quelle = {
    ...basis,
    inhalt: (sha, art) => (sha === ohneRaster.sha && art === 'beats' ? null : basis.inhalt(sha, art)),
    sammlung: (slug) => { const s = basis.sammlung(slug); return { ...s, posten: [...s.posten, { id: 'px', art: 'track', material_id: UNBEKANNT }] }; },
    datei: (pfad) => {
      const d = basis.datei(pfad);
      return zustandQuelle.veraendert && d && pfad === aendert.pfad ? { ...d, mtimeMs: d.mtimeMs + 1000 } : d;
    },
  };
  const stick = w.neuerOrdner('stick');
  const u = await starteUmgebung(w, { sticks: [stick], quelle, zustand: { musik: false } });
  const s = await starteChrome();
  t.after(async () => { await s.zu(); await u.zu(); w.raeume(); });
  const handle = (await u.ruf('GET', '/cdj/sticks')).j.sticks[0].id;
  const id = (await u.ruf('POST', `/cdj/stick/${handle}/benennen`, { name: 'Refusal stick' })).j.stick.id;
  await u.ruf('POST', `/cdj/stick/${id}/zuordnung`, { saetze: [], listen: [LISTE], shas: [], optionen: { memoryAbleiten: true, rasterLos: 'auslassen',
    spiegeln: true }, rev: 0 });
  await s.b.oeffne(`${u.basis}/cdj/index.html`);
  await s.bis(da('[data-rolle="stick"]'));
  await s.klick('[data-rolle="stick"] [data-rolle="waehle"]');
  await s.bis(`${q(`[data-rolle="wahl"][data-slug="${LISTE}"]`)}?.checked === true`);   // the assignment is in: the layout no longer moves the button
  await s.klick('[data-rolle="plan-knopf"]');
  await s.bis(da('[data-gruppe="neu"]'));

  // the plan: five new tracks, two refusals with their texts, the hint of the missing grid
  await s.sei(`[${GRUPPEN.map(anz).join(',')}]`, ['5', '0', '0', '0'], 'five new tracks, the refused ones are not among them');
  const abgelehnt = await s.w(`${qa('[data-rolle="abgelehnt-zeile"]')}.map((e) => e.textContent)`);
  assert.equal(abgelehnt.length, 2, 'two refusals');
  assert.ok(abgelehnt.some((x) => x.includes(ohneRaster.sha.slice(0, 12)) && x.includes(textVon('kein_raster'))),
    `no grid is refused with its text: ${abgelehnt}`);
  assert.ok(abgelehnt.some((x) => x.includes(`${LISTE}/px`) && x.includes(textVon('track_ohne_datei'))),
    `an unknown post is refused with its text: ${abgelehnt}`);
  assert.match(await s.w(text('[data-rolle="abgelehnt"] h3')), /^Refused$/);
  assert.equal(await s.w(text('[data-rolle="hinweise"] h3')), 'Hints');
  assert.equal(await s.w(text('[data-rolle="hinweise"] li[data-code="kein_raster"] .warum')), modell.HINWEIS_TEXT.kein_raster);
  assert.equal(await s.w(`${qa('[data-rolle="plan-zeile"]')}.some((e) => e.textContent.includes(${JSON.stringify(ohneRaster.titel.slice(0, 20))}))`), false,
    'a refused track has no row in a group');
  await s.bild('8-abgelehnt-1280.png');

  // the run: the source of one track changes after planning, the run refuses it and writes the other four
  zustandQuelle.veraendert = true;
  await s.klick('[data-rolle="export-knopf"]');
  await s.bis(da('[data-rolle="bericht"]'));
  const stand = await s.w(`${qa('[data-rolle="lauf-zeile"]')}.map((e) => ({ sha: e.dataset.sha,
    stand: e.querySelector('[data-rolle="lauf-stand"]').textContent }))`);
  assert.equal(stand.length, 5, 'a row per planned track');
  assert.equal(stand.find((x) => x.sha === aendert.sha).stand, `refused: ${textVon('plan_veraltet')}`, 'the report names the refusal of the run');
  assert.equal(stand.filter((x) => x.stand === 'written').length, 4, 'the other tracks are written');
  assert.equal(await s.w(text('[data-rolle="bericht-geschrieben"]')), '4');
  assert.equal(await s.w(text('[data-rolle="bericht-uebersprungen"]')), '1');
  const berichtAbgelehnt = await s.w(`${qa('[data-rolle="bericht-abgelehnt"] li')}.map((e) => e.textContent)`);
  assert.equal(berichtAbgelehnt.length, 3, 'the report lists the two refusals of the plan and the one of the run');
  assert.ok(berichtAbgelehnt.some((x) => x.includes(textVon('plan_veraltet'))));
  assert.ok(berichtAbgelehnt.some((x) => x.includes(textVon('kein_raster'))));
  assert.equal((await u.ruf('GET', `/cdj/stick/${id}`)).j.inhalt.tracks.length, 4, 'four tracks are on the stick');
  await s.bild('9-bericht-abgelehnt-1280.png');
  assert.deepEqual(s.fehler(), [], 'no error in the console');
});

test('a refusal of the area is shown with its English text (an empty stick name)', { skip }, async (t) => {
  const w = werkstatt('cdj-seite-ki-');
  const fixtur = await baueFixtur(w.neuerOrdner('fixtur'));
  const quelle = mitCues(fixtur);
  const stick = w.neuerOrdner('stick');
  const zustand = { musik: false };
  const u = await starteUmgebung(w, { sticks: [stick], quelle, zustand });
  const s = await starteChrome();
  t.after(async () => { await s.zu(); await u.zu(); w.raeume(); });
  await s.b.oeffne(`${u.basis}/cdj/index.html`);
  await s.bis(da('[data-rolle="stick"]'));
  await s.klick('[data-rolle="stick"] [data-rolle="waehle"]');
  await s.bis(da('[data-rolle="name-knopf"]'));
  await s.tippe('[data-rolle="name-feld"]', '   ');
  await s.klick('[data-rolle="name-knopf"]');
  await s.bis(`${text('[data-rolle="meldung"]')}.length > 0`);
  assert.ok((await s.w(text('[data-rolle="meldung"]'))).startsWith(textVon('stick_name_unzulaessig')), 'the refusal text of the area is shown');
  assert.equal(await s.w(`${qa('[data-rolle="stick"] [data-rolle="zustand"]')}.map((e) => e.textContent).join()`), 'UNNAMED');
});

test('the page fits 390 px without horizontal scroll and shows its blocks', { skip }, async (t) => {
  const w = werkstatt('cdj-seite-eng-');
  const fixtur = await baueFixtur(w.neuerOrdner('fixtur'));
  const quelle = mitCues(fixtur);
  const fremd = await bauTemplate(w, quelle, 'fedcba9876543210fedcba9876543210', fixtur.tracks.map((x) => x.sha));
  fs.rmSync(path.join(fremd, 'PIONEER', 'cdj-stick.json'));
  const u = await starteUmgebung(w, { sticks: [fremd], quelle, zustand: { musik: false } });
  const s = await starteChrome(390, 800);
  t.after(async () => { await s.zu(); await u.zu(); w.raeume(); });
  await s.b.oeffne(`${u.basis}/cdj/index.html`);
  await s.bis(da('[data-rolle="stick"]'));
  await s.klick('[data-rolle="stick"] [data-rolle="waehle"]');
  await s.sei(`${qa('[data-rolle="track"]')}.length`, 6, 'six tracks');
  const mass = await s.w(`({ breite: document.documentElement.scrollWidth, fenster: window.innerWidth })`);
  assert.ok(mass.breite <= mass.fenster, `no horizontal scroll: ${JSON.stringify(mass)}`);
  await s.bild('7-fremd-390.png');
  assert.deepEqual(s.fehler(), []);
});

// APPLY in the preset browser of the DJ view (real page server, headless Chrome, no core, no sound): a preset of an EFFECT graph goes to the
// channel picked in EFFECTS, a preset of an instrument graph still to the instrument channel of INSTRUMENTS. Until 2026-12-24 both went to the
// instrument channel, so every effect preset ended in "the instrument of this preset is not installed".
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { echterServer } from './support/echter_server.mjs';
import { starteBrowser } from '../check/cdp.mjs';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const DSP = path.resolve(import.meta.dirname, '../../instruments/modular_dsp');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// records what the page posts, and keeps the first-start wizard away
const SPY = `(() => { const f = window.fetch.bind(window); window.posted = [];
  window.fetch = async (u, o) => {
    if (/erststart/i.test(String(u)) && (!o || !o.method || o.method === 'GET')) return new Response('{"zeigen":false}', { headers: { 'content-type': 'application/json' } });
    if (o?.method === 'POST') window.posted.push({ path: String(u), body: JSON.parse(o.body ?? '{}') });
    return f(u, o);
  };
  localStorage.setItem('djk-fx-reiter', 'place/5'); })()`;

test('APPLY of an effect preset asks for the channel picked in EFFECTS, of an instrument preset for the instrument channel', { skip: !CHROME && 'no Chrome', timeout: 120000 }, async (t) => {
  const s = await echterServer(t, 'fxapply');
  const graphs = process.env.CYPHERDJ_BK_ORDNER;
  for (const n of ['fx-voice-box', 'synth-poly']) fs.copyFileSync(path.join(DSP, 'demos', `${n}.json`), path.join(graphs, `${n}.json`));
  for (const f of ['kategorien.json', 'geraete.json']) fs.copyFileSync(path.join(DSP, f), path.join(graphs, f));
  const b = await starteBrowser({ breite: 1920, hoehe: 1080 });
  try {
    await b.sende('Page.addScriptToEvaluateOnNewDocument', { source: SPY });
    await b.oeffne(`${s.url}/index.html`, 60000);
    const until = async (expression) => { for (let i = 0; i < 400; i++) { if (await b.werte(expression)) return true; await wait(50); } return false; };
    assert.ok(await until(`!!document.querySelector('[data-bereich="presets"]')`));
    await wait(1500);
    await b.werte(`document.querySelector('[data-bereich="presets"]').click()`);
    const device = `[...document.querySelectorAll('#presets select')].find((x) => [...x.options].some((o) => o.value === 'baukasten'))`;
    assert.ok(await until(`!!document.querySelector('#presets input[data-preset-feld="q"]') && !!${device}`), 'the preset panel is there');
    await b.werte(`(() => { const s = ${device}; s.value = 'baukasten'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);   // the panel opens on the compressor
    const apply = async (search, slug) => {
      await b.werte(`(() => { window.posted = []; const i = document.querySelector('#presets input[data-preset-feld="q"]'); i.value = '${search}'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      const button = `document.querySelector('#presets [data-preset-aktion="anwenden"][data-preset-id$="${slug}"]')`;
      assert.ok(await until(`!!${button} && !${button}.disabled`), `APPLY of ${slug}`);
      await b.werte(`${button}.click()`);
      const ok = `[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'OK' && x.offsetParent !== null)`;
      assert.ok(await until(`!!${ok}`), `the question for ${slug}`);
      const question = await b.werte(`[...document.querySelectorAll('dialog[open], [role=dialog], [role=alertdialog]')].map((e) => e.innerText).join(' ')`);
      await b.werte(`${ok}.click()`);
      assert.ok(await until(`window.posted.some((p) => p.path === '/graph')`), `the graph of ${slug} is sent`);
      return { question, posted: await b.werte('window.posted') };
    };
    const effect = await apply('voice box dub', 'fx-voice-box-dub-shout');
    assert.match(effect.question, /Load fx-voice-box on \S+ and apply it\?/);
    assert.doesNotMatch(effect.question, /erz\//);
    assert.deepEqual(effect.posted.filter((p) => p.path === '/presets/anwenden').map((p) => p.body.ziel.kanal), ['place/5', 'place/5']);
    assert.deepEqual(effect.posted.find((p) => p.path === '/graph').body, { kanal: 'place/5', name: 'fx-voice-box' });
    const instrument = await apply('detroit strings', 'synth-poly-detroit-strings');
    assert.match(instrument.posted.find((p) => p.path === '/graph').body.kanal, /^erz\/\d+$/);
  } finally { await b.zu(); }
});

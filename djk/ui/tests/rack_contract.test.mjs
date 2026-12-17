// node --test tests/rack_contract.test.mjs: the rack route contract (areas/rack/contract.ts) loads without a build, names the routes of the plan,
// is the only place that declares its types, and its pad keys are the keys of kit_param.h (one name everywhere).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERTRAG = path.join(UI, 'areas/rack/contract.ts');
const quelle = fs.readFileSync(VERTRAG, 'utf8');
const { RACK_ROUTEN } = await import(VERTRAG);

test('route table: the routes of the plan (and the pad selection of W1-F) with method and path', () => {
  assert.deepEqual(Object.keys(RACK_ROUTEN).sort(), ['anspielen', 'aufnahme', 'aufnahme_lesen', 'auswahl', 'kit_waehlen', 'pad_aus_schnitt', 'pad_einstellen', 'pad_setzen', 'resample', 'rueckgaengig', 'welle', 'zustand']);
  assert.deepEqual(RACK_ROUTEN.zustand, { methode: 'GET', pfad: '/rack/zustand' });
  assert.deepEqual(RACK_ROUTEN.welle, { methode: 'GET', pfad: '/kits/welle' });
  assert.deepEqual(RACK_ROUTEN.aufnahme_lesen, { methode: 'GET', pfad: '/rack/aufnahme' });
  assert.deepEqual(RACK_ROUTEN.aufnahme, { methode: 'POST', pfad: '/rack/aufnahme' });
  for (const k of ['kit_waehlen', 'pad_setzen', 'pad_einstellen', 'rueckgaengig', 'anspielen', 'auswahl', 'resample', 'pad_aus_schnitt']) {
    assert.deepEqual(RACK_ROUTEN[k], { methode: 'POST', pfad: `/rack/${k}` });
  }
  const pfade = Object.values(RACK_ROUTEN).map((r) => `${r.methode} ${r.pfad}`);
  assert.equal(new Set(pfade).size, pfade.length, 'no route twice');
});

test('the contract has no runtime imports (a browser test can load it) and exports only types plus the table', () => {
  assert.ok(!/^\s*import\s/m.test(quelle), 'contract.ts imports nothing');
  const werte = [...quelle.matchAll(/^export\s+(const|function|class|let|var|enum)\s+(\w+)/gm)].map((m) => m[2]);
  assert.deepEqual(werte, ['RACK_ROUTEN']);
});

test('one source: no other file of areas/rack, ui/tests or ui/public/rack declares a type or interface the contract exports', () => {
  const namen = [...quelle.matchAll(/^export\s+(?:type|interface)\s+(\w+)/gm)].map((m) => m[1]);
  assert.ok(namen.length >= 15, 'the contract exports its types');
  const dateien = [];
  const sammle = (ordner) => {
    if (!fs.existsSync(ordner)) return;
    for (const e of fs.readdirSync(ordner, { withFileTypes: true })) {
      const p = path.join(ordner, e.name);
      if (e.isDirectory()) sammle(p);
      else if (/\.(ts|mjs|js)$/.test(e.name) && p !== VERTRAG && p !== fileURLToPath(import.meta.url)) dateien.push(p);
    }
  };
  for (const o of ['areas/rack', 'public/rack', 'tests']) sammle(path.join(UI, o));
  const doppelt = [];
  for (const d of dateien) {
    const text = fs.readFileSync(d, 'utf8');
    for (const n of namen) if (new RegExp(`^\\s*(?:export\\s+)?(?:type|interface)\\s+${n}\\b`, 'm').test(text)) doppelt.push(`${path.relative(UI, d)}: ${n}`);
  }
  assert.deepEqual(doppelt, [], 'declared twice, import them from areas/rack/contract.ts');
});

test('the pad keys of the contract are exactly the keys of kit_param.h plus the schema 2 keys', () => {
  const kopf = fs.readFileSync(path.join(UI, '../core/include/cypherdj/kit_param.h'), 'utf8');
  const tabelle = (name) => {
    const k = kopf.slice(kopf.indexOf(`${name}[`));
    return [...k.slice(0, k.indexOf('};')).matchAll(/\{"(\w+)",/g)].map((m) => m[1]);
  };
  const schema3 = [...tabelle('KIT_PARAM_FELDER'), ...tabelle('KIT_HUMANIZE_FELDER')];
  assert.equal(schema3.length, 27 + 2);
  const block = (name) => quelle.slice(quelle.indexOf(`interface ${name}`)).split('\n}')[0];
  const schluessel = (name) => [...block(name).matchAll(/^\s{2}(\w+)\??:/gm)].map((m) => m[1]);
  assert.deepEqual(schluessel('PadSchema3'), schema3, 'PadSchema3 lists every key of kit_param.h in table order');
  assert.deepEqual(schluessel('PadSchema2'), ['halbton', 'start_ms', 'ende_ms', 'attack_ms', 'release_ms', 'halten', 'choke', 'tasten']);
});

test('a rack file that names a contract type imports it from the contract (vacuous until W1-C adds its first file)', () => {
  const dateien = [];
  const sammle = (ordner) => {
    if (!fs.existsSync(ordner)) return;
    for (const e of fs.readdirSync(ordner, { withFileTypes: true })) {
      const p = path.join(ordner, e.name);
      if (e.isDirectory()) sammle(p);
      else if (/\.ts$/.test(e.name) && p !== VERTRAG) dateien.push(p);
    }
  };
  sammle(path.join(UI, 'areas/rack'));
  const namen = [...quelle.matchAll(/^export\s+(?:type|interface)\s+(\w+)/gm)].map((m) => m[1]);
  const importiert = /from\s+['"][^'"]*\/vertrag(?:\.ts)?['"]/;
  const ohne = dateien.filter((d) => {
    const text = fs.readFileSync(d, 'utf8');
    return namen.some((n) => new RegExp(`\\b${n}\\b`).test(text)) && !importiert.test(text);
  });
  assert.deepEqual(ohne.map((d) => path.relative(UI, d)), [], 'a rack file that uses contract types must import them from areas/rack/contract.ts');
});

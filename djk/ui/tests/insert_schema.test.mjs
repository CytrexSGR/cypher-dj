// insert_info: the schema of every insert kind, derived from the contract (INSERT_ARTEN) and pinned against the validator of insert_setzen.
// The schema is not a copy: these tests fail when the contract grows a kind or a parameter the schema does not describe, or when the
// validator accepts something else than the schema says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { neuesProjekt, MAX_INS, INSERT_ARTEN_AKTIV } from '../project/model.ts';
import { INSERT_ARTEN } from '../project/insert_key.ts';
import { insertArtenListe, insertSchema, schemaFelder } from '../project/insert_schema.ts';
import { EQ_TYPEN, EQ_STEIL, EQ_PLATZ, EQ_DYN_MODI, SAETT_PARAMETER } from '../public/production/inserts.js';

const basis = () => fuehreListeAus(neuesProjekt('T'), [{ befehl: 'spur_neu', art: 'audio', name: 'One' }], { quelle: 'andreas' }).projekt;
const setze = (p, a) => fuehreListeAus(p, [{ befehl: 'insert_setzen', strang_id: 's1', pos: 0, ...a }], { quelle: 'andreas' }).projekt;
const grund = (p, a) => { try { setze(p, a); return null; } catch (e) { if (!(e instanceof BefehlFehler)) throw e; return e.grund; } };
const stufe = (p) => p.spuren[0].inserts[0];
// bk needs an effect graph the project can look up; the pure reducer has no graph lookup, so any well formed name passes
const mitArt = (art, werte) => ({ art, ...(art === 'bk' ? { graph: 'fx-delay-sync' } : {}), ...(werte ? { werte } : {}) });

test('the kinds of the schema are exactly the kinds insert_setzen accepts', () => {
  const p = basis();
  const kandidaten = [...new Set([...Object.keys(INSERT_ARTEN), ...INSERT_ARTEN_AKTIV, 'host', 'nope', 'Komp', ''])];
  const angenommen = kandidaten.filter((art) => grund(p, mitArt(art)) !== 'art_unbekannt').sort();   // host fails later (no plugin), but not as an unknown kind
  assert.deepEqual(insertArtenListe().map((x) => x.art).sort(), angenommen);
  assert.ok(angenommen.includes('host') && !angenommen.includes('rack'), 'host is a kind of insert_setzen, rack is not');
  assert.deepEqual(angenommen.filter((a) => a !== 'host'), [...INSERT_ARTEN_AKTIV].sort());
});

test('per kind: latency, number of stages and field count come from the contract and the model', () => {
  for (const k of insertArtenListe()) {
    assert.equal(k.latenz_samples, INSERT_ARTEN[k.art].latenz, k.art);
    assert.equal(k.max_stufen, MAX_INS[k.art], k.art);
    assert.equal(k.felder_zahl, schemaFelder(k.art).length, k.art);
    assert.equal(typeof k.name, 'string'); assert.ok(k.name.length > 0);
  }
});

for (const art of INSERT_ARTEN_AKTIV) {
  test(`${art}: the fields are the values insert_setzen takes, with its ranges, steps and defaults`, () => {
    const felder = schemaFelder(art);
    const erwartet = INSERT_ARTEN[art].parameter.filter((q) => q.name !== 'an' && q.name !== 'sc');
    assert.deepEqual(felder.map((f) => f.name), erwartet.map((q) => q.name), 'same names in the same order as the contract minus an and sc');
    const p = basis();
    // a stage without werte holds the defaults the schema names
    const leer = stufe(setze(p, mitArt(art)));
    assert.deepEqual(Object.fromEntries(felder.map((f) => [f.name, f.vorgabe])), leer.werte);
    for (const f of felder) {
      assert.equal(grund(p, mitArt(art, { [f.name]: f.min })), null, `${f.name} at min ${f.min}`);
      assert.equal(grund(p, mitArt(art, { [f.name]: f.max })), null, `${f.name} at max ${f.max}`);
      assert.notEqual(grund(p, mitArt(art, { [f.name]: f.max + 1 })), null, `${f.name} above max is refused`);
      assert.notEqual(grund(p, mitArt(art, { [f.name]: f.min - 1 })), null, `${f.name} below min is refused`);
      if (f.ganz && f.max - f.min >= 1) assert.notEqual(grund(p, mitArt(art, { [f.name]: f.min + 0.5 })), null, `${f.name} takes whole numbers only`);
      if (!f.ganz) assert.equal(grund(p, mitArt(art, { [f.name]: (f.min + f.max) / 2 })), null, `${f.name} takes fractions`);
    }
    assert.equal(grund(p, mitArt(art, { zzz: 1 })), 'argument_unbekannt');
    assert.equal(grund(p, mitArt(art, { an: 1 })), 'argument_unbekannt', 'an is not a value: insert_an switches it');
    assert.equal(grund(p, mitArt(art, { sc: 1 })), 'argument_unbekannt', 'sc is not a value: it is its own argument');
  });
}

test('every step field has its labels, taken from the page tables (a new step field without labels fails here)', () => {
  const ohne = [];
  for (const art of INSERT_ARTEN_AKTIV) {
    for (const f of schemaFelder(art)) {
      if (f.kurve !== 'stufen') continue;
      if (!Array.isArray(f.optionen) || f.optionen.length !== f.max - f.min + 1) ohne.push(`${art}.${f.name}`);
    }
  }
  assert.deepEqual(ohne, []);
  const eq = schemaFelder('eq');
  assert.deepEqual(eq.find((f) => f.name === 'b3/typ').optionen, EQ_TYPEN);
  assert.deepEqual(eq.find((f) => f.name === 'b3/steil').optionen, EQ_STEIL);
  assert.deepEqual(eq.find((f) => f.name === 'b3/platz').optionen, EQ_PLATZ);
  assert.deepEqual(eq.find((f) => f.name === 'd2/dyn').optionen, EQ_DYN_MODI);
  assert.deepEqual(schemaFelder('saett').find((f) => f.name === 'kurve').optionen, SAETT_PARAMETER.find((q) => q.name === 'kurve').optionen);
  assert.equal(schemaFelder('komp').some((f) => f.optionen), false, 'a plain number carries no labels');
});

test('the collapsed form of a repeating group expands to exactly the full field list', () => {
  for (const art of INSERT_ARTEN_AKTIV) {
    const s = insertSchema(art), v = insertSchema(art, { voll: true });
    const ausgefaltet = s.felder.flatMap((f) => {
      if (f.n === undefined) return [f];
      const [von, bis] = f.n;
      return Array.from({ length: bis - von + 1 }, (_, i) => {
        const n = von + i;
        const { n: _n, vorgabe_je_n, name, ...rest } = f;
        return { name: name.replace('<n>', String(n)), ...rest, vorgabe: vorgabe_je_n ? vorgabe_je_n[i] : f.vorgabe };
      });
    });
    const norm = (l) => l.map((f) => JSON.stringify(Object.fromEntries(Object.entries(f).sort(([a], [b]) => a.localeCompare(b)).filter(([, x]) => x !== undefined))));
    // the folded form lists a group once, at the place of its first member, so the order differs from the contract's band-by-band order: compare as sets
    assert.deepEqual(norm(ausgefaltet).sort(), norm(v.felder).sort(), art);
    assert.deepEqual(v.felder.map((f) => f.name), schemaFelder(art).map((f) => f.name));
  }
  assert.ok(insertSchema('eq').felder.length < 25 && insertSchema('bk').felder.length < 5, 'eq and bk are short in the collapsed form');
  assert.ok(insertSchema('bk').felder.some((f) => f.name === 'k<n>' && f.n[0] === 1 && f.n[1] === 64));
  assert.equal(insertSchema('eq').felder.find((f) => f.name === 'b<n>/freq').vorgabe_je_n.length, 8, 'band defaults differ, so they are listed');
});

test('key, graph and notes of a kind come from the validator and the contract', () => {
  for (const art of ['komp', 'eq', 'mb']) {
    const sc = INSERT_ARTEN[art].parameter.find((q) => q.name === 'sc');
    assert.deepEqual(insertSchema(art).schluessel.sc, { min: sc.min, max: sc.max, vorgabe: sc.vorgabe }, art);
  }
  for (const art of ['lim', 'utility', 'saett', 'gate', 'trans', 'bild', 'bk', 'host']) assert.equal(insertSchema(art).schluessel, undefined, art);
  assert.equal(insertSchema('bk').graph.noetig, true);
  assert.equal(insertSchema('komp').graph, undefined);
  assert.match(insertSchema('utility').felder.find((f) => f.name === 'mono_unter').hinweis, /0.*off|off.*0/i);
  const p = basis();
  assert.equal(grund(p, mitArt('utility', { mono_unter: 0.5 })), 'argument_ungueltig', 'the note on mono_unter is the validator rule');
  assert.equal(grund(p, mitArt('utility', { mono_unter: 1 })), null);
  assert.equal(grund(p, mitArt('utility', { mono_unter: 0 })), null);
  // host: no values in the project, its own arguments
  const h = insertSchema('host');
  assert.deepEqual(h.felder, []); assert.ok(h.plugin_noetig === true && /plugin/.test(h.hinweis));
  assert.equal(h.max_stufen, MAX_INS.host);
});

test('an unknown kind is refused with the list of kinds', () => {
  assert.equal(insertSchema('rack'), null);
  assert.equal(insertSchema('nope'), null);
  assert.equal(insertSchema(undefined), null);
});

// Test helper of the one-source work (train F, page strand): a rewritten regex must match exactly the paths the frozen one matched and capture the same groups.
import assert from 'node:assert/strict';
import fs from 'node:fs';

export const NUMBERS = ['', '0', '00', '01', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '15', '16', '17', '31', '32', '33', '63', '64', '65', '99', '100', '119', '127', '128', '129', '159', '160', '161', '999', 'x'];
export const PREFIXES = ['deck', 'pad', 'bus', 'fx', 'send', 'erz', 'strom', 'spur', 'grp', 'ret', 'ein', 'container', 'master', 'cue', 'modul', 'midi', 'rack', 'plug', 'plugi', 'ins/komp', 'ins/eq', 'ins/lim', 'ins/bk'];

/** A de-duplicated corpus of console paths: every `p` and `p/n`, every `p/n/s` for each suffix (a suffix with `<n>` gets one entry per number),
 *  each of those with a trailing `/x`, a few plain heads and every string of `extra`. */
export function pathCorpus(suffixes = [], extra = []) {
  const out = new Set();
  for (const p of PREFIXES) {
    out.add(p);
    for (const n of NUMBERS) {
      const head = `${p}/${n}`;
      out.add(head);
      for (const s of suffixes) {
        const variants = s.includes('<n>') ? NUMBERS.map((m) => s.split('<n>').join(m)) : [s];
        for (const v of variants) {
          out.add(`${head}/${v}`);
          out.add(`${head}/${v}/x`);
        }
      }
    }
  }
  for (const s of ['master', 'cue', 'A', 'B', 'C', 'D', 'E']) out.add(s);
  for (const s of extra) out.add(s);
  return [...out];
}

/** The frozen expression `name` of fixture file `file` (folder fixtures/one_source). */
export function frozen(file, name) {
  const all = JSON.parse(fs.readFileSync(new URL('../fixtures/one_source/' + file, import.meta.url), 'utf8'));
  const o = all[name];
  if (!o) throw new Error(`frozen: no entry ${name} in ${file}`);
  return new RegExp(o.source, o.flags);
}

/** Same match and same groups for every string of the corpus; the corpus must hit the reference at least once. */
export function assertSameMatches(reference, candidate, corpus) {
  let hits = 0;
  for (const s of corpus) {
    reference.lastIndex = 0;
    candidate.lastIndex = 0;
    const a = reference.exec(s);
    candidate.lastIndex = 0;
    const b = candidate.exec(s);
    if (a !== null) hits++;
    assert.deepEqual(b === null ? null : [...b], a === null ? null : [...a], s);
  }
  assert.ok(hits > 0, 'the corpus never matches the reference: it proves nothing');
}

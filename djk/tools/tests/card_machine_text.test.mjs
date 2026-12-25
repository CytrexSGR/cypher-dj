// The craft cards carry groove box pattern text in ```djk-muster blocks. Each block must be read by the studio's own parser,
// and every break and preset a card names must be a factory one. A block names its tracks in order in its first comment line:
// `; spuren: bk bk bass`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { leseMaschinenText } from '../../ui/project/machine_text.ts';

const DJK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKILL = path.resolve(DJK, '..', 'docs', 'veroeffentlichung', 'public', 'skills', 'djk-craft');
const REFERENCES = path.join(SKILL, 'references');
const cards = readdirSync(REFERENCES).filter((f) => f.endsWith('.md')).map((f) => [f, readFileSync(path.join(REFERENCES, f), 'utf8')]);
const blocks = cards.flatMap(([file, text]) => [...text.matchAll(/^```djk-muster\n([\s\S]*?)^```$/gm)].map((m, i) => ({ file, nr: i + 1, text: m[1] })));

test('every groove box block of the cards is read by the parser', () => {
  assert.ok(blocks.length >= 6, `only ${blocks.length} blocks found`);
  for (const b of blocks) {
    const head = /^; spuren: (.+)$/m.exec(b.text);
    assert.ok(head, `${b.file} block ${b.nr}: the line "; spuren: ..." is missing`);
    const arten = head[1].trim().split(/\s+/);
    const read = leseMaschinenText(b.text, 'frei', arten.length, arten);
    assert.ok(Array.isArray(read), `${b.file} block ${b.nr}: ${JSON.stringify(read)}`);
    for (const m of read) assert.ok(m.spuren.length > 0, `${b.file} block ${b.nr}: a pattern without tracks`);
  }
});

// The blocks of one card go into one box, one after the other: a block whose track numbers mean something else than in the
// card's set up call writes drums onto a break track, or a bass line onto the drum machine.
test('the blocks of one card fit the box its set up calls make', () => {
  const sections = cards.flatMap(([file, text]) => text.split(/^(?=## )/m).map((s) => [`${file}, ${s.slice(3, s.indexOf('\n'))}`, s]));
  let fitted = 0;
  for (const [card, text] of sections) {
    const muster = [...text.matchAll(/^```djk-muster\n([\s\S]*?)^```$/gm)].map((m) => m[1]);
    if (muster.length === 0) continue;
    const neu = /aktion: "neu", platz: \d+, typ: "frei"(?:, spuren: \[([^\]]*)\])?/.exec(text);
    assert.ok(neu, `${card}: no set up call for the box`);
    const tracks = [...(neu[1] ?? '').matchAll(/"(bk:[a-z0-9-]+)"/g)].map((m) => m[1]);
    for (const m of text.matchAll(/aktion: "spur", platz: \d+, was: "neu", (factory: "breaks\/|geraet: "(bk:[a-z0-9-]+)")/g)) tracks.push(m[2] ?? 'break');
    const numbers = [];
    for (const block of muster) {
      const head = /^; spuren: (.+)$/m.exec(block)[1].trim().split(/\s+/);
      assert.equal(head.length, tracks.length, `${card}: a block names ${head.length} tracks, the set up makes ${tracks.length}`);
      numbers.push(/^muster (\d+)/m.exec(block)[1]);
      let track = null;
      for (const line of block.split('\n')) {
        const spur = /^spur (\d+)/.exec(line);
        if (spur) { track = tracks[Number(spur[1]) - 1]; continue; }
        const lane = /^noten (\S+)/.exec(line)?.[1];
        if (!lane) continue;
        const kind = lane === 'slice' ? 'break' : /^(kick|snare|ghost|clap|rim|hat|oh|ch|lt|mt)$/.test(lane) ? 'drums' : 'voice';
        const is = track === 'break' ? 'break' : /^bk:drums-/.test(track) ? 'drums' : 'voice';
        assert.equal(kind, is, `${card}, pattern ${numbers.at(-1)}: lane ${lane} on a track that is ${track}`);
      }
    }
    assert.equal(new Set(numbers).size, numbers.length, `${card}: pattern numbers ${numbers.join(' ')} repeat`);
    fitted += 1;
  }
  assert.ok(fitted >= 5, `only ${fitted} cards with box blocks`);
});

test('every factory break, box and preset the cards name exists', () => {
  const missing = [];
  for (const [file, text] of cards) {
    for (const [ref] of text.matchAll(/\bbreaks\/[a-z0-9-]+\.flac\b/g)) if (!existsSync(path.join(DJK, 'starter', 'takt', ref))) missing.push(`${file}: ${ref}`);
    for (const [, id] of text.matchAll(/\bwerk: "([a-z0-9-]+)"/g)) if (!existsSync(path.join(DJK, 'starter', 'boxes', `${id}.json`))) missing.push(`${file}: box ${id}`);
    for (const [, name] of text.matchAll(/\bwerk:baukasten\/([a-z0-9-]+)/g)) if (!existsSync(path.join(DJK, 'ui', 'presets', 'factory', 'modular', `${name}.preset.json`))) missing.push(`${file}: preset ${name}`);
  }
  assert.deepEqual(missing, []);
});

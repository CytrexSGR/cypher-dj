// DeviceSQL strings (spec 4.1): short ASCII, long ASCII, long UTF-16LE; vectors measured on the reference, round trip, boundaries
import test from 'node:test';
import assert from 'node:assert/strict';
import { schreibeString, liesString, ISRC_LEER } from '../pdb/strings.ts';

const hex = (b) => b.toString('hex');

test('short ASCII vectors: empty is 03, "1" is 05 31, "ON" is 07 4f 4e', () => {
  assert.equal(hex(schreibeString('')), '03');
  assert.equal(hex(schreibeString('1')), '0531');
  assert.equal(hex(schreibeString('ON')), '074f4e');
});

test('126 ASCII bytes are the longest short string: first byte 0xff, total length 127', () => {
  const b = schreibeString('a'.repeat(126));
  assert.equal(b.length, 127);
  assert.equal(b[0], ((126 + 1) << 1) | 1);
  assert.equal(b[0], 0xff);
  assert.deepEqual([...b.subarray(1)], new Array(126).fill(0x61));
});

test('127 ASCII bytes are long ASCII: 40, u16 LE length including the 4-byte head, 00 pad, text', () => {
  const b = schreibeString('b'.repeat(127));
  assert.equal(b.length, 131);
  assert.equal(b[0], 0x40);
  assert.equal(b.readUInt16LE(1), 131);
  assert.equal(b[3], 0x00);
  assert.equal(b.subarray(4).toString('latin1'), 'b'.repeat(127));
});

test('a non-ASCII character makes it long UTF-16LE: 90, length including the head, pad, UTF-16LE text', () => {
  const m = schreibeString('Mädchen');
  assert.equal(m[0], 0x90);
  assert.equal(m.readUInt16LE(1), 4 + 7 * 2);
  assert.equal(m.length, 4 + 14);
  assert.equal(m[3], 0x00);
  assert.equal(m.subarray(4).toString('utf16le'), 'Mädchen');
});

test('a character outside the BMP is a surrogate pair (3d d8 00 de for U+1F600), counted in the length', () => {
  const b = schreibeString('a😀b');
  assert.equal(b[0], 0x90);
  assert.equal(b.readUInt16LE(1), 4 + 4 * 2);
  assert.equal(hex(b.subarray(4)), '6100' + '3dd800de' + '6200');
});

test('whitespace-only text is plain ASCII (short), a single non-ASCII character is UTF-16', () => {
  assert.equal(hex(schreibeString('  ')), '072020');
  assert.equal(schreibeString('é')[0], 0x90);
  assert.equal(schreibeString('日本語')[0], 0x90);
});

test('round trip for every form and boundary, with the consumed length', () => {
  const faelle = ['', '1', 'ON', ' ', 'a'.repeat(125), 'a'.repeat(126), 'a'.repeat(127), 'a'.repeat(300),
    'Mädchen', 'a😀b', '😀', '日本語', 'ä'.repeat(300), 'x'.repeat(299) + '😀'];
  for (const s of faelle) {
    const b = schreibeString(s);
    assert.deepEqual(liesString(b, 0), { text: s, laenge: b.length }, JSON.stringify(s.slice(0, 20)));
  }
});

test('liesString reads at an offset inside a larger buffer and reports the length of just that string', () => {
  const a = schreibeString('Mädchen'), c = schreibeString('ON');
  const heap = Buffer.concat([Buffer.from([0xaa, 0xbb]), a, c, Buffer.from([0xcc])]);
  assert.deepEqual(liesString(heap, 2), { text: 'Mädchen', laenge: a.length });
  assert.deepEqual(liesString(heap, 2 + a.length), { text: 'ON', laenge: c.length });
});

test('the ISRC form (90, length, pad, 03, ASCII, NUL) reads as its ASCII text only when the caller says the slot is the ISRC slot', () => {
  const isrc = Buffer.concat([Buffer.from([0x90, 0, 0, 0x00, 0x03]), Buffer.from('USABC1234567', 'latin1'), Buffer.from([0x00])]);
  isrc.writeUInt16LE(isrc.length, 1);
  assert.deepEqual(liesString(isrc, 0, { isrc: true }), { text: 'USABC1234567', laenge: isrc.length });
  // without the option 0x90 is always UTF-16LE: the form is never guessed from the body
  assert.equal(liesString(isrc, 0).text, isrc.subarray(4).toString('utf16le'));
});

test('a UTF-16 text whose first code unit ends in 03 is not mistaken for the ISRC form', () => {
  for (const x of ['ăsta', 'Ѓ', '\u0303x', 'ă😀', 'ăb']) {
    const b = schreibeString(x);
    assert.equal(b[4], 0x03, x);
    assert.deepEqual(liesString(b, 0), { text: x, laenge: b.length }, x);
  }
});

test('UTF-16 texts whose bytes look like the ISRC body (03, printable, NUL) round-trip without the option', () => {
  // U+4E03 is 03 4e and 'A' is 41 00: the body 03 4e 41 00 has the shape of an ISRC and is still plain UTF-16LE
  for (const x of ['\u4e03A', '\u2003A', '\u4e03b', '\u4e03\u4e03A', '\u4e03AB\u4e03C']) {
    const b = schreibeString(x);
    assert.equal(b[0], 0x90, x);
    assert.deepEqual(liesString(b, 0), { text: x, laenge: b.length }, x);
  }
  const b = schreibeString('\u4e03A');
  assert.equal(hex(b), '90080000' + '034e4100');
});

test('ISRC_LEER is the empty short form that the ISRC slot of a written track row takes', () => {
  assert.equal(hex(ISRC_LEER), '03');
  assert.deepEqual(liesString(ISRC_LEER, 0), { text: '', laenge: 1 });
  assert.equal(ISRC_LEER.equals(schreibeString('')), true);
});

test('negative control: a broken length byte is not read back as the original', () => {
  const b = schreibeString('Mädchen');
  b.writeUInt16LE(b.length - 2, 1);
  assert.notDeepEqual(liesString(b, 0), { text: 'Mädchen', laenge: b.length });
});

test('refusals: a string that cannot fit the 16-bit length of the long forms, and reads past the buffer end', () => {
  assert.throws(() => schreibeString('a'.repeat(70000)), (e) => e.code === 'name_unzulaessig');
  assert.throws(() => liesString(Buffer.alloc(0), 0), RangeError);
  const kurz = schreibeString('abc');
  assert.throws(() => liesString(kurz.subarray(0, 2), 0), RangeError);
  const lang = schreibeString('Mädchen');
  assert.throws(() => liesString(lang.subarray(0, 6), 0), RangeError);
});

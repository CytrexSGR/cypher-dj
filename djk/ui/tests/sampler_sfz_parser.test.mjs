// SFZ import, the pure part: the text parser (headers, inheritance, defines, includes, notes, Windows paths, loop modes, ignored opcodes) and the writer.
// No file is touched; includes come from a map.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSfz, noteVonName, schreibeSfz } from '../sampler/sfz.ts';

const ein = (text, dateien = {}) => parseSfz(text, { inkludiere: (p) => (p in dateien ? { text: dateien[p], ordner: '' } : null) });

test('note names: c4 is 60, sharps, flats, negative octaves, plain numbers, octave_offset', () => {
  assert.equal(noteVonName('c4'), 60);
  assert.equal(noteVonName('C#4'), 61);
  assert.equal(noteVonName('db4'), 61);
  assert.equal(noteVonName('a0'), 21);
  assert.equal(noteVonName('c-1'), 0);
  assert.equal(noteVonName('g9'), 127);
  assert.equal(noteVonName('36'), 36);
  assert.equal(noteVonName('-1'), -1);
  assert.equal(noteVonName('hello'), null);
  assert.equal(noteVonName('c4', 1), 72);
});

test('a plain region: defaults and the key shorthand', () => {
  const r = ein('<region> sample=a.wav key=48').regionen;
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].sample, r[0].lokey, r[0].hikey, r[0].keycenter, r[0].lovel, r[0].hivel], ['a.wav', 48, 48, 48, 1, 127]);
  assert.deepEqual([r[0].tune, r[0].volume, r[0].pan, r[0].art, r[0].loopMode], [0, 0, 0, 'attack', null]);
  const d = ein('<region> sample=b.wav').regionen[0];
  assert.deepEqual([d.lokey, d.hikey, d.keycenter], [0, 127, 60]);
});

test('lokey, hikey and pitch_keycenter beat the key shorthand when written after it; note names work', () => {
  const r = ein('<region> sample=a.wav key=c4 lokey=c3 hikey=e4 pitch_keycenter=d4').regionen[0];
  assert.deepEqual([r.lokey, r.hikey, r.keycenter], [48, 64, 62]);
});

test('header inheritance: global, master, group, region; a lower header resets what is below it', () => {
  const t = `
<global> volume=-3 lovel=1 hivel=127
<master> pan=20
<group> lokey=0 hikey=59 pitch_keycenter=48 volume=-6
<region> sample=a.wav
<region> sample=b.wav volume=0 pan=-50
<group> lokey=60 hikey=127 pitch_keycenter=72
<region> sample=c.wav
<master> pan=0
<group> key=10
<region> sample=d.wav`;
  const r = ein(t).regionen;
  assert.equal(r.length, 4);
  assert.deepEqual([r[0].volume, r[0].pan, r[0].lokey, r[0].hikey, r[0].keycenter], [-6, 0.2, 0, 59, 48]);
  assert.deepEqual([r[1].volume, r[1].pan], [0, -0.5]);
  assert.deepEqual([r[2].volume, r[2].lokey, r[2].keycenter], [-3, 60, 72]);   // the new group resets its own volume: the global one shows again
  assert.deepEqual([r[3].pan, r[3].lokey, r[3].volume], [0, 10, -3]);
});

test('control: default_path is put before the sample; backslashes become slashes', () => {
  const t = '<control> default_path=Samples\\Piano\\\n<region> sample=C4.wav key=60\n<region> sample=sub\\D4.wav key=62';
  const r = ein(t).regionen;
  assert.deepEqual(r.map((x) => x.sample), ['Samples/Piano/C4.wav', 'Samples/Piano/sub/D4.wav']);
});

test('a sample name with spaces runs to the next opcode; opcodes may share a line or not', () => {
  const t = '<region> sample=Grand Piano/C 4 soft.wav lokey=60\nhikey=62 pitch_keycenter=61\n';
  const r = ein(t).regionen[0];
  assert.equal(r.sample, 'Grand Piano/C 4 soft.wav');
  assert.deepEqual([r.lokey, r.hikey, r.keycenter], [60, 62, 61]);
});

test('comments: line and block', () => {
  const t = '// <region> sample=no.wav\n<region> sample=a.wav /* hidden\nacross lines */ key=40 // trailing\n';
  const r = ein(t).regionen;
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].sample, r[0].lokey], ['a.wav', 40]);
});

test('#define: $variables in values and in later defines; the longest name wins', () => {
  const t = '#define $KICK 36\n#define $KICKHI 37\n#define $DIR Drums/\n<control> default_path=$DIR\n<region> sample=k.wav key=$KICK\n<region> sample=h.wav key=$KICKHI';
  const r = ein(t).regionen;
  assert.deepEqual(r.map((x) => [x.sample, x.lokey]), [['Drums/k.wav', 36], ['Drums/h.wav', 37]]);
});

test('#include: the text of the file is read in place and inherits the headers above it; a missing include is reported', () => {
  const t = '<group> lokey=40 hikey=40\n#include "a.sfz"\n<region> sample=z.wav\n#include "nope.sfz"';
  const e = ein(t, { 'a.sfz': '<region> sample=y.wav\n' });
  assert.deepEqual(e.regionen.map((x) => [x.sample, x.lokey]), [['y.wav', 40], ['z.wav', 40]]);
  assert.ok(e.warnungen.some((w) => /nope\.sfz/.test(w)), e.warnungen.join('|'));
});

test('an include cycle is cut by the depth limit and said', () => {
  const e = ein('#include "a.sfz"', { 'a.sfz': '<region> sample=y.wav\n#include "a.sfz"' });
  assert.ok(e.regionen.length >= 2 && e.regionen.length <= 12);
  assert.ok(e.warnungen.some((w) => /nested too deep|cycle/.test(w)), e.warnungen.join('|'));
});

test('tune, transpose, volume, pan, velocity range, offset, end', () => {
  const r = ein('<region> sample=a.wav key=60 transpose=2 tune=-30 volume=-4.5 pan=-100 lovel=10 hivel=20 offset=100 end=999').regionen[0];
  assert.equal(r.tune, 170);   // cents: 2 semitones minus 30
  assert.equal(r.volume, -4.5);
  assert.equal(r.pan, -1);
  assert.deepEqual([r.lovel, r.hivel, r.offset, r.end], [10, 20, 100, 999]);
});

test('lovel=0 is 1; a region that can never play is skipped and counted', () => {
  const e = ein('<region> sample=a.wav lovel=0 hivel=127\n<region> sample=b.wav hivel=0\n<region> sample=c.wav lokey=70 hikey=60\n<region> sample=d.wav hikey=-1\n<region> sample=e.wav end=-1\n<region> key=60');
  assert.deepEqual(e.regionen.map((x) => x.sample), ['a.wav']);
  assert.equal(e.regionen[0].lovel, 1);
  assert.equal(e.uebersprungen.find((x) => x.grund === 'never_plays').anzahl, 4);
  assert.equal(e.uebersprungen.find((x) => x.grund === 'no_sample').anzahl, 1);
});

test('generator samples (*sine) are skipped and counted', () => {
  const e = ein('<region> sample=*sine key=60\n<region> sample=a.wav key=61');
  assert.deepEqual(e.regionen.map((x) => x.sample), ['a.wav']);
  assert.equal(e.uebersprungen.find((x) => x.grund === 'generator').anzahl, 1);
});

test('loop modes and points; loopstart / loopend aliases', () => {
  const t = `<group> sample=g.wav
<region> loop_mode=no_loop
<region> loop_mode=one_shot
<region> loop_mode=loop_continuous loop_start=100 loop_end=900
<region> loop_mode=loop_sustain loopstart=5 loopend=50
<region> loop_mode=loop_continuous
<region> loop_mode=bogus`;
  const r = ein(t);
  assert.deepEqual(r.regionen.map((x) => x.loopMode), ['no_loop', 'one_shot', 'loop_continuous', 'loop_sustain', 'loop_continuous', null]);
  assert.deepEqual([r.regionen[2].loopStart, r.regionen[2].loopEnd, r.regionen[3].loopStart, r.regionen[3].loopEnd, r.regionen[4].loopStart], [100, 900, 5, 50, null]);
  assert.equal(r.ignoriert.find((x) => x.opcode === 'loop_mode=bogus').anzahl, 1);
});

test('trigger=release is a release zone; first and legato are counted as ignored values and play as attack', () => {
  const r = ein('<region> sample=a.wav trigger=release\n<region> sample=b.wav trigger=attack\n<region> sample=c.wav trigger=first\n<region> sample=d.wav trigger=release_key');
  assert.deepEqual(r.regionen.map((x) => x.art), ['release', 'attack', 'attack', 'release']);
  assert.equal(r.ignoriert.find((x) => x.opcode === 'trigger=first').anzahl, 1);
});

test('round robin: seq_length and seq_position', () => {
  const r = ein('<group> seq_length=3 lokey=60 hikey=60\n<region> sample=a.wav seq_position=1\n<region> sample=b.wav seq_position=2\n<region> sample=c.wav seq_position=3').regionen;
  assert.deepEqual(r.map((x) => [x.seqLength, x.seqPosition]), [[3, 1], [3, 2], [3, 3]]);
});

test('ampeg_* are read per region (seconds, sustain in percent)', () => {
  const r = ein('<global> ampeg_attack=0.01 ampeg_decay=0.2 ampeg_sustain=80 ampeg_release=0.5\n<region> sample=a.wav').regionen[0];
  assert.deepEqual(r.huelle, { attack: 0.01, decay: 0.2, sustain: 80, release: 0.5 });
});

test('ignored opcodes: counted per region that has them (inherited ones included), with headers that are not read', () => {
  const t = `<global> fil_type=lpf_2p cutoff=2000
<group> group=1 off_by=2
<region> sample=a.wav lfo01_freq=3
<region> sample=b.wav cutoff=500
<curve> curve_index=1 v000=0 v127=1
<effect> type=reverb`;
  const e = ein(t);
  const n = Object.fromEntries(e.ignoriert.map((x) => [x.opcode, x.anzahl]));
  assert.deepEqual(n, { fil_type: 2, cutoff: 2, group: 2, off_by: 2, lfo01_freq: 1, '<curve>': 1, '<effect>': 1 });
  assert.deepEqual(e.ignoriert.map((x) => x.anzahl), [...e.ignoriert.map((x) => x.anzahl)].sort((a, b) => b - a), 'most frequent first');
  assert.equal(e.regionen.length, 2);
});

test('supported opcodes are never listed as ignored', () => {
  const e = ein('<region> sample=a.wav lokey=1 hikey=2 pitch_keycenter=1 lovel=1 hivel=2 tune=1 transpose=1 volume=1 pan=1 offset=1 end=9 loop_mode=no_loop loop_start=1 loop_end=2 trigger=attack ampeg_attack=1 ampeg_decay=1 ampeg_sustain=1 ampeg_release=1 seq_length=1 seq_position=1 group_label=p');
  assert.deepEqual(e.ignoriert, []);
});

test('the writer: regions with relative samples, tuning in cents, loop points, release, cells as round robin', () => {
  const zonen = [
    { sample: 'Samples/001_C4_v1-127.wav', lo: 48, hi: 72, vlo: 1, vhi: 127, grund: 60, gain_db: 0, pan: 0, laenge: 1000 },
    { sample: 'Samples/002_C5.wav', lo: 73, hi: 96, vlo: 1, vhi: 127, grund: 84.25, gain_db: -3.5, pan: 0.5, laenge: 500, loop: [100, 400], lage: 'f' },
    { sample: 'Samples/003_rel.wav', lo: 48, hi: 72, vlo: 1, vhi: 127, grund: 60, gain_db: 0, pan: 0, laenge: 200, art: 'release' },
  ];
  const text = schreibeSfz(zonen, { name: 'Test', huelle: { attack_ms: 10, release_ms: 300 } });
  assert.doesNotMatch(text, /default_path/);
  const r = parseSfz(text).regionen;
  assert.equal(r.length, 3);
  assert.deepEqual(r.map((x) => x.sample), zonen.map((z) => z.sample));
  assert.deepEqual([r[1].lokey, r[1].hikey, r[1].keycenter, r[1].tune, r[1].volume, r[1].pan], [73, 96, 84, -25, -3.5, 0.5]);
  assert.deepEqual([r[1].loopMode, r[1].loopStart, r[1].loopEnd, r[1].label], ['loop_continuous', 100, 399, 'f']);
  assert.equal(r[0].loopMode, 'no_loop');
  assert.equal(r[2].art, 'release');
  assert.deepEqual(r[0].huelle, { attack: 0.01, release: 0.3 });
});

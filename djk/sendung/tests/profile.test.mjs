import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../profile.ts';

const mit = (o) => ({ ...P.PROFIL_VORGABE, ...o });
const gut = (o) => { const r = P.pruefeProfil(mit(o)); assert.equal(r.ok, true, JSON.stringify(o) + ' ' + JSON.stringify(r)); return r.profil; };
const schlecht = (o, feld) => {
  const r = P.pruefeProfil(mit(o));
  assert.equal(r.ok, false, JSON.stringify(o));
  assert.equal(r.grund, 'ziel_ungueltig');
  assert.ok(r.detail.includes(feld), `detail "${r.detail}" should name ${feld}`);
};

test('the default profile is MP3 192 kbit 48 kHz, gain 0 and ceiling -1 dBFS, and it is valid', () => {
  assert.deepEqual(P.PROFIL_VORGABE, { format: 'mp3', kbit: 192, rate: 48000, gain_db: 0, decke_db: -1 });
  assert.deepEqual(gut({}), P.PROFIL_VORGABE);
});

test('mp3 accepts exactly the listed bitrates', () => {
  for (const k of [96, 112, 128, 160, 192, 224, 256, 320]) gut({ kbit: k });
  for (const k of [64, 95, 97, 100, 191, 321, 0, -1]) schlecht({ kbit: k }, 'kbit');
});

test('aac accepts 64 to 320 kbit and refuses the values next to the edges', () => {
  gut({ format: 'aac', kbit: 64 });
  gut({ format: 'aac', kbit: 320 });
  schlecht({ format: 'aac', kbit: 63 }, 'kbit');
  schlecht({ format: 'aac', kbit: 321 }, 'kbit');
});

test('opus accepts 64 to 192 kbit and refuses the values next to the edges', () => {
  gut({ format: 'opus', kbit: 64 });
  gut({ format: 'opus', kbit: 192 });
  schlecht({ format: 'opus', kbit: 63 }, 'kbit');
  schlecht({ format: 'opus', kbit: 193 }, 'kbit');
});

test('gain accepts -12 to +6 dB and the ceiling -6 to 0 dBFS, the next step is refused', () => {
  gut({ gain_db: -12 });
  gut({ gain_db: 6 });
  gut({ gain_db: 1.5 });
  schlecht({ gain_db: -12.1 }, 'gain_db');
  schlecht({ gain_db: 6.1 }, 'gain_db');
  gut({ decke_db: -6 });
  gut({ decke_db: 0 });
  schlecht({ decke_db: -6.1 }, 'decke_db');
  schlecht({ decke_db: 0.1 }, 'decke_db');
});

test('numbers must be finite numbers, not strings', () => {
  schlecht({ kbit: '192' }, 'kbit');
  schlecht({ gain_db: NaN }, 'gain_db');
  schlecht({ decke_db: Infinity }, 'decke_db');
  schlecht({ kbit: 192.5 }, 'kbit');
});

test('the sample rate is 48000 or 44100, opus only 48000 (decision 11)', () => {
  gut({ rate: 44100 });
  gut({ format: 'aac', rate: 44100 });
  gut({ format: 'opus', rate: 48000 });
  schlecht({ format: 'opus', rate: 44100 }, 'rate');
  schlecht({ rate: 32000 }, 'rate');
});

test('an unknown format and a non-object are refused with a field name', () => {
  schlecht({ format: 'flac' }, 'format');
  for (const roh of [null, 'mp3', 7, []]) {
    const r = P.pruefeProfil(roh);
    assert.equal(r.ok, false);
    assert.equal(r.grund, 'ziel_ungueltig');
    assert.ok(r.detail.includes('profil'));
  }
});

test('missing fields take the defaults and unknown fields are dropped', () => {
  const r = P.pruefeProfil({ format: 'aac', kbit: 128, extra: 'x' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.profil, { format: 'aac', kbit: 128, rate: 48000, gain_db: 0, decke_db: -1 });
  assert.deepEqual(P.pruefeProfil({}).profil, P.PROFIL_VORGABE);
});

test('two targets with the same profile give one key, a different gain gives another', () => {
  const a = gut({});
  const b = gut({ extra: 1 });
  assert.equal(P.profilSchluessel(a), P.profilSchluessel(b));
  for (const o of [{ kbit: 128 }, { format: 'aac' }, { rate: 44100 }, { gain_db: 1 }, { decke_db: -2 }]) {
    assert.notEqual(P.profilSchluessel(gut(o)), P.profilSchluessel(a), JSON.stringify(o));
  }
  assert.equal(P.profilSchluessel(gut({ gain_db: -0 })), P.profilSchluessel(gut({ gain_db: 0 })));
});

test('at most two distinct profiles; equal profiles collapse to one', () => {
  assert.equal(P.MAX_PROFILE, 2);
  const a = gut({});
  const b = gut({ format: 'aac', kbit: 128 });
  const c = gut({ format: 'opus', kbit: 96 });
  const ok = P.pruefeProfilZahl([a, { ...a }, b, a, b]);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.profile, [a, b]);
  assert.equal(P.pruefeProfilZahl([]).ok, true);
  const zu = P.pruefeProfilZahl([a, b, c]);
  assert.equal(zu.ok, false);
  assert.equal(zu.grund, 'sendung_zu_viele_profile');
  for (const p of [a, b, c]) assert.ok(zu.detail.includes(P.profilSchluessel(p)), `detail "${zu.detail}" names ${P.profilSchluessel(p)}`);
});

test('content types per format', () => {
  assert.equal(P.contentType('mp3'), 'audio/mpeg');
  assert.equal(P.contentType('aac'), 'audio/aacp');
  assert.equal(P.contentType('opus'), 'audio/ogg');
});

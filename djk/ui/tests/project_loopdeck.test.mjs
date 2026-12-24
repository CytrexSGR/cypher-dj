// Loop player: model fields (Gruppe.loopdeck, Spur.zellen, Spur.filter), their validation and the helpers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt, pruefeProjekt, neueId, loopDeckSpuren, spurSicht, LOOP_RASTER_BEATS } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { pultFencedLoopTracks, pultPlaces } from '../../contract/pult.ts';
import { livePlayer } from './support/project.mjs';

const kopie = (x) => JSON.parse(JSON.stringify(x));
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const SHA = 'a'.repeat(64);
const zelle = (id, extra = {}) => ({ id, name: 'Loop', farbe: 3, art: 'loop', sha256: SHA, beats: 4, bpm: 120, gain_db: 0, ...extra });

// a live project as the store makes it: the loop player group g1 with its tracks s1.. in the last place
const spieler = () => kopie(livePlayer());
const fehler = (p) => { const u = pruefeProjekt(kopie(p)); return 'fehler' in u ? u.fehler : null; };
const mut = (f) => { const p = spieler(); f(p); return fehler(p); };

test('a valid player with cells and a filter passes and the helpers find it', () => {
  const p = spieler();
  p.spuren[0].zellen[0] = zelle('z1'); p.spuren[0].zellen[7] = zelle('z2', { art: 'einmal', pfad_hinweis: 'audio/a.wav' });
  delete p.spuren[0].zellen[7].beats; delete p.spuren[0].zellen[7].bpm;
  p.spuren[1].filter = -0.5;
  const u = pruefeProjekt(kopie(p));
  assert.ok('projekt' in u, JSON.stringify(u));
  assert.equal(u.projekt.loopplayer, p.gruppen[0].id);
  assert.equal(loopDeckSpuren(u.projekt, u.projekt.gruppen[0]).length, pultFencedLoopTracks);
  assert.deepEqual(LOOP_RASTER_BEATS, { '1/4': 0.25, '1/2': 0.5, '1': 1, takt: 4, '4takte': 16 });
});

test('the loop player only on a top group of a live project', () => {
  assert.match(mut((p) => { delete p.live; delete p.plaetze; delete p.loopplayer; }), /only in the live container/);
  assert.match(mut((p) => { p.gruppen[0].loopdeck.raster = 'x'; }), /raster/);
  assert.match(mut((p) => { p.gruppen.push({ ...kopie(p.gruppen[0]), id: 'g9', nr: 9 }); p.gruppen[0].ausgang = { art: 'gruppe', id: 'g9' }; delete p.gruppen[1].loopdeck; }), /top group/);
});

test('loopdeck, modul and seq exclude each other on one group', () => {
  assert.match(mut((p) => { p.gruppen[0].seq = { schema: 2 }; }), /not several/);
  assert.match(mut((p) => { p.gruppen[0].modul = { quelle_sha256: SHA, titel: 't', fassung: 'f', basis_bpm: 120, von_beat: 0, laenge_beats: 4, bpm: 120, datum: '2026-01-01' }; }), /not several/);
});

test('one loop group, only in its fixed place; a second group, another place or another type is refused', () => {
  assert.match(mut((p) => { p.gruppen.push({ ...kopie(p.gruppen[0]), id: 'g9', nr: 9 }); }), /the one loop group/);
  assert.match(mut((p) => { p.plaetze[1] = { typ: 'loops', gruppe: p.gruppen[0].id }; }), /only in its fixed place/);
  assert.match(mut((p) => { p.plaetze[1] = { typ: 'stems', gruppe: p.gruppen[0].id }; }), /not a stems group/);
  assert.match(mut((p) => { p.plaetze[pultPlaces - 1] = { typ: 'leer' }; }), /holds the loop player/);
});

test('its audio member tracks, as many as the console says, without clips', () => {
  const n = new RegExp(`exactly ${pultFencedLoopTracks} member tracks`);
  assert.match(mut((p) => { delete p.spuren[3].ausgang; }), n);
  const instrument = (s) => { s.art = 'instrument'; s.geraet = { art: 'intern', name: 'bk', graph: 'drums-909', parameter: {} }; delete s.zellen; delete s.filter; delete s.eq; };
  assert.match(mut((p) => { instrument(p.spuren[3]); }), /not an audio track/);
  assert.match(mut((p) => { p.spuren[0].clips.push({ id: 'c1', art: 'audio', name: 'c1', start_beat: 0, laenge_beats: 4, quelle: { sha256: SHA, pfad_hinweis: '' }, dekodiert: 'nein', offset_s: 0, gain_db: 0, fade_ein_beats: 0, fade_aus_beats: 0 }); }), /has clips/);
});

test('zellen: exactly 8 entries, each null or a valid cell', () => {
  assert.match(mut((p) => { p.spuren[0].zellen.pop(); }), /array of 8/);
  const bad = (f) => mut((p) => { p.spuren[0].zellen[0] = zelle('z1'); f(p.spuren[0].zellen[0]); });
  assert.match(bad((z) => { z.name = ''; }), /name/);
  assert.match(bad((z) => { z.name = 'x'.repeat(65); }), /name/);
  assert.match(bad((z) => { z.farbe = 16; }), /farbe/);
  assert.match(bad((z) => { z.farbe = 1.5; }), /farbe/);
  assert.match(bad((z) => { z.sha256 = 'abc'; }), /sha256/);
  assert.match(bad((z) => { delete z.beats; }), /beats/);
  assert.match(bad((z) => { z.beats = 0.1; }), /beats/);
  assert.match(bad((z) => { z.beats = 4.1; }), /multiple of 0.25/);
  assert.match(bad((z) => { z.beats = 64.25; }), /beats/);
  assert.match(bad((z) => { delete z.bpm; }), /bpm/);
  assert.match(bad((z) => { z.bpm = 59; }), /bpm/);
  assert.match(bad((z) => { z.gain_db = 13; }), /gain_db/);
  assert.match(bad((z) => { z.gain_db = -61; }), /gain_db/);
  assert.match(bad((z) => { z.pfad_hinweis = '../x.wav'; }), /pfad_hinweis/);
  assert.match(bad((z) => { z.pfad_hinweis = '/abs/x.wav'; }), /pfad_hinweis/);
  assert.equal(bad((z) => { z.beats = 64; z.pfad_hinweis = 'audio/x.wav'; }), null);
});

test('zellen and filter are refused on other tracks; filter range', () => {
  const plain = () => kopie(lauf(livePlayer(), { befehl: 'spur_neu', art: 'audio', name: 'A' }));
  let p = plain(); p.spuren.at(-1).zellen = Array.from({ length: 8 }, () => null);
  assert.match(fehler(p), /only on a track of the loop player/);
  p = plain(); p.spuren.at(-1).filter = 0.5;
  assert.match(fehler(p), /only on a track of the loop player/);
  assert.match(mut((q) => { q.spuren[0].filter = 1.5; }), /filter/);
});

test('cell ids are unique in the project; neueId knows the counter zelle', () => {
  assert.match(mut((p) => { p.spuren[0].zellen[0] = zelle('z1'); p.spuren[2].zellen[5] = zelle('z1'); }), /duplicate/);
  const p = spieler(); p.spuren[0].zellen[0] = zelle('z4');
  assert.equal(neueId(p, 'zelle'), 'z5');
  assert.equal(p.naechste_id.zelle, 6);
  assert.equal(fehler(p), null);
  p.naechste_id.zelle = 0;
  assert.match(fehler(p), /naechste_id\.zelle/);
});

test('spurSicht includes zellen, omits filter (a control row) and omits zellen when absent', () => {
  const p = spieler(); p.spuren[0].zellen[0] = zelle('z1'); p.spuren[0].filter = 0.25;
  const s = spurSicht(p.spuren[0]);
  assert.equal(s.zellen.length, 8); assert.ok(!('filter' in s), 'the filter is not playback');
  const q = spurSicht(neuesSpur());
  assert.ok(!('zellen' in q) && !('filter' in q));
  function neuesSpur() { const x = lauf(neuesProjekt('y'), { befehl: 'spur_neu', art: 'audio', name: 'A' }); return x.spuren[0]; }
});

test('a project without the live container validates exactly as before', () => {
  let p = neuesProjekt('plain');
  p = lauf(p, { befehl: 'spur_neu', art: 'audio', name: 'A' }, { befehl: 'gruppenspur_neu', name: 'G' });
  const u = pruefeProjekt(kopie(p));
  assert.ok('projekt' in u, JSON.stringify(u));
  assert.deepEqual(u.projekt.spuren.map((s) => Object.keys(s).sort()), p.spuren.map((s) => Object.keys(s).sort()));
  assert.ok(!('zelle' in u.projekt.naechste_id));
  assert.ok(!('zellen' in spurSicht(u.projekt.spuren[0])));
});

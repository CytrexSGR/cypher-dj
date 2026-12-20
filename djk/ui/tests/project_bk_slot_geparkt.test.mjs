// A controller grip on a machine track sounded only when the page server wrote the rested value: the learn rows spur/<slot>/bk/<k> carried the slot the PAGE counts
// (every bk track of the project, bkSlot) while the core counts the tracks of the PLAYBACK (Arrangement::tausche, bk_slot_), which leaves out the tracks of a parked
// top group of a live project. With a parked machine in front, the page row spur/19/bk/9 drove no track in the core. bkSlot now counts what the playback holds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { uebersetze } from '../project/playback.ts';
import { neuesProjekt, bkSlot, bkLive } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';

const opt = { nr: 1, audioOrdner: '/arbeit/arr/audio' };
const live = () => { const p = neuesProjekt('x'); p.live = true; p.plaetze = [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]; return p; };
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const istBk = (s) => s.geraet?.art === 'intern' && s.geraet.name === 'bk';
// the slot the core derives: the running number among the bk tracks of the playback, in the order of the playback (ascending nr)
const kernSlot = (p, spurId) => {
  const nrVon = new Map(p.spuren.map((s) => [s.nr, s.id]));
  const bk = uebersetze(p, opt).spuren.filter((s) => s.geraet === 'bk').sort((a, b) => a.nr - b.nr);
  const i = bk.findIndex((s) => nrVon.get(s.nr) === spurId);
  return i < 0 ? null : i + 1;
};
const zwei = () => {
  let p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ: 'rawline' }, { befehl: 'maschine_neu', platz: 2, typ: 'rawline' });
  assert.ok(p.spuren.filter(istBk).length >= 2, 'both machines have bk tracks');
  return p;
};

test('with every machine on a place the page slot equals the core slot', () => {
  const p = zwei();
  for (const s of p.spuren.filter(istBk)) assert.equal(bkSlot(p, s.id), kernSlot(p, s.id), s.id);
});

test('a parked machine in front: the page slot of a placed track is the core slot, not the project number', () => {
  // the first machine is parked as projects from before 2026-12-19 left it (a place change now removes the machine): its tracks leave the playback
  const p = zwei(); p.plaetze[0] = { typ: 'leer' };
  const platz2 = p.gruppen.find((g) => g.maschine && p.plaetze[1].gruppe === g.id);
  assert.ok(platz2, 'the machine of place 2 is placed');
  const placed = p.spuren.filter((s) => istBk(s) && s.ausgang?.id === platz2.id);
  assert.ok(placed.length >= 1);
  for (const s of placed) {
    assert.equal(kernSlot(p, s.id), bkSlot(p, s.id), `${s.id}: page and core number the same slot`);
    assert.ok(bkSlot(p, s.id) <= placed.length, 'the parked tracks in front do not count');
  }
  const geparkt = p.spuren.filter((s) => istBk(s) && s.ausgang?.id !== platz2.id);
  assert.ok(geparkt.length >= 1);
  for (const s of geparkt) {
    assert.equal(bkSlot(p, s.id), null, `${s.id} is not in the playback: no slot`);
    assert.equal(bkLive(p, s.id), false);
  }
});

test('a project that is not live counts every bk track', () => {
  const p = neuesProjekt('x');
  assert.equal(p.live === true, false);
  assert.equal(bkSlot(p, 'nirgends'), null);
});

// Stage 3, S3 (binding): one Strudel text sounds the same in the jam (the module's clip) and in the song draft (head and loop clips from the take).
// room and delay play on the sends (folded absolute send lanes), cutoff and resonance on the bk knobs (relative lanes): the lane values match.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { vorlageBefehle, vorlageVon } from '../project/werkbank.ts';
import { wendeMusterAn } from '../project/pattern_clip.ts';
import { musterZiele } from '../project/pattern_targets.ts';
import { baueEntwurf } from '../project/jam_draft.ts';
import { JAM_TAKTE, jamSchleife, schleifenErgebnis } from '../project/jam_loop.ts';
import { laneStart } from '../project/commands_helpers.ts';
import { uebersetze } from '../project/playback.ts';
import { laneWert } from '../project/lane.ts';
import { musterZuEreignissen } from '../../generator/src/pattern_ereignisse.mjs';

const BEREICHE = {
  'synth-mono': { namen: { 1: 'Cutoff', 2: 'Resonance' }, bereiche: { 1: { min: 40, max: 12000, log: true, vorgabe: 0.5 }, 2: { min: 0, max: 1, log: false, vorgabe: 0.5 } } },
};
const bkRegler = (g) => BEREICHE[g] ?? null;
const ctx = { musterUebersetze: musterZuEreignissen, bkRegler };
const CODE = 'note("c2 e2").room("<0.2 0.6>").delay(0.4).cutoff("<400 1600>").resonance(10)';
const hall = { an: true, pre: 0, decay: 0.5, groesse: 0.5, tief: 0.5, highcut: 0.8, fahne: 0.5 };
const ret = (id, nr, extra = {}) => ({ id, nr, name: `R${nr}`, farbe: '#888888', fader_db: 0, pan: 0, mute: false, solo: false, hall, ...extra });

function modul() {
  const p = fuehreListeAus({ ...neuesProjekt('M'), werkbank: { schema: 1 } }, vorlageBefehle(vorlageVon('techno-130-start'))).projekt;
  const s = p.spuren.find((x) => x.clips[0] && x.clips[0].noten.length === 0) ?? p.spuren[1];
  s.geraet = { art: 'intern', name: 'bk', graph: 'synth-mono', parameter: { k1: 0.3, k2: 0.1 } };
  s.sends = [{ id: 'r1', db: -12 }, { id: 'r2', db: -20 }];
  p.returns = [ret('r1', 1), ret('r2', 2, { hall: { ...hall, an: false },
    inserts: [{ id: 'i1', art: 'bk', slot: 1, an: true, werte: { k1: 0.3889, k2: 0.5, k3: 0.5, k4: 0.5, k5: 0.5, k6: 0.5, k7: 0.5, k8: 0.5 }, graph: 'fx-delay-sync' }] })];
  return { p, spurId: s.id, clipId: s.clips[0].id };
}

const opt = { nr: 1, audioOrdner: '/arbeit/arr/audio', frames: () => null };
const wert = (w, spurId, ziel, beat) => {
  const l = w.spuren.find((x) => x.id === spurId || x.nr === spurId).auto.find((a) => a.ziel === ziel);
  assert.ok(l, `no lane ${ziel}`);
  return laneWert(l.punkte.map(([b, v, f]) => ({ beat: b, wert: v, form: ['linear', 's', 'sprung'][f] })), beat, ziel);
};

test('room, delay, cutoff and resonance: the lanes of the module and of the draft have the same values over 32 beats', () => {
  const { p, spurId, clipId } = modul();
  const jam = fuehreListeAus(p, [{ befehl: 'clip_aus_muster', clip_id: clipId, code: CODE, jam: true, ueberschreiben: true }], ctx).projekt;
  const jc = jam.spuren.find((x) => x.id === spurId).clips[0];
  assert.deepEqual(jc.huellkurven.map((h) => h.ziel).sort(), ['geraet.k1', 'geraet.k2', 'send.r1', 'send.r2']);
  const loop = jamSchleife(musterZuEreignissen({ code: CODE, takte: JAM_TAKTE })).loop_takte;
  assert.ok(loop >= 1, `loop ${loop}`);
  const noten = (code, l, spur) => {
    const erg = musterZuEreignissen({ code, takte: JAM_TAKTE });
    assert.ok(erg.ok, JSON.stringify(erg));
    const r = wendeMusterAn(schleifenErgebnis(erg, l === 0 ? jamSchleife(erg).loop_takte : l), spur, null, null, (ziel) => laneStart(spur, ziel), undefined, musterZiele(p, spur, bkRegler));
    return { noten: r.noten.map((n) => ({ beat: n.beat, laenge: n.laenge, ton: n.ton, vel: n.vel })), loop_takte: loop, huellkurven: r.huellkurven, ohne_ziel: r.ohne_ziel };
  };
  const q = { takte: 8, tempo_bpm: 128, szenen: [], staende: [{ takt: 1, spur: spurId, stand: { quelle: 'strudel', code: CODE, loop_takte: loop, phase_takte: 0 } }] };
  const entwurf = baueEntwurf(jam, q, noten);
  const wj = uebersetze(jam, opt), wd = uebersetze(entwurf, opt);
  const nr = jam.spuren.find((x) => x.id === spurId).nr;
  const laenge = loop * 4;
  for (const ziel of ['send.1', 'send.2', 'geraet.k1', 'geraet.k2']) {
    for (let b = 0; b < 32; b += 0.25) {
      const a = wert(wj, nr, ziel, b % laenge), d = wert(wd, nr, ziel, b);
      assert.ok(Math.abs(a - d) < 1e-6, `${ziel} at ${b}: jam ${a}, draft ${d}`);
    }
  }
});

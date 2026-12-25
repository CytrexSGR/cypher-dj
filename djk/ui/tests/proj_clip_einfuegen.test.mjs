// Paste from the clipboard snapshot through the session (clip_einfuegen): the source of an audio clip may be a file the catalogue does not hold (a wave
// edit, a recording, a bounce); it is accepted only when the file behind the clip's own path still carries the clip's sha256.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sitzung, wav, warteBis } from './support/proj_context.mjs';
import { baueKatalog, ksha } from './support/catalog.mjs';
import { tmpOrdner } from './support/project.mjs';

const fehlerVon = async (p) => { try { await p; } catch (e) { return e; } return null; };
const aendern = (s, befehle) => s.aendern({ rev: s.aktuell().j.projekt.rev, label: 'Test', befehle }, 'andreas');
const clips = (s) => s.aktuell().j.projekt.spuren[0].clips;
const shaVon = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const abzug = (sha, pfad) => ({ id: 'c7', art: 'audio', name: 'Edit', start_beat: 0, laenge_beats: 2, quelle: { sha256: sha, pfad_hinweis: pfad },
  dekodiert: 'fertig', offset_s: 0.01, gain_db: -3, fade_ein_beats: 0, fade_aus_beats: 0, stumm: true });
const einfuegen = (clip, start = 4) => ({ befehl: 'clip_einfuegen', spur_id: 's1', start_beat: start, clip });

test('clip_einfuegen: a source outside the catalogue is taken when the file still has that content; other content, a missing file and Ableton files are refused', async (t) => {
  const d = tmpOrdner(t, 'djk-einfuegen-');
  const edit = wav(path.join(d, 'edits'), 'edit.wav', 1), geschuetzt = wav(path.join(d, 'data'), 'live.wav', 0.5);
  const { s } = sitzung(t, { katalog: baueKatalog(path.join(d, 'kat'), [{ n: 5, typ: 'loop', bpm: 125, takte: 2, dauer_s: 0.5, pfad: geschuetzt, schutz: 'ableton' }]) });
  await s.neu('Einfuegen', 'andreas');
  await aendern(s, [{ befehl: 'spur_neu', art: 'audio' }]);
  await aendern(s, [einfuegen(abzug(shaVon(edit), edit))]);
  const [c] = clips(s);
  assert.deepEqual([c.start_beat, c.gain_db, c.stumm, c.offset_s, c.quelle.pfad_hinweis], [4, -3, true, 0.01, edit]);
  assert.ok(await warteBis(() => clips(s)[0].dekodiert === 'fertig', 15000), 'the pasted clip is decoded');
  const anders = await fehlerVon(aendern(s, [einfuegen(abzug('b'.repeat(64), edit), 20)]));
  assert.deepEqual([anders?.code, anders?.fehler], [409, 'quelle_fehlt'], 'the file is not the source of this clip');
  const weg = await fehlerVon(aendern(s, [einfuegen(abzug(shaVon(edit), path.join(d, 'edits', 'gone.wav')), 30)]));
  assert.deepEqual([weg?.code, weg?.fehler], [409, 'quelle_fehlt']);
  const live = await fehlerVon(aendern(s, [einfuegen(abzug(ksha(5), geschuetzt), 40)]));
  assert.deepEqual([live?.code, live?.fehler], [409, 'nur_live']);
  assert.equal(clips(s).length, 1);
});

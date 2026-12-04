// Wave 22 B5: ziel_ok stayed true at 1.7 dB under the loudness target. The answer now says the distance and the tolerance it used (ziel_regel),
// and ziel_ok itself is unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pruefeAntwortZiel } from '../areas/proj/output.ts';

const mess = (lufs_i, tp) => ({ lufs_i, lra: lufs_i === null ? null : 3, true_peak_dbtp: tp });
const antwort = (m) => ({ datei: '/x.wav', ...m });

test('B5: the report case, 1.7 dB under the loudness target: ziel_ok stays true and ziel_regel names the distance and that no tolerance applies', () => {
  const a = antwort(mess(-15.7, -2));
  pruefeAntwortZiel(a, { lufs_i: -14, true_peak_dbtp: -1 });
  assert.equal(a.ziel_ok, true, 'the rule itself is unchanged');
  assert.equal(a.ziel_regel.lufs_abstand, -1.7);
  assert.equal(a.ziel_regel.lufs_toleranz_db, null, 'the loudness has no tolerance: it never changes ziel_ok');
  assert.equal(a.ziel_regel.tp_abstand, -1);
  assert.equal(a.ziel_regel.tp_toleranz_db, 0);
  assert.match(a.ziel_regel.text, /1\.7 dB under the loudness target/);
  assert.match(a.ziel_regel.text, /never changes ziel_ok/);
  assert.match(a.ziel_regel.text, /true peak/);
});

test('B5: above the target, the ceiling case and a target with one field only', () => {
  const laut = antwort(mess(-12.5, -3));
  pruefeAntwortZiel(laut, { lufs_i: -14 });
  assert.match(laut.ziel_regel.text, /1\.5 dB over the loudness target/);
  assert.equal(laut.ziel_regel.tp_abstand, null);
  assert.equal(laut.ziel_regel.tp_toleranz_db, null, 'no ceiling asked for, no tolerance to state');
  const decke = antwort(mess(-14, -0.4));
  pruefeAntwortZiel(decke, { true_peak_dbtp: -1 });
  assert.equal(decke.ziel_ok, false);
  assert.match(decke.ziel_regel.text, /true peak 0\.6 dB over the ceiling/);
  assert.equal(decke.ziel_regel.lufs_abstand, null);
  const ohne = antwort(mess(null, null));
  pruefeAntwortZiel(ohne, { lufs_i: -14 });
  assert.equal(ohne.ziel_ok, null);
  assert.match(ohne.ziel_regel.text, /not measured/);
});

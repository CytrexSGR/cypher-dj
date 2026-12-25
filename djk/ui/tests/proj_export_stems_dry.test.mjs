// Per-track export: the return signal is only in the fx files. A track file that also carried its echo made the parts add up to more than the mix.
import test from 'node:test';
import assert from 'node:assert/strict';
import { aufbau } from './support/output_setup.mjs';
import { protokollDatei, renderAufrufe } from './support/render_aufrufe.mjs';

test('export_spuren: a track file is rendered with its returns muted, the fx file carries them', async (t) => {
  const a = await aufbau(t);
  const s = a.b.sitzung;
  const change = async (befehle) => {
    const r = await s.aendern({ rev: s.aktuell().j.projekt.rev, label: 'send', befehle }, 'andreas');
    assert.equal(r.code, 200, JSON.stringify(r.j));
  };
  await change([{ befehl: 'return_neu', name: 'echo' }]);
  const ret = s.aktuell().j.projekt.returns[0];
  await change([{ befehl: 'send_setzen', strang_id: 's2', return_id: ret.id, db: -6 }]);
  const before = { RENDER_ATTRAPPE_PROTOKOLL: process.env.RENDER_ATTRAPPE_PROTOKOLL, RENDER_ATTRAPPE_MISCHUNG: process.env.RENDER_ATTRAPPE_MISCHUNG, TMPDIR: process.env.TMPDIR };
  Object.assign(process.env, { RENDER_ATTRAPPE_PROTOKOLL: protokollDatei(a), RENDER_ATTRAPPE_MISCHUNG: '1', TMPDIR: a.tmp });
  t.after(() => { for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  const out = await a.ausgabe.exportiereSpuren({ von_beat: 0, bis_beat: 8 });
  const calls = renderAufrufe(a), names = calls.map((c) => c.argv[c.argv.indexOf('--aus') + 1].replace(/^.*\//, '').replace(/\.teil$/, ''));
  const rows = (name) => calls[names.indexOf(name)].regler;
  const trackFile = out.dateien.find((d) => d.art === 'spur' && d.spur_id === 's2').datei;
  const fxFile = out.dateien.find((d) => d.art === 'return').datei;
  assert.notEqual(rows('mix.wav')[`ret/${ret.nr}/mute`], 1, 'control: the mix has the return');
  assert.equal(rows(trackFile)[`ret/${ret.nr}/mute`], 1, 'the track file is dry');
  assert.equal(rows(fxFile)[`ret/${ret.nr}/mute`] ?? 0, 0, 'the fx file has it');
});

test('export_spuren: a track muted through its group gets no file, like a track muted by itself', async (t) => {
  const a = await aufbau(t);
  const s = a.b.sitzung;
  const change = async (befehle) => {
    const r = await s.aendern({ rev: s.aktuell().j.projekt.rev, label: 'group', befehle }, 'andreas');
    assert.equal(r.code, 200, JSON.stringify(r.j));
  };
  await change([{ befehl: 'gruppenspur_neu', name: 'outer', mitglieder: ['s2'] }]);
  const group = s.aktuell().j.projekt.gruppen[0].id;
  await change([{ befehl: 'gruppenspur_aendern', gruppe_id: group, mute: true }]);
  const before = { TMPDIR: process.env.TMPDIR };
  process.env.TMPDIR = a.tmp;
  t.after(() => { if (before.TMPDIR === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = before.TMPDIR; });
  const out = await a.ausgabe.exportiereSpuren({ von_beat: 0, bis_beat: 8 });
  const row = out.dateien.find((d) => d.art === 'spur' && d.spur_id === 's2');
  assert.deepEqual([row.datei, row.stumm], [null, true], JSON.stringify(out.dateien));
  assert.ok(out.dateien.filter((d) => d.art === 'spur' && d.spur_id !== 's2').every((d) => d.datei !== null), 'the others keep their files');
});

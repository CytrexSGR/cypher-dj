// The scripted run behind the 4/4 golden of plan time signature phase 2, T5 (shared by the recorder and the test): the OSC the page server sends to the core in a session that
// stays at 4/4 (project meter 4/4 set, undone and set again, a new core generation, a loop REC, a Beat FX, a recording with a count-in of 2 bars and a transport start),
// and in a session with no project. Neither may contain `/k/taktart`: the core counts 4 until it is told otherwise, so the byte stream to a 4/4 core stays as it was.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stapel } from '../support/media_library.mjs';
import { ruf, warte } from '../support/proj_stack.mjs';

// the addresses the meter can touch; ids and beats that depend on the clock are left out, the order and the other fields are compared
const ADRESSEN = ['/k/taktart', '/k/rec/start', '/k/arr/start', '/k/arr/stopp', '/k/rec/stopp', '/k/arr/metronom', '/k/loop/rec', '/k/fx', '/k/tempo/rampe'];
const FLUECHTIG = ['id', 'kennung', 'ab_beat', 'start_beat', 'von_beat', 'bis_beat', 'quell_beat'];
const stabil = (felder) => Object.fromEntries(Object.entries(felder).filter(([k]) => !FLUECHTIG.includes(k)).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v]));
export const gesendet = (log) => log.filter((z) => z.typ === 'an_kern' && ADRESSEN.includes(z.adresse)).map((z) => ({ adresse: z.adresse, felder: stabil(z.felder) }));

export async function lauf(t, mitProjekt) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-tk-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const { o, url, log } = await stapel(t, { proj: { arbeitsordner: path.join(d, 'arr') }, attrappe: { toml: 'start_bpm = 200\n' } });
  const neustart = (generation) => o.vomKern({ adresse: '/e/neustart', felder: { generation, sample: 0 } });
  neustart(21);
  let spur = null;
  if (mitProjekt) {
    await ruf(url, 'POST', '/proj/neu', { name: 'Vier' });
    const p0 = (await ruf(url, 'GET', '/proj/aktuell')).j.projekt;
    const a = await ruf(url, 'POST', '/proj/aendern', { rev: p0.rev, label: 'Spur', befehle: [{ befehl: 'tempo_setzen', bpm: 200 }, { befehl: 'spur_neu', art: 'audio', name: 'Gitarre' }, { befehl: 'taktart_setzen', taktart: [4, 4] }] });
    if (a.code !== 200) throw new Error(JSON.stringify(a.j));
    const p1 = (await ruf(url, 'GET', '/proj/aktuell')).j.projekt;
    const b = await ruf(url, 'POST', '/proj/aendern', { rev: p1.rev, label: 'Arm', befehle: [{ befehl: 'spur_aendern', spur_id: p1.spuren[0].id, eingang: { art: 'intern', name: 'erz/1' }, arm: true }, { befehl: 'aufnahme_setzen', vorzaehler_takte: 2 }] });
    if (b.code !== 200) throw new Error(JSON.stringify(b.j));
    const meter = async (label, bpm) => {
      const r = (await ruf(url, 'GET', '/proj/aktuell')).j.projekt.rev;
      const m = await ruf(url, 'POST', '/proj/aendern', { rev: r, label, befehle: [{ befehl: 'taktart_setzen', taktart: [4, 4] }, { befehl: 'tempo_setzen', bpm }] });
      if (m.code !== 200) throw new Error(JSON.stringify(m.j));
    };
    await meter('Meter', 190);
    { const r = (await ruf(url, 'GET', '/proj/aktuell')).j.projekt.rev; const u = await ruf(url, 'POST', '/proj/undo', { rev: r }); if (u.code !== 200) throw new Error(JSON.stringify(u.j)); }
    await meter('Meter nochmal', 200);
    const p2 = (await ruf(url, 'GET', '/proj/aktuell')).j.projekt;
    spur = p2.spuren[0].id;
  }
  await ruf(url, 'POST', '/loop', { aktion: 'rec', beats: 8, name: 'vier_a' });
  await ruf(url, 'POST', '/fx', { einheit: 1, art: 1, beats: 4, wet: 0.5, param1: 0.5, param2: 0.5, param3: 0.5, an: true });
  await ruf(url, 'POST', '/regler', { pfad: 'master/pegel', nach: -3 });
  neustart(22);
  await warte(700);   // the page server's work after a new generation (re-send of the routing wish, graph questions) has run
  if (mitProjekt && spur !== null) {
    await ruf(url, 'POST', '/proj/aufnahme', { aktion: 'start', von_beat: 0 });
    await warte(300);
    await ruf(url, 'POST', '/proj/aufnahme', { aktion: 'stopp' });
    await ruf(url, 'POST', '/proj/transport', { aktion: 'start', beat: 0 });
    await warte(300);
    await ruf(url, 'POST', '/proj/transport', { aktion: 'stopp' });
  }
  return gesendet(log);
}

// A version with stems locks four times the memory of the plain one. When the core refuses it for its memory budget, `laden` loads the newest
// version without stems of the same track instead of failing. Core stand-in with a budget of 2 MiB: basis 0.75 MiB fits, four stems do not.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { WsClient } from '../src/ws_client.ts';
import { beende, freierTcpPort, freierUdpPort, LEITSTAND, ohneInstanz, starte, warte, type Kind } from './support/process.ts';

const DJK = path.resolve(LEITSTAND, '..');
const BPM = 128.0;
const MID = '3333333333333333';
const FRAMES = 96000;
const STEMS = ['drums', 'bass', 'vocals', 'other'];

function fassung(bestand: string, nr: number, quelle: 'basis' | 'stems'): void {
  const dir = path.join(bestand, MID, 'fassungen', `128000_r${nr}`);
  fs.mkdirSync(path.join(dir, 'stems'), { recursive: true });
  const leer = Buffer.alloc(FRAMES * 8);
  const sha = crypto.createHash('sha256').update(leer).digest('hex');
  fs.writeFileSync(path.join(dir, 'basis.f32'), leer);
  const stems: Record<string, unknown> = {};
  if (quelle === 'stems') {
    for (const n of STEMS) {
      fs.writeFileSync(path.join(dir, 'stems', `${n}.f32`), leer);
      stems[n] = { datei: `stems/${n}.f32`, sha256: sha, frames: FRAMES };
    }
  }
  fs.writeFileSync(path.join(dir, 'fassung.json'), JSON.stringify({ material_id: MID, basis_bpm: BPM, fassung: nr, datei: 'basis.f32', frames: FRAMES,
    sha256: sha, erster_schlag_frame: 0, beats: 4, erste_eins_quell_beat: 0, analyse_quelle: quelle, stems, schuesse: [], hotcues: [] }));
}

let tmp: string;
let kp: Kind | undefined;
let lp: Kind | undefined;
let wsPort: number;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-stembudget-'));
  const bestand = path.join(tmp, 'bestand'), arbeitsbestand = path.join(tmp, 'arbeitsbestand');
  fassung(bestand, 1, 'basis');
  fassung(bestand, 2, 'stems');
  const kernPort = await freierUdpPort(), aboL = await freierUdpPort();
  wsPort = await freierTcpPort();
  const konfig = path.join(tmp, 'leitstand.toml');
  fs.writeFileSync(konfig, `version = 1\nws_port = ${wsPort}\nabo_port = ${aboL}\nbestand = "${bestand}"\nsets = "${tmp}/sets"\nset_basis_bpm = ${BPM}\n`);
  const kernKonfig = path.join(tmp, 'kern.toml');
  fs.writeFileSync(kernKonfig, `version = 1\narbeitsbestand = "${arbeitsbestand}"\nspeicher_budget_mib = 2\narr_budget_mib = 1\n`);
  kp = await starte(path.join(DJK, 'contract', 'mock_core.mjs'),
    ['--udp-port', String(kernPort), '--arbeitsbestand', arbeitsbestand, '--konfig', kernKonfig, '--zustand', path.join(tmp, 'kern.json'), '--frisch'], 'attrappe_kern:');
  lp = await starte('src/conductor.ts',
    ['--konfig', konfig, '--kern-port', String(kernPort), '--set-id', '2026-09-26_2000', '--kern-konfig', kernKonfig], 'leitstand:', ohneInstanz());
  await warte(400);
});

after(async () => {
  await beende(lp); await beende(kp);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('laden: the stems version does not fit the budget, the version without stems is loaded', async () => {
  const m = await WsClient.angemeldet(wsPort, 'mcp', 'sb1');
  m.sende('rpc', { id: 1, methode: 'laden', parameter: { deck: 1, material_id: MID } });
  const n = await m.warteAuf((x) => (x.typ === 'rpc_antwort' || x.typ === 'rpc_fehler') && x.daten.id === 1, 8000);
  assert.equal(n.typ, 'rpc_antwort', JSON.stringify(n));
  const erg = n.daten.ergebnis as { status: string; fassung: number; mit_stems: number };
  assert.deepEqual([erg.status, erg.fassung, erg.mit_stems], ['fertig', 1, 0]);
  m.schliesse();
});

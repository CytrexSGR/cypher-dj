// Pad shots on the page server (rollslip task 17, spec 3.7): POST /schuss/schneiden cuts a piece of the version on a deck into `schuesse/<nr>.f32` with the
// workshop cutter (a low-priority child) and brings it into the working stock; POST /schuss/spielen sends /k/schuss for one of the two pads.
// Methods of Oberflaeche (installed by the method table in server.ts).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { abBeat } from '../../deck_operation.ts';
import { vorlaufBeats } from '../../tempo_ramp.ts';
import { CONTAINER_ART, istOffenesDeck, pythonVorgabe } from '../../server_kopf.ts';
import { REPO_PFADE } from '../../paths.ts';
import { placeOfPad } from '../../../contract/pult.ts';
import { inArbeitsbestand, KopieFehler } from '../../working_inventory.ts';
import { ohneStand } from './deck.ts';
import { Oberflaeche } from '../../server.ts';

const SCHNITT_ZEITLIMIT_MS = 60_000;
const MATERIAL_ID = /^[0-9a-f]{16}$/;
const ganz = (x: unknown, min: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= min;

// One run of `python -m werkstatt.schuesse`: the last stdout line is its JSON answer ({status: neu, nr, ...} or {status: fehler, grund}),
// exit code 1 on a refusal
function schneide(args: string[]): Promise<{ ok: true; nr: number; frames: number } | { ok: false; grund: string }> {
  return new Promise((fertig) => {
    const kind = spawn('nice', ['-n', '19', pythonVorgabe(), '-m', 'werkstatt.schuesse', ...args],
      { cwd: REPO_PFADE.werkstatt, stdio: ['ignore', 'pipe', 'pipe'] });
    let aus = '', fehl = '', erledigt = false;
    const ende = (r: { ok: true; nr: number; frames: number } | { ok: false; grund: string }): void => {
      if (!erledigt) { erledigt = true; clearTimeout(zeit); fertig(r); }
    };
    const zeit = setTimeout(() => { kind.kill('SIGKILL'); ende({ ok: false, grund: 'zeitlimit' }); }, SCHNITT_ZEITLIMIT_MS);
    kind.stdout.on('data', (d: Buffer) => { aus = (aus + d).slice(-16384); });
    kind.stderr.on('data', (d: Buffer) => { fehl = (fehl + d).slice(-4096); });
    kind.once('error', (e) => ende({ ok: false, grund: `start: ${e.message}` }));
    kind.once('close', (rc) => {
      const zeile = aus.trim().split('\n').pop() ?? '';
      let j: Record<string, unknown> = {};
      try { j = JSON.parse(zeile); } catch { /* no answer line: reported below */ }
      if (rc === 0 && j.status === 'neu' && Number.isInteger(j.nr) && Number.isInteger(j.frames)) {
        return ende({ ok: true, nr: Number(j.nr), frames: Number(j.frames) });
      }
      ende({ ok: false, grund: typeof j.grund === 'string' ? j.grund : `rc ${rc}: ${(fehl || aus).trim().slice(-300)}` });
    });
  });
}

// POST /schuss/schneiden {deck 1..4, von_beat (source beat of the first frame), laenge_beats}: cuts the version on the deck (its grid offset included),
// answers {ok, material_id, basis_bpm, fassung, schuss_nr, frames, laenge_beats}. Nothing goes to the core: the shot is a file until it is fired.
export async function schussSchneiden(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): Promise<void> {
  if (!istOffenesDeck(d.deck)) return this.json(a, 400, { fehler: 'unbekanntes_deck' });
  if (typeof d.von_beat !== 'number' || !Number.isFinite(d.von_beat) || d.von_beat < 0) return this.json(a, 400, { fehler: 'von_beat' });
  if (typeof d.laenge_beats !== 'number' || !Number.isFinite(d.laenge_beats) || d.laenge_beats <= 0) return this.json(a, 400, { fehler: 'laenge_beats' });
  const st = this.deckStand(d.deck);
  if (!st) return this.json(a, 409, ohneStand(this, d.deck));
  const f = st.f;
  const r = await schneide(['--bestand', this.opt.bestand, '--material-id', f.material_id, '--bpm', String(f.basis_bpm), '--fassung', String(f.fassung),
    '--von-beat', String(d.von_beat), '--beats', String(d.laenge_beats), '--versatz-frames', String(this.rasterWert(st.deck, f).versatz_frames)]);
  if (r.ok === false) {
    this.opt.log?.({ typ: 'schuss_schnitt_abgelehnt', deck: st.deck, grund: r.grund });
    return this.json(a, 409, { fehler: 'schnitt_abgelehnt', text: r.grund });
  }
  // the shot sits in the store now; the core reads the working stock, so the version is brought over again (it adds the new shot alone)
  try {
    await inArbeitsbestand(this.opt.bestand, this.opt.arbeitsbestand, f.material_id, f.basis_bpm, f.fassung);
    this.kiste.anlass();   // rollslip task 18: the version in the stock changed (a no-op while the crate file already says the same)
  } catch (e) {
    const code = e instanceof KopieFehler ? e.code : 'pruefung';
    this.opt.log?.({ typ: 'kopie_abgewiesen', material_id: f.material_id, fehler: code, text: (e as Error).message });
    return this.json(a, 409, { fehler: code, material_id: f.material_id, schuss_nr: r.nr, text: (e as Error).message });
  }
  this.opt.log?.({ typ: 'schuss_geschnitten', deck: st.deck, material_id: f.material_id, fassung: f.fassung, schuss_nr: r.nr, von_beat: d.von_beat });
  this.json(a, 200, { ok: true, material_id: f.material_id, basis_bpm: f.basis_bpm, fassung: f.fassung, schuss_nr: r.nr, frames: r.frames,
    laenge_beats: d.laenge_beats });
}

// The base tempos (BPM · 1000) at which the working stock holds shot `nr` of version `fassung` of a material
function schussTempi(arbeitsbestand: string, material_id: string, fassung: number, nr: number): number[] {
  const ordner = path.join(arbeitsbestand, material_id, 'fassungen');
  let namen: string[] = [];
  try { namen = fs.readdirSync(ordner); } catch { return []; }
  const tempi: number[] = [];
  for (const n of namen) {
    const m = /^(\d+)_r(\d+)$/.exec(n);
    if (m && Number(m[2]) === fassung && fs.existsSync(path.join(ordner, n, 'schuesse', `${nr}.f32`))) tempi.push(Number(m[1]));
  }
  return tempi;
}

// POST /schuss/spielen {pad 1|2, material_id, fassung, schuss_nr, pegel_db? (-60..+6, default 0), raster?}: /k/schuss at the next raster beat
// (politik 1: a start that arrives late sounds at once, not never). The core reads the version at the master tempo,
// so another master tempo is 409 tempo_passt_nicht here; a pad whose place is no player is 409 platz_kein_player (the shot would be silent).
// Answers {ok, felder, quittung}: the receipt of the core (6 kein_hoerschein, material_fehlt, ...) is for the message line of the caller.
export async function schussSpielen(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): Promise<void> {
  const raster = this.rasterAus(d);
  if (raster === null) return this.json(a, 400, { fehler: 'raster' });
  if (typeof d.pad !== 'number' || placeOfPad(d.pad) === 0) return this.json(a, 400, { fehler: 'pad' });
  if (typeof d.material_id !== 'string' || !MATERIAL_ID.test(d.material_id)) return this.json(a, 400, { fehler: 'material_id' });
  if (!ganz(d.fassung, 1)) return this.json(a, 400, { fehler: 'fassung' });
  if (!ganz(d.schuss_nr, 1)) return this.json(a, 400, { fehler: 'schuss_nr' });
  const pegel = d.pegel_db === undefined ? 0 : d.pegel_db;
  if (typeof pegel !== 'number' || !Number.isFinite(pegel) || pegel < -60 || pegel > 6) return this.json(a, 400, { fehler: 'pegel_db' });
  const u = this.kern.uhr as unknown as { beat: number; bpm: number } | null;
  if (!u) return this.json(a, 409, { fehler: 'keine_uhr' });
  // pad n is the player of the n-th pad place (pult.json kinds): while the place holds a module, a stream or nothing, the core mixes no player there
  // and a shot is silent
  const platz = placeOfPad(d.pad);
  const art = CONTAINER_ART[this.proj.sitzung.lage.container[platz - 1]];
  if (art !== 'player') {
    return this.json(a, 409, { fehler: 'platz_kein_player', platz, art, text: `place ${platz} holds ${art}, not a player: a shot would be silent `
      + '(POST /plaetze {platz, typ: track})' });
  }
  const tempi = schussTempi(this.opt.arbeitsbestand, d.material_id, d.fassung, d.schuss_nr);
  if (tempi.length === 0) return this.json(a, 409, { fehler: 'material_fehlt', text: 'no such shot in the working stock (cut it first: /schuss/schneiden)' });
  const master = Math.round(u.bpm * 1000);
  if (!tempi.some((t) => Math.abs(t - master) <= 1)) {
    return this.json(a, 409, { fehler: 'tempo_passt_nicht', basis_bpm: tempi[0] / 1000, master_bpm: master / 1000,
      text: `the shot belongs to the version at ${tempi[0] / 1000} BPM, the master runs at ${master / 1000} BPM` });
  }
  const ab = abBeat(u.beat, vorlaufBeats(u.bpm), raster);
  const felder = { id: Number(++this.id), quelle: this.quelle(), ab_beat: ab, material_id: d.material_id, fassung: d.fassung, schuss_nr: d.schuss_nr,
    pad: d.pad, pegel_db: pegel, politik: 1 };
  this.kern.sende('/k/schuss', felder);
  this.gesendet++;
  this.json(a, 200, { ok: true, felder, quittung: await this.warteBisAb(felder.id, ab) });
}

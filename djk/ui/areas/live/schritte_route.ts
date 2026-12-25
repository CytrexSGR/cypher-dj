// GET/POST /schritte (wave 26 V1): the step map of the streams that play, optionally with a candidate pattern that is NOT written. Read only: one check child
// (generator/pattern_schritte.mjs) evaluates the patterns for the bars asked and writes nothing. The same map feeds the findings of a pattern write (V3) and the
// dry run of POST /strudel (V4). Methods of Oberflaeche, like strudel.ts.
import { spawn } from 'node:child_process';
import { isSwarmText } from '../../schwarm_model.ts';
import http from 'node:http';
import path from 'node:path';
import { REPO, strudelPakete } from '../../paths.ts';
import { strudelZeitlimitMs } from '../../server_kopf.ts';
import { Oberflaeche } from '../../server.ts';
import { ALLE_STROEME, kanalVonStrom, istBkStrom } from '../../../contract/streams.ts';
import { leseMusterStand, leseLebt, leseVersatz } from '../../../generator/src/pattern_state.mjs';
import { leseHarmonie } from '../../../generator/src/harmonie_file.mjs';
import { musterSatz } from './pattern_satz.ts';
import { baueKarte, karteAntwort, type Json, type Karte, type StromEingabe, type Takt } from './schritte.ts';
import { befundeVon, befundAntwort } from './schritte_befunde.ts';
import { graphPlaysSlots } from '../../graphs.ts';

const KIND = path.join(REPO, 'djk', 'generator', 'pattern_schritte.mjs');
export const SCHRITTE_TAKTE_MAX = 8;
const SURGE_NAME: Readonly<Record<number, string>> = { 2: 'surge-bass', 3: 'surge-melodie' };
const istStille = (text: string): boolean => text.trim() === '' || text.trim() === 'silence';

type Eintrag = { strom: number; text: string; zyklus: number; takte: number; anker: number; versatz: number; lane: unknown[]; midi: boolean };
type KindErgebnis = Record<string, { takte: Takt[] } | { fehler: string }>;

// One spawn of the check child; the same limits as the pattern check of a write (own permission set, memory, time).
export function frageKind(this: Oberflaeche, eintraege: Eintrag[], proTakt: number): Promise<KindErgebnis | { fehler: string }> {
  const strudel = path.dirname(strudelPakete());
  const limit = strudelZeitlimitMs() * Math.max(1, eintraege.length);
  return new Promise((fertig) => {
    let k: ReturnType<typeof spawn>;
    try {
      k = spawn(process.execPath, ['--max-old-space-size=512', '--permission', `--allow-fs-read=${path.join(REPO, 'djk')}`, `--allow-fs-read=${strudel}`, KIND], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) { return fertig({ fehler: `the step map could not start its check (${e instanceof Error ? e.message : String(e)})` }); }
    let aus = '', fehler = '', zeitlimit = false;
    const uhr = setTimeout(() => { zeitlimit = true; k.kill('SIGKILL'); }, limit);
    k.stdout!.on('data', (b: Buffer) => { if (aus.length < 4 * 1024 * 1024) aus += b.toString(); });
    k.stderr!.on('data', (b: Buffer) => { if (fehler.length < 4096) fehler += b.toString(); });
    k.on('error', (e) => { fehler += e.message; });
    k.on('close', (code) => {
      clearTimeout(uhr);
      if (zeitlimit) return fertig({ fehler: `Line 1: time limit of ${limit / 1000} s exceeded` });
      let j: any = null;
      try { j = code === 0 ? JSON.parse(aus.trim().split('\n').pop() ?? '') : null; } catch { /* below */ }
      if (j?.ok === true && j.ergebnisse && typeof j.ergebnisse === 'object') return fertig(j.ergebnisse as KindErgebnis);
      const zeilen = fehler.split('\n').map((z) => z.trim()).filter((z) => z && !/^Node\.js v/.test(z));
      fertig({ fehler: `the step map check failed (${(zeilen.find((z) => /Error|ERR_|muster_schritte:/.test(z)) ?? zeilen.pop() ?? `rc ${code}`).slice(0, 200)})` });
    });
    k.stdin!.on('error', () => {});
    k.stdin!.end(JSON.stringify({ proTakt, eintraege }));
  });
}

/** What a stream is for the map: kit or instrument, the instrument's name, whether it can sound at all, fader and AUTO. */
function stromArt(this: Oberflaeche, strom: number): Omit<StromEingabe, 'takte' | 'kandidat'> & { stand: ReturnType<typeof leseMusterStand> } {
  const ordner = this.musterOrdner(strom);
  const stand = leseMusterStand(ordner);
  const kanal = kanalVonStrom(strom);
  const graph = (kanal && this.stand.graphen_geladen[kanal]) || '';
  const effekt = this.bkInsertVonStrom(strom)?.graph || '';
  // what the stream process says it plays (status.json `noten`: kit or midi), else the target of a fresh heartbeat, else the table (stream 1 is the kit)
  const noten = stand.status?.noten;
  const lebt = this.erzeugerLebt(strom) ? leseLebt(ordner)?.ziel : null;
  const kit = noten === 'kit' ? true : noten === 'midi' ? false : typeof lebt === 'string' ? lebt.startsWith('kit:') : strom === 1 && graph === '';
  const art: 'kit' | 'instrument' = kit ? 'kit' : 'instrument';
  const fader = this.stand.regler[`erz/${strom}/fader`];
  return { strom, art, name: graph || SURGE_NAME[strom] || `strom ${strom}`, kick: graph !== '' && /kick/i.test(graph), // a swarm on the drum kit: its note numbers choose a drum and are no pitches, so they are no low notes
    ...(art === 'instrument' && graph !== '' && (graphPlaysSlots(graph) || (graph === 'drums-909' && isSwarmText(stand.text))) ? { slots: true } : {}),
    ...(typeof fader === 'number' ? { fader_db: fader } : {}), ...(stand.autonom === false ? { auto_aus: true } : {}),
    ...(art === 'instrument' && istBkStrom(strom) && (graph === '' || effekt !== '') ? { ohne_klang: true } : {}),
    ...(typeof stand.zeit === 'number' ? { geschrieben: stand.zeit } : {}), ...(typeof stand.von === 'string' ? { von: stand.von } : {}), stand };
}

/** Whether the stream is played as a kit (s(...) sounds of a kit) and not as an instrument (notes): the kind the check of deaf fields needs. */
export function stromIstKit(this: Oberflaeche, strom: number): boolean { return stromArt.call(this, strom).art === 'kit'; }

export type KartenErgebnis = { karte: Karte; nicht_lesbar: Json[] } | { code: number; j: Json };

/**
 * The step map of the streams that play, from the bar that plays next, `takte` bars. `kandidat` replaces the pattern of its stream (silence takes the stream
 * out): it is evaluated and never written. A playing pattern that does not evaluate is named under nicht_lesbar; a candidate that does not is a 400.
 */
export async function schritteKarte(this: Oberflaeche, o: { takte: number; kandidat?: { strom: number; text: string }; kandidaten?: { strom: number; text: string }[] }): Promise<KartenErgebnis> {
  const kandidaten = new Map([...(o.kandidat ? [o.kandidat] : []), ...(o.kandidaten ?? [])].map((k) => [k.strom, k.text]));
  const proTakt = this.proTakt();
  const zyklus = Math.floor(this.abVon('takt') / proTakt);
  const liste: (Eintrag & { art: ReturnType<typeof stromArt>; kandidat: boolean })[] = [];
  for (const strom of ALLE_STROEME) {
    const art = stromArt.call(this, strom);
    const kandidat = kandidaten.has(strom);
    const text = kandidat ? kandidaten.get(strom)! : art.stand.text;
    if (istStille(text)) continue;
    const ordner = this.musterOrdner(strom);
    const versatz = leseVersatz(ordner);
    const anker = this.musterAnkerTakt.get(strom);
    // as the stream process compiles it: the switch bar minus the phase offset (the offset of the stream stays). A candidate is a pattern that would be written
    // now: its bar 0 is the first bar of the map, so `<a b>` shows `a` there, as it will sound from the switch bar on.
    const schalt = kandidat ? zyklus : (anker !== undefined ? anker - 1 : 0);
    liste.push({ strom, text, zyklus, takte: o.takte, anker: schalt - versatz, versatz, lane: leseHarmonie(ordner, []), midi: art.art === 'instrument', art, kandidat });
  }
  const kind = liste.length === 0 ? {} : await frageKind.call(this, liste.map(({ art: _a, kandidat: _k, ...e }) => e), proTakt);
  if (typeof (kind as { fehler?: unknown }).fehler === 'string') return { code: 503, j: { fehler: 'schritte_nicht_verfuegbar', text: (kind as { fehler: string }).fehler } };
  const ergebnisse = kind as KindErgebnis;
  const stroeme: StromEingabe[] = [];
  const nichtLesbar: Json[] = [];
  for (const e of liste) {
    const r = ergebnisse[e.strom];
    if (!r || 'fehler' in r) {
      const satz = r && 'fehler' in r ? r.fehler : 'Line 1: no answer';
      if (e.kandidat) return { code: 400, j: { fehler: musterSatz(e.text, satz) } };
      nichtLesbar.push({ strom: e.strom, fehler: satz });
      continue;
    }
    const { stand: _s, ...art } = e.art;
    stroeme.push({ ...art, kandidat: e.kandidat, takte: r.takte });
  }
  return { karte: baueKarte({ takt: zyklus + 1, takte: o.takte, proTakt, stroeme }), nicht_lesbar: nichtLesbar };
}

/** POST /schritte {takte?, kandidat?: {strom, muster}} and GET /schritte?takte=n */
export async function schritteAntwort(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): Promise<void> {
  const takte = d.takte === undefined || d.takte === null ? 1 : d.takte;
  if (typeof takte !== 'number' || !Number.isInteger(takte) || takte < 1 || takte > SCHRITTE_TAKTE_MAX) {
    return this.json(a, 400, { fehler: 'takte', text: `takte: a whole number from 1 to ${SCHRITTE_TAKTE_MAX}` });
  }
  let kandidat: { strom: number; text: string } | undefined;
  if (d.kandidat !== undefined && d.kandidat !== null) {
    const k = d.kandidat as Record<string, unknown>;
    const strom = k && typeof k === 'object' ? Oberflaeche.strom(k.strom) : null;
    if (strom === null || (k as Record<string, unknown>).strom === undefined) return this.json(a, 400, { fehler: 'strom', text: 'kandidat.strom: one of the stream numbers' });
    if (typeof k.muster !== 'string' || k.muster.trim() === '') return this.json(a, 400, { fehler: 'kein_text', text: 'kandidat.muster: the pattern as a string' });
    kandidat = { strom, text: k.muster };
  }
  const r = await schritteKarte.call(this, { takte, ...(kandidat ? { kandidat } : {}) });
  if ('code' in r) return this.json(a, r.code, r.j);
  this.json(a, 200, { ...karteAntwort(r.karte), ...befundAntwort(befundeVon(r.karte)), ...(r.nicht_lesbar.length > 0 ? { nicht_lesbar: r.nicht_lesbar } : {}) });
}

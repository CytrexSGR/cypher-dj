// Pattern (strudel) requests and catalogue loops of the page server (methods of Oberflaeche).
// Moved unchanged out of server.ts (pure move): plain functions bound to the Oberflaeche instance with `this`; server.ts installs them by a method table.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { alsAntwort } from '../proj/area.ts';
import { pultArrTracks, numberPattern } from '../../../contract/pult.ts';
import { ProjFehler } from '../proj/session.ts';
import { strudelGruppe, stromSpur, platzVonGruppe } from '../../project/model.ts';
import { beatsVon, importiereLoop, loopNameVon, findeImport, LoopImportFehler } from '../../loop_import.ts';
import { REPO, REPO_PFADE, strudelPakete } from '../../paths.ts';
import { abBeat } from '../../deck_operation.ts';
import { KatalogFehler, type Zeile } from '../../catalog.ts';
import { Mediathek } from '../../media_library.ts';
import { stromVonZiel } from '../../track.ts';
import { ALLE_STROEME } from '../../../contract/streams.ts';
import { strudelZeitlimitMs } from '../../server_kopf.ts';
import { musterSatz } from './pattern_satz.ts';
import { Oberflaeche } from '../../server.ts';
import { autoAusText } from '../../auto_off_text.ts';
import { leseMusterStand } from '../../../generator/src/pattern_state.mjs';
import { kanalVonStrom } from '../../../contract/streams.ts';
import { ersetztHinweis, faktenAusAusgabe, inhaltAusAusgabe, stromHinweise, tonhoeheHinweise, umschreibHinweis, type StromZustand } from './strudel_hints.ts';
import { tiefReglerHinweis } from './tief_controls.ts';
import { schreibHinweise } from './schritte_hints.ts';
import { strudelPruefen } from './strudel_pruefen.ts';

export function strudel(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse, intern: { versatz?: number; abBeat?: number } = {}): Promise<void> {
  const lauf = this.musterKette.then(() => this.strudelEins(d, a, intern));
  this.musterKette = lauf.catch(() => {});
  return lauf;
}
export async function strudelEins(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse, intern: { versatz?: number; abBeat?: number } = {}): Promise<void> {
  if (typeof d.text !== 'string') return this.json(a, 400, { fehler: 'kein_text' });
  const strom = Oberflaeche.strom(d.strom);
  if (strom === null) return this.json(a, 400, { fehler: 'strom' });
  if (d.bezeichnung !== undefined && d.bezeichnung !== null && !(typeof d.bezeichnung === 'string' && d.bezeichnung.length >= 1 && d.bezeichnung.length <= 60 && !/[\u0000-\u001f\u007f]/.test(d.bezeichnung))) return this.json(a, 400, { fehler: 'bezeichnung', text: 'bezeichnung: string of 1..60 characters, no control characters' });
  // wave 26 V4: the dry run evaluates, says what a write would say and writes nothing (not even a stream track); a value that is no boolean must not fall through to a write
  if (d.pruefen !== undefined && d.pruefen !== null && typeof d.pruefen !== 'boolean') return this.json(a, 400, { fehler: 'pruefen', text: 'pruefen: true or false' });
  if (d.pruefen === true) { const r = await strudelPruefen.call(this, strom, d.text); return this.json(a, r.code, r.j); }
  // Plan Hand T7 (Review M4): Cypher schreibt als cypher und ohne --als-andreas; djk-muster hält AUTO ein (rc 4)
  const von = this.quelle();
  if (von === 'cypher' && this.kiGestoppt) return this.json(a, 409, { fehler: 'ki_gestoppt' });
  // container core M6: the pattern belongs to the strudel module of the live container; nothing is written without it
  const offen = this.proj.zugang.offen();
  if (!offen || offen.projekt.live !== true) return this.json(a, 409, { fehler: 'kein_liveprojekt', text: 'the strudel module sits in the live container' });
  const modul = strudelGruppe(offen.projekt);
  if (!modul || platzVonGruppe(offen.projekt, modul.id) === null) return this.json(a, 409, { fehler: 'kein_strudel_modul', text: 'no place holds the strudel module; place it with POST /plaetze' });
  this.gewissenSehen(null);   // W28 S1: the counter sees the stream as it plays NOW, before this write replaces its file (a restart of the page server forgets it)
  const ordner = this.musterOrdner(strom);
  fs.mkdirSync(ordner, { recursive: true });   // Review F4: im Kindprozess scheitert das Schreiben in einen neuen Ordner
  const strudel = path.dirname(strudelPakete());
  const r = await new Promise<{ code: number | null; fehler: string; zeitlimit: boolean; aus: string }>((fertig) => {
    let k: ReturnType<typeof spawn>;
    try {
    k = spawn(process.execPath, ['--max-old-space-size=512', '--permission', `--allow-fs-read=${path.join(REPO, 'djk')}`, `--allow-fs-read=${strudel}`,
      `--allow-fs-read=${ordner}`, `--allow-fs-write=${ordner}`, REPO_PFADE.djkMuster,
      '--ziel', path.join(ordner, 'strom1.js'), ...(von === 'cypher' ? ['--von', 'cypher', `--stopp-seit=${Date.now()}`] : ['--von', 'andreas', '--als-andreas']),
      ...(Number.isInteger(intern.versatz) && intern.versatz !== 0 ? [`--versatz=${intern.versatz}`] : []),
      ...(typeof d.bezeichnung === 'string' ? [`--bezeichnung=${d.bezeichnung}`] : []), '-'], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {   // a throwing spawn (bad argument) is a logged error, never an unhandled rejection
      const m = e instanceof Error ? e.message : String(e);
      this.opt.log?.({ typ: 'muster_spawn_fehler', text: m });
      return fertig({ code: 1, fehler: `Error: ${m}`, zeitlimit: false, aus: '' });
    }
    let fehler = '', aus = '';
    let zeitlimit = false;
    const uhr = setTimeout(() => { zeitlimit = true; k.kill('SIGKILL'); }, strudelZeitlimitMs());
    k.stderr!.on('data', (b: Buffer) => { if (fehler.length < 4096) fehler += b.toString(); });
    k.stdout!.on('data', (b: Buffer) => { if (aus.length < 8192) aus += b.toString(); });   // djk-muster: hinweis: ... lines (Strudel warnings)
    k.on('error', (e) => { fehler += e.message; });
    k.on('close', (code) => { clearTimeout(uhr); fertig({ code, fehler, zeitlimit, aus }); });
    k.stdin!.on('error', () => {});
    k.stdin!.end(d.text as string);
  });
  // the limit may strike after the pattern is stored (the writer still collects facts then): it plays, so it is no refusal
  if (r.zeitlimit && /^djk-muster: geschrieben$/m.test(r.aus)) r.code = 0;
  else if (r.zeitlimit) return this.json(a, 400, { fehler: `Line 1: time limit of ${strudelZeitlimitMs() / 1000} s exceeded` });
  if (r.code === 4 && von === 'cypher') return this.json(a, 409, this.kiGestoppt ? { fehler: 'ki_gestoppt' } : { fehler: 'auto_aus', text: autoAusText(strom) });
  if (r.code === 2) {
    const zeile = r.fehler.split('\n').find((z) => z.startsWith('djk-muster: ')) ?? r.fehler;
    return this.json(a, 400, { fehler: musterSatz(d.text, zeile.replace(/^djk-muster: /, '').trim() || 'Line 1: unknown error') });
  }
  if (r.code !== 0) {   // Review F3: die Fehlerzeile, nicht die letzte Zeile (das ist „Node.js v22…“)
    const zeilen = r.fehler.split('\n').map((z) => z.trim()).filter((z) => z && !/^Node\.js v/.test(z));
    const grund = zeilen.find((z) => /Error|ERR_|djk-muster:/.test(z)) ?? zeilen.pop() ?? `rc ${r.code}`;
    return this.json(a, 400, { fehler: `Line 1: check failed (${grund.slice(0, 200)})` });
  }
  this.opt.log?.({ typ: 'muster', von, laenge: d.text.length });
  this.felderDatei.veroeffentliche();   // spec regler-ueberall: the pattern landed, so the folder gets its felder.json; a changed host (shell, djk-instrumente) is caught here at the latest
  // the counter of material age (W26 W1): streams not seen yet are taken from their files first (this one was just written, so it is left out), then this write
  this.gewissenSehen(strom);
  const fakten = faktenAusAusgabe(r.aus);
  const entscheidung = intern.abBeat === undefined && intern.versatz === undefined;   // a direct write; the internal write of an arc or a track is no decision of the moment (S1)
  const ersetzt = this.gewissen.muster(strom, { text: d.text, inhalt: inhaltAusAusgabe(r.aus), spielt: fakten ? fakten.ereignisse > 0 : null, ...(entscheidung ? { von } : {}) });
  // the switch bar: a track move knows its beat; a direct pattern takes effect at the next bar the erzeuger can still reach
  this.musterAnkerTakt.set(strom, Math.floor((typeof intern.abBeat === 'number' ? intern.abBeat : this.abVon('takt')) / this.proTakt()) + 1);
  // a plain silence (what the stille tool writes) needs no track: it must not make one on a stream that never sounded
  if (offen && d.text.trim() === 'silence' && !stromSpur(offen.projekt, strom)) return this.json(a, 200, { ok: true, hinweise: [] });
  let spur: { id: string; neu: boolean };
  try { spur = await this.sorgeFuerStromSpur(strom, von); } catch (e) { const r = alsAntwort(e, this.bereichKontext()); return this.json(a, r.code, r.j); }
  const warnungen = [...r.aus.matchAll(/^djk-muster: hinweis: (.*)$/gm)].map((m) => m[1]);   // the Strudel warnings of the evaluation come first, as the clip path says them
  const w25 = stromHinweise(strom, faktenAusAusgabe(r.aus), stromZustand.call(this, strom));   // wave 25 S1: the stream cannot sound this pattern
  // wave 26 V3: the findings on the step map that this pattern takes part in, after the hints of wave 25 (a stream that cannot sound the pattern has none);
  // not for the internal writes of a track or a scene restore
  const w26: string[] = [];
  if (entscheidung) {
    w26.push(...(await schreibHinweise.call(this, [{ strom, text: d.text, fakten: faktenAusAusgabe(r.aus) }], w25.length > 0 ? new Set([strom]) : undefined)).get(strom) ?? []);
  }
  // W28 S1: the write replaces a part that plays (not for the internal write of an arc or a track, which is no decision of the moment); after the map findings
  const s1 = ersetzt !== null && entscheidung ? [ersetztHinweis(strom, ersetzt)] : [];
  // W26 W3: ONE hint when another stream is overdue: the last in rank; of waves 25 to 28 never more than three hints; a write of silence gets none
  // W28 G2: several pitches on a graph that plays one pitch
  const g2 = tonhoeheHinweise(strom, faktenAusAusgabe(r.aus), stromZustand.call(this, strom));
  // W31 G3: the third rewrite of this stream by the agent within 8 bars (asked only when there is room, so a hint that is given is never cut off)
  const frueher = [...w25, ...w26, ...g2, ...s1];
  const g3 = entscheidung && frueher.length < 3 && d.text.trim() !== 'silence' ? this.gewissen.umschreibung(strom, von) : null;
  const g3Text = g3 ? [umschreibHinweis(strom, g3)] : [];
  // W31 G5: the graph of this stream brings a sub of its own while another stream holds the bass (asked only when there is room)
  const g5 = entscheidung && von === 'cypher' && frueher.length + g3Text.length < 3 && d.text.trim() !== 'silence' ? await tiefReglerHinweis.call(this, strom).catch(() => null) : null;
  const dieseWellen = [...frueher, ...g3Text, ...(g5 ? [g5] : [])].slice(0, 3);
  // W31 G2: a voice that is far overdue gets its own line instead of the plain hint, at most once per 16 bars (the agent's write only; a human's answer is not read by it)
  const gewissen = d.text.trim() === 'silence' || dieseWellen.length >= 3 ? null
    : (von === 'cypher' ? this.setWatch?.nudge() ?? this.gewissen.ruf(this.gewissenRolle, strom)?.zeile : undefined) ?? this.gewissen.hinweis(strom, this.gewissenRolle);
  const hinweise = [...warnungen, ...dieseWellen, ...(gewissen ? [gewissen] : [])];
  this.json(a, 200, { ok: true, strom_spur: spur.id, ...(spur.neu ? { strom_spur_neu: true } : {}), hinweise });
}
// What a stream sounds through right now, for the hints of a pattern write: the instrument graph of its channel, the effect graph of its strom track,
// and how its erzeuger turns the pattern into notes (status.json `noten`: kit or midi; null while it has not reported).
export function stromZustand(this: Oberflaeche, strom: number): StromZustand {
  const kanal = kanalVonStrom(strom);
  const noten = leseMusterStand(this.musterOrdner(strom)).status?.noten;
  // the running positions of the instrument graph's knobs (rows `strom/<n>/bk/<nr>`, or the channel form `erz/<n>/bk/<nr>`)
  const regler = new Map<number, number>();
  for (const vor of [`strom/${strom}/bk/`, ...(kanal ? [`${kanal}/bk/`] : [])]) {
    for (const [pfad, wert] of Object.entries(this.stand.regler)) {
      const nr = pfad.startsWith(vor) ? Number(pfad.slice(vor.length)) : NaN;
      if (Number.isInteger(nr) && typeof wert === 'number' && !regler.has(nr)) regler.set(nr, wert);
    }
  }
  return { instrument: (kanal && this.stand.graphen_geladen[kanal]) || null, effekt: this.bkInsertVonStrom(strom)?.graph || null, noten: typeof noten === 'string' ? noten : null, regler };
}
export const STRUDEL_SPUR = new RegExp(String.raw`^spur\/${numberPattern(1, pultArrTracks)}\/`);
// The stream that AUTO holds for a target: the alias and host forms of stromVonZiel, and a row `spur/<nr>/...` of a strom track of the open project
// (the direct form of the carve-out) holds the stream of that track, so the AUTO switch cannot be bypassed through the row.
export function stromVonZielOffen(this: Oberflaeche, ziel: string): number | null {
  const st = stromVonZiel(ziel);
  if (st !== null) return st;
  const m = STRUDEL_SPUR.exec(ziel);
  const o = m ? this.proj.zugang.offen() : null;
  const spur = m && o ? o.projekt.spuren.find((x) => x.nr === Number(m[1]) && x.art === 'strom') : undefined;
  return spur?.strom !== undefined && (ALLE_STROEME as readonly number[]).includes(spur.strom) ? spur.strom : null;
}
// The strom track of stream n in the strudel module: created on first use (one strom_spur_neu command), later calls leave the project alone.
// One creation at a time per server (W25 F6): several requests in flight (four ramps to four new streams in one batch) each read the same project revision,
// the first command moved it and the others were refused rev_veraltet. Queued, each one looks again after the one before it and finds or makes its track.
const stromSpurKette = new WeakMap<object, Promise<unknown>>();
export function sorgeFuerStromSpur(this: Oberflaeche, strom: number, quelle: 'andreas' | 'cypher'): Promise<{ id: string; neu: boolean }> {
  const lauf = (stromSpurKette.get(this) ?? Promise.resolve()).then(() => sorgeFuerStromSpurEinzeln.call(this, strom, quelle));
  stromSpurKette.set(this, lauf.catch(() => undefined));
  return lauf;
}
async function sorgeFuerStromSpurEinzeln(this: Oberflaeche, strom: number, quelle: 'andreas' | 'cypher'): Promise<{ id: string; neu: boolean }> {
  const o = this.proj.zugang.offen();
  const da = o && stromSpur(o.projekt, strom);
  if (o && da) return { id: da.id, neu: false };
  if (!o) throw new ProjFehler(409, 'kein_liveprojekt');
  const r = await this.proj.sitzung.aendern({ rev: o.projekt.rev, label: `Stream track ${strom}`, befehle: [{ befehl: 'strom_spur_neu', strom }] }, quelle);
  if (r.code !== 200) throw new ProjFehler(r.code, String(r.j.fehler ?? 'intern'));
  const neu = this.proj.zugang.offen()?.projekt && stromSpur(this.proj.zugang.offen()!.projekt, strom);
  return { id: neu ? neu.id : '', neu: true };
}
// Browser S6: Loop aus der Mediathek in die Loop-Bibliothek (danach lädt die Seite ihn wie jeden Loop per POST /loop).
// Rechnen darf nur ein Import zur Zeit und nur mit nice 19 / ionice idle (loop_import.ts); dieselbe Quelle wird nicht doppelt angelegt.
// The import itself (also the catalogue source of a loop deck cell): the loop of a catalogue sound is in the library afterwards, an earlier import is reused.
export async function loopAusKatalogName(this: Oberflaeche, sha: string): Promise<{ name: string; beats: number; schonDa: boolean }> {
  const z = this.katalog.eintrag(sha);
  if (!z) throw new KatalogFehler(404, 'unbekannt');
  if (z.typ !== 'loop') throw new KatalogFehler(409, 'kein_loop');
  if (z.schutz === 'ableton') throw new KatalogFehler(409, 'nur_live');
  if (!z.pfad || !fs.existsSync(z.pfad)) throw new KatalogFehler(409, 'datei_fehlt');
  const beats = beatsVon(z);
  const dir = this.loopOrdner();
  const da = findeImport(dir, z.sha);
  if (da) return { ...da, schonDa: true };
  const t0 = Date.now();
  let naht: Record<string, unknown> = {};
  const name = await importiereLoop({ bericht: (x) => { naht = x; }, pfad: z.pfad, beats, bpm: z.bpm, name: loopNameVon(z.name ?? z.titel ?? 'loop', dir), dir, werkzeug: this.opt.loopWerkzeug,
    herkunft: { quelle: 'mediathek', sha: z.sha, pfad: z.pfad, bpm: z.bpm, takte: z.takte } });
  this.opt.log?.({ typ: 'loop_importiert', name, beats, sha: z.sha, ms: Date.now() - t0, ...naht });
  return { name, beats, schonDa: false };
}
// Loop deck {sha} source: a catalogue loop goes the way of POST /loops/aus-katalog, a one-shot is copied as it is (art 'einmal'); a track is kein_loop
export async function katalogFuerDeck(this: Oberflaeche, sha: string): Promise<{ name: string; einmal?: { datei: string; sha: string; frames: number } }> {
  const z = this.katalog.eintrag(sha);
  if (z?.typ !== 'oneshot') return this.loopAusKatalogName(sha);
  if (z.schutz === 'ableton') throw new KatalogFehler(409, 'nur_live');
  if (!z.pfad || !fs.existsSync(z.pfad)) throw new KatalogFehler(409, 'datei_fehlt');
  return { name: (z.name ?? z.titel ?? 'one-shot').toString().trim().slice(0, 64) || 'one-shot',
    einmal: { datei: z.pfad, sha: z.sha, frames: z.dauer_s !== null && z.dauer_s > 0 ? Math.ceil(z.dauer_s * 48000) : 0 } };
}
export async function loopAusKatalog(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): Promise<void> {
  try {
    const r = await this.loopAusKatalogName(String(d.sha ?? ''));
    if (r.schonDa) return this.json(a, 200, { name: r.name, beats: r.beats, schon_da: true });
    this.json(a, 201, { name: r.name, beats: r.beats });
  } catch (e) {
    if (e instanceof LoopImportFehler) {
      if (e.code >= 500 || e.code === 422) this.opt.log?.({ typ: 'loop_import_fehler', fehler: e.fehler, text: e.text });
      return this.json(a, e.code, e.text ? { fehler: e.fehler, text: e.text } : { fehler: e.fehler });
    }
    this.katalogFehler(e, a);
  }
}

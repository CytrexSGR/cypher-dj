// POST /pattern/from_audio {deck: n | loop_track, cell | module: place, bars?: 1|2|4, to?: 'show'|'machine'|'seq', place?: n}
// The drum pattern of what sounds there (werkstatt.drum_pattern): the running loop of a deck (else 8 bars from the playhead), a loop player cell, or
// the Drums stem of a live module. The answer always holds the pattern and its Strudel text; `to` also writes it, in one undo step:
//   machine  into the first free pattern slot of the drum box on `place`; a place that holds nothing gets a free box of six drums-909 tracks first
//   seq      as a new pattern `beat` of the SEQ deck on `place` (created if the place holds nothing), and beside it the bass line as a muted
//            pattern `bass` on synth-neuro (werkstatt.bass_notes). The answer says notes.bass and bass_state: 'none' no bass there, 'unsure'
//            a bass that cannot be read with confidence, so nothing was written for it
// Nothing is started. Audio that is no drum stem is separated first (werkstatt.stems, a few seconds); one run at a time.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { STEMS_CPUS, stemsBefehl } from '../proj/stems_run.ts';
import type http from 'node:http';
import type { BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { isPlace, pultContainerPfad, pultContainerPlayer, pultPlaceIds } from '../../../contract/pult.ts';
import { fuehreListeAus } from '../../project/commands.ts';
import { maschineAm } from './machine_am.ts';
import { seqGruppe } from '../../project/seq.ts';
import { geraetVonText } from '../../project/seq_text.ts';
import { playerOf } from './loop_view.ts';
import { modulAmPlatz, normierePlatz } from '../../project/live.ts';
import { MASCHINEN_ZELLEN, MAX_BK_SPUREN, MAX_SPUREN, glieder, type Projekt } from '../../project/model.ts';
import { findeGraph } from '../../graphs.ts';
import { kitDa, kitKlaenge } from '../proj/kits.ts';
import { BASS_DEVICE, BASS_GRAPH, BOX_TRACKS, DRUM_DEVICE, VOICES, VOICE_NAME, allNotes, freeSlot, hitCounts, isEmpty, notesOf, pitchedNotes,
  strudelText, voiceTracks, type DrumPattern } from '../../project/drum_pattern.ts';
import { alsAntwort, leseKoerper, type ProjZugang } from '../proj/area.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import { WORKSHOP_MISSING } from '../../workshop_text.ts';
import type { MaschinenBereich } from './machine.ts';
import type { SeqBereich } from './seq.ts';

type Quelle = 'andreas' | 'cypher';
/** What the detector reads: a range of a file. */
export interface PatternInput {
  file: string; f0: number; bpm: number; beats: number; separate: boolean; cyclic: boolean; title: string; kind: 'deck' | 'cell' | 'module';
  downbeat?: number;                   // frame inside the range where a bar begins, when the range (a loop) does not start on a bar line
  bassFile?: string;                   // the bass stem of the same range, where nothing has to be separated
  notes?: boolean;                     // read the bass line too (only for a SEQ deck)
}
export type PatternRun = (input: PatternInput, bars: number) => Promise<DrumPattern & { separated: boolean }>;
export interface DrumPatternOptions {
  run?: PatternRun;                    // tests; absent = the real detector (python + cwd)
  python?: string; cwd?: string;                                              // `python` is asked at each run: a getter may answer
  missing?: () => Promise<string | null>;                                     // the sentence while preparing is not set up (`cypher-dj workshop`)
  deckInput?(deck: number): PatternInput | { code: number; fehler: string; text?: string };   // server: the loop or the bars of a deck
  audioOf?(sha: string, hint: string): string | null;                          // the file of a project source
  deckLaeuft?(place: number): boolean;
  kanalOffen?(channel: string): boolean;
  maschine(): MaschinenBereich; seq(): SeqBereich;
}

export const pythonPatternRun = (python: string, cwd: string): PatternRun => (i, bars) => new Promise((ok, fail) => {
  const befehl = ['nice', '-n', '19', python, '-m', 'werkstatt.drum_pattern', '--source', i.file, '--f0', String(i.f0), '--bpm', String(i.bpm),
    '--source-bars', String(i.beats / 4), '--bars', String(bars), ...(i.separate ? ['--separate'] : []), ...(i.cyclic ? ['--cyclic'] : []),
    ...(i.downbeat ? ['--downbeat', String(i.downbeat)] : []), ...(i.notes ? ['--notes', ...(i.bassFile ? ['--bass-source', i.bassFile] : [])] : [])];
  const { cmd, args } = stemsBefehl(STEMS_CPUS, befehl);   // off the audio core's processors: without a free GPU the separation runs on the CPU
  // two threads for the number libraries, as the stem runs have them: more raises the audio core's worst cycles
  const env = { ...process.env, OMP_NUM_THREADS: '2', OPENBLAS_NUM_THREADS: '2', MKL_NUM_THREADS: '2' };
  execFile(cmd, args, { cwd, env, timeout: 240_000, maxBuffer: 16 << 20 }, (e, out) => {
    let j: (DrumPattern & { status?: string; grund?: string; text?: string; separated: boolean }) | null = null;
    try { j = JSON.parse(String(out).trim().split('\n').pop() ?? ''); } catch { /* the error below */ }
    if (j?.status === 'ok') return ok(j);
    fail(new ProjFehler(409, 'argument_ungueltig', { text: `the drum pattern could not be read: ${j?.text ?? j?.grund ?? e?.message ?? 'no output'}` }));
  });
});

// The input of a deck: its running loop from 4 beats on, else 8 bars from the bar under the playhead. The rendering of a version is at its basis tempo;
// a version with stems hands over its drum and bass stem, so nothing is separated.
export interface DeckNow {
  folder: string; datei: string; basis_bpm: number; quell_beat: number; eins: number;
  grid0: number;                                              // frame of source beat 0 (first beat of the rendering plus the grid offset)
  loop: { start: number; laenge: number } | null; title: string;
}
const LOOP_MIN = 4, LOOP_MAX = 64, BARS_FROM_HEAD = 8;
export function deckPatternInput(d: DeckNow): PatternInput {
  let drums: string | null = null, bass: string | null = null;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(d.folder, 'fassung.json'), 'utf8')) as
      { analyse_quelle?: string; stems?: { drums?: { datei?: string }; bass?: { datei?: string } } };
    const stem = (name: 'drums' | 'bass'): string | null => {
      const f = j.analyse_quelle === 'stems' ? path.join(d.folder, j.stems?.[name]?.datei ?? `stems/${name}.f32`) : null;
      return f && fs.existsSync(f) ? f : null;
    };
    drums = stem('drums');
    bass = drums ? stem('bass') : null;
  } catch { /* no version record: the mix is separated */ }
  const fpb = 48000 * 60 / d.basis_bpm;
  const frames = fs.statSync(d.datei).size / 8;
  let start: number, beats: number;
  const loop = d.loop && d.loop.laenge >= LOOP_MIN ? d.loop : null;
  if (loop) { start = loop.start; beats = Math.min(loop.laenge, LOOP_MAX); }
  else {
    const all = Math.max(1, Math.floor((frames - d.grid0 - d.eins * fpb) / (4 * fpb)));   // whole bars from the first downbeat
    const bars = Math.min(BARS_FROM_HEAD, all);
    const bar = Math.max(0, Math.min(Math.floor(((d.loop?.start ?? d.quell_beat) - d.eins) / 4 + 1e-6), all - bars));
    start = d.eins + 4 * bar; beats = 4 * bars;
  }
  const downbeat = Math.round(((((d.eins - start) % 4) + 4) % 4) * fpb);        // 0 for whole bars; a loop may start anywhere
  return { file: drums ?? d.datei, f0: Math.round(d.grid0 + start * fpb), bpm: d.basis_bpm, beats, separate: drums === null, cyclic: loop !== null,
    title: d.title, kind: 'deck', ...(downbeat > 0 && downbeat < Math.round(4 * fpb) ? { downbeat } : {}), ...(bass ? { bassFile: bass } : {}) };
}

// whether `n` more Cypher Modular patterns fit into the project (the limits of its model check: rack members count as tracks do)
function roomFor(p: Projekt, n: number): boolean {
  const modular = p.spuren.flatMap((s) => [s.geraet, ...glieder(s).map((m) => m.geraet)])
    .filter((d) => (d?.art === 'intern' && d.name === 'bk') || d?.art === 'external').length;
  return modular + n <= MAX_BK_SPUREN && p.spuren.length + n <= MAX_SPUREN;
}

const bad = (text: string): never => { throw new ProjFehler(400, 'argument_ungueltig', { text }); };
const FIELDS = ['deck', 'loop_track', 'cell', 'module', 'bars', 'to', 'place'];
const letter = (n: number): string => pultPlaceIds[n - 1];
type Written = { answer: Antwort; pattern: string; bass?: string; full?: boolean };

export class DrumPatternArea {
  private chain: Promise<unknown> = Promise.resolve();
  private readonly ctx: BereichKontext;
  private readonly zugang: ProjZugang;
  private readonly o: DrumPatternOptions;
  private readonly run: PatternRun;
  constructor(ctx: BereichKontext, zugang: ProjZugang, o: DrumPatternOptions) {
    this.ctx = ctx; this.zugang = zugang; this.o = o;
    this.run = o.run ?? ((input, bars) => pythonPatternRun(o.python ?? 'python3', o.cwd ?? process.cwd())(input, bars));
  }

  private live(): Projekt {
    const p = this.zugang.offen()?.projekt;
    if (!p?.live) throw new ProjFehler(409, 'kein_liveprojekt');
    return p;
  }

  // the source of the request, checked before anything runs
  private input(d: Record<string, unknown>): PatternInput {
    const given = ['deck', 'loop_track', 'module'].filter((k) => d[k] !== undefined);
    if (given.length !== 1) return bad('give one source: deck, loop_track with cell, or module');
    if (d.deck !== undefined) {
      if (!(pultContainerPlayer as readonly unknown[]).includes(d.deck) || !this.o.deckInput) return bad('deck: a track player expected');
      const r = this.o.deckInput(d.deck as number);
      if ('fehler' in r) throw new ProjFehler(r.code, r.fehler, r.text ? { text: r.text } : {});
      return r;
    }
    const p = this.live();
    if (d.module !== undefined) return this.moduleInput(p, d.module);
    const track = playerOf(p)?.tracks[Number(d.loop_track) - 1];
    if (!track || !Number.isInteger(d.cell)) return bad('loop_track and cell: a cell of the loop player expected');
    const z = track.zellen?.[(d.cell as number) - 1];
    if (!z || !('sha256' in z) || !z.sha256) throw new ProjFehler(409, 'zelle_leer');
    if (z.art !== 'loop' || !z.beats) return bad('this cell is a one-shot: it has no bars to read a pattern from');
    const decoded = path.join(this.zugang.arbeitsordner(), 'audio', `${z.sha256}.f32`);
    const raw = fs.existsSync(decoded);
    const file = raw ? decoded : this.o.audioOf?.(z.sha256, z.pfad_hinweis ?? '') ?? null;
    if (!file) throw new ProjFehler(409, 'audio_fehlt');
    const bpm = raw ? z.beats * 60 * 48000 / (fs.statSync(decoded).size / 8) : z.bpm;
    if (!bpm) return bad('this cell has no tempo');
    return { file, f0: 0, bpm, beats: z.beats, separate: true, cyclic: true, title: z.name, kind: 'cell' };
  }

  private moduleInput(p: Projekt, place: unknown): PatternInput {
    const slot = normierePlatz(place);
    const id = slot === undefined ? undefined : modulAmPlatz(p, slot);
    const g = p.gruppen.find((x) => x.id === id);
    if (!g?.modul) throw new ProjFehler(409, 'slot_leer');
    const stem = (name: 'Drums' | 'Bass'): string | null => {
      const sub = p.gruppen.find((x) => x.ausgang?.id === id && x.name === name);
      const clip = p.spuren.find((s) => s.ausgang?.id === sub?.id && s.art === 'audio')?.clips.find((c) => c.art === 'audio');
      return clip?.art === 'audio' ? this.o.audioOf?.(clip.quelle.sha256, clip.quelle.pfad_hinweis) ?? clip.quelle.pfad_hinweis : null;
    };
    const file = stem('Drums'), bassFile = stem('Bass');
    if (!file) return bad('this module has no Drums stem yet');
    return { file, f0: 0, bpm: g.modul.basis_bpm, beats: g.modul.laenge_beats, separate: false, cyclic: true, title: g.modul.titel ?? g.name,
      kind: 'module', ...(bassFile ? { bassFile } : {}) };
  }

  async fromAudio(d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
    for (const k of Object.keys(d)) if (!FIELDS.includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { detail: k });
    const bars = d.bars ?? 2, to = d.to ?? 'show';
    if (bars !== 1 && bars !== 2 && bars !== 4) return bad('bars: 1, 2 or 4');
    if (to !== 'show' && to !== 'machine' && to !== 'seq') return bad("to: 'show', 'machine' or 'seq'");
    let place = 0;
    if (to !== 'show') {
      if (quelle === 'cypher' && this.ctx.kiGestoppt()) throw new ProjFehler(409, 'ki_gestoppt');
      if (typeof d.place !== 'number' || !isPlace(d.place)) return bad(`place: a number 1..${pultPlaceIds.length} expected`);
      place = d.place;
      this.target(this.live(), to, place);                     // refuse before the long run, not after it
    }
    // notes only where the instrument they are written on is installed: without it the beat is written as before
    const input: PatternInput = { ...this.input(d), ...(to === 'seq' && findeGraph(BASS_GRAPH) ? { notes: true } : {}) };
    const turn = this.chain.then(() => this.run(input, bars));
    this.chain = turn.catch(() => undefined);
    let p: Awaited<ReturnType<PatternRun>>;
    try { p = await turn; } catch (e) {
      const hint = input.separate ? await this.o.missing?.() : null;   // separating needs the workshop's libraries
      if (hint) return { code: 409, j: { fehler: WORKSHOP_MISSING, text: hint } };
      throw e;
    }
    const answer = { ok: true, bars: p.bars, anchor_ms: p.anchor_ms, separated: p.separated, counts: hitCounts(p), voices: p.voices,
      strudel: strudelText(p, input.title), source: { kind: input.kind, title: input.title, bars: input.beats / 4 },
      ...(input.notes ? { notes: { bass: p.bass?.length ?? 0 }, bass_state: p.bass_state ?? 'none',
        ...(p.bass_unclear ? { bass_unclear: p.bass_unclear } : {}) } : {}) };
    const nothing = isEmpty(p) && !(to === 'seq' && p.bass?.length);     // a bass line without drums is still worth writing
    if (to === 'show' || nothing) return { code: 200, j: { ...answer, ...(nothing ? { empty: true } : {}) } };
    const w: Written = to === 'machine' ? await this.toMachine(p, place, quelle, input.title.trim().slice(0, 80)) : await this.toSeq(p, place, quelle);
    if (w.answer.code !== 200) return w.answer;
    const names = { ...(w.pattern ? { pattern: w.pattern } : {}), ...(w.bass ? { bass: w.bass } : {}) };
    return { code: 200, j: { ...answer, ...(w.full ? { bass_state: 'full' } : {}), written: { to, place, letter: letter(place), ...names } } };
  }

  // whether `place` can take the pattern now; throws the refusal
  private target(p: Projekt, to: 'machine' | 'seq', place: number): void {
    const typ = p.plaetze?.[place - 1]?.typ;
    if (to === 'machine') {
      const m = maschineAm(p, place as 1);
      if (m) {
        if (!voiceTracks(m.m.typ, m.spuren)) throw new ProjFehler(409, 'platz_belegt', { text: `place ${letter(place)} holds a machine that is no drum box` });
        if (freeSlot(p, m.spuren, MASCHINEN_ZELLEN) < 0) throw new ProjFehler(409, 'platz_belegt', { text: `the machine on ${letter(place)} has no empty pattern` });
        return;
      }
    } else if (seqGruppe(p, place)) return;
    if (typ !== 'leer' && typ !== 'track') throw new ProjFehler(409, 'platz_belegt', { text: `place ${letter(place)} is in use (${String(typ)})` });
    if (this.o.deckLaeuft?.(place)) throw new ProjFehler(409, 'deck_laeuft', { text: `deck ${letter(place)} is playing` });
    if (to === 'machine' && this.o.kanalOffen?.(pultContainerPfad[place - 1])) {
      throw new ProjFehler(409, 'kanal_offen', { text: `close channel ${letter(place)} first, then the box is built there` });
    }
  }

  private kontext(quelle: Quelle): Parameters<typeof fuehreListeAus>[2] {
    return { graphArt: (n: string) => findeGraph(n)?.art ?? null, kitDa, kitKlaenge, quelle };
  }

  // `source`: the name of what was read (a track, a loop, a module); a box made for the pattern is called after it
  private async toMachine(p: DrumPattern, place: number, quelle: Quelle, source: string): Promise<{ answer: Antwort; pattern: string }> {
    let slot = 0;
    const answer = await this.o.maschine().schreibe(place as 1, quelle, `Drum pattern on ${letter(place)}`, (now) => {
      this.target(now, 'machine', place);
      const list: Record<string, unknown>[] = [];
      let with_ = now;
      if (!maschineAm(now, place as 1)) {
        list.push({ befehl: 'maschine_neu', platz: place, typ: 'frei', spuren: [...BOX_TRACKS] });
        with_ = fuehreListeAus(now, list as never, this.kontext(quelle)).projekt;
        if (source) list.push({ befehl: 'gruppenspur_aendern', gruppe_id: maschineAm(with_, place as 1)!.g.id, name: source });
      }
      const m = maschineAm(with_, place as 1)!;
      const tracks = voiceTracks(m.m.typ, m.spuren)!;
      slot = freeSlot(with_, m.spuren, MASCHINEN_ZELLEN) + 1;
      for (const voice of VOICES) {
        const noten = notesOf(p, voice);
        if (!noten.length) continue;
        list.push({ befehl: 'maschine_zelle_setzen', spur_id: m.spuren[tracks[voice]].id, slot,
          zelle: { name: VOICE_NAME[voice], farbe: VOICES.indexOf(voice), art: 'midi', laenge_beats: p.bars * 4, noten } });
      }
      return list;
    });
    return { answer, pattern: String(slot) };
  }

  private async toSeq(p: DrumPattern, place: number, quelle: Quelle): Promise<Written> {
    let pattern = '', bass = '', full = false, created = false;
    const seq = this.o.seq();
    const answer = await seq.schreibe(place, quelle, `Drum pattern on SEQ ${letter(place)}`, (now) => {
      this.target(now, 'seq', place);
      const list: Record<string, unknown>[] = [];
      let with_ = now;
      created = !seqGruppe(now, place);
      if (created) {
        list.push({ befehl: 'seq_anlegen', platz: place });
        with_ = fuehreListeAus(now, list as never, this.kontext(quelle)).projekt;
      }
      const g = seqGruppe(with_, place)!;
      const taken = new Set(with_.spuren.filter((s) => s.ausgang?.id === g.id).map((s) => s.name.toLowerCase()));
      const add = (stem: string, graph: string, noten: unknown[], stumm: boolean): string => {
        let name = stem;
        for (let i = 2; taken.has(name); i++) name = `${stem} ${i}`;
        list.push({ befehl: 'seq_folge_neu', gruppe_id: g.id, name, geraet: geraetVonText(graph), loop_beats: p.bars * 4, noten, stumm });
        return name;
      };
      // muted when an agent writes it, and when it would sound at once in a running deck whose channel is open
      const stumm = quelle === 'cypher' || (!created && !!this.o.kanalOffen?.(pultContainerPfad[place - 1]));
      pattern = isEmpty(p) ? '' : add('beat', DRUM_DEVICE, allNotes(p), stumm);
      // the bass line is always muted: nothing changes what sounds until the channel row is opened by hand. It costs a synth track of its own: when
      // there is room for the beat only, the beat is written as before and the answer says so (a bass alone is refused by the model check)
      full = !!p.bass?.length && !!pattern && !roomFor(with_, 2);
      bass = p.bass?.length && !full ? add('bass', BASS_DEVICE, pitchedNotes(p.bass, BASS_GRAPH), true) : '';
      return list;
    });
    if (answer.code === 200 && created) seq.aufraeumen(place, quelle);
    return { answer, pattern, bass, full };
  }

  readonly name = 'drum_pattern';
  routen(): Route[] {
    return [{ methode: 'POST', pfad: '/pattern/from_audio', schutz: 'fremdePost', handler: async (q, r: http.ServerResponse) => {
      const quelle = this.ctx.quelle();                       // before the await (pattern of the other live routes)
      let a: Antwort;
      try { a = await this.fromAudio(await leseKoerper(q), quelle); } catch (e) { a = alsAntwort(e, this.ctx); }
      json(r, a.code, a.j);
    } }];
  }
}

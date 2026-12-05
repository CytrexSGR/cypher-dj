// Sample player, SFZ import and export on files. An .sfz inside a sample root (its samples inside the same root) becomes a zone instrument of the stage 2 model:
// the same store entry, pack, device graph and panel as an instrument from a folder. A zone instrument is written as an .sfz with its samples as WAV files next to it,
// and importing that file gives the same instrument back (zone for zone: ranges, root, level, pan, loop, kind, label, take, audio; the envelope).
//
// What maps (the text rules are in sfz.ts): sample, lokey/hikey/key, pitch_keycenter + tune + transpose (one fractional root), lovel/hivel, volume, pan,
// offset/end (a zone is a part of the decoded file; a file used by several regions sits once in the pack), loop_mode + loop_start/loop_end (or the loop points of
// the file), trigger=release, seq_length/seq_position (the take), group_label (the layer label), ampeg_* (the instrument's envelope knobs, one value for all zones).
// What does not: everything else is returned as `ignoriert` with counts. Nothing is trimmed (the leading silence of a file stays: SFZ authors place `offset`
// themselves). Regions that overlap without a round robin marking would sound together in SFZ; the engine plays one of them per note (said in `hinweise`).
// Cross-fades: the engine's are one value for the whole instrument (key width, velocity width, release hold), SFZ's xfin_*/xfout_* are per region and are not read.
// The export writes the instrument's values as `cypherdj_taste_blende`, `cypherdj_vel_blende`, `cypherdj_frei_halte` in <global> (other players ignore unknown opcodes);
// the import reads them back unless the caller names cross-fade values of its own.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { dekodiereDateiAsync, probeDateiAsync, AUDIO_ENDUNG, istGesperrt, wurzelEcht, loeseAuf } from './file.ts';
import { blendenAn, pruefeBlenden, type Blenden, PACK_MAX_BYTES, INSTRUMENT_NAME_MAX, MIB, SR, arg, dateienVon, einsFile, instrumentGraph, instrumentPanel, json, liesInstrument, mitBauLauf,
  reserviereId, speicher, tmpName, type Instrument, type InstrumentZone } from './instrument.ts';
import { ZONEN_MAX } from './instrument_names.ts';
import { liesSchleife, type Schleife } from './schleifen.ts';
import { SchnittFehler, type Ordner } from './schnitt.ts';
import { parseSfz, schreibeSfz, SFZ_TEXT_MAX, type Huelle, type SfzRegion, type SfzZone } from './sfz.ts';
import { gleicheAnPegel } from './loudness.ts';

const MIN_FRAMES = 4;
const LOOP_MIN = 64;
const LAENGE_MAX_S = 600;
const BEISPIELE = 5;

export type SfzImport = {
  instrument: Instrument;
  /** Opcodes and headers that were read but not used, with the number of regions (or headers) that had them, most frequent first. */
  ignoriert: { opcode: string; anzahl: number }[];
  /** Regions that were left out: `missing_file` (not found inside the sample root; `beispiele` names up to five), `too_short` (under 4 frames), `never_plays`, `no_sample`, `generator`. */
  uebersprungen: { grund: string; anzahl: number; beispiele?: string[] }[];
  /** Approximations and losses that are not an opcode (overlapping regions, loops that were dropped, an envelope that differs between regions, ...). */
  hinweise: string[];
};

const r6 = (x: number): number => Math.round(x * 1e6) / 1e6;
const drin = (wurzel: string, p: string): boolean => p === wurzel || p.startsWith(wurzel.endsWith(path.sep) ? wurzel : `${wurzel}${path.sep}`);

/** Resolves paths the way Windows SFZ files write them: backslashes, any case of folder and file names, `..`; the result must stay inside the real path of the root.
 *  An absolute path is read from the file system root. Null when there is no such file. */
function pfadLeser(wurzelEchtPfad: string): (basis: string, rel: string) => string | null {
  const listen = new Map<string, string[]>();
  const eintrag = (dir: string, name: string): string | null => {
    let l = listen.get(dir);
    if (!l) { try { l = fs.readdirSync(dir).sort(); } catch { l = []; } listen.set(dir, l); }
    if (l.includes(name)) return name;
    const klein = name.toLowerCase();
    return l.find((x) => x.toLowerCase() === klein) ?? null;
  };
  return (basis, rel) => {
    const teile = rel.replace(/\\/g, '/').split('/').filter((s) => s !== '' && s !== '.');
    if (/^[A-Za-z]:$/.test(teile[0] ?? '') || rel.includes('\0')) return null;   // a Windows drive: nothing to find here
    let cur = rel.replace(/\\/g, '/').startsWith('/') ? '/' : basis;
    for (const t of teile) {
      if (t === '..') { cur = path.dirname(cur); continue; }
      const n = eintrag(cur, t);
      if (n === null) return null;
      cur = path.join(cur, n);
    }
    try { const echt = fs.realpathSync(cur); return drin(wurzelEchtPfad, echt) ? echt : null; } catch { return null; }
  };
}

const lies = (pfad: string): string => {
  const b = fs.readFileSync(pfad);
  const t = b.toString('utf8');
  return t.includes('�') ? b.toString('latin1') : t;   // an SFZ written on Windows may be in a legacy code page
};

type Zeile = { r: SfzRegion; echt: string };

/** Imports the .sfz `datei` (a path inside the sample root `wurzel`). Reason codes: laeuft_schon 409, quelle_unbekannt 404, argument_ungueltig 400, kein_instrument 422,
 *  zu_viele_zonen 422, pack_zu_gross 422, format_falsch 422. A refusal or failure leaves every folder as it was. */
export async function importiereSfz(a: { wurzel: string; datei: string; name?: string; blenden?: Blenden }, o: Ordner = {}): Promise<SfzImport> {
  if (a.name !== undefined && (typeof a.name !== 'string' || a.name.trim() === '' || a.name.trim().length > INSTRUMENT_NAME_MAX)) throw arg(`name: a text of 1..${INSTRUMENT_NAME_MAX} characters expected`);
  if (typeof a.datei !== 'string' || a.datei === '') throw arg('datei: the path of an .sfz file inside the root expected');
  return mitBauLauf(a.name?.trim() ?? '', async (fortschritt, setzeName) => {
    const wurzel = wurzelEcht(a.wurzel, o);
    const sfzPfad = loeseAuf(a.wurzel, a.datei, o);
    if (!fs.statSync(sfzPfad).isFile() || !/\.sfz$/i.test(sfzPfad)) throw arg(`${a.datei} is not an .sfz file`);
    if (fs.statSync(sfzPfad).size > SFZ_TEXT_MAX) throw new SchnittFehler(422, 'format_falsch', `${a.datei} is larger than ${MIB(SFZ_TEXT_MAX)}`);
    const sfzOrdner = path.dirname(sfzPfad);
    const lese = pfadLeser(wurzel);
    const rel = (p: string): string => path.relative(wurzel, p).split(path.sep).join('/');
    const parse = parseSfz(lies(sfzPfad), {
      inkludiere: (pfad, basis) => {
        const f = lese(basis === '' ? sfzOrdner : basis, pfad) ?? lese(sfzOrdner, pfad);
        if (f === null) return null;
        try { if (!fs.statSync(f).isFile() || fs.statSync(f).size > SFZ_TEXT_MAX) return null; return { text: lies(f), ordner: path.dirname(f) }; } catch { return null; }
      },
    });
    const basisName = path.basename(sfzPfad).replace(/\.sfz$/i, '');
    const name = (a.name?.trim() ?? basisName).slice(0, INSTRUMENT_NAME_MAX).trim();
    setzeName(name);

    // ignored opcodes: the counts of the parser minus the regions that are dropped below
    const ign = new Map(parse.ignoriert.map((x) => [x.opcode, x.anzahl] as [string, number]));
    const ueb = new Map<string, { anzahl: number; beispiele: string[] }>(parse.uebersprungen.map((x) => [x.grund, { anzahl: x.anzahl, beispiele: [] }]));
    const hinweise: string[] = [...parse.warnungen];
    const weg = (r: SfzRegion, grund: string, beispiel?: string): void => {
      for (const u of r.unbenutzt) ign.set(u, (ign.get(u) ?? 1) - 1);
      const e = ueb.get(grund) ?? { anzahl: 0, beispiele: [] };
      e.anzahl++;
      if (beispiel !== undefined && e.beispiele.length < BEISPIELE && !e.beispiele.includes(beispiel)) e.beispiele.push(beispiel);
      ueb.set(grund, e);
    };

    // samples: found inside the root, audio, not a protected pack
    const dateien = new Map<string, string | null>();
    const zeilen: Zeile[] = [];
    for (const r of parse.regionen) {
      if (!dateien.has(r.sample)) {
        const f = lese(sfzOrdner, r.sample);
        dateien.set(r.sample, f !== null && AUDIO_ENDUNG.test(f) && fs.statSync(f).isFile() && !istGesperrt(f) ? f : null);
      }
      const echt = dateien.get(r.sample) ?? null;
      if (echt === null) weg(r, 'missing_file', r.sample); else zeilen.push({ r, echt });
    }
    const ergebnis = (): Pick<SfzImport, 'ignoriert' | 'uebersprungen'> => ({
      ignoriert: [...ign.entries()].filter(([, n]) => n > 0).sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).map(([opcode, anzahl]) => ({ opcode, anzahl })),
      uebersprungen: [...ueb.entries()].sort((x, y) => y[1].anzahl - x[1].anzahl || (x[0] < y[0] ? -1 : 1)).map(([grund, e]) => ({ grund, anzahl: e.anzahl, ...(e.beispiele.length > 0 ? { beispiele: e.beispiele } : {}) })),
    });
    const keineZone = (): SchnittFehler => {
      const gruende = ergebnis().uebersprungen.map((x) => `${x.anzahl} ${x.grund}${x.beispiele ? ` (${x.beispiele.join(', ')})` : ''}`).join('; ');
      return new SchnittFehler(422, 'kein_instrument', `${a.datei} gives no zone${gruende !== '' ? `: ${gruende}` : ' (no <region> with a sample)'}`);
    };
    if (zeilen.length === 0) throw keineZone();
    const zonenMax = o.zonenMax ?? ZONEN_MAX;
    if (zeilen.length > zonenMax) throw new SchnittFehler(422, 'zu_viele_zonen', `${a.datei} makes ${zeilen.length} zones; an instrument holds at most ${zonenMax}`);
    fortschritt(0, zeilen.length);

    // the files, each once: probe, size check before anything is written
    const echte = [...new Set(zeilen.map((z) => z.echt))];
    const sonden = new Map(await Promise.all(echte.map(async (p) => [p, await probeDateiAsync(p)] as const)));
    const grenze = o.packMaxBytes ?? PACK_MAX_BYTES;
    const schaetz = [...sonden.values()].reduce((s, x) => s + Math.ceil(Math.min(x.dauer, LAENGE_MAX_S) * SR) * 8, 0);
    if (schaetz > grenze) throw new SchnittFehler(422, 'pack_zu_gross', `the pack would be about ${MIB(schaetz)}; the limit is ${MIB(grenze)}`);
    if ([...sonden.values()].some((x) => x.dauer > LAENGE_MAX_S)) hinweise.push(`samples longer than ${LAENGE_MAX_S} s are cut at ${LAENGE_MAX_S} s`);

    const id = reserviereId(name, o);
    const f = dateienVon(id, o);
    const tmp = tmpName(f.pack);
    const aufraeumen = [tmp, f.pack, f.graph, f.panel, f.ordner];
    try {
      fs.mkdirSync(path.dirname(f.pack), { recursive: true });
      // decode and append each file once; its place in the pack and its frames at 48 kHz
      const platz = new Map<string, { a: number; n: number }>();
      let frames = 0;
      const fd = await fsp.open(tmp, 'wx');
      try {
        const laeufe = new Map<number, Promise<Float32Array>>();
        const starte = (k: number): void => { if (k < echte.length && !laeufe.has(k)) { const p = dekodiereDateiAsync(echte[k], LAENGE_MAX_S, sonden.get(echte[k])!.kanaele); p.catch(() => undefined); laeufe.set(k, p); } };
        for (let k = 0; k < echte.length; k++) {
          for (let j = 0; j < 4; j++) starte(k + j);
          const roh = await laeufe.get(k)!;
          laeufe.delete(k);
          const n = roh.length / 2;
          if (n < MIN_FRAMES) throw new SchnittFehler(422, 'format_falsch', `${rel(echte[k])} is shorter than ${MIN_FRAMES} frames`);
          if ((frames + n) * 8 > grenze) throw new SchnittFehler(422, 'pack_zu_gross', `the pack would be larger than ${MIB(grenze)}`);
          const bytes = Buffer.from(roh.buffer, roh.byteOffset, n * 8);
          await fd.write(bytes, 0, bytes.length, frames * 8);
          platz.set(echte[k], { a: frames, n });
          frames += n;
          fortschritt(k + 1, echte.length);
        }
      } finally { await fd.close(); }

      // zones
      const dateiSchleifen = new Map<string, Schleife | null>();
      const schleifeVon = (p: string): Schleife | null => { if (!dateiSchleifen.has(p)) dateiSchleifen.set(p, liesSchleife(p)); return dateiSchleifen.get(p) ?? null; };
      const zonen: InstrumentZone[] = [];
      const behalten: SfzRegion[] = [];
      let schleifeOhnePunkte = 0, schleifeAusserhalb = 0, wurzelKlemme = 0, pegelKlemme = 0;
      for (const { r, echt } of zeilen) {
        const p = platz.get(echt)!;
        const rate = sonden.get(echt)!.rate || 48000, sk = SR / rate;
        const von = r.offset !== null ? Math.round(r.offset * sk) : 0;
        const bis = r.end !== null ? Math.min(p.n, Math.round((r.end + 1) * sk)) : p.n;
        if (von < 0 || bis - von < MIN_FRAMES) { weg(r, 'too_short', r.sample); continue; }
        const za = p.a + von, zb = p.a + bis;
        let loop: [number, number] | undefined;
        if (r.art === 'attack') {
          const will = r.loopMode === 'loop_continuous' || r.loopMode === 'loop_sustain';
          const datei = (r.loopMode === null || will) ? schleifeVon(echt) : null;
          const hatPunkte = r.loopStart !== null && r.loopEnd !== null;
          if ((will || (r.loopMode === null && datei !== null)) ) {
            let s: number | null = null, e: number | null = null;   // frames at 48 kHz, relative to the start of the file; e exclusive
            if (hatPunkte) { s = r.loopStart! * sk; e = (r.loopEnd! + 1) * sk; }
            else if (datei !== null) { s = datei.start * SR / datei.rate; e = datei.ende * SR / datei.rate; }
            if (s === null || e === null) schleifeOhnePunkte++;
            else {
              const la = p.a + Math.round(s), lb = p.a + Math.round(e);
              if (za <= la && la + LOOP_MIN <= lb && lb <= zb) loop = [la, lb]; else schleifeAusserhalb++;
            }
          }
        }
        const grundRoh = r.keycenter - r.tune / 100;
        const grund = r6(Math.max(0, Math.min(127, grundRoh)));
        if (grund !== r6(grundRoh)) wurzelKlemme++;
        const db = r6(r.volume);
        if (db > 18) pegelKlemme++;
        behalten.push(r);
        zonen.push({ datei: rel(echt), a: za, b: zb, grund, lo: r.lokey, hi: r.hikey, vlo: r.lovel, vhi: r.hivel, gain_db: Math.min(18, db), pan: r6(r.pan),
          ...(r.label !== null ? { lage: r.label } : {}), ...(r.seqPosition !== null ? { rr: r.seqPosition } : {}), ...(loop ? { loop } : {}), ...(r.art === 'release' ? { art: 'release' as const } : {}) });
      }
      if (zonen.length === 0) throw keineZone();
      if (schleifeOhnePunkte > 0) hinweise.push(`${schleifeOhnePunkte} region${schleifeOhnePunkte === 1 ? '' : 's'} with loop_mode loop_continuous or loop_sustain have no loop points (neither loop_start/loop_end nor in the file): played without a loop`);
      if (schleifeAusserhalb > 0) hinweise.push(`${schleifeAusserhalb} loop${schleifeAusserhalb === 1 ? '' : 's'} lie outside their zone or are shorter than ${LOOP_MIN} frames: played without a loop`);
      if (wurzelKlemme > 0) hinweise.push(`${wurzelKlemme} root${wurzelKlemme === 1 ? '' : 's'} (pitch_keycenter and tuning) lie outside the MIDI range 0 to 127 and were set to its edge`);
      if (pegelKlemme > 0) hinweise.push(`${pegelKlemme} volume${pegelKlemme === 1 ? '' : 's'} above 18 dB were set to 18 dB (the engine's gain limit is 8x)`);
      gleicheAnPegel(zonen, tmp);   // one uniform offset on top of the source's own volumes: the pack plays C3 and C4 at the target loudness
      const ueberlapp = ueberlappende(behalten);
      if (ueberlapp > 0) hinweise.push(`${ueberlapp} regions overlap another one in key and velocity range without a seq_length/seq_position round robin: SFZ plays them together, this engine plays one of them per note (round robin)`);

      // the envelope: per value the most common one of the regions that name it
      const huelle: Huelle = {};
      for (const [sfzName, feld, aus] of [['ampeg_attack', 'attack', 'attack_ms'], ['ampeg_decay', 'decay', 'decay_ms'], ['ampeg_sustain', 'sustain', 'sustain'], ['ampeg_release', 'release', 'release_ms']] as const) {
        const werte = behalten.map((r) => r.huelle[feld]).filter((x): x is number => x !== undefined);
        if (werte.length === 0) continue;
        const zaehl = new Map<number, number>();
        for (const w of werte) zaehl.set(w, (zaehl.get(w) ?? 0) + 1);
        const [best] = [...zaehl.entries()].sort((x, y) => y[1] - x[1])[0];
        if (zaehl.size > 1 || werte.length < behalten.length) hinweise.push(`${sfzName} is not the same in all regions (${[...zaehl.keys()].join(', ')}${werte.length < behalten.length ? ', and absent in some' : ''}): the most common value, ${best}${feld === 'sustain' ? ' %' : ' s'}, sets the ${feld === 'sustain' ? 'Sustain' : feld === 'attack' ? 'Attack' : feld === 'decay' ? 'Decay' : 'Release'} knob for all zones`);
        huelle[aus] = feld === 'sustain' ? r6(Math.max(0, Math.min(1, best / 100))) : Math.round(best * 1000 * 1000) / 1000;
      }
      // cross-fades: the caller's values win; otherwise the ones the file carries (the most common value of the regions that name it)
      let blenden: Blenden | undefined = blendenAn(a.blenden) ? a.blenden : undefined;
      if (!blenden) {
        const aus: Record<string, number> = {};
        for (const k of ['taste_blende', 'vel_blende', 'frei_halte'] as const) {
          const zaehl = new Map<number, number>();
          for (const r of behalten) { const w = r.blenden[k]; if (w !== undefined) zaehl.set(w, (zaehl.get(w) ?? 0) + 1); }
          if (zaehl.size > 0) aus[k] = [...zaehl.entries()].sort((x, y) => y[1] - x[1])[0][0];
        }
        if (Object.keys(aus).length > 0) {
          try { const b = pruefeBlenden(aus); if (blendenAn(b)) blenden = b; } catch { hinweise.push('the cross-fade values of the file (cypherdj_*) are outside their range: not used'); }
        }
      }
      const i: Instrument = { schema: 1, id, name, quelle: { wurzel: a.wurzel, ordner: rel(sfzOrdner) }, erstellt: new Date().toISOString(), frames, zonen, sfz: rel(sfzPfad),
        ...(Object.keys(huelle).length > 0 ? { huelle } : {}), ...(blenden ? { blenden } : {}) };
      einsFile(f.graph, json(instrumentGraph(i)));
      einsFile(f.panel, json(instrumentPanel(i)));
      fs.renameSync(tmp, f.pack);
      einsFile(f.eintrag, json(i));
      aufraeumen.length = 0;
      const e = ergebnis();
      return { instrument: i, ignoriert: e.ignoriert, uebersprungen: e.uebersprungen, hinweise };
    } catch (e) {
      for (const p of aufraeumen) { try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* the original error is the one to report */ } }
      try { fs.rmdirSync(speicher(o)); } catch { /* not empty or not there */ }
      throw e;
    }
  });
}

/** How many regions overlap another one of the same kind in key and velocity range without both being marked as takes of one cell (same ranges and a seq_position). */
function ueberlappende(rs: SfzRegion[]): number {
  const gleich = (p: SfzRegion, q: SfzRegion): boolean => p.lokey === q.lokey && p.hikey === q.hikey && p.lovel === q.lovel && p.hivel === q.hivel;
  const betroffen = new Set<number>();
  for (let x = 0; x < rs.length; x++) {
    for (let y = x + 1; y < rs.length; y++) {
      const p = rs[x], q = rs[y];
      if (p.art !== q.art || p.hikey < q.lokey || q.hikey < p.lokey || p.hivel < q.lovel || q.hivel < p.lovel) continue;
      if (gleich(p, q) && p.seqPosition !== null && q.seqPosition !== null) continue;
      betroffen.add(x); betroffen.add(y);
    }
  }
  return betroffen.size;
}

// ---- export ----

const DATEINAME_UNGUELTIG = /[\\/:*?"<>|\u0000-\u001f]/g;
const sicherName = (n: string): string => { const s = n.replace(DATEINAME_UNGUELTIG, '_').trim().replace(/^\.+/, '_').slice(0, 80).trim(); return s === '' ? 'instrument' : s; };

/** A float32 stereo 48 kHz WAV header (with the `fact` chunk the format asks for) for `frames` frames. */
function wavKopf(frames: number): Buffer {
  const daten = frames * 8, b = Buffer.alloc(56);   // RIFF 12, fmt 24, fact 12, data header 8
  b.write('RIFF', 0, 'latin1'); b.writeUInt32LE(48 + daten, 4); b.write('WAVE', 8, 'latin1');
  b.write('fmt ', 12, 'latin1'); b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 8, 28); b.writeUInt16LE(8, 32); b.writeUInt16LE(32, 34);
  b.write('fact', 36, 'latin1'); b.writeUInt32LE(4, 40); b.writeUInt32LE(frames, 44);
  b.write('data', 48, 'latin1'); b.writeUInt32LE(daten, 52);
  return b;
}

export type SfzExport = { sfz: string; samples: number; regionen: number; bytes: number };

/** Writes the instrument `id` as `<ordner>/<name>.sfz` with WAV files in `<ordner>/Samples/` (float32 stereo 48 kHz, every zone exactly as it sits in the pack, so
 *  importing the .sfz gives the same zones back). `ordner` is a path inside the sample root `wurzel`, created when it is missing; an existing .sfz of that name or
 *  existing files in `Samples` are never overwritten (409 `ziel_vorhanden`). 404 `instrument_unbekannt`, `quelle_unbekannt`; 400 `argument_ungueltig`. */
export async function exportiereSfz(a: { id: string; wurzel: string; ordner?: string }, o: Ordner = {}): Promise<SfzExport> {
  const i = liesInstrument(a.id, o);
  if (!i) throw new SchnittFehler(404, 'instrument_unbekannt', `instrument ${String(a.id)} does not exist`);
  if (a.ordner !== undefined && typeof a.ordner !== 'string') throw arg('ordner: a path inside the root expected');
  const teile = (a.ordner ?? '').split(/[\\/]/).filter((s) => s !== '' && s !== '.');
  if (teile.includes('..') || path.isAbsolute(a.ordner ?? '') || (a.ordner ?? '').includes('\0')) throw arg(`ordner: ${a.ordner} is not a path inside the root`);
  const wurzel = wurzelEcht(a.wurzel, o);
  const ziel = path.join(wurzel, ...teile);
  // the nearest folder that exists must be inside the real root (a link out of it is refused)
  let nah = ziel;
  while (!fs.existsSync(nah)) nah = path.dirname(nah);
  if (!drin(wurzel, fs.realpathSync(nah))) throw new SchnittFehler(404, 'quelle_unbekannt', `the path ${a.ordner} leaves the root`);
  const sfzName = `${sicherName(i.name)}.sfz`;
  const samplesOrdner = path.join(ziel, 'Samples');
  if (fs.existsSync(path.join(ziel, sfzName))) throw new SchnittFehler(409, 'ziel_vorhanden', `${[...teile, sfzName].join('/')} exists already; export to another folder`);
  try { if (fs.readdirSync(samplesOrdner).length > 0) throw new SchnittFehler(409, 'ziel_vorhanden', `${[...teile, 'Samples'].join('/')} is not empty; export to another folder`); } catch (e) { if (e instanceof SchnittFehler) throw e; }
  const packPfad = dateienVon(i.id, o).pack;
  const dateiVon = new Map<string, string>();
  const angelegt: string[] = [];
  const neuerOrdner = !fs.existsSync(ziel);
  let bytes = 0;
  try {
    fs.mkdirSync(samplesOrdner, { recursive: true });
    if (!drin(wurzel, fs.realpathSync(samplesOrdner))) throw new SchnittFehler(404, 'quelle_unbekannt', `the path ${a.ordner} leaves the root`);
    const pack = await fsp.open(packPfad, 'r');
    try {
      const sfzZonen: SfzZone[] = [];
      for (const [k, z] of i.zonen.entries()) {
        const schluessel = `${z.a}-${z.b}`;
        let datei = dateiVon.get(schluessel);
        if (datei === undefined) {
          datei = `${String(k + 1).padStart(3, '0')}-k${z.lo}-${z.hi}-v${z.vlo}-${z.vhi}${z.rr !== undefined ? `-rr${z.rr}` : ''}${z.art === 'release' ? '-rel' : ''}.wav`;
          dateiVon.set(schluessel, datei);
          const out = path.join(samplesOrdner, datei);
          angelegt.push(out);
          const w = await fsp.open(out, 'wx');
          try {
            const kopf = wavKopf(z.b - z.a);
            await w.write(kopf, 0, kopf.length, 0);
            let pos = z.a * 8, schreib = kopf.length;
            const ende = z.b * 8, puffer = Buffer.alloc(8 << 20);
            while (pos < ende) {
              const n = Math.min(puffer.length, ende - pos);
              const g = await pack.read(puffer, 0, n, pos);
              if (g.bytesRead !== n) throw new SchnittFehler(500, 'intern', `the pack of ${i.id} is shorter than its zones`);
              await w.write(puffer, 0, n, schreib);
              pos += n; schreib += n;
            }
            bytes += schreib;
          } finally { await w.close(); }
        }
        sfzZonen.push({ sample: `Samples/${datei}`, lo: z.lo, hi: z.hi, vlo: z.vlo, vhi: z.vhi, grund: z.grund, gain_db: z.gain_db, pan: z.pan, laenge: z.b - z.a,
          ...(z.loop ? { loop: [z.loop[0] - z.a, z.loop[1] - z.a] as [number, number] } : {}), ...(z.lage !== undefined ? { lage: z.lage } : {}), ...(z.art === 'release' ? { art: 'release' as const } : {}) });
      }
      const text = schreibeSfz(sfzZonen, { name: i.name, ...(i.huelle ? { huelle: i.huelle } : {}), ...(blendenAn(i.blenden) ? { blenden: i.blenden } : {}) });
      const sfzPfad = path.join(ziel, sfzName);
      angelegt.push(sfzPfad);
      await fsp.writeFile(sfzPfad, text, { flag: 'wx' });
      bytes += Buffer.byteLength(text);
    } finally { await pack.close(); }
    return { sfz: [...teile, sfzName].join('/'), samples: dateiVon.size, regionen: i.zonen.length, bytes };
  } catch (e) {
    for (const p of angelegt) { try { fs.rmSync(p, { force: true }); } catch { /* the original error is the one to report */ } }
    try { fs.rmdirSync(samplesOrdner); if (neuerOrdner) fs.rmSync(ziel, { recursive: false, force: true }); } catch { /* not empty or not there */ }
    throw e;
  }
}

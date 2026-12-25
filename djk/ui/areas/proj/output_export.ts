// The export family of the output area (POST /proj/export, /proj/export_midi, /proj/export_spuren, /proj/export_zeige): the file export of the workbench,
// the real-time export and the delivery files. Split from output.ts; the methods of class Ausgabe delegate here (`ag` is the instance).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { json } from '../../http/transport.ts';
import { ImportFehler, erlaubteWurzeln, istOrdner, loeseAuf } from '../../importe.ts';
import { instanz, mitFluechtig, renderProgramm } from '../../paths.ts';
import { alleInserts, wirtSlots, type Freeze, type Projekt } from '../../project/model.ts';
import { brauchtFreeze } from '../../project/freeze.ts';
import { reglerAusProjekt, rendere, schluesselPlan, schluesselReturns, type Abgriff, type RenderAntwort } from '../../project/render.ts';
import { leseZiel, messeLautheit, type LautheitZiel } from '../../project/loudness.ts';
import { STILLE_DB } from './loudness_kurve.ts';
import { kernToml } from './config.ts';
import { AbgabeFehler, abgabeName, abgabeTags, kopiereCover, legeAb, leseAbgaben, leseCover, wandle, type Abgabe, type Cover } from '../../project/abgabe.ts';
import { schreibeWavAusF32Stueckweise } from '../../project/recording.ts';
import { haltePlayback } from '../../project/playback.ts';
import { schreibeSmf, smfTempi, bendGeklemmt, SMF_BEND_MAX } from '../../project/smf.ts';
import { dauerMs as kartenDauerMs, hatKarte, renderBpm } from '../../project/tempo_rechnung.ts';
import { dauerSek } from '../../public/production/tempo_map.js';
import { geraetFx } from '../../devices_parameter.ts';
import { klingendesProjekt } from '../../project/jam_state.ts';
import { ausgelasseneSpuren, midiTeile, kanalGeteilt, sicherName, zweistellig as zwei2 } from '../../project/export_midi.ts';
import { spawn } from 'node:child_process';
import {
  type AbgabeErgebnis, ECHTZEIT_ZUGABE_MS, EXPORT_AUSKLANG_MAX, EXPORT_MAX_BEATS, type ExportAntwort, type ExportMidiAntwort, type
  ExportSpurenAntwort, belegteSpuren, brauchtEchtzeit, exportOrdnerZiel, exportSicht, exportZiel, fehl, hatDjSchluessel, hatLane, mutedThroughGroup,
  ohneHardware, pruefeAntwortZiel, reglerEinzeln, reglerReturn, returnGespeist, spitzeDbVonF32,
} from './output_controls.ts';
import type { Ausgabe } from './output.ts';

// `ordner` of an export: the folder the files are written to instead of <project>/export. Absent or null is null (the project folder, the tidy hook
// runs). It is resolved with the rule of the import's folder picker (the home folder and the mounts, nothing hidden) and must be writable; every
// refusal comes here, before anything is frozen or rendered.
function zielOrdner(ag: Ausgabe, d: Record<string, unknown>): string | null {
  if (d.ordner === undefined || d.ordner === null) return null;
  let real: string;
  try { real = loeseAuf(d.ordner, (ag.opt.erlaubt ?? erlaubteWurzeln)()); } catch (e) {
    if (!(e instanceof ImportFehler)) throw e;
    if (e.grund === 'pfad_fehlt') return fehl('pfad_fehlt', 'ordner: there is no such folder');
    if (e.grund === 'pfad_ausserhalb') return fehl('pfad_ausserhalb', 'ordner: the folder is outside your home folder and the mounted drives, or hidden');
    if (e.grund === 'pfad_nicht_lesbar') return fehl('pfad_nicht_lesbar', 'ordner: the folder cannot be read');
    return fehl('argument_ungueltig', 'ordner: an absolute path of a folder is required');
  }
  if (!istOrdner(real)) return fehl('argument_ungueltig', 'ordner: the path is not a folder');
  // the export folder of the open project is the default, not a choice (the tidy rule applies); the rest of the projects folder is refused
  const o = ag.offen(), echt = (x: string): string | null => { try { return fs.realpathSync(x); } catch { return null; } };
  if (real === echt(path.join(o.ordner, 'export'))) return null;
  const projekte = echt(path.dirname(o.ordner));
  if (projekte !== null && (real === projekte || real.startsWith(projekte.endsWith(path.sep) ? projekte : projekte + path.sep))) {
    return fehl('argument_ungueltig', 'ordner: a folder inside the projects folder cannot be chosen; leave it out to export into the project');
  }
  try { fs.accessSync(real, fs.constants.W_OK | fs.constants.X_OK); } catch { return fehl('ordner_nicht_schreibbar', 'ordner: the folder is not writable'); }
  return real;
}

export async function exportiere(ag: Ausgabe, d: Record<string, unknown>): Promise<ExportAntwort> {
  await ag.warteNachEigenemFreeze();                                 // 1.9 T12
  // ausklang_beats: optional tail, the render range is extended at its end by this many beats so a reverb or delay tail is not cut at the range end
  if (d.ausklang_beats !== undefined
    && (typeof d.ausklang_beats !== 'number' || !Number.isFinite(d.ausklang_beats) || d.ausklang_beats < 0 || d.ausklang_beats > EXPORT_AUSKLANG_MAX)) {
    fehl('argument_ungueltig', `ausklang_beats: a number from 0 to ${EXPORT_AUSKLANG_MAX} is required`);
  }
  const ausklang = (d.ausklang_beats as number | undefined) ?? 0;
  if (d.abgriff !== undefined && d.abgriff !== 'produktion' && d.abgriff !== 'set') fehl('argument_ungueltig', 'abgriff: production or set expected');
  // delivery files (project/abgabe.ts): refused here, before anything is frozen or rendered
  let abgaben: Abgabe[] | undefined;
  if (d.abgabe !== undefined) {
    try { abgaben = leseAbgaben(d.abgabe); } catch (e) {
      if (e instanceof AbgabeFehler) fehl('argument_ungueltig', 'abgabe: not a valid list of delivery formats', e.message);
      throw e;
    }
  }
  // ohne_meta: only true; it keeps the release tags of the project out of the delivery files
  if (d.ohne_meta !== undefined && d.ohne_meta !== true) fehl('argument_ungueltig', 'ohne_meta: true expected (leave it out to write the tags)');
  const ohneMeta = d.ohne_meta === true;
  ohneHardware(ag.offen().projekt);   // its sound comes from an input, no render has it
  // cover: the image embedded into flac, mp3, aac, ogg and opus deliveries and copied next to the master; the request field wins over the project's
  // abgabe_meta.cover, which ohne_meta leaves out. Checked here, before anything is frozen or rendered (a vanished project cover refuses the export)
  let cover: Cover | undefined;
  const coverQuelle = d.cover !== undefined ? d.cover : ohneMeta ? undefined : ag.offen().projekt.abgabe_meta?.cover;
  if (coverQuelle !== undefined) {
    try { cover = leseCover(coverQuelle, d.cover !== undefined ? 'cover' : 'abgabe_meta.cover'); } catch (e) {
      if (e instanceof AbgabeFehler) fehl('argument_ungueltig', 'cover: not a readable PNG or JPEG file', e.message);
      throw e;
    }
  }
  const gewaehlt = zielOrdner(ag, d);                                 // null: <project>/export as before
  // loudness target (project/loudness.ts): a check of the master and of every delivery, refused here when malformed
  let lautZiel: LautheitZiel | undefined;
  if (d.ziel !== undefined) {
    try { lautZiel = leseZiel(d.ziel); } catch (e) { fehl('argument_ungueltig', 'ziel: not a valid loudness target', (e as Error).message); }
  }
  // note edits (B4): the renders of the open project are the playback. Wait for them first (60 s), so the range, the transport and the audio files
  // below are read after the wait; a render that does not come refuses the export rather than writing the source sound
  await ag.wartePaNoten();
  const felder = ['von_beat', 'bis_beat', 'abgriff', 'ausklang_beats', 'abgabe', 'ziel', 'ohne_meta', 'ordner', 'cover'];
  const { von, bis: bisOhne } = ag.pruefeBereich({ ...d, ausklang_beats: undefined }, felder);
  const bis = bisOhne + ausklang;
  if (bis - von > EXPORT_MAX_BEATS) {
    fehl('export_bereich', `beat ${von} to ${bis} (with the tail of ${ausklang} beats): the export is 1 to ${EXPORT_MAX_BEATS} beats long`);
  }
  // 1.10: Vorgabe des Servers ist der Produktions-Abgriff (der Render selbst nimmt ohne Angabe den Ring, P11)
  const abgriff: Abgriff = d.abgriff === 'set' ? 'set' : 'produktion';
  ag.belege({ art: 'export' });
  try {
    if (brauchtEchtzeit(ag.offen().projekt)) {
      if (d.abgriff === 'set') fehl('argument_ungueltig', 'abgriff: the real-time export captures the production master only');
      const lebend = ag.offen().projekt;                              // the tags read the project as it is at the start of the capture
      const echtzeit = await exportiereEchtzeit(ag, von, bis, gewaehlt);
      // after the real-time path has returned: it held the loading lock until its finally, and a conversion must not hold it
      if (abgaben) echtzeit.abgaben = await schreibeAbgaben(ag, echtzeit.datei, abgaben, ohneMeta ? () => ({}) : (a) => abgabeTags(lebend, a.format), cover);
      if (cover) { Object.assign(echtzeit, await coverKopie(ag, cover, echtzeit.datei)); }
      if (lautZiel) pruefeAntwortZiel(echtzeit, lautZiel);
      // as the offline path: after the deliveries and the target check
      ag.ctx.log({ typ: 'proj_export', slug: ag.offen().slug, von_beat: von, bis_beat: bis, ...echtzeit });
      nachExportLauf(ag, echtzeit.datei, gewaehlt !== null);     // a chosen folder is not tidied, the collector is told as always
      return echtzeit;
    }
    const { jetzt, p, w } = await ag.friereEinUndSchreibe('export');
    const ordner = gewaehlt ?? path.join(jetzt.ordner, 'export');
    let r: RenderAntwort, ziel: string;
    try {
      if (!gewaehlt) fs.mkdirSync(ordner, { recursive: true });         // a chosen folder is never created, a vanished one is a refusal
      ziel = exportZiel(ordner, jetzt.slug, (ag.opt.jetzt ?? (() => new Date()))());
      if (gewaehlt && !istOrdner(gewaehlt)) fehl('pfad_fehlt', 'ordner: the folder is gone');
      // the controls file is a helper of the render, never renamed into place: in the project's export folder or the temp folder, not in a chosen folder
      const teil = `${ziel}.${process.pid}.teil`, regler = path.join(gewaehlt ? os.tmpdir() : ordner, `.regler-${process.pid}.json`);
      const dauerMs = kartenDauerMs(p, von, bis);             // the map's duration; without a map the old expression
      try {                                                             // R4: auch eine halb geschriebene Regler-Datei geht im finally weg
        fs.writeFileSync(regler, JSON.stringify(reglerAusProjekt(p))); // Spec 6.20: immer als Datei mit
        ag.renderAbbruch = new AbortController();
        if (ag.geschlossen) ag.renderAbbruch.abort();               // RR3: schliesse() kam während des Freeze, kein Render mehr
        r = await rendere({ programm: (ag.opt.render ?? (() => [renderProgramm()]))(), nr: w.nr, von_beat: von, bis_beat: bis, bpm: renderBpm(p, von),
          aus: teil, arbeitsordner: ag.zugang.arbeitsordner(), spurRegler: regler, instanz: (ag.opt.instanz ?? instanz)(),
          zeitlimitMs: Math.ceil(4 * dauerMs) + 60_000, abbruch: ag.renderAbbruch.signal, abgriff });
        await legeAb(teil, ziel);                                    // nie ersetzen (Spec 6.25): Link oder Kopie schlagen fehl, wenn es ziel gibt
        ag.datei = ziel;
      } finally {
        ag.renderAbbruch = null;
        fs.rmSync(teil, { force: true });
        fs.rmSync(regler, { force: true });
      }
    } finally {
      fs.rmSync(w.datei, { force: true });                             // die Export-Wiedergabe verdrängt sonst die geladene (BEHALTE 5)
    }
    const lautheit = await messeLautheit(ziel, ag.opt.ffmpeg, undefined, { abbruch: ag.zu.signal });
    const antwort: ExportAntwort = { datei: ziel, frames: r.frames, spitze_db: r.spitze_db, regler_quelle: r.regler_quelle, abgriff,
      ueber_decke: r.ueber_decke ?? false, limiter_db_max: r.limiter_db_max ?? 0,
      ...(r.pm_limiter_stufen === undefined ? {} : { pm_limiter_stufen: r.pm_limiter_stufen, pm_limiter_db_max: r.pm_limiter_db_max,
        pm_limiter_db_p95: r.pm_limiter_db_p95 }),
      ...(hatDjSchluessel(p) ? { dj_schluessel: true as const } : {}), ...mitFluechtig(ziel), ...lautheit };
    if (abgaben) antwort.abgaben = await schreibeAbgaben(ag, ziel, abgaben, ohneMeta ? () => ({}) : (a) => abgabeTags(p, a.format), cover);
    if (cover) { Object.assign(antwort, await coverKopie(ag, cover, ziel)); }
    if (lautZiel) pruefeAntwortZiel(antwort, lautZiel);
    ag.ctx.log({ typ: 'proj_export', slug: jetzt.slug, nr: w.nr, von_beat: von, bis_beat: bis, ...antwort });
    nachExportLauf(ag, ziel, gewaehlt !== null);
    return antwort;
  } catch (e) { throw ag.nachFehler(e); } finally { ag.gib(); }
}

// The cover copy next to the master is a nicety: when it fails after the render (disk full, cover deleted meanwhile) the export still succeeded, so the
// failure is logged and the answer says it as `cover_fehler` instead of `cover`, so the page and the agent see it, not only the journal.
async function coverKopie(ag: Ausgabe, cover: Cover, master: string): Promise<{ cover: string } | { cover_fehler: string }> {
  try { return { cover: await kopiereCover(cover, master) }; } catch (e) {
    ag.ctx.log({ typ: 'export_cover_fehler', datei: master, fehler: (e as Error).message });
    return { cover_fehler: (e as Error).message };
  }
}

// Delivery files of an export: one conversion per entry, serially, each measured on its own file. A failed delivery does not fail the export (its entry
// has datei null and fehler). schliesse() aborts the running conversion; the entry that ran and every later one then say the server is shutting down.
// `tags` gives the metadata of an entry; `cover` is embedded where the format has a place for it (a wav takes none).
async function schreibeAbgaben(ag: Ausgabe, master: string, abgaben: Abgabe[], tags: (a: Abgabe) => Record<string, string>,
  cover?: Cover): Promise<AbgabeErgebnis[]> {
  const ac = ag.abgabeAbbruch = new AbortController();
  if (ag.geschlossen) ac.abort();                                    // schliesse() came before this point
  const aus: AbgabeErgebnis[] = [];
  const nichts = (a: Abgabe, fehler: string): AbgabeErgebnis => ({ ...a, datei: null, fehler, lufs_i: null, lra: null, true_peak_dbtp: null });
  try {
    for (const a of abgaben) {
      if (ac.signal.aborted) { aus.push(nichts(a, 'the server is shutting down')); continue; }
      try {
        const ziel = abgabeName(master, a);
        await wandle({ quelle: master, ziel, abgabe: a, tags: tags(a), cover, ffmpeg: ag.opt.ffmpeg, abbruch: ac.signal });
        aus.push({ ...a, datei: ziel, ...(await messeLautheit(ziel, ag.opt.ffmpeg, undefined, { abbruch: ac.signal })) });
      } catch (e) {
        aus.push(nichts(a, ac.signal.aborted ? 'the server is shutting down' : (e as Error)?.message ?? String(e)));
      }
    }
  } finally { ag.abgabeAbbruch = null; }
  return aus;
}

// A5: the hook of the page (keep three exports, collect the sources) runs once per finished export; what it throws is logged and ignored
function nachExportLauf(ag: Ausgabe, datei?: string, gewaehlt = false): void {
  ag.ctx.verteile({ a: 'proj', f: { export: true } });   // THIS PROJECT lists the exports: read it again (no project change)
  if (!ag.opt.nachExport) return;
  try {
    const o = ag.offen();
    ag.opt.nachExport({ slug: o.slug, ordner: o.ordner, ...(gewaehlt ? { ohneAufraeumen: true } : datei ? { datei: path.basename(datei) } : {}) });
  }
  catch (e) { ag.ctx.log({ typ: 'nach_export_fehler', fehler: (e as Error)?.message ?? String(e) }); }
}

// plan 1.11 task 13: the real-time path of the export. Host stages cannot be rendered offline, so the core plays the project once in real time and
// writes the production master (post point, aligned like the tap) to a raw file: /k/arr/export_lauf. The hosts are checked first (all `bereit`, each
// healthy for 1.1 s: the core's dry hold-off after a health rise is not counted in `ungesund`), the project is loaded as its own export view (host
// tracks unfrozen and live), and the live view is loaded again in every outcome. Any unhealthy block or gap removes the file.
async function exportiereEchtzeit(ag: Ausgabe, von: number, bis: number, gewaehlt: string | null = null): Promise<ExportAntwort> {
  const z = ag.zugang;
  const o0 = ag.offen(), p0 = o0.projekt;
  await z.hostZustandSichern?.('export');                              // plan 1.11 D8: the plugin states of this project are on disk
  const hostIds = new Set(alleInserts(p0).filter((x) => x.insert.art === 'host' && x.insert.an).map((x) => x.insert.id));
  await pruefeHostBereit(ag, p0, hostIds);
  ag.pruefeWirt([...new Set(p0.spuren.filter(brauchtFreeze).flatMap(wirtSlots))].sort());
  const spiegel = await z.wirtSpiegel?.();
  if (spiegel && spiegel.length > 0) fehl('wirt_spiegel_fehler', `the Surge host did not take the parameter map (${spiegel.join('; ')})`);
  const frei = z.sperreLaden();                                        // nothing else loads a playback while the core plays the export view
  let sicht: { nr: number; datei: string } | null = null, roh: string | null = null;
  try {
    await z.beendeVorhoeren();                                         // the export needs the main playback loaded, as the freeze does
    await z.tempoAnMaster(von);                                          // the core captures on the master clock: master = project tempo, or deck_laeuft
    const o = ag.offen();
    const q = structuredClone(o.projekt);                              // exportSicht without its filter: unfrozen host tracks play live
    sicht = await (z.ladeEchtzeitSicht ?? (() => fehl('kein_kernstand', 'no real-time export without the session')))(q);
    const dauerS = hatKarte(q) ? dauerSek(q.tempo_karte, q.tempo_bpm, von, bis) : (bis - von) * 60 / q.tempo_bpm;
    z.ausgabeLauf({ art: 'export', echtzeit: true, start_ms: Date.now(), dauer_s: dauerS });
    // /k/arr/export_lauf carries the path as an OSC string (47 bytes at most, §1.4): the work folder (~/.cache/cypherdj[-<i>]/arr) is too long for it
    // (found on the real core), so the raw capture goes to a short folder of its own
    roh = path.join(os.tmpdir(), `cdj-${process.pid}`, `export-${z.naechsteNummer()}.f32`);
    fs.mkdirSync(path.dirname(roh), { recursive: true });
    if (Buffer.byteLength(roh) > 47) fehl('render_fehler', `the raw capture path is longer than the 47 bytes an OSC string holds: ${roh}`);
    const e = await exportLauf(ag, roh, von, bis, Math.ceil(dauerS * 1000) + ECHTZEIT_ZUGABE_MS + (ag.opt.zugabeMs ?? 0));
    await liveNeu(ag, sicht);                                         // the live view is back before anything else is decided
    sicht = null;
    if (e.ungesund > 0) fehl('export_host_ausfall', `a plugin host was not healthy in ${e.ungesund} blocks of the run; nothing was exported`);
    if (e.luecken > 0) fehl('export_luecke', `${e.luecken} audio blocks were lost during the run; nothing was exported`);
    if (e.grund) fehl('export_luecke', `the core stopped the real-time export (${e.grund}); nothing was exported`);
    if (!fs.existsSync(roh) || fs.statSync(roh).size !== e.frames * 8) {
      fehl('render_fehler', 'the raw capture of the real-time export is missing or has the wrong size');
    }
    const jetzt = ag.offen();
    const ordner = gewaehlt ?? path.join(jetzt.ordner, 'export');
    if (!gewaehlt) fs.mkdirSync(ordner, { recursive: true });
    const ziel = exportZiel(ordner, jetzt.slug, (ag.opt.jetzt ?? (() => new Date()))());
    if (gewaehlt && !istOrdner(gewaehlt)) fehl('pfad_fehlt', 'ordner: the folder is gone');
    const spitze = await spitzeDbVonF32(roh);
    const wav = await schreibeWavAusF32Stueckweise(roh, ziel, !gewaehlt);
    ag.datei = ziel;
    const lautheit = await messeLautheit(ziel, ag.opt.ffmpeg, undefined, { abbruch: ag.zu.signal });
    // the real-time path has no set limiter in it: the ceiling check is the offline rule on the measured peak,
    // and the limiter reduction is not known
    const antwort: ExportAntwort = { datei: ziel, frames: wav.frames, spitze_db: spitze, regler_quelle: 'kern', abgriff: 'produktion',
      ueber_decke: ueberDecke(spitze, (ag.opt.limiterDbtp ?? limiterDbtpVonKonfig)()),
      ...(hatDjSchluessel(p0) ? { dj_schluessel: true as const } : {}), echtzeit: true, dauer_s: dauerS, ...mitFluechtig(ziel), ...lautheit };
    return antwort;
  } finally {
    if (sicht) await liveNeu(ag, sicht);
    if (roh) { fs.rmSync(roh, { force: true }); try { fs.rmdirSync(path.dirname(roh)); } catch { /* not empty or gone */ } }
    frei();
  }
}

/** The offline rule (render.cpp): the float peak is strictly greater than float(10^(dbtp/20)). `spitzeDb` came from a float peak, so the round trip
 *  through float gives that peak back and the comparison is the same as in the core, also for a peak exactly on the ceiling. */
export function ueberDecke(spitzeDb: number, deckeDbtp: number): boolean {
  return Math.fround(10 ** (spitzeDb / 20)) > Math.fround(10 ** (deckeDbtp / 20));
}

// the limiter ceiling of the instance (kern.toml `limiter_dbtp`, the value the offline render compares the peak with); the core's default -1.0 without the line
function limiterDbtpVonKonfig(): number {
  try {
    const m = /^[ \t]*limiter_dbtp[ \t]*=[ \t]*(-?[0-9.]+)[ \t]*(#.*)?$/m.exec(fs.readFileSync(kernToml(instanz()), 'utf8'));
    if (m && Number.isFinite(Number(m[1]))) return Number(m[1]);
  } catch { /* no file: the default */ }
  return -1.0;
}

// a host stage that was just set is still `startet` (about 12 s on the acceptance run): wait for it,
// at most `hostWarteMs` (20 s), and not past the stop of the server
async function warteAufStartendeHosts(ag: Ausgabe, p: Projekt, ids: ReadonlySet<string>): Promise<void> {
  const bis = Date.now() + (ag.opt.hostWarteMs ?? 20_000);
  const startet = (): boolean => {
    const lage = ag.zugang.hostLage?.() ?? [];
    return alleInserts(p).some((x) => ids.has(x.insert.id) && lage.find((y) => y.insert_id === x.insert.id)?.status === 'startet');
  };
  while (startet() && Date.now() < bis && !ag.geschlossen && !ag.zu.signal.aborted) await new Promise((ok) => setTimeout(ok, 100));
}

// every host stage that is on must be `bereit` (host_fehlt names the strip), then every one of them must have been healthy for `gesundMs`
async function pruefeHostBereit(ag: Ausgabe, p: Projekt, ids: ReadonlySet<string>): Promise<void> {
  const z = ag.zugang;
  const gesundMs = ag.opt.gesundMs ?? 1100;
  await warteAufStartendeHosts(ag, p, ids);
  const pruefe = (): void => {
    const lage = z.hostLage?.() ?? [];
    for (const x of alleInserts(p)) {
      if (!ids.has(x.insert.id)) continue;
      const l = lage.find((y) => y.insert_id === x.insert.id);
      if (l?.status !== 'bereit') {
        const wie = l ? `not ready (${l.status}${l.grund ? `: ${l.grund}` : ''})` : 'not running';
        fehl('host_fehlt', `the plugin host of ${x.insert.plugin?.name ?? x.insert.id} on ${x.strangId} is ${wie}`);
      }
    }
  };
  pruefe();
  const bis = Date.now() + gesundMs + 5000;
  while ((z.hostGesundAlterMs?.(ids) ?? Infinity) < gesundMs) {
    if (Date.now() > bis) fehl('host_fehlt', 'a plugin host did not stay healthy long enough for the real-time export');
    await new Promise((ok) => setTimeout(ok, 25));
    pruefe();
  }
}

// the live view again after the real-time run; a refusal is logged (the page shows the old state until the next load), never thrown over the result
async function liveNeu(ag: Ausgabe, sicht: { nr: number; datei: string }): Promise<void> {
  try { await ag.zugang.ladeLiveNeu?.(); } catch (e) { ag.ctx.log({ typ: 'proj_export_live_fehler', fehler: (e as Error).message }); }
  fs.rmSync(sicht.datei, { force: true });                             // the export view pushes out the loaded playback otherwise (BEHALTE 5)
}

// /k/arr/export_lauf: sends, waits for /e/export_lauf with the deadline and silence handling of the freeze
async function exportLauf(ag: Ausgabe, roh: string, von: number, bis: number, fristMs: number):
  Promise<{ frames: number; luecken: number; ungesund: number; grund: string }> {
  const ende = ag.warteAuf('export', fristMs);                       // before sending: /e/export_lauf must not slip past
  let id = -1;
  try {
    id = ag.ctx.sende('/k/arr/export_lauf', { quelle: ag.ctx.quelle(), pfad: roh, von_beat: von, bis_beat: bis });
    // 4 s: the default 400 ms reported a loaded core as not answering; the stop of the server (schliesse) ends this wait at once (as for the freeze)
    const q = await ag.bisSchluss(ag.ctx.warteQuittung(id, undefined, false, 4000));
    if (q === 'geschlossen') fehl('export_luecke', 'the server is shutting down; the export was abandoned');
    if (q === null) fehl('kein_kernstand', 'no answer from the core to /k/arr/export_lauf');
    if (q.status === 6 || q.status === 7) exportAbgelehnt(ag, q.grund);
    const e = await ende.versprechen;
    if (e.art === 'neustart') fehl('export_luecke', 'the core restarted during the export; nothing was exported');
    if (e.art === 'geschlossen') fehl('export_luecke', 'the server is shutting down; the export was abandoned');
    if (e.art === 'stille') fehl('export_luecke', `no message from the core for ${ag.opt.stilleMs ?? 2000} ms (core lost?); nothing was exported`);
    if (e.art === 'frist') fehl('export_luecke', `no /e/export_lauf within ${fristMs} ms; nothing was exported`);
    if (e.art !== 'e_export') return fehl('render_fehler', 'unexpected end of the real-time export');
    return e;
  } finally { ende.weg(); }
}

// the refusal (/q 6) or abort (/q 7) reasons of /k/arr/export_lauf: zu_gross, belegt, schreiber_ueberlauf, nicht_geladen, tempo_rampe, ausserhalb_bereich
function exportAbgelehnt(ag: Ausgabe, grund: string): never {
  if (grund === 'ki_gestoppt' || grund === 'ki_stopp') return fehl('ki_gestoppt', 'Stop Cypher is set');
  if (grund === 'nicht_geladen') return fehl('nicht_geladen', 'the core has not loaded the export view');
  if (grund === 'belegt' || grund === 'ueberlappung') return fehl('beschaeftigt', 'the core is recording, freezing, tapping or exporting; try again later');
  if (grund === 'tempo_rampe') {
    return fehl('beschaeftigt', hatKarte(ag.offen().projekt)
      ? 'a live tempo ramp is open (not the map of the project); let it end or stop it, then export again'
      : 'the core is still ramping the tempo; the export waits until the ramp is done');
  }
  if (grund === 'zu_gross') return fehl('zu_gross', 'the core accepts at most 3600 seconds for a real-time export');
  if (grund === 'ausserhalb_bereich') return fehl('export_bereich', 'the core refused the export range');
  if (grund === 'schreiber_ueberlauf') return fehl('export_luecke', 'the disk writer fell behind and the file was removed; nothing was exported');
  return fehl('render_fehler', `the core refused the real-time export (${grund || 'no reason given'}); nothing was exported`);
}

// File export of the workbench, MIDI (POST /proj/export_midi): nothing is rendered, so no transport check and no lock. The range follows the same rules
// as the other exports (the project loop or the whole song by default). One folder, `<slug>.mid` with all parts and one file per part.
export async function exportiereMidi(ag: Ausgabe, d: Record<string, unknown>): Promise<ExportMidiAntwort> {
  for (const k of Object.keys(d)) if (k !== 'von_beat' && k !== 'bis_beat' && k !== 'stufen') fehl('argument_ungueltig', `unknown field ${k}`);
  for (const k of ['von_beat', 'bis_beat']) {
    if (d[k] !== undefined && (typeof d[k] !== 'number' || !Number.isFinite(d[k]))) fehl('argument_ungueltig', `${k}: a number is required`);
  }
  if (d.stufen !== undefined && typeof d.stufen !== 'boolean') fehl('argument_ungueltig', 'stufen: true or false is required');
  ag.pruefeSchreiben();
  const o = ag.offen(), p = o.projekt;
  const vorgabe = ag.songBereich(true);
  const von = (d.von_beat as number | undefined) ?? vorgabe.von, bis = (d.bis_beat as number | undefined) ?? vorgabe.bis;
  if (!(von >= 0) || !(bis - von >= 1) || bis - von > EXPORT_MAX_BEATS) {
    fehl('export_bereich', `beat ${von} to ${bis}: the export starts at beat 0 or later and is 1 to ${EXPORT_MAX_BEATS} beats long`);
  }
  // the file holds what plays: a resting jam clip (ruht) has nothing to play, as in the playback translation
  const kl = klingendesProjekt(p);
  const teile = midiTeile(kl, von, bis, geraetFx, { stufen: d.stufen !== false });
  if (!teile.length) fehl('export_leer', 'no unmuted instrument track has a note in this range');
  const ziel = exportOrdnerZiel(path.join(o.ordner, 'export'), o.slug, (ag.opt.jetzt ?? (() => new Date()))());
  try {
    const tempi = hatKarte(p) ? { tempi: smfTempi(p.tempo_karte!, p.tempo_bpm, von, bis) } : {};   // the map's events; without one the file is the old one
    const opt = { titel: p.name, tempo_bpm: p.tempo_bpm, taktart: p.taktart, ...tempi };
    const dateien: ExportMidiAntwort['dateien'] = [];
    const alle = `${o.slug}.mid`;
    const smfTeile = teile.map(({ name, noten, bend, pegel, kanal }) => ({ name, noten, bend, pegel, kanal }));
    fs.writeFileSync(path.join(ziel, alle), schreibeSmf({ ...opt, teile: smfTeile }));
    dateien.push({ art: 'alle', name: p.name, datei: alle, noten: teile.reduce((n, t) => n + t.noten.length, 0) });
    for (const t of teile) {
      const datei = `${zwei2(t.nr)}-${sicherName(t.name)}.mid`;
      const teil = { name: t.name, noten: t.noten, bend: t.bend, pegel: t.pegel, kanal: t.kanal };
      fs.writeFileSync(path.join(ziel, datei), schreibeSmf({ ...opt, titel: t.name, teile: [teil] }));
      dateien.push({ art: 'spur', spur_id: t.spur_id, name: t.name, datei, noten: t.noten.length });
    }
    ag.ctx.log({ typ: 'proj_export_midi', slug: o.slug, von_beat: von, bis_beat: bis, ordner: ziel, dateien: dateien.length });
    const hinweise: string[] = [];
    for (const t of teile) {
      const n = bendGeklemmt(t.bend);
      if (n > 0) hinweise.push(`${t.name}: ${n} pitch bend points lie beyond ${SMF_BEND_MAX} semitones and are cut at that limit`);
    }
    if (kanalGeteilt(teile)) {
      hinweise.push('more parts than MIDI channels: some parts with pitch bend or level events share a channel, so their bends act on each other');
    }
    const nichtAngewandt = teile.filter((t) => t.nicht_angewandt?.length).map((t) => ({ spur_id: t.spur_id, name: t.name, stufen: t.nicht_angewandt! }));
    for (const x of nichtAngewandt) hinweise.push(`${x.name}: the stage(s) ${x.stufen.join(', ')} are drawn at random by the core and are not in the file`);
    const ausgelassen = ausgelasseneSpuren(kl, teile);
    return { ordner: ziel, von_beat: von, bis_beat: bis, dateien, ...(nichtAngewandt.length ? { nicht_angewandt: nichtAngewandt } : {}),
      ...(ausgelassen.length ? { ausgelassen } : {}), ...(hinweise.length ? { hinweise } : {}),
      ...mitFluechtig(ziel) };
  } catch (e) { fs.rmSync(ziel, { recursive: true, force: true }); throw e; }
}

// File export of the workbench, WAV (POST /proj/export_spuren): the mix and every track alone (as lautheit() renders it, solo ignored), every fed
// return wet only, into a new folder. Offline only. Files that render to silence are still written (stumm: true). The render files are written as
// `.teil` inside the new folder and renamed; on any failure the whole new folder goes, so no half export stays.
export async function exportiereSpuren(ag: Ausgabe, d: Record<string, unknown>): Promise<ExportSpurenAntwort> {
  await ag.warteNachEigenemFreeze();
  await ag.wartePaNoten();                                           // B4: before the range and the project are read
  // abgabe: ONE delivery format (wav or flac) that replaces the float files; refused here, before anything is frozen or rendered
  let abgabe: Abgabe | undefined;
  if (d.abgabe !== undefined) {
    try { abgabe = leseAbgaben([d.abgabe], ['wav', 'flac'])[0]; } catch (e) {
      if (e instanceof AbgabeFehler) fehl('argument_ungueltig', 'abgabe: not a valid delivery format', e.message);
      throw e;
    }
  }
  const gewaehlt = zielOrdner(ag, d);                                 // null: <project>/export as before
  const { von, bis } = ag.pruefeBereich(d, ['von_beat', 'bis_beat', 'abgabe', 'ordner'], undefined, true);
  ohneHardware(ag.offen().projekt);
  if (brauchtEchtzeit(ag.offen().projekt)) {
    fehl('host_insert_echtzeit',
      'a plugin stage is active; the per-track export renders offline and cannot capture it (export the mix instead, it is captured in real time)');
  }
  ag.belege({ art: 'export' });
  let tmp: string | null = null, ziel: string | null = null, fertig = false;
  try {
    const { jetzt, p, w } = await ag.friereEinUndSchreibe('export');
    const frei = haltePlayback(ag.zugang.arbeitsordner(), w.nr);   // every file of the set reads `w`: edits made meanwhile must not sweep it
    try {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-export-'));
      ziel = exportOrdnerZiel(gewaehlt ?? path.join(jetzt.ordner, 'export'), jetzt.slug, (ag.opt.jetzt ?? (() => new Date()))(), !gewaehlt);
      const aus = ziel, dir = tmp;
      ag.renderAbbruch = new AbortController();
      if (ag.geschlossen) ag.renderAbbruch.abort();
      // `datei` is the float name (<stem>.wav); the entry's file name is returned: with abgabe the float file is converted (no tags) and removed
      const render = async (datei: string, regler: Record<string, number>, nrW = w.nr, nurSchluessel: string[] = [],
        trockenAus = false): Promise<RenderAntwort & { name: string }> => {
        const teil = path.join(aus, `${datei}.teil`);
        const r = await ag.rendereTeil({ p, nr: nrW, von, bis, aus: teil, reglerDatei: path.join(dir, `${datei}.json`), regler, nurSchluessel,
          trockenAus });
        if (!abgabe) {
          fs.renameSync(teil, path.join(aus, datei));
          ag.datei = path.join(aus, datei);
          return { ...r, name: datei };
        }
        const roh = path.join(aus, datei.replace(/\.wav$/, '.roh.wav')), name = datei.replace(/\.wav$/, `.${abgabe.format}`);
        fs.renameSync(teil, roh);
        try {
          await wandle({ quelle: roh, ziel: path.join(aus, name), abgabe, ffmpeg: ag.opt.ffmpeg, abbruch: ag.renderAbbruch!.signal });
        } catch (e) {
          if (e instanceof AbgabeFehler) fehl('render_fehler', 'a file of the set could not be converted; nothing was exported', `${name}: ${e.message}`);
          throw e;
        } finally { fs.rmSync(roh, { force: true }); }
        ag.datei = path.join(aus, name);
        return { ...r, name };
      };
      const dateien: ExportSpurenAntwort['dateien'] = [];
      const mix = await render('mix.wav', reglerAusProjekt(p));
      dateien.push({ art: 'mix', name: p.name, datei: mix.name, spitze_db: mix.spitze_db, stumm: mix.spitze_db <= STILLE_DB });
      for (const s of belegteSpuren(p, von, bis, ag.zugang.maschinenLauf?.())) {
        const kopf = { art: 'spur' as const, spur_id: s.id, nr: s.nr, name: s.name };
        if (mutedThroughGroup(p, s) || (s.mute && !hatLane(s))) {   // a mute lane of the track itself could un-mute it
          dateien.push({ ...kopf, datei: null, spitze_db: -200, stumm: true });
          continue;
        }
        const einzel = ag.schreibeOhneFremdeLanes(p, s);
        let r: RenderAntwort;
        const datei = `${zwei2(s.nr)}-${sicherName(s.name)}.wav`;
        // the return signal belongs to the fx files alone, else the parts carry every effect twice; a return that keys a stage stays (the mask mutes it)
        const sl = schluesselPlan(p, s), dry = reglerEinzeln(s, p);
        for (const y of p.returns ?? []) if (!sl.returns.some((k) => k.id === y.id)) dry[`ret/${y.nr}/mute`] = 1;
        try { r = await render(datei, dry, einzel?.nr, sl.ids); } finally { if (einzel) fs.rmSync(einzel.datei, { force: true }); }
        dateien.push({ ...kopf, datei: r.name, spitze_db: r.spitze_db, stumm: r.spitze_db <= STILLE_DB });
      }
      for (const x of p.returns ?? []) {
        if (!returnGespeist(p, x)) continue;
        const kopf = { art: 'return' as const, return_id: x.id, nr: x.nr, name: x.name };
        if (x.mute) { dateien.push({ ...kopf, datei: null, spitze_db: -200, stumm: true }); continue; }
        const datei = `fx${x.nr}-${sicherName(x.name)}.wav`;
        // the single files ignore solo (a track file is its track alone): the return file does too, so the parts add up to the mix without any solo
        const regler = reglerReturn(x, p);
        for (const k of Object.keys(regler)) if (k.endsWith('/solo')) regler[k] = 0;
        const r = await render(datei, regler, w.nr, schluesselReturns(p, x).map((y) => `ret/${y.nr}`), true);
        dateien.push({ ...kopf, datei: r.name, spitze_db: r.spitze_db, stumm: r.spitze_db <= STILLE_DB });
      }
      ag.ctx.log({ typ: 'proj_export_spuren', slug: jetzt.slug, nr: w.nr, von_beat: von, bis_beat: bis, ordner: ziel, dateien: dateien.length });
      fertig = true;
      nachExportLauf(ag, ziel, gewaehlt !== null);
      return { ordner: ziel, von_beat: von, bis_beat: bis, dateien, ...(abgabe ? { abgabe } : {}), ...mitFluechtig(ziel) };
    } finally {
      ag.renderAbbruch = null;
      frei();
      fs.rmSync(w.datei, { force: true });                             // die Export-Wiedergabe verdrängt sonst die geladene (BEHALTE 5)
      if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
      if (ziel && !fertig) { fs.rmSync(ziel, { recursive: true, force: true }); ag.datei = null; }   // the files are gone with the folder (Audit U05)
    }
  } catch (e) { throw ag.nachFehler(e); } finally { ag.gib(); }
}

// POST /proj/export_zeige {ordner}: opens the export folder of the open project or a folder in it in the file manager. Detached.
export function zeigeExport(ag: Ausgabe, d: Record<string, unknown>): { ordner: string } {
  for (const k of Object.keys(d)) if (k !== 'ordner') fehl('argument_ungueltig', `unknown field ${k}`);
  if (typeof d.ordner !== 'string' || d.ordner === '') return fehl('argument_ungueltig', 'ordner: a folder path is required');
  const o = ag.offen();
  const wurzel = path.join(o.ordner, 'export');
  let echt: string, echtWurzel: string | null = null;
  try { echt = fs.realpathSync(path.resolve(d.ordner)); } catch { return fehl('argument_ungueltig', 'ordner: no such folder'); }
  try { echtWurzel = fs.realpathSync(wurzel); } catch { /* no export folder yet: only a chosen folder can be shown */ }
  const imProjekt = echtWurzel !== null && (echt === echtWurzel || path.dirname(echt) === echtWurzel);
  // a folder an export was written to (`ordner` of POST /proj/export): any folder that passes the rule of the folder picker, home and the mounts
  let gewaehlt = false;
  if (!imProjekt) {
    try { gewaehlt = loeseAuf(d.ordner, (ag.opt.erlaubt ?? erlaubteWurzeln)()) === echt; } catch (e) { if (!(e instanceof ImportFehler)) throw e; }
  }
  if (!(imProjekt || gewaehlt) || !fs.statSync(echt).isDirectory()) {
    return fehl('argument_ungueltig',
      'ordner: only the export folder of the open project or a folder inside it can be shown, or a folder in your home folder or on a mounted drive');
  }
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) fehl('keine_arbeitsflaeche', 'the server has no desktop session to open a folder in');
  const k = spawn('xdg-open', [echt], { detached: true, stdio: 'ignore' });
  k.on('error', () => {});                                             // no xdg-open: nothing to do, the page shows the path anyway
  k.unref();
  return { ordner: echt };
}

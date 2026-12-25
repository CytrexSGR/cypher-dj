// The kit routes of the page server (browser plan 5).
//   GET  /kits                              { kits: [{ name, pads, quelle }] }                       open
//   GET  /kits/klaenge?name=[&quelle=projekt] { name, klaenge: [{ note, name, tasten? }], namen: [{ name, varianten, sekunden: [..] }] } the sounds of a kit; 404 kit_unbekannt   open
//        name=<base>+<extra> (the kit a stream plays, `kit:techno+rec`): { name, teile, klaenge: [{ note, name, aus, ueberdeckt? }], namen: [{ name, varianten, sekunden, aus, ring? }], text } the sounds of both parts as the
//        stream resolves them (the later part wins on a name both hold; its notes count from 128); a missing part is a 404 kit_unbekannt that names it, a malformed name a 400
//   GET  /kits/export?name=[&quelle=projekt] the kit as a zip download                              owner, loopback Host
//   POST /kits/import?name=                  raw zip body (x-djk-roh: 1) -> { ok, name, umbenannt? }  owner
//        a zip with kit.json installs that kit; a zip of plain sound files (no kit.json) becomes a kit of its sounds (sub folders count, notes 36..127 then 0..35,
//        banks with variants and round-robin groups) -> { ok, name, neu, pads, uebrig, umbenannt? }
//        ?an=<kit>: the sounds of such a zip are appended to that running kit instead (see aus_ordner `an`) -> { ok, name, pads, angehaengt, noten, uebrig, fassung }
//   POST /kits/umbenennen {name, neu, quelle?} · /kits/kopie {name, neu?, quelle?} · /kits/loeschen {name, trotzdem?, quelle?} -> { ok, name }   page
//   POST /kits/vorhoeren {name, pad?, quelle?}  renders the pads to one WAV and plays it on the preview path          page
//   POST /kits/aus_dateien {dateien: [1..128 paths], name, normieren_db?, namen?}   a new kit from an ordered list of files (first file = pad 36); aus_ordner takes normieren_db too
//        namen (Befund 18): one bank per file, or 'dateiname' = each pad named after its file stem (bankAusText); aus_ordner takes 'dateiname'   page
//   POST /kits/aus_ordner {pfad, name, namen?, rekursiv?}  a new kit from a folder of audio files (roots check; the tablet is refused by TABLET_VERBOTEN): up to 128 pads on the
//        notes 36..127, then 0..35; the files are named bd:0..n per bank (class from the file or, with rekursiv, the folder name) and a bank with several variants gets a round-robin
//        group (schema 3); what does not fit is listed in `uebrig`   page
//        `an: <kit>` instead of `name` (aus_ordner and aus_dateien): the sounds are appended to that running kit, on its free notes only, in place: a version a saved project names is
//        frozen first (`fassung`), the whole append is one undo step of the rack (POST /rack/rueckgaengig); a frozen kit is 409 kit_eingefroren, a kit without a free note 409 kit_voll,
//        what does not fit is listed in `uebrig` -> { ok, name, pads, angehaengt, noten, uebrig, fassung }
//   POST /kits/pad_bearbeiten {name, pad, start_ms?, ende_ms?, ausblenden_ms?, gain_db?, quelle?}  new .f32 + kit.json, old file to the kit bin; the kit is edited in place, a version a saved project names is frozen first (`fassung`) and the edit is an undo step   page
//   POST /kits/klang_einstellen {name, pad, halbton?, start_ms?, ende_ms?, attack_ms?, release_ms?, halten?, choke?, tasten?, quelle?}  static sound parameters into kit.json (schema 2); null removes a field; in place like pad_bearbeiten   page
//   GET  /kits/welle?name&note&n=64         { ok, name, note, n, min[n], max[n] } the peaks of the sound of a note (name may be a composite `a+b`; notes from 128 lie in b)   open
//   POST /kits/stimmen {name, tonart?}      a tuned copy <name>-<note> of a kit (tonal sounds onto the tonic or fifth of the key); tonart = note name or 0..11, default the key of the open project   page
//   `quelle` ('global' | 'projekt', as GET /kits lists it) says which kit of that name is meant; without it the global one is preferred.
// Errors answer { ok: false, grund, text, fehler } (http/error_form.ts).
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { fehlerKoerper } from '../../http/error_form.ts';
import { grundText } from '../../http/reasons.ts';
import { RohFehler, rohInTeilDatei, rohKopfAbweisung, rohLaenge } from '../../http/roh.ts';
import { VorhoerFehler } from '../../prelisten.ts';
import { KIT_NAME } from '../../project/model.ts';
import {
  KIT_MAX_BYTES, KitFehler, benenneKitUm, exportiereKit, installiereKitZip, kitsOrdnerVon, kopiereKit, listeKitsAlle, loescheKit, renderKitVorschau, type VerwaltungsOpt,
} from '../../project/kit_storage.ts';
import { bearbeitePad } from '../../project/kit_pad.ts';
import { stelleKlangEin } from '../../project/kit_sound.ts';
import { stimmeKit } from '../../project/kit_voices.ts';
import { legeKitAusDateien, legeKitAusOrdner, type AusOrdnerOpt } from '../../sampler/kit_ordner.ts';
import { haengeDateienAn, haengeOrdnerAn } from '../../project/kit_anhaengen.ts';
import { pruefeZip } from '../../project/zipwerk.ts';
import { importiereAudioZip } from './audio_zip.ts';
import { kitKlaenge, klangNamenVon } from '../proj/kits.ts';
import { teileVon, verbundZeige } from '../proj/kit_verbund.ts';
import { kitsOrdnerVorgabe } from '../../paths.ts';
import { kitSchreibGrund } from '../../sampler/bk_schutz.ts';
import type { ProjektZugriff } from '../../project/kit_rendition.ts';
import { berechneWelle, WELLE_N_STANDARD } from '../rack/wave.ts';
import { RACK_ROUTEN } from '../rack/contract.ts';

export interface KitsBereichOptionen {
  kitsOrdner?: string;
  projektOrdner?: () => string | null;
  rohOrdner?: string;                  // temp zips (default: a dot folder inside the kit folder)
  port?: number | (() => number);      // the page's own port (origin and Host checks)
  maxBytes?: number;                   // upload cap (default 256 MiB)
  projekteWurzel?: () => string | null;  // the project folder root: a kit that a project names cannot be renamed or deleted
  ausOrdner?: Pick<AusOrdnerOpt, 'erlaubt' | 'dekodiere'>;   // test hooks: allowed roots and decoder
  tonart?: () => number | null;        // the pitch class of the key of the open project (default of /kits/stimmen)
  vorhoeren?: (wavPfad: string, sha: string) => Promise<void>;   // plays a WAV on the preview path (the server supplies it)
  zugriff?: () => ProjektZugriff | undefined;   // how the freeze before a pad edit reaches the saved projects (default: the project files below projekteWurzel)
}

export function kitsBereich(ctx: Pick<BereichKontext, 'log' | 'quelle'>, opt: KitsBereichOptionen = {}): Bereich {
  const port = (): number => (typeof opt.port === 'function' ? opt.port() : opt.port ?? 0);
  const kitOpt = (): { kitsOrdner?: string } => (opt.kitsOrdner !== undefined ? { kitsOrdner: opt.kitsOrdner } : {});
  const rohOrdner = (): string => opt.rohOrdner ?? path.join(kitsOrdnerVon(kitOpt()), '.einspielen');
  const projektOrdner = (): string | null => opt.projektOrdner?.() ?? null;

  const fehler = (q: http.IncomingMessage, a: http.ServerResponse, f: { code: number; grund: string; text?: string; detail?: string }, schliessen = false): void => {
    ctx.log({ typ: 'kits_abgelehnt', grund: f.grund });
    if (schliessen) { a.setHeader('connection', 'close'); q.resume(); }
    json(a, f.code, { ...fehlerKoerper(f.grund, f.text ?? grundText(f.grund)), ...(f.detail ? { detail: f.detail } : {}) });
  };
  const unerwartet = (q: http.IncomingMessage, a: http.ServerResponse, e: unknown, schliessen = false): void => {
    if (e instanceof KitFehler || e instanceof RohFehler) return fehler(q, a, e, schliessen);
    // the previewer's refusals (VorhoerFehler: code + fehler such as 'kein_kopfhoerer' or 'vorhoerer_start: <why>'): the reason is the part before the colon
    if (e instanceof VorhoerFehler) return fehler(q, a, { code: e.code, grund: e.fehler.split(':')[0], detail: e.fehler });
    ctx.log({ typ: 'kits_fehler', fehler: (e as Error)?.message ?? String(e) });
    json(a, 500, fehlerKoerper('kit_fehler', grundText('kit_fehler')));
  };

  const liste: Route['handler'] = (_q, a) => {
    json(a, 200, { kits: listeKitsAlle(projektOrdner(), kitOpt()) });
  };

  const exportRoute: Route['handler'] = async (q, a, url) => {
    let tmp: string | null = null;
    try {
      if (ctx.quelle() !== 'andreas') throw new KitFehler(403, 'nur_andreas');
      const host = String(q.headers.host ?? ''), p = port();   // a GET sends no Origin: only a loopback name (DNS rebinding)
      if (host !== `127.0.0.1:${p}` && host !== `localhost:${p}`) throw new KitFehler(421, 'falscher_host');
      const name = url.searchParams.get('name') ?? '';
      if (!KIT_NAME.test(name)) throw new KitFehler(400, 'kit_name_ungueltig');
      const quelle = url.searchParams.get('quelle') === 'projekt' ? 'projekt' : 'global';
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-export-'));
      const zip = path.join(tmp, `${name}.kit.zip`);
      await exportiereKit(name, quelle, projektOrdner(), zip, kitOpt());
      const groesse = fs.statSync(zip).size;
      const aufraeumen = tmp;
      a.writeHead(200, { 'content-type': 'application/zip', 'content-length': groesse, 'content-disposition': `attachment; filename="${name}.kit.zip"`, 'cache-control': 'no-store' });
      const strom = fs.createReadStream(zip);
      const weg = (): void => { try { fs.rmSync(aufraeumen, { recursive: true, force: true }); } catch { /* best effort */ } };
      a.on('close', () => { strom.destroy(); weg(); });
      strom.on('error', () => { a.destroy(); });
      strom.pipe(a);
      tmp = null;
    } catch (e) {
      if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
      unerwartet(q, a, e);
    }
  };

  const importRoute: Route['handler'] = async (q, a, url) => {
    let teil: string | null = null;
    try {
      if (ctx.quelle() !== 'andreas') throw new KitFehler(403, 'nur_andreas');
      const ab = rohKopfAbweisung(q, port());
      if (ab) throw ab;
      const wunsch = url.searchParams.get('name');
      if (wunsch !== null && wunsch !== '' && !KIT_NAME.test(wunsch)) throw new KitFehler(400, 'kit_name_ungueltig');
      const r = await rohInTeilDatei(q, { ordner: rohOrdner(), laenge: rohLaenge(q), maxBytes: opt.maxBytes ?? KIT_MAX_BYTES });
      teil = r.teil;
      const an = url.searchParams.get('an');
      if (an !== null && an !== '' && !KIT_NAME.test(an)) throw new KitFehler(400, 'kit_name_ungueltig');
      // a zip with kit.json is a kit as it was; any other zip is read for sound files (a kit of them, or appended to the kit `an`)
      const kopf = await pruefeZip(teil, { maxBytes: KIT_MAX_BYTES * 8, maxEintraege: 2000 }).catch(() => null);
      if (kopf === null || kopf.hat_kit_json === true || kopf.hat_projekt_json === true) {
        if (an) throw new KitFehler(400, 'argument_ungueltig', 'an: a kit zip cannot be appended; send a zip of sound files');
        const e = await installiereKitZip(teil, wunsch || null, kitOpt());
        ctx.log({ typ: 'kit_import', neu: e.neu });
        return json(a, 200, { ok: true, name: e.name, neu: e.neu, ...(e.umbenannt ? { umbenannt: e.umbenannt } : {}) });
      }
      const z = await importiereAudioZip(teil, { name: wunsch || null, an: an || null, arbeit: rohOrdner() }, { ...verwOpt({}), ...(opt.ausOrdner?.dekodiere ? { dekodiere: opt.ausOrdner.dekodiere } : {}) });
      ctx.log({ typ: 'kit_import_audio', pads: z.pads, an: z.art === 'an' });
      const { art, ...antwort } = z;
      json(a, 200, { ok: true, ...(art === 'neu' ? { neu: true } : {}), ...antwort });
    } catch (e) { unerwartet(q, a, e, true); }
    finally { if (teil) fs.rmSync(teil, { force: true }); }
  };

  const quelleAus = (d: Record<string, unknown>): { quelle?: 'global' | 'projekt' } => {
    if (d.quelle === undefined || d.quelle === null) return {};
    if (d.quelle !== 'global' && d.quelle !== 'projekt') throw new KitFehler(400, 'argument_ungueltig');
    return { quelle: d.quelle };
  };
  const verwOpt = (d: Record<string, unknown>): VerwaltungsOpt => ({
    ...kitOpt(), ...(opt.projekteWurzel?.() ? { projekteWurzel: opt.projekteWurzel() as string } : {}),
    ...(projektOrdner() ? { projektOrdner: projektOrdner() } : {}), ...quelleAus(d), ...(opt.zugriff?.() ? { zugriff: opt.zugriff() as ProjektZugriff } : {}),
  });
  const name = (d: Record<string, unknown>, feld = 'name'): string => {
    const n = d[feld];
    if (typeof n !== 'string' || !KIT_NAME.test(n)) throw new KitFehler(400, 'kit_name_ungueltig');
    return n;
  };
  const koerperLesen = async (q: http.IncomingMessage): Promise<Record<string, unknown>> => {
    try { return await koerper(q); } catch { throw new KitFehler(400, 'json'); }
  };
  const verwaltung = (art: 'umbenennen' | 'kopie' | 'loeschen'): Route['handler'] => async (q, a) => {
    try {
      const d = await koerperLesen(q);
      const n = name(d);
      if (art === 'umbenennen') { const neu = name(d, 'neu'); benenneKitUm(n, neu, verwOpt(d)); ctx.log({ typ: 'kit_umbenannt' }); return json(a, 200, { ok: true, name: neu }); }
      if (art === 'kopie') {
        const neu = d.neu === undefined || d.neu === null ? null : name(d, 'neu');
        const r = await kopiereKit(n, neu, verwOpt(d)); ctx.log({ typ: 'kit_kopiert' }); return json(a, 200, { ok: true, name: r.name });
      }
      loescheKit(n, { ...verwOpt(d), trotzdem: d.trotzdem === true });
      ctx.log({ typ: 'kit_geloescht' });
      json(a, 200, { ok: true, name: n });
    } catch (e) { unerwartet(q, a, e); }
  };
  const vorhoeren: Route['handler'] = async (q, a) => {
    try {
      const d = await koerperLesen(q);
      const n = name(d);
      const pad = d.pad === undefined || d.pad === null ? null : d.pad;
      if (pad !== null && (typeof pad !== 'number' || !Number.isInteger(pad))) throw new KitFehler(400, 'argument_ungueltig');
      if (!opt.vorhoeren) throw new KitFehler(503, 'vorhoeren_nicht_da');
      const r = await renderKitVorschau(n, pad as number | null, verwOpt(d));
      const sha = crypto.createHash('sha256').update(r.wav).digest('hex').slice(0, 16);
      const dir = path.join(rohOrdner(), 'vorhoer');
      { const g = kitSchreibGrund(dir); if (g !== null) throw new KitFehler(409, 'kit_ordner_fehlt', g); }
      fs.mkdirSync(dir, { recursive: true });
      for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { force: true });
      const wav = path.join(dir, `kit-${sha}.wav`);
      fs.writeFileSync(wav, r.wav);
      await opt.vorhoeren(wav, `kit:${n}/${pad ?? 'alle'}/${sha}`);
      json(a, 200, { ok: true });
    } catch (e) { unerwartet(q, a, e); }
  };

  const ausOpt = (): Pick<AusOrdnerOpt, 'erlaubt' | 'dekodiere'> => opt.ausOrdner ?? {};
  const anVon = (d: Record<string, unknown>): string | null => {
    if (d.an === undefined || d.an === null) return null;
    if (d.name !== undefined && d.name !== null) throw new KitFehler(400, 'argument_ungueltig', 'give name (a new kit) or an (append to a kit), not both');
    return name(d, 'an');
  };
  const anAntwort = (r: Awaited<ReturnType<typeof haengeOrdnerAn>>): Record<string, unknown> => ({
    ok: true, name: r.name, pads: r.pads, angehaengt: r.angehaengt, noten: r.noten, uebrig: r.uebrig, fassung: r.fassung, ...(r.gain_db ? { gain_db: r.gain_db, begrenzt: r.begrenzt } : {}),
  });
  const ausOrdner: Route['handler'] = async (q, a) => {
    try {
      const d = await koerperLesen(q);
      if (typeof d.pfad !== 'string') throw new KitFehler(400, 'argument_ungueltig');
      const an = anVon(d);
      if (an !== null) {
        const r = await haengeOrdnerAn({ an, pfad: d.pfad, rekursiv: d.rekursiv, normieren_db: d.normieren_db, namen: d.namen }, { ...verwOpt(d), ...ausOpt() });
        ctx.log({ typ: 'kit_angehaengt', pads: r.angehaengt, fassung: r.fassung !== null });
        return json(a, 200, anAntwort(r));
      }
      const r = await legeKitAusOrdner({ pfad: d.pfad, name: name(d), normieren_db: d.normieren_db, namen: d.namen, rekursiv: d.rekursiv }, { ...kitOpt(), ...ausOpt() });
      ctx.log({ typ: 'kit_aus_ordner', pads: r.pads });
      json(a, 200, { ok: true, name: r.name, pads: r.pads, uebrig: r.uebrig, ...(r.gain_db ? { gain_db: r.gain_db, begrenzt: r.begrenzt } : {}) });
    } catch (e) { unerwartet(q, a, e); }
  };
  const ausDateien: Route['handler'] = async (q, a) => {
    try {
      const d = await koerperLesen(q);
      const an = anVon(d);
      if (an !== null) {
        const r = await haengeDateienAn({ an, dateien: d.dateien, normieren_db: d.normieren_db, namen: d.namen }, { ...verwOpt(d), ...ausOpt() });
        ctx.log({ typ: 'kit_angehaengt', pads: r.angehaengt, fassung: r.fassung !== null });
        return json(a, 200, anAntwort(r));
      }
      const r = await legeKitAusDateien({ dateien: d.dateien, name: name(d), normieren_db: d.normieren_db, namen: d.namen }, { ...kitOpt(), ...ausOpt() });
      ctx.log({ typ: 'kit_aus_dateien', pads: r.pads });
      json(a, 200, { ok: true, name: r.name, pads: r.pads, ...(r.gain_db ? { gain_db: r.gain_db, begrenzt: r.begrenzt } : {}) });
    } catch (e) { unerwartet(q, a, e); }
  };

  const padBearbeiten: Route['handler'] = async (q, a) => {
    try {
      const d = await koerperLesen(q);
      const n = name(d);
      const r = await bearbeitePad({ name: n, pad: d.pad as number, start_ms: d.start_ms as number | undefined, ende_ms: d.ende_ms as number | undefined,
        ausblenden_ms: d.ausblenden_ms as number | undefined, gain_db: d.gain_db as number | undefined }, verwOpt(d));
      ctx.log({ typ: 'kit_pad_bearbeitet', fassung: r.fassung !== null });
      json(a, 200, { ok: true, name: r.name, kopie: r.kopie, fassung: r.fassung, pad: r.pad, frames: r.frames });
    } catch (e) { unerwartet(q, a, e); }
  };

  const klangEinstellen: Route['handler'] = async (q, a) => {
    try {
      const d = await koerperLesen(q);
      const r = await stelleKlangEin({ ...(d as object), name: name(d), pad: d.pad as number } as Parameters<typeof stelleKlangEin>[0], verwOpt(d));
      ctx.log({ typ: 'kit_klang_eingestellt', fassung: r.fassung !== null });
      json(a, 200, { ok: true, name: r.name, kopie: r.kopie, fassung: r.fassung, pad: r.pad, schema: r.schema, klang: r.klang });
    } catch (e) { unerwartet(q, a, e); }
  };

  const stimmen: Route['handler'] = async (q, a) => {
    try {
      const d = await koerperLesen(q);
      const wert = d.tonart ?? opt.tonart?.() ?? null;
      if (wert === null) throw new KitFehler(400, 'argument_ungueltig', 'give tonart (a note name or 0..11): the open project has no key');
      const r = await stimmeKit(name(d), wert, verwOpt({}));
      ctx.log({ typ: 'kit_gestimmt', gestimmt: r.gestimmt, ueberschrieben: r.ueberschrieben });
      json(a, 200, { ok: true, ...r });
    } catch (e) { unerwartet(q, a, e); }
  };

  // The sounds of a kit as Strudel names them ("bd:36"); the page offers them as chips in the large Strudel view.
  const klaengeAus = (ordner: string): { note: number; name: string }[] | null => {
    const n = klangNamenVon(ordner);
    if (n === null) return null;
    try {
      const j = JSON.parse(fs.readFileSync(path.join(ordner, 'kit.json'), 'utf8')) as { klaenge: { note?: unknown; name?: unknown }[] };
      return j.klaenge.filter((k) => Number.isInteger(k.note) && typeof k.name === 'string').map((k) => ({ note: k.note as number, name: k.name as string }));
    } catch { return null; }
  };
  const klaenge: Route['handler'] = (q, a, url) => {
    try {
      const name = url.searchParams.get('name') ?? '';
      const projekt = url.searchParams.get('quelle') === 'projekt';
      // wave 31 S3: a stream's kit can be a composite <base>+<extra> that no folder holds: the sounds of its parts as the stream resolves them (global kits only, as the stream reads them)
      if (teileVon(name) !== null) {
        const v = verbundZeige(name, kitsOrdnerVon(kitOpt()));
        if ('code' in v) throw new KitFehler(v.code, v.grund, v.text);
        return json(a, 200, v);
      }
      const po = projektOrdner();
      const ordner = projekt ? (po !== null && KIT_NAME.test(name) ? path.join(po, 'kits', name) : null) : path.join(kitsOrdnerVorgabe(), name);
      const k = projekt ? (ordner === null ? null : klaengeAus(ordner)) : kitKlaenge(name);
      if (k === null) throw new KitFehler(404, 'kit_unbekannt');
      json(a, 200, { name, klaenge: k, namen: klangNamenVon(ordner as string) ?? [] });
    } catch (e) { unerwartet(q, a, e); }
  };

  const welle: Route['handler'] = async (q, a, url) => {
    try {
      const n = url.searchParams.get('n');
      json(a, 200, await berechneWelle(kitsOrdnerVon(kitOpt()), url.searchParams.get('name') ?? '', Number(url.searchParams.get('note')),
        n === null ? WELLE_N_STANDARD : Number(n)));
    } catch (e) { unerwartet(q, a, e); }
  };

  const routen = (): Route[] => [
    { methode: 'GET', pfad: '/kits', schutz: 'offen', handler: liste },
    { ...RACK_ROUTEN.welle, schutz: 'offen', handler: welle },
    { methode: 'GET', pfad: '/kits/klaenge', schutz: 'offen', handler: klaenge },
    { methode: 'GET', pfad: '/kits/export', schutz: 'offen', handler: exportRoute },
    { methode: 'POST', pfad: '/kits/import', schutz: 'offen', offenErlaubt: true, handler: importRoute },
    { methode: 'POST', pfad: '/kits/umbenennen', schutz: 'fremdePost', handler: verwaltung('umbenennen') },
    { methode: 'POST', pfad: '/kits/kopie', schutz: 'fremdePost', handler: verwaltung('kopie') },
    { methode: 'POST', pfad: '/kits/loeschen', schutz: 'fremdePost', handler: verwaltung('loeschen') },
    { methode: 'POST', pfad: '/kits/vorhoeren', schutz: 'fremdePost', handler: vorhoeren },
    { methode: 'POST', pfad: '/kits/aus_ordner', schutz: 'fremdePost', handler: ausOrdner },
    { methode: 'POST', pfad: '/kits/aus_dateien', schutz: 'fremdePost', handler: ausDateien },
    { methode: 'POST', pfad: '/kits/pad_bearbeiten', schutz: 'fremdePost', handler: padBearbeiten },
    { methode: 'POST', pfad: '/kits/klang_einstellen', schutz: 'fremdePost', handler: klangEinstellen },
    { methode: 'POST', pfad: '/kits/stimmen', schutz: 'fremdePost', handler: stimmen },
  ];
  return { name: 'kits', routen };
}

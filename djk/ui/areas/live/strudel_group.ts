// POST /strudel/gruppe (plan strudel-common-bar, task 3; spec "Server: POST /strudel/gruppe"): the patterns of several streams are all
// checked first (one check child, nothing written on a refusal), the server picks ONE landing beat, hands every stream its pattern with
// that beat, waits for the status of each stream and writes the old pattern back for a stream that missed. Methods of Oberflaeche.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { alsAntwort } from '../proj/area.ts';
import { strudelGruppe as strudelModulGruppe, platzVonGruppe } from '../../project/model.ts';
import { REPO, strudelPakete } from '../../paths.ts';
import { strudelZeitlimitMs } from '../../server_kopf.ts';
import { Oberflaeche } from '../../server.ts';
import { autonomAn, leseMusterStand, leseVersatz } from '../../../generator/src/pattern_state.mjs';
import { legeGruppeAb, leseAnker, stellWiederHer, GRUPPE_MUSTER } from '../../../generator/src/group_storage.mjs';
import { musterSatz } from './pattern_satz.ts';
import { beatJetzt, grenzeBeats, landeBeat, auswerten } from './strudel_group_bar.ts';
import { autoAusText } from '../../auto_off_text.ts';
import { ersetztHinweis, faktenForm, stromHinweise, tonhoeheHinweise, umschreibHinweis, type MusterFakten } from './strudel_hints.ts';
import { tiefReglerHinweis } from './tief_controls.ts';
import { stromZustand } from './strudel.ts';
import { schreibHinweise } from './schritte_hints.ts';

const PRUEFEN = path.join(REPO, 'djk', 'generator', 'pattern_pruefen.mjs');
const POLL_MS = 25;
const NACHLAUF_MS = 400;   // past the landing beat a stream still has this long to report
type Eintrag = { strom: number; text: string; bezeichnung: string | null };
// eintrag: which entry of the checked list failed; vorlaeufig: the check itself did not finish, which says nothing about the pattern
type Abweisung = { code: number; j: Record<string, unknown>; eintrag?: number; vorlaeufig?: true };
type Antwort = { code: number; j: Record<string, unknown> };
const liesJson = (datei: string): any => { try { return JSON.parse(fs.readFileSync(datei, 'utf8')); } catch { return null; } };
const schlafe = (ms: number) => new Promise<void>((f) => setTimeout(f, ms));

// One spawn of the check child: refusal -> {fehler, strom}; success -> compile ms per stream.
export function pruefeAlle(this: Oberflaeche, liste: Eintrag[]): Promise<{ ms: Record<number, number>; hinweise: Record<number, string[]>; fakten: Record<number, MusterFakten | null>; inhalt: Record<number, string> } | Abweisung> {
  const strudel = path.dirname(strudelPakete());
  const limit = strudelZeitlimitMs() * liste.length;
  return new Promise((fertig) => {
    let k: ReturnType<typeof spawn>;
    try {
      k = spawn(process.execPath, ['--max-old-space-size=512', '--permission', `--allow-fs-read=${path.join(REPO, 'djk')}`,
        `--allow-fs-read=${strudel}`, PRUEFEN],
        { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      this.opt.log?.({ typ: 'muster_spawn_fehler', text: m });
      return fertig({ code: 400, j: { fehler: `Line 1: check failed (Error: ${m})` }, vorlaeufig: true });
    }
    let aus = '', fehler = '', zeitlimit = false;
    const uhr = setTimeout(() => { zeitlimit = true; k.kill('SIGKILL'); }, limit);
    k.stdout!.on('data', (b: Buffer) => { if (aus.length < 65536) aus += b.toString(); });
    k.stderr!.on('data', (b: Buffer) => { if (fehler.length < 4096) fehler += b.toString(); });
    k.on('error', (e) => { fehler += e.message; });
    k.on('close', (code) => {
      clearTimeout(uhr);
      if (zeitlimit) return fertig({ code: 400, j: { fehler: `Line 1: time limit of ${limit / 1000} s exceeded` }, vorlaeufig: true });
      if (code === 2) {
        const m = /^muster_pruefen: (\d+): (.*)$/m.exec(fehler);
        const satz = (m?.[2] ?? fehler).trim() || 'Line 1: unknown error';
        const nr = /^muster_pruefen_entry: (\d+)$/m.exec(fehler);
        const eintrag = nr ? Number(nr[1]) : undefined;
        const eigener = eintrag !== undefined ? liste[eintrag]?.text : m ? liste.find((e) => e.strom === Number(m[1]))?.text : undefined;
        return fertig({ code: 400, j: { fehler: eigener === undefined ? satz : musterSatz(eigener, satz), ...(m ? { strom: Number(m[1]) } : {}) }, ...(eintrag !== undefined ? { eintrag } : {}) });
      }
      let j: any = null;
      try { j = code === 0 ? JSON.parse(aus.trim().split('\n').pop() ?? '') : null; } catch { /* below */ }
      if (j?.ok === true && j.ms) return fertig({ ms: j.ms, hinweise: j.hinweise && typeof j.hinweise === 'object' ? j.hinweise : {},
        fakten: Object.fromEntries(Object.entries(j.fakten && typeof j.fakten === 'object' ? j.fakten : {}).map(([k, v]) => [k, faktenForm(v)])),
        inhalt: Object.fromEntries(Object.entries(j.inhalt && typeof j.inhalt === 'object' ? j.inhalt : {}).filter(([, v]) => typeof v === 'string')) as Record<number, string> });
      const zeilen = fehler.split('\n').map((z) => z.trim()).filter((z) => z && !/^Node\.js v/.test(z));
      const grund = zeilen.find((z) => /Error|ERR_|muster_pruefen:/.test(z)) ?? zeilen.pop() ?? `rc ${code}`;
      fertig({ code: 400, j: { fehler: `Line 1: check failed (${grund.slice(0, 200)})` }, vorlaeufig: true });
    });
    k.stdin!.on('error', () => {});
    k.stdin!.end(JSON.stringify(liste.map(({ strom, text }) => ({ strom, text }))));
  });
}

// Validation and guards before any compile; the refusal texts are those of strudelEins.
function vorpruefung(this: Oberflaeche, d: Record<string, unknown>, restore: boolean): { liste: Eintrag[]; von: 'andreas' | 'cypher'; schreiber: 'verhalten' | null } | Abweisung {
  const roh = d.muster;
  if (!Array.isArray(roh) || roh.length < 1 || roh.length > 8) return { code: 400, j: { fehler: 'gruppe', text: 'muster: 1..8 entries' } };
  const liste: Eintrag[] = [];
  for (const e of roh) {
    const eintrag = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
    const strom = Oberflaeche.strom(eintrag.strom);
    if (strom === null || eintrag.strom === undefined) return { code: 400, j: { fehler: 'strom' } };
    if (typeof eintrag.text !== 'string') return { code: 400, j: { fehler: 'kein_text', strom } };
    const b = eintrag.bezeichnung;
    if (b !== undefined && b !== null && !(typeof b === 'string' && b.length >= 1 && b.length <= 60 && !/[\u0000-\u001f\u007f]/.test(b))) {
      return { code: 400, j: { fehler: 'bezeichnung', strom, text: 'bezeichnung: string of 1..60 characters, no control characters' } };
    }
    if (liste.some((x) => x.strom === strom)) return { code: 400, j: { fehler: 'gruppe', strom, text: 'a stream may appear once' } };
    liste.push({ strom, text: eintrag.text, bezeichnung: typeof b === 'string' ? b : null });
  }
  if (d.schreiber !== undefined && d.schreiber !== 'verhalten') return { code: 400, j: { fehler: 'gruppe', text: 'schreiber: only verhalten' } };
  const schreiber = d.schreiber === 'verhalten' ? 'verhalten' : null;
  const von = this.quelle() === 'cypher' ? 'cypher' : 'andreas';
  if (von === 'cypher' && this.kiGestoppt && !restore) return { code: 409, j: { fehler: 'ki_gestoppt' } };
  const offen = this.proj.zugang.offen();
  if (!offen || offen.projekt.live !== true) return { code: 409, j: { fehler: 'kein_liveprojekt', text: 'the strudel module sits in the live container' } };
  const modul = strudelModulGruppe(offen.projekt);
  if (!modul || platzVonGruppe(offen.projekt, modul.id) === null) {
    return { code: 409, j: { fehler: 'kein_strudel_modul', text: 'no place holds the strudel module; place it with POST /plaetze' } };
  }
  if (von === 'cypher' && !restore) {
    const aus = liste.find((x) => !autonomAn(this.musterOrdner(x.strom)));
    if (aus) return { code: 409, j: { fehler: 'auto_aus', strom: aus.strom, text: autoAusText(aus.strom) } };
  }
  if (!this.kern.uhr) return { code: 409, j: { fehler: 'keine_uhr', text: 'no clock from the core yet: no bar can be picked' } };
  return { liste, von, schreiber };
}

// `nurWenn` (internal callers only): stream -> the pattern their new text was derived from. A stream whose file says something else by the time of the
// write (a PLAY during the check) is not written; it is answered `verpasst: 'ueberschrieben'`.
// `nurVerschoben` (internal callers only): the new text only shifts the playing pattern (behaviour layer); its phase offset and fade start stay.
// `restore` (only the write-back of the behaviour layer, never from a request): the base that stood there before the layer shifted it goes back, so
// neither Stop Cypher nor AUTO off refuses it; the file keeps the source of whoever wrote the base.
export function strudelGruppe(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse, nurWenn?: ReadonlyMap<number, string>,
  nurVerschoben = false, restore = false): Promise<void> {
  return strudelGruppeLauf.call(this, d, nurWenn, nurVerschoben, restore).then((r) => this.json(a, r.code, r.j));
}

// Runs `fn` in the chain of pattern writes (a single PLAY never interleaves with the group's writes).
function inKette<T>(o: Oberflaeche, fn: () => Promise<T>): Promise<T> {
  const lauf = o.musterKette.then(fn);
  o.musterKette = lauf.then(() => {}, () => {});
  return lauf;
}

async function strudelGruppeLauf(this: Oberflaeche, d: Record<string, unknown>, nurWenn: ReadonlyMap<number, string> | undefined, nurVerschoben: boolean,
  restore: boolean): Promise<Antwort> {
  const v = vorpruefung.call(this, d, restore);
  if ('code' in v) return v;
  const { von, schreiber } = v;
  let { liste } = v;
  const ueberholt: number[] = [];
  const pr = await pruefeAlle.call(this, liste);
  if ('code' in pr) return pr;
  this.gewissenSehen(null);   // the counter of material age sees the streams as they are before this group replaces them
  const gruppe = `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  if (!GRUPPE_MUSTER.test(gruppe)) return { code: 500, j: { fehler: 'intern' } };
  type Erinnert = { text: string | null; von: unknown; zeit: unknown; bezeichnung: string | null; versatz: number; schreiber: string | null; anker: number | undefined;
    beginn: number | null };
  const vorher: Record<number, any> = {}, erinnert: Record<number, Erinnert> = {};
  const geschrieben = await inKette(this, async (): Promise<Antwort | { ab: number; proTakt: number }> => {
    // Stop Cypher and AUTO asked again before writing (either can change while the check ran)
    const gestoppt = (): boolean => von === 'cypher' && this.kiGestoppt && !restore;
    if (gestoppt()) return { code: 409, j: { fehler: 'ki_gestoppt' } };
    if (von === 'cypher' && !restore) {
      const aus = liste.find((x) => !autonomAn(this.musterOrdner(x.strom)));
      if (aus) return { code: 409, j: { fehler: 'auto_aus', strom: aus.strom, text: autoAusText(aus.strom) } };
    }
    for (const x of liste) {   // the strom tracks first: creating one takes time that must not eat the bound
      try { await this.sorgeFuerStromSpur(x.strom, von); } catch (e) {
        const r = alsAntwort(e, this.bereichKontext());
        return { code: r.code, j: r.j as Record<string, unknown> };
      }
    }
    if (gestoppt()) return { code: 409, j: { fehler: 'ki_gestoppt' } };   // making the tracks took time; from here to the files nothing waits
    const uhr = this.kern.uhr;
    const beat = beatJetzt(uhr, Number(process.hrtime.bigint()));
    if (!uhr || beat === null) return { code: 409, j: { fehler: 'keine_uhr', text: 'no clock from the core yet: no bar can be picked' } };
    const proTakt = this.proTakt();
    const ab = landeBeat(beat, grenzeBeats(pr.ms, uhr.bpm), proTakt);
    const jetzt = Date.now();
    liste = liste.filter((x) => {   // in the chain: no PLAY can land between this look and the write below
      const gelesen = nurWenn?.get(x.strom);
      if (gelesen === undefined || leseMusterStand(this.musterOrdner(x.strom)).text.trim() === gelesen.trim()) return true;
      ueberholt.push(x.strom);
      return false;
    });
    for (const x of liste) {
      const ordner = this.musterOrdner(x.strom);
      fs.mkdirSync(ordner, { recursive: true });
      const stand = leseMusterStand(ordner);
      const hatText = fs.existsSync(path.join(ordner, 'strom1.js'));
      vorher[x.strom] = liesJson(path.join(ordner, 'status.json'));
      const alterText = hatText ? fs.readFileSync(path.join(ordner, 'strom1.js'), 'utf8') : null;
      const alt = erinnert[x.strom] = { text: alterText, von: stand.von, zeit: stand.zeit, bezeichnung: stand.bezeichnung, versatz: leseVersatz(ordner),
        schreiber: stand.schreiber, anker: this.musterAnkerTakt.get(x.strom), beginn: leseAnker(ordner) };
      // a shifted pattern keeps counting .rein/.raus from where it began: carried before, else the bar the page remembers, else what the process said
      const beginn = !nurVerschoben ? null : alt.beginn ?? (alt.anker === undefined ? vorher[x.strom]?.ab_beat ?? null : (alt.anker - 1) * proTakt);
      legeGruppeAb(ordner, { text: x.text, von, zeit: jetzt, bezeichnung: x.bezeichnung, ziel_beat: ab, gruppe, schreiber, versatz: nurVerschoben ? alt.versatz : 0, anker: beginn });
      if (!nurVerschoben) this.musterAnkerTakt.set(x.strom, ab / proTakt + 1);
    }
    this.felderDatei.veroeffentliche();   // spec stromfilter: a stream folder made just now gets its felder.json before its process reads the pattern
    return { ab, proTakt };
  });
  if ('code' in geschrieben) return geschrieben;
  const { ab, proTakt } = geschrieben;

  // outside the chain: wait for every stream's word, at the latest until the landing beat + 400 ms
  const lesen = () => Object.fromEntries(liste.map((x) => [x.strom, liesJson(path.join(this.musterOrdner(x.strom), 'status.json'))]));
  const bpm = this.kern.uhr?.bpm ?? 120;
  const bis = Date.now() + Math.max(0, ((ab - (beatJetzt(this.kern.uhr, Number(process.hrtime.bigint())) ?? ab)) * 60000) / bpm) + NACHLAUF_MS;
  let ausgang = auswerten(gruppe, vorher, lesen());
  while (Object.values(ausgang).includes('offen') && Date.now() < bis) {
    await schlafe(POLL_MS);
    ausgang = auswerten(gruppe, vorher, lesen());
  }
  const staende = lesen();
  const schlecht = liste.filter((x) => ausgang[x.strom] !== 'gelandet');
  if (schlecht.length) {
    // a stream that missed (or is silent) keeps its old pattern: write it back unless a newer single PLAY replaced the group text
    await inKette(this, async () => {
      for (const x of schlecht) {
        const ordner = this.musterOrdner(x.strom), alt = erinnert[x.strom];
        let heute: string | null = null;
        try { heute = fs.readFileSync(path.join(ordner, 'strom1.js'), 'utf8'); } catch { /* gone */ }
        if (heute !== `${x.text.trim()}\n`) continue;
        const nr = liesJson(path.join(ordner, 'status.json'))?.nr;
        const bleibt_nr = Number.isInteger(nr) ? nr : 0;
        stellWiederHer(ordner, { text: alt.text, von: alt.von, zeit: alt.zeit, bezeichnung: alt.bezeichnung, versatz: alt.versatz, bleibt_nr, schreiber: alt.schreiber, anker: alt.beginn });
        if (alt.anker === undefined) this.musterAnkerTakt.delete(x.strom); else this.musterAnkerTakt.set(x.strom, alt.anker);
      }
    });
  }
  // W28 S1 (wave 29 J4 on the group write): what a landed pattern replaced, per stream; the writer is passed as for a single write, so a correction by the same
  // writer within a few bars is no replacement
  const ersetzt = new Map<number, { takte_alt: number; quelle: string }>();
  for (const x of liste) {
    if (ausgang[x.strom] !== 'gelandet') continue;
    const e = this.gewissen.muster(x.strom, { text: x.text, inhalt: pr.inhalt[x.strom] ?? null, spielt: pr.fakten[x.strom] ? pr.fakten[x.strom]!.ereignisse > 0 : null, von });
    if (e) ersetzt.set(x.strom, e);
  }
  // wave 25 S1: the stream cannot sound its pattern; wave 26 V3: the findings on the step map that each landed pattern takes part in (one map with all of them in place)
  const w25 = new Map(liste.map((x) => [x.strom, stromHinweise(x.strom, pr.fakten[x.strom] ?? null, stromZustand.call(this, x.strom))]));
  const gelandet = liste.filter((x) => ausgang[x.strom] === 'gelandet');
  const w26 = await schreibHinweise.call(this, gelandet.map((x) => ({ strom: x.strom, text: x.text, fakten: pr.fakten[x.strom] ?? null })), new Set(gelandet.filter((x) => w25.get(x.strom)!.length > 0).map((x) => x.strom)));
  // W31 G3: the third rewrite of a stream by the agent within 8 bars adds one hint when there is room among the three
  const umschreibt = (andere: string[], x: Eintrag): string[] => {
    const u = andere.length < 3 && x.text.trim() !== 'silence' ? this.gewissen.umschreibung(x.strom, von) : null;
    return [...andere, ...(u ? [umschreibHinweis(x.strom, u)] : [])].slice(0, 3);
  };
  // W31 G5: the graph of a stream brings a sub of its own while another stream holds the bass (asked only when the three places are not taken)
  const mitG5 = async (andere: string[], x: Eintrag): Promise<string[]> => {
    const bis3 = umschreibt(andere, x);
    const t = von === 'cypher' && bis3.length < 3 && x.text.trim() !== 'silence' ? await tiefReglerHinweis.call(this, x.strom).catch(() => null) : null;
    return t ? [...bis3, t] : bis3;
  };
  const stroeme = await Promise.all(liste.map(async (x) => ausgang[x.strom] === 'gelandet'
    ? { strom: x.strom, nr: staende[x.strom]?.nr, ab_beat: staende[x.strom]?.ab_beat, hinweise: [...(pr.hinweise[x.strom] ?? []), ...await mitG5([...w25.get(x.strom)!, ...(w26.get(x.strom) ?? []),
      ...tonhoeheHinweise(x.strom, pr.fakten[x.strom] ?? null, stromZustand.call(this, x.strom)), ...(ersetzt.has(x.strom) ? [ersetztHinweis(x.strom, ersetzt.get(x.strom)!)] : [])], x)] }
    : { strom: x.strom, verpasst: ausgang[x.strom] === 'verpasst' ? 'verpasst' : 'keine_antwort' }));
  this.opt.log?.({ typ: 'muster_gruppe', gruppe, stroeme: liste.map((x) => x.strom), ab_beat: ab, verpasst: schlecht.map((x) => x.strom) });
  const gewissen = (von === 'cypher' ? this.setWatch?.nudge() ?? this.gewissen.ruf(this.gewissenRolle, null)?.zeile : undefined) ?? this.gewissen.hinweis(null, this.gewissenRolle);   // W26 W3: ONE hint when a stream outside this group is overdue; W31 G2: the far overdue line first
  const alle = [...stroeme, ...ueberholt.map((strom) => ({ strom, verpasst: 'ueberschrieben' }))];
  return { code: 200, j: { ok: true, gruppe, ab_beat: ab, takt: ab / proTakt + 1, stroeme: alle, ...(gewissen ? { hinweise: [gewissen] } : {}) } };
}

// Route area `inhalt` (content model slice 1, task 6; contract djk/contract/inhalt.md, "Routes and answers"):
//   GET  /inhalt/analyse                      the state of the analysis job
//   POST /inhalt/analyse                      { clip_id | sha, arten? } starts one job (the job is task 9; this area never runs work)
//   POST /inhalt/analyse/abbrechen            aborts the running job
//   GET  /inhalt/:sha                         summary of a source (record plus one line per kind)
//   GET  /inhalt/:sha/:art[?schicht=erkannt|korrektur]   the merged envelope, or one stored layer
//   POST /inhalt/:sha/:art/korrektur          { bereich, eintraege, grad, von? } writes a piece, or { bereich, zuruecknehmen: true } takes one back
//   GET  /proj/clip/:id/inhalt[?art=a,b]      the content of a clip in song time (region view, `bereichsSicht`)
// `:sha` is the full sha256 or a prefix of 16 to 63 hex characters; the prefix is resolved here, at the door, by the store (`loese`) and never
// goes further. Every POST carries schutz fremdePost. Texts are English; every refusal carries `fehler` and `text`.
import fs from 'node:fs';
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { leseKoerper as leseGross } from '../proj/area.ts';
import { sucheClip } from '../../project/model.ts';
import { InhaltAblage, InhaltFehler } from '../../inhalt/storage.ts';
import { bereichsSicht } from '../../inhalt/area_view.ts';
import { ERZEUGTE_ARTEN, InhaltZugang, InhaltZugangFehler } from '../../inhalt/access.ts';
import { ARTEN } from '../../inhalt/envelope.ts';
import type { Art, Umschlag } from '../../inhalt/envelope.ts';
import type { ProjZugang } from '../proj/area.ts';
import { keineAnalyse } from './analysis_schnitt.ts';
import type { InhaltAnalyse } from './analysis_schnitt.ts';
import { clipBpm } from '../../project/tempo_rechnung.ts';

export interface InhaltOptionen {
  inhalt?: InhaltZugang;                                       // the access layer (default: over `ablage`)
  ablage?: InhaltAblage;                                       // the store the prefix is resolved in; must be the one `inhalt` works on (default: the instance's)
  analyse?: InhaltAnalyse;                                     // the job (default: the stub that refuses a start with 503 analyse_fehlt)
  quellPfad?: (sha: string, hinweis: string) => string | null; // the session's resolver of a clip's file (catalogue, hint, collected copy)
}

const ARTEN_LISTE: readonly string[] = ARTEN;
// A source or kind segment never holds a dot: /inhalt/<name>.js are the page's own modules (public/inhalt/), served statically. Without the
// dot rule these routes answered them with 404 inhalt_unbekannt and the page did not start (found 2026-12-02).
const RE_QUELLE = /^\/inhalt\/([^/.]+)$/;
const RE_ART = /^\/inhalt\/([^/.]+)\/([^/.]+)$/;
const RE_KORREKTUR = /^\/inhalt\/([^/.]+)\/([^/.]+)\/korrektur$/;
const RE_CLIP = /^\/proj\/clip\/([^/]+)\/inhalt$/;
const VOLL_SHA = /^[0-9a-f]{64}$/;
const ist = (re: RegExp) => (p: string): boolean => re.test(p);
const teil = (re: RegExp, pfad: string, i: number): string => { const m = re.exec(pfad); try { return decodeURIComponent(m?.[i] ?? ''); } catch { return ''; } };

interface Antwort { code: number; j: Record<string, unknown> }
const fehl = (code: number, fehler: string, text: string): Antwort => ({ code, j: { fehler, text } });

const INHALT_CODES: Record<string, number> = { sha_ungueltig: 400, name_ungueltig: 500, inhalt_unbekannt: 404, sha_mehrdeutig: 409, sperre_belegt: 503, inhalt_defekt: 500 };
const TEXT_DEFEKT = 'a stored content file is unreadable or invalid';

function alsFehler(e: unknown, ctx: BereichKontext): Antwort {
  if (e instanceof InhaltFehler) {
    const code = INHALT_CODES[e.code] ?? 500;
    return code === 500 ? { code, j: { fehler: e.code, text: TEXT_DEFEKT, detail: e.message } } : fehl(code, e.code, e.message.replace(/^[a-z_]+: /, ''));
  }
  if (e instanceof InhaltZugangFehler) {
    if (e.code === 'art_unbekannt') return fehl(400, 'art_unbekannt', e.text);
    if (e.code === 'inhalt_defekt') return { code: 500, j: { fehler: 'inhalt_defekt', text: TEXT_DEFEKT, detail: e.text } };
    return fehl(400, 'korrektur_ungueltig', `${e.code}: ${e.text}`);   // a rule code of the contract; the text names it
  }
  ctx.log({ typ: 'inhalt_fehler', fehler: (e as Error)?.message ?? String(e) });
  return { code: 500, j: { fehler: 'intern', text: 'internal server error', detail: (e as Error)?.message ?? String(e) } };
}

const istArt = (a: string): a is Art => ARTEN_LISTE.includes(a);
const istBereich = (b: unknown): b is [number, number] => Array.isArray(b) && b.length === 2 && b.every((x) => typeof x === 'number' && Number.isFinite(x));

export function inhaltBereich(k: BereichKontext, zugang: ProjZugang, o: InhaltOptionen = {}): Bereich & { analyse: InhaltAnalyse } {
  const ablage = o.ablage ?? new InhaltAblage();
  const inhalt = o.inhalt ?? new InhaltZugang({ ablage });
  const analyse = o.analyse ?? keineAnalyse;
  const sendeStand = (): void => k.verteile({ a: 'proj', f: { inhalt: analyse.stand() } });
  analyse.beiStand?.((stand) => k.verteile({ a: 'proj', f: { inhalt: stand } }));

  const antworte = async (a: http.ServerResponse, f: () => Antwort | Promise<Antwort>): Promise<void> => {
    let r: Antwort;
    try { r = await f(); } catch (e) { r = alsFehler(e, k); }
    json(a, r.code, r.j);
  };
  const leseKoerper = async (q: http.IncomingMessage): Promise<Record<string, unknown> | Antwort> => {
    // 1 MiB: a correction carries every beat of a long track
    try { return await leseGross(q); } catch { return fehl(400, 'argument_ungueltig', 'unreadable request body (no valid JSON object)'); }
  };
  const istAntwort = (x: Record<string, unknown> | Antwort): x is Antwort => typeof x.code === 'number' && typeof x.j === 'object' && x.j !== null && 'fehler' in (x.j as object);
  const nurFelder = (d: Record<string, unknown>, erlaubt: readonly string[]): Antwort | null => {
    const fremd = Object.keys(d).filter((x) => !erlaubt.includes(x));
    return fremd.length ? fehl(400, 'argument_ungueltig', `unknown field ${fremd[0]}; this request takes: ${erlaubt.join(', ')}`) : null;
  };
  const loese = (p: string): Promise<string> => ablage.loese(p);

  const routen: Route[] = [
    { methode: 'GET', pfad: '/inhalt/analyse', schutz: 'offen', handler: (_q, a) => json(a, 200, { laeuft: analyse.laeuft(), stand: analyse.stand() }) },
    { methode: 'POST', pfad: '/inhalt/analyse', schutz: 'fremdePost', handler: (q, a) => antworte(a, async () => {
      const d = await leseKoerper(q);
      if (istAntwort(d)) return d;
      const fremd = nurFelder(d, ['clip_id', 'sha', 'arten']);
      if (fremd) return fremd;
      if ((typeof d.clip_id === 'string') === (typeof d.sha === 'string')) return fehl(400, 'argument_ungueltig', 'exactly one of clip_id and sha is required (a string)');
      let arten: Art[] | undefined;
      if (d.arten !== undefined) {
        if (!Array.isArray(d.arten) || d.arten.length === 0) return fehl(400, 'argument_ungueltig', 'arten: a non-empty list of kinds');
        for (const x of d.arten) {
          if (typeof x !== 'string' || !istArt(x)) return fehl(400, 'art_unbekannt', `unknown kind "${String(x)}"`);
          if (!ERZEUGTE_ARTEN.includes(x)) return fehl(400, 'art_unbekannt', `kind "${x}" has no producer yet; the job takes: ${ERZEUGTE_ARTEN.join(', ')}`);
        }
        arten = [...new Set(d.arten as Art[])];
      }
      let sha: string; let pfad: string | null;
      if (typeof d.clip_id === 'string') {
        const offen = zugang.offen();
        if (!offen) return fehl(409, 'kein_projekt', 'no project is open');
        const g = sucheClip(offen.projekt, d.clip_id);
        if (!g) return fehl(404, 'clip_unbekannt', `no clip ${d.clip_id} in the open project`);
        if (g.clip.art !== 'audio') return fehl(409, 'kein_audioclip', `clip ${d.clip_id} is not an audio clip`);
        sha = g.clip.quelle.sha256;
        if (!VOLL_SHA.test(sha)) return fehl(409, 'quelle_fehlt', 'the clip names no source file');
        pfad = o.quellPfad ? o.quellPfad(sha, g.clip.quelle.pfad_hinweis) : null;
      } else {
        sha = await loese(d.sha as string);
        const q0 = ((await inhalt.zusammenfassung(sha)).quelle ?? null) as { erster_pfad?: unknown } | null;
        pfad = typeof q0?.erster_pfad === 'string' ? q0.erster_pfad : null;
      }
      if (pfad === null || !fs.existsSync(pfad)) return fehl(409, 'quelle_fehlt', 'the source file of this content cannot be found');
      const r = analyse.starte({ sha, pfad, ...(arten ? { arten } : {}), ...(typeof d.clip_id === 'string' ? { clip_id: d.clip_id } : {}), grund: k.quelle() === 'cypher' ? 'hand' : 'seite' });
      if ('fehler' in r) {
        if (r.fehler === 'analyse_fehlt') return fehl(503, 'analyse_fehlt', 'the analysis job is not available in this build');
        return fehl(409, r.fehler, r.fehler === 'analyse_laeuft' ? 'an analysis is already running' : 'a recording is running: analysis waits until it ends');
      }
      sendeStand();
      return { code: 200, j: { ok: true, auftrag_id: r.auftrag_id, sha } };
    }) },
    { methode: 'POST', pfad: '/inhalt/analyse/abbrechen', schutz: 'fremdePost', handler: (q, a) => antworte(a, async () => {
      const d = await leseKoerper(q);
      if (istAntwort(d)) return d;
      const fremd = nurFelder(d, []);
      if (fremd) return fremd;
      const abgebrochen = analyse.abbrechen();
      sendeStand();
      return { code: 200, j: { ok: true, abgebrochen } };
    }) },
    { methode: 'GET', pfad: ist(RE_QUELLE), schutz: 'offen', handler: (_q, a, url) => antworte(a, async () => {
      const sha = await loese(teil(RE_QUELLE, url.pathname, 1));
      return { code: 200, j: { ...(await inhalt.zusammenfassung(sha)) } };
    }) },
    { methode: 'GET', pfad: ist(RE_ART), schutz: 'offen', handler: (_q, a, url) => antworte(a, async () => {
      const art = teil(RE_ART, url.pathname, 2);
      if (!istArt(art)) return fehl(400, 'art_unbekannt', `unknown kind "${art}"`);
      const s = url.searchParams.get('schicht');
      if (s !== null && s !== 'erkannt' && s !== 'korrektur') return fehl(400, 'argument_ungueltig', 'schicht: erkannt or korrektur');
      const sha = await loese(teil(RE_ART, url.pathname, 1));
      const x = await inhalt.lies(sha, art, s ? { schicht: s } : {});
      if (x === null) return fehl(404, 'inhalt_unbekannt', `no ${s ?? 'content'} for ${art} of ${sha.slice(0, 16)}`);
      return { code: 200, j: { ...x } };
    }) },
    { methode: 'POST', pfad: ist(RE_KORREKTUR), schutz: 'fremdePost', handler: (q, a, url) => antworte(a, async () => {
      const art = teil(RE_KORREKTUR, url.pathname, 2);
      if (!istArt(art)) return fehl(400, 'art_unbekannt', `unknown kind "${art}"`);
      const d = await leseKoerper(q);
      if (istAntwort(d)) return d;
      const zurueck = d.zuruecknehmen === true;
      const fremd = nurFelder(d, zurueck ? ['bereich', 'zuruecknehmen'] : ['bereich', 'eintraege', 'grad', 'von']);
      if (fremd) return fremd;
      if (d.zuruecknehmen !== undefined && !zurueck) return fehl(400, 'argument_ungueltig', 'zuruecknehmen: true or absent');
      if (!('bereich' in d) || (d.bereich !== null && !istBereich(d.bereich))) return fehl(400, 'argument_ungueltig', 'bereich: [von_s, bis_s] or null (a single-value kind)');
      const sha = await loese(teil(RE_KORREKTUR, url.pathname, 1));
      const bereich = d.bereich as [number, number] | null;
      if (zurueck) await inhalt.nimmZurueck(sha, art, bereich);
      else {
        if (d.grad !== 'justiert' && d.grad !== 'bestaetigt') return fehl(400, 'korrektur_ungueltig', 'stueck_grad: grad is justiert or bestaetigt');
        if (!Array.isArray(d.eintraege)) return fehl(400, 'korrektur_ungueltig', 'eintraege: a list of entries');
        if (d.von !== undefined && typeof d.von !== 'string') return fehl(400, 'korrektur_ungueltig', 'von: a short name (1 to 64 characters)');
        await inhalt.schreibeKorrektur(sha, art, { bereich, eintraege: d.eintraege, grad: d.grad, von: d.von ?? (k.quelle() === 'cypher' ? 'cypher' : 'andreas') });
      }
      const m = await inhalt.lies(sha, art);
      return { code: 200, j: m ? { ...m } : { art, quelle_sha: sha, leer: true } };   // nothing left (a take-back without a detected layer): leer
    }) },
    { methode: 'GET', pfad: (p) => RE_CLIP.test(p), schutz: 'offen', handler: (_q, a, url) => antworte(a, async () => {
      const id = teil(RE_CLIP, url.pathname, 1);
      let wahl: Art[] | null = null;
      const roh = url.searchParams.get('art');
      if (roh !== null) {
        wahl = roh.split(',').filter((x) => x !== '') as Art[];
        const schlecht = wahl.find((x) => !istArt(x));
        if (schlecht !== undefined || wahl.length === 0) return fehl(400, 'art_unbekannt', `unknown kind "${schlecht ?? roh}"`);
      }
      const offen = zugang.offen();
      if (!offen) return fehl(409, 'kein_projekt', 'no project is open');
      const g = sucheClip(offen.projekt, id);
      if (!g) return fehl(404, 'clip_unbekannt', `no clip ${id} in the open project`);
      if (g.clip.art !== 'audio') return fehl(409, 'kein_audioclip', `clip ${id} is not an audio clip`);
      const sha = g.clip.quelle.sha256;
      const arten: Record<string, unknown> = {};
      if (VOLL_SHA.test(sha)) {
        const tempo = (await inhalt.lies(sha, 'tempo')) as Umschlag | null;
        for (const art of wahl ?? ARTEN) {
          const u = art === 'tempo' ? tempo : ((await inhalt.lies(sha, art)) as Umschlag | null);
          if (u) arten[art] = bereichsSicht(g.clip, clipBpm(offen.projekt, g.clip.start_beat), u, tempo);
        }
      }
      return { code: 200, j: { clip_id: id, quelle_sha: sha, start_beat: g.clip.start_beat, arten } };
    }) },
  ];
  return { name: 'inhalt', analyse, routen: () => routen };
}

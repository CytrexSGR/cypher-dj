// Studio jam stage 2 (plan E4, spec 5.6): TO PRODUCTION. The take list and the song draft of a take or a scene order. The draft is built as a value
// first (every pattern text is evaluated before, in the child processes of pattern_run.ts) and checked with the model's own check; only then is the folder
// of the module copied (without jam.jsonl and undo.jsonl) and the built project written into the copy. The module stays the open project and nothing goes
// to the core; a refusal at any step leaves no folder behind.
import { AblageFehler, type Projekte } from '../../project/storage.ts';
import { laneStart } from '../../project/commands_helpers.ts';
import { baueEntwurf, type StrudelNoten } from '../../project/jam_draft.ts';
import { legeFahrtenAn } from '../../project/jam_ride_lanes.ts';
import { JAM_TAKTE, jamSchleife, schleifenErgebnis } from '../../project/jam_loop.ts';
import type { Projekt, Spur, Ziel } from '../../project/model.ts';
import { pruefeProjekt } from '../../project/model_check_project.ts';
import { wendeMusterAn, type KitKlang } from '../../project/pattern_clip.ts';
import { modulLaenge } from '../../project/werkbank.ts';
import { grundCode } from './mapping.ts';
import { leseTake, szenenFolge, takeListe, type EntwurfQuelle, type Laufend, type SzenenEintrag } from './jam_read.ts';
import { kitKlaenge } from './kits.ts';
import { bkReglerVon } from './bk_controls.ts';
import { musterZiele } from '../../project/pattern_targets.ts';
import { type Anfrage, type Antwort as MusterAntwort, uebersetzeAusCache, vorlauf } from './pattern_run.ts';
import { type Antwort, type Koerper, type Offen, ProjFehler } from './session_helpers.ts';
import { taktBeats } from './szenen_bar.ts';

export const SZENEN_TAKTE_VORGABE = 8;
export const SZENEN_TAKTE_MAX = 64;
const NAME_MAX = 80;   // the longest project name (ablage.kopiere)

export interface ProduktionDeps {
  offen(): Offen | null;
  projekte: Projekte;
  seriell<T>(f: () => Promise<T>): Promise<T>;
  ordner(slug: string): string;
  laufend(): Laufend | undefined;   // the take that is being logged right now and its current bar
}

const ungueltig = (text: string): ProjFehler => new ProjFehler(400, 'argument_ungueltig', { detail: text });
const ganz = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);
// An entry of `szenen`: a scene name, or {szene: name, takte: 1..64} with no other key
const szenenEintrag = (e: unknown): boolean => {
  if (typeof e === 'string') return e !== '';
  if (typeof e !== 'object' || e === null || Array.isArray(e)) return false;
  const o = e as Record<string, unknown>;
  return Object.keys(o).every((x) => x === 'szene' || x === 'takte') && typeof o.szene === 'string' && o.szene !== ''
    && ganz(o.takte) && o.takte >= 1 && o.takte <= SZENEN_TAKTE_MAX;
};

function modul(d: ProduktionDeps): Offen {
  const o = d.offen();
  if (!o || !o.projekt.werkbank) throw new ProjFehler(409, 'kein_modul');
  return o;
}
const modulTakte = (p: Projekt): number => Math.max(1, Math.round(modulLaenge(p) / taktBeats(p.taktart)));

// GET /proj/jam/takes
export function takes(d: ProduktionDeps): Antwort {
  const o = modul(d);
  return { code: 200, j: { takes: takeListe(d.ordner(o.slug), d.laufend(), modulTakte(o.projekt)) } };
}

// The notes of a pattern text on one track as the jam looped them (the cycles 0 .. loop, as `clip_aus_muster` of a draft clip makes them again).
// Every text was evaluated before (vorlauf), so this only reads the cache. A refusal names the track.
export function strudelNotenVon(modul: Projekt, lies: (a: Anfrage) => MusterAntwort = uebersetzeAusCache): StrudelNoten {
  return (code, loopTakte, spur, sieb) => {
    if (!spur) throw new Error('the track of the pattern is missing');
    const abweisen = (grund: string, detail: string): never => { throw new ProjFehler(grundCode(grund), grund, { detail, spur_id: spur.id }); };
    const erg = lies({ code, takte: JAM_TAKTE });
    if (!erg.ok) return abweisen(erg.grund, erg.fehler);
    const kit = spur.geraet?.art === 'intern' && spur.geraet.name === 'kit' ? spur.geraet.kit : null;
    let klaenge: KitKlang[] | null = null;
    if (kit !== null) { klaenge = kitKlaenge(kit); if (klaenge === null) return abweisen('kit_unbekannt', kit); }
    const loop = loopTakte === 0 ? jamSchleife(erg).loop_takte : loopTakte;
    const rund = schleifenErgebnis(erg, loop);
    if (sieb) rund.ereignisse = sieb(rund.ereignisse);
    const r = wendeMusterAn(rund, spur, klaenge, kit, (ziel) => laneStart(spur, ziel as Ziel), undefined,
      musterZiele(modul, spur, bkReglerVon));
    if ('grund' in r) return abweisen(r.grund, r.text);
    const noten = r.noten.map((n) => ({ beat: n.beat, laenge: n.laenge, ton: n.ton, vel: n.vel }));
    const gruende = r.ohne_ziel_gruende ? { ohne_ziel_gruende: r.ohne_ziel_gruende } : {};
    return { noten, loop_takte: loop, huellkurven: r.huellkurven, ohne_ziel: r.ohne_ziel, ...gruende };
  };
}

// The name of the draft; a name that exists (any case) gets (2), (3) ..., the module name is cut so that the whole name fits
function freierName(p: Projekt, rest: string, vorhanden: Set<string>): string {
  const mache = (zusatz: string): string => `${p.name.slice(0, Math.max(1, NAME_MAX - rest.length - zusatz.length))}${rest}${zusatz}`;
  for (let i = 1; ; i++) {
    const n = mache(i === 1 ? '' : ` (${i})`);
    if (!vorhanden.has(n.toLowerCase())) return n;
  }
}

// POST /proj/jam/produktion {take?} | {szenen, takte?}
export async function produktion(d: ProduktionDeps, k: Koerper): Promise<Antwort> {
  const fremd = Object.keys(k).filter((x) => !['take', 'szenen', 'takte'].includes(x));
  if (fremd.length) throw ungueltig(`unknown field ${fremd[0]}; expected take, szenen, takte`);
  if (k.take !== undefined && k.szenen !== undefined) throw ungueltig('give take or szenen, not both');
  if (k.take !== undefined && (!ganz(k.take) || k.take < 1)) throw ungueltig('take: a whole number from 1 expected');
  if (k.takte !== undefined && k.szenen === undefined) throw ungueltig('takte: only with szenen');
  if (k.takte !== undefined && (!ganz(k.takte) || k.takte < 1 || k.takte > SZENEN_TAKTE_MAX)) {
    throw ungueltig(`takte: a whole number from 1 to ${SZENEN_TAKTE_MAX} expected`);
  }
  if (k.szenen !== undefined && (!Array.isArray(k.szenen) || k.szenen.length === 0 || !k.szenen.every(szenenEintrag))) {
    throw ungueltig(`szenen: a list of scene names or {szene, takte} (takte 1 to ${SZENEN_TAKTE_MAX}), at least one, expected`);
  }
  const o = modul(d);
  const ordner = d.ordner(o.slug), takteModul = modulTakte(o.projekt), laufend = d.laufend();
  let q: EntwurfQuelle, rest: string;
  if (k.szenen !== undefined) {
    const f = szenenFolge(o.projekt, k.szenen as SzenenEintrag[], (k.takte as number | undefined) ?? SZENEN_TAKTE_VORGABE);
    if ('grund' in f) throw new ProjFehler(400, 'szene_unbekannt', { detail: f.name });
    q = f; rest = ' scenes';
  } else {
    const liste = takeListe(ordner, laufend, takteModul);
    const nr = (k.take as number | undefined) ?? liste[liste.length - 1]?.take;
    const g = nr === undefined ? null : leseTake(ordner, nr, takteModul, laufend);
    if (g === null) throw new ProjFehler(404, 'kein_take');
    q = g; rest = ` take ${nr}`;
  }
  // every text of the source is evaluated first, in the child processes; the build below only reads what they answered
  const anfragen: Anfrage[] = [];
  for (const s of q.staende) if (s.stand.quelle === 'strudel') anfragen.push({ code: s.stand.code, takte: JAM_TAKTE });
  await vorlauf(anfragen);
  return d.seriell(async () => {
    if (d.offen() !== o) throw new ProjFehler(409, 'projekt_gewechselt');
    let gebaut: Projekt;
    const gruende: Record<string, Record<string, string>> = {};
    const merke = (id: string, g: Record<string, string>): void => { gruende[id] = { ...gruende[id], ...g }; };
    let hinweise: string[];
    try {
      gebaut = baueEntwurf(o.projekt, q, strudelNotenVon(o.projekt), merke);
      hinweise = [...(q.hinweise ?? []), ...legeFahrtenAn(gebaut, q)];
    } catch (e) {
      if (e instanceof ProjFehler) throw e;
      throw new ProjFehler(500, 'entwurf_ungueltig', { detail: (e as Error).message });
    }
    const name = freierName(o.projekt, rest, new Set(d.projekte.liste().map((x) => x.name.toLowerCase())));
    const g = pruefeProjekt(JSON.parse(JSON.stringify({ ...gebaut, name })));
    if ('fehler' in g) throw new ProjFehler(500, 'entwurf_ungueltig', { detail: g.fehler });
    try {
      const neu = d.projekte.kopiere(o.slug, name, g.projekt);   // a failure inside removes the new folder again
      const mitGruenden = Object.keys(gruende).length ? { ohne_ziel_gruende: gruende } : {};
      return { code: 200, j: { slug: neu.slug, name: neu.projekt.name, takte: q.takte, hinweise, ...mitGruenden } };
    } catch (e) {
      if (e instanceof AblageFehler) throw e;
      throw new ProjFehler(500, 'entwurf_ungueltig', { detail: (e as Error).message });
    }
  });
}

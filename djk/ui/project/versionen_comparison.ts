// Versions diff (wave 27 P3): what changed between two states of a project, in project terms. Pure: two projects in, one compact summary out.
// The comparison is the one the undo history and the restore use (`unterschied` of patch.ts): its operations say WHICH tracks, groups, returns and
// fields differ; this module reads the old and new values from the two states and names them. There is no second walker over the model.
// Fields: gleich, zeile, tempo_bpm?, taktart?, tonart?, laenge_takte?, spuren? {neu, weg, umbenannt}, geaendert? (one entry per track, group, return and
// master with only the fields that changed), marker?, weiteres? (other top level fields), mehr? (the count behind every cut list).
// A field is present only when it says something. A normal project stays under VERGLEICH_BYTES: lists are cut with a count in `mehr`.
import type { Clip, Geraet, Insert, Projekt, Send } from './model.ts';
import { zaehlText } from '../public/format_text.js';
import { tonartText } from '../public/harmonie.js';
import { type Op, unterschied } from './patch.ts';
import { EXTERN_OPTIONS } from './external.ts';

export const VERGLEICH_BYTES = 4096;
const ARTEN: Record<string, string> = { spuren: 'track', gruppen: 'group', returns: 'return', master: 'master' };   // top level key -> strand kind
const GRENZEN = [8, 4, 2, 1, 0];   // list lengths tried in turn until the answer fits
interface AltNeu<T> { alt: T; neu: T }
type Strang = { id: string; name?: string; fader_db: number; pan: number; mute: boolean; solo?: boolean; sends?: Send[]; inserts?: Insert[];
  automation?: { id: string; ziel: string }[] };
type Mehr = Record<string, number>;
interface Posten { punkte: number; text: string }   // a change with its weight: the line `zeile` names the three heaviest
type Eintrag = Record<string, unknown>;

export interface Vergleich {
  gleich: boolean; zeile: string;
  tempo_bpm?: AltNeu<number>; taktart?: AltNeu<string>; tonart?: AltNeu<string>; laenge_takte?: AltNeu<number>;
  spuren?: { neu?: { id: string; name: string }[]; weg?: { id: string; name: string }[]; umbenannt?: { id: string; alt: string; neu: string }[] };
  geaendert?: Eintrag[];
  marker?: { neu?: string[]; weg?: string[]; geaendert?: number };
  weiteres?: string[];
  mehr?: Mehr;
}

const segmente = (pfad: string): string[] => pfad.split('/').slice(1).map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
const rund = (x: number): number => Math.round(x * 100) / 100;
const verschieden = (x: unknown, y: unknown): boolean => JSON.stringify(x) !== JSON.stringify(y);
const endeBeats = (p: Projekt): number => p.spuren.reduce((m, s) => s.clips.reduce((n, c) => Math.max(n, c.start_beat + c.laenge_beats), m), 0);

type Knoepfe = { parameter?: Record<string, number> };
function geraetText(g: Geraet | undefined): string {
  if (!g) return 'none';
  if (g.art === 'rack') return `rack of ${g.glieder.length}`;
  if (g.art === 'external') return `ext:${g.device}${EXTERN_OPTIONS.filter((k) => k in g).map((k) => ` ${k} ${String(g[k as keyof typeof g])}`).join('')}`;
  if (g.art === 'wirt') return g.name === 'surge' ? `surge${g.patch ? `:${g.patch}` : ''}` : `plugin${g.plugin ? `:${g.plugin.uid}` : ''}`;
  return g.name === 'kit' ? `kit:${g.kit}` : g.name === 'bk' ? `bk:${g.graph}` : g.name;
}
/** The title of a graph, the name itself when it has none of its own. */
export type TitleOf = (graph: string) => string;
// an instrument graph with a title is called by it; every other device keeps its one word (rb338, kit:<name>, bk:<graph>)
function called(g: Geraet | undefined, titleOf: TitleOf): string {
  if (g?.art === 'intern' && g.name === 'bk' && titleOf(g.graph) !== g.graph) return titleOf(g.graph);
  return geraetText(g);
}
// how many device knobs differ (same device, other values)
function knoepfeUnterschied(a: Geraet | undefined, b: Geraet | undefined): number {
  const pa = (a as Knoepfe | undefined)?.parameter ?? {}, pb = (b as Knoepfe | undefined)?.parameter ?? {};
  return [...new Set([...Object.keys(pa), ...Object.keys(pb)])].filter((k) => pa[k] !== pb[k]).length;
}
const kettenText = (l: readonly Insert[] | undefined): string[] => (l ?? []).map((i) => (i.an ? i.art : `${i.art}(off)`));
const sendsText = (l: readonly Send[] | undefined): Record<string, number> => Object.fromEntries((l ?? []).map((s) => [s.id, s.db]));
const kappe = <T>(liste: readonly T[], grenze: number, feld: string, mehr: Mehr): T[] => {
  if (liste.length > grenze) mehr[feld] = liste.length - grenze;
  return liste.slice(0, grenze);
};

// {neu?, weg?}: the two lists of a field, each only when not empty and cut at `grenze` with the count in `mehr`
const neuWeg = <T>(neu: readonly T[], weg: readonly T[], grenze: number, feld: string, mehr: Mehr): { neu?: T[]; weg?: T[] } => ({
  ...(neu.length ? { neu: kappe(neu, grenze, `${feld}.neu`, mehr) } : {}), ...(weg.length ? { weg: kappe(weg, grenze, `${feld}.weg`, mehr) } : {}),
});

/** What changed from `alt` to `neu`. The answer is cut (shorter lists, counts in `mehr`) until it fits VERGLEICH_BYTES. */
export function vergleicheVersionen(alt: Projekt, neu: Projekt, titleOf: TitleOf = (g) => g): Vergleich {
  const ops = unterschied(alt, neu);
  let v = bauen(alt, neu, ops, GRENZEN[0], titleOf);
  for (const g of GRENZEN.slice(1)) {
    if (JSON.stringify(v).length <= VERGLEICH_BYTES) break;
    v = bauen(alt, neu, ops, g, titleOf);
  }
  return v;
}

// every strand of a project by id: tracks, groups, returns and the master
const straenge = (p: Projekt): Map<string, { art: string; strang: Strang }> => new Map<string, { art: string; strang: Strang }>([
  ...p.spuren.map((s) => [s.id, { art: 'track', strang: s as Strang }] as [string, { art: string; strang: Strang }]),
  ...(p.gruppen ?? []).map((g) => [g.id, { art: 'group', strang: g as Strang }] as [string, { art: string; strang: Strang }]),
  ...(p.returns ?? []).map((r) => [r.id, { art: 'return', strang: r as Strang }] as [string, { art: string; strang: Strang }]),
  ...(p.master ? [['master', { art: 'master', strang: p.master as unknown as Strang }] as [string, { art: string; strang: Strang }]] : []),
]);

function bauen(alt: Projekt, neu: Projekt, ops: readonly Op[], grenze: number, titleOf: TitleOf): Vergleich {
  const mehr: Mehr = {}, posten: Posten[] = [], weiteres = new Set<string>();
  const sa = straenge(alt), sn = straenge(neu);
  const felder = new Map<string, Set<string>>();   // strand id -> the fields below it that differ ('+' added, '-' removed)
  let markerOps = false;
  for (const op of ops) {
    const s = segmente(op.pfad), kopf = s[0];
    if (kopf === 'tempo_bpm' || kopf === 'taktart' || kopf === 'tonart') continue;   // read directly below
    if (kopf === 'marker') { markerOps = true; continue; }
    if (kopf !== 'spuren' && kopf !== 'gruppen' && kopf !== 'returns' && kopf !== 'master') { weiteres.add(kopf); continue; }
    const id = kopf === 'master' ? 'master' : s[1], rest = kopf === 'master' ? s.slice(1) : s.slice(2);
    if (id === undefined) {   // the whole list was added, removed or replaced (a project without returns gets its first one): every id by its side
      for (const i of new Set([...sa.keys(), ...sn.keys()])) {
        const f = felder.get(i) ?? new Set<string>();
        if (!sa.has(i) && ARTEN[kopf] === sn.get(i)?.art) f.add('+'); else if (!sn.has(i) && ARTEN[kopf] === sa.get(i)?.art) f.add('-'); else continue;
        felder.set(i, f);
      }
      continue;
    }
    const f = felder.get(id) ?? new Set<string>();
    felder.set(id, f);
    if (rest.length === 0) { if (op.op !== 'move') f.add(op.op === 'add' ? '+' : '-'); } else f.add(rest[0]);
  }

  const aus: Vergleich = { gleich: ops.length === 0, zeile: '' };
  const neueSpuren: { id: string; name: string }[] = [], wegSpuren: { id: string; name: string }[] = [];
  const umbenannt: { id: string; alt: string; neu: string }[] = [];
  const geaendert: Eintrag[] = [];
  for (const [id, f] of felder) {
    const a = sa.get(id), n = sn.get(id);
    const kam = f.has('+') && n, ging = f.has('-') && a;
    if (kam || ging) {
      const x = (kam ? n : a)!;
      const name = x.strang.name ?? id;
      if (x.art === 'track') (kam ? neueSpuren : wegSpuren).push({ id, name });
      else geaendert.push({ art: x.art, id, name, [kam ? 'neu' : 'weg']: true });
      posten.push({ punkte: x.art === 'track' ? 10 : 6, text: `${x.art} ${name} ${kam ? 'added' : 'removed'}` });
      continue;
    }
    if (!a || !n) continue;
    const e = strangAenderung(alt, neu, id, a, n, f, grenze, mehr, posten, titleOf);
    if (e.umbenannt) umbenannt.push(e.umbenannt);
    if (e.eintrag) geaendert.push(e.eintrag);
  }
  if (neueSpuren.length || wegSpuren.length || umbenannt.length) {
    aus.spuren = { ...neuWeg(neueSpuren, wegSpuren, grenze, 'spuren', mehr),
      ...(umbenannt.length ? { umbenannt: kappe(umbenannt, grenze, 'spuren.umbenannt', mehr) } : {}) };
  }
  if (geaendert.length) aus.geaendert = kappe(geaendert, grenze, 'geaendert', mehr);
  if (markerOps) markerBericht(alt, neu, aus, grenze, mehr, posten);
  kopfBericht(alt, neu, aus, posten);
  if (weiteres.size) aus.weiteres = kappe([...weiteres], grenze, 'weiteres', mehr);
  if (Object.keys(mehr).length) aus.mehr = mehr;
  aus.zeile = aus.gleich ? 'no difference' : posten.length
    ? [...posten].sort((x, y) => y.punkte - x.punkte).slice(0, 3).map((p) => p.text).join('; ')
    : `only ${[...weiteres].slice(0, 3).join(', ') || 'other'} fields differ`;
  return aus;
}

// tempo, meter, key and the arrangement length
function kopfBericht(alt: Projekt, neu: Projekt, aus: Vergleich, posten: Posten[]): void {
  if (alt.tempo_bpm !== neu.tempo_bpm) {
    aus.tempo_bpm = { alt: alt.tempo_bpm, neu: neu.tempo_bpm };
    posten.push({ punkte: 8, text: `tempo ${alt.tempo_bpm} to ${neu.tempo_bpm} BPM` });
  }
  if (verschieden(alt.taktart, neu.taktart)) {
    aus.taktart = { alt: alt.taktart.join('/'), neu: neu.taktart.join('/') };
    posten.push({ punkte: 6, text: `meter ${aus.taktart.alt} to ${aus.taktart.neu}` });
  }
  if (verschieden(alt.tonart, neu.tonart)) {
    aus.tonart = { alt: alt.tonart ? tonartText(alt.tonart) : 'none', neu: neu.tonart ? tonartText(neu.tonart) : 'none' };
    posten.push({ punkte: 6, text: `key ${aus.tonart.alt} to ${aus.tonart.neu}` });
  }
  const la = endeBeats(alt) / alt.taktart[0], ln = endeBeats(neu) / neu.taktart[0];
  if (Math.abs(la - ln) > 1e-9) {
    aus.laenge_takte = { alt: rund(la), neu: rund(ln) };
    posten.push({ punkte: 5, text: `arrangement ${rund(la)} to ${zaehlText(rund(ln), 'bar')}` });
  }
}

function markerBericht(alt: Projekt, neu: Projekt, aus: Vergleich, grenze: number, mehr: Mehr, posten: Posten[]): void {
  const ma = alt.marker ?? [], mn = neu.marker ?? [];
  const neuL = mn.filter((m) => !ma.some((x) => x.id === m.id)).map((m) => m.name);
  const wegL = ma.filter((m) => !mn.some((x) => x.id === m.id)).map((m) => m.name);
  const anders = mn.filter((m) => ma.some((x) => x.id === m.id && verschieden(x, m))).length;
  if (!neuL.length && !wegL.length && !anders) return;
  aus.marker = { ...neuWeg(neuL, wegL, grenze, 'marker', mehr), ...(anders ? { geaendert: anders } : {}) };
  posten.push({ punkte: 1 + neuL.length + wegL.length + anders, text: `markers ${neuL.length} added, ${wegL.length} removed, ${anders} changed` });
}

// what changed on one strand that exists in both states: values with old and new, the insert chain, sends, device, automation lanes, clips
function strangAenderung(alt: Projekt, neu: Projekt, id: string, a: { art: string; strang: Strang }, n: { art: string; strang: Strang }, f: Set<string>,
    grenze: number, mehr: Mehr, posten: Posten[], titleOf: TitleOf): { eintrag: Eintrag | null; umbenannt: { id: string; alt: string; neu: string } | null } {
  const name = n.strang.name ?? id;
  const e: Eintrag = {};
  let umbenannt: { id: string; alt: string; neu: string } | null = null;
  if (f.has('name') && a.strang.name !== n.strang.name) {
    umbenannt = { id, alt: a.strang.name ?? id, neu: name };
    posten.push({ punkte: 3, text: `${umbenannt.alt} renamed ${name}` });
  }
  for (const k of ['fader_db', 'pan', 'mute', 'solo'] as const) {
    if (!f.has(k) || a.strang[k] === n.strang[k]) continue;
    e[k] = { alt: a.strang[k] ?? false, neu: n.strang[k] ?? false };
    posten.push({ punkte: 1, text: `${name} ${k} ${a.strang[k] ?? false} to ${n.strang[k] ?? false}` });
  }
  if (f.has('sends')) {
    e.sends = { alt: sendsText(a.strang.sends), neu: sendsText(n.strang.sends) };
    posten.push({ punkte: 1, text: `${name} sends changed` });
  }
  if (f.has('inserts') || f.has('rack')) {
    const ka = kettenText(a.strang.inserts), kn = kettenText(n.strang.inserts);
    e.inserts = { alt: ka, neu: kn };
    posten.push({ punkte: 4, text: `${name} insert chain ${ka.join('+') || 'empty'} to ${kn.join('+') || 'empty'}` });
  }
  if (f.has('automation')) {
    const la = a.strang.automation ?? [], ln = n.strang.automation ?? [];
    const neuL = ln.filter((l) => !la.some((x) => x.id === l.id)).map((l) => l.ziel);
    const wegL = la.filter((l) => !ln.some((x) => x.id === l.id)).map((l) => l.ziel);
    if (neuL.length || wegL.length) {
      e.automation = neuWeg(neuL, wegL, grenze, `${id}.automation`, mehr);
      posten.push({ punkte: 2, text: `${name} automation ${zaehlText(neuL.length, 'lane')} added, ${wegL.length} removed` });
    } else e.automation_punkte_geaendert = true;
  }
  const sp = alt.spuren.find((s) => s.id === id), sq = neu.spuren.find((s) => s.id === id);
  if (sp && sq && f.has('geraet')) {
    const ga = geraetText(sp.geraet), gn = geraetText(sq.geraet), k = ga === gn ? knoepfeUnterschied(sp.geraet, sq.geraet) : 0;
    const sa = called(sp.geraet, titleOf), sb = called(sq.geraet, titleOf);   // what a person reads; the difference is decided on the ids
    e.geraet = { alt: sa, neu: sb, ...(k ? { parameter_geaendert: k } : {}) };
    posten.push({ punkte: 5, text: ga === gn ? `${name} sound changed (${zaehlText(k, 'knob')})` : `${name} device ${sa} to ${sb}` });
  }
  if (sp && sq && f.has('clips')) {
    const c = clipsBericht(sp.clips, sq.clips, grenze, `${id}.clips`, mehr);
    if (Object.keys(c.bericht).length) e.clips = c.bericht;
    for (const p of c.posten) posten.push({ punkte: p.punkte, text: `${name}: ${p.text}` });
  }
  const bekannt = ['name', 'fader_db', 'pan', 'mute', 'solo', 'sends', 'inserts', 'rack', 'geraet', 'automation', 'clips', '+', '-'];
  const sonst = [...f].filter((k) => !bekannt.includes(k));
  if (sonst.length) e.weiteres = kappe(sonst, grenze, `${id}.weiteres`, mehr);
  return { eintrag: Object.keys(e).length ? { art: n.art, id, name, ...e } : null, umbenannt };
}

// the clips of one track by id: added, removed, moved (start beat) and changed (notes, length, any other field)
function clipsBericht(a: readonly Clip[], n: readonly Clip[], grenze: number, feld: string, mehr: Mehr): { bericht: Eintrag; posten: Posten[] } {
  const ca = new Map(a.map((c) => [c.id, c])), cn = new Map(n.map((c) => [c.id, c]));
  const neuL = n.filter((c) => !ca.has(c.id)).map((c) => c.id), wegL = a.filter((c) => !cn.has(c.id)).map((c) => c.id);
  const bewegt: { id: string; von_beat: number; nach_beat: number }[] = [];
  const geaendert: { id: string; noten?: AltNeu<number>; laenge_beats?: AltNeu<number>; weiteres?: string[] }[] = [];
  for (const y of n) {
    const x = ca.get(y.id);
    if (!x) continue;
    if (x.start_beat !== y.start_beat) bewegt.push({ id: y.id, von_beat: x.start_beat, nach_beat: y.start_beat });
    const e: { id: string; noten?: AltNeu<number>; laenge_beats?: AltNeu<number>; weiteres?: string[] } = { id: y.id };
    if (x.art === 'midi' && y.art === 'midi' && verschieden(x.noten, y.noten)) e.noten = { alt: x.noten.length, neu: y.noten.length };
    if (x.laenge_beats !== y.laenge_beats) e.laenge_beats = { alt: x.laenge_beats, neu: y.laenge_beats };
    const SONST_NICHT = ['id', 'start_beat', 'noten', 'laenge_beats', 'naechste_noten_id'];
    const sonst = [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => !SONST_NICHT.includes(k))
      .filter((k) => verschieden((x as unknown as Eintrag)[k], (y as unknown as Eintrag)[k]));
    if (sonst.length) e.weiteres = sonst;
    if (e.noten || e.laenge_beats || e.weiteres) geaendert.push(e);
  }
  const bericht: Eintrag = {};
  if (neuL.length) bericht.neu = kappe(neuL, grenze, `${feld}.neu`, mehr);
  if (wegL.length) bericht.weg = kappe(wegL, grenze, `${feld}.weg`, mehr);
  if (bewegt.length) bericht.verschoben = kappe(bewegt, grenze, `${feld}.verschoben`, mehr);
  if (geaendert.length) bericht.geaendert = kappe(geaendert, grenze, `${feld}.geaendert`, mehr);
  const posten: Posten[] = [];
  if (neuL.length) posten.push({ punkte: 3 * neuL.length, text: `${zaehlText(neuL.length, 'clip')} added` });
  if (wegL.length) posten.push({ punkte: 3 * wegL.length, text: `${zaehlText(wegL.length, 'clip')} removed` });
  if (bewegt.length) posten.push({ punkte: 2 * bewegt.length, text: `${zaehlText(bewegt.length, 'clip')} moved` });
  if (geaendert.length) posten.push({ punkte: 2 * geaendert.length, text: `${zaehlText(geaendert.length, 'clip')} changed` });
  return { bericht, posten };
}

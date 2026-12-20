// The cleanup of leftover groups of the live container (registered by areas/proj/area.ts):
//   GET  /proj/verwaist                  -> {rev, gruppen: VerwaisteGruppe[], summe}   the dry run: every top group no place holds, with its tracks, returns,
//        patterns and the verdict `entfernbar` or `behalten` (+ `grund`). Changes nothing.
//   POST /proj/verwaist/raeumen {rev, gruppen?: string[]}   the real run: removes every `entfernbar` group (or the named ones; a named group that stays
//        or is held by a place is refused) with its tracks and returns, as ONE undo step labelled `Clean up leftovers`, `rev` checked. A machine with
//        patterns is saved as a box first (hint `maschine_gesichert`). Answers {rev, entfernt: [{gruppe_id, name, art, spuren, returns, zellen, noten}],
//        hinweise?, kern?}.
// Pure parts: `verwaistSicht(zugang)` and `verwaistRaeumen(zugang, d, quelle)` take the ProjZugang, so tests need no server.
import type { Route } from '../../http/router.ts';
import { verwaisteGruppen, type VerwaisteGruppe } from '../../project/verwaist.ts';
import { ProjFehler, type Antwort } from './session.ts';
import type { ProjZugang } from './area.ts';

type Quelle = 'andreas' | 'cypher';
const ungueltig = (text: string): never => { throw new ProjFehler(400, 'argument_ungueltig', { detail: text }); };

function liveOffen(zugang: ProjZugang) {
  const o = zugang.offen();
  if (!o) throw new ProjFehler(409, 'kein_projekt');
  if (!o.projekt.live || !o.projekt.plaetze) throw new ProjFehler(409, 'kein_liveprojekt', { text: 'places belong to the live container' });
  return o;
}

export function verwaistSicht(zugang: ProjZugang): Antwort {
  const o = liveOffen(zugang);
  const gruppen = verwaisteGruppen(o.projekt);
  const summe = { entfernbar: 0, behalten: 0, gruppen: 0, spuren: 0, returns: 0, zellen: 0, noten: 0, clips: 0 };
  for (const g of gruppen) {
    summe[g.urteil]++;
    if (g.urteil !== 'entfernbar') continue;
    summe.gruppen += g.gruppen.length; summe.spuren += g.spuren.length; summe.returns += g.returns.length;
    summe.zellen += g.zellen; summe.noten += g.noten; summe.clips += g.clips;
  }
  return { code: 200, j: { rev: o.projekt.rev, gruppen, summe } };
}

const kurz = (g: VerwaisteGruppe) => ({ gruppe_id: g.gruppe_id, name: g.name, art: g.art, spuren: g.spuren.length, returns: g.returns.length,
  zellen: g.zellen, noten: g.noten });

export async function verwaistRaeumen(zugang: ProjZugang, d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
  for (const k of Object.keys(d)) if (k !== 'rev' && k !== 'gruppen') throw new ProjFehler(400, 'argument_unbekannt', { detail: k });
  if (typeof d.rev !== 'number' || !Number.isInteger(d.rev)) ungueltig('rev: the revision of the project expected (GET /proj/verwaist answers it)');
  if (d.gruppen !== undefined && (!Array.isArray(d.gruppen) || d.gruppen.length === 0 || d.gruppen.some((x) => typeof x !== 'string' || x === '')))
    ungueltig('gruppen: a non-empty list of group IDs expected');
  const o = liveOffen(zugang);
  const vorher = verwaisteGruppen(o.projekt);
  const ziel = d.gruppen === undefined ? vorher.filter((g) => g.urteil === 'entfernbar') : vorher.filter((g) => (d.gruppen as string[]).includes(g.gruppe_id));
  const a = await zugang.aendern({ rev: d.rev, label: 'Clean up leftovers',
    befehle: [{ befehl: 'verwaist_raeumen', ...(d.gruppen !== undefined ? { gruppe_ids: d.gruppen } : {}) }] }, quelle);
  if (a.code !== 200) return a;
  const j = a.j as { rev: number; hinweise?: unknown[]; kern?: Record<string, unknown> };
  return { code: 200, j: { rev: j.rev, entfernt: ziel.map(kurz), ...(j.hinweise ? { hinweise: j.hinweise } : {}), ...(j.kern ? { kern: j.kern } : {}) } };
}

export interface VerwaistRouten {
  zugang: ProjZugang;
  lies(pfad: string, f: (url: URL) => Antwort): Route;
  schreib(pfad: string, f: (d: Record<string, unknown>, quelle: Quelle) => Promise<Antwort>, kurz?: null): Route;
}
export function verwaistRouten(o: VerwaistRouten): Route[] {
  return [
    { ...o.lies('/proj/verwaist', () => verwaistSicht(o.zugang)),
      nurAgent: 'Absicht: the dry run of the leftover cleanup is for the agent; the page shows places' },
    { ...o.schreib('/proj/verwaist/raeumen', (d, quelle) => verwaistRaeumen(o.zugang, d, quelle)),
      nurAgent: 'Absicht: the leftover cleanup of an older project is run by the agent, the page has no caller' },
  ];
}

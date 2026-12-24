// Groovebox plan 1 task 8: the migration of old machines on every open of the live container (pure, nothing is written here).
// An rb338 machine of an older project has one unit, no strips and a German group name `MASCHINE <n>`. The list of commands made here gives it
// its second unit (`maschine_einheit_neu`), the strips of the whole machine (`kanalAnlegenBefehle`: DIST, PCF, COMP on every strand, the DELAY
// return) and the English group name; the session runs the list as ONE undo step, so a migrated machine never needs a structural write while it
// plays. A group the user renamed keeps its name. A machine that is complete and named in English gives an empty list.
import { PRO_BEFEHL, type Kontext } from './commands_helpers.ts';
import { RB_EINHEITEN, type Projekt } from './model.ts';
import { pultPlaceIds } from '../../contract/pult.ts';
import { kanalAnlegenBefehle, type Befehl } from './machine_channel_anlegen.ts';

export const MIGRATION_LABEL = 'Machines: two RB-338 units';
// automatic names that count the place: the old German one and the numbered English ones; a group on a place is named by its letter
const ALTER_NAME = /^(MASCHINE|MACHINE|SEQ) [1-9]$/;

export function maschinenMigration(p: Projekt): Befehl[] {
  if (!p.live || !p.plaetze) return [];
  const out: Befehl[] = [];
  const arbeit = structuredClone(p);           // every command is applied here, so the next one (and the strip ids) see the state it finds live
  const ctx: Kontext = { quelle: 'andreas' };
  const tu = (b: Befehl): void => { out.push(b); PRO_BEFEHL[b.befehl as string](arbeit, b, ctx); };
  arbeit.plaetze!.forEach((e, i) => {
    const platz = i + 1;
    if (e.typ !== 'maschine' && e.typ !== 'seq') return;
    const g = (arbeit.gruppen ?? []).find((x) => x.id === e.gruppe && (e.typ === 'seq' ? x.seq : x.maschine));
    if (!g) return;
    const rb = g.maschine?.typ === 'rb338';
    if (rb && arbeit.spuren.filter((s) => s.ausgang?.id === g.id).length < RB_EINHEITEN) tu({ befehl: 'maschine_einheit_neu', platz });
    const alt = ALTER_NAME.exec(g.name)?.[1];
    if (alt !== undefined) tu({ befehl: 'gruppenspur_aendern', gruppe_id: g.id, name: `${alt === 'SEQ' ? 'SEQ' : 'MACHINE'} ${pultPlaceIds[platz - 1]}` });
    if (rb) for (const b of kanalAnlegenBefehle(arbeit, g, ctx, platz)) tu(b);
  });
  return out;
}

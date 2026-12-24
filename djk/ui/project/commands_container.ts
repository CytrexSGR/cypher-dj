// Container commands (container core M3): which kind of thing sits in each place of the live container (`plaetze`), the strom tracks of the
// strudel module, and their sends. A place change is one command, so one undo step and one playback swap. A SEQ deck and the strudel module
// are parked, never deleted: a group that no place holds stays with its tracks and returns (silent) and is reused by the next platz_setzen of its kind.
// The loop player sits in its own fixed place and never moves.
// A machine has no reuse and no cap, so it is removed with its tracks and returns when it leaves its place (verwaist.ts says when something still uses
// it: then it is parked as before). verwaist_raeumen removes the leftovers of projects from before.
import {
  MAX_RETURNS, MAX_SPUREN, MAX_STROEME, PLATZ_TYPEN, FADER_MIN, SPUR_FARBEN, neueId, LOOP_SEND_MAX, platzVonGruppe, strudelGruppe, stromSpur,
  type Gruppe, type Platz, type PlatzTyp, type Projekt,
} from './model.ts';
import { ab, erlaube, gruppeVon, idArg, PRO_BEFEHL, spurVon, text, zahl, type Handler } from './commands_helpers.ts';
import { spielerGruppe } from './commands_loopdeck.ts';
import { legeSeqGruppeAn } from './commands_group.ts';
import { benenneMaschine, ersetzeMaschine } from './commands_machine.ts';
import { verwaisteGruppen } from './verwaist.ts';
import { isInputPair, playerOfPlace, pultInputPairs, pultPlaces } from '../../contract/pult.ts';
import { DEVICE_NAME_MAX, type PlaceNumber } from './model_types.ts';

// The HALL and DELAY return of the strudel module: the same room and dotted delay as the loop player's (commands_loopdeck.ts), so one sound per kind
const STROM_HALL = { decay: 0.25, groesse: 0.15, pre: 0, highcut: 0.7 } as const;
const STROM_DELAY = { graph: 'fx-delay-sync', werte: { k1: 0.3889, k2: 0.5 } } as const;

// The group a place takes: the named one (it must be a top group of the right kind that no other place holds), or a new one where the type can make it.
function gruppeFuer(p: Projekt, platz: number, typ: 'strudel' | 'seq' | 'stems' | 'maschine',
  gid: string | undefined, ctx: Parameters<Handler>[2]): Gruppe {
  const art = (g: Gruppe): boolean => !g.ausgang && (typ === 'strudel' ? g.strudel !== undefined : typ === 'seq' ? g.seq !== undefined
    : typ === 'maschine' ? g.maschine !== undefined : g.modul !== undefined);
  const aktuell = p.plaetze![platz - 1];
  if (gid !== undefined) {
    const g = gruppeVon(p, gid);
    if (!art(g)) ab('gruppe_unbekannt', `${gid} is no top group of kind ${typ}`);
    const ort = platzVonGruppe(p, g.id);
    if (ort !== null && ort !== platz) ab(typ === 'strudel' ? 'typ_doppelt' : 'gruppe_vergeben', `${g.id} already sits in place ${ort}`);
    return g;
  }
  if (typ === 'stems') return ab('argument_ungueltig', 'gruppe_id: a module comes from modul_einsetzen; name its group');
  if (typ === 'maschine') return ab('argument_ungueltig', 'gruppe_id: a machine comes from maschine_neu; name its group to put a parked one back');
  if (typ === 'strudel') {
    const vorhanden = strudelGruppe(p);
    if (vorhanden) {
      const ort = platzVonGruppe(p, vorhanden.id);
      if (ort !== null && ort !== platz) ab('typ_doppelt', `the strudel module already sits in place ${ort}`);
      return vorhanden;
    }
    PRO_BEFEHL.gruppenspur_neu(p, { befehl: 'gruppenspur_neu', name: 'STRUDEL' }, ctx);
    const g = p.gruppen![p.gruppen!.length - 1];
    g.strudel = {};
    return g;
  }
  if (aktuell.typ === 'seq') ab('seq_belegt', `place ${platz} already holds a SEQ deck`);
  // a parked SEQ deck (no place holds it) comes back first, the earliest one first: parking is not deleting,
  // so the patterns in it stay reachable and orphans do not pile up
  const parkt = (p.gruppen ?? []).find((g) => g.seq !== undefined && !g.ausgang && platzVonGruppe(p, g.id) === null);
  return parkt ?? legeSeqGruppeAn(p, platz, ctx);
}

// The entry of an audio input: the name of the device, and the pair it is on now (a hint between two entries of one name). No group, no track:
// it is heard on the strip.
function inputPlatz(a: Record<string, unknown>): Platz {
  const device = a.device;
  if (typeof device !== 'string' || device.length < 1 || device.length > DEVICE_NAME_MAX) {
    return ab('argument_ungueltig', `device: a name of 1..${DEVICE_NAME_MAX} characters expected`);
  }
  if (a.pair === undefined) return { typ: 'input', device };
  if (typeof a.pair !== 'number' || !isInputPair(a.pair)) return ab('argument_ungueltig', `pair: an input pair 1..${pultInputPairs} expected`);
  return { typ: 'input', device, pair: a.pair };
}

function strudelOderAb(p: Projekt): Gruppe {
  return strudelGruppe(p) ?? ab('kein_strudel_modul', 'the project has no strudel module; place one with platz_setzen');
}

export const CONTAINER = {
  platz_setzen(p, a, ctx) {
    erlaube(a, 'platz', 'typ', 'gruppe_id', 'device', 'pair');
    if (!p.live) ab('kein_liveprojekt', 'places belong to the live container');
    const platz = a.platz;
    if (typeof platz !== 'number' || !Number.isInteger(platz) || platz < 1 || platz > pultPlaces) {
      return ab('argument_ungueltig', `platz: integer 1..${pultPlaces} expected`);
    }
    const typ = a.typ as PlatzTyp;
    if (typeof a.typ !== 'string' || !PLATZ_TYPEN.includes(typ)) return ab('argument_ungueltig', `typ: one of ${PLATZ_TYPEN.join(' ')} expected`);
    const gid = a.gruppe_id === undefined ? undefined : idArg(a, 'gruppe_id');
    // the place of kind loops holds the loop player and nothing else, and no other place takes the type loops (L3)
    const spieler = spielerGruppe(p);
    const fest = spieler ? platzVonGruppe(p, spieler.id) : null;
    if (platz === fest && typ !== 'loops') ab('platz_fest', `place ${platz} holds the loop player: it takes no other type`);
    if (typ === 'loops') {
      if (platz !== fest) ab('platz_fest', `the type loops belongs to place ${fest}, the place of the loop player`);
      if (gid !== undefined && gid !== spieler!.id) ab('gruppe_vergeben', `place ${platz} holds the loop player ${spieler!.id}`);
      return;   // the loop player stays where it is
    }
    if (typ !== 'input' && (a.device !== undefined || a.pair !== undefined)) ab('argument_ungueltig', 'device and pair belong to the type input');
    // D1: a track and a stems module sound through a player; on a place without one they would be silent
    if ((typ === 'track' || typ === 'stems') && playerOfPlace(platz) === null) {
      ab('platz_kein_player', `place ${platz} has no player: it takes no ${typ === 'track' ? 'track' : 'module'} (it would be silent)`);
    }
    if (typ === 'leer' || typ === 'track' || typ === 'input') {
      if (gid !== undefined) ab('argument_ungueltig', `gruppe_id: a ${typ} place holds no group`);
      const eintrag: Platz = typ === 'input' ? inputPlatz(a) : { typ };
      // a machine that leaves goes with its tracks and returns, unless something still uses it (then it is parked)
      ersetzeMaschine(p, platz as PlaceNumber, ctx);
      p.plaetze![platz - 1] = eintrag;   // any other deck that sat here is parked, not deleted (it has a reuse)
      return;
    }
    // a machine that is replaced by something else goes in this command (the same group put on the same place again stays)
    const bleibt = p.plaetze![platz - 1];
    if (bleibt.typ === 'maschine' && !(typ === 'maschine' && gid === bleibt.gruppe)) ersetzeMaschine(p, platz as PlaceNumber, ctx);
    const g = gruppeFuer(p, platz, typ, gid, ctx);
    if (typ === 'maschine') benenneMaschine(p, g, platz as PlaceNumber);   // track names follow the place
    p.plaetze![platz - 1] = { typ, gruppe: g.id } as Platz;
  },

  // Removes the leftovers of places: top groups that no place holds, with their tracks, owned returns and sends in one command (one undo step). Without
  // `gruppe_ids` every leftover whose verdict is entfernbar (project/verwaist.ts); with them exactly those, and a group that a place holds
  // (nicht_verwaist), that is unknown (gruppe_unbekannt) or that something still uses (verwaist_behalten) refuses the whole command.
  // The check runs on the draft, so a race is refused.
  verwaist_raeumen(p, a, ctx) {
    erlaube(a, 'gruppe_ids');
    if (!p.live || !p.plaetze) ab('kein_liveprojekt', 'places belong to the live container');
    const liste = verwaisteGruppen(p);
    let ziel = liste.filter((v) => v.urteil === 'entfernbar');
    if (a.gruppe_ids !== undefined) {
      const ids = a.gruppe_ids;
      if (!Array.isArray(ids) || ids.length === 0 || ids.some((x) => typeof x !== 'string')) {
        ab('argument_ungueltig', 'gruppe_ids: a non-empty list of group IDs expected');
      }
      ziel = (ids as string[]).map((id) => {
        if (!(p.gruppen ?? []).some((g) => g.id === id)) return ab('gruppe_unbekannt', id);
        const v = liste.find((x) => x.gruppe_id === id);
        if (!v) return ab('nicht_verwaist', `${id} is held by place ${platzVonGruppe(p, id) ?? '-'} or is no top group`);
        if (v.urteil === 'behalten') return ab('verwaist_behalten', `${id} stays: ${v.grund}`);
        return v;
      });
    }
    for (const v of ziel) {
      for (const s of v.spuren) PRO_BEFEHL.spur_loeschen(p, { befehl: 'spur_loeschen', spur_id: s.id }, ctx);
      for (const id of [...v.gruppen].reverse()) PRO_BEFEHL.gruppenspur_loeschen(p, { befehl: 'gruppenspur_loeschen', gruppe_id: id }, ctx);
    }
  },

  // A strom track for stream `strom` in the strudel module: `STR <n>` unless named, no clips, plays into the strudel group.
  strom_spur_neu(p, a, ctx) {
    erlaube(a, 'strom', 'name');
    if (!p.live) ab('kein_liveprojekt', 'the strudel module sits in the live container');
    const g = strudelOderAb(p);
    const strom = zahl(a, 'strom', 1, MAX_STROEME, { ganz: true });
    if (strom === undefined) return ab('argument_ungueltig', `strom: integer 1..${MAX_STROEME} expected`);
    if (stromSpur(p, strom)) ab('strom_belegt', `stream ${strom} already has a track`);
    const name = text(a, 'name', 80) ?? `STR ${strom}`;
    if (p.spuren.length >= MAX_SPUREN) ab('spur_bereich', `all ${MAX_SPUREN} tracks are used`);
    const nr = Array.from({ length: MAX_SPUREN }, (_, i) => i + 1).find((n) => !p.spuren.some((x) => x.nr === n)) ?? ab('spur_bereich', 'no free track number');
    p.spuren.push({ id: neueId(p, 'spur'), von: ctx.quelle, nr, name, farbe: SPUR_FARBEN[(nr - 1) % SPUR_FARBEN.length], art: 'strom', strom,
      fader_db: 0, pan: 0, mute: false, solo: false, clips: [], ausgang: { art: 'gruppe', id: g.id } });
  },

  // The send of a strom track into the HALL or DELAY return of the strudel module; the return is created on first use (db above -200), in this one command.
  strom_send(p, a, ctx) {
    erlaube(a, 'spur_id', 'ziel', 'db');
    const g = strudelOderAb(p);
    const s = spurVon(p, idArg(a, 'spur_id'));
    if (s.art !== 'strom') ab('argument_ungueltig', `${s.id} is not a strom track`);
    const ziel = a.ziel;
    if (ziel !== 'hall' && ziel !== 'delay') return ab('argument_ungueltig', "ziel: 'hall' or 'delay' expected");
    const db = zahl(a, 'db', FADER_MIN, LOOP_SEND_MAX)!;
    let r = (p.returns ?? []).find((x) => x.strudel?.art === ziel);
    if (!r) {
      if (db <= FADER_MIN) return;                                   // no send and no return: nothing to do
      if ((p.returns ?? []).length >= MAX_RETURNS) ab('returns_voll', `all ${MAX_RETURNS} returns are used`);
      const vorher = new Set((p.returns ?? []).map((x) => x.id));
      PRO_BEFEHL.return_neu(p, ziel === 'hall'
        ? { befehl: 'return_neu', name: 'STR HALL', gruppe_id: g.id, hall: { ...STROM_HALL } }
        : { befehl: 'return_neu', name: 'STR DLY', gruppe_id: g.id, effekt: { graph: STROM_DELAY.graph, werte: { ...STROM_DELAY.werte } } }, ctx);
      r = p.returns!.find((x) => !vorher.has(x.id))!;
      r.strudel = { art: ziel };
    }
    PRO_BEFEHL.send_setzen(p, { befehl: 'send_setzen', strang_id: s.id, return_id: r.id, db }, ctx);
  },
} satisfies Record<string, Handler>;

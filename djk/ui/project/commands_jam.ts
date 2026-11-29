// Studio jam commands on a workbench module: the rest of a clip and the switch of a pattern clip to hand work (STEP).
import { ab, clipVon, erlaube, flagge, fuegeNotenEinMitIds, idArg, listeArg, midiVon, notenFelder, text, zahl, type Args } from './commands_helpers.ts';
import { LOOP_MIN, istObjekt, type Note, type Projekt } from './model.ts';
import { stabileIds } from './jam_loop.ts';
import { JAM_SZENE_NAME_MAX, MAX_JAM_SZENEN, szenenStandFehler, type JamSzene, type SzenenStand } from './werkbank.ts';

const imModul = (p: Projekt): void => { if (!p.werkbank) ab('kein_werkbank', 'the open project is not a workbench module'); };

const szenenName = (a: Args, k: string): string => text(a, k, JAM_SZENE_NAME_MAX, false)!;
const szeneVon = (p: Projekt, name: string): JamSzene =>
  p.werkbank!.jam_szenen?.find((s) => s.name.toLowerCase() === name.toLowerCase()) ?? ab('szene_unbekannt', name);

export const JAM = {
  // The clip keeps notes and pattern text and plays nothing while ruht is true; ruht false removes the field.
  clip_ruht(p, a) {
    erlaube(a, 'clip_id', 'ruht');
    imModul(p);
    const id = idArg(a, 'clip_id');
    const clip = midiVon(clipVon(p, id).clip, id);
    if (flagge(a, 'ruht') === true) clip.ruht = true; else delete clip.ruht;
  },

  // STRUDEL to STEP: the pattern text stays as origin, the notes are hand work from now on (unchanged).
  muster_hand(p, a) {
    erlaube(a, 'clip_id');
    imModul(p);
    const id = idArg(a, 'clip_id');
    const clip = midiVon(clipVon(p, id).clip, id);
    if (!clip.muster) ab('muster_fehlt', `${id} has no pattern`);
    clip.muster.hand = true;
  },

  // Replaces the notes of a hand-work clip (the scene launch and the step editor of the jam): notes without ids take the id of an unchanged note (PD6),
  // the loop is loop_beats, the pattern text goes (the notes are not made by it any more).
  jam_noten_setzen(p, a) {
    erlaube(a, 'clip_id', 'noten', 'loop_beats');
    imModul(p);
    const id = idArg(a, 'clip_id');
    const clip = midiVon(clipVon(p, id).clip, id);
    const roh = listeArg(a, 'noten');
    const loop = zahl(a, 'loop_beats', LOOP_MIN, clip.laenge_beats)!;
    roh.forEach((n, i) => {
      if (!istObjekt(n)) ab('argument_ungueltig', `noten[${i}]: Objekt erwartet`);
      else notenFelder(n as Args, `noten[${i}]`, false);
    });
    const alt = clip.noten;
    clip.noten = [];
    fuegeNotenEinMitIds(p, clip, stabileIds(alt, roh as Omit<Note, 'id'>[]), 1);
    clip.loop_beats = loop;
    delete clip.muster;
  },

  // Saves a scene under a name, or overwrites the scene of that name (ignoring case: it keeps its id, the name takes the new spelling). nur_neu: true
  // refuses an existing name (szene_vorhanden) instead of overwriting it.
  jam_szene_setzen(p, a) {
    erlaube(a, 'name', 'spuren', 'nur_neu');
    imModul(p);
    const name = szenenName(a, 'name');
    const nurNeu = flagge(a, 'nur_neu', true) === true;
    if (!istObjekt(a.spuren) || Object.keys(a.spuren).length < 1) {
      ab('argument_ungueltig', 'spuren: an object {track id: state} with at least one track expected');
    }
    for (const [k, v] of Object.entries(a.spuren)) {
      const f = szenenStandFehler(v);
      if (f) ab('argument_ungueltig', `spuren.${k}: ${f}`);
    }
    const spuren = a.spuren as Record<string, SzenenStand>;
    const liste = p.werkbank!.jam_szenen ?? [];
    const alt = liste.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (alt && nurNeu) ab('szene_vorhanden', `${alt.name}: a scene of this name exists (nur_neu)`);
    if (alt) { alt.name = name; alt.spuren = spuren; return; }
    if (liste.length >= MAX_JAM_SZENEN) ab('szenen_voll', `at most ${MAX_JAM_SZENEN} scenes`);
    const nr = 1 + Math.max(0, ...liste.map((s) => Number(s.id.slice(1))));
    p.werkbank!.jam_szenen = [...liste, { id: `j${nr}`, name, spuren }];
  },

  jam_szene_loeschen(p, a) {
    erlaube(a, 'name');
    imModul(p);
    const s = szeneVon(p, szenenName(a, 'name'));
    const rest = p.werkbank!.jam_szenen!.filter((x) => x !== s);
    if (rest.length > 0) p.werkbank!.jam_szenen = rest; else delete p.werkbank!.jam_szenen;
  },

  jam_szene_umbenennen(p, a) {
    erlaube(a, 'name', 'neu');
    imModul(p);
    const s = szeneVon(p, szenenName(a, 'name'));
    const neu = szenenName(a, 'neu');
    if (p.werkbank!.jam_szenen!.some((x) => x !== s && x.name.toLowerCase() === neu.toLowerCase())) {
      ab('argument_ungueltig', `neu: ${neu} is the name of another scene`);
    }
    s.name = neu;
  },
} satisfies Record<string, (p: Projekt, a: Args) => void>;

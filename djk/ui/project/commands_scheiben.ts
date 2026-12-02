// SLICE TO TRACK in a production project (card t_8ec3d888, point 4c): one command makes the kit track and the MIDI clip that plays the slices of a cut
// in their original order. The kit (one pad per slice) is written first by POST /sampler/scheiben_spur (areas/sampler/scheiben_track_routes.ts); this
// command only builds the track from it, so the whole operation is one history step. Handler table of commands.ts.
import { MAX_BEAT, KIT_NAME } from './model.ts';
import { ab, erlaube, zahl, text, listeArg, PRO_BEFEHL, type Handler } from './commands_helpers.ts';

export const SCHEIBEN = {
  // {name?, kit, laenge_beats, noten, start_beat?}: a new instrument track whose device is the kit `kit`, with one MIDI clip of `laenge_beats` beats at
  // `start_beat` holding `noten` (the hits of the pads, clip beats). The track and clip are made by spur_neu and clip_neu, so every refusal of those
  // applies. Refused outside a production project (nur_produktion): the workbench has its own track command, the live container takes none.
  scheiben_spur(p, a, ctx) {
    erlaube(a, 'name', 'kit', 'graph', 'parameter', 'start_beat', 'laenge_beats', 'noten');
    if (p.werkbank || p.live) {
      ab('nur_produktion', 'slice to track on a project works in a production project, not in a workbench module or the live container');
    }
    // exactly one device: the kit (pads as notes 36..) or a Baukasten graph (note = slice index, e.g. the slice device smp-<id> of a cut)
    if ((a.kit === undefined) === (a.graph === undefined)) ab('argument_ungueltig', 'kit or graph: exactly one expected');
    if (a.kit !== undefined && (typeof a.kit !== 'string' || !KIT_NAME.test(a.kit))) {
      ab('argument_ungueltig', 'kit: a kit name (a-z, 0-9, _ and -, 1 to 32 characters) expected');
    }
    if (a.kit !== undefined && a.parameter !== undefined) ab('argument_ungueltig', 'parameter belongs to graph, not to kit');
    const start = zahl(a, 'start_beat', 0, MAX_BEAT, { opt: true }) ?? 0;
    const laenge = zahl(a, 'laenge_beats', 0, MAX_BEAT, { offenUnten: true })!;
    const noten = listeArg(a, 'noten');
    if (noten.length === 0) ab('argument_ungueltig', 'noten: at least one hit expected');
    const name = text(a, 'name', 80) ?? (a.kit ?? a.graph) as string;
    const geraet = a.kit !== undefined ? { art: 'intern', name: 'kit', kit: a.kit }
      : { art: 'intern', name: 'bk', graph: a.graph, ...(a.parameter === undefined ? {} : { parameter: a.parameter }) };
    PRO_BEFEHL.spur_neu(p, { befehl: 'spur_neu', art: 'instrument', name, geraet }, ctx);
    const spur = p.spuren[p.spuren.length - 1];
    PRO_BEFEHL.clip_neu(p, { befehl: 'clip_neu', spur_id: spur.id, art: 'midi', start_beat: start, laenge_beats: laenge, name, noten }, ctx);
  },
} satisfies Record<string, Handler>;

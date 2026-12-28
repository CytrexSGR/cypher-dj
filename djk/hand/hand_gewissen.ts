// The hand tool `gewissen` (wave 26): the counter per voice, how long each playing stream has held the same material (GET and POST /gewissen), and the
// set watch on the same routes (how much sounds at once, what came back too often, rest and key; live: aktion set, the sound: aktion sound, before a set: aktion plan).
// A sibling file of the tool tables, as hand_live.ts is at its size ceiling.
import { type Json, http, fehlerAntwort, type Werkzeug } from './hand_core.ts';
import { langText } from './commands_help.ts';

/** The short form of the counter for `ueberblick` and `analyse_live`: the highest voice (stream or groove machine) and how many are due, and the line of the
 *  set watch when it has one; null while none is due and the watch is quiet. */
export function gewissenFeld(antwort: unknown): Json | null {
  const j = antwort as { stand?: unknown; machines?: unknown; set_watch?: unknown } | null;
  if (!Array.isArray(j?.stand)) return null;
  const watch: Json = typeof j.set_watch === 'string' ? { set_watch: j.set_watch } : {};
  const liste = (x: unknown): Json[] => (Array.isArray(x) ? x.filter((z): z is Json => z !== null && typeof z === 'object') : []);
  const stroeme = liste(j.stand).filter((z) => z.urteil !== 'gelassen' && z.unhoerbar !== true);   // left alone on purpose or behind a closed fader: not due
  const maschinen = liste(j.machines).filter((m) => m.closed !== true);
  const faellige = stroeme.filter((z) => z.urteil !== 'frisch').length + maschinen.filter((m) => m.verdict !== 'fresh').length;
  if (faellige === 0) return 'set_watch' in watch ? watch : null;
  const s = stroeme[0], m = maschinen[0];
  if (m !== undefined && Number(m.counter) > Number(s?.gewissen ?? -1)) return { hoechster: { place: m.place, rolle: 'machine', takte_alt: m.bars, gewissen: m.counter, urteil: m.verdict }, faellige, ...watch };
  return { hoechster: { strom: s!.strom, rolle: s!.rolle, takte_alt: s!.takte_alt, gewissen: s!.gewissen, urteil: s!.urteil }, faellige, ...watch };
}

// What the tool answers for `stand`: closed voices are not listed, only named (the page keeps them, dimmed).
function ohneGeschlossene(j: Json): Json {
  const stand = Array.isArray(j.stand) ? (j.stand as Json[]) : [], machines = Array.isArray(j.machines) ? (j.machines as Json[]) : [];
  const closed = [...stand.filter((z) => z.unhoerbar === true).map((z) => `stream ${z.strom}`), ...machines.filter((m) => m.closed === true).map((m) => `machine place ${m.place}`)];
  if (closed.length === 0) return j;
  const offen = machines.filter((m) => m.closed !== true);
  const { machines: _m, ...rest } = j;
  return { ...rest, stand: stand.filter((z) => z.unhoerbar !== true), ...(offen.length > 0 ? { machines: offen } : {}), closed };
}

/** W31 G2: the line of a far overdue voice for the answers that come anyway: `warte` calls this after it waited and adds the line to `hinweise` of its answer.
 *  The page decides (once per 16 bars per voice, never for a voice left alone or behind a closed fader, never while Stop Cypher is on); a route that does not
 *  answer is no fault, the wait answers as before. */
export function mitGewissensruf(w: Werkzeug): Werkzeug {
  return { ...w, lauf: async (p) => {
    const r = await w.lauf(p);
    if (r.code !== 200 || r.text !== undefined) return r;
    const g = await http('GET', '/gewissen/ruf').catch(() => null);
    const zeile = g !== null && g.code === 200 ? g.j.zeile : null;
    if (typeof zeile !== 'string' || zeile === '') return r;
    return { ...r, j: { ...r.j, hinweise: [...(Array.isArray(r.j.hinweise) ? r.j.hinweise : []), zeile] } };
  } };
}

const AKTIONEN = ['stand', 'set', 'sound', 'plan', 'rolle', 'gelobt', 'zu_viel', 'faktor', 'lassen'] as const;
const ROLLEN = ['geruest', 'textur', 'perkussion', 'bass', 'figur', 'lead'] as const;

export const WERKZEUGE_GEWISSEN: Werkzeug[] = [
  { name: 'gewissen', description: langText('gewissen',
      'The counter per voice: how long has each playing stream and groove machine held the SAME material? Read it when you decide what to change next; it names the one voice that is due. aktion set: the whole set watch (too much at once, repeated tricks, rest, key, sound); sound: kick against bass and stereo width, also before a set; plan: the same count over planned parts before a set. aktion: stand | set | sound | plan | rolle | gelobt | zu_viel | faktor | lassen.',
      'The counter per voice: how long has each playing stream held the SAME material? Read it when you decide what to change next; it names the one voice that is due. '
    + 'aktion stand (the default, reads GET /gewissen) answers {takt, quelle: "seit_start", zaehlt_seit_takt, faktor, schwellen: {faellig: 24, ruhen: 48, ueberfaellig: 72}, '
    + 'stand: [{strom, rolle, rolle_quelle (vermutet until you set it | gesetzt), gewicht, material_seit_takt, takte_alt, nie_aus, quelle (muster | graph | klang | seit_start | gelobt), gewissen, urteil, gelassen_bis (only while left alone)}] sorted by gewissen downwards, '
    + 'machines: [{place, patterns, bars, counter, verdict (fresh | due | rest | overdue), changed_by (start | pattern | knob)}] for the playing groove machines (weight 1; another pattern, an edit of the playing cell or a knob move restarts the count), '
    + 'closed: ["stream 5", "machine place 2"] (fader at or below -30 dB: not listed and never named), zeile, grenzen}. '
    + 'gewissen = takte_alt x gewicht x 1.5 when nie_aus (the stream has not been silent for 8 bars since the piece began) x faktor. urteil: frisch below 24, faellig from 24, ruhen from 48, ueberfaellig from 72, gelassen while you left the voice alone (see lassen). '
    + 'Weights by role: geruest 0.4 (kick, the beat frame), textur 0.6 (shaker, pad), perkussion 0.8 (conga, rim, hats), bass 1.0, figur 1.5 (ostinato), lead 3.0 (melody, hook). '
    + 'zeile names the voice to work on next and what its turn means: a kick or a bass is not taken out (change its filter, figure or role), a lead or a texture rests (take it out completely for a block). Work on the highest first, one voice at a time. '
    + 'What counts as new material: a pattern whose events differ (the identical pattern written again, or the same music in other words, does not), another instrument graph, another sound patch. A fader ride, a send, an EQ move, a lowered level or a scene save do not count: lowering is not resting. For a geruest or bass voice a sound ride does count (klang fahre of any parameter but Volume, a filter set, a ramp on a knob of its graph): the change of its sound is its turn. A stream that falls silent leaves the count and starts at 0 when it plays again. '
    + 'The counter lives in the page server and counts from its start (a restart loses it). The stream write answer ends with one hint when another stream is ueberfaellig. '
    + 'Actions that move it, the human\'s word: aktion rolle {strom, rolle: geruest | textur | perkussion | bass | figur | lead} sets the role (the default is a guess from the kind of the stream); aktion gelobt: the human praised what plays, every counter goes to 0; '
    + 'aktion zu_viel {strom}: the human said that stream is too much, it goes to 72 at once; aktion faktor {wert 0.25 to 4} scales all counters (a long session at a fast tempo wants less than 1); '
    + 'aktion lassen {strom, takte 1 to 128, default 32}: you decided to leave this voice alone on purpose (a hook that carries the piece): its counter stands still for that many bars, its row reads urteil gelassen with gelassen_bis (the bar it ends), the hints and the line skip it, and afterwards it counts on from where it stood. New material, silence or zu_viel ends it early. '
    + 'The default role of a graph named resonator-, pluck-, keys- or lead- is lead. '
    + 'Refused: strom_still (zu_viel or lassen on a stream that is silent), argument_ungueltig, rolle, strom, faktor, takte. '
    + 'THE SET WATCH counts the whole set, not one voice: how much sounds at once (keep it at five, each has to carry alone), hits per bar and empty steps, how often the same trick, figure, one-shot, kick roll or break form came back (twice is enough), one leading part per section and a melody only as an event, minutes without a rest, minutes in the same key, which element has never stood alone. '
    + 'While something is over its line, stand carries set_watch (one line with the one thing to do next: take out, never add), and the same line comes by itself in the answer of a stream write or a wait, not again for a while. It refuses and changes nothing. '
    + 'aktion set: the whole count of the running set {set: {since_minutes, bars, now {things, playing, hits, empty_steps}, most, rest_minutes, key {minutes}, repeats [{what, times}], breaks {count, stop_bars, forms}, never_alone [{element, bars}], over [{rule, text, next}], line, limits, not_seen, sound}}; the count starts with the first sound and begins anew after ten silent minutes. '
    + 'set.sound and aktion sound {sound: {low_end, width, lines, basis}} are the SOUND CHECK: low_end {measured, kick, bass, bars, bars_ago, kick_minus_bass_db (sub band 30-90 Hz), leads, faders, advice?}, width {measured, bars, bars_ago, correlation, on (master | cue), advice?}, over the last up to 16 bars that sounded. advice is there only over a line: bass more than 12 dB under or over the kick, correlation above 0.97 over 16 bars (almost mono) or below 0.2 (falls apart in mono). measured false with why means NOT MEASURED, never fine. not_now on a measured part: why the newest bar was not measured, the values are from bars_ago; after 32 such bars it is not measured. A groove machine counts as the kick only while a kick track runs on it. '
    + 'Before a set: let the planned parts play behind a closed master or on headphones (cue) for 16 bars, then call aktion sound; while nothing is audible on the master it takes the running streams and machines. '
    + 'aktion plan {parts: [{name?, bars, scene? (a scene of the live project), patterns? {"1": "s(...)"} (they replace the scene\'s streams, "silence" takes one out), machine_tracks?, tricks? ["a shouted word before the drop"] (what the bars cannot show, counted once per part)}], bpm?}: the same count before a set is played, per part what is over; nothing is written or started.'),
    inputSchema: { type: 'object', properties: {
      aktion: { type: 'string', enum: [...AKTIONEN], description: 'stand (default) | set | sound | plan | rolle | gelobt | zu_viel | faktor | lassen' },
      strom: { type: 'integer', description: 'the stream for rolle, zu_viel and lassen (1, 2, 3, 5, 6, 7, 9, 10)' },
      rolle: { type: 'string', enum: [...ROLLEN], description: 'the role for aktion rolle' },
      wert: { type: 'number', minimum: 0.25, maximum: 4, description: 'the factor for aktion faktor' },
      takte: { type: 'integer', minimum: 1, maximum: 128, description: 'bars to leave the voice alone for aktion lassen (default 32)' },
      parts: { type: 'array', minItems: 1, maxItems: 64, description: 'aktion plan: the parts of the set in order', items: { type: 'object', properties: {
        name: { type: 'string' }, bars: { type: 'integer', minimum: 1 }, scene: { type: 'string', description: 'a scene of the live project' },
        patterns: { type: 'object', additionalProperties: { type: 'string' }, description: 'stream number to pattern text' },
        machine_tracks: { type: 'integer', minimum: 1, description: 'tracks a groove machine runs in this part' },
        tricks: { type: 'array', items: { type: 'string' } } }, required: ['bars'], additionalProperties: false } },
      bpm: { type: 'number', description: 'the tempo of the planned set (default: the running tempo)' } }, additionalProperties: false },
    aktion: (a) => (typeof a.aktion === 'string' ? a.aktion : 'stand'),
    lauf: async (p) => {
      const aktion = p.aktion === undefined ? 'stand' : p.aktion;
      if (typeof aktion !== 'string' || !(AKTIONEN as readonly string[]).includes(aktion)) return fehlerAntwort(400, 'argument_ungueltig', `aktion: one of ${AKTIONEN.join(', ')}`);
      if (aktion === 'stand') { const r = await http('GET', '/gewissen'); return r.code === 200 ? { ...r, j: ohneGeschlossene(r.j) } : r; }
      if (aktion === 'set') return http('GET', '/gewissen?set=1');
      if (aktion === 'sound') return http('GET', '/gewissen?sound=1');
      const d: Json = { aktion };
      for (const k of ['strom', 'rolle', 'wert', 'takte', 'parts', 'bpm'] as const) if (p[k] !== undefined) d[k] = p[k];
      return http('POST', '/gewissen', d);
    } },
];

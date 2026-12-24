// The listening bench as hand tools: set the queue (by preset ids or by a search filter), control it, read the verdicts.
// The human listens and rates with the keys on the PRESETS page (Hoerbank); this hand fills the queue and reads what the human decided.
import { type Json, httpGrund, isObj, type Werkzeug, fehlerAntwort } from './hand_core.ts';
import { langText } from './commands_help.ts';

const AKTIONEN = ['start', 'stand', 'weiter', 'zurueck', 'spiele', 'stopp', 'ende', 'entwurf', 'entwuerfe', 'zucht'] as const;
const ENTWURF_FELDER = ['name', 'graph', 'werte', 'beschreibung', 'tags', 'notiz', 'stifte', 'modulation', 'geraet', 'datei', 'patch'] as const;
const FILTER_FELDER = ['familie', 'art', 'unterart', 'charakter', 'genre', 'einsatz', 'energie', 'geraet', 'herkunft'] as const;
const URTEILE = ['behalten', 'ueberarbeiten', 'verwerfen'] as const;

export const WERKZEUGE_HOERBANK: Werkzeug[] = [
  { name: 'hoerbank', description: langText('hoerbank',
    'The listening bench: lets the human audition many presets one after the other with the keyboard. '
    + 'aktion start (default) sets the queue (ids, or filter like presets_suchen; nur_ungehoert) and plays the first one; every preset sounds as a loop at one common loudness (-18 LUFS). '
    + 'An effect preset sounds on a fitting material, and the human switches dry and wet (key D) at that same loudness. '
    + 'ausgang kopfhoerer, lautsprecher or auto; speakers are refused while the master carries a running set (grund master_belegt). '
    + 'stand, weiter, zurueck, spiele, stopp, ende steer the bench. entwurf {entwuerfe: [{name, graph, werte, beschreibung, tags?, notiz?, modulation?}]} puts sounds that are not in the library on the bench as drafts; entwuerfe lists the drafts. '
    + 'zucht {graph, anzahl?} breeds new presets of an instrument or effect from the ones the human kept and queues them as drafts; zucht without graph lists what can be bred. '
    + 'The human keeps, reworks or discards with the keys 1, 2, 3. Read the result with hoerbank_urteile.',
    'The listening bench: lets the human audition many presets one after the other with the keyboard instead of confirming each with "next". '
    + 'aktion start (default) sets the queue and starts playing the first one: ids = a list of preset ids <werk|nutzer>:<geraet>/<slug> as presets_suchen returns them (in that order), '
    + 'or filter = the same fields as presets_suchen (art, unterart, charakter, genre, einsatz, energie, familie, geraet, herkunft; plus q for free text) for every preset that matches; '
    + 'nur_ungehoert true leaves out presets that already have a current verdict (a preset whose sound changed since its verdict counts as unheard again). '
    + 'Every preset sounds as a loop of a phrase that fits its genre and role at the genre tempo, at one common loudness (-18 LUFS); a drum kit plays four bars that strike every sound of it; single drum sounds, percussion and fx keep the starter loop. '
    + 'An effect preset (Cypher EQ, Comp, Saturation, an effect graph) sounds differently: 4 bars at 128 bpm of a material chosen from its kind and name (groove, bass, chords, kick, vowel lead, sub), dry and through the effect in one loop; '
    + 'the human switches between them with key D. The dry side is at the common loudness and the wet side is matched to it (aktuell.effect = {dry, material, vs_dry_lu, vs_dry_peak_db}: what the preset does to the level by itself). '
    + 'ausgang: kopfhoerer (the headphone cue), lautsprecher (the studio master) or auto (default: headphones when connected, else speakers). '
    + 'Speakers are refused while the master carries a running set (state grund master_belegt): the bench never plays into a live set unless headphones are used. '
    + 'The human keeps, reworks or discards with the keys 1, 2, 3 (N adds a note); I get no audio back. aktion stand reads the queue, the current preset, the verdict and the output; '
    + 'weiter, zurueck, spiele, stopp move or pause; ende closes the bench. Read the result with hoerbank_urteile. '
    + 'aktion entwurf builds sounds the library does not have yet and puts them on the bench: entwuerfe = a list of drafts {name, graph (an instrument graph of graphen), werte {knob1..knobN: 0..1, the numbers of the graph\'s regler}, '
    + 'beschreibung (the preset description: art, unterart, charakter, genre, einsatz, energie, text), tags?, notiz?, modulation? (movement stored in the preset: a list of {quelle, ziel, tiefe, glatt}, quelle for example takt:0.75:saege; it replaces the slots of the graph), stifte? (pins of a patch field)}. Each draft is checked like a saved preset (word lists, ranges, knobs of the graph, can it be previewed) and rendered like any preset, '
    + 'but it is NOT in the library: it waits on the bench as entwurf:baukasten/<slug> until the human keeps it (key 1: it becomes a user preset marked as Cypher\'s, answer field befoerdert {von, nach}); rework (2) and discard (3) leave it as a draft with its verdict. '
    + 'A draft of a plugin effect is {name, geraet: "eq", "komp" or "saett", werte {parameter name: number, choice or true/false, as presets_lesen shows them}, beschreibung} without a graph; it waits as entwurf:<device>/<slug>. An effect graph draft is a graph draft. '
    + 'A Surge draft is {name, geraet: "surge", beschreibung} with datei (absolute path of a .fxp) or patch (a name of the Surge library): its loudness is written into the patch before it goes on the bench '
    + '(global volume, -21.4 LUFS in the phrase, no sample above -4.4 dBFS under a held note, the keyboard and a chord), it waits as entwurf:surge/<slug>, and what is kept is exactly the state that was heard. '
    + 'A bench that is not running starts with the drafts; a running one keeps its place and plays the drafts after the queue. A sound that is already in the library or among the drafts is not built again (entwuerfe.doppelt names where it is). '
    + 'Answer: the state plus entwuerfe {angelegt [{id, name}], doppelt [{name, id}], abgelehnt [{name, grund, text}]}. aktion entwuerfe lists the drafts on disk {anzahl, ungehoert, entwuerfe [{id, name, graph, urteil, eingereiht}]}. '
    + 'aktion zucht {graph, anzahl? (1 to 24, default 8), saat?} crosses the presets of that instrument the human kept (at least 8; presets with movement of their own are no parents), renders every cross, drops what is broken or too close to an existing sound '
    + 'and queues the rest as drafts; it takes some 10 seconds to two minutes and runs one at a time (zucht_laeuft). The graph surge breeds the kept Surge presets of every role: whole blocks of two patches are crossed, each child gets the role it sounds like and the level of a Surge draft; under a minute. '
    + 'Effects are bred too: graph eq, komp, saett or an effect graph (Cypher Hall cannot be heard and is not). A child is judged against the dry signal on kick, sub, groove, chords and a quiet take, and refused when it is inaudible, jumps in level, takes the low end away, builds up, rings on for good or clips. '
    + 'With at least 8 kept presets two are crossed; with fewer, one kept preset is varied (a few controls move): the answer says weise vary, the drafts are called variations, and the human must be told they are no crosses. A run can take up to four minutes. '
    + 'Answer: the state plus zucht {graph, eltern, probiert, sauber, weise?, short?, entwuerfe}; short says why fewer came than asked for: time (the time limit ended the run, entwuerfe holds the sounds finished by then, another call gives more) or nothing_new. Without graph it answers {mindestens, graphen [{graph, titel, eltern, bereit, fx?, vary?}]}. Answer of the other actions: the state {aktiv, spielt, index, anzahl, aktuell, bewertet, ausgang, grund, uebersprungen}.'),
    inputSchema: { type: 'object', properties: {
      aktion: { type: 'string', enum: [...AKTIONEN], description: 'default start' },
      ids: { type: 'array', items: { type: 'string' }, description: 'start: preset ids in the order to listen' },
      filter: { type: 'object', description: `start: a preset search (${FILTER_FELDER.join(', ')}, q); the word lists are those of presets_suchen`, additionalProperties: true },
      nur_ungehoert: { type: 'boolean', description: 'start: only presets without a current verdict' },
      ausgang: { type: 'string', enum: ['auto', 'kopfhoerer', 'lautsprecher'], description: 'start, entwurf and zucht: where it sounds; default auto' },
      graph: { type: 'string', description: 'zucht: the instrument or effect to breed; without it zucht lists them' },
      anzahl: { type: 'integer', minimum: 1, maximum: 24, description: 'zucht: how many new presets at most, default 8' },
      saat: { type: 'integer', minimum: 0, description: 'zucht: the same number gives the same crosses; default another one each time' },
      entwuerfe: { type: 'array', maxItems: 24, items: { type: 'object', required: ['name', 'beschreibung'], additionalProperties: false,
        properties: { name: { type: 'string' }, graph: { type: 'string' }, werte: { type: 'object', additionalProperties: { type: ['number', 'string', 'boolean'] } }, beschreibung: { type: 'object', additionalProperties: true },
          geraet: { type: 'string', enum: ['baukasten', 'surge', 'eq', 'komp', 'saett'], description: 'default baukasten (graph and werte); eq, komp, saett take werte by parameter name; surge takes datei or patch' },
          datei: { type: 'string', description: 'surge: absolute path of a .fxp patch file' }, patch: { type: 'string', description: 'surge: a name of the Surge library (klang liste)' },
          tags: { type: 'array', items: { type: 'string' } }, notiz: { type: 'string' },
          modulation: { type: 'array', items: { type: 'object', additionalProperties: true } }, stifte: { type: 'array', items: { type: 'array', items: { type: 'number' } } } } }, description: 'entwurf: the drafts to build and queue (1 to 24)' } } },
    lauf: async (p) => {
      const aktion = p.aktion ?? 'start';
      if (aktion === 'stand') return httpGrund('GET', '/presets/hoerbank/stand');
      if (aktion === 'entwuerfe') return httpGrund('GET', '/presets/hoerbank/entwuerfe');
      if (aktion === 'entwurf') {
        if (!Array.isArray(p.entwuerfe) || p.entwuerfe.length === 0 || !p.entwuerfe.every(isObj)) return fehlerAntwort(400, 'argument_fehlt', `entwurf needs entwuerfe: a list of drafts {${ENTWURF_FELDER.join(', ')}}`);
        const d: Json = { entwuerfe: p.entwuerfe };
        if (p.ausgang !== undefined) d.ausgang = p.ausgang;
        return httpGrund('POST', '/presets/hoerbank/entwurf', d);
      }
      if (aktion === 'zucht') {
        if (p.graph === undefined) return httpGrund('GET', '/presets/hoerbank/zucht');
        const d: Json = {};
        for (const k of ['graph', 'anzahl', 'saat', 'ausgang']) if (p[k] !== undefined) d[k] = p[k];
        return httpGrund('POST', '/presets/hoerbank/zucht', d);
      }
      if (aktion !== 'start') {
        if (!(AKTIONEN as readonly unknown[]).includes(aktion)) return fehlerAntwort(400, 'aktion_unbekannt', `aktion must be one of ${AKTIONEN.join(', ')}`);
        return httpGrund('POST', `/presets/hoerbank/${aktion}`, {});
      }
      if (p.ids !== undefined && !Array.isArray(p.ids)) return fehlerAntwort(400, 'argument_ungueltig', 'ids must be a list of preset ids');
      if (p.filter !== undefined && !isObj(p.filter)) return fehlerAntwort(400, 'argument_ungueltig', 'filter must be an object of preset search fields');
      if (p.ids === undefined && p.filter === undefined && p.nur_ungehoert !== true) return fehlerAntwort(400, 'argument_fehlt', 'start needs ids, a filter or nur_ungehoert true (all presets that are still unheard)');
      const d: Json = {};
      for (const k of ['ids', 'filter', 'nur_ungehoert', 'ausgang']) if (p[k] !== undefined) d[k] = p[k];
      return httpGrund('POST', '/presets/hoerbank/start', d);
    } },
  { name: 'hoerbank_urteile', description: 'Reads the verdicts the human gave on the listening bench: per preset id the verdict (behalten = keep, ueberarbeiten = rework, verwerfen = discard), the note, '
    + 'the time, and veraltet: true when the preset\'s sound changed after the verdict (then it counts as unheard again). A discarded preset is hidden from the preset lists and from presets_suchen but never deleted. '
    + 'seit = an ISO date or time (only verdicts from then on), urteil = one verdict, mit_notiz true = only those with a note (false = only those without), nur_aktuelle true = leave out old verdicts. '
    + 'Answer {anzahl, zaehlung {behalten, ueberarbeiten, verwerfen}, urteile [{id, urteil, notiz?, wann, veraltet?}]}.',
    inputSchema: { type: 'object', properties: {
      seit: { type: 'string', description: 'ISO date or time, e.g. 2026-12-16 or 2026-12-16T10:00:00Z' },
      urteil: { type: 'string', enum: [...URTEILE] },
      mit_notiz: { type: 'boolean' }, nur_aktuelle: { type: 'boolean' } } },
    lauf: (p) => {
      const s = new URLSearchParams();
      if (typeof p.seit === 'string' && p.seit !== '') s.set('seit', p.seit);
      if (typeof p.urteil === 'string' && p.urteil !== '') s.set('urteil', p.urteil);
      if (typeof p.mit_notiz === 'boolean') s.set('mit_notiz', p.mit_notiz ? '1' : '0');
      if (p.nur_aktuelle === true) s.set('nur_aktuelle', '1');
      const q = s.toString();
      return httpGrund('GET', `/presets/hoerbank/urteile${q ? `?${q}` : ''}`);
    } },
];

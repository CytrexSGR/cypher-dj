// The listening bench as hand tools: set the queue (by preset ids or by a search filter), control it, read the verdicts.
// The human listens and rates with the keys on the PRESETS page (Hoerbank); this hand fills the queue and reads what the human decided.
import { type Json, httpGrund, isObj, type Werkzeug, fehlerAntwort } from './hand_core.ts';
import { langText } from './commands_help.ts';

const AKTIONEN = ['start', 'stand', 'weiter', 'zurueck', 'spiele', 'stopp', 'ende', 'entwurf', 'entwuerfe'] as const;
const ENTWURF_FELDER = ['name', 'graph', 'werte', 'beschreibung', 'tags', 'notiz'] as const;
const FILTER_FELDER = ['familie', 'art', 'unterart', 'charakter', 'genre', 'einsatz', 'energie', 'geraet', 'herkunft'] as const;
const URTEILE = ['behalten', 'ueberarbeiten', 'verwerfen'] as const;

export const WERKZEUGE_HOERBANK: Werkzeug[] = [
  { name: 'hoerbank', description: langText('hoerbank',
    'The listening bench: lets the human audition many presets one after the other with the keyboard. '
    + 'aktion start (default) sets the queue (ids, or filter like presets_suchen; nur_ungehoert) and plays the first one; every preset sounds as a loop at one common loudness (-18 LUFS). '
    + 'ausgang kopfhoerer, lautsprecher or auto; speakers are refused while the master carries a running set (grund master_belegt). '
    + 'stand, weiter, zurueck, spiele, stopp, ende steer the bench. entwurf {entwuerfe: [{name, graph, werte, beschreibung, tags?, notiz?}]} puts sounds that are not in the library on the bench as drafts; entwuerfe lists the drafts. '
    + 'The human keeps, reworks or discards with the keys 1, 2, 3. Read the result with hoerbank_urteile.',
    'The listening bench: lets the human audition many presets one after the other with the keyboard instead of confirming each with "next". '
    + 'aktion start (default) sets the queue and starts playing the first one: ids = a list of preset ids <werk|nutzer>:<geraet>/<slug> as presets_suchen returns them (in that order), '
    + 'or filter = the same fields as presets_suchen (art, unterart, charakter, genre, einsatz, energie, familie, geraet, herkunft; plus q for free text) for every preset that matches; '
    + 'nur_ungehoert true leaves out presets that already have a current verdict (a preset whose sound changed since its verdict counts as unheard again). '
    + 'Every preset sounds as a loop of a phrase that fits its genre and role at the genre tempo, at one common loudness (-18 LUFS); drums, percussion and fx keep the starter loop. '
    + 'ausgang: kopfhoerer (the headphone cue), lautsprecher (the studio master) or auto (default: headphones when connected, else speakers). '
    + 'Speakers are refused while the master carries a running set (state grund master_belegt): the bench never plays into a live set unless headphones are used. '
    + 'The human keeps, reworks or discards with the keys 1, 2, 3 (N adds a note); I get no audio back. aktion stand reads the queue, the current preset, the verdict and the output; '
    + 'weiter, zurueck, spiele, stopp move or pause; ende closes the bench. Read the result with hoerbank_urteile. '
    + 'aktion entwurf builds sounds the library does not have yet and puts them on the bench: entwuerfe = a list of drafts {name, graph (an instrument graph of graphen), werte {knob1..knobN: 0..1, the numbers of the graph\'s regler}, '
    + 'beschreibung (the preset description: art, unterart, charakter, genre, einsatz, energie, text), tags?, notiz?}. Each draft is checked like a saved preset (word lists, ranges, knobs of the graph, can it be previewed) and rendered like any preset, '
    + 'but it is NOT in the library: it waits on the bench as entwurf:baukasten/<slug> until the human keeps it (key 1: it becomes a user preset marked as Cypher\'s, answer field befoerdert {von, nach}); rework (2) and discard (3) leave it as a draft with its verdict. '
    + 'A bench that is not running starts with the drafts; a running one keeps its place and plays the drafts after the queue. A sound that is already in the library or among the drafts is not built again (entwuerfe.doppelt names where it is). '
    + 'Answer: the state plus entwuerfe {angelegt [{id, name}], doppelt [{name, id}], abgelehnt [{name, grund, text}]}. aktion entwuerfe lists the drafts on disk {anzahl, ungehoert, entwuerfe [{id, name, graph, urteil, eingereiht}]}. Answer: the state {aktiv, spielt, index, anzahl, aktuell, bewertet, ausgang, grund, uebersprungen}.'),
    inputSchema: { type: 'object', properties: {
      aktion: { type: 'string', enum: [...AKTIONEN], description: 'default start' },
      ids: { type: 'array', items: { type: 'string' }, description: 'start: preset ids in the order to listen' },
      filter: { type: 'object', description: `start: a preset search (${FILTER_FELDER.join(', ')}, q); the word lists are those of presets_suchen`, additionalProperties: true },
      nur_ungehoert: { type: 'boolean', description: 'start: only presets without a current verdict' },
      ausgang: { type: 'string', enum: ['auto', 'kopfhoerer', 'lautsprecher'], description: 'start and entwurf: where it sounds; default auto' },
      entwuerfe: { type: 'array', maxItems: 24, items: { type: 'object', required: ['name', 'graph', 'werte', 'beschreibung'], additionalProperties: false,
        properties: { name: { type: 'string' }, graph: { type: 'string' }, werte: { type: 'object', additionalProperties: { type: 'number' } }, beschreibung: { type: 'object', additionalProperties: true },
          tags: { type: 'array', items: { type: 'string' } }, notiz: { type: 'string' } } }, description: 'entwurf: the drafts to build and queue (1 to 24)' } } },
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

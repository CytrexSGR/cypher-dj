// Moved unchanged out of hand.ts: the project tools (proj_liste to proj_strom_aufnehmen) of the tool table.
import path from 'node:path';
import { fuerHand, terzVon, TERZ_HZ, ROLLEN, type AnalyseAntwort } from '../ui/project/sound_contract.ts';   // ANALYZE: the hand answer is the contract's reduction of the page answer
import { DEEP_FAKTOR } from '../ui/project/direction.ts';   // review U4: the deep size in the text is the code's own
import {
  type Json, proTaktVon, schluessel, http, httpGrund,FRIST_VORGABE_MS, fristText, FLUECHTIG_SATZ, httpLang, zahl, deck, raster, definiert, type Werkzeug, fehlerAntwort, mitRev, PLACE_LETTERS, PLACE_NUMBERS, STUDIO_INSTRUMENT_STREAMS, INTERNAL_INPUTS, LETTERS_TO, LETTERS_DOTS, LETTER_STRIP_MAP, FREE_PLACE_LETTERS, PLAYER_LETTERS_OR, PLAYER_NUMBERS_OR, PLAYER_LETTER_STRIP_MAP, noPlayerRefusal, FREE_LETTERS_TO, FREE_NUMBERS_TO, FREE_LETTER_STRIP_MAP, STRIPS_LIST, BUS_SPAN, SEND_SPAN, span, placeSlot,
} from './hand_core.ts';
import { projLageForm } from './hand_state_kompakt.ts';
import { gewissenFeld } from './hand_gewissen.ts';
import { insertArtenListe, insertSchema, SCHEMA_ARTEN } from '../ui/project/insert_schema.ts';
import { autoAusText } from '../ui/auto_off_text.ts';
import { befehlIndex, befehlAntwort, langText } from './commands_help.ts';
import { mixText } from './hand_mix_text.ts';
import { VERLAUF_TEXT, verlaufSchema, verlaufLauf } from './hand_history.ts';

// proj_analyse urteil: seconds one call waits for the run before it answers laeuft with the progress (the MCP client gives up after 1800 s of silence)
export const WARTE_S_VORGABE = 300;
// platz_setzen with track or stems on a place without a player (spec eight-places D1) is refused here, the whole call: the page server
// takes it today and the place would stay silent.
const keinPlayerPlatz = (befehle: unknown): { code: number; j: Json } | null => {
  for (const b of Array.isArray(befehle) ? befehle as (Json | null)[] : []) {
    if (b?.befehl !== 'platz_setzen' || (b.typ !== 'track' && b.typ !== 'stems')) continue;
    const nein = noPlayerRefusal(b.platz);
    if (nein !== null) return nein;
  }
  return null;
};

export const WERKZEUGE_PROJ: Werkzeug[] = [
  // D1 S2 (Spec 3.5): Produktion. Schreiben sperrt Stop Cypher (409 ki_gestoppt, Seiten-Server); Projekt löschen gibt es hier nicht.
  { name: 'proj_liste', description: 'Production projects (PRODUCTION view): slug, name, last change (geaendert), last opened (zuletzt); the most recently opened is first.',
    inputSchema: { type: 'object', properties: {} }, lauf: () => http('GET', '/proj/liste') },
  // browser plan 2 (B3, B12, B18): the files of the open project. The pinned tool count of hand_mcp.test.mjs is set by the main instance after all browser plans merged.
  { name: 'proj_dateien', description: 'The files of the OPEN project (THIS PROJECT of the browser). Without aktion it reads: {audio: [{sha256, name, pfad, clips, fehlt}], midi: [{clip_id, spur_id, name}], '
    + 'takes: [{datei, spur_id?, gerettet}], exporte, stems, bounces, resamples: [{datei, zeit}], instrumente: [{spur_id, spur_name, geraet}], kits: [name], presets: [origin id], fehlend: [sha256 of every missing audio file]}. '
    + '409 kein_projekt without an open project. '
    + 'aktion finden {sha256}: looks the file up in the catalogue and the project and copies it into <project>/audio/ when it sits elsewhere: {ok: true, pfad} or 200 {ok: false, grund: nicht_gefunden} (503 katalog_fehlt without a catalogue). '
    + 'aktion relink {sha256, pfad}: copies the file at pfad into <project>/audio/ when its content hash is sha256 (409 sha_stimmt_nicht otherwise, 400 datei_unlesbar for a directory or unreadable path); project.json is not edited. '
    + 'aktion aufraeumen {nur_zeigen?}: files that no clip or loop cell names (audio/ copies, takes, stems, bounces, resamples; never export/, rescued takes, versions or anything while a recording run file exists) are listed, and moved into <project>/.papierkorb/<UTC stamp>/ unless nur_zeigen is true: {dateien: [relative paths], verschoben}. Nothing is deleted. Writes are refused 409 ki_gestoppt while Stop Cypher is on.',
    inputSchema: { type: 'object', properties: { aktion: { type: 'string', enum: ['finden', 'relink', 'aufraeumen'] }, sha256: { type: 'string', description: 'finden and relink: sha256 of the audio file (from the audio or fehlend list)' },
      pfad: { type: 'string', description: 'relink: absolute path of the file on this machine' }, nur_zeigen: { type: 'boolean', description: 'aufraeumen: only list, move nothing' } } },
    lauf: async (p) => {
      if (p.aktion === undefined) return http('GET', '/proj/dateien');
      if (p.aktion === 'finden') return http('POST', '/proj/finden', definiert(p, 'sha256'));
      if (p.aktion === 'relink') return http('POST', '/proj/relink', definiert(p, 'sha256', 'pfad'));
      if (p.aktion === 'aufraeumen') return http('POST', '/proj/aufraeumen', definiert(p, 'nur_zeigen'));
      return { code: 400, j: { fehler: 'aktion_unbekannt', text: 'aktion must be finden, relink or aufraeumen' } };
    } },
  { name: 'proj_umbenennen', description: 'Rename a STORED project (the shown name only; the folder and slug stay). slug: the project folder from proj_liste; name: 1 to 80 characters. '
    + 'The OPEN project cannot be renamed (409 projekt_offen: save a copy with a new name or open another project first); 409 name_vergeben when another project has that name (case-insensitive), 400 name_ungueltig, 404 unbekannt. Refused 409 ki_gestoppt while Stop Cypher is on. Answer: {ok: true, slug}.',
    inputSchema: { type: 'object', properties: { slug: { type: 'string' }, name: { type: 'string' } }, required: ['slug', 'name'] },
    lauf: (p) => http('POST', '/proj/umbenennen', definiert(p, 'slug', 'name')) },
  // plan live-module task 10: the module library (saved live modules; spec 6.7)
  { name: 'module_suchen', description: 'Search the module library: the live modules saved at export, when their stems arrived and when a slot was cleared, plus every group saved with modul_speichern. '
    + 'q: words that must all occur (case-insensitive) in the source title, artist, set, date, key or group name; sha: the library sha256 of the source track. Newest first. '
    + 'Each hit: id (use it with modul_einsetzen), titel, kuenstler, tonart, datum, set, bpm, laenge_beats, stems (false = loop only), audio_fehlt, spuren.',
    inputSchema: { type: 'object', properties: { q: { type: 'string' }, sha: { type: 'string', description: 'sha256 of the source track' } } },
    lauf: (p) => { const q = new URLSearchParams(definiert(p, 'q', 'sha') as Record<string, string>).toString(); return http('GET', `/module${q ? `?${q}` : ''}`); } },
  { name: 'modul_einsetzen', description: 'Place a saved module into the OPEN project as one top group (the whole tree gets new ids, the audio is copied into the project, one undo step: proj_undo takes it back). '
    + 'In a production project the module keeps its origin but no live slot; in the live container it takes a place (slot ' + PLAYER_LETTERS_OR + ' = place ' + PLAYER_NUMBERS_OR + ', ' + PLAYER_LETTER_STRIP_MAP + '; default the first free place whose channel is closed, order C, D, A, B) with its group fader and the trim of the place at 0 dB and plays through the strip of that container. '
    + 'Refusals: kanal_offen (live container: the channel of the place is open, PFL does not matter), routing_grenze (not enough free tracks or groups: 128 tracks, 16 groups), slot_belegt (live container, no free slot), modul_unbekannt, modul_nicht_einsetzbar (sends, inserts, takes, freezes, host or rack instruments, or insert and rack automation inside; Baukasten and RB-338 instrument tracks, MIDI clips, blend and blend lanes are carried; at most 32 Baukasten tracks count for routing_grenze), kein_projekt, ki_gestoppt.',
    inputSchema: { type: 'object', properties: { modul_id: { type: 'string', description: 'id from module_suchen' }, slot: placeSlot() }, required: ['modul_id'] },
    lauf: async (p) => noPlayerRefusal(p.slot) ?? http('POST', '/modul/einsetzen', p) },
  { name: 'modul_speichern', description: 'Save a top group of the open project (one that plays into the master; its member groups and tracks come with it) as a module of the library, with copies of its audio. '
    + 'A group without a module origin gets a minimal one (title = group name, date). Answers modul_id. A group inside another group is refused (argument_ungueltig).',
    inputSchema: { type: 'object', properties: { gruppe_id: { type: 'string', description: 'group id from proj_lage, e.g. g3' } }, required: ['gruppe_id'] },
    lauf: (p) => http('POST', '/modul/speichern', p) },
  // 1.9 (L25): the kits a kit track can play, read from the kit folder of the page server
  { name: 'proj_kits', description: 'Kits for kit tracks: the kit folder of the page server (CYPHERDJ_KIT_ORDNER, else ~/.config/cypherdj/kits, which is a link to the kits folder of the home folder, by default ~/cypherdj/werke/kits, once that layout is in use) lists every folder that holds a kit.json of the right shape: kits [{name, klaenge = number of sounds}], sorted by name. Use a name as geraet.kit in proj_aendern spur_neu / spur_aendern (geraet {art: intern, name: kit, kit}). The server checks only the shape; the core loads the sound files when the playback is loaded and refuses it with reason format when a kit does not load. '
    + 'With name (and quelle projekt for a kit that the open project keeps in its own folder; default the global kit folder) it answers the sounds of that one kit instead: {name, klaenge: [{note, name: "bd:3"}], namen: [{name: "bd", varianten: 4, sekunden: [..]}]}: the sound names a Strudel pattern may use (bd:3 = variant 3 of bd; an unknown name is dropped silently), the number of variants of each and the length in seconds of each variant (null where the kit holds no frame count); kit_unbekannt (404) for a kit that is not there.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', minLength: 1, maxLength: 32, description: 'one kit: answer its sound names' }, quelle: { type: 'string', enum: ['global', 'projekt'], description: 'with name: where the kit lives' } } },
    lauf: (p) => {
      const { name, quelle } = p as Json;
      if (typeof name !== 'string') return http('GET', '/proj/kits');
      return httpGrund('GET', `/kits/klaenge?name=${encodeURIComponent(name)}${quelle === 'projekt' ? '&quelle=projekt' : ''}`);
    } },
  // browser plan 5 (B18): the kit management routes. Export and import are owner routes the hand cannot reach (a kit zip is classified by import_datei and installed by the page).
  { name: 'kits', description: langText('kits', 'Manage the kit folder of the page server. aktion liste: every kit, global and of the open project, as kits [{name, pads, quelle: global|projekt}]. zeige {name, quelle?}: the sound names of one kit: namen [{name: bd, varianten: 4, sekunden: [length of each variant]}] and klaenge [{note, name: "bd:3"}] (an unknown name in a pattern is dropped silently; quelle projekt = the kit of the open project). aktion: liste | zeige | umbenennen | kopie | loeschen | vorhoeren | aus_ordner | aus_dateien | pad_bearbeiten | klang_einstellen | stimmen.',
      'Manage the kit folder of the page server. aktion liste: every kit, global and of the open project, as kits [{name, pads, quelle: global|projekt}]. '
    + 'zeige {name, quelle?}: the sound names of one kit: namen [{name: bd, varianten: 4, sekunden: [length of each variant]}] and klaenge [{note, name: "bd:3"}] (an unknown name in a pattern is dropped silently; quelle projekt = the kit of the open project). '
    + 'A name with a plus, <base>+<extra> (the kit a stream plays, the ziel or kit_teile of ueberblick, e.g. techno+rec), is no folder: zeige answers its parts as the stream resolves them, {name, teile, klaenge [{note, name, aus: part, ueberdeckt?: the part it hides}], namen [{name, varianten, sekunden, aus: [parts], ring?}], text}: the later part wins on a sound name both hold (ueberdeckt), its notes count from 128, and ring is the length the variant number wraps over when both parts hold the name; a part that is no kit is named in a kit_unbekannt (404). liste stays the folders. '
    + 'umbenennen {name, neu}: renames a kit (refused with kit_in_benutzung when a project uses it). kopie {name, neu?}: copies a kit (default name <name>-2). loeschen {name, trotzdem?}: moves a kit to the kit folder bin (kit_in_benutzung unless trotzdem: true). '
    + 'vorhoeren {name, pad?}: plays the kit (one pad by its note number, else all pads) on the headphone cue (kein_kopfhoerer without headphones). aus_ordner {pfad, name, rekursiv?}: builds a new kit from the audio files of a folder (absolute path inside the home folder, /media or /mnt), kick first, up to 128 pads (notes 36 to 127, then 0 to 35); the files of a class become bd:0..n, sd:0..n and so on (a bank with several variants gets a round-robin group); rekursiv: true reads the sub folders too (a plain file name takes the class of its folder name); the answer lists the files left over (uebrig). '
    + 'aus_dateien {dateien, name, normieren_db?}: builds a kit from an ordered list of 1 to 128 audio files (absolute paths inside the home folder, /media or /mnt): the first file becomes pad 36, the order is kept, a file that cannot be used is refused. normieren_db (-24..0, also accepted by aus_ordner) scales every pad to that sample peak (gain at most +24 dB); the answer then adds gain_db (per pad) and begrenzt (files that hit the cap). namen (also aus_ordner): \'dateiname\' names each pad after its file stem (stay.wav -> stay:0, so s("stay") plays it), or a list of one bank per file (aus_dateien only); absent: kick/snare/... from the name or the sound. '
    + 'aus_ordner and aus_dateien take an: <kit> instead of name to append to a running kit: the sounds go onto its free notes only, in place (a version a saved project names is frozen first, answer fassung), the whole append is one undo step of the rack, what does not fit is listed in uebrig (kit_voll when the kit has no free note, kit_eingefroren for a frozen version); the answer is {name, pads, angehaengt, noten, uebrig, fassung}. '
    + 'pad_bearbeiten {name, pad, start_ms?, ende_ms?, ausblenden_ms?, gain_db?}: edits the sound of one pad (pad = note number): start_ms/ende_ms cut it (ende_ms = where it now ends, so a tail is trimmed), ausblenden_ms fades the end out to exactly 0, gain_db changes the level; at least one of the four. It writes a new sound file and keeps the old one in the kit bin; a kit that a project names is not changed, the edit lands in a copy <name>-2 (answer kopie: true, name = the copy). Answers {ok, name, kopie, pad, frames}. '
    + 'klang_einstellen {name, pad, halbton?, start_ms?, ende_ms?, attack_ms?, release_ms?, halten?, choke?, tasten?}: sets the static sound parameters of one pad in kit.json (schema 2; the sound files stay untouched): halbton -48..48 pitch, start_ms/ende_ms the playing window, attack_ms 0..2000, release_ms 0..10000, halten (the sound is held while the note is held, then released), choke 0..255 (a new sound of the same group fades the others out; 0 none), tasten [lo, hi] (the notes of the range play this sound at another pitch, the range must hold the pad note and no other sound). null removes a field; with no parameter left the kit is schema 1 again. A kit that a project names is copied first (kopie: true, name = the copy). Answers {ok, name, kopie, pad, schema, klang}. '
    + 'stimmen {name, tonart?}: writes a tuned copy <name>-<note> (techno -> techno-a, techno-cs) in the kit folder for a key: every tonal sound (kick, toms, sub, tonal percussion) gets its halbton shifted by the smallest step (at most 3 semitones, tonic preferred, else the fifth) that puts its measured f0 on the tonic or fifth; hats, snare, clap, cymbals stay. tonart is a note name (a, cs, bb) or 0..11, default the key of the open project. Answers {ok, name, von, tonika, neu, ueberschrieben, gestimmt, klaenge: [{note, name, f0, ziel, schritt, halbton, grund?}]}. The copy is a new kit, usable by that name everywhere (geraet.kit of a kit track, the Strudel kit of djk-start --strudel-kit); the source is never changed, an existing kit of that name is replaced only when it was made by stimmen (else kit_vorhanden); the replaced copy goes to the kit bin, and saved projects that play it, the open one too, keep its sound (choose the kit again there to hear the new tuning). '
    + 'name and neu are kit names (a-z, 0-9, _ and -, 1..32). quelle (global|projekt) says which kit of that name is meant when both exist. Every action answers the JSON of its route; a refusal carries fehler (the reason) and text.'),
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: ['liste', 'zeige', 'umbenennen', 'kopie', 'loeschen', 'vorhoeren', 'aus_ordner', 'aus_dateien', 'pad_bearbeiten', 'klang_einstellen', 'stimmen'] },
      name: { type: 'string', minLength: 1, maxLength: 65, description: 'a kit name (at most 32 characters); zeige also takes a composite <base>+<extra>' }, neu: { type: 'string', minLength: 1, maxLength: 32 },
      pad: { type: 'integer', minimum: 0, maximum: 127, description: 'vorhoeren, pad_bearbeiten: the note number of one pad' },
      start_ms: { type: ['number', 'null'], minimum: 0, description: 'pad_bearbeiten, klang_einstellen (window start): cut the sound before this time' },
      ende_ms: { type: ['number', 'null'], minimum: 0, description: 'pad_bearbeiten, klang_einstellen (window end): the sound ends at this time (cut the tail)' },
      ausblenden_ms: { type: 'number', minimum: 0, description: 'pad_bearbeiten: fade the end out over this time, last value 0' },
      gain_db: { type: 'number', minimum: -96, maximum: 24, description: 'pad_bearbeiten: level change in dB' },
      tonart: { type: ['string', 'integer'], description: 'stimmen: the key as note name (a, cs, bb) or pitch class 0..11; default the key of the open project' },
      halbton: { type: ['number', 'null'], minimum: -48, maximum: 48, description: 'klang_einstellen: pitch in semitones (null removes)' },
      attack_ms: { type: ['number', 'null'], minimum: 0, maximum: 2000, description: 'klang_einstellen: attack in ms' },
      release_ms: { type: ['number', 'null'], minimum: 0, maximum: 10000, description: 'klang_einstellen: release in ms' },
      halten: { type: ['boolean', 'null'], description: 'klang_einstellen: hold while the note is held' },
      choke: { type: ['integer', 'null'], minimum: 0, maximum: 255, description: 'klang_einstellen: choke group, 0 none' },
      tasten: { type: ['array', 'null'], minItems: 2, maxItems: 2, items: { type: 'integer', minimum: 0, maximum: 127 }, description: 'klang_einstellen: [lo, hi] key-follow range' },
      pfad: { type: 'string', minLength: 1, description: 'aus_ordner: absolute folder path' },
      an: { type: 'string', minLength: 1, maxLength: 32, description: 'aus_ordner, aus_dateien: append to this running kit (instead of name)' },
      rekursiv: { type: 'boolean', description: 'aus_ordner: read the sub folders too' },
      dateien: { type: 'array', minItems: 1, maxItems: 128, items: { type: 'string', minLength: 1 }, description: 'aus_dateien: absolute file paths in pad order' },
      normieren_db: { type: 'number', minimum: -24, maximum: 0, description: 'aus_dateien, aus_ordner: peak level of every pad in dBFS' },
      namen: { oneOf: [{ type: 'string', enum: ['dateiname'] }, { type: 'array', minItems: 1, maxItems: 128, items: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,15}$' } }], description: 'aus_dateien, aus_ordner: pad names, dateiname or one bank per file' },
      trotzdem: { type: 'boolean', description: 'loeschen: delete although a project names the kit' },
      quelle: { type: 'string', enum: ['global', 'projekt'] } } },
    lauf: (p) => {
      const { aktion, ...rest } = p as Json & { aktion?: unknown };
      if (aktion === 'liste') return httpGrund('GET', '/kits');
      if (aktion === 'zeige') {
        const { name, quelle } = rest as Json;
        if (typeof name !== 'string' || name === '') return Promise.resolve({ code: 400, j: { fehler: 'argument_ungueltig', text: 'zeige needs name (the kit name from liste)' } });
        return httpGrund('GET', `/kits/klaenge?name=${encodeURIComponent(name)}${quelle === 'projekt' ? '&quelle=projekt' : ''}`);
      }
      const route: Record<string, string> = { umbenennen: '/kits/umbenennen', kopie: '/kits/kopie', loeschen: '/kits/loeschen', vorhoeren: '/kits/vorhoeren', aus_ordner: '/kits/aus_ordner', aus_dateien: '/kits/aus_dateien', pad_bearbeiten: '/kits/pad_bearbeiten', klang_einstellen: '/kits/klang_einstellen', stimmen: '/kits/stimmen' };
      if (typeof aktion !== 'string' || !Object.hasOwn(route, aktion)) return Promise.resolve({ code: 400, j: { fehler: 'aktion_unbekannt', text: 'aktion must be one of liste, zeige, umbenennen, kopie, loeschen, vorhoeren, aus_ordner, aus_dateien, pad_bearbeiten, klang_einstellen, stimmen' } });
      return httpGrund('POST', route[aktion], rest as Json);
    } },
  // journey tours task 2: record the master mix of the studio (the page's REC MIX key); the recorder only reads the core's audio ring
  { name: 'mix_aufnahme', description: langText('mix_aufnahme', 'Record the master mix of the studio to a WAV file (the REC MIX key of the page). aktion start {name?, segment_min?}: starts the recorder, name is 1 to 40 characters from a-z, 0-9, _ and - (default: the date and time); answers {ok, datei, seit, s0?, beat_start?}: s0 = the core sample and beat_start = the core beat of the FIRST SAMPLE of the file. aktion marke {text?}: sets a mark at this moment in the set journal of the running recording. aktion history: what played, evening by evening, with a title list.',
      'Record the master mix of the studio to a WAV file (the REC MIX key of the page). aktion start {name?, segment_min?}: starts the recorder, name is 1 to 40 characters from a-z, 0-9, _ and - (default: the date and time); answers {ok, datei, seit, s0?, beat_start?}: s0 = the core sample and beat_start = the core beat of the FIRST SAMPLE of the file. The answer itself comes about 1 s after that sample, so its arrival time is not the file\'s zero: align other material with beat_start, never with the time of the answer (both are absent when the core clock or the recorder\'s start note was not there in time; the recording runs anyway). '
    + 'A long set is cut into files: after segment_min minutes (1 to 180, default 60) the recorder closes the file and goes on in the next one without losing a sample, so there is no limit in minutes (a WAV file holds 4 GiB); the files are <name>-01.wav, <name>-02.wav ... and <name>.segmente.json beside them lists them with their length; a recording that never reaches the first cut stays <name>.wav. It stops by itself with the end reason platte_voll when less than 2 GiB are free. '
    + 'stopp: ends the recording, answers {ok, datei, sekunden, luecken, spruenge, segmente} (segmente = [{datei, sekunden}], the files in order; datei is the name the recording was started under, which does not exist as a file once it was cut; luecken = stretches where the recorder lost frames and filled silence, spruenge = jumps of the audio clock; both 0 is a clean take). '
    + 'stand: {laeuft, datei?, seit?, sekunden?, spitze_db?, segmente?, beendet?} (spitze_db = the peak of the last 10 seconds in dBFS, absent before the first; segmente = the closed files and the open one as {datei, offen: true}; beendet = {datei, ende, sekunden, segmente}, told once when the recorder ended by itself, ende platte_voll = the disk was nearly full). The file lands in the recordings folder (CYPHERDJ_MITSCHNITTE, else ~/cypherdj/werke/mitschnitte); the recorder runs in its own user unit and survives a restart of the page server. '
    + 'Refusals carry fehler (the reason) and text: mitschnitt_laeuft (409, also while a demo recording runs; the recording of the ear is not in the way: a start ends it), kein_mitschnitt (409, stopp without one), kern_fehlt (503, the audio core is not running), mitschnitt_fehler (500, detail = the last line of the recorder log), name_ungueltig (400), argument_ungueltig (400, segment_min outside 1 to 180). '
    + 'marke {text?}: the human liked this moment ("merken", "that was good"): writes a mark into the set journal of the running recording, answers {ok, s} (s = seconds into the recording); refused kein_mitschnitt without one; it starts and stops nothing. '
    + 'history {evenings?}: what was audible on the master for at least 30 seconds (tracks, loop player cells, groove machines, SEQ, modules and Strudel sets), {running, evenings: [{date, lines: [{at, until, kind, name, artist?, bpm?, camelot?, material_id?, place}], exports: [{recording, text}]}]}, newest evening first (default 10, at most 60); text = the title list, one "m:ss Name" line each, the marks of the named REC MIX recording (recording null: clock times). '
    + 'projekt {datei?, von_s?, takte?, marke?}: turns a stopped set into a new project (clips, lanes, sections; streams, groove machines and the loops of the loop player), answers {slug, name, takte, abschnitte, spuren, hinweise}. Without von_s, takte and marke: the whole set. With one of them: a part of it (von_s = seconds into the recording, what HISTORY shows, snapped back to the bar; marke = the n-th mark of the recording, -1 the last, with the window centred on it; takte = bars, absent = about 8 minutes), and the recording of the same part lies under it as the muted track LIVE (S on it plays the evening alone, releasing S brings the rebuild back). Refused kein_journal, journal_kaputt, set_zu_kurz, keine_marke, fenster_tempo, fenster_neustart.' + FLUECHTIG_SATZ),
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: ['start', 'stopp', 'stand', 'projekt', 'history', 'marke'] },
      text: { type: 'string', maxLength: 200, description: 'marke: what was good, in a few words' },
      evenings: { type: 'integer', minimum: 1, maximum: 60, description: 'history: how many evenings, default 10' },
      name: { type: 'string', minLength: 1, maxLength: 40, pattern: '^[a-z0-9_-]{1,40}$', description: 'start: the file name without .wav' },
      datei: { type: 'string', minLength: 1, maxLength: 120, description: 'projekt: the recording to convert (name with or without .wav), absent = the newest set journal' },
      segment_min: { type: 'number', minimum: 1, maximum: 180, description: 'start: minutes per recording file, default 60' }, von_s: { type: 'number', minimum: 0, description: 'projekt: where the part starts, seconds into the recording' }, takte: { type: 'integer', minimum: 1, maximum: 512, description: 'projekt: how many bars, default about 8 minutes' }, marke: { type: 'integer', description: 'projekt: the part around this mark of the recording (1 = first, -1 = last)' } } },
    lauf: (p) => {
      const { aktion, name, segment_min, datei, evenings, text, von_s, takte, marke } = p as Json & { von_s?: unknown; takte?: unknown; marke?: unknown; aktion?: unknown; name?: unknown; segment_min?: unknown; datei?: unknown; evenings?: unknown; text?: unknown };
      if (aktion === 'marke') return httpGrund('POST', '/mitschnitt/marke', text === undefined ? {} : { text });
      if (aktion === 'history') return httpGrund('GET', evenings === undefined ? '/history' : `/history?evenings=${Number(evenings)}`);
      if (aktion === 'projekt') return httpGrund('POST', '/mitschnitt/projekt', Object.fromEntries(Object.entries({ datei, von_s, takte, marke }).filter(([, v]) => v !== undefined)));
      if (aktion === 'stand') return httpGrund('GET', '/mitschnitt/stand');
      if (aktion === 'stopp') return httpGrund('POST', '/mitschnitt/stopp', {});
      if (aktion === 'start') return httpGrund('POST', '/mitschnitt/start', { ...(name === undefined ? {} : { name }), ...(segment_min === undefined ? {} : { segment_min }) });
      return Promise.resolve({ code: 400, j: { fehler: 'aktion_unbekannt', text: 'aktion must be one of start, stopp, stand, projekt, history, marke' } });
    } },
  // strudel-clip: the friendly way to the clip_aus_muster command of proj_aendern (same server command, same one undo step), with the report
  { name: 'proj_muster', description: langText('proj_muster', 'A Strudel pattern becomes a MIDI clip in the arrangement, with its envelopes: one call instead of dozens of notes. Same as proj_aendern with the command clip_aus_muster (that text has the full rules); this tool sends exactly that one command. New clip: spur_id (an instrument track from proj_lage: RB-338, Baukasten, Surge or a KIT track), start_beat, code, takte? (cycles; absent = as long as the pattern takes to repeat).',
      'A Strudel pattern becomes a MIDI clip in the arrangement, with its envelopes: one call instead of dozens of notes. Same as proj_aendern with the command clip_aus_muster (that text has the full rules); this tool sends exactly that one command. '
    + 'New clip: spur_id (an instrument track from proj_lage: RB-338, Baukasten, Surge or a KIT track), start_beat, code, takte? (cycles; absent = as long as the pattern takes to repeat). Generate a clip again from its stored pattern: clip_id alone (or clip_id + code for a new pattern). 1 cycle = 4 beats at every project meter: in a project with n/4 other than 4/4 a clip is not a whole number of bars of the project, and the same code in the live studio runs n beats per cycle. '
    + 'Kit track: s("bd*4, ~ hh ~ hh") (names of the kit, bd:2 = third bd; an unknown name is refused klang_unbekannt with the list of the kit sounds). Instrument track: note("gs1 ~ gs1 b1").velocity("<0.8 1>") or n("0 2 4").scale("C:minor"). '
    + 'Answers {rev, kern, noten_zahl, muster: [{clip_id, spur_id, noten_zahl, takte, loop_beats (null = none), huellkurven: [targets that were drawn], ohne_ziel: [Strudel fields that have NO target here and were not applied], hinweise: [text]}]}. ohne_ziel is the honest list: speed ... do nothing. On a Baukasten graph track every role name the graph has a knob for (cutoff, resonance, drive, lpenv, wt, attack, decay, release, level, tune, detune, wobble) and k1..k64 draw an envelope on that knob (value = knob position 0..1, cutoff in Hz, resonance as today); a role the graph has no knob for is refused per field with ohne_ziel_gruende kein_knopf and a text naming the roles the graph has. Only latched knobs act per note in the arrangement, all others move once per block. On a Surge track the roles of the CC table (cutoff, resonance, lpenv, drive, wt, detune, wobble, decay, release, room, delay; the others by their a_* name or cc<c>) draw an absolute envelope geraet.cc<c> (value 0..1, 7-bit CC, sticky, last writer wins); a role without a CC row is refused with kein_knopf. Plugin tracks refuse these fields (modular graph tracks and Surge tracks only); room and delay need a send on a graph track. '
    + 'Examples: {spur_id: "s1", start_beat: 0, code: "s(\"bd*4, ~ hh ~ hh\")"} for a kick and hat bar on a kit track; {spur_id: "s2", start_beat: 16, takte: 8, code: "note(\"gs1 ~ gs1 b1\").velocity(\"<0.8 1>\").cutoff(sine.range(300,3000).slow(4))"} for an 8 bar bass with a filter sweep (cutoff envelope on an RB-338 track). '
    + 'Generating a clip again that was edited by hand since (notes or envelopes) is refused handarbeit_vorhanden unless ueberschreiben is true. A pattern that does not run is refused muster_fehler with the line and column; nothing is created. The result is an ordinary clip: edit its notes with noten_aendern / proj_aendern, move it with clip_aendern.'),
    inputSchema: { type: 'object', properties: { spur_id: { type: 'string', description: 'a new clip on this instrument track (give start_beat and code)' },
      start_beat: { type: 'number', minimum: 0, description: 'new clip: start in beats from the project start' },
      clip_id: { type: 'string', description: 'generate this MIDI clip again (from its stored pattern, or from code)' },
      code: { type: 'string', minLength: 1, maxLength: 8192, description: 'the Strudel pattern, one JavaScript expression' },
      takte: { type: 'number', exclusiveMinimum: 0, maximum: 1024, description: 'clip length in bars; absent = until the pattern repeats (new clip) or the clip length (existing clip)' },
      name: { type: 'string', maxLength: 80 }, ueberschreiben: { type: 'boolean', description: 'replace hand work (notes or envelopes changed since the pattern made them)' },
      label: { type: 'string', minLength: 1, maxLength: 200, description: 'history label, default "Pattern"' }, rev: { type: 'integer', minimum: 0 } } },
    lauf: (p) => {
      const befehl: Json = { befehl: 'clip_aus_muster' };
      for (const k of ['spur_id', 'start_beat', 'clip_id', 'code', 'takte', 'name', 'ueberschreiben']) if (p[k] !== undefined) befehl[k] = p[k];
      return mitRev(p, '/proj/aendern', { label: typeof p.label === 'string' ? p.label : 'Pattern', befehle: [befehl] });
    } },
  // MIDI import (spec 2026-11-10-midi-import): one call, the same route as the page's Import MIDI dialog
  { name: 'proj_midi_import', description: langText('proj_midi_import', 'Import a Standard MIDI file (.mid, format 0 or 1) into the open project: one instrument track with one MIDI clip per (MIDI track, channel) that has notes, the project tempo from the file, all in ONE undo step (proj_undo takes it all back). Give pfad (absolute path of a .mid/.midi/.rmi file on this machine, at most 8 MiB). vorschau: true reads the file and answers the report without changing anything (use it first on a big file).',
      'Import a Standard MIDI file (.mid, format 0 or 1) into the open project: one instrument track with one MIDI clip per (MIDI track, channel) that has notes, the project tempo from the file, all in ONE undo step (proj_undo takes it all back). '
    + 'Give pfad (absolute path of a .mid/.midi/.rmi file on this machine, at most 8 MiB). vorschau: true reads the file and answers the report without changing anything (use it first on a big file). '
    + 'Answers {bericht, angelegt}: bericht = {datei {format, ticks_pro_viertel, midi_spuren, spuren_mit_noten, noten, laenge_beats, dauer_s}, tempo {quelle_bpm, gesetzt_bpm (null = project tempo kept), aenderungen (tempo changes in the file, counted; they become tempo map entries when the tempo of the file is taken, a per-beat staircase of an exported ramp comes back as one ramp, hint midi_tempo_rampe), aenderungen_liste, karte_eintraege (the entries of the tempo map the import creates; absent where none is), karte_gekuerzt {letzter_beat, nicht_abgebildet} (where the map was cut)}, '
    + 'taktart {quelle [n, d], projekt [n, 4], abweichend} (an empty project takes the first meter of the file when it is n/4, n 2..12, through a leading taktart_setzen; otherwise the project meter stays, the beat positions are kept and the bar lines will not line up with the source bars), spuren [{schluessel "<midi track>.<channel 1..16>", name (the MIDI track name, else the GM program name), kanal, programm, programm_name, schlagzeug, noten, von_beat, bis_beat, polyphonie, geraet (null = no sound), geraet_text, stumm, hinweise}], '
    + 'nicht_angelegt, summe {spuren, clips, noten, ohne_klang}, ignoriert (controllers, pitch bend, ... counted, not carried over), hinweise [{code, text}], anlegbar}; angelegt = [{schluessel, name, spur_id, clip_id}]. Note positions are exact (tick / ticks per quarter = beats); a clip starts on the whole beat before its first note. '
    + 'Instruments: channel 10 (drums) goes to a kit track on the GM drum kit `gm` (the import builds it from the kit techno when the kit folder has none: note N plays the GM sound N, electronic stand-ins); without any kit the drum track exists muted with a hint. '
    + 'Every other part gets the RB-338 (the instrument that scales to 128 tracks; it plays ONE note at a time, so chord parts lose notes: `polyphonie` and the hint midi_mono say where). profil poly puts the parts with chords on Baukasten graphs by GM family (at most 8, only graphs the instance has). '
    + 'zuordnung {"<schluessel>": device} overrides the choice per part: rb338, kit:<name>, bk:<graph>, surge[:1|2], keins (or null: the track is created muted, no sound), or a geraet object as in proj_aendern spur_neu. auswahl [schluessel, ...] imports only those parts (default: all). '
    + 'tempo: auto (default: take the first tempo of the file when the project has no track yet, else keep the project tempo), uebernehmen (always), behalten (never); a tempo outside 60..200 is not set and the report says so. '
    + 'Refused with the reason (nothing is changed): smf_kein_smf, smf_format2, smf_smpte, smf_beschaedigt, smf_leer (the file), midi_datei_fehlt, midi_datei_zu_gross, midi_keine_noten, midi_schluessel_unbekannt, midi_zu_viele_spuren (more parts than free tracks of 128: the text names the numbers, select fewer), zu_gross (65536 notes per project), kein_projekt, rev_veraltet, ki_gestoppt, transport_laeuft, deck_laeuft (tempo).'),
    inputSchema: { type: 'object', required: ['pfad'], properties: {
      pfad: { type: 'string', minLength: 1, description: 'absolute path of the .mid file' },
      vorschau: { type: 'boolean', description: 'true: report only, change nothing' },
      auswahl: { type: 'array', items: { type: 'string' }, description: 'part keys "<midi track>.<channel>" from the report; default all parts with notes' },
      zuordnung: { type: 'object', description: 'part key -> rb338 | kit:<name> | bk:<graph> | surge[:1|2] | keins | null | a geraet object' },
      tempo: { type: 'string', enum: ['auto', 'uebernehmen', 'behalten'] },
      profil: { type: 'string', enum: ['einfach', 'poly'] },
      label: { type: 'string', minLength: 1, maxLength: 200, description: 'history label (default "MIDI import: <file name>")' },
      rev: { type: 'integer', minimum: 0 } } },
    lauf: (p) => {
      const { vorschau, rev, ...rest } = p;
      if (vorschau === true) return http('POST', '/proj/midi_import', { ...rest, vorschau: true });
      return mitRev({ rev }, '/proj/midi_import', rest);
    } },
  { name: 'proj_neu', description: 'Create a production project and open it: loads its (empty) playback into the core, sets erz/4 (the production group channel) neutral and all 128 track mixer slots. Closes the project that was open: a transport I started stops. While a transport the human started or took over with Stop Cypher is running (from the page, the hardware key, or unknown), it is refused with 409 transport_laeuft and nothing is stopped, opened or created: wait until the human stops it. Answers slug, rev, spuren (tracks with clips, notes only as noten_zahl), noten_zahl (notes per MIDI clip) and kern, not the whole project: read it with proj_lage. werkbank: true creates a workbench module instead (a production project with a module marker, loop 0..16 beats, at most 8 instrument tracks, tracks added with werkbank_spur_neu in proj_aendern); vorlage (techno-130-start: Drums 909 and Band Drive Bass, 4 bars, 130 BPM) fills the module in one history step labelled "Template <name>" and needs werkbank (vorlage needs werkbank); with a template it is refused with 409 deck_laeuft while a deck plays (it sets the project tempo), before anything is created. tracker: true creates a tracker project instead (the tracker view marker, nothing else; never together with werkbank): with vorlage 8bit-4kanal (8-BIT · 4 CHANNELS: four amiga tracks Ch 1..Ch 4 panned hard left, right, right, left, 125 BPM, a 64 row start pattern with bass, ARP arpeggio, melody with VIB, SLU and GLD, and drums) or chip (CHIP: Pulse 1, Pulse 2, Triangle, Noise, the same start pattern) it is filled in one history step labelled "Template <name>"; the template ids are checked against the tracker templates when tracker is set.',
    inputSchema: { type: 'object', required: ['name'], properties: { name: { type: 'string', minLength: 1, maxLength: 80 },
      werkbank: { type: 'boolean', description: 'true: create a workbench module (loop workbench) instead of a plain production project' },
      tracker: { type: 'boolean', description: 'true: create a tracker project (tracker view marker) instead of a plain production project; not together with werkbank' },
      vorlage: { type: 'string', enum: ['techno-130-start', '8bit-4kanal', 'chip'],
        description: 'template to fill the project with: techno-130-start only together with werkbank: true; 8bit-4kanal and chip only together with tracker: true' } } },
    lauf: (p) => http('POST', '/proj/neu?antwort=kurz', { name: p.name, ...(p.werkbank !== undefined ? { werkbank: p.werkbank } : {}),
      ...(p.tracker !== undefined ? { tracker: p.tracker } : {}), ...(p.vorlage !== undefined ? { vorlage: p.vorlage } : {}) }) },
  { name: 'proj_oeffnen', description: 'Open a production project by slug (from proj_liste): playback, erz/4 neutral, track mixer, loop, metronome go to the core. kern.regler_fehler lists mixer values the core refused (e.g. the human holds that fader); kern.regler_ohne_kern counts values without an answer (no core running). Closes the open project like proj_neu: a transport I started stops; while a transport the human started or took over with Stop Cypher is running, 409 transport_laeuft and nothing changes. Answers like proj_neu (slug, rev, spuren with noten_zahl per clip, noten_zahl, kern), not the notes; audio tracks with takes carry `takes_zahl` (count of take lanes); `vorhoeren` maps spur_id to the auditioned take_id. A clip with envelopes (huellkurve_setzen) shows `huellkurven: [{ziel, punkte_zahl, verknuepft? (false = unlinked), loop_beats?}]` without the points (the points via proj_auto clip_id).',
    inputSchema: { type: 'object', required: ['slug'], properties: { slug: { type: 'string' } } },
    lauf: (p) => http('POST', '/proj/oeffnen?antwort=kurz', { slug: p.slug }) },
  { name: 'proj_lage', description: langText('proj_lage', 'The open project as one read: tracks (id, nr), clips (id, noten_zahl; the notes themselves via proj_noten), instrument tracks with their MIDI stage, audio clips with their warp (the markers via proj_warp), mixer, tempo and tempo map, loop, arrangement markers, metronome, rev, plugin host stages.',
      'The open project (tracks with id and nr, clips with id and noten_zahl = number of notes (the notes themselves are not listed: read the notes of a MIDI clip, with their ids and positions, with proj_noten), instrument tracks with a MIDI stage show midi {aus?, kette (the stages present, in order: akkord, skala, arp, velocity, chance, groove), arp: {muster, rate, schritt_ms, schritte_je_takt (null when free), oktaven, gate_ms}, groove: {swing, raster, humanise_ms, art? (rosa), vel?} (when set), zaehler: {gehalten (input pitches held now), ein (input notes taken in), aus (notes the stage sent; a step skipped by chance does not count), verloren (input notes dropped, should stay 0)} as the core reports them twice a second, counted since the playback was loaded, null until the core has reported} (step and gate in milliseconds at the project tempo; change with proj_aendern midi_stufe_setzen), tracks with an automation line show lanes [{id, ziel, punkte_zahl, gesperrt? (true when locked)}] (the points themselves via proj_auto), audio tracks with takes carry `takes_zahl` (count of take lanes); `vorhoeren` maps spur_id to the auditioned take_id (audition with take_vorhoeren; instrument tracks have takes too), a clip with envelopes (huellkurve_setzen) shows `huellkurven: [{ziel, punkte_zahl, verknuepft? (false = unlinked), loop_beats?}]` without the points (the points via proj_auto clip_id), audio clips with warp {an, modus (repitch | beats | complex | tones), quelle, eins_unsicher, versatz_beats, marker_zahl, beats? (only when set: {raster, loop, huelle}; absent = default transienten/vor/100)} (the markers themselves via proj_warp); analyse [{clip_id, status: wartet|laeuft}] lists tracks the Werkstatt is analysing for a warp (absent when none), mixer, tempo, tempo_karte (only with a tempo map: {basis (the tempo at beat 0), punkte: [[beat, bpm, rampe_beats]]}; and kern.tempo_karte aktiv | uebersteuert | aus, how the core plays it: uebersteuert = a tempo control or ramp of the human holds the tempo, aus = switched off; change with proj_aendern tempo_punkt, proj_transport tempo_karte_an), loop, marker (the arrangement markers [{id, beat, name, farbe?}] sorted by beat, absent when there is none; proj_aendern marker_setzen and marker_loeschen change them), metronome, rev; `hosts: HostLage[]` while the project has plugin stages: {insert_id, h (host number 1..8), status (startet | bereit | fehlt | ausfall), latenz (samples: round trip + the latency the plugin reports + the extra), gemessen, grund?, fenster (its window is open), anzeige (the plugin has a UI of its own; null = unknown)}) and the core state of the arrangement (kern.rev_geladen = playback number loaded, kern.status 0 stopped, 1 waiting, 2 playing, 3 a freeze or resample tap runs; kern.limiter_db = gain reduction of the set limiter in dB, 0 idle, negative while it reduces, absent until the core has reported). stems {auftrag_id, clip_id, zustand (laeuft | fertig | abgebrochen | veraltet | fehler), stufe (laden | trennen | schreiben), prozent, grund?, text?, hinweis?, spuren?} is the last stem separation of this project (proj_stems), kept after its end; absent when none ran. slug null = no project open. wirte {1: {laeuft, fehler[]}, 2: {laeuft, fehler[]}} says per Surge production host (slot 1 = arr1, slot 2 = arr2) whether it is running and lists the entries of its status file (a running host is never refused for them; for a host that is down a fatal entry makes freeze, export and loudness refuse with wirt_fehler, else wirt_fehlt). baukasten [{kanal, graph}] is the saved sound snapshot (values via proj_bk). A lane the hand has overridden carries uebersteuert: true (the human grabbed that field: fader, pan, mute or solo of a track; the lane stays and plays again only after a re-enable, until then the field keeps the value the human set); Read it from the lane flag. Give a lane back with proj_auto_zustand. modulatoren [{id, nr, name?, art, form, takt | hz, phase, glatt_ms, an? (false = switched off), ziele [{strang_id, ziel, tiefe, polaritaet?}]}] (an envelope follower, art folger, lists quelle (track id), angriff_ms, abfall_ms, empfindlich_db instead of form, takt, hz and phase, and its targets are always polaritaet uni: offset = tiefe * envelope 0..1) lists the modulators of the project (absent when there is none; change them with proj_aendern mod_neu, mod_aendern, mod_loeschen). Call before proj_aendern. kern.nicht_geladen {rev_nicht_geladen, status, kern_grund, ursachen?, text} appears when the core refused the playback of the open revision (receipt 6): it then plays an older revision or nothing; ursachen names tracks whose graph lacks a sample file. '
    + 'Both arguments are optional and shorten the answer on the hand side; without them the answer is exactly as above (about 50 KB for a project of 18 tracks). '
    + 'spuren: [ids] keeps only the named tracks (s<n>), groups (g<n>) and returns (r<n>); master only when "master" is listed; the rest of the project (tempo, markers, kern, modulatoren, wirte) stays; '
    + 'the answer adds filter {spuren, nicht_gefunden: [ids that matched nothing]}. '
    + 'kompakt: true drops what makes the answer big and keeps the mixer picture: no insert values (every stage keeps id, art, slot, an and its identifying fields such as graph or sc; read its values with proj_routing, and the fields of a kind with insert_info), '
    + 'no knob values of a Baukasten device (geraet.parameter_zahl instead of parameter), no pattern code, no colours, no loop player cells (zellen_belegt = number of filled cells), '
    + 'clips as {id, art, start_beat, laenge_beats, ruht? (only when true)}, a return hall as {an}; and it adds kompakt: true. Both together give the compact picture of a few tracks.'),
    inputSchema: { type: 'object', properties: { spuren: { type: 'array', maxItems: 128, items: { type: 'string', minLength: 1 }, description: 'only these ids from proj_lage (s<n>, g<n>, r<n>, master)' },
      kompakt: { type: 'boolean', description: 'true: no insert values, no knob values, no pattern code, short clips' } } },
    lauf: async (p) => projLageForm(await http('GET', '/proj/aktuell?noten=zahl'), p) },
  // 1.10 slice 6 (plan D1, D13): the routing matrix; read only, no guard. Changing goes through proj_aendern (ziel_setzen, send_setzen, insert_setzen, ...)
  { name: 'proj_routing', description: 'The routing of the open project as one table, read only (change it with proj_aendern: ziel_setzen, send_setzen, '
    + 'insert_setzen, insert_param_setzen). Answers {slug, rev, ziele: [{wert (master or a group id), name}], returns: [{id, nr, name, pre (true = the return takes its '
    + 'send before the track fader)}], straenge: [{art (spur | gruppe | return | pm), id (the production master is master), nr, name, ausgang (master or a group id), '
    + 'ziel_zellen: [{ziel, aktiv (the current target), erlaubt, grund?, text?}] (tracks and groups only; the server answers every cell with the rule of ziel_setzen), '
    + 'sends: [{return_id, db}], stufen: [{insert_id, art (komp | eq | saett | lim | utility | bk | gate | mb | trans | bild), slot, an, schluessel (null = own signal, else {quelle (spur | grp | ret | deck | erz), nr, '
    + 'punkt (pre | post)}; a track pre key set as sc shows as {spur, nr, pre})}]}]}. Without a project: {slug: null}. With stufe (an insert_id of a COMPRESSOR stage '
    + 'from stufen) that stage also lists optionen [{quelle, nr, punkt, erlaubt, grund?, text?}]: every key source the stage may be given (strips of the project at pre and '
    + 'post, deck 1..4, erz 1..4), refused ones with the reason the command would give: routing_zyklus (a group feeding itself or one of the groups below it), (routing_grenze, all 16 groups used, is a command reason and never a cell reason), '
    + 'sidechain_spaet (a group, return or master computed after the tracks cannot key a track stage), sidechain_zyklus (a strip keyed by its own output, a member by any group above it, a group by any group above it, '
    + 'two tracks by each other, own track number as pre key), sidechain_quelle (a source that does not exist in the arrangement block). An unknown stufe or a stage that is '
    + 'not a compressor is argument_ungueltig.',
    inputSchema: { type: 'object', properties: { stufe: { type: 'string', minLength: 1, description: 'insert_id of a compressor stage (from stufen): adds its key options' } } },
    lauf: (p) => http('GET', p.stufe === undefined ? '/proj/routing' : `/proj/routing?optionen=${encodeURIComponent(String(p.stufe))}`) },
  // the fields of every insert kind, from the contract the validator of insert_setzen reads (ui/project/insert_schema.ts); answered here, no page needed
  { name: 'insert_info', description: 'The fields of the insert kinds, read only (Free to read; no project needed). Without art: {arten: [{art, name, latenz_samples, max_stufen (stages of that kind in the whole project), felder_zahl}]} for every kind insert_setzen takes '
    + '(komp, eq, saett, lim, utility, bk, gate, mb, trans, bild, host). With art: {art, name, latenz_samples, max_stufen, felder_zahl, felder: [{name, min, max, vorgabe (default), kurve (linear = a continuous value, stufen = a choice, schalter = 0 or 1), einheit?, ganz? (whole numbers only), optionen? (the labels of a choice, index = value minus min), hinweis? (a rule beyond the range)}], schluessel? (komp, eq, mb: sc {min, max, vorgabe} = the number of the track whose input keys the stage, 0 = own signal; key {quelle, nr, punkt}), linear? (eq: {param, wert, vorgabe, latenz_samples 2048 (render latency), max_stufen 16, hinweis} = the linear-phase switch, a property of the stage and not a value; linear phase applies in the offline render only), graph? (bk: an effect graph name is required), plugin_noetig? (host)}. '
    + 'felder are the names insert_setzen werte and proj_aendern insert_param_setzen param take, with the ranges the validator enforces (outside the range: argument_ungueltig; a name not listed: argument_unbekannt; the stage switch an is not a value: insert_an). '
    + 'A group that repeats (an EQ band b1..b8, a multiband band, the knobs k1..k64 of a bk stage) is folded to one entry whose name holds <n>: {name: "b<n>/freq", n: [1, 8], vorgabe or vorgabe_je_n (one default per n, in order)}; voll: true lists every name on its own line. '
    + 'An unknown art is 400 art_unbekannt with detail.arten. Read the values a stage holds now with proj_lage (without kompakt).',
    inputSchema: { type: 'object', properties: { art: { type: 'string', description: 'one kind from the list, e.g. eq or komp; without it the list of kinds' },
      voll: { type: 'boolean', description: 'with art: every field on its own line (an EQ has 84, a bk stage 64) instead of repeating groups folded' } } },
    lauf: (p) => {
      if (p.art !== undefined && typeof p.art !== 'string') return fehlerAntwort(400, 'argument_ungueltig', 'art is a kind name from insert_info without art');
      if (p.voll !== undefined && typeof p.voll !== 'boolean') return fehlerAntwort(400, 'argument_ungueltig', 'voll is true or false');
      if (p.art === undefined) return { code: 200, j: { arten: insertArtenListe() } };
      const s = insertSchema(p.art, { voll: p.voll === true });
      return s ? { code: 200, j: s as Json } : fehlerAntwort(400, 'art_unbekannt', `no insert kind ${p.art}`, { arten: SCHEMA_ARTEN });
    } },
  { name: 'graph_studio', description: 'The studio as a graph at three zoom levels, read only (wave 4). ebene "pult" (default): the console as {ebene, knoten: [{id, art, name, platz_ids?, info?}], kanten: [{von, nach, art (signal | send | noten), wert?}]} with the containers ' + LETTERS_DOTS + ' (name = module type and group of the live project, or leer), ' + BUS_SPAN + ', ' + SEND_SPAN + ', master and cue; the edges are the fixed topology of the console and show only what is live now: the target each container strip feeds (master or a bus), sends above -200 dB (wert = dB) and PFL to cue. '
    + 'ebene "modul" with container ' + FREE_PLACE_LETTERS.join('|') + ': the module in that container (tracks, groups, the returns of the module, sends with wert in dB; the output ends in the container node). ebene "block" with platz (a graph slot id: ' + STRIPS_LIST + ', fx/3, fx/4, master, strom/<n>, ins/bk/<slot>, spur/<nr>/bk): the Baukasten graph that sits in that slot as nodes and edges, regler nodes with the knob name and the current value (info.wert). '
    + 'Nodes with platz_ids carry graph slots: pass such an id as platz to read the graph in it. Errors: kein_liveprojekt (modul needs the live project), leerer_container (no module in that container), kein_graph (the slot is empty), unbekannter_platz, argument_ungueltig. Free to read; nothing is changed.',
    inputSchema: { type: 'object', properties: { ebene: { type: 'string', enum: ['pult', 'modul', 'block'] }, container: { type: 'string', enum: [...FREE_PLACE_LETTERS], description: 'with ebene modul' },
      platz: { type: 'string', minLength: 1, description: 'with ebene block: a slot id from platz_ids' } } },
    lauf: (p) => http('GET', '/graph/studio?' + new URLSearchParams(Object.entries(definiert(p, 'ebene', 'container', 'platz')).map(([k, v]) => [k, String(v)])).toString()) },
  // The per-command text lives in commands_help.ts (finding 19: 81 696 characters here were cut by the clients); the description is the index built from that table.
  { name: 'proj_aendern', description: befehlIndex(),
    inputSchema: { type: 'object', required: ['label', 'befehle'], properties: { label: { type: 'string', minLength: 1, maxLength: 200 },
      befehle: { type: 'array', minItems: 1, items: { type: 'object' } }, rev: { type: 'integer', minimum: 0 },
      voll: { type: 'boolean', description: 'true: noten_zahl of every clip in the answer (default: only the clips the call names when the project has more than 8)' } } },
    lauf: async (p) => keinPlayerPlatz(p.befehle) ?? mitRev(p, '/proj/aendern', { label: p.label, befehle: p.befehle }) },
  { name: 'proj_befehl', description: 'Read the help of one command of proj_aendern, without a server call (read only, free): befehl = its name gives {befehl, gruppe, felder, aufruf, beispiel?, text} with every field, range and refusal; '
    + 'befehl allgemein gives the rules that belong to no single command; liste ziele gives every lane target of auto_neu (fader, pan, mute, solo, geraet.*, geraet.k1..k64, send.<returnId>, insert.<stage id>.<param>, plugin.<host stage id>.<index>, rack.m1..m4, blend:<group id>) '
    + 'with range and where it applies; liste befehle (also without arguments) gives every command with its fields and one line; werkzeug <tool name> gives the full text of every tool whose description ends in a pointer to proj_befehl (sampler, proj_analyse, wave, jam, pegel, ...; its description is only a summary). An unknown name is refused befehl_unbekannt with the names that come close.',
    inputSchema: { type: 'object', properties: { befehl: { type: 'string', minLength: 1, description: 'name of a command of proj_aendern (e.g. clip_aendern, send_setzen, auto_neu), or allgemein' },
      liste: { type: 'string', enum: ['ziele', 'befehle'], description: 'ziele: every lane target; befehle: every command with its fields' },
      werkzeug: { type: 'string', minLength: 1, description: 'the name of a tool whose description is only a summary (every description that ends in "proj_befehl {werkzeug: ...}": e.g. sampler, proj_analyse, wave, jam, pegel, mischung, maschine, graphen, proj_export, mix_aufnahme); an unknown name is refused werkzeug_unbekannt with the list of the tools that have a long text' } } },
    lauf: async (p) => befehlAntwort(p) },
  { name: 'proj_undo', description: 'Undo the last change of the open project (any source). rev defaults to the current one. Answers like proj_aendern (rev, kern, noten_zahl).',
    inputSchema: { type: 'object', properties: { rev: { type: 'integer', minimum: 0 }, voll: { type: 'boolean', description: 'true: noten_zahl of every clip' } } }, lauf: (p) => mitRev(p, '/proj/undo', {}) },
  { name: 'proj_redo', description: 'Redo the last undone change (gone after a new change). rev defaults to the current one. Answers like proj_aendern (rev, kern, noten_zahl).',
    inputSchema: { type: 'object', properties: { rev: { type: 'integer', minimum: 0 }, voll: { type: 'boolean', description: 'true: noten_zahl of every clip' } } }, lauf: (p) => mitRev(p, '/proj/redo', {}) },
  { name: 'proj_verlauf', description: VERLAUF_TEXT,
    inputSchema: verlaufSchema(), lauf: (p) => verlaufLauf(p) },
  // B10 project versions (plan browser-3): the same routes as the page's VERSIONS list
  { name: 'proj_versionen', description: 'List the saved versions of the open project, newest first: {versionen: [{id, zeit (ISO UTC), name (named ones only), auto}]}; automatic copies are made when a project opens and at most every five minutes while it changes (the last 20 are kept), named ones are never pruned; an empty list when no project is open. '
    + 'With vergleich [a, b] (two version ids from this list, "jetzt" is the open state) it changes nothing and answers what changed from a to b in project terms: '
    + '{vergleich: {von, nach, gleich, zeile (the three biggest changes in one line), tempo_bpm?, taktart?, tonart?, laenge_takte? (each {alt, neu}), spuren? {neu, weg: [{id, name}], umbenannt: [{id, alt, neu}]}, '
    + 'geaendert? (one entry per track, group, return or master: fader_db, pan, mute, solo, sends, inserts, geraet, automation with alt and neu or the lanes added or removed, and per track clips {neu, weg, verschoben, geaendert: [{id, noten {alt, neu}, laenge_beats}]}), marker? {neu, weg, geaendert}, weiteres?, mehr?}}; '
    + 'a field is there only when it says something, and a long list is cut at a few entries with the count behind it in mehr (under 4 KB in all). gleich is true when nothing differs. Refused: version_unbekannt, version_ungueltig, kein_projekt, argument_ungueltig (not exactly two ids).',
    inputSchema: { type: 'object', properties: { vergleich: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'string', minLength: 1 }, description: 'two version ids [a, b] from the list, or "jetzt" for the open state: what changed from a to b' } } },
    lauf: (p) => httpGrund('GET', Array.isArray(p.vergleich) ? `/proj/versionen?${p.vergleich.map((v) => `vergleich=${encodeURIComponent(String(v))}`).join('&')}` : '/proj/versionen') },
  { name: 'proj_version_sichern', description: 'Save a named version of the open project (a copy of its current state that is never pruned): answers {ok, id}; refused version_name_leer (no usable character in the name) and kein_projekt.',
    inputSchema: { type: 'object', required: ['name'], properties: { name: { type: 'string', description: 'the version name; / \\ : * ? " < > | and control characters are dropped, at most 60 characters' } } },
    lauf: (p) => httpGrund('POST', '/proj/version_sichern', { name: p.name }) },
  { name: 'proj_version_zurueck', description: 'Restore the open project to a saved version; it saves the current state first as the version "before restore", then closes and reopens the project (the core reloads it, one undo step brings the old state back): answers {ok, gesichert_als}; refused version_unbekannt, version_ungueltig (the stored file is invalid or from a newer format), kein_projekt, and like opening another project (beschaeftigt while a recording or freeze runs, transport_laeuft, live_laeuft, ki_gestoppt).',
    inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string', description: 'a version id from proj_versionen' } } },
    lauf: (p) => httpGrund('POST', '/proj/version_zurueck', { id: p.id }) },
  { name: 'proj_transport', description: langText('proj_transport', 'Arrangement transport: start (from beat, default 0; the beat of a marker from proj_lage jumps there), stopp, tempo_karte_an or tempo_karte_aus. With a tempo map the start sets the master to the tempo of the map at the start beat; a tempo control or ramp of the human overrides the map (kern.tempo_karte uebersteuert in proj_lage), tempo_karte_an plays the map again, tempo_karte_aus switches it off (409 keine_tempo_karte when the project has none). aktion: start | stopp | tempo_karte_an | tempo_karte_aus.',
      'Arrangement transport: start (from beat, default 0; the beat of a marker from proj_lage jumps there), stopp, tempo_karte_an or tempo_karte_aus. With a tempo map the start sets the master to the tempo of the map at the start beat; a tempo control or ramp of the human overrides the map (kern.tempo_karte uebersteuert in proj_lage), tempo_karte_an plays the map again, tempo_karte_aus switches it off (409 keine_tempo_karte when the project has none). If the master tempo differs from the project tempo and no deck plays, the master ramps to it first (one bar) and the start waits. quant 2: the start always waits for the next master bar, also when nothing else plays. The transport plays the whole open project, so in the live container every SEQ deck and the loop player start at once, but it does not start a loop module: a start through this tool or the page mutes every module group that is not muted yet (one history step, before the start), and a module comes in on its own command, the unmute of its group (proj_aendern gruppenspur_aendern mute false; a mixer row, no start). A refused start mutes nothing. Every start that finds an unmuted module writes that history step (top of the undo stack, a redo is lost). A start into a running transport re-anchors only on the next bar while the mute is immediate: an unmuted module goes silent up to one bar before the restart. The hardware start key goes to the core directly and does not mute a module. Stop Cypher stops no running transport, not even one I started: it keeps running and belongs to the human from then on (the human takes over), so after Release start and stopp are refused with 409 transport_laeuft until the human stops it. A start of mine that is still waiting for its downbeat, or for the tempo ramp before it, is dropped instead when Stop Cypher is pressed (ok false, quittung 7 ki_stopp, nothing is started); after Release I start again. I stop only a transport I started and the human has not taken over, and I start only while no transport the human started is running: while one is running (from the page, the hardware key, after Stop Cypher, or unknown), start and stopp are refused with 409 transport_laeuft and nothing is sent, because the transport is the human\'s and a start would end that run; ask the human. When the core refused the playback of the open revision (load receipt 6), start is refused with 409 wiedergabe_nicht_geladen (rev_nicht_geladen, kern_grund, text, ursachen?) and nothing is sent: fix the cause named in text and change something that reloads the playback.'),
    inputSchema: { type: 'object', required: ['aktion'], properties: { aktion: { type: 'string', enum: ['start', 'stopp', 'tempo_karte_an', 'tempo_karte_aus'] }, beat: zahl('project beat to start from', { minimum: 0 }) } },
    lauf: (p) => http('POST', '/proj/transport', p.beat === undefined ? { aktion: p.aktion } : { aktion: p.aktion, beat: p.beat }) },
  // Paket S3 (Spec D1 3.4, 3.5, 6.31): Freeze und Export des geöffneten Projekts, schmale Antworten; Stop Cypher sperrt beide (409 ki_gestoppt)
  { name: 'proj_freeze', description: 'Freeze a Surge (host) track of the open project: the core plays its notes once in real time (from the first to the last MIDI clip with sounding notes, plus 2 beats; at 124 BPM 8 bars take about 16 s, the call waits that long), and the track then plays as audio, live and in exports. an false discards the freeze (no run). Editing the notes, the instrument or the tempo discards it as well; undo brings it back. While it runs, note, clip, tempo and transport changes are refused (409 beschaeftigt), mixer changes go through. Under a tempo map the freeze plays the map and is stamped with it (karten_stempel). Answers rev, spur_id and freeze {datei, frames, kennung, sha256, von_beat} (null after discarding), not the project; one undo step ("Freeze <track>"). Refused: ki_gestoppt (Stop Cypher), transport_laeuft (stop it first), beschaeftigt (a freeze or export runs, a project is being opened, or the tempo is still ramping), keine_wirtspur, spur_leer (no sounding notes), zu_gross (over 256 beats), deck_laeuft, kein_kernstand, nicht_geladen, veraltet (the track changed meanwhile), wirt_fehlt (the Surge host for the slot of the track is not running: start djk-instrumente --arr1 or --arr2), wirt_fehler (that host is down and its status file holds a fatal entry, which the refusal quotes: fix it, then start the host again), freeze_fehler (the core aborted or restarted; nothing saved). ' + fristText('proj_freeze'),
    inputSchema: { type: 'object', required: ['spur_id', 'an'], properties: {
      spur_id: { type: 'string', description: 'track id from proj_lage, e.g. s3' },
      an: { type: 'boolean', description: 'true = freeze, false = discard the freeze' } } },
    lauf: (p) => httpLang('proj_freeze', '/proj/freeze?antwort=kurz', { spur_id: p.spur_id, an: p.an }) },
  { name: 'proj_export', description: langText('proj_export', 'Export the open project as WAV (48 kHz, 32 bit float) into its export folder (never overwrites): the loop range by default, or von_beat..bis_beat (1 to 2048 beats). Unfrozen Surge tracks with notes are frozen first in real time (see proj_freeze, one undo step each), then the core renders offline at low priority (a few seconds for 8 bars); the call waits for both. RB-338 and Baukasten (bk) tracks render offline directly, without a freeze.',
      'Export the open project as WAV (48 kHz, 32 bit float) into its export folder (never overwrites): the loop range by default, or von_beat..bis_beat (1 to 2048 beats). Unfrozen Surge tracks with notes are frozen first in real time (see proj_freeze, one undo step each), then the core renders offline at low priority (a few seconds for 8 bars); the call waits for both. RB-338 and Baukasten (bk) tracks render offline directly, without a freeze. the export is taken at the production master (abgriff production, the default): after the master fader of the production (pm/fader) but before the DJ glue, the DJ master fader and the set limiter, so a mastering chain outside gets the unlimited signal; abgriff set is the signal as the room hears it (after the set limiter); loudness is measured on the written file. Answers {datei, frames, spitze_db, regler_quelle, abgriff, ueber_decke, limiter_db_max, lufs_i, lra, true_peak_dbtp, and dj_schluessel: true only when a compressor stage is keyed by a DJ input (deck or erz): no deck plays in a render, so that stage does not duck in the file}: regler_quelle kern = mixer as the running core has it, projekt = from the project file because no core ran since boot; ueber_decke true = the sample peak of the file is above the limiter ceiling (kern.toml limiter_dbtp): with abgriff production the set limiter would have reduced it, limiter_db_max is the largest reduction in dB it made while rendering (0 = never; it sits behind the export tap and does NOT see a `lim` stage of the production master chain: for that one read pm_limiter_db_max and pm_limiter_db_p95, the largest and the 95th percentile of the gain reduction in dB per processing block over the exported range, with pm_limiter_stufen = number of active lim stages on the PM chain, 0 = none and both values 0; a real-time export of a project with a plugin stage, echtzeit true, has no limiter_db_max and takes ueber_decke from the measured peak); the page shows SET LIMITER when it reduces while you listen; the loudness fields are null with loudness_fehler when ffmpeg failed (the WAV is still written). Optional abgabe (1 to 4 entries) also writes delivery files next to the master, derived from it with ffmpeg: format wav (bits 16, 24 or 32 float; default 24), flac (bits 16 or 24; default 24), mp3 (kbps 192, 256 or 320; default 320), aac (an .m4a file; kbps 128, 192, 256 or 320; default 256), ogg (Vorbis; kbps 128, 192, 256 or 320; default 192) or opus (kbps 96, 128, 160, 192 or 256; default 160; 48000 Hz only); rate_hz 44100 (default), 48000, 88200 or 96000 (mp3, aac and ogg: 44100 or 48000 only; opus: 48000 only); dither tpdf (default) or aus at 16 bit only (24 bit has none); sample rate conversion is always high quality (soxr). A delivery file is named like its master with a tag before the extension, e.g. <master>.16bit-44k.wav, <master>.24bit-96k.flac, <master>.320kbps-44k.mp3, <master>.256kbps-44k.m4a, <master>.192kbps-44k.ogg, <master>.160kbps-48k.opus (32 bit float: 32float). The answer then carries abgaben: one entry per request entry in the same order, each with the request fields plus datei, lufs_i, lra and true_peak_dbtp measured on that delivery file (not copied from the master). The master is always written as before (it cannot be skipped) and the mix is never changed; a delivery that fails (ffmpeg missing, no encoder or soxr support) does not fail the export: its entry has datei: null and fehler, the master and the other deliveries stay. Optional ziel {lufs_i (-40 to 0), true_peak_dbtp (-20 to 0), at least one} checks the master and every delivery against a loudness target and adds ziel, ziel_pruefung (lufs_abstand and tp_abstand: measured minus target in dB, rounded to 0.1, positive = louder than the target, null without that target or without a measurement; tp_ueber: true peak above the ceiling, false without a ceiling, null when the loudness could not be measured), the same ziel_pruefung in every abgaben entry, and ziel_ok over all written files (false when any true peak is above the ceiling, null when a file lacks the measurement its target needs: lufs_i for a lufs_i target, true_peak_dbtp for a true peak target, else true; the loudness distance alone never changes it). ziel_regel {lufs_abstand, lufs_toleranz_db, tp_abstand, tp_toleranz_db, text} says what ziel_ok did: the distances of the master (measured minus target, dB, positive = louder; a master 1.7 dB under the loudness target still has ziel_ok true) and the tolerance used (loudness: null = none, it is information only; true peak: 0 = any excess over the ceiling counts). The mix is never normalised or limited to the target: the check only reports. Delivery files are tagged from the project (abgabe_meta_setzen in proj_aendern; the master carries no tags): title (the project name unless abgabe_meta has a titel), artist, album, genre, date (jahr) and the ISRC (wav, flac, ogg, opus and aac ISRC, mp3 TSRC; a wav also gets originator cypher-dj and originator_reference = the ISRC in its BWF chunk); flac, ogg, opus and aac also BPM (the project tempo, at most two decimals) and INITIALKEY, mp3 also TBPM (rounded) and TKEY, both only when the project key is a major or minor scale (A minor is Am); a wav carries neither tempo nor key. Cover art: the project can carry one (abgabe_meta_setzen cover = the absolute path of a PNG or JPEG file, at most 10 MB) or the request names one (cover, which wins); it is embedded into the flac, mp3, aac, ogg and opus deliveries (front cover) and copied next to the master as <master>.cover.png or .jpg (a wav takes none inside; the answer then carries cover = that path); a missing or not-an-image file refuses the export with argument_ungueltig before anything renders; the project cover is left out with ohne_meta. ohne_meta: true writes no release tags (ffmpeg still writes its own encoder tag) (any other value is argument_ungueltig). Invalid abgabe, ziel or ohne_meta is refused with argument_ungueltig before anything is frozen or rendered; for abgabe and ziel the text is fixed and the field detail names the entry and field at fault. The transport must be stopped. Refused: ki_gestoppt, transport_laeuft, beschaeftigt (a freeze or export runs), export_bereich, audio_fehlt (an audio clip is still being prepared), kein_kernstand (a track needs freezing but the core has not reported), veraltet, wirt_fehlt (a track needs freezing but the Surge host of its slot is not running: start djk-instrumente --arr1 or --arr2; checked for every slot before the first freeze), wirt_fehler (that host is down with a fatal entry in its status file, quoted), freeze_fehler, render_fehler. Foreign plugins: when a host stage (a foreign VST3/LV2 effect, an: true) is on, the export is captured in REAL TIME instead (the call takes as long as the range plays, a few minutes for a song; the answer adds echtzeit: true and dauer_s): the core plays the project once and writes the production master, host tracks are not frozen first, the transport must be stopped, and only abgriff production is possible. Before it plays, the master goes to the project tempo (an audition ends first): deck_laeuft (the master tempo differs while a deck plays: stop the deck), tempo_abgelehnt (the core refused the tempo), kein_kern (503, no core clock), rampe_haengt (the tempo ramp did not finish); nothing is loaded and no file is written then. Extra refusals: host_fehlt (a host is not ready; the text names the strip), export_host_ausfall (a host failed during the run), export_luecke (audio blocks were dropped); in both cases no file is left behind and the live playback is restored. Optional ordner: the absolute path of an existing folder below the home folder or a mount (no hidden path part), the master and every delivery file go there instead of the export folder of the project; absent = the export folder of the project. The tidy rule that keeps the last three exports applies to the project export folder only: nothing in a chosen folder is moved or counted. Same file system rules as everywhere: nothing is replaced, and a file system without hard links gets copies. Refused before anything is frozen or rendered: argument_ungueltig (not a string, empty, not absolute, or a file), pfad_fehlt, pfad_ausserhalb (outside the home folder and the mounts, or a hidden path part), pfad_nicht_lesbar, ordner_nicht_schreibbar. ' + fristText('proj_export') + FLUECHTIG_SATZ),
    inputSchema: { type: 'object', properties: {
      von_beat: zahl('first beat (default: loop start)', { minimum: 0 }),
      bis_beat: zahl('end beat, exclusive (default: loop end)', { minimum: 1 }),
      abgriff: { type: 'string', enum: ['produktion', 'set'], description: 'tap of the export: production master (default) or the master after the set limiter' },
      ausklang_beats: zahl('optional tail: renders this many beats (0 to 64) beyond the end of the range so a reverb or delay tail is not cut; content after the range end plays in it too', { minimum: 0, maximum: 64 }),
      abgabe: { type: 'array', minItems: 1, maxItems: 4, description: 'optional delivery files next to the master (see the tool text): one entry per file',
        items: { type: 'object', additionalProperties: false, required: ['format'], properties: {
          format: { type: 'string', enum: ['wav', 'flac', 'mp3', 'aac', 'ogg', 'opus'] },
          bits: { type: 'number', enum: [16, 24, 32], description: 'wav: 16, 24 or 32 (float); flac: 16 or 24; not for the lossy formats; default 24' },
          rate_hz: { type: 'number', enum: [44100, 48000, 88200, 96000], description: 'default 44100; mp3, aac and ogg: 44100 or 48000 only; opus: 48000 only' },
          dither: { type: 'string', enum: ['tpdf', 'aus'], description: '16 bit only; default tpdf' },
          kbps: { type: 'number', enum: [96, 128, 160, 192, 256, 320], description: 'lossy formats only: mp3 192/256/320 (default 320), aac 128/192/256/320 (default 256), ogg 128/192/256/320 (default 192), opus 96/128/160/192/256 (default 160)' } } } },
      cover: { type: 'string', description: 'absolute path of a PNG or JPEG image (at most 10 MB): the cover of this export, embedded into the flac, mp3, aac, ogg and opus deliveries and copied next to the master; default: abgabe_meta.cover of the project' },
      ohne_meta: { type: 'boolean', enum: [true], description: 'true: write no release tags into the delivery files (ffmpeg still writes its own encoder tag) (default: the release tags of the project, see the tool text)' },
      ordner: { type: 'string', description: 'absolute path of an existing folder below the home folder or a mount: the master and the delivery files are written there (default: the export folder of the project; the tidy rule does not apply there; not a folder inside the projects folder)' },
      ziel: { type: 'object', additionalProperties: false, description: 'optional loudness target to check the export against (see the tool text); nothing is normalised',
        properties: { lufs_i: zahl('integrated loudness target in LUFS (information only)', { minimum: -40, maximum: 0 }),
          true_peak_dbtp: zahl('true peak ceiling in dBTP (above it is a warning)', { minimum: -20, maximum: 0 }) } } } },
    lauf: (p) => httpLang('proj_export', '/proj/export', { ...(p.von_beat !== undefined ? { von_beat: p.von_beat } : {}), ...(p.bis_beat !== undefined ? { bis_beat: p.bis_beat } : {}), ...(p.abgriff !== undefined ? { abgriff: p.abgriff } : {}), ...(p.ausklang_beats !== undefined ? { ausklang_beats: p.ausklang_beats } : {}), ...(p.abgabe !== undefined ? { abgabe: p.abgabe } : {}), ...(p.ziel !== undefined ? { ziel: p.ziel } : {}), ...(p.ohne_meta !== undefined ? { ohne_meta: p.ohne_meta } : {}), ...(p.ordner !== undefined ? { ordner: p.ordner } : {}), ...(p.cover !== undefined ? { cover: p.cover } : {}) }) },
  // Per-track set: the mix, every track alone and every fed return wet only, as WAV or, with abgabe, as FLAC / WAV of a chosen depth and rate
  { name: 'proj_export_spuren', description: langText('proj_export_spuren', 'Export the open project as a set of files into a new folder of its export folder (never overwrites): the mix, every unmuted track alone (its own fader and pan, solo ignored, as proj_lautheit renders it) and every fed return wet only, as one file each: mix, 01-<track>, fx1-<return>. Default WAV, 48 kHz, 32 bit float. The loop range by default, or von_beat..bis_beat (1 to 2048 beats).',
      'Export the open project as a set of files into a new folder of its export folder (never overwrites): the mix, every unmuted track alone (its own fader and pan, solo ignored, as proj_lautheit renders it) and every fed return wet only, as one file each: mix, 01-<track>, fx1-<return>. Default WAV, 48 kHz, 32 bit float. The loop range by default, or von_beat..bis_beat (1 to 2048 beats). Unfrozen Surge tracks with notes are frozen first in real time (see proj_freeze, one undo step each), then the core renders offline at low priority, one file after the other; the call waits for all of it. Offline only: with a plugin stage on (a foreign VST3/LV2 effect) it is refused with host_insert_echtzeit (use proj_export for the mix, it is captured in real time). Optional abgabe is ONE object (not an array) {format wav or flac, bits 16, 24 or 32 for wav and 16 or 24 for flac (default 24), rate_hz 44100 (default), 48000, 88200 or 96000, dither tpdf (default) or aus at 16 bit only}: every file of the set is then written in that format instead of the float WAV (converted with ffmpeg, high quality soxr resampling, no release tags; ffmpeg still writes its own encoder tag) and the folder holds that format only, with the extension of the format (mix.flac, 01-kick.flac); mp3 is not offered here. A conversion that fails (ffmpeg missing, no soxr support) fails the whole request with render_fehler and no folder stays. Answers {ordner, von_beat, bis_beat, dateien: [{art mix, spur or return, spur_id or return_id, nr, name, datei, spitze_db, stumm}], and abgabe: the format with its defaults filled, only when it was sent}: datei is the name inside ordner, null for a muted track or return (nothing is written or converted for it); stumm true = the file renders to silence (it is written anyway). Invalid abgabe is refused with argument_ungueltig before anything is frozen or rendered; the text is fixed and the field detail names the field at fault. The transport must be stopped. Refused: ki_gestoppt, transport_laeuft, beschaeftigt (a freeze or export runs), export_bereich, audio_fehlt (an audio clip is still being prepared), host_insert_echtzeit, kein_kernstand, veraltet, wirt_fehlt, wirt_fehler, freeze_fehler, render_fehler. Optional ordner: the absolute path of an existing folder below the home folder or a mount (no hidden path part), the set folder with all its files go there instead of the export folder of the project; absent = the export folder of the project. The tidy rule that keeps the last three exports applies to the project export folder only: nothing in a chosen folder is moved or counted. Same file system rules as everywhere: nothing is replaced, and a file system without hard links gets copies. Refused before anything is frozen or rendered: argument_ungueltig (not a string, empty, not absolute, or a file), pfad_fehlt, pfad_ausserhalb (outside the home folder and the mounts, or a hidden path part), pfad_nicht_lesbar, ordner_nicht_schreibbar. ' + fristText('proj_export_spuren') + FLUECHTIG_SATZ),
    inputSchema: { type: 'object', properties: {
      von_beat: zahl('first beat (default: loop start)', { minimum: 0 }),
      bis_beat: zahl('end beat, exclusive (default: loop end)', { minimum: 1 }),
      abgabe: { type: 'object', additionalProperties: false, required: ['format'], description: 'optional: write every file of the set in this format instead of the float WAV (see the tool text)', properties: {
        format: { type: 'string', enum: ['wav', 'flac'] },
        bits: { type: 'number', enum: [16, 24, 32], description: 'wav: 16, 24 or 32 (float); flac: 16 or 24; default 24' },
        rate_hz: { type: 'number', enum: [44100, 48000, 88200, 96000], description: 'default 44100' },
        dither: { type: 'string', enum: ['tpdf', 'aus'], description: '16 bit only; default tpdf' } } },
      ordner: { type: 'string', description: 'absolute path of an existing folder below the home folder or a mount: the set folder is created there (default: the export folder of the project; the tidy rule does not apply there; not a folder inside the projects folder)' } } },
    lauf: (p) => httpLang('proj_export_spuren', '/proj/export_spuren', { ...(p.von_beat !== undefined ? { von_beat: p.von_beat } : {}), ...(p.bis_beat !== undefined ? { bis_beat: p.bis_beat } : {}), ...(p.abgabe !== undefined ? { abgabe: p.abgabe } : {}), ...(p.ordner !== undefined ? { ordner: p.ordner } : {}) }) },
  // The MIDI of the parts as files (the MIDI button of the workbench over POST /proj/export_midi): nothing is rendered, so no transport check, no lock, a call takes milliseconds
  { name: 'proj_export_midi', description: langText('proj_export_midi', 'Export the parts of the open project as MIDI files into a new folder of its export folder (never overwrites): one file with all parts, `<slug>.mid`, and one file per part, `<NN>-<track>.mid` (NN = track number). Standard MIDI files, format 1, 480 ticks per quarter, with the project tempo and meter in the first track. The loop range by default (a module: its length, no loop: the whole song), or von_beat..bis_beat (1 to 2048 beats from beat 0 on).',
      'Export the parts of the open project as MIDI files into a new folder of its export folder (never overwrites): one file with all parts, `<slug>.mid`, and one file per part, `<NN>-<track>.mid` (NN = track number). Standard MIDI files, format 1, 480 ticks per quarter, with the project tempo and meter in the first track. '
    + 'The loop range by default (a module: its length, no loop: the whole song), or von_beat..bis_beat (1 to 2048 beats from beat 0 on); a note is kept when it sounds anywhere in the range, it starts relative to von_beat and ends at bis_beat at the latest. '
    + 'What the files hold: the notes of every unmuted instrument track as they play: clips unrolled over their loop, note chance, repeats and row offsets applied, a transpose envelope of the clip applied, tracker effect commands unrolled (pitch glide as pitch bend, level as controller 11), and the deterministic stages of the track\'s MIDI chain (chord, scale, synced arp up/down/updown/downup/played/chord, velocity curve and fixed value, groove swing; stufen false writes the notes as stored). A drum kit track goes to channel 10, every other part gets its own channel. '
    + 'What they do not hold, so do not expect it: audio tracks and audio clips, stream tracks and machine tracks (their cells), muted tracks, and a track with no note in the range; the track fader, pan and solo are not applied (solo is ignored); a clip that rests (ruht, from a jam) is left out, as in the playback. '
    + 'Answers {ordner, von_beat, bis_beat, dateien: [{art alle or spur, spur_id (spur only), name, datei, noten}], ausgelassen: [{spur_id, nr, name, grund stumm, audio, strom, maschine or keine_noten, text}] (every track that is not in the files, absent when none), nicht_angewandt: [{spur_id, name, stufen}] (the stages of a track the file does not hold because the core draws them at random: arp.random, arp.frei (free Hz arp), velocity.zufall, chance below 100, groove.humanise; a skipped arp passes the notes on through chord and scale; absent when none), hinweise (what a file could not hold exactly: pitch bend cut at 24 semitones, parts that share a channel, the random stages; absent when none)}: datei is the name inside ordner. No transport or render is involved: it works while the transport runs and nothing is frozen. '
    + 'Refused: ki_gestoppt (Stop Cypher is set), kein_projekt, export_bereich (the range is not 1 to 2048 beats from beat 0 on), export_leer (no unmuted instrument track has a note in the range: change the range or unmute), argument_ungueltig (a range field that is not a number, stufen that is not a boolean, or an unknown field). '
    + 'The page server writes the files; the hand does not read them back. To hand them on or open them, use the folder in the answer.' + FLUECHTIG_SATZ),
    inputSchema: { type: 'object', properties: {
      von_beat: zahl('first beat (default: loop start)', { minimum: 0 }),
      bis_beat: zahl('end beat, exclusive (default: loop end)', { minimum: 1 }),
      stufen: { type: 'boolean', description: 'apply the deterministic stages of each track\'s MIDI chain (default true); false writes the notes as stored' } } },
    lauf: (p) => http('POST', '/proj/export_midi', { ...(p.von_beat !== undefined ? { von_beat: p.von_beat } : {}), ...(p.bis_beat !== undefined ? { bis_beat: p.bis_beat } : {}), ...(p.stufen !== undefined ? { stufen: p.stufen } : {}) }) },
  // Paket 1.18, E-b: Lautheit je Spur und als Summe, offline und auf Anfrage (kein Dauerbetrieb im Kern); friert Wirt-Spuren vorher ein wie proj_export
  { name: 'proj_lautheit', description: langText('proj_lautheit', 'Measure loudness per track of the open project, offline and on request: the server renders every sounding track alone (its own fader and pan from the project, then through its group and the production master, all other tracks silent, no deck or master state of the core; a compressor on that path that is keyed by another strip (a track, a group or a return, post or pre) still ducks: the key sources run without sounding, in their state from the project, so a key track that the project mutes gives no key; DJ keys (deck, erz) are live only and do not count) and once all together, then measures each WAV with ffmpeg.',
      'Measure loudness per track of the open project, offline and on request: the server renders every sounding track alone (its own fader and pan from the project, then through its group and the production master, all other tracks silent, no deck or master state of the core; a compressor on that path that is keyed by another strip (a track, a group or a return, post or pre) still ducks: the key sources run without sounding, in their state from the project, so a key track that the project mutes gives no key; DJ keys (deck, erz) are live only and do not count) and once all together, then measures each WAV with ffmpeg. Range: the loop range by default, or von_beat..bis_beat (1 to 2048 beats). Unfrozen Surge tracks with notes are frozen first in real time (see proj_freeze; needs the Surge host for the slot of each track, arr1 or arr2, else wirt_fehlt or wirt_fehler). Answers {von_beat, bis_beat, spuren: [{spur_id, nr, name, lufs_i, lra, true_peak_dbtp, spitze_db, stumm, unter_messgrenze}], summe: {lufs_i, lra, true_peak_dbtp, spitze_db, unter_messgrenze, regler_quelle}, gruppen: [{gruppe_id, nr, name, lufs_i, lra, true_peak_dbtp, spitze_db, stumm, unter_messgrenze}], returns: [{return_id, nr, name, same fields}]}. lufs_i is integrated loudness in LUFS (use it to match the kick: the sample peak misleads for a 808 kick), lra loudness range in LU, true_peak_dbtp in dBTP, spitze_db the sample peak in dBFS at the production master (before the set limiter). A muted track (or one with the fader off, or silent in the range) answers stumm true and lufs_i null (not -70). If any track or group of the project is on solo, a track without solo that is not in a group on solo counts as muted, like in the mix (stumm true, not rendered). A track that is quiet but not silent, below the measuring floor of -70 LUFS (peak between -90 and about -68 dBFS), answers unter_messgrenze true, stumm false, lufs_i and lra null (not -70.0) and true_peak_dbtp as measured; the same holds for the sum. Tracks without content in the range are not listed. A group entry measures the group as the mix has it: its members, the group strip with fader and balance, the master and the returns they feed, all other tracks silent; a group without members is not listed, a muted group (or one silenced by a solo elsewhere) answers stumm true. A return entry measures the return as the mix feeds it, wet part only (the dry signal of the tracks and groups is left out, their sends stay in); a return that nothing feeds, or that the mix mutes, answers stumm true. Both are measured through the production master chain alone: with a non-linear master chain (compressor, limiter) an entry is not exactly what the group or return adds to the mix. A compressor keyed by another return still ducks in a return entry. Without groups and returns both lists are empty. The sum equals proj_export of the same range (default abgriff production) within 0.1 LU. A track whose clips in the range all rest (jam ruht true: the clip keeps its notes and plays nothing) answers stumm true with grund ruht and ruht_clips [the clip ids] and is not rendered (the reason is the clip, not the mute or the level); a track whose clips in the range are all muted audio clips (stumm true on the clip) answers stumm true with grund clip_stumm and stumme_clips [the clip ids] and is not rendered either (when a resting clip is there too, grund stays ruht and both lists stand); a track that still sounds lists its resting clips in ruht_clips and its muted clips in stumme_clips too, as information only. Optional je_takte (a whole number of bars, 1 to 256) adds the curve over the whole range in this one call, from the same renders (no extra render per window, so ask for the whole song at once instead of one call per section): verlauf {je_takte, takt_beats, grenzen_beat: [the window edges in beats: windows of je_takte bars from von_beat, the last one takes the rest, at most 256 windows], takt: [the bar number of each window start, 1-based], summe: {lufs: [...], true_peak: [...]}, spuren, gruppen, returns: [{spur_id or gruppe_id or return_id, nr, name, lufs: [...], true_peak: [...]}]} with one value per window, rounded to 0.1. lufs is the integrated loudness (BS.1770, gated) of that window alone (null = silent or below the measuring floor), true_peak the largest true peak in dBFS inside the window (null = silence; a peak is placed to within 100 ms at the window edges). A strip that is silent in the whole range is in the old lists only. Everything else in the answer is unchanged by je_takte: the lufs_i of an entry is still the whole range. The renders of one call run two at a time, each at low priority. Nothing is written into the project or the export folder. Optional ohne_master (boolean, default false = through the production master chain as above): renders every track, group, return and the sum WITHOUT the production master stages and its fader (the group chains, sends and returns stay as the mix has them), so that after the master was raised to the target level the tracks do not all read the limiter ceiling and the loudness per track stays additive; the answer then carries messpunkt "vor_master" (the field is absent by default). Every answer carries rechenzeit_s, the seconds the call took. How long it takes: one render per track plus the sum, so the time grows with the number of tracks and bars (measured: 4 to 6 minutes for 64 bars with 11 tracks and je_takte 8 on a loaded host); a second call while one runs is refused with beschaeftigt; set the client timeout to 900 s or more, or the answer is lost while the server keeps computing. A quicker loop for the level of the whole mix is proj_export of the range. A compressor keyed by another strip of the project behaves as in proj_analyse: the key source feeds the key and is not heard. The transport must be stopped. Refused: ki_gestoppt, transport_laeuft, beschaeftigt (a freeze, export or measurement runs), export_bereich, host_insert_echtzeit (a plugin stage is active: it cannot be rendered offline, nothing is frozen), audio_fehlt, wirt_fehlt (a track needs freezing but the Surge host of its slot is not running: start djk-instrumente --arr1 or --arr2), wirt_fehler (that host is down with a fatal entry in its status file, quoted), render_fehler. ' + fristText('proj_lautheit')),
    inputSchema: { type: 'object', properties: {
      von_beat: zahl('first beat (default: loop start)', { minimum: 0 }),
      bis_beat: zahl('end beat, exclusive (default: loop end)', { minimum: 1 }),
      je_takte: { type: 'integer', minimum: 1, maximum: 256, description: 'also answer the loudness curve: one value per window of this many bars over the whole range (default: no curve)' },
      ohne_master: { type: 'boolean', description: 'true = measure without the production master stages and its fader (messpunkt vor_master in the answer); default false' } } },
    lauf: (p) => httpLang('proj_lautheit', '/proj/lautheit', { ...(p.von_beat !== undefined ? { von_beat: p.von_beat } : {}), ...(p.bis_beat !== undefined ? { bis_beat: p.bis_beat } : {}),
      ...(p.je_takte !== undefined ? { je_takte: p.je_takte } : {}), ...(p.ohne_master !== undefined ? { ohne_master: p.ohne_master } : {}) }) },
  // ANALYZE window slice 1: the analysis of one strip (spectrum, stereo, loudness, masking against a second strip, hints), offline by a render of the range
  { name: 'proj_analyse', description: langText('proj_analyse', 'Analyse one strip of the open project (a track, a group, a return or the master), optionally against a second strip or a reference, to judge a sound without hearing it. Offline, on request, nothing is written. '
      + 'quelle (required) and vergleich are {art: spur | gruppe | return | master, id}; vergleich may also be {art: datei, pfad | sha, von_s?, bis_s?} or {art: referenz, id} (a reference kept with analyse_referenz). Range: the loop range, or von_beat..bis_beat. '
      + 'Options: fein (1/12 octave spectrum), ohne_master (measure before the master chain), alle_paare (masking over all strips: the five worst conflicts, each with a ready EQ cut in befehle for proj_aendern), '
      + 'urteil (the judgement view: findings worst first, e.g. bass_maskierung, schaerfe, tonart_clash, pegel_zu_leise, mono_tief, groove_lose), takte_je_block. '
      + 'Answer per strip: lautheit (lufs_i, lufs_s_max, lra, true_peak_dbtp, spitze_db, rms_db, crest_db), stereo (korrelation, breite_db, baender), spektrum {hz, mittel_db, max_db}, plus ueberdeckung or abgleich against a second strip or a reference, and hinweise (bass_nicht_mono, true_peak, resonanz, ueberdeckung_tief). '
      + 'It runs while the transport plays, unless an unfrozen Surge track with notes needs a freeze first (409 transport_laeuft).',
      'Analyse one strip of the open project (a track, a group, a return or the master), optionally against a second strip, so that you can judge a sound without hearing it. '
    + 'Offline and on request: the server renders the range exactly as proj_lautheit renders a strip (the strip alone with its own fader and pan from the project, then through its group and the production master; the other strips silent) and agrees with proj_lautheit on the loudness of the same strip and range. '
    + 'Range: the loop range by default, or von_beat..bis_beat (1 to 2048 beats). Nothing is written into the project or the export folder. '
    + 'A compressor keyed by another strip of the project (a track, a group or a return, post key) still ducks in this render, as in proj_lautheit: the key source runs without sounding, in its state from the project (a key track that the project mutes gives no key; DJ keys from a deck or a Baukasten stream are live only). The same rule holds for every mode of this tool. '
    + 'Optional ohne_master (boolean, default false = through the production master chain): renders without the production master stages and its fader, so a strip is measured before the master chain (group chains stay as the mix has them); the answer then carries messpunkt "vor_master". It applies to quelle, alle_paare and urteil (in urteil the master entry is then the sum before the master chain). Every answer carries rechenzeit_s, the seconds the run took (a cached answer keeps the time of the run that made it). '
    + 'It runs while the transport plays, unless an unfrozen Surge track with notes has to be frozen first (that freeze needs a stopped transport: 409 transport_laeuft). '
    + 'quelle (required) and vergleich (optional) are {art: spur | gruppe | return | master, id} (id is the spur_id, gruppe_id or return_id as proj_lage and proj_lautheit give it; master takes none). '
    + 'Answer: {rev, von_beat, bis_beat, dauer_s, tempo_bpm, quelle: M, vergleich?: M, ueberdeckung?, hinweise}. The time picture of the window is never part of the answer. '
    + 'M = {quelle, name, stumm, lautheit, stereo, spektrum}. '
    + 'lautheit: lufs_i integrated loudness in LUFS (null when silent or below -70 LUFS), lufs_s_max the highest short-term loudness (3 s) in LUFS, lufs_m_max the highest momentary loudness (400 ms) in LUFS, lra loudness range in LU, '
    + 'true_peak_dbtp true peak in dBTP, spitze_db sample peak in dBFS, rms_db RMS of both channels together in dBFS, crest_db = spitze_db - rms_db (small = dense or squashed, large = peaky, a kick on its own is high). '
    + 'stereo: korrelation over the whole range, 1 = mono, 0 = unrelated left and right, -1 = the channels cancel in mono; korrelation_min the lowest value over 400 ms windows (a short phase problem hides in the whole-range value); '
    + 'breite_db = 10 log10 of side over mid energy (side = (L-R)/2, mid = (L+R)/2; -200 = pure mono, about 0 = wide, positive = more side than mid); '
    + 'baender = the four bands below 120 Hz, 120-500 Hz, 500-4000 Hz and above 4000 Hz, each {hz_von, hz_bis, korrelation, breite_db} (the bass should stay near 1). '
    + 'spektrum: {hz, mittel_db, max_db}: band centres in Hz, the mean level over the range and the highest level of any frame, in dB where a full-scale sine reads 0 dB (a sine of amplitude 0.5 reads -6 dB), -200 = nothing. '
    + 'The bands are 1/3 octave (30 bands) unless fein is true, then 1/12 octave (120 semitone bands from 20.6 Hz to 19.9 kHz on the A440 grid, so a peak names a note); a 1/3 octave band is the power sum of four 1/12 bands, a sine keeps its level. '
    + 'The 1/12 bands are band integrals, not line levels. The mean and maximum spectrum below 400 Hz come from a long window (about 0.68 s) whenever the range is at least 0.68 s long, so a low note on the A440 grid reads close to its level in its own 1/12 band (55 Hz -0.2 dB, 41 Hz -1.1 dB, 27.5 Hz -2.3 dB); only a shorter range keeps the old short window, where a band is narrower than the window resolves and a full-scale sine reads lower (55 Hz -5.5 dB in its 1/12 band). '
    + 'A very long range (more than about 6 minutes) is sampled: the spectrum, the time picture and the band stereo values look at one window per column, not at every frame between the columns. '
    + 'ueberdeckung (only with vergleich and when both sound): masking between the two, baender [{hz, quelle_db, vergleich_db, anteil}] in 1/3 octave, anteil 0 to 1 = the share of the time in which both are above -60 dB and differ by at most 9 dB (they fight there; 0 = never, 1 = always); '
    + 'schwerpunkte [{hz_von, hz_bis, anteil}] = up to three runs of neighbouring bands with anteil of at least 0.5, the worst first. '
    + 'A strip that sounds but lies below the measuring floor (about -70 LUFS) answers stumm false with the lautheit values lufs_i and lra null (true_peak_dbtp and the peaks are still measured). '
    + 'vergleich equal to quelle is refused with argument_ungueltig. '
    + 'vergleich may also be a REFERENCE instead of a second strip: {art: datei, pfad | sha, von_s?, bis_s?} (an audio file: pfad is an absolute path, sha a catalogue sha256; von_s/bis_s in seconds fix the range of the file, else the whole file, at most its first 900 s) '
    + 'or {art: referenz, id} (a reference kept with analyse_referenz). Then the answer has vergleich = the measurement of the reference (the same fields as a strip, but no time picture, plus bereich {von_s, bis_s, datei_s, wahl: ganz | laut | fest} for a file and rolle for a kept reference), '
    + 'abgleich and NO ueberdeckung (there is no masking against a reference: it was not rendered with the strip), and hinweise of the source only. '
    + 'abgleich = {versatz_db, baender, abweichungen} compares the tonal balance, not the loudness: the reference curve is first shifted by versatz_db, the median band difference, so both curves have the same overall level; '
    + 'baender = 30 bands in 1/3 octave, each {hz, diff_db} with diff_db = source minus shifted reference in dB (diff_db > 0 = the source has more there than the reference, < 0 = less; null = one of the two carries no level in that band); '
    + 'abweichungen = the up to three strongest runs of neighbouring 1/3 octave bands that differ by 3 dB or more, each {hz_von, hz_bis, diff_db}, the strongest first (an empty list = the balance matches within 3 dB). To match loudness read lautheit of both. '
    + 'Extra refusals for a reference: referenz_unbekannt (no kept reference with that id), quelle_unbekannt (404: the file or sha is not found), format_falsch (422: the file is not audio the server can read). '
    + 'stumm true = the strip is silent in the mix (muted, fader off, silent in the range, or silenced by a solo elsewhere): every lautheit value null, korrelation 0, breite_db -200, spectrum at -200, no hints for it and no masking; the other strip is still measured. '
    + 'hinweise: objective hints, each {art, text, hz?}, in the order quelle, vergleich, masking; an empty list is a good result. The four kinds: '
    + 'bass_nicht_mono = the band below 120 Hz has a korrelation under 0.5 while it carries level above -60 dB (a bass that collapses in mono); '
    + 'true_peak = true_peak_dbtp above -1 dBTP; '
    + 'resonanz = a band that stands 9 dB or more over the median of the octave around it (the six bands on each side), above -60 dB and not lower than its neighbours, at most three per strip, hz names the centre; a peak within a semitone of the fundamental of a note the strip (a track) plays in the range is that note, not a resonance, and is left out; '
    + 'ueberdeckung_tief = a masking schwerpunkt that starts below 250 Hz (two strips fight in the bass). '
    + 'fein (boolean, default false) only chooses the resolution of the spectrum in the answer, also that of a reference; it is not sent to the server. '
    + 'alle_paare (boolean): masking over ALL strips instead of one analysis (quelle, vergleich and fein are ignored). The server renders every track that plays in the range once (at most the 24 with the highest peak are analysed, begrenzt true says more sounded), compares every pair and answers '
    + '{rev, von_beat, bis_beat, tempo_bpm, anzahl, begrenzt, maskierung: [{a, b, hz_von, hz_bis, anteil, breite_okt, score, leiser, vorschlag}]}: the five worst conflicts, worst first (score = share of the time x width in octaves), a = the louder strip, b = the quieter one, anteil as in ueberdeckung. '
    + 'vorschlag = {strang_id (the quieter strip), hz, q, gain_db, befehle} is a Bell cut of -3 dB at the geometric centre of the run, ready for proj_aendern (one insert_setzen of an EQ stage at position 0, one undo step); it is null when the chain of that strip is full. Nothing is changed by the analysis itself; apply the befehle to take the move. '
    + 'Resonances: when the strip sounds and has resonance hints, the answer also carries vorschlaege.resonanz {baender: [{hz, q, schwelle_db, bereich_db}], strang_id, befehle}: at most three dynamic EQ Pro bands (Bell, Q 8, dyn 1 above the threshold, range -6 dB, threshold = the mean level of the band minus 3 dB). '
    + 'befehle is ready for proj_aendern (one undo step): insert_param_setzen on the free bands of an EQ stage of the strip that is switched on, else one insert_setzen of a new EQ stage at position 0; null when the chain of five is full and no EQ has a free band. Nothing is changed by the analysis itself. '
    + 'urteil (boolean): the judgement view, an ear while you produce (quelle, vergleich and fein are ignored). The server renders every track that plays in the range and the master once, measures them (the 24 loudest tracks at most) and reads the notes of the project, then answers a short list of findings, worst first, one line each, with bar and track: '
    + 'bass_maskierung (kick or drums and bass share 40-127 Hz at the same time), schaerfe (2-5 kHz holds a large share of the mix), tonart_clash (notes of a track outside the project key or the harmony lane), pegel_zu_leise / pegel_zu_laut (a track outside the rough level window of its role, read from device and name; no pegel_zu_leise in a section marked abfall, a break wants it, and ungeprueft says so), '
    + 'mono_tief (the low end below 150 Hz is not mono), groove_lose / groove_starr / groove_versetzt (the drum hits scatter, sit exactly on the grid, or sit away from the kick, from the notes as the project plays them against the 1/16 grid, or the 1/32 or triplet grid where they are written on it, swing taken out), bogen_flach (level and track count hardly move over the sections: no build or drop; also when the loudest middle section stands out less than 3 dB over both the intro and the outro, the line names the bars and the two distances, compared on the section level of the mix). mono_tief ignores passages whose low band is under -50 dB (a decay is not a mono problem). '
    + 'Answer {rev, von_beat, bis_beat, tempo_bpm, taktart, takte_je_block, anzahl, begrenzt, tonart, rollen [{id, name, rolle}], abschnitte [{nr, name, takt_von, takt_bis, pegel_db, hell_db, spuren_aktiv, schritt_db, marke (drop, aufbau, abfall or empty)}], befunde [{art, schwere 1-3, takt_von, takt_bis, spuren, wert, text}], weitere, zeilen, ungeprueft, grenze, gehoert: false}. '
    + 'zeilen holds one line per finding (`#1 high | bars 5-8 | Kick + Bass | bass_maskierung | ...`), the same as befunde; weitere = findings cut off after 30; ungeprueft lists what could not be checked (no key set, audio tracks for key and groove, no kick or bass track, too few sections); grenze states the limit: this is a measurement, not a hearing (gehoert is always false), the thresholds are rough rules for club music, roles are guessed from device and name, key and groove read only notes. '
    + 'Sections are the project markers inside the range, else blocks of takte_je_block bars (default 4 up to 32 bars of range, else 8). takte_je_block (integer 1 to 64) sets the block length and ignores the markers. Nothing is written into the project by the analysis (a freeze of Surge tracks still raises rev). '
    + 'Long runs (urteil and alle_paare render every track, the tracks in parallel): an urteil call answers after warte_s seconds (default 300, at most 1500) while the run goes on, with {zustand: "laeuft", auftrag_id, gesamt, fertig, fertig_teile, laeuft_s, text}; call again with {urteil: true, auftrag_id} to wait for it (the answer is then the finished one). '
    + '{stand: true} only reads that progress; {abbrechen: true} cancels the running analysis at once, kills its renders and frees the output lock (kein_auftrag when nothing runs). A run nobody has asked about for 20 minutes cancels itself. A cancelled run is the refusal abgebrochen. '
    + 'Refusals as a tool error {fehler, text}: kein_projekt, ki_gestoppt, beschaeftigt (another render, freeze, export or loudness run is on; the same request twice waits for the one running and gets the same answer, except urteil, which does not wait: a second call during a run gets beschaeftigt), export_bereich (range empty or over 1024 beats), audio_fehlt, '
    + 'wirt_fehlt, wirt_fehler, render_fehler, host_insert_echtzeit, transport_laeuft, spur_unbekannt, gruppe_unbekannt, return_unbekannt, argument_ungueltig. ' + fristText('proj_analyse')),
    inputSchema: { type: 'object', properties: {
      alle_paare: { type: 'boolean', description: 'true = masking over all strip pairs with a proposed EQ move (see above); then quelle is not needed' },
      urteil: { type: 'boolean', description: 'true = the judgement view: findings over the whole range, worst first, one line each (see above); then quelle is not needed' },
      takte_je_block: { type: 'integer', minimum: 1, maximum: 64, description: 'with urteil: bars per section (default: the markers in the range, else 4 or 8 bars)' },
      warte_s: { type: 'number', minimum: 0, maximum: 1500, description: 'with urteil: seconds this call waits for the run before it answers laeuft with the progress (default 300); the run goes on' },
      auftrag_id: { type: 'integer', minimum: 1, description: 'with urteil: wait again for the running job of that id (from the answer laeuft) instead of starting a new run' },
      stand: { type: 'boolean', description: 'true = only read the progress of the urteil job (no run is started)' },
      abbrechen: { type: 'boolean', description: 'true = cancel the running urteil job: its renders are killed and the output lock is free when this answers' },
      ohne_master: { type: 'boolean', description: 'true = measure without the production master stages and its fader (messpunkt vor_master in the answer); default false' },
      quelle: { type: 'object', description: 'the strip to analyse: {art: spur | gruppe | return | master, id} (id = spur_id, gruppe_id or return_id; none for master)',
        properties: { art: { type: 'string', enum: ['spur', 'gruppe', 'return', 'master'] }, id: { type: 'string' } }, required: ['art'] },
      vergleich: { type: 'object', description: 'optional second strip, same form as quelle (adds the masking between the two), or a reference: {art: datei, pfad | sha, von_s?, bis_s?} or {art: referenz, id} (adds abgleich, no masking)',
        properties: { art: { type: 'string', enum: ['spur', 'gruppe', 'return', 'master', 'datei', 'referenz'] }, id: { type: 'string', description: 'spur_id, gruppe_id or return_id; with art referenz the id of the kept reference' },
          pfad: { type: 'string', description: 'art datei: absolute path of the audio file' }, sha: { type: 'string', description: 'art datei: catalogue sha256 of the file' },
          von_s: { type: 'number', minimum: 0, description: 'art datei: start of the range in the file, seconds' }, bis_s: { type: 'number', minimum: 0, description: 'art datei: end of the range in the file, seconds' } }, required: ['art'] },
      von_beat: zahl('first beat (default: loop start)', { minimum: 0 }),
      bis_beat: zahl('end beat, exclusive (default: loop end)', { minimum: 1 }),
      fein: { type: 'boolean', description: 'true = the spectrum in 1/12 octave (120 bands) instead of 1/3 octave (30 bands); not sent to the server' } } },
    lauf: async (p) => {
      // the job controls of the judgement view: the server answers a slice (warte_s), the progress, or the cancel
      if (p.abbrechen === true || p.stand === true) return httpLang('proj_analyse', '/proj/analyse', definiert(p, 'abbrechen', 'stand', 'auftrag_id'));
      if (p.urteil === true && p.auftrag_id !== undefined) {
        return httpLang('proj_analyse', '/proj/analyse', { urteil: true, auftrag_id: p.auftrag_id, warte_s: p.warte_s ?? WARTE_S_VORGABE });
      }
      if (p.alle_paare === true) {   // strand 5 slice 6: the answer is the masking list as the server gives it (no strip measurement to reduce)
        return httpLang('proj_analyse', '/proj/analyse', { alle_paare: true, ...(p.von_beat !== undefined ? { von_beat: p.von_beat } : {}),
          ...(p.bis_beat !== undefined ? { bis_beat: p.bis_beat } : {}), ...(p.ohne_master !== undefined ? { ohne_master: p.ohne_master } : {}) });
      }
      if (p.urteil === true) {   // the judgement view: the answer is the finding list as the server gives it
        return httpLang('proj_analyse', '/proj/analyse', { urteil: true, warte_s: p.warte_s ?? WARTE_S_VORGABE, ...(p.von_beat !== undefined ? { von_beat: p.von_beat } : {}),
          ...(p.bis_beat !== undefined ? { bis_beat: p.bis_beat } : {}), ...(p.takte_je_block !== undefined ? { takte_je_block: p.takte_je_block } : {}),
          ...(p.ohne_master !== undefined ? { ohne_master: p.ohne_master } : {}) });
      }
      if (p.quelle === undefined) return { code: 400, j: { fehler: 'argument_ungueltig', text: 'quelle: a strip is required (or alle_paare: true or urteil: true)' } };
      const r = await httpLang('proj_analyse', '/proj/analyse', { quelle: p.quelle as Json, ...(p.vergleich !== undefined ? { vergleich: p.vergleich as Json } : {}),
        ...(p.von_beat !== undefined ? { von_beat: p.von_beat } : {}), ...(p.bis_beat !== undefined ? { bis_beat: p.bis_beat } : {}),
        ...(p.ohne_master !== undefined ? { ohne_master: p.ohne_master } : {}) });
      return r.code >= 400 || (r.j as Json).fehler !== undefined ? r : { code: r.code, j: fuerHand(r.j as unknown as AnalyseAntwort, p.fein === true) as unknown as Json };
    } },
  // ANALYZE window slice 2: the live picture of the master output and the reference store
  { name: 'analyse_live', description: langText('analyse_live', 'The live analysis of the master output as it goes out: the last 0.34 s of the master (the DJ master sum after its fader; in the live container this is the whole set including the Studio, because the production master of the Studio reaches it through erz/4). It is one moment: call it again for another moment. A strip that is soloed is seen alone, but soloing changes what the audience hears. Answer {leer: true, grund} when the engine is not running (nothing to measure).',
      'The live analysis of the master output as it goes out: the last 0.34 s of the master (the DJ master sum after its fader; in the live container this is the whole set including the Studio, because the production master of the Studio reaches it through erz/4). '
    + 'It is one moment: call it again for another moment. A strip that is soloed is seen alone, but soloing changes what the audience hears. '
    + 'Answer {leer: true, grund} when the engine is not running (nothing to measure). Otherwise {leer: false, w, steht, stumm, spektrum, stereo, spitze_db, rms_db, true_peak_dbtp, lufs_m}: '
    + 'w = the write counter of the audio ring, it grows while the engine writes; steht = true when the engine wrote nothing new since the previous call (stopped or hanging: the picture is old, do not read it as the current sound); '
    + 'stumm = true when the window is digital silence; '
    + 'spektrum {hz, db}: band centres in Hz and levels in dB where a full-scale sine reads 0 dB; 1/3 octave (30 bands, the power sum of four 1/12 bands) unless fein is true, then the 120 bands in 1/12 octave on the A440 grid; '
    + 'stereo {korrelation (1 = mono, 0 = unrelated, -1 = the channels cancel in mono), korrelation_min (lowest over 400 ms windows), breite_db (side over mid, -200 = mono), baender: four bands below 120 Hz, 120-500 Hz, 500-4000 Hz and above 4000 Hz, each {hz_von, hz_bis, korrelation, breite_db, pegel_db}}; '
    + 'spitze_db = sample peak in dBFS, rms_db = RMS of both channels in dBFS, true_peak_dbtp = true peak in dBTP (4x oversampling), lufs_m = momentary loudness in LUFS over 400 ms (null when silent or below the measuring floor). '
    + 'master {lufs_m, lufs_s (3 s), lufs_i (integrated since the last reset: RESET, PLAY in PRODUCTION or reset here), tp_max_dbtp (highest true peak since the reset), korrelation (400 ms), dauer_s (seconds measured since the reset), luecke_s (seconds not seen: the meter advances only while the page or this tool reads it; call again during playback for a complete integrated value), steht} is the master meter, null when it has nothing. '
    + 'stillstand {still, still_seit_takten, zeile, stroeme, mischer}: standstill reading of the set (GET /bewegung): still = true when no pattern, sound or mixer move was seen for 8 bars at the current tempo; zeile says it in one sentence (null when moving); stroeme = [{kanal, seit_takten, quelle}] per sounding stream and mischer = {seit_takten, quelle}: bars since the last change of each (one frozen stream among moving ones shows here, not in still); null when the route does not answer. '
    + 'gewissen {hoechster: {strom, rolle, takte_alt, gewissen, urteil}, faellige}: the counter per voice (tool gewissen), only when at least one stream has held the same material long enough to be due. '
    + 'It changes nothing except, with reset, the held values of the master meter. For a strip of the project use proj_analyse; for one deck or channel use pegel, spektrum or oszilloskop.'),
    inputSchema: { type: 'object', properties: { fein: { type: 'boolean', default: false, description: 'true = the spectrum in 1/12 octave (120 bands) instead of 1/3 octave (30 bands)' }, reset: { type: 'boolean', default: false, description: 'true = clear the held true peak and the integrated loudness of the master meter first (the same as RESET in PRODUCTION), then read' } } },
    lauf: async (p) => {
      const m = p.reset === true ? await http('POST', '/analyse/pegel/reset', {}) : await http('GET', '/analyse/pegel');
      const mj = (m.code === 200 && m.j !== null && typeof m.j === 'object' ? m.j : null) as Record<string, Json> | null;
      const master: Json = mj === null || mj.leer === true ? null : {
        lufs_m: mj.lufs_m ?? null, lufs_s: mj.lufs_s ?? null, lufs_i: mj.lufs_i ?? null, tp_max_dbtp: mj.tp_max_dbtp ?? null,
        korrelation: mj.korrelation ?? null, dauer_s: mj.dauer_s ?? null, luecke_s: mj.luecke_s ?? null, steht: mj.steht ?? null,
      };
      const r = await http('GET', '/analyse/live');
      if (r.code !== 200) return r;
      const j = (r.j !== null && typeof r.j === 'object' ? r.j : {}) as { leer?: unknown; spektrum?: { hz?: unknown; db?: unknown } };
      if (typeof j.leer !== 'boolean') return { code: 502, j: { fehler: 'antwort_ungueltig', text: 'GET /analyse/live answered without a boolean leer', antwort: r.j } };
      const ohne = { ...(r.j as Record<string, Json>) }; delete ohne.vektor;   // the vector is a picture for the page
      if (j.leer) return { code: 200, j: ohne as unknown as Json };
      const b = await http('GET', '/bewegung');   // standstill reading; a failed route only leaves the field out
      const bj = (b.code === 200 && b.j !== null && typeof b.j === 'object' ? b.j : null) as Record<string, Json> | null;
      const stillstand: Json = bj === null ? null : { still: bj.still ?? null, still_seit_takten: bj.still_seit_takten ?? null, zeile: bj.zeile ?? null, stroeme: bj.stroeme ?? null, mischer: bj.mischer ?? null };   // per stream and mixer: bars since the last change and its source
      const gw = gewissenFeld((await http('GET', '/gewissen').catch(() => null))?.j);   // the counter per voice (wave 26): only when a stream is due
      const gewissen: Json = gw === null ? {} : { gewissen: gw };
      if (p.fein === true) return { code: 200, j: { ...ohne, master, stillstand, ...gewissen } as unknown as Json };
      const db = j.spektrum?.db;
      if (!Array.isArray(db) || db.length !== 120) return { code: 502, j: { fehler: 'antwort_ungueltig', text: 'GET /analyse/live: the spectrum is not 120 bands' } };
      return { code: 200, j: { ...ohne, spektrum: { hz: [...TERZ_HZ], db: terzVon(db as number[]) }, master, stillstand, ...gewissen } as unknown as Json };
    } },
  { name: 'analyse_referenz', description: langText('analyse_referenz', 'Reference measurements: measure a finished track or a sample as a TARGET, keep it by role, and compare a strip of the open project against it with proj_analyse vergleich {art: referenz, id}. aktion: liste | messen | merken | loeschen | groove | kicks.',
      'Reference measurements: measure a finished track or a sample as a TARGET, keep it by role, and compare a strip of the open project against it with proj_analyse vergleich {art: referenz, id}. '
    + 'aktion: liste (GET: the kept references {referenzen: [{id, name, rolle, erstellt, herkunft, lufs_i}], rollen}), '
    + 'messen (measure without keeping: quelle {art: datei, pfad | sha, von_s?, bis_s?} (an absolute path or a catalogue sha256) or {art: referenz, id}, optional dauer_s 4..900; answers {messung} with loudness, stereo and spectrum like a strip of proj_analyse, no time picture, plus bereich {von_s, bis_s, datei_s, wahl}), '
    + 'merken (keep a measurement: name 1..60 characters, rolle, and either quelle (a file, with optional dauer_s) or projekt {quelle: a strip {art, id}, von_beat?, bis_beat?} to keep a strip of the open project as the reference; answers {referenz}), '
    + 'loeschen (id; answers {ok: true}; the file goes to a bin folder, nothing is destroyed). '
    + 'groove (gruppe_id of a stems group from proj_stems; the groove of its Drums and Bass stems per bar; optional bass_takte 0..8, fenster_takt, neu: true measures again; answers a short summary, takt1_beat (project beat of bar 1) and datei (the full result); kept, so a repeat is instant), '
    + 'kicks (referenz {gruppe_id, fenster_takt?} or {pfad}, and ordner (searched below it) or dateien (absolute paths), optional anzahl 1..20: ranks candidate kick files by fit to the reference, best first; the winners go straight into kits {aktion: aus_dateien, dateien, name, normieren_db}; may take minutes, waits up to 15 min, DJK_HAND_FRIST_ANALYSE_KICKS_MS). '
    + 'groove and kicks need Drums (groove: and Bass) stems with a warped Drums clip (stems_fehlen, raster_fehlt); stems_laeuft and beschaeftigt while another run goes. '
    + 'Range of a file: von_s/bis_s fix it (wahl fest); else with dauer_s and a file longer than twice that, the loudest window of dauer_s seconds (wahl laut); else the whole file, at most its first 900 s (wahl ganz). '
    + `Roles: ${ROLLEN.join(', ')}. `
    + 'The spectrum of messen is reduced to 1/3 octave (30 bands) unless fein is true (1/12 octave, 120 bands; only a choice of the answer, not sent). '
    + 'A reference carries tonal balance: proj_analyse compares it level-matched (abgleich), so the loudness of the reference does not matter, and there is no masking against a reference. '
    + 'Only merken and loeschen change the reference store; liste, messen, groove and kicks read (they keep a result file in the groove folder). Refusals as a tool error {fehler, text}, among them referenz_unbekannt, quelle_unbekannt (404), format_falsch (422), argument_ungueltig.'),
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: ['liste', 'messen', 'merken', 'loeschen', 'groove', 'kicks'] },
      quelle: { type: 'object', description: 'messen, merken: {art: datei, pfad | sha, von_s?, bis_s?} (merken: files only) or, for messen, {art: referenz, id}',
        properties: { art: { type: 'string', enum: ['datei', 'referenz'] }, pfad: { type: 'string' }, sha: { type: 'string' }, id: { type: 'string' },
          von_s: { type: 'number', minimum: 0 }, bis_s: { type: 'number', minimum: 0 } }, required: ['art'] },
      dauer_s: { type: 'number', minimum: 4, maximum: 900, description: 'messen, merken: length of the loudest window in seconds (4..900)' },
      name: { type: 'string', minLength: 1, maxLength: 60, description: 'merken: name of the reference' },
      rolle: { type: 'string', enum: [...ROLLEN], description: 'merken: role' },
      projekt: { type: 'object', description: 'merken: keep a strip of the open project: {quelle: {art: spur | gruppe | return | master, id}, von_beat?, bis_beat?}',
        properties: { quelle: { type: 'object', properties: { art: { type: 'string', enum: ['spur', 'gruppe', 'return', 'master'] }, id: { type: 'string' } }, required: ['art'] },
          von_beat: { type: 'number', minimum: 0 }, bis_beat: { type: 'number', minimum: 1 } }, required: ['quelle'] },
      id: { type: 'string', description: 'loeschen: id of the reference' },
      gruppe_id: { type: 'string', description: 'groove: id of a stems group' },
      bass_takte: { type: 'integer', minimum: 0, maximum: 8, description: 'groove: bars of bass notes in the answer (default 2)' },
      fenster_takt: { type: 'integer', minimum: 1, description: 'groove: bars in the measured window (default: the whole track)' },
      neu: { type: 'boolean', description: 'groove: measure again instead of answering from the kept result' },
      referenz: { type: 'object', description: 'kicks: the reference, {gruppe_id, fenster_takt?} (its Drums stem) or {pfad} (a file)',
        properties: { gruppe_id: { type: 'string' }, fenster_takt: { type: 'integer', minimum: 1 }, pfad: { type: 'string' } } },
      ordner: { type: 'string', description: 'kicks: absolute folder to search for audio files (depth 6, at most 2000 files)' },
      dateien: { type: 'array', items: { type: 'string' }, maxItems: 2000, description: 'kicks: absolute paths of the candidate files (instead of ordner)' },
      anzahl: { type: 'integer', minimum: 1, maximum: 20, description: 'kicks: how many of the best to answer (default 8)' },
      fein: { type: 'boolean', description: 'messen: the spectrum in 1/12 octave instead of 1/3 octave; not sent' } } },
    lauf: async (p) => {
      const fehlt = (f: string): { code: number; j: Json } => ({ code: 400, j: { fehler: 'argument_ungueltig', text: `${String(p.aktion)} needs ${f}` } });
      const nur = (...k: string[]): Json => Object.fromEntries(k.filter((x) => p[x] !== undefined).map((x) => [x, p[x] as Json]));
      switch (p.aktion) {
        case 'liste': return http('GET', '/analyse/referenzen');
        case 'messen': {
          if (p.quelle === undefined) return fehlt('quelle');
          const r = await http('POST', '/analyse/referenz/messen', nur('quelle', 'dauer_s'));
          const m = (r.j as { messung?: { spektrum?: { hz?: unknown; mittel_db?: unknown; max_db?: unknown } } }).messung;
          if (r.code !== 200 || p.fein === true || !m?.spektrum) return r;
          const sp = m.spektrum;
          if (!Array.isArray(sp.mittel_db) || sp.mittel_db.length !== 120 || !Array.isArray(sp.max_db) || sp.max_db.length !== 120) return r;
          return { code: 200, j: { ...(r.j as Record<string, Json>), messung: { ...m, spektrum: { hz: [...TERZ_HZ], mittel_db: terzVon(sp.mittel_db as number[]), max_db: terzVon(sp.max_db as number[]) } } } as unknown as Json };
        }
        case 'merken': {
          if (p.name === undefined) return fehlt('name');
          if (p.rolle === undefined) return fehlt('rolle');
          if ((p.quelle === undefined) === (p.projekt === undefined)) return fehlt('either quelle (a file) or projekt, not both');
          return http('POST', '/analyse/referenz/merken', nur('name', 'rolle', 'quelle', 'dauer_s', 'projekt'));
        }
        case 'loeschen': return p.id === undefined ? fehlt('id') : http('POST', '/analyse/referenz/loeschen', nur('id'));
        case 'groove': return p.gruppe_id === undefined ? fehlt('gruppe_id') : httpLang('analyse_groove', '/analyse/referenz/groove', nur('gruppe_id', 'bass_takte', 'fenster_takt', 'neu'));
        case 'kicks': {
          if (p.referenz === undefined) return fehlt('referenz');
          if ((p.ordner === undefined) === (p.dateien === undefined)) return fehlt('either ordner or dateien, not both');
          return httpLang('analyse_kicks', '/analyse/referenz/kicks', nur('referenz', 'ordner', 'dateien', 'anzahl'));
        }
        default: return { code: 400, j: { fehler: 'argument_ungueltig', text: 'aktion must be liste, messen, merken, loeschen, groove or kicks' } };
      }
    } },
  // FIND SOUND part 1: a round of three measured one-knob neighbours of a Baukasten track's sound (routes /proj/klang/*)
  { name: 'klang_runde', description: langText('klang_runde', 'Find a better sound for a Baukasten track by a variant round: the server renders the track with a few one-knob changes of its sound, measures every variant and offers the three clearest as places B, C and D next to A, the sound the track has now. Use it when a sound should become brighter, deeper, wider or otherwise different and you do not know which knob does that. aktion: start | lage | hoeren | waehlen | zurueck | ende.',
      'Find a better sound for a Baukasten track by a variant round: the server renders the track with a few one-knob changes of its sound, '
    + 'measures every variant and offers the three clearest as places B, C and D next to A, the sound the track has now. Use it when a sound should become brighter, deeper, wider or '
    + 'otherwise different and you do not know which knob does that. '
    + 'Order: start (spur_id of a Baukasten track, optional schritt fein | normal | grob = how clearly audible the neighbours must differ from A: fein = subtle, normal = clear, grob = strong) renders and measures in the background over the loop range '
    + '(at most 16 beats) and waits until the measuring is done (up to 60 s; the answer then still says misst, call lage to wait further). '
    + 'The answer is the state {runde, spur_id, spur_name, graph, rev, zustand: misst | fertig | veraltet | fehler, fortschritt {gemessen, hoechstens}, aktiv, plaetze, stammbaum, weg, zurueck_moeglich}. '
    + 'plaetze lists A first, then up to three variants, each with its knob (param, label), the display values before and after (von_text, nach_text), a word for the clearest change '
    + '(wort, e.g. brighter, more sub, wider, punchier), its strength (staerke), the level difference to A (pegel_db), the measured features (merkmale: hell, sub, hoehen, bewegung, fuelle, breite, punch, pegel) '
    + 'and the whole line to show (text). A place with anschlag true sits at the range end of its knob and stays under the clearness you asked for (the line ends with " · max"): it is the strongest this knob can do, still audible at the subtle level. A finished round with only A and a hinweis says that no knob of the sound makes an audible difference on this pattern; when knobs are bound the hinweis names each (number, label, reason: automation lane, clip envelope, or a project LFO / follower with its depth). A knob that a project modulator moves stays in the round, but the modulator keeps swinging it, so its measured difference is damped and its first tries are wider; tell the person when the hinweis names one. Read these words and features to judge the places; a knob with an automation lane or an envelope is never a place. '
    + 'start with station {id, titel, entscheidung, alternativen: [{id, text, ops?, werte?, befehle?}]} offers up to three structural changes of the sound (graph operations, knob values, insert commands) as places B to D; refused alternatives are listed in state.station.abgelehnt (a candidate much louder than A is refused; a quieter one is offered and its line ends with " · <n> dB quieter"). '
    + 'start with bauweg (dub-akkord) runs the next station of a build path on the track, or the station named by id in station; kick_id names the kick track for stations that duck by it. A station whose alternatives were all refused ends in station_leer and counts as skipped (state.station.uebersprungen true; the mark is kept in the project folder and survives a restart of the studio, except when one of the refusals was a failed analysis, then the next start offers the station again): the next start goes on to the next station, a start with the station id runs it again. When every station of the path is picked or skipped the start is refused with bauweg_fertig. '
    + 'hoeren, waehlen and zurueck take the number runde of the state you read, so they never act on a round the owner started meanwhile. '
    + 'hoeren {platz: A | B | C | D, runde} lets the instrument play that place now (a transient change of one knob in the running core): listening does not write the project, no undo step, no new revision; '
    + 'A or ende puts the knob back to the value the project has. Listen, then decide. '
    + 'hoeren {platz: B | C | D, runde, vergleich: true} switches COMPARE on: the server then alternates the instrument between A and that place, one bar each, switching on the bar line of the open module '
    + '(the transport must run, else refused with vergleich_steht, 409); state.vergleich {an, platz, klingt, ab_beat} says which of the two sounds. Calling hoeren with another place (or vergleich false) '
    + 'ends COMPARE, as do waehlen, zurueck, ende, a new start, the transport stopping, the idle end of the round and 30 s without a lage or hoeren call of yours (call lage now and then while you listen). '
    + 'Places are played at the level of A (state plaetze[].ausgleich_db is the gain the listening adds to the track fader, pegel_db stays the true difference; a pick writes no gain). '
    + 'waehlen {platz: B | C | D} writes the pick into the project as one undo step (the knob value and a node in the family tree of the track, label "Find sound: <line>"); '
    + 'proj_undo takes it back. The answer is {label, rev}. After a pick call start again for new neighbours (the reverse of the pick is not offered again). '
    + 'zurueck {knoten?} goes back in the family tree of the track (the parent of the active node, or the node knoten; knobs turned by hand since the active node are undone first) and writes the knob values as one undo step; '
    + 'refused with kein_stammbaum when the track has no tree. weg and stammbaum show the path of picks (also in a station round, where zurueck restores graph, knobs and tree but leaves inserts a station added, echo or reverb, on the track; proj_undo takes a whole pick back). lage reads the state of the round (also one the owner started in the window FIND SOUND); '
    + 'ende drops the round and puts the knob back. '
    + 'The plan of waehlen and zurueck is computed on a revision of the project and sent with exactly that rev: a project that moved on since answers rev_veraltet, a stale round runde_veraltet, a changed track or graph '
    + 'makes the state veraltet; then start again. Refusals as a tool error {fehler, text}, among them keine_runde (404), platz_leer, runde_veraltet, kein_stammbaum, spur_still (the track is silent), '
    + 'spur_unbekannt, geraet_falsch (not a Baukasten track), argument_ungueltig, beschaeftigt, rev_veraltet.'),
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: ['start', 'lage', 'hoeren', 'waehlen', 'zurueck', 'ende'] },
      spur_id: { type: 'string', description: 'start: the Baukasten track' },
      station: { type: ['object', 'string'], description: 'start: a station round instead of a knob round: an object {id, titel, entscheidung, alternativen: [{id, text, ops?, werte?, befehle?}]}, 1 to 3 alternatives (graph operations ops, knob values werte, project commands befehle), or with bauweg the id of a station of that path; not together with schritt' },
      bauweg: { type: 'string', description: 'start: the name of a build path (dub-akkord): runs its next station, or the one named in station' },
      kick_id: { type: 'string', description: 'start: the kick track, for stations that duck by it' },
      schritt: { type: 'string', enum: ['fein', 'normal', 'grob'], description: 'start: how clearly audible the neighbours must differ from A: fein = subtle, normal = clear (default), grob = strong' },
      platz: { type: 'string', enum: ['A', 'B', 'C', 'D'], description: 'hoeren: any place; waehlen: B, C or D' },
      vergleich: { type: 'boolean', description: 'hoeren: true = COMPARE, alternate A and this place (B, C or D) every bar; omitted or false = play the place steadily' },
      knoten: { type: 'string', description: 'zurueck: a node of the family tree (n1, n2, ...); without it the parent of the active node' },
      runde: { type: 'integer', description: 'hoeren, waehlen, zurueck: the number `runde` of the state you read (start or lage). Required: when the owner started another round meanwhile, the call is refused with runde_veraltet instead of acting on his round' } } },
    lauf: async (p) => {
      const fehlt = (text: string): { code: number; j: Json } => ({ code: 400, j: { fehler: 'argument_ungueltig', text: `${String(p.aktion)}: ${text}` } });
      const nur = (...k: string[]): Json => Object.fromEntries(k.filter((x) => p[x] !== undefined).map((x) => [x, p[x] as Json]));
      const ohneRunde = ['hoeren', 'waehlen', 'zurueck'].includes(String(p.aktion)) && !Number.isInteger(p.runde);
      if (ohneRunde) return fehlt('runde is required (the number of the round from start or lage)');
      if (p.schritt !== undefined && !['fein', 'normal', 'grob'].includes(String(p.schritt))) return fehlt('schritt must be fein, normal or grob');
      if (p.platz !== undefined && !['A', 'B', 'C', 'D'].includes(String(p.platz))) return fehlt('platz must be A, B, C or D');
      if (p.vergleich !== undefined && typeof p.vergleich !== 'boolean') return fehlt('vergleich must be true or false');
      if (p.station !== undefined && typeof p.station !== 'string' && (typeof p.station !== 'object' || p.station === null || Array.isArray(p.station))) return fehlt('station must be an object or a station id');
      if (p.station !== undefined && p.bauweg === undefined && typeof p.station === 'string') return fehlt('a station id needs bauweg');
      if (p.bauweg !== undefined && typeof p.bauweg !== 'string') return fehlt('bauweg must be a path name');
      if (p.kick_id !== undefined && typeof p.kick_id !== 'string') return fehlt('kick_id must be a track id');
      const plan = async (pfad: string, koerper: Json): Promise<{ code: number; j: Json }> => {
        const r = await http('POST', pfad, koerper);
        if (r.code !== 200) return r;
        const pl = r.j as { rev?: unknown; label?: unknown; befehle?: unknown };
        const w = await mitRev({ rev: pl.rev }, '/proj/aendern', { label: pl.label, befehle: pl.befehle });
        return w.code === 200 ? { code: 200, j: { label: pl.label, rev: (w.j as { rev?: unknown }).rev } as Json } : w;
      };
      switch (p.aktion) {
        case 'start': {
          if (typeof p.spur_id !== 'string' || !p.spur_id) return fehlt('spur_id is required');
          let r = await http('POST', '/proj/klang/runde', nur('spur_id', 'schritt', 'station', 'bauweg', 'kick_id'));
          const frist = Date.now() + 60_000;
          while (r.code === 200 && r.j.zustand === 'misst' && Date.now() < frist) {
            await new Promise((ok) => setTimeout(ok, 500));
            r = await http('GET', '/proj/klang/runde');
          }
          return r;
        }
        case 'lage': return http('GET', '/proj/klang/runde');
        case 'hoeren': return typeof p.platz === 'string' ? http('POST', '/proj/klang/hoeren', nur('platz', 'runde', 'vergleich')) : fehlt('platz is required');
        case 'waehlen': return typeof p.platz === 'string' ? plan('/proj/klang/waehlen', nur('platz', 'runde')) : fehlt('platz is required');
        case 'zurueck': return plan('/proj/klang/zurueck', nur('knoten', 'runde'));
        case 'ende': return http('POST', '/proj/klang/ende', {});
        default: return fehlt('aktion must be start, lage, hoeren, waehlen, zurueck or ende');
      }
    } },
  // FIND MIX part 1: a round of up to three candidate mixes of the open project, measured and offered as places B, C and D (routes /proj/mix/*)
  { name: 'mix_runde', description: langText('mix_runde', 'Find a better mix of the open project by a round of candidates: you build up to three candidate changes of the mix for a word the owner said (brighter, more air, tighter low end, ...), the server renders the loop range of the open module with each candidate, measures them and offers them as places B, C and D next to A, the mix as it is now. A candidate may change values and on/off of existing stages, send levels, faders, pan and hall values, and may add an insert stage or a return. aktion: start | lage | hoeren | waehlen | ende | noten_vorschlag.',
      'Find a better mix of the open project by a round of candidates: you build up to three candidate changes of the mix for a word the owner said '
    + '(brighter, more air, tighter low end, ...), the server renders the loop range of the open module with each candidate, measures them and offers them as places B, C and D next to A, the mix as it is now. '
    + 'A candidate may change values and on/off of existing stages, send levels, faders, pan and hall values, and may add an insert stage or a return; '
    + 'it may also swap the instrument of an instrument track (spur_aendern with geraet: another Baukasten graph, a preset or the kit of a kit track): the place then plays a copy of the track with the other instrument, '
    + 'at the loudness of A, and the project is not changed until waehlen writes exactly that device change; '
    + 'a candidate may also change the notes of ONE instrument track (noten_aendern, noten_loeschen, noten_neu, clip changes of that track): the place then plays a copy of that track with the new notes (a note variant), '
    + 'and waehlen writes exactly those note commands; '
    + 'it is refused when it removes or reorders stages, changes the notes of more than one track, changes clips of an audio or stream track, tempo or routing, or swaps a host instrument (Surge, plugin) or an instrument that a stage of another strip is keyed to or that a follower listens to, and the place then says why. '
    + 'Melody that goes nowhere ("monotonous", "boring") is a notes problem, not a mix problem: call noten_vorschlag {spur_id, arten?, groove?} first, it answers {kandidaten: [{art, text, befehle}]} for the notes of that track in the loop range, '
    + 'each candidate ONE move in key (referenz, only with groove = the groove result file of a reference: the pitches of the track keep their order, the onsets, note lengths, micro timing and accents come from the reference bass, text "Rhythm of <name>", for a bass line; a melody track gets it only when arten names it, for a melody legato did better; luft: thin out fast filler notes, legato: longer connected notes, oktave: second half of the phrase an octave away, synkope: anticipate the beats of every second bar, antwort: the repeated second half closes on another tone, akzent: accents on the off-beat 16ths); '
    + 'then start with up to three of those candidates as they are (text and befehle unchanged). noten_vorschlag does not start a round and does not change the project; refused with kein_projekt, spur_unbekannt, keine_noten (no MIDI notes in the loop range), argument_ungueltig. '
    + 'The knowledge which moves fit which word is in the djk-craft card mix.md. '
    + 'start {kandidaten: [{text, befehle}], grund?}: text is the line the owner reads (at most 80 characters), befehle are the project commands of that candidate (at most 20), grund is the word of the owner. '
    + 'The call waits until the measuring is done (up to 60 s; the answer then still says misst, call lage to wait further). '
    + 'The answer names the round (runde) and per place the text, the word, whether it is audible (hoerbar) and the level difference to A, a refused place with its reason, and one line that says what to do next. '
    + 'hoeren {platz: A | B | C | D, runde?, vergleich?} lets the studio play that place now; it does not write the project (no undo step, no new revision); '
    + 'vergleich true alternates A and that place bar by bar while the transport runs (refused with vergleich_steht when it stands). '
    + 'waehlen {platz: B | C | D, runde?} writes the pick into the project as one undo step (label "Find mix: <text>") and ends the round; only pick what the owner chose. '
    + 'lage reads the state {runde, rev, zustand: misst | fertig | veraltet | fehler, grund, aktiv, plaetze, vergleich} (also of a round the owner started in the window FIND MIX); ende drops the round and puts the played values back. '
    + 'runde is the number of the round from start or lage; leave it out and the tool reads it for you. '
    + 'Refusals as a tool error {fehler, text}, among them keine_runde (404), kandidaten_leer, platz_abgelehnt, platz_leer, runde_veraltet, kein_projekt, host_insert_echtzeit, regler_abgelehnt, ki_gestoppt, rev_veraltet, argument_ungueltig.'),
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: ['start', 'lage', 'hoeren', 'waehlen', 'ende', 'noten_vorschlag'] },
      spur_id: { type: 'string', description: 'noten_vorschlag: the instrument track whose notes the candidates change' },
      groove: { type: 'string', description: 'noten_vorschlag: absolute path of a groove result file of the studio (analyse_referenz groove); adds the move referenz' },
      arten: { type: 'array', minItems: 1, items: { type: 'string', enum: ['referenz', 'luft', 'legato', 'oktave', 'synkope', 'antwort', 'akzent'] }, description: 'noten_vorschlag: only these moves (default: every move that changes something, at most 6)' },
      kandidaten: { type: 'array', minItems: 1, maxItems: 3, description: 'start: one to three candidates for the places B, C and D',
        items: { type: 'object', required: ['text', 'befehle'], properties: { text: { type: 'string', maxLength: 80, description: 'the line the owner reads' },
          befehle: { type: 'array', maxItems: 20, items: { type: 'object' }, description: 'project commands of this candidate, as proj_aendern takes them' } } } },
      grund: { type: 'string', description: 'start: the word of the owner this round answers' },
      platz: { type: 'string', enum: ['A', 'B', 'C', 'D'], description: 'hoeren: any place; waehlen: B, C or D' },
      vergleich: { type: 'boolean', description: 'hoeren: true = COMPARE, alternate A and this place every bar; omitted or false = play the place steadily' },
      runde: { type: 'integer', description: 'hoeren, waehlen: the number runde of the state you read; optional, read from the server when left out' } } },
    lauf: async (p) => {
      const fehlt = (text: string): { code: number; j: Json } => ({ code: 400, j: { fehler: 'argument_ungueltig', text: `${String(p.aktion)}: ${text}` } });
      const nur = (...k: string[]): Json => Object.fromEntries(k.filter((x) => p[x] !== undefined).map((x) => [x, p[x] as Json]));
      if (p.platz !== undefined && !['A', 'B', 'C', 'D'].includes(String(p.platz))) return fehlt('platz must be A, B, C or D');
      if (p.vergleich !== undefined && typeof p.vergleich !== 'boolean') return fehlt('vergleich must be true or false');
      if (p.grund !== undefined && typeof p.grund !== 'string') return fehlt('grund must be a string');
      if (p.runde !== undefined && !Number.isInteger(p.runde)) return fehlt('runde must be an integer');
      const mitRunde = async (): Promise<{ code: number; j: Json } | number> => {
        if (typeof p.runde === 'number') return p.runde;
        const g = await http('GET', '/proj/mix/runde');
        return g.code === 200 && Number.isInteger(g.j.runde) ? (g.j.runde as number) : g.code === 200 ? fehlt('the server state carries no runde') : g;
      };
      switch (p.aktion) {
        case 'start': {
          const k = p.kandidaten;
          if (!Array.isArray(k) || k.length < 1) return fehlt('kandidaten is required: one to three {text, befehle}');
          if (k.some((x) => typeof x?.text !== 'string' || !Array.isArray(x?.befehle))) return fehlt('every candidate needs a text and a list befehle');
          let r = await http('POST', '/proj/mix/runde', nur('grund', 'kandidaten'));
          const frist = Date.now() + (Number(process.env.DJK_HAND_MIX_FRIST_MS) || 60_000);   // the env override is for the test only
          while (r.code === 200 && r.j.zustand === 'misst' && Date.now() < frist) {
            await new Promise((ok) => setTimeout(ok, 500));
            r = await http('GET', '/proj/mix/runde');
          }
          return r.code === 200 ? { ...r, text: mixText(r.j) } : r;
        }
        case 'lage': return http('GET', '/proj/mix/runde');
        case 'hoeren': {
          if (typeof p.platz !== 'string') return fehlt('platz is required');
          const n = await mitRunde();
          return typeof n === 'number' ? http('POST', '/proj/mix/hoeren', { ...nur('platz'), runde: n, ...nur('vergleich') }) : n;
        }
        case 'waehlen': {
          if (typeof p.platz !== 'string' || p.platz === 'A') return fehlt('platz is required: B, C or D');
          const n = await mitRunde();
          if (typeof n !== 'number') return n;
          const pr = await http('POST', '/proj/mix/waehlen', { ...nur('platz'), runde: n });
          if (pr.code !== 200) return pr;
          const pl = pr.j as { rev?: unknown; label?: unknown; befehle?: unknown };
          const w = await mitRev({ rev: pl.rev }, '/proj/aendern', { label: pl.label, befehle: pl.befehle });
          if (w.code !== 200) return w;
          const e = await http('POST', '/proj/mix/ende', {});
          return e.code === 200 ? { code: 200, j: { label: pl.label, rev: (w.j as { rev?: unknown }).rev } as Json } : e;
        }
        case 'ende': return http('POST', '/proj/mix/ende', {});
        case 'noten_vorschlag': {
          if (typeof p.spur_id !== 'string' || p.spur_id === '') return fehlt('spur_id is required');
          if (p.arten !== undefined && !Array.isArray(p.arten)) return fehlt('arten must be a list');
          if (p.groove !== undefined && typeof p.groove !== 'string') return fehlt('groove must be a path string');
          return http('POST', '/proj/mix/noten_vorschlag', { spur_id: p.spur_id, ...nur('arten', 'groove') });
        }
        default: return fehlt('aktion must be start, lage, hoeren, waehlen, ende or noten_vorschlag');
      }
    } },
  // Paket 1.13 Slice 7: merge selected tracks into one new audio track by an isolated render (one undo step)
  { name: 'proj_zusammenfuehren', description: 'Merge selected tracks of the open project into ONE new audio track (merge, AK27): the server renders exactly '
    + 'these tracks '
    + 'over von_beat..bis_beat with their own faders and pans, their group and the production master neutral (a null '
    + 'test against the solo export of the sources '
    + 'is below -90 dBFS), writes the WAV into the project folder (merge/merge-<id>.wav, never replaced) and in ONE '
    + 'project change adds the new track with one clip at 0 dB '
    + 'and mutes the sources. 2 to 128 distinct spur_ids; a Stems group is chosen by its four tracks. '
    + 'Under a tempo map the merged audio is rendered under the map and carries karten_stempel. '
    + 'Answers {rev, spur_id, datei, frames, hinweis, quellen, lanes_verworfen} with the short answer (lanes_verworfen = number of mute and solo lanes of the muted source tracks that were dropped, locked ones included; fader, pan and geraet.* lanes stay). One undo restores the sources and their lanes; the WAV stays on disk. '
    + `The call waits for the render (up to ${FRIST_VORGABE_MS.proj_zusammenfuehren / 60_000} min, `
    + `DJK_HAND_FRIST_PROJ_ZUSAMMENFUEHREN_MS), then answers hand_frist and the run may still finish. `
    + 'Refused (409 unless noted): merge_leer (nothing sounds in the range), merge_gruppen (the tracks feed different '
    + 'groups or targets), merge_teil_solo (only some '
    + 'of the chosen tracks are on solo), merge_freeze_noetig (a Surge track has unfrozen notes: proj_freeze first), '
    + 'merge_andreas_spur (a track of the human; Cypher may not merge it), '
    + 'merge_keine_spur_frei (no free track slot), spur_unbekannt (404), ki_gestoppt (Stop Cypher), the transport '
    + 'must stand, and the export errors of proj_export (export_bereich, audio_fehlt, render_fehler).',
    inputSchema: { type: 'object', required: ['spur_ids', 'von_beat', 'bis_beat'], properties: {
      spur_ids: { type: 'array', minItems: 2, maxItems: 128, items: { type: 'string' }, description: 'ids of the tracks to merge (2 to 128, distinct)' },
      von_beat: zahl('first beat of the range', { minimum: 0 }),
      bis_beat: zahl('end beat, exclusive (1 to 2048 beats)', { minimum: 1 }) } },
    lauf: (p) => httpLang('proj_zusammenfuehren', '/proj/zusammenfuehren?antwort=kurz', { spur_ids: p.spur_ids, von_beat: p.von_beat, bis_beat: p.bis_beat }) },
  // 1.14 slice 4 (bounce, N08, spec R13): bounce in place, to new track (also a group) and paste bounced audio; one undo step each
  { name: 'proj_bounce', description: langText('proj_bounce', 'Bounce audio in the open project (one render, ONE project change, One undo). art an_ort {spur_id}: Bounce Track in Place for an audio track. The server renders the whole track pre-mixer (fader 0 dB, pan 0, mute off, without its lanes, dry, group and master neutral) over the hull of its clips, moves the clips into a new take lane "Before bounce" (same ids) and puts one audio clip at 0 dB on the main lane; fader, pan, sends and lanes stay live, so the mix sounds the same.',
      'Bounce audio in the open project (one render, ONE project change, One undo). art an_ort {spur_id}: Bounce Track in '
    + 'Place for an audio track. The server renders the whole track pre-mixer (fader 0 dB, pan 0, mute off, without its lanes, dry, group and master '
    + 'neutral) over the hull of its clips, moves the clips into a new take lane "Before bounce" (same ids) and puts one audio clip at 0 dB '
    + 'on the main lane; fader, pan, sends and lanes stay live, so the mix sounds the same. Restore: proj_aendern comp_waehlen of '
    + 'that lane over its clip hull (or take_vorhoeren to audition it). art neue_spur {spur_ids | gruppe_id, von_beat?, bis_beat?}: Bounce to New '
    + 'Track, the merge of proj_zusammenfuehren with ONE source allowed, or all tracks of a group (gruppe_id); the range defaults to the hull of the '
    + 'sources, the new track sits below them, the sources are muted. art einfuegen {spur_ids, von_beat, bis_beat, ziel_spur_id, ziel_beat}: Paste '
    + 'Bounced Audio, the sources rendered post-fader over von_beat..bis_beat (they stay unchanged) onto the audio track ziel_spur_id at ziel_beat, '
    + 'overwriting its main lane there (clips crossing an edge are split). The WAV goes to bounce/bounce-<id>.wav in the project folder (stays after '
    + 'undo) and is fixed in seconds (a later tempo change does not stretch it; under a tempo map it is rendered under the map and carries karten_stempel). Answers {art, rev, spur_id, clip_id, datei, frames, quellen, take_id?, '
    + 'lanes_verworfen?, hinweis?} (short answer). '
    + `The call waits for the render (up to ${FRIST_VORGABE_MS.proj_bounce / 60_000} min, DJK_HAND_FRIST_PROJ_BOUNCE_MS), then answers hand_frist `
    + 'and the run may still finish. Refused (409 unless noted): bounce_nur_audio (an_ort on an instrument track: use neue_spur, or proj_freeze for '
    + 'Surge), bounce_ziel_art (paste target is not an audio track), takes_voll (32 take lanes), ersetzen_loop (a looped clip of the target crosses '
    + 'a paste edge), gruppe_unbekannt (400), spur_unbekannt (400), merge_andreas_spur (Cypher may not bounce, use as a to-new-track source, or '
    + 'paste onto a track of the human; reading one as a paste source is fine), merge_leer (nothing sounds), merge_freeze_noetig, merge_gruppen, '
    + 'merge_teil_solo, merge_sends, merge_inserts (a source, the in-place track or the paste target has an insert chain: the bounce is dry and does not bake it), '
    + 'merge_keine_spur_frei, veraltet (the tracks changed during the render, nothing saved), ki_gestoppt, '
    + 'transport_laeuft, beschaeftigt, and export_bereich (1 to 2048 beats), audio_fehlt, render_fehler (502), and host_insert_echtzeit (a source track has an active foreign-plugin stage: it cannot be rendered offline, use proj_resample). ' + fristText('proj_bounce')),
    inputSchema: { type: 'object', required: ['art'], properties: {
      art: { type: 'string', enum: ['an_ort', 'neue_spur', 'einfuegen'], description: 'an_ort: in place; neue_spur: to new track; einfuegen: paste' },
      spur_id: { type: 'string', description: 'an_ort: the audio track to bounce in place' },
      spur_ids: { type: 'array', minItems: 1, maxItems: 128, items: { type: 'string' }, description: 'neue_spur or einfuegen: the source tracks (1 to 128)' },
      gruppe_id: { type: 'string', description: 'neue_spur instead of spur_ids: all tracks whose target is this group' },
      von_beat: zahl('neue_spur (optional) or einfuegen: first beat of the range', { minimum: 0 }),
      bis_beat: zahl('neue_spur (optional) or einfuegen: end beat, exclusive (1 to 2048 beats)', { minimum: 1 }),
      ziel_spur_id: { type: 'string', description: 'einfuegen: the audio track that receives the clip' },
      ziel_beat: zahl('einfuegen: the beat where the clip starts', { minimum: 0 }) } },
    lauf: (p) => httpLang('proj_bounce', '/proj/bounce?antwort=kurz', Object.fromEntries(
      ['art', 'spur_id', 'spur_ids', 'gruppe_id', 'von_beat', 'bis_beat', 'ziel_spur_id', 'ziel_beat'].filter((k) => p[k] !== undefined).map((k) => [k, p[k]]))) },
  // 1.10 slice 7 (T6, spec 5.7): resample a strip through the core tap /k/arr/abgriff into a new audio track; one undo step
  { name: 'proj_resample', description: langText('proj_resample', 'Resample a strip of the open project to a new audio track: the core plays the strip once in real time and the server records what it sends on, as a WAV, in one call (a 16-beat range at 124 BPM takes about 8 s, plus a tempo ramp if needed). strang_id is the strip: a track (s1), a group (g1), a return (r1) or master (the production master). punkt post (default) is what the strip sends to its target, after its insert chain, fader and pan, with its sends.',
      'Resample a strip of the open project to a new audio track: the core plays the strip once in real time and the server '
    + 'records what it sends on, as a WAV, in one call (a 16-beat range at 124 BPM takes about 8 s, plus a tempo ramp if needed). strang_id is the strip: a '
    + 'track (s1), a group (g1), a return (r1) or master (the production master). punkt post (default) is what the strip sends to its target, after its '
    + 'insert chain, fader and pan, with its sends; pre is its input before the chain and fader. The monitor of an armed track is part of '
    + 'a `post` resample and not of a `pre` one. Range: von_beat..bis_beat (1 to 256 beats), by default the loop range if it is on, otherwise the whole song. '
    + 'The new track "<source> (resampled)" (name cut to 80 characters) has one audio clip of the range at von_beat, outputs to the master, and sits right '
    + 'below a source track, at the end for a group, a return and master. The source is unchanged, nothing is muted. ONE undo step ("Resample <name>"); the '
    + 'WAV stays in resample/resample-<id>.wav of the project folder after undo and is fixed in seconds (a later tempo change does not stretch it; under a tempo map it follows the map and carries karten_stempel). A Surge '
    + 'track that sounds in the range is not frozen first: it plays along in real time through its host. The transport must be stopped. Answers {rev, spur_id, '
    + 'clip_id, datei, frames, quelle, punkt, von_beat, bis_beat}, not the project. Refused: resample_leer (409: the strip is silent in the range, muted or empty '
    + 'or a Surge host not playing; no track, no file), resample_fehler (502: the core aborted, restarted or wrote no file; nothing saved), ki_gestoppt (Stop '
    + 'Cypher, also when set during the run: the result is discarded), transport_laeuft (stop it first), beschaeftigt (a freeze, export, merge, bounce, '
    + 'recording or another resample runs, a project is being opened, or the tempo is still ramping), nicht_geladen, kein_kernstand, zu_gross (over 256 beats), '
    + 'export_bereich (range shorter than 1 beat or before beat 0), veraltet (the tempo or the strip changed during the run), spur_unbekannt (400), '
    + 'merge_keine_spur_frei (all 128 tracks used), wirt_fehlt (a Surge track that sounds needs its host: start djk-instrumente --arr1 or --arr2), wirt_fehler '
    + '(that host is down with a fatal entry, quoted). ' + fristText('proj_resample')),
    inputSchema: { type: 'object', required: ['strang_id'], properties: {
      strang_id: { type: 'string', description: 'the strip: a track id (s1), a group id (g1), a return id (r1) or master' },
      punkt: { type: 'string', enum: ['pre', 'post'], description: 'post (default): what the strip sends to its target; pre: its input before the chain' },
      von_beat: zahl('first beat of the range (default: the loop range if on, else beat 0)', { minimum: 0 }),
      bis_beat: zahl('end beat, exclusive (1 to 256 beats after von_beat; default: the loop end, else the end of the last clip)', { minimum: 1 }) } },
    lauf: (p) => httpLang('proj_resample', '/proj/resample', Object.fromEntries(
      ['strang_id', 'punkt', 'von_beat', 'bis_beat'].filter((k) => p[k] !== undefined).map((k) => [k, p[k]]))) },
  // 1.8 Task 28: Aufnahme auf armierte Audio-Spuren (interner Strom erz/1..3); Server: POST /proj/aufnahme, Quelle cypher
  { name: 'proj_aufnahme', description: langText('proj_aufnahme', 'Record onto the armed tracks of the open project (audio tracks and instrument tracks). aktion start {von_beat? default 0; under a tempo map a take follows the map and carries karten_stempel, but a loop whose two ends have different tempi is refused tempo_karte}: arms the core for each track set with proj_aendern spur_aendern {arm: true, eingang: {art: intern, name: ' + INTERNAL_INPUTS.join('|') + '}}, starts the transport and records from its start. aktion: start | stopp | gerettet_platzieren.',
      'Record onto the armed tracks of the open project (audio tracks and instrument tracks). aktion start {von_beat? default 0; under a tempo map a take follows the map and carries karten_stempel, but a loop whose two ends have different tempi is refused tempo_karte}: arms the core for each track set with proj_aendern spur_aendern {arm: true, eingang: {art: intern, name: ' + INTERNAL_INPUTS.join('|') + '}}, starts the transport and records from its start; the take is the internal stream of that input, taken before the mixer fader (erz/1 is the Strudel channel; erz/5..7 are Baukasten instruments, pad/1, pad/2, deck/1 and deck/2 the container inputs C, D, A and B). aktion stopp: stops the transport, saves the takes as files in the project folder (aufnahmen/take-<kennung>-<spur>.wav), places one clip per track (replacing what was there) as ONE undo step, and answers takes [{spur_id, frames, luecken, datei} or fehler]. If the transport was stopped some other way (proj_transport, the hand key, the end of the arrangement) the take is saved by itself; aktion stopp then returns that result once, and proj_aufnahme without a running recording shows it under letzte. Refused: nichts_scharf (no armed track), ueberlappung (a transport is running), transport_laeuft (the human\'s transport is running: wait), ki_gestoppt, aufnahme_laeuft, keine_aufnahme (stopp without a running recording and nothing to hand over), aufnahme_abgebrochen (the core dropped the start, nothing was recorded; grund says why: zu_spaet, abbruch, ki_stopp), transport_laeuft (stopp by Cypher while the human started the recording: it keeps running), beschaeftigt (a freeze, an export or a project change is running). External inputs (the PC input, the XDJ-XZ) record too: a track armed on {art: extern, paar, modus} takes that pair in its recording mode. Cypher needs the human\'s release per input (frei_fuer_cypher in geraete_lage); without it start is refused with eingang_nicht_frei, an input without a device with kein_eingang, an implausible latency profile with latenz_ungueltig, no report of the core yet with kein_kern. The server places each take late-compensated: versatz_samples = the measured latency of the input (the human measures it, I never create a profile) + what the core delays its master; the clip gets that as offset_s and every clip of the run covers exactly the pass (the run takes a tail of nachlauf_samples = the largest versatz past the end, which stays in the raw file only). The start answer carries spuren [{id, nr, name, versatz_samples}], nachlauf_samples and hinweise: latenz_fehlt (no measured profile: only the core delay is compensated) or latenz_veraltet (the profile was measured at another quantum than the core runs now: measure again); each take in the stop result carries versatz_samples and nachlauf_samples. Count-in, punch, running start: the count-in is the project setting vorzaehler_takte (0, 1, 2 or 4 bars; set it with proj_aendern aufnahme_setzen): with a count-in the start answers only once the take has begun, after the count-in. A start into a transport that is already running is not allowed for me: it is refused with transport_laeuft (only the human may record into a transport the human runs; that answer carries laufend: true, the take begins at the next bar and the count-in is ignored); stopping such a recording ends only the recording, never the human\'s transport. einsatz_ausgeblieben: the take did not begin within the expected time (count-in or next bar), nothing was recorded. With the project setting punch.ein and/or punch.aus on (aufnahme_setzen punch {ein, aus, von_beat, bis_beat}), the stop result carries punch {von_beat, bis_beat} per take, the range that was kept (punch.ein cuts the front, punch.aus the end; the raw file stays whole); punch_leer: the punch range does not touch the take, nothing was placed, the raw file is kept. MIDI: an instrument track set with proj_aendern spur_aendern {arm: true, eingang: {art: midi}} records the notes played on midi_ein_1 (the keys or pads the human connected); a run with only such tracks is a run (no audio track needed). Cypher may record MIDI only when the human released the MIDI input (frei_fuer_cypher of midi in geraete_lage), else eingang_nicht_frei. The take file is midi-<kennung>.bin in the work folder; the stop result has one entry per instrument track {spur_id, art: midi, ereignisse, noten, versatz_samples, overdub, datei} or fehler. The notes are placed late-compensated (versatz_samples = ausgang_vorhalt + the MIDI offset midi.versatz_samples of the device, which only the human sets; I never write it). Replace is the default: the range of the take on the track is replaced and clips outside stay; with the project setting overdub on (aufnahme_setzen overdub: true) the notes are added to the clips of the range (one new clip for every stretch no clip covers) and the old notes stay. With the loop on, the run starting inside it and replace mode, every loop pass that holds notes becomes its own take lane "Take <n>" (newest last) with one MIDI clip over the pass range, so you can comp bars from different passes with proj_aendern comp_waehlen and listen with take_vorhoeren; a note held across the loop end is cut at the end. The track itself gets the last complete pass (else the last pass with notes); what that pass overwrote goes into the lane "Original" (a further "Original 2" when that one already holds those bars). Overdub, a punch range, or no loop keeps one pass and no take lanes. At most 32 lanes per track: the oldest passes are not kept as takes, and the entry says how many in takes_verworfen. The entry of an instrument track carries takes (the number of take lanes this run added). All of it, audio and MIDI, is ONE undo step. ersetzen_loop: a looped clip is in the way (or the overdub would go into one); keine_noten: the take holds no complete note, nothing was placed. aktion gerettet_platzieren {datei}: places a take that was rescued after a crash (file take-<id>-<nr>-gerettet.wav) on its track at its recorded start as ONE undo step and answers {ok, clip_id}; refused with gerettet_unbekannt (unknown file), aufnahme_laeuft or kein_projekt.'),
    inputSchema: { type: 'object', required: ['aktion'], properties: { aktion: { type: 'string', enum: ['start', 'stopp', 'gerettet_platzieren'] }, von_beat: { type: 'number', minimum: 0 }, datei: { type: 'string', minLength: 1, description: 'gerettet_platzieren only: the WAV file name of a recovered take (take-<id>-<nr>-gerettet.wav in the aufnahmen folder of the open project)' } } },
    // der Low-Level-Server prüft das Schema nicht (Handler oben): eine unbekannte Aktion wird hier mit 400 abgewiesen, ohne etwas an den Server zu schicken
    lauf: async (p) => (p.aktion === 'gerettet_platzieren'
      ? (typeof p.datei !== 'string' || p.datei === '' ? { code: 400, j: { fehler: 'datei_fehlt', text: 'gerettet_platzieren needs datei, the WAV file name of a recovered take' } } : http('POST', '/proj/gerettet_platzieren', { datei: p.datei }))
      : p.aktion !== 'start' && p.aktion !== 'stopp' ? { code: 400, j: { fehler: 'aktion_unbekannt', text: 'aktion must be start, stopp or gerettet_platzieren' } } : http('POST', '/proj/aufnahme', p.aktion === 'start' ? { aktion: 'start', ...(p.von_beat !== undefined ? { von_beat: p.von_beat } : {}) } : { aktion: 'stopp' })) },
  // Baukasten S15: bounce of a bk instrument stream into an audio track of the open project, composed of existing page routes only
  { name: 'proj_strom_aufnehmen', description: langText('proj_strom_aufnehmen', 'Record a Baukasten instrument into the open project in one call (a stream bounce). Puts the instrument graph on stream 2 (erz/2) or 3 (erz/3), plays the Strudel pattern on that stream, records the stream after the graph into an audio track for the given number of bars (real time) and stores where the take came from on its clip (entstehung: graph, the graph knob values (up to 64), the Strudel code, the project tempo).',
      'Record a Baukasten instrument into the open project in one call (a stream bounce). Puts the instrument graph on stream 2 (erz/2) or 3 (erz/3), plays the Strudel pattern on that stream, records the stream after the graph into an audio track for the given number of bars (real time) and stores where the take came from on its clip (entstehung: graph, the graph knob values (up to 64), the Strudel code, the project tempo). All checks are reads and come first, so a refusal changes nothing: ki_gestoppt (Stop Cypher), auto_aus (AUTO of that stream is off), kein_projekt, unbekannt (no such graph), falsche_art (the graph is an effect, or the track is an instrument track), aufnahme_laeuft (a recording is running), andere_scharf (other tracks are armed: they would be recorded too and get their clips replaced; disarm them with proj_aendern spur_aendern arm false), spur_belegt (the track already has clips in the recorded range: the recording would replace them; use a free range via von_beat or another track), plus argument errors strom, takte, graph, code, code_zu_lang (above 20000 characters), spur, von_beat. Then it loads the graph (a stream whose erzeuger runs in kit mode refuses with kein_midi_strom: run instrumente first), sends the pattern, finds the track by id or exact name (spur, created as an audio track when missing), arms it on erz/<strom>, waits for the next bar so the pattern is playing, reads the knob values, records takte bars from von_beat (default 0), stops and disarms the track again (also on every failure path after the arm; a disarm that fails is answered as warnung, or detail.disarm_fehler in a tool error). The wait for the next bar keeps a margin of half a beat (a new pattern starts at the first bar line after about 0.5 beat), so the take opens on the new pattern. The stop is sent even when the wait fails. Knob values are what the page server knows (lage regler erz/<strom>/bk/<k>; a knob never moved reads 0.5); the kern is not asked. The graph and the pattern STAY on the stream afterwards (remove them with graph and strudel if they should not keep playing). Notes of MIDI clips on a Baukasten instrument track (geraet bk) already sound through their graph in the core, in playback and in proj_export, with no freeze and no stream bounce; use this bounce only when you want the take as an audio clip (a stream recording with its knob values stored as entstehung). Effect graphs (fx-*) are for the DJ side and are refused. Answers {spur_id, clip_id, take {frames, luecken, status, datei}, entstehung, spur_neu, graph_quittung}. A tool error after the first write carries detail.getan (what was already done: graph, strudel, spur_neu, arm, aufnahme).'),
    inputSchema: { type: 'object', required: ['spur', 'strom', 'graph', 'code', 'takte'], properties: {
      spur: { type: 'string', minLength: 1, maxLength: 80, description: 'audio track id (e.g. s3) or its exact name; a name that does not exist is created as an audio track' },
      strom: { type: 'integer', enum: [2, 3], description: '2 = bass stream (erz/2), 3 = melody stream (erz/3)' },
      graph: { type: 'string', description: 'instrument graph name from graphen' },
      code: { type: 'string', minLength: 1, maxLength: 20000, description: 'Strudel pattern for that stream (note(...) values; kit sounds are not used with a graph)' },
      takte: { type: 'integer', minimum: 1, maximum: 64, description: 'bars to record (real time)' },
      von_beat: zahl('project beat where the take starts (default 0)', { minimum: 0 }) } },
    lauf: (p) => stromAufnehmen(p) },
];

// A2 (wave 22): these tools forward only the fields they list, so an unknown field (proj_transport von_beat) used to vanish and the call ran with its defaults.
// A closed schema is enforced by the hand (unbekanntesFeld): argument_ungueltig naming the field and the nearest right one.
for (const w of WERKZEUGE_PROJ) {
  if (['proj_transport', 'proj_oeffnen', 'proj_freeze', 'proj_umbenennen', 'proj_version_sichern', 'proj_version_zurueck', 'proj_export', 'proj_export_spuren', 'proj_export_midi',
    'proj_lautheit', 'proj_zusammenfuehren', 'proj_aendern', 'proj_undo', 'proj_redo', 'proj_liste', 'proj_verlauf', 'proj_versionen', 'proj_kits', 'proj_befehl'].includes(w.name)) {
    (w.inputSchema as Json).additionalProperties = false;
  }
}

// Baukasten S15: proj_strom_aufnehmen. All reads first (a refusal changes nothing), then graph, pattern, track, arm, a bar wait, the recording
// and its stop (always sent once the recording started), the clip lookup (the stopp answer has no clip id: the take file name finds it) and the
// provenance on the clip. A tool error after the first write carries detail.getan.
export const STROM_POLL_MS = (): number => { const v = Number(process.env.DJK_HAND_STROM_POLL_MS); return Number.isFinite(v) && v > 0 ? v : 100; };
export const GRAPH_NAME = /^[a-z0-9_-]{1,32}$/;
export const CODE_MAX = 20000;
export interface SpurSicht { id: string; nr: number; name: string; art: string; clips?: { id: string; start_beat: number; laenge_beats: number; quelle?: { pfad_hinweis?: string } }[];
  aufnahme?: { scharf?: boolean; eingang?: { name?: string } | null } }

export async function stromAufnehmen(p: Json): Promise<{ code: number; j: Json }> {
  const bad = (f: string, t: string) => fehlerAntwort(400, f, t);
  const strom = p.strom, takte = p.takte, graph = p.graph, code = p.code, spurArg = p.spur, vonBeat = p.von_beat === undefined ? 0 : p.von_beat;
  if (typeof strom !== 'number' || !STUDIO_INSTRUMENT_STREAMS.includes(strom)) return bad('strom', 'strom must be 2 (bass, erz/2) or 3 (melody, erz/3)');
  if (typeof takte !== 'number' || !Number.isInteger(takte) || takte < 1 || takte > 64) return bad('takte', 'takte must be a whole number 1..64');
  if (typeof graph !== 'string' || !GRAPH_NAME.test(graph)) return bad('graph', 'graph must be a graph name (a-z 0-9 _ -, 1..32), see graphen');
  if (typeof code !== 'string' || code.length < 1) return bad('code', 'code must be a non-empty Strudel pattern');
  if (code.length > CODE_MAX) return bad('code_zu_lang', `code has ${code.length} characters, at most ${CODE_MAX}`);
  if (typeof spurArg !== 'string' || spurArg.length < 1 || spurArg.length > 80) return bad('spur', 'spur must be an audio track id or name (1..80 characters)');
  if (typeof vonBeat !== 'number' || !Number.isFinite(vonBeat) || vonBeat < 0) return bad('von_beat', 'von_beat must be a number >= 0');
  const kanal = `erz/${strom}`, eingang = { art: 'intern', name: kanal };

  // 1. reads, no write
  const lage = await http('GET', '/lage');
  if (lage.code >= 400) return lage;
  const l = lage.j as { ki?: { gestoppt?: boolean }; studio?: { stroeme?: { autonom?: boolean }[] } };
  if (l.ki?.gestoppt) return fehlerAntwort(409, 'ki_gestoppt', 'Stop Cypher is set');
  if (l.studio?.stroeme?.[strom - 1]?.autonom === false) return fehlerAntwort(409, 'auto_aus', autoAusText(strom));
  const n = proTaktVon(lage.j);   // beats per bar of the project meter (n/4): bars of the take, the bar line the pattern starts at
  const akt = await http('GET', '/proj/aktuell?noten=zahl');
  if (akt.code >= 400) return akt;
  const projekt0 = (akt.j as { projekt?: { spuren?: SpurSicht[] } | null }).projekt;
  if (!projekt0) return fehlerAntwort(409, 'kein_projekt', 'open or create a project first (proj_oeffnen, proj_neu)');
  const gr = await http('GET', '/graphen');
  if (gr.code >= 400) return gr;
  const g = ((gr.j as { graphen?: { name: string; art: string }[] }).graphen ?? []).find((x) => x.name === graph);
  if (!g) return fehlerAntwort(404, 'unbekannt', `no graph named ${graph}: see graphen`);
  if (g.art !== 'instrument') return fehlerAntwort(400, 'falsche_art', `${graph} is an ${g.art} graph: only instrument graphs go on a stream`);
  const auf = await http('GET', '/proj/aufnahme');
  if (auf.code >= 400) return auf;
  if ((auf.j as { lauf?: unknown }).lauf) return fehlerAntwort(409, 'aufnahme_laeuft', 'a recording is already running');
  const spuren0 = projekt0.spuren ?? [];
  const vorhanden = spuren0.find((s) => s.id === spurArg) ?? spuren0.find((s) => s.name === spurArg);
  if (vorhanden && vorhanden.art !== 'audio') return fehlerAntwort(400, 'falsche_art', `track ${vorhanden.id} (${vorhanden.name}) is an instrument track: a take needs an audio track`);
  const andere = spuren0.filter((s) => s !== vorhanden && s.art === 'audio' && s.aufnahme?.scharf);
  if (andere.length) {
    return fehlerAntwort(409, 'andere_scharf', `other tracks are armed (${andere.map((s) => s.id).join(', ')}): they would be recorded too and get their clips replaced; `
      + 'disarm them with proj_aendern spur_aendern arm false');
  }
  const belegt = (vorhanden?.clips ?? []).filter((k) => k.start_beat < vonBeat + n * takte + 1 && k.start_beat + k.laenge_beats > vonBeat);
  if (belegt.length) {
    return fehlerAntwort(409, 'spur_belegt', `track ${vorhanden!.id} has clips in the recorded range (${belegt.map((k) => k.id).join(', ')}): the recording would replace them; `
      + 'choose another von_beat or another track');
  }

  // 2. writes
  const getan: string[] = [];
  const fehler = (r: { code: number; j: Json }, fallback: string, extra: Json = {}): { code: number; j: Json } => ({ code: r.code >= 400 ? r.code : 409,
    j: { fehler: r.j.fehler ?? fallback, text: r.j.text, quittung: r.j.quittung ?? undefined, detail: { getan: [...getan], ...(r.j.detail === undefined ? {} : { server: r.j.detail }), ...extra } } });
  const gq = await http('POST', '/graph', { kanal, name: graph });
  const q = gq.j.quittung as { status: number; grund: string } | null | undefined;
  if (gq.code >= 400) return fehler(gq, 'graph_abgelehnt');
  if (!q || ![2, 3, 5].includes(q.status)) {
    return fehler({ code: 409, j: { fehler: q ? (q.grund || 'graph_nicht_bestaetigt') : 'keine_quittung', text: q ? `the kern did not accept the graph (status ${q.status})` : 'the kern did not answer the graph load in time (check graphen geladen)', quittung: q ?? null } }, 'graph_abgelehnt');
  }
  getan.push('graph');
  const sr = await http('POST', '/strudel', { strom, text: code });
  if (sr.code >= 400) return fehler(sr, 'strudel_abgelehnt');
  getan.push('strudel');
  let spurNeu = false;
  let spurId = vorhanden?.id;
  if (!vorhanden) {
    const neu = await mitRev({}, '/proj/aendern', { label: `Track ${spurArg}`, befehle: [{ befehl: 'spur_neu', art: 'audio', name: spurArg }] });
    if (neu.code >= 400) return fehler(neu, 'spur_neu_abgelehnt');
    getan.push('spur_neu');
    spurNeu = true;
    const a2 = await http('GET', '/proj/aktuell?noten=zahl');
    const kandidaten = (((a2.j as { projekt?: { spuren?: SpurSicht[] } }).projekt?.spuren) ?? []).filter((s) => s.name === spurArg && s.art === 'audio');
    spurId = kandidaten.sort((x, y) => y.nr - x.nr)[0]?.id;
    if (!spurId) return fehler({ code: 409, j: { fehler: 'spur_nicht_gefunden', text: 'the new track is not in the project' } }, 'spur_nicht_gefunden');
  }
  const schon = vorhanden?.aufnahme?.scharf && vorhanden.aufnahme.eingang?.name === kanal;
  if (!schon) {
    const arm = await mitRev({}, '/proj/aendern', { label: `Arm ${spurArg}`, befehle: [{ befehl: 'spur_aendern', spur_id: spurId, arm: true, eingang }] });
    if (arm.code >= 400) return fehler(arm, 'arm_abgelehnt');
  }
  getan.push('arm');

  // 3 to 5 run inside aufnehmen(); whatever happens there (answer, error, throw), the track is disarmed afterwards
  const aufnehmen = async (): Promise<{ code: number; j: Json }> => {
    // 3. the pattern plays from the next bar: wait until that bar has begun, then read the knob values
    const poll = STROM_POLL_MS();
    const beatLesen = async (): Promise<{ beat: number; bpm: number; regler: Record<string, number> }> => {
      const r = await http('GET', '/lage');
      const j = r.j as { uhr?: { beat?: number; bpm?: number }; regler?: Record<string, number> };
      if (r.code >= 400 || typeof j.uhr?.beat !== 'number') throw new Error(`lage answered ${r.code}${r.j.fehler ? ` (${String(r.j.fehler)})` : ''}`);
      return { beat: j.uhr.beat, bpm: typeof j.uhr.bpm === 'number' ? j.uhr.bpm : 128, regler: j.regler ?? {} };
    };
    const bisBeat = async (ziel: number, grenzeMs: number): Promise<void> => {
      const t0 = Date.now();
      for (;;) {
        if ((await beatLesen()).beat >= ziel) return;
        if (Date.now() - t0 > grenzeMs) throw new Error(`the master clock did not reach beat ${ziel} within ${Math.round(grenzeMs / 1000)} s`);
        await new Promise((r) => setTimeout(r, poll));
      }
    };
    let bpm0: number, regler: number[];
    try {
      const b0 = await beatLesen();
      // the erzeuger starts a new pattern at the first bar line after (now + 0.25 beat WECHSEL_ABSTAND + up to about 0.21 beat file poll): wait for the bar after b0 + 0.5
      await bisBeat(Math.ceil((b0.beat + 0.5) / n) * n + 0.5, 4 * n * 60_000 / b0.bpm + 10_000);
      const r = await beatLesen();
      bpm0 = r.bpm;
      // knobs 1..64; trailing 0.5 are cut down to 8 numbers (a record of what was played, nothing reads it back as knob values)
      regler = Array.from({ length: 64 }, (_, i) => { const v = r.regler[`${kanal}/bk/${i + 1}`]; return typeof v === 'number' ? v : 0.5; });
      while (regler.length > 8 && regler[regler.length - 1] === 0.5) regler.pop();
    } catch (e) {
      return fehler({ code: 409, j: { fehler: 'uhr_nicht_lesbar', text: (e as Error).message } }, 'uhr_nicht_lesbar');
    }

    // 4. record; the stopp goes out even when the wait fails
    let start: { code: number; j: Json };
    try { start = await http('POST', '/proj/aufnahme', { aktion: 'start', von_beat: vonBeat }); }
    catch (e) { await http('POST', '/proj/aufnahme', { aktion: 'stopp' }).catch(() => undefined); throw e; }
    if (start.code >= 400) return fehler(start, 'aufnahme_abgelehnt');
    getan.push('aufnahme');
    let warteFehler: string | null = null;
    try {
      const s0 = await beatLesen();
      await bisBeat(s0.beat + n * takte, takte * n * 60_000 / bpm0 + 10_000);
    } catch (e) { warteFehler = (e as Error).message; }
    const stopp = await http('POST', '/proj/aufnahme', { aktion: 'stopp' });
    if (stopp.code >= 400) return fehler(stopp, 'stopp_abgelehnt', warteFehler ? { warte_fehler: warteFehler } : {});
    if (warteFehler) {
      return fehler({ code: 409, j: { fehler: 'warten_gescheitert', text: `the wait on the master clock failed (${warteFehler}); the recording was stopped, the take (if any) is on the track` } }, 'warten_gescheitert',
        { stopp: stopp.j });
    }
    const take = ((stopp.j as { takes?: Record<string, unknown>[] }).takes ?? []).find((x) => x.spur_id === spurId);
    if (!take) return fehler({ code: 409, j: { fehler: 'kein_take', text: 'the stop answer has no take for this track' } }, 'kein_take', { stopp: stopp.j });
    if (take.fehler) return fehler({ code: 409, j: { fehler: take.fehler, text: take.text } }, String(take.fehler), { take });

    // 5. the clip, found by its file; then the provenance
    const a3 = await http('GET', '/proj/aktuell?noten=zahl');
    const p3 = (a3.j as { projekt?: { tempo_bpm?: number; spuren?: SpurSicht[] } }).projekt;
    const clip = p3?.spuren?.find((s) => s.id === spurId)?.clips?.find((k) => k.quelle?.pfad_hinweis === take.datei);
    if (!clip) return fehler({ code: 409, j: { fehler: 'clip_nicht_gefunden', text: 'the take was saved but its clip is not on the track (the project changed meanwhile?)' } }, 'clip_nicht_gefunden', { take });
    const entstehung = { art: 'strom', strom, graph, regler, code, bpm: p3?.tempo_bpm ?? bpm0 };
    const ca = await mitRev({}, '/proj/aendern', { label: `Provenance ${clip.id}`, befehle: [{ befehl: 'clip_aendern', clip_id: clip.id, entstehung }] });
    if (ca.code >= 400) return fehler(ca, 'entstehung_abgelehnt', { take, clip_id: clip.id });
    return { code: 200, j: { spur_id: spurId, clip_id: clip.id, take: { frames: take.frames, luecken: take.luecken, status: take.status, datei: take.datei },
      entstehung, spur_neu: spurNeu, graph_quittung: q } };
  };
  let ergebnis: { code: number; j: Json } | undefined;
  let geworfen: { e: unknown } | undefined;
  try { ergebnis = await aufnehmen(); } catch (e) { geworfen = { e }; }
  // 6. disarm (the tool leaves no track armed: the next call on another track would be refused andere_scharf, a hand recording would record this one too)
  const dis = await mitRev({}, '/proj/aendern', { label: `Disarm ${spurArg}`, befehle: [{ befehl: 'spur_aendern', spur_id: spurId, arm: false }] })
    .catch((e: Error) => ({ code: 599, j: { fehler: 'disarm_fehlgeschlagen', text: e.message } as Json }));
  const disarmOk = dis.code < 400;
  if (geworfen) throw geworfen.e;
  const res = ergebnis!;
  const d = res.j.detail as { getan?: string[]; disarm_fehler?: unknown } | undefined;
  if (res.code >= 400) {
    if (d?.getan && disarmOk) d.getan.push('disarm');
    if (d && !disarmOk) d.disarm_fehler = { fehler: dis.j.fehler, text: dis.j.text };
  } else if (!disarmOk) {
    res.j.warnung = `the track ${spurId} is still armed (disarm failed: ${String(dis.j.fehler ?? dis.code)}): disarm it with proj_aendern spur_aendern arm false`;
  }
  return res;
}

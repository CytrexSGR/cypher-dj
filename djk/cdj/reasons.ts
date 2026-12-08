// Reason codes of the CDJ export (spec 6), lower-case snake case, each with an English text. Every code used under djk/cdj/ and
// djk/ui/areas/cdj/ needs an entry here: tests/reasons.test.mjs pulls the codes out of the sources and demands a non-empty English text.

export const GRUND_TEXT: Readonly<Record<string, string>> = {
  // sticks
  kein_stick: 'no stick with that id or name is present',
  stick_fremd: 'the stick was written by rekordbox or another tool; it is shown read-only and never modified',
  stick_unbenannt: 'the stick has no name yet; name it before assigning',
  stick_name_vergeben: 'another known stick has that name',
  stick_name_unzulaessig: 'the stick name is empty, longer than 64 characters or holds control characters',
  stick_nur_lesen: 'the stick or its file system is mounted read-only',
  stick_dateisystem: 'the file system is not on the supported list (FAT32, FAT16, HFS+) or could not be read',
  stick_unlesbar: 'the stick database is damaged or not of a form this reader knows; it was left untouched',
  stick_voll: 'the plan needs more space than the stick has',
  stick_weg: 'the stick disappeared during a run; finished tracks are kept, the previous database is intact, repeat the run',
  // registry and assignments
  zuordnung_veraltet: 'the assignment changed meanwhile; reload and repeat',
  zuordnung_ungueltig: 'the assignment is not valid: sets, playlists and tracks are lists of text, the options are known switches',
  register_unlesbar: 'the registry file is damaged or has an unknown version; it was left untouched',
  // plan and run
  plan_veraltet: 'assignments or sources changed since the plan; plan again',
  plan_fehlt: 'export needs a plan id',
  export_laeuft: 'a run is active on this stick or another run is active',
  musik_laeuft: 'a deck plays or the arrangement runs; heavy work waits unless allowed',
  ki_gestoppt: 'Stop Cypher is set',
  unterbrochen_musik: 'the run was stopped because music started; repeat later, finished tracks are kept',
  // tracks
  material_mehrdeutig: 'the material id matches two catalog entries; the posting is skipped',
  track_ohne_datei: 'the audio file is missing or its sha differs from the catalog',
  format_nicht_unterstuetzt: 'the file type or its parameters (rate, bit depth, header form) are not read by the target players',
  datei_zu_gross: 'the file is too large for the stick file system (4 GiB or more on FAT32, 2 GiB on FAT16)',
  welle_fehlt: 'warning: the waveform could not be computed; the track is exported without waveform sections',
  kein_raster: 'the track has no beat grid (skipped or exported without, per option)',
  zeitbasis_ungeprueft: 'informational: the time-base constant was not measured for this file type',
  cue_datei_veraltet: 'warning: the cue file no longer matches the audio file (size or content changed) and was ignored',
  cue_ohne_musikwurzel: 'informational: the track lies outside the cue tool music root, so it has no cue file',
  deck_cues_naeherung: 'warning: hot cues come from the deck store through the tempo map; check their positions at the player',
  tempo_fehlt: 'warning: the track has no tempo map (two entries needed), so its deck hot cues were not exported',
  cover_unlesbar: 'cover could not be decoded; the track is exported without art',
  // names, paths and sizes
  name_unzulaessig: 'a path component cannot be made valid for the file system after cleaning',
  pfad_zu_lang: 'the path on the stick would exceed the limit',
  zu_viele_tracks: 'above the known tested size of a library the player handles',
  // database and target
  pdb_pruefung: 'the written database failed its own re-read check; nothing was moved into place',
  ziel_belegt: 'the folder target already holds a non-empty tree that is not ours',
  // the page and hand area (plan task 22)
  anfrage_ungueltig: 'the request body is not a JSON object of the expected form',
  bestaetigung_fehlt: 'this removes tracks from the stick; repeat the request with the confirmation flag set',
  bericht_fehlt: 'no report is stored for that run id',
  plan_misslungen: 'the plan unit ended without a plan; the detail names the reason',
  lauf_misslungen: 'the run unit ended without a report; the unit log has the reason',
  intern: 'internal error of the page server; the detail names the cause',
};

export class CdjFehler extends Error {
  code: string;
  detail?: string;
  constructor(code: string, detail?: string) {
    super(textVon(code));
    this.name = 'CdjFehler';
    this.code = code;
    if (detail !== undefined) this.detail = detail;
  }
}

/** The English text of a reason code; a code without an entry gets a generic text that names it. */
export function textVon(code: string): string {
  return GRUND_TEXT[code] ?? `export refused (${code})`;
}

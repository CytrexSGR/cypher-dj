// The neutral model of the CDJ export (spec 4.6): the source adapter fills it, the PDB and ANLZ writers only read it.
// Times are already in the player's time base, tempo is an integer of BPM x 100, durations are whole seconds (spec 4.1).

export type Dateityp = 'mp3' | 'm4a' | 'flac' | 'wav' | 'aiff';

export interface CueSatz {
  art: 'hot' | 'memory';
  slot: number;                                    // hot 1..8, memory 0
  ms: number;
  loop_ms: number | null;                          // loop LENGTH in ms (loop end = ms + loop_ms), null = no loop
  farbe_rgb: [number, number, number] | null;
  farbe_id: number;
  name: string;
}

export interface Beat {
  ms: number;
  nr: 1 | 2 | 3 | 4;
  tempo_x100: number;
}

export interface TrackSatz {
  sha: string;
  id: number;                                      // 1-based, assigned by the plan (stable via the manifest)
  artwork_id: number;                              // 1-based, assigned by the plan
  titel: string;
  kuenstler: string | null;
  album: string | null;
  genre: string | null;
  label: string | null;
  remixer: string | null;
  mix_name: string | null;
  jahr: number | null;
  kommentar: string | null;
  bpm_x100: number | null;
  tonart: string | null;                           // Camelot as in the catalog, e.g. '8A'
  dauer_s: number;
  rate_hz: number;
  bits: number | null;
  bitrate_kbps: number | null;
  groesse: number;
  dateityp: Dateityp;
  quelle_pfad: string;                             // absolute, never written to a stick
  stick_pfad: string;                              // '/Contents/<Artist>/<Album>/<Title>.<ext>'
  anlz_ordner: string;                             // '/PIONEER/USBANLZ/P01E/0002C3D4'
  raster: Beat[] | null;                           // already in the player's time base
  zeitbasis_geprueft: boolean;
  cues: CueSatz[];
  welle: {
    werte: Float32Array;                           // peak per band, low,mid,high interleaved, 0..1
    rms: Float32Array;                             // same layout, RMS
    rahmen: number;                                // frames at 100 per second
  } | null;
  cover: { klein: Buffer; gross: Buffer } | null;
  hinweise: string[];                              // reason codes that are warnings (welle_fehlt, zeitbasis_ungeprueft, cover_unlesbar)
}

export interface ListenKnoten {
  id: number;
  name: string;
  eltern: number;                                  // 0 = root
  ordner: boolean;
  sort: number;
  tracks: number[];                                // TrackSatz.id in order
}

export type ListenBaum = ListenKnoten[];

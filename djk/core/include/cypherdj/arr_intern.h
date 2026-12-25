// W2-K1: the value types the Arrangement keeps in its private members (out of arrangement.h, pure move: they were nested structs, the class names them
// with `using Stimme = ArrStimme;` and so on). Part of arrangement.h, which includes it after its size constants (ARR_NAHT, ARR_EIN): include arrangement.h,
// not this file.
#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>

#include "cypherdj/arr_auto.h"
#include "cypherdj/arr_types.h"
#include "cypherdj/arr_playback.h"
#include "cypherdj/midi_stufe.h"

namespace cdj {

// S1b K5: the gain envelope of a launcher voice on the re-pitch paths (plain and fallback) is read per sample on the cell position. At a discontinuity (the loop wrap of a
// sawtooth, a step form) the factor glides linearly over ARR_NAHT samples from the factor played before it, as the keylock passes do by cross-fading. The state lives in the
// voice, so a discontinuity on a block boundary is seen too. Without a discontinuity the factor passes unchanged (bit-equal).
struct ZellGainGlatt {
  float vor = -1.0f;   // the envelope factor of the last sample read (-1: none yet)
  float aus = 1.0f;    // the factor played at the last sample
  float alt = 1.0f;    // the factor played just before the last discontinuity
  int64_t ab = -1;     // the sample of the last discontinuity, -1: none
  float an(float lin, int64_t t) {
    if (vor >= 0.0f && std::fabs(lin - vor) > 0.02f * std::max(lin, vor)) {
      alt = aus;
      ab = t;
    }
    vor = lin;
    float g = lin;
    if (ab >= 0 && t - ab < ARR_NAHT) g = alt + (lin - alt) * static_cast<float>(t - ab) / static_cast<float>(ARR_NAHT);
    aus = g;
    return g;
  }
};

struct ArrStimme {
  bool aktiv = false;
  int spur = 0;
  uint64_t clip_id = 0;
  const ArrClip* clip = nullptr;   // nullptr: Ausklang aus eigener Kopie
  int64_t clip_s0 = 0;             // (bei Einstieg vergangenes) Kern-Sample des Clip-Anfangs
  int64_t ende = 0;                // Kern-Sample des Clip-Endes
  int64_t ein_n = 0, aus_n = 0;    // Ein- und Ausblende des Clips in Samples
  int64_t ramp_ein_ab = -1;        // Kurz-Einblende ab diesem Sample, −1: keine
  int64_t ab_aus = -1;             // Kurzblende (Stopp) beginnt hier, ARR_NAHT lang, −1: keine
  double p_off = 0.0;              // Paket 1.13: start_beat_ − ursprung_ beim Start dieser Stimme (ein Neustart ändert beides, die Ausblende behält ihre Abbildung)
  // Paket 1.13 Slice 2 (Warp-Werk): die Stimme liest ihren Ring, nicht das Audio. Nach dem Start liest sie den Clip nie wieder (der Schnappschuss
  // darf gehen): Gain und Abbildung stehen hier.
  int werk = -1;                   // Platz im Warp-Werk, −1: keiner
  int64_t werk_ab = 0;             // erstes Sample, das das Werk für diese Stimme liefert (s_h)
  float gain = 1.0f;               // Clip-Gain
  int ramp_n = ARR_EIN;            // Länge der Einblende ab ramp_ein_ab (Werk-Stimmen, und seit Nachbesserung 6 auch RE-PITCH-Stimmen: stimme_starten setzt sie)
  double beat_versatz = 0.0;       // Clip-Beat b(m) = karte.beat_at(m) + beat_versatz (für ein Neuansetzen mit anderer Karte)
  bool naechste = false;           // vorab für den Durchlauf nach der Naht angesetzt
  bool tausch_bruecke = false;     // Nachbesserung 4: gelöst von einem Tausch (der alte Inhalt gilt nicht mehr), sonst von einer neuen Karte (nur das Raster ist alt)
  float gain_alt = 1.0f;           // Nachbesserung 4 (R3): ein Tausch, der nur den Gain ändert, bindet neu; der Gain gleitet ab gain_ab über ARR_NAHT von gain_alt auf gain
  int64_t gain_ab = -1;
  bool luecke = false;             // der Ring war zuletzt zu leer (Stille mit Blende), die nächste Strecke blendet ein
  bool gelesen = false;            // hat schon Audio aus dem Ring bekommen (warp_spaet gegen warp_unterlauf)
  int fade_ein = 0;                // noch zu blendende Samples nach einer Lücke
  bool nachfolgerin = false;       // Nachbesserung 5: von werk_decken als Nachfolgerin einer Brücke angesetzt; solange sie stumm ist, kann ein längerer Einsatz sie bei vollem Pool verdrängen (ihre Brücke holt nach)
  bool spaet_deckung = false;      // Nachbesserung 5: der Ring war zum Einsatz leer (spät): der Clip klingt als RE-PITCH aus dem Clip, bis der Ring liefert, dann Überblendung über ARR_NAHT
  // 1.12 slice 5 (D8): the gain envelope of the clip the voice plays (plain path). hk is a cursor on ArrClip::hk of v.clip and is rebound at every swap (never left on
  // the table of a snapshot that may go); hk_db/hk_lin are the held dB value and its linear gain (pow only when the value moved by more than AUTO_HALT_DB);
  // a swap that changes only the table glides over ARR_NAHT from hk_alt (the factor played at the swap) starting at hk_ab (-1: no glide).
  AutoLane hk;
  float hk_db = 1e9f, hk_lin = 1.0f, hk_alt = 1.0f;   // hk_db 1e9: nothing held yet, the first sample takes the exact value
  int64_t hk_ab = -1;
  bool hk_fest = false;   // 1.12 slice 5 (U8b): a bridge of the werk (v.clip == nullptr) holds the factor hk_lin it had when it was released (its table lives in a snapshot that may go)
  int ak_n = 0, ak_pos = 0;        // Ausklang
  float ak[2 * ARR_NAHT] = {};
};

struct ArrMonQuelle {
  const float* l = nullptr;
  const float* r = nullptr;
  int8_t modus = 0;
  int8_t monitor = 1;
  bool aufnahme = false;
  bool klingt = false;   // decided by monitor_planen for this block: the source is added by mischen()
};

struct ArrOffen {
  uint64_t id;
  int spur;
  uint8_t ton;
  int64_t an, aus;                 // Ziel-Samples
  double ende_beat;                // Projekt-Beat des Endes (Vergleich beim Tausch)
  ArrSenke* senke;
  double aus_uhr;                  // core beat of the off without the role offset: a new tempo map moves `aus` with it
  int64_t versatz;                 // role offset the note left with, samples
};

struct ArrLStimme {
  bool aktiv = false;
  bool aktuell = false;     // the voice the track state refers to (not a fading tail)
  int spur = 0;             // track index at launch time
  ArrZelle z;
  double anker = 0.0;       // core beat of sample t0 (phase origin)
  double versatz = 0.0;     // position inside the cell at the anchor, beats
  int64_t t0 = 0;           // un-clamped effect sample (one-shot frame 0)
  int64_t start = 0;        // first sounding sample
  int64_t ein_n = 0;        // 0: hard onset, else fade-in length from start
  int64_t aus_ab = -1;      // fade-out start (ARR_NAHT long), -1: none
  // K3 (keylock): a loop cell with the warp works plays one werk voice per pass (LPass). The pass numbers count from the first pass, which starts at
  // q0 = core beat of the anchor - versatz; pass p starts at the core beat q0 + p * beats. ps indexes lp_ (-1: free).
  bool kl = false;
  bool vorab = false;       // prepared for a pending launch, not yet in effect (never played)
  double q0 = 0.0;
  int64_t nr_next = 0;      // the next pass number to set up
  int ps[ARR_LAUNCH_PAESSE_JE] = {-1, -1, -1, -1};
  // Passes without a pass slot or werk slot (pool full): they play as re-pitch from the cell, one range [fb_von, fb_ende) of consecutive passes. The joins
  // with keylock passes cross-fade over ARR_NAHT: fb_ein_ab fades the range in, fb_aus_ab fades it out (the range then ends at fb_aus_ab + ARR_NAHT).
  int64_t fb_von = -1, fb_ende = -1;          // first sounding sample, end of the last pass (exclusive); fb_ende <= fb_von: none
  int64_t fb_ein_ab = -1, fb_aus_ab = -1;     // -1: none
  int64_t fb_nr0 = 0, fb_nr1 = 0;             // first and last pass number of the range
  ZellGainGlatt gl;                           // S1b K5: the glide of the gain envelope at a discontinuity (re-pitch and fallback reads)
};

struct ArrLPass {
  bool belegt = false;
  int platz = -1;           // the werk slot of this pass (kept after the werk gave it back: werk_stimme_spielen sets Stimme::werk to -1)
  bool warte = false;       // freed, but the werk thread may still read c and w (an order of that werk slot is open): the slot stays taken until launch_ernten sees it closed
  int64_t nr = 0;
  int64_t von = 0, ende = 0;   // first sounding sample and end sample (exclusive) of the pass on the core clock
  ArrStimme s;                 // the werk voice; s.clip points at c
  ArrClip c;                // the copy the werk reads (start_beat 0, laenge_beats = cell beats, 2-marker warp)
  ArrWarp w;
  double wb[2] = {0.0, 0.0}, wf[2] = {0.0, 0.0};
  ZellKarte zk;             // K4: the cell's read map the werk thread copies at the takeover (WarpAnsatz::zell_karte); freed with the pass (warte), like c and w
};

struct ArrLSpur {
  bool belegt = false;
  uint64_t kennung = 0;
  char text[33] = {};
  int zelle = 0;
  bool verwaist = false;
  double ab_beat = 0.0, versatz = 0.0;
  int wartend = -1;         // -1 none, 0 stop, 1..8 start
  double wartend_ab = 0.0, wartend_versatz = 0.0;
  int64_t wartend_id = 0;
  bool wartend_cypher = false;
  int wartend_spur = 0;
  ArrZelle wartend_z;
  int vorab = -1;           // K3: index in v of the voice prepared for the pending start, -1: none
  ArrLStimme v[ARR_LAUNCH_STIMMEN];
};

// Groove machines K2: the pass being played. The three read indices (n, f, l) advance by beat together; an absent f or l reads the n list (src[v] = 0), so the
// distinct lists are those with src[v] == v. `ende` is scratch of the sample being processed.
struct ArrMPass {
  const ArrMzStrom* s = nullptr;
  const ArrMzEreignis* ev[3] = {};
  int n[3] = {};
  int idx[3] = {};
  int ende[3] = {};
  int8_t src[3] = {0, 1, 2};
  double start = 0.0, ende_beat = 0.0, P = 0.0;   // core beats: the pass start, the next pass start (also the beat of an event at beat P), the pass length
};

// Groove machines K2: the launcher state of one machine track (pool ARR_MLAUNCH_SPUREN, separate from the loop deck pool).
struct ArrMSpur {
  bool belegt = false;
  uint64_t kennung = 0;
  char text[33] = {};
  int spur = 0;                  // track index in the snapshot in force
  int spur_neu = -1;             // the index in the snapshot a swap is about to put in force (taken by mlaunch_nach_tausch)
  int8_t maschine = 0;           // DJ place 1..4
  int zelle = 0;                 // playing cell 1..16, 0 none
  ArrMzStrom* strom = nullptr;   // the stream held while playing (ArrMzStrom::halter)
  double anker = 0.0;            // A: core beat of the launch (reported)
  double basis_beat = 0.0;       // core beat at which pass `basis_n` starts; pass n starts at basis_beat + (n - basis_n) * pass_beats
  int64_t basis_n = 0;
  int64_t n = 0;                 // pass number since the launch: 0 einlauf, n >= 1 plays schleife[(n - 1) % K]
  ArrMPass cur;                  // the lists of pass n
  bool verwaist = false;
  uint8_t klingt[128] = {};      // sounding note-ons per pitch
  uint8_t quelle[128] = {};      // list (0 n, 1 f, 2 l) that emitted the sounding note-on of a pitch
  uint64_t unterdr[2] = {};      // pitches whose note-on was not sent (another variant is active, or the event lies before the block): the off of that list is dropped
  float live_w[64] = {};         // K4: the last live base values (geraet_wert_live) of the track, valid where the bit of live_da is set; the kit of a launch voids the parameters it carries, the others stay
  uint64_t live_da = 0;
  float vorab_w[64] = {};        // values sent for the waiting start (geraet_wert_start), valid where the bit of vorab_da is set; they go to the sink after its kit; a new start begins empty
  uint64_t vorab_da = 0;
  bool geraet_neu = false;       // K4 fix round 2: a swap changed the device of the track (parameter numbers differ): the held stream's kit and the live values are void until the next launch
  bool neu_senden = false;       // K4: a swap put a new snapshot in force: kit and live values go to the sink again in the next block
  int wartend = -1;              // -1 none, 0 stop, 1..ARR_MZELLEN start
  double wartend_ab = 0.0;
  int64_t wartend_id = 0;
  bool wartend_cypher = false;
  ArrMzStrom* wartend_strom = nullptr;   // held from the acceptance on
};

struct ArrZellUeber {
  bool da = false;     // the strip reads w (end of block) and zell_buf_ (per sample) instead of the knob
  bool frei = false;   // this block is the release ramp back to the knob; the flag ends at the next block
  float w = 0.0f;      // value at the end of the last block
  int8_t zeile = -1;   // the row of zell_buf_ holding the ramp of this block
};

struct ArrSendPlan {
  float a0 = 0.0f, b0 = 0.0f, a1 = 0.0f, b1 = 0.0f;   // linear gains at the start and end of the two ramp parts
  int ts = 0;                                          // first sample of the second part (the loop seam), m: none
  bool da = false;                                     // the lane (or its ramp back to the knob) rules this send in this block
};

struct ArrBkUeber {
  float wert = 0.0f;
  bool da = false;
  const float* vl = nullptr;   // verlauf(): the course of this block, the last sample is taken (bk_ueber_nehmen)
};

struct ArrWeg {
  ArrSenke* senke;
  int spur;
};

struct ArrLiveTab {
  ArrSenke* senke[ARR_SPUREN][128] = {};
  int64_t an[ARR_SPUREN][128] = {};
};

struct ArrMidiStufen {
  MidiStufe st[ARR_SPUREN];
};

}  // namespace cdj

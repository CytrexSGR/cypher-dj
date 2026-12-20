// Strand 7 task 1.1: the MIDI stage of an instrument track (plan 2026-11-27 strang7-midi, section 3.1). One object per track sits in front of
// ArrSenke::note: the Arrangement queues every note of the track with ein() and calls lauf() once per block; the stage sends its output notes
// to the sink named with the input, in time order. Real-time code: after construction no allocation, no lock, no I/O, no exception.
// Chain (D2, task 3.1): Chord -> Scale -> Arp -> Velocity -> Chance -> Groove. Chord and scale turn one input pitch into a set of output pitches; the arp
// steps over the deduplicated outputs of all held inputs; velocity and chance act per output ON (per arp step; without arp per input ON).
// Groove (plan 2026-12-04 midi-groove-stage) is the last stage: it moves the sample of every output ON (swing warp inside the groove pairs the
// Arrangement hands in, deterministic late Humanise) and keeps each note's length; the moved outputs wait in a fixed output list.
#pragma once

#include <cstdint>

namespace cdj {

class ArrSenke;

constexpr int MIDI_AKKORD_MAX = 6;      // added intervals per chord
constexpr int MIDI_GEHALTEN_MAX = 32;   // held inputs per track (more: counted in verloren, not held)
constexpr int MIDI_EIN_MAX = 64;        // queued input events per track between two runs
constexpr int MIDI_RASTER_MAX = 16;     // grid points handed in per run
constexpr int MIDI_SR = 48000;          // sample rate of the free arp rate (rate_hz)
constexpr int MIDI_GROOVE_PAARE = 8;    // groove pairs handed in per run
constexpr int MIDI_RAUS_MAX = 256;      // pending moved outputs (ONs and OFFs) per stage

enum class ArpMuster : uint8_t { up, down, updown, downup, played, random, chord };

struct ArrMidiParam {
  bool an = false;                                  // false: no stage on this track
  uint8_t akkord_n = 0; int8_t akkord[MIDI_AKKORD_MAX] = {};   // chord: semitones added to every input (the input itself stays)
  uint16_t skala_maske = 0;                         // scale: bit pc (0 = C .. 11 = B) set = in scale; 0 = no scale stage
  bool skala_lane = false;                          // slice 5: take the mask of the playback harmony lane at the event's project beat
  bool arp = false; ArpMuster muster = ArpMuster::up; bool sync = true;
  double rate_beats = 0.25;                         // sync: step length in beats
  double rate_hz = 8.0;                             // free: steps per second
  uint8_t oktaven = 1;                              // 1..4
  float gate = 0.5f;                                // 0.05..1, fraction of the step
  bool vel = false; float vel_kurve = 0.0f; uint8_t vel_zufall = 0; uint8_t vel_fest = 0;   // kurve -1..1, zufall 0..64 steps, fest 0 = keep
  uint8_t chance = 100;                             // 0..100 percent
  uint32_t saat = 0;
  bool groove = false; uint8_t swing = 50;          // groove: active (swing 51..75 or humanise > 0); swing in percent of the pair
  double groove_raster = 0.25;                      // groove: half the pair length in beats (0.25 = 1/16 grid, 0.5 = 1/8)
  uint16_t humanise = 0;                            // groove: largest late move in samples (ms x 48)
  bool rosa = false;                                // groove: the Humanise draws are pink (1/f, rosa_wert) instead of white; the same seed gives the same line live and in the export
  uint8_t humanise_vel = 0;                         // groove: largest velocity move, up or down, in steps (0 = velocity untouched); same kind of draw as the timing
};

// Pink (1/f) draw in [0, 1], mean 0.5: the stateless Voss-McCartney sum. Row j holds one uniform value per 2^j steps (a hash of seed, track, salt, row and cell),
// the rows add up, so the value at step k is a pure function of (saat, spur, salz, k): any start position, loop pass or render gives the same line, and the slow
// rows give the drift over bars that a white draw lacks. `fein` (e.g. the pitch) is mixed into the fastest row only, so notes of one chord share the slow rows.
double rosa_wert(uint32_t saat, int spur, uint64_t salz, uint64_t k, uint64_t fein = 0) noexcept;

bool gleich(const ArrMidiParam& a, const ArrMidiParam& b) noexcept;   // field by field

// grid samples of this run, ascending, nr = step count since transport start. Slice 5 (task 5.2): maske = the harmony lane's mask at the project beat of each
// grid point, maske_frei = the one at the start of the run for free arp steps; both read only when ArrMidiParam::skala_lane is set (0 = use skala_maske)
constexpr int MIDI_RASTER_FREI_MAX = 8;   // lane changes per run that free arp steps follow at their own sample (more: the later ones wait for the next run)

struct MidiRaster {
  int n = 0;
  int64_t s[MIDI_RASTER_MAX];
  uint64_t nr[MIDI_RASTER_MAX];
  uint16_t maske[MIDI_RASTER_MAX] = {};
  uint16_t maske_frei = 0;
  // free arp steps: the lane changes inside the run, ascending: from sample frei_s[i] on the mask is frei_maske[i] (a step at or after it takes it)
  int frei_n = 0;
  int64_t frei_s[MIDI_RASTER_FREI_MAX];
  uint16_t frei_maske[MIDI_RASTER_FREI_MAX] = {};
  uint16_t frei_bei(int64_t t) const noexcept {
    uint16_t m = maske_frei;
    for (int i = 0; i < frei_n && frei_s[i] <= t; ++i) m = frei_maske[i];
    return m;
  }
};

// groove pairs of this run, ascending, covering the run's window: a pair is two grid cells [s0, s1) and [s1, s2); the off-beat s1 swings to sw.
// paar = the pair index on the project beat axis (stable between play and render, keys the Humanise draw). schwingt false: no swing inside this
// pair (cut by the loop end or a stop), Humanise still applies.
struct MidiGroove {
  int n = 0;
  int64_t s0[MIDI_GROOVE_PAARE], s1[MIDI_GROOVE_PAARE], sw[MIDI_GROOVE_PAARE], s2[MIDI_GROOVE_PAARE];
  int64_t paar[MIDI_GROOVE_PAARE];
  bool schwingt[MIDI_GROOVE_PAARE];
};

class MidiStufe {
 public:
  MidiStufe() noexcept;
  void setze_spur(int spur) noexcept;                 // the track number passed to ArrSenke::note
  // queue one input; any order between runs. schluessel: a key stable between play and render (D6), used for chance and random. maske: the scale mask
  // of this input (slice 5: the harmony lane's mask at the input's project beat), 0 = ArrMidiParam::skala_maske.
  // frueh (ON only): samples that a role offset (versatz_ms < 0) clamped this note forward to the transport entry; the groove warp and the Humanise key
  // work on the place the note had BEFORE the clamp (ziel - frueh), so a clamped first hit lands at the entry and not stretched behind it under swing.
  void ein(ArrSenke* se, int64_t ziel, uint8_t ton, uint8_t vel, bool an, uint64_t schluessel, uint16_t maske = 0, int64_t frueh = 0) noexcept;
  // apply queued inputs with ziel < bis and grid points r (all < bis) in time order; send outputs with ziel < bis; keep the rest
  // g: the groove pairs of this run, read only while p.groove is set and only during this call (nullptr: no pair, no swing)
  void lauf(const ArrMidiParam& p, const MidiRaster& r, int64_t bis, const MidiGroove* g = nullptr) noexcept;
  void alle_aus(int64_t s) noexcept;                  // offs for every sounding output at s; forget inputs, queue, pattern position
  void tausch(const ArrMidiParam& neu, int64_t s) noexcept;   // parameters change at s (see midi_stufe.cpp)
  bool ruhig() const noexcept;                        // nothing held, nothing queued, nothing sounding, no moved output pending
  uint64_t ein_noten() const noexcept { return ein_noten_; }   // input ONs taken in
  uint64_t aus_noten() const noexcept { return aus_noten_; }   // output ONs sent
  uint64_t verloren() const noexcept { return verloren_; }     // input ONs dropped (queue or held set full)
  int gehalten() const noexcept { return gn_; }                // distinct held input pitches
  uint64_t verschluckt() const noexcept { return verschluckt_; }   // groove: notes dropped by the same-pitch rule or a full output list

 private:
  struct Ereignis {
    int64_t ziel;
    ArrSenke* se;
    uint64_t schluessel;
    uint64_t folge;   // arrival order, keeps the sort stable
    int64_t frueh;    // samples the entry clamp moved this ON forward (0 = not clamped); see ein()
    uint16_t maske;   // scale mask of this input, 0 = ArrMidiParam::skala_maske (slice 5 hands in the lane's mask here)
    uint8_t ton, vel;
    bool an;
  };
  struct Gehalten {
    ArrSenke* se;      // sink of the latest ON of this pitch
    uint64_t schluessel;
    uint64_t folge;    // press order (first ON of this pitch while not held)
    uint8_t ton, vel;  // vel of the latest ON
    uint8_t zahl;      // ONs of this pitch not yet ended by an OFF
    uint16_t maske;    // scale mask of the latest ON (as Ereignis::maske)
    uint64_t raus[2];  // without arp: the output pitches this input holds (bit per pitch); its OFF ends exactly those
  };
  struct Stufe {       // one entry of the expanded arp list
    uint8_t ton;
    uint8_t quelle;    // index into geh_
  };
  static constexpr int LISTE_MAX = MIDI_GEHALTEN_MAX * 4;
  static constexpr int64_t KEIN = INT64_MIN;          // no pending off / no grid point seen
  static constexpr int64_t AM_NAECHSTEN = INT64_MAX;  // pending off at the next grid point (step length not known yet)

  static constexpr int FORM_MAX = 1 + MIDI_AKKORD_MAX;   // output pitches of one input

  bool arp_an() const noexcept { return p_.an && p_.arp; }
  int forme(uint8_t ton, uint16_t maske, uint8_t* raus) const noexcept;   // chord, then scale: distinct output pitches, the input's first
  uint8_t vel_form(uint8_t vel, uint64_t schluessel) const noexcept;      // velocity stage (identity when p_.vel is off)
  bool faellt_aus(uint64_t schluessel) const noexcept;                    // chance stage: true = this ON is skipped
  void eingang_an(int i, int64_t t) noexcept;                             // pass-through: the outputs of held input i sound from t
  void eingang_aus(int i, int64_t t) noexcept;                            // the outputs input i holds end at t (shared ones when the last ends)
  void rate_folgen(const ArrMidiParam& neu) noexcept;                     // a new sync rate: step length scaled, the old grid point forgotten
  void einreihen(const Ereignis& e) noexcept;
  void anwenden(const Ereignis& e) noexcept;          // one input at its ziel
  bool halte(const Ereignis& e) noexcept;           // false: held set full (counted in verloren)
  bool lasse(uint8_t ton) noexcept;                   // false: pitch was not held
  void schritt(int64_t t, uint64_t nr, int64_t laenge, uint16_t maske) noexcept;   // maske: the lane's mask at this step (read with skala_lane)
  void spiele(int64_t t, int idx_liste, int64_t laenge, uint64_t nr) noexcept;
  void raus_an(ArrSenke* se, int64_t t, uint8_t ton, uint8_t vel, bool live = false) noexcept;   // live: a pass-through output of a live key (never moved)
  void raus_aus(int64_t t, uint8_t ton) noexcept;
  void baue_liste() noexcept;
  int64_t naechstes_aus() const noexcept;             // earliest pending off with a known sample, KEIN if none
  void offene_am_raster(int64_t t) noexcept;          // offs waiting for the next grid point go out at t
  void alle_klingenden_aus(int64_t s) noexcept;
  // groove output list
  struct Raus {
    int64_t ziel;
    ArrSenke* se;
    uint64_t folge;
    uint8_t ton, vel;
    bool an;
  };
  uint64_t groove_schluessel(int64_t t, bool* im_paar) const noexcept;   // the Humanise key of a note at t (pair number and place, else the sample); im_paar: it sits in a handed-in pair
  uint8_t groove_vel(int64_t t, uint8_t ton, uint8_t vel, bool live) const noexcept;   // velocity of an output ON after the groove velocity move
  int64_t versatz(int64_t t, uint8_t ton, bool live) const noexcept;   // moved sample of an ON at logical sample t (swing warp, then Humanise)
  void raus_einreihen(const Raus& e) noexcept;                         // sorted: sample, OFF before ON (not before its own ON), arrival
  void raus_entfernen(int i) noexcept;
  void raus_senden() noexcept;                                         // the first pending output leaves
  void raus_on(ArrSenke* se, int64_t t, int64_t ziel, uint8_t ton, uint8_t vel) noexcept;
  void raus_off(ArrSenke* se, int64_t ziel, uint8_t ton) noexcept;
  void raus_leeren(int64_t s) noexcept;                                // stop or swap at s: pending ONs from s on never leave, the rest ends at s

  ArrMidiParam p_{};
  int spur_ = 0;

  Ereignis q_[MIDI_EIN_MAX];   // sorted by ziel, OFF before ON at the same sample, then arrival
  int qn_ = 0;
  uint64_t folge_ = 0;

  Gehalten geh_[MIDI_GEHALTEN_MAX];   // press order
  int gn_ = 0;

  Stufe liste_[LISTE_MAX];     // expanded held set in pattern order (pattern-independent order: up, played)
  int ln_ = 0;
  bool liste_alt_ = true;

  // output bookkeeping per pitch
  ArrSenke* raus_se_[128];
  int64_t frueh_ = 0;   // frueh of the input ON being applied (pass-through only, 0 otherwise): read by raus_an for the groove place
  int64_t raus_an_t_[128];
  int64_t raus_aus_t_[128];    // pending off: KEIN = none (pass-through, ends with its input), AM_NAECHSTEN, or the sample
  bool klingt_[128];
  uint8_t raus_zahl_[128];     // without arp: held inputs sharing this output (0 = an arp step or a re-sent ON owned by nobody)
  int n_klingt_ = 0;
  int n_am_naechsten_ = 0;

  // arp state
  uint64_t idx_ = 0;           // pattern position of the next step
  int64_t raster_letzt_ = KEIN;   // last grid sample seen
  uint64_t raster_nr_ = 0;     // its step number
  bool raster_benutzt_ = false;   // a step fired for the last grid point
  int64_t schritt_laenge_ = 0;    // samples between two consecutive grid points, 0 = not known
  double laenge_rate_ = 0.0;      // the rate_beats schritt_laenge_ was measured at (or scaled to), 0 = none
  bool sofort_ = false;        // immediate step pending at the current sample (D5)
  int64_t sofort_t_ = 0;
  uint16_t sofort_maske_ = 0;  // slice 5: the mask of the input that started the phrase (the immediate step's mask)
  uint16_t liste_maske_ = 0;   // slice 5: with skala_lane the arp list is formed with the mask of the latest step (0 = skala_maske), not per input
  bool frei_an_ = false;       // free mode: phrase running
  int64_t frei_naechst_ = 0;
  uint64_t frei_nr_ = 0;

  uint64_t ein_noten_ = 0, aus_noten_ = 0, verloren_ = 0, verschluckt_ = 0;

  // groove state: pending moved outputs (a fixed list), per pitch the delay of the ON it sounds with and its latest moved ON sample
  Raus raus_[MIDI_RAUS_MAX];
  int rn_ = 0;
  int raus_ons_ = 0;           // pending ONs in raus_
  uint64_t raus_folge_ = 0;
  int64_t verz_[128];
  int64_t letzt_an_[128];
  const MidiGroove* g_ = nullptr;   // valid during one lauf()
};

}  // namespace cdj

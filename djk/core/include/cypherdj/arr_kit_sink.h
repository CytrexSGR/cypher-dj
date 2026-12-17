// Package 1.9 (E4): a Kit as the sink of an internal instrument track of the arrangement (device "kit", modelled on arr_bk_sink.h).
// The Kit is loaded by the loader thread and arrives inside the snapshot (ArrSpur::kit_ptr, kit_gen); this sink owns none of it. Per track
// slot it keeps an event queue, up to ARR_KIT_STIMMEN voices and a pool of fading voices.
//   Notes: a note on starts the sound klang[ton] of the Kit at its target sample (lead 0, offset inside the block), once, over its window
//   (one-shot); the gain is vel/127. The output of all voices is added to the track input.
//   8E-4d (kit.json schema 2): the voice reads through KitLeser (kit_voice.h): pitch (static semitones plus key-follow of a tasten alias),
//   window, attack and release. A held sound (halten) releases at its note off: note offs are queued only when the Kit has a held sound
//   (Kit::hat_halten), and an off releases the oldest open voice of that note. Choke: a new voice of group g > 0 fades out every voice of
//   the track with group g (the same 5 ms fade as a steal), the same sound retriggered included.
//   Steal: with all ARR_KIT_STIMMEN voices sounding the oldest one ends in a linear 5 ms fade (ARR_KIT_AUSKLANG samples, the shape of
//   Erzeuger::ausklingen) while the new note starts; a fading voice sits in the pool of fading voices, not in a voice slot. All-notes-off
//   (stop of the arrangement) lets every voice of the track end with the same fade.
//   Transport start (RB-338 rule A3): in the block that holds the start sample all voices are cleared, so the output from the start on does
//   not depend on what played before. A short fade (6.28) ends the sound without a step when the start lies in the next block.
//   Rack W2-F (kit.json schema 3, plan 2026-12-16): the static pad values of the sound (KitKlang::param) sound the same here as on stream 1: a voice
//   whose pad carries a chain parameter (everything but room, delay, nudge) runs KitKlangweg (kit_klangweg.h: filters with envelope, drive, pan,
//   gain) after the reader, the reader gets decay, sustain, accelerate and loop (kit_leser_erweitern), and velocity (vel / 127) multiplies at the
//   input of the chain as at the stream (gain x velocity). A pad without such a key reads on the old path, bit for bit. Not here (ADR 024,
//   amendment 2026-12): per-note values (8E-4e, stay deferred), sends (room, delay: the track strip has no send level, only the fx/3 diversion)
//   and nudge (the sequencer places the onset sample exactly).
//   Change of Kit (another Kit, a reloaded kit.json, the track leaves the sink): the old voices are rendered for one more block with a linear
//   fade to 0, then dropped. The block publishes the Kit in use (nutzt): the loader frees a Kit only when no snapshot holds it and the sink
//   does not use it. The slot publishes the Kit it plays (aktiv) and, during the fade block, the Kit it fades out (blende), with release order;
//   nutzt reads both with acquire order (the pattern of ArrBkSenke).
// Real-time: apart from the constructor and destructor no allocation, no lock, no I/O.
#pragma once

#include <atomic>
#include <cstdint>
#include <memory>

#include "cypherdj/arr_arbeit.h"
#include "cypherdj/arr_playback.h"
#include "cypherdj/arrangement.h"
#include "cypherdj/kit.h"
#include "cypherdj/kit_klangweg.h"
#include "cypherdj/kit_voice.h"

namespace cdj {

constexpr int ARR_KIT_WARTE = 256;        // events per track until the next block
constexpr int ARR_KIT_STIMMEN = 16;       // voices per track (spec E4)
constexpr int ARR_KIT_AUSKLANG = 240;     // 5 ms at 48 kHz: the fade of a stolen voice
constexpr int ARR_KIT_AUS_PLAETZE = 32;   // fading voices per track (steals and all-notes-off); a full pool cuts the one nearest its end

class ArrKitSenke final : public ArrSenke, public ArrKitLeser {
 public:
  explicit ArrKitSenke(const Arrangement& arr) : arr_(arr), sp_(std::make_unique<Spur[]>(ARR_SENKEN_PLAETZE)) {}
  ArrKitSenke(const ArrKitSenke&) = delete;
  ArrKitSenke& operator=(const ArrKitSenke&) = delete;

  int64_t vorhalt() const noexcept override { return 0; }
  void note(int spur, int64_t ziel, uint8_t ton, uint8_t vel, bool an) noexcept override;
  void alle_aus(int spur, int64_t ziel) noexcept override;
  void transport_start(int spur, int64_t ziel) noexcept override;
  // keyboard pitch wheel: every sounding voice of the track (and the ones that start later) reads at the rate times 2^(semitones / 12), +-BEND_BEREICH_ST, glided; the factor is back at 1 with an
  // all-off and a transport start. A track whose wheel never moved reads exactly as before.
  void bend_rad(int spur, int64_t ziel, int wert14) noexcept override;
  void transport_abbruch(int spur) noexcept override;   // audit U33: a stop while the start waits cancels it (start and fade state)
  void block(int spur, int64_t s0, int m, float* l, float* r) noexcept override;
  // The same body with the mix buffers of the lane struct (a.kit_l / a.kit_r) instead of the sink's own. A Kit track is a lane unit, and so is every rack that holds
  // a Kit member: the Kit slots (tracks and member slots) are per slot, the buffers and the counters are the only things two units could share.
  void block_bahn(int spur, int64_t s0, int m, float* l, float* r, ArrArbeit& a) noexcept override;
  bool parallel_faehig(int spur) const noexcept override;   // a track or member slot whose device in the snapshot is the Kit
  bool spur_weg(int spur, int64_t s, bool andere_spur) noexcept override;   // true: this track still has voices to fade out

  // ArrKitLeser: does the callback still use this Kit (play it or fade it)? Called from the loader thread.
  bool nutzt(const Kit* k) const noexcept override;

  uint64_t verloren() const { return verloren_.wert(); }   // events over ARR_KIT_WARTE
  uint64_t einsaetze() const { return einsaetze_.wert(); }   // voices started since construction (self-check of the cost lane arr32kit)
  uint64_t abgeschnitten() const { return abgeschnitten_.wert(); }   // fading voices cut short because the pool of fading voices was full
  int stimmen(int spur) const;                      // voices of the track that sound (without the fading ones)
  int ausklingend(int spur) const;                  // fading voices of the track
  int spielend() const;                             // tracks that hold a Kit

 private:
  struct Ev {
    int64_t ziel;
    uint8_t art;   // 0 note on, 1 note off (only for a Kit with a held sound), 2 all off, 3 pitch wheel (ton: low 7 bits, vel: high 7 bits of the 14-bit value)
    uint8_t ton, vel;
  };
  struct Stimme {
    const KitKlang* klang = nullptr;   // nullptr: free slot (the sound whose data play; for an alias its source)
    KitLeser les;                      // window, rate and envelope (kit_voice.h)
    KitKlangweg kw;                    // schema 3 sound path (kit_klangweg.h), used when kw_an
    bool kw_an = false;                // the pad carries a chain parameter: the voice reads on the general path through kw, g is 1 (velocity is in kw)
    float g = 0.0f;                    // vel / 127
    uint8_t ton = 0;                   // the note that started it (a note off releases by note)
    int gruppe = 0;                    // choke group, 0 none
    uint64_t nr = 0;                   // order of the starts of the track, the smallest is stolen
    int aus = 0;                       // fading voices: samples of the fade done
  };
  struct Spur {
    Ev ev[ARR_KIT_WARTE];
    int n = 0;
    int64_t start = -1;                // start sample of a pending transport start, -1: none
    const Kit* kit = nullptr;          // the Kit this slot plays (owned by the cache of the loader)
    uint64_t gen = 0;
    bool weg = false;                  // the track left the sink: the next block fades the voices out
    bool stumm = false;                // short fade done, silent until the block of the start
    uint64_t zaehler = 0;
    double bend = 1.0;                 // the pitch wheel factor of the track (new voices start with it)
    Stimme sti[ARR_KIT_STIMMEN];
    Stimme ak[ARR_KIT_AUS_PLAETZE];
    std::atomic<const Kit*> aktiv{nullptr};    // published with release order: the Kit this slot plays
    std::atomic<const Kit*> blende{nullptr};   // the Kit this slot fades out in the current block
  };
  void schiebe(Spur& p, const Ev& e) noexcept;
  void mische(Spur& p, int von, int bis, float* puf_l, float* puf_r) noexcept;   // adds the voices for [von, bis) of the block to the work buffers
  void ausklingen(Spur& p, Stimme& v) noexcept;                // moves a voice to the pool of fading voices
  static void leeren(Spur& p) noexcept;                        // drops every voice
  void einsatz(Spur& p, const Ev& e) noexcept;
  void block_(int spur, int64_t s0, int m, float* l, float* r, float* puf_l, float* puf_r) noexcept;   // the body of block() and block_bahn()

  const Arrangement& arr_;
  // On the heap (allocated in the constructor): a voice carries the schema 3 sound path (KitKlangweg), so the slots add up to megabytes, too much for
  // a sink that lives on the stack of a test.
  std::unique_ptr<Spur[]> sp_;
  ArrZaehler verloren_;         // bumped inside lane units (a rack member's events arrive from the rack's unit): relaxed atomics
  ArrZaehler abgeschnitten_;
  ArrZaehler einsaetze_;
  float puf_l_[ARR_BLOCK] = {};
  float puf_r_[ARR_BLOCK] = {};
};

}  // namespace cdj

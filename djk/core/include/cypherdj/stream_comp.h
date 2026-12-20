// Live stream compressor: one channel compressor (Cypher Komp, comp.h) per Erzeuger stream 1..16, run in place on the stream buffers of the source stage
// (Kern::quellen_block, after the host returns and the duck, before the peak meter and before any strom track reads the buffer). Rows: strom/<n>/komp/*, written live
// through regler (erz/<n>/komp/* is the alias); no project change, no undo step.
//
// Off by default and free while off: a stream whose `an` row is 0 and whose blend position is 0 is not touched at all (the buffer stays bit for bit what the Erzeuger wrote) and its
// compressor is not called. Switching: the wet weight ramps over BLENDE samples (integer counter, so it reaches both ends exactly); a stream that comes on starts with a cleared
// compressor, a stream that goes off keeps running while the weight falls and is cleared at weight 0. A non-finite output is replaced by the dry signal and the compressor is cleared.
// Key (sc): 0 = the stream itself, 1..16 = the RAW buffer of that stream before any stage of this block ran (so the order of the streams does not matter).
// Real-time: everything allocates in the constructor; block() does not allocate, lock or throw. Callback thread only; gr_db() may be read from any thread.
#pragma once

#include <atomic>
#include <memory>

#include "cypherdj/comp.h"
#include "cypherdj/pult_table.h"

namespace cdj {

class StromKomp {
 public:
  static constexpr int STROEME = PULT_STROEME;   // 16
  static constexpr int FELDER = 8;               // an, schwelle, ratio, attack, release, makeup, mix, sc (the order of the rows)
  static constexpr int BLENDE = 480;             // samples of the on/off crossfade (10 ms at 48 kHz)
  static constexpr int MAX_BLOCK = 1024;         // = MIX_BLOCK of mixer.h (checked there)

  struct Einstellung {
    bool an = false;
    float schwelle = -18.0f, ratio = 4.0f, attack = 10.0f, release = 120.0f, makeup = 0.0f, mix = 1.0f;
    int sc = 0;
  };

  explicit StromKomp(int sr = 48000);
  StromKomp(const StromKomp&) = delete;
  StromKomp& operator=(const StromKomp&) = delete;

  // One call per sub-block over the stream buffers l[s], r[s] (s = 0..15, n samples each, n <= MAX_BLOCK); e[s] is the setting of stream s + 1.
  void block(float* const* l, float* const* r, int n, const Einstellung* e) noexcept;

  bool lief(int s) const noexcept { return s >= 0 && s < STROEME && lief_[s]; }
  int blende(int s) const noexcept { return s >= 0 && s < STROEME ? pos_[s] : 0; }
  float gr_db(int s) const noexcept { return s >= 0 && s < STROEME ? gr_[s].load(std::memory_order_relaxed) : 0.0f; }
  // Input and output peak of stream s + 1 since the last reading, dBFS (-200 for silence), read AND RESET (the stage-level report /e/stufe_pegel, like Mixer::komp_ein_db).
  // The callback thread writes and reads; the atomics keep a reading from another thread well defined. Output = after the dry/wet blend of the switch.
  float ein_db(int s) noexcept { return s >= 0 && s < STROEME ? spitze_db(ein_[s]) : -200.0f; }
  float aus_db(int s) noexcept { return s >= 0 && s < STROEME ? spitze_db(aus_[s]) : -200.0f; }
  int nicht_endlich() const noexcept { return nicht_endlich_; }   // blocks whose compressor output was not finite (replaced by the dry signal)

 private:
  std::unique_ptr<Komp> komp_[STROEME];   // built in the constructor, never in the callback
  int pos_[STROEME] = {};                 // blend position 0..BLENDE (0 = dry, BLENDE = fully wet)
  bool lief_[STROEME] = {};               // the compressor holds state (ran since it was last cleared)
  std::atomic<float> gr_[STROEME] = {};
  std::atomic<float> ein_[STROEME] = {}, aus_[STROEME] = {};   // linear peak of max(|l|, |r|) at the input and at the output since the last reading
  static float spitze_db(std::atomic<float>& a) noexcept;
  static void spitze_falten(std::atomic<float>& a, const float* l, const float* r, int n) noexcept;
  int nicht_endlich_ = 0;
  bool braucht_[STROEME] = {};
  float trocken_l_[MAX_BLOCK] = {}, trocken_r_[MAX_BLOCK] = {};
  float schl_l_[STROEME][MAX_BLOCK] = {}, schl_r_[STROEME][MAX_BLOCK] = {};   // raw key copies, only the streams some running stage names
};

}  // namespace cdj

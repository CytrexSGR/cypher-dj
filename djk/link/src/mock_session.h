// A stand-in session for tests and for --sitzung attrappe: no network, no library.
// The session beat is linear in time at the held tempo, from an anchor (t0_us, beat0).
#pragma once
#include <cstdint>
#include <vector>

#include "session.h"

namespace cdj::link {

class AttrappeSitzung : public Sitzung {
 public:
  void an(bool ein) override { an_ = ein; }
  bool ist_an() const override { return an_; }
  int teilnehmer() const override { return teilnehmer_; }
  int64_t jetzt_us() const override { return jetzt_; }
  SitzungsStand lesen(int64_t t_us) const override { return {tempo_, beat_bei(t_us)}; }
  void erzwinge(double bpm, double beat, int64_t t_us) override {
    tempo_ = bpm;
    t0_ = t_us;
    beat0_ = beat;
    commits_.push_back(t_us);
  }

  // Test controls.
  void setze_jetzt(int64_t t_us) { jetzt_ = t_us; }
  void setze_teilnehmer(int n) { teilnehmer_ = n; }
  // Another participant commits a tempo: the tempo changes, the beat at t_us stays.
  void fremd(double bpm, int64_t t_us) {
    beat0_ = beat_bei(t_us);
    t0_ = t_us;
    tempo_ = bpm;
  }
  const std::vector<int64_t>& commits() const { return commits_; }
  double tempo() const { return tempo_; }
  double beat_bei(int64_t t_us) const { return beat0_ + tempo_ * (double)(t_us - t0_) / 60e6; }

 private:
  bool an_ = false;
  int teilnehmer_ = 0;
  int64_t jetzt_ = 0;
  double tempo_ = 120.0;
  int64_t t0_ = 0;
  double beat0_ = 0.0;
  std::vector<int64_t> commits_;
};

}  // namespace cdj::link

// The bridge's logic: the session follows the core's clock; nothing flows back to the core.
#pragma once
#include <cstdint>

#include "session.h"

namespace cdj::link {

struct Stand {
  bool an;
  int teilnehmer;
  bool kern;                 // the newest /uhr is not older than 1000 ms
  double tempo_fehler_bpm;   // absolute errors the last forced commit corrected (0 before the first)
  double phasen_fehler_ms;
  int64_t latenz_us;         // the output latency in use
};

class Bruecke {
 public:
  explicit Bruecke(Sitzung& s) : s_(s) {}

  void an(bool ein);
  bool ist_an() const { return s_.ist_an(); }

  // Keeps only the newest /uhr.
  void uhr(int64_t sample, int64_t mono_ns, double beat, double bpm, double k);
  void vorhalt(int32_t ausgang_vorhalt_samples) { vorhalt_ = ausgang_vorhalt_samples; }
  void geraet_us(int64_t us) { geraet_us_ = us; }
  int64_t latenz_us() const;

  void neustart();  // the core's time axis began again: the next step decides afresh
  void luecke();    // the core lost cycles: the next step decides afresh

  void schritt(int64_t jetzt_us);
  Stand stand(int64_t jetzt_us) const;

 private:
  Sitzung& s_;
  bool hat_uhr_ = false;
  int64_t mono_ns_ = 0;
  double beat_ = 0, bpm_ = 0, k_ = 0;
  int32_t vorhalt_ = 0;
  int64_t geraet_us_ = 0;
  bool frisch_ = false;  // a commit is owed without the rate bound (an, neustart, luecke)
  bool hat_commit_ = false;
  int64_t letzter_commit_us_ = 0;
  double tempo_fehler_ = 0, phasen_fehler_ms_ = 0;
};

}  // namespace cdj::link

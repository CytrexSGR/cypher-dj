// Rack plan W1-A (soft kit swap): the f32 cache of the stream kit loader. NET THREAD ONLY (it allocates, reads files and is not locked); the callback never sees
// it. Every .f32 a stream kit loads goes through hole(); a reload of an unchanged kit finds its sounds here and costs a JSON parse, not a disk read of
// ~100 MiB. Entries are shared read-only buffers (KitKlang::geteilt): a Kit that holds one keeps it alive, and two Kits of the same unchanged file point at
// the same floats, which is how the Erzeuger tells in the callback that a sounding voice may move to the new kit (generator_kit.cpp).
// The arrangement and the render path do not use it (they keep lade_kit and the mlock accounting of arr_audio_cache.cpp).
#pragma once

#include <cstdint>
#include <map>
#include <memory>
#include <string>
#include <vector>

#include "cypherdj/kit.h"

namespace cdj {

// Upper bound of the f32 data the cache keeps once nobody else holds them (ADR 024 amendment 2026-12). A constant, not a setting. Entries that a loaded Kit
// still holds are never dropped, so the real total can exceed it while two big kits are alive.
constexpr int64_t KIT_CACHE_MAX_BYTES = 768LL << 20;

class KitCache final : public KitDatenQuelle {
 public:
  explicit KitCache(int64_t max_bytes = KIT_CACHE_MAX_BYTES) : max_bytes_(max_bytes) {}
  // Key: (path, size, mtime in ns, kit gain_db). The gain is applied into the data at load, so a kit whose gain_db changed misses and gets correctly scaled data.
  std::shared_ptr<const std::vector<float>> hole(const std::string& pfad, const std::string& datei, int64_t frames, double gain_db,
                                                 std::string* grund) override;
  int64_t bytes() const { return bytes_; }
  size_t eintraege() const { return m_.size(); }
  uint64_t dateilesungen() const { return lesungen_; }   // .f32 files read from disk so far (a hit reads none)

 private:
  struct Schluessel {
    std::string pfad;
    int64_t groesse = 0, mtime_ns = 0;
    double gain_db = 0.0;
    bool operator<(const Schluessel& o) const {
      if (pfad != o.pfad) return pfad < o.pfad;
      if (groesse != o.groesse) return groesse < o.groesse;
      if (mtime_ns != o.mtime_ns) return mtime_ns < o.mtime_ns;
      return gain_db < o.gain_db;
    }
  };
  struct Eintrag {
    std::shared_ptr<const std::vector<float>> daten;
    uint64_t zuletzt = 0;   // use counter of the last hole(): the oldest unused entry goes first
  };
  void kuerzen();   // drop entries nobody holds (use_count 1), oldest first, until the total fits max_bytes_
  std::map<Schluessel, Eintrag> m_;
  int64_t max_bytes_;
  int64_t bytes_ = 0;
  uint64_t zaehler_ = 0, lesungen_ = 0;
};

}  // namespace cdj

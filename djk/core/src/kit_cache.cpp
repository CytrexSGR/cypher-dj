#include "cypherdj/kit_cache.h"

#include <sys/stat.h>

#include <cmath>
#include <fstream>

namespace cdj {

std::shared_ptr<const std::vector<float>> KitCache::hole(const std::string& pfad, const std::string& datei, int64_t frames, double gain_db,
                                                         std::string* grund) {
  struct stat st {};
  if (::stat(pfad.c_str(), &st) != 0) {
    *grund = datei + " fehlt";
    return nullptr;
  }
  if (static_cast<int64_t>(st.st_size) != frames * 8) {
    *grund = datei + ": Groesse passt nicht zu frames";
    return nullptr;
  }
  Schluessel key;
  key.pfad = pfad;
  key.groesse = static_cast<int64_t>(st.st_size);
  key.mtime_ns = static_cast<int64_t>(st.st_mtim.tv_sec) * 1000000000LL + static_cast<int64_t>(st.st_mtim.tv_nsec);
  key.gain_db = gain_db;
  ++zaehler_;
  if (auto it = m_.find(key); it != m_.end()) {
    it->second.zuletzt = zaehler_;
    return it->second.daten;
  }
  std::ifstream f(pfad, std::ios::binary);
  if (!f) {
    *grund = datei + " fehlt";
    return nullptr;
  }
  auto v = std::make_shared<std::vector<float>>(static_cast<size_t>(frames) * 2);
  f.read(reinterpret_cast<char*>(v->data()), static_cast<std::streamsize>(frames * 8));
  if (!f) {
    *grund = datei + ": Groesse passt nicht zu frames";
    return nullptr;
  }
  ++lesungen_;
  for (float x : *v)
    if (!std::isfinite(x)) {
      *grund = datei + ": NaN oder Inf";
      return nullptr;
    }
  if (gain_db != 0.0) {   // the same factor lade_kit applies (float of pow(10, dB / 20)), once, here
    const float gain = static_cast<float>(std::pow(10.0, gain_db / 20.0));
    if (gain != 1.0f)
      for (float& x : *v) x *= gain;
  }
  std::shared_ptr<const std::vector<float>> daten = std::move(v);
  for (auto it = m_.begin(); it != m_.end();)   // an older version of the same file (another mtime or gain) that no Kit holds is stale now
    if (it->first.pfad == pfad && it->second.daten.use_count() == 1) {
      bytes_ -= static_cast<int64_t>(it->second.daten->size() * sizeof(float));
      it = m_.erase(it);
    } else {
      ++it;
    }
  m_[key] = Eintrag{daten, zaehler_};
  bytes_ += frames * 8;
  kuerzen();
  return daten;
}

void KitCache::kuerzen() {
  while (bytes_ > max_bytes_) {
    auto aelteste = m_.end();
    for (auto it = m_.begin(); it != m_.end(); ++it)
      if (it->second.daten.use_count() == 1 && (aelteste == m_.end() || it->second.zuletzt < aelteste->second.zuletzt)) aelteste = it;
    if (aelteste == m_.end()) return;   // everything left is held by a loaded Kit
    bytes_ -= static_cast<int64_t>(aelteste->second.daten->size() * sizeof(float));
    m_.erase(aelteste);
  }
}

}  // namespace cdj

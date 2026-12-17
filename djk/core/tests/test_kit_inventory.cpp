// Strudel machine W2-B (plan 2026-12-16): the existing kits must load exactly as before the schema 3 parser. The 20 kit.json files of the
// kit folder (copied to tests/data/kits_bestand/, all schema 1; sounds of 4 frames replace the real data, the digest covers the data) and the
// five repo test kits (schema 1 and 2, tests/data/kits/) are loaded; a digest over every field that existed before schema 3 is compared with
// the golden values that the loader produced BEFORE the change (recorded on feat/rack at e8ff2cf8d). On top of that nothing of schema 3 may
// show up: no parameter bit, no group, no explicit-group flag. Two merged pairs (lade_kits) are covered the same way.
// Not covered by a digest on purpose: the generation number and the pointers.
#include <unistd.h>

#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <map>
#include <nlohmann/json.hpp>
#include <sstream>
#include <string>
#include <vector>

#include "cypherdj/kit.h"
#include "check.h"

namespace fs = std::filesystem;

namespace {

struct Hash {   // FNV-1a 64
  uint64_t h = 1469598103934665603ull;
  void bytes(const void* p, size_t n) {
    const auto* b = static_cast<const unsigned char*>(p);
    for (size_t i = 0; i < n; ++i) h = (h ^ b[i]) * 1099511628211ull;
  }
  template <class T>
  void pod(const T& v) { bytes(&v, sizeof v); }
  void text(const std::string& s) { pod<uint64_t>(s.size()); bytes(s.data(), s.size()); }
};

// Every member of Kit and KitKlang that exists before schema 3, in one fixed order.
uint64_t digest(const cdj::Kit& k) {
  Hash h;
  h.text(k.name);
  h.pod<int>(k.n);
  h.pod<bool>(k.hat_halten);
  h.pod<double>(k.gain_db);
  for (int i = 0; i < cdj::KIT_KLAENGE; ++i) {
    const cdj::KitKlang& c = k.klang[i];
    h.pod<int>(i);
    h.text(c.name);
    h.pod<int64_t>(c.frames);
    h.pod<bool>(c.duck);
    h.pod<double>(c.halbton);
    h.pod<int64_t>(c.start);
    h.pod<int64_t>(c.ende);
    h.pod<float>(c.attack_ms);
    h.pod<float>(c.release_ms);
    h.pod<bool>(c.halten);
    h.pod<int>(c.choke);
    h.pod<int>(c.tasten_lo);
    h.pod<int>(c.tasten_hi);
    h.pod<int16_t>(c.quelle);
    h.pod<float>(c.folge);
    if (c.frames > 0) h.bytes(c.ptr(), static_cast<size_t>(c.frames) * 2 * sizeof(float));
  }
  return h.h;
}

// The neutral state of everything schema 3 adds.
bool nichts_von_schema3(const cdj::Kit& k) {
  if (k.n_gruppen != 0 || k.gruppen_explizit != 0) return false;
  for (int i = 0; i < cdj::KIT_KLAENGE; ++i)
    if (k.klang[i].param.gesetzt != 0) return false;
  return true;
}

std::string hex(uint64_t v) {
  char b[24];
  std::snprintf(b, sizeof b, "%016llx", static_cast<unsigned long long>(v));
  return b;
}

}  // namespace

int main(int argc, char** argv) {
  const bool zeige = argc > 1 && std::strcmp(argv[1], "--zeige") == 0;   // prints the digests (to record the golden values)
  const fs::path daten = fs::path(CYPHERDJ_DJK) / "core/tests/data";
  const fs::path dir = fs::path("/dev/shm") / ("test_kit_bestand_" + std::to_string(getpid()));
  fs::create_directories(dir);
  std::map<std::string, std::string> soll = {
#include "data/kits_bestand_golden.inc"
  };
  std::map<std::string, std::string> ist;

  // the 20 kits: kit.json as it is, every sound replaced by 4 frames of a fixed pattern (the frames key is rewritten, nothing else)
  for (const auto& e : fs::directory_iterator(daten / "kits_bestand")) {
    const std::string name = e.path().stem().string();
    nlohmann::json j;
    std::ifstream in(e.path());
    in >> j;
    fs::create_directories(dir / name);
    for (auto& s : j["klaenge"]) {
      const std::string datei = s["datei"];
      std::vector<float> d(8);
      Hash hd;
      hd.text(datei);
      const uint64_t mul = hd.h % 7 + 1;   // a fixed pattern per file name (std::hash is not stable between libraries)
      for (size_t i = 0; i < d.size(); ++i) d[i] = static_cast<float>((i + 1) * mul) / 64.0f;
      std::ofstream o(dir / name / datei, std::ios::binary);
      o.write(reinterpret_cast<const char*>(d.data()), static_cast<std::streamsize>(d.size() * sizeof(float)));
      s["frames"] = 4;
    }
    std::ofstream(dir / name / "kit.json") << j.dump();
  }
  for (const auto& e : fs::directory_iterator(dir)) {
    const std::string name = e.path().filename().string();
    std::string f;
    auto k = cdj::lade_kit(e.path().string(), &f);
    PRUEF(k && f.empty());
    if (!k) continue;
    PRUEF(nichts_von_schema3(*k));
    ist[name] = hex(digest(*k));
  }
  PRUEF(ist.size() == 20);
  // the repo test kits (real files; one of them is schema 2)
  for (const char* name : {"kit_choke", "kit_impuls", "kit_rack", "kit_ton", "kit_zwei"}) {
    std::string f;
    auto k = cdj::lade_kit((daten / "kits" / name).string(), &f);
    PRUEF(k && f.empty());
    if (!k) continue;
    PRUEF(nichts_von_schema3(*k));
    ist[std::string("repo:") + name] = hex(digest(*k));
  }
  // merged pairs (the stream kits kit:<a>+<b>)
  for (const auto& [a, b] : std::vector<std::pair<std::string, std::string>>{{"techno", "rec"}, {"battery", "rec-a"}}) {
    std::string f;
    auto k = cdj::lade_kits((dir / a).string(), (dir / b).string(), &f);
    PRUEF(k && f.empty());
    if (!k) continue;
    PRUEF(nichts_von_schema3(*k));
    ist[a + "+" + b] = hex(digest(*k));
  }
  if (zeige) {
    for (const auto& [n, d] : ist) std::printf("{\"%s\", \"%s\"},\n", n.c_str(), d.c_str());
  } else {
    PRUEF(soll.size() == ist.size());
    for (const auto& [n, d] : ist) {
      auto it = soll.find(n);
      PRUEF(it != soll.end());
      if (it != soll.end() && it->second != d) std::fprintf(stderr, "%s: digest %s, golden %s\n", n.c_str(), d.c_str(), it->second.c_str());
      if (it != soll.end()) PRUEF(it->second == d);
    }
  }
  fs::remove_all(dir);
  PRUEF_ENDE();
}

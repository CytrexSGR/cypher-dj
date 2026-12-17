// The audio, graph and kit caches of the playback loader (ArrAudioCache), split out of arr_playback.cpp as a pure move.
#include "arr_playback_intern.h"

namespace cdj {

using namespace wiedergabe_intern;

namespace {
// Die Bereiche eines Schnappschusses, die der Callback liest: Kopf und die vier Felder (je eigene Seiten)
template <class F>
void je_bereich(ArrSnapshot& s, F f) {
  f(static_cast<void*>(&s), arr_seiten(sizeof(ArrSnapshot)));
  if (s.clips.capacity()) f(static_cast<void*>(s.clips.data()), arr_seiten(s.clips.capacity() * sizeof(ArrClip)));
  if (s.noten.capacity()) f(static_cast<void*>(s.noten.data()), arr_seiten(s.noten.capacity() * sizeof(ArrNote)));
  if (s.noten_id.capacity())
    f(static_cast<void*>(s.noten_id.data()), arr_seiten(s.noten_id.capacity() * sizeof(uint64_t)));
  if (s.noten_id_index.capacity())
    f(static_cast<void*>(s.noten_id_index.data()), arr_seiten(s.noten_id_index.capacity() * sizeof(int32_t)));
  if (s.stifte.capacity()) f(static_cast<void*>(s.stifte.data()), arr_seiten(s.stifte.capacity() * sizeof(ArrStift)));   // kraken patch field
  if (s.fx_punkte.capacity()) f(static_cast<void*>(s.fx_punkte.data()), arr_seiten(s.fx_punkte.capacity() * sizeof(ArrFxPunkt)));   // tracker task 16
  if (s.warps.capacity()) f(static_cast<void*>(s.warps.data()), arr_seiten(s.warps.capacity() * sizeof(ArrWarp)));   // Paket 1.13
  if (s.warp_beat.capacity()) f(static_cast<void*>(s.warp_beat.data()), arr_seiten(s.warp_beat.capacity() * sizeof(double)));
  if (s.warp_frame.capacity()) f(static_cast<void*>(s.warp_frame.data()), arr_seiten(s.warp_frame.capacity() * sizeof(double)));
  if (s.auto_lane_liste.capacity())   // Automation Slice 1
    f(static_cast<void*>(s.auto_lane_liste.data()), arr_seiten(s.auto_lane_liste.capacity() * sizeof(ArrAutoLane)));
  if (s.auto_punkte.capacity()) f(static_cast<void*>(s.auto_punkte.data()), arr_seiten(s.auto_punkte.capacity() * sizeof(ArrAutoPunkt)));
  if (s.hk_punkte.capacity())   // 1.12 slice 5 (D8): the gain envelopes of the clips
    f(static_cast<void*>(s.hk_punkte.data()), arr_seiten(s.hk_punkte.capacity() * sizeof(ArrAutoPunkt)));
  for (ArrMzStrom* m : s.mstroeme) f(static_cast<void*>(m), arr_seiten(m->bytes));   // groove machines K1: each stream is one block
}
}  // namespace

bool ArrAudioCache::sperre(ArrSnapshot& s, std::string& grund, std::string& meldung) {
  int64_t b = 0;
  je_bereich(s, [&](void*, size_t n) { b += static_cast<int64_t>(n); });
  if (konto_ && !konto_->belaste(b)) {
    grund = "zu_gross";
    meldung = "speicher_budget (Schnappschuss): " + std::to_string((konto_->gesperrt() + b) >> 20) + " MiB > " +
              std::to_string(konto_->budget() >> 20) + " MiB";
    return false;
  }
  if (sperren_) {
    int e = 0;
    je_bereich(s, [&](void* p, size_t n) {
      if (!e && mlock(p, n) != 0) e = errno;
    });
    if (e) {
      je_bereich(s, [&](void* p, size_t n) { munlock(p, n); });
      if (konto_) konto_->entlaste(b);
      grund = "zu_gross";
      meldung = std::string("Schnappschuss: mlock ") + std::strerror(e);
      return false;
    }
  }
  s.gesperrt_bytes = b;
  return true;
}

void ArrAudioCache::entsperre(ArrSnapshot& s) {
  if (!s.gesperrt_bytes) return;
  if (sperren_) je_bereich(s, [&](void* p, size_t n) { munlock(p, n); });
  if (konto_) konto_->entlaste(s.gesperrt_bytes);
  s.gesperrt_bytes = 0;
}

std::string wiedergabe_pfad(const std::string& ordner, int64_t nr) {
  return ordner + "/wiedergabe-" + std::to_string(nr) + ".json";
}

ArrAudioCache::~ArrAudioCache() {
  // S20: free every instance without asking the sink: the cache outlives the kern only in the render, where the kern is gone first, and
  // in the kern the loader thread (and so this cache) ends after the callback has stopped
  for (BkEintrag& e : bk_)
    if (e.h) cypher_bk_frei(e.h);
  for (CypherBk* h : bk_aufgeschoben_) cypher_bk_frei(h);
  for (KitEintrag& e : kit_)   // 1.9: the same for the kit store, with unlock and unbooking
    if (e.k) kit_freigeben(std::move(e));
  for (KitEintrag& e : kit_aufgeschoben_) kit_freigeben(std::move(e));
  for (const MzAufgeschoben& e : mstrom_aufgeschoben_) {   // groove machines K1: like the audio below, freed without asking the callback
    if (sperren_ && e.gebucht) munlock(e.m, arr_seiten(e.m->bytes));
    if (konto_ && e.gebucht) konto_->entlaste(e.gebucht);
    ArrMzStrom::frei(e.m);
  }
  for (auto& [sha, a] : audio_) {
    if (a->gesperrt) munlock(a->abbild, a->bytes);
    munmap(a->abbild, a->bytes);
    if (konto_) konto_->entlaste(static_cast<int64_t>(a->bytes) + arr_audio_kopf());   // Daten und Kopf
  }
}

ArrAudio* ArrAudioCache::hole(const std::string& sha256, const std::string& datei, int64_t frames, std::string& grund,
                              std::string& meldung) {
  auto it = audio_.find(sha256);
  if (it != audio_.end()) {
    if (it->second->frames != frames) {
      grund = "format";
      meldung = datei + ": frames " + std::to_string(frames) + ", geladen " + std::to_string(it->second->frames);
      return nullptr;
    }
    ++it->second->ref;   // Fehlerfall ohne: ein geteiltes Audio fiele mit dem ersten Schnappschuss
    return it->second.get();
  }
  // audit U32: frames * 8 must not wrap size_t (frames = 2^61 + n would match a tiny file, and the finite scan and the callback
  // would then run far past the mapping); INT64_MAX / 8 also keeps the bytes in int64_t for the budget below
  if (frames < 1 || frames > INT64_MAX / (2 * static_cast<int64_t>(sizeof(float)))) {
    grund = "format";
    meldung = datei + ": frames out of range: " + std::to_string(frames);
    return nullptr;
  }
  const int fd = open(datei.c_str(), O_RDONLY | O_CLOEXEC);
  if (fd < 0) {
    grund = "audio_fehlt";
    meldung = datei + ": " + std::strerror(errno);
    return nullptr;
  }
  struct stat st {};
  const size_t bytes = static_cast<size_t>(frames) * 2 * sizeof(float);
  if (fstat(fd, &st) != 0 || static_cast<size_t>(st.st_size) != bytes) {
    close(fd);
    grund = "format";
    meldung = datei + ": Größe " + std::to_string(st.st_size) + " statt frames · 8 = " + std::to_string(bytes);
    return nullptr;
  }
  const int64_t b = static_cast<int64_t>(bytes);
  if (gesperrt_ + b > budget_) {
    const int64_t aus = ausgehend_bytes();   // t_7e48295c: the playback this one replaces at the swap does not count against it
    if (gesperrt_ - aus + b > budget_) {
      close(fd);
      grund = "zu_gross";
      meldung = "arr_budget: " + std::to_string((gesperrt_ - aus + b) >> 20) + " MiB > " + std::to_string(budget_ >> 20) + " MiB" +
                (aus > 0 ? " (without " + std::to_string(aus >> 20) + " MiB of the outgoing playback)" : "");
      return nullptr;
    }
  }
  const int64_t kb = b + arr_audio_kopf();   // K1-Fix-2 Punkt 3: auf dem Konto Daten und Kopf (eigene Seiten)
  if (konto_ && !konto_->belaste(kb)) {
    close(fd);
    grund = "zu_gross";
    meldung = "speicher_budget: " + std::to_string((konto_->gesperrt() + kb) >> 20) + " MiB > " +
              std::to_string(konto_->budget() >> 20) + " MiB";
    return nullptr;
  }
  void* p = mmap(nullptr, bytes, PROT_READ, MAP_SHARED | (sperren_ ? MAP_POPULATE : 0), fd, 0);
  close(fd);
  if (p == MAP_FAILED) {
    if (konto_) konto_->entlaste(kb);
    grund = "zu_gross";
    meldung = datei + ": mmap " + std::strerror(errno);
    return nullptr;
  }
  bool gesperrt = false;
  if (sperren_) {
    if (mlock(p, bytes) != 0) {
      const int e = errno;
      munmap(p, bytes);
      if (konto_) konto_->entlaste(kb);
      grund = "zu_gross";
      meldung = datei + ": mlock " + std::strerror(e);
      return nullptr;
    }
    gesperrt = true;
  }
  // K1-Fix 5: NaN oder Inf im Audio wie im Deck-Lader (§13.2) abgelehnt, Grund format. Anders als dort die ganze Datei,
  // nicht 4096 Stichproben: Arrangement-Audio ist durch arr_budget begrenzt, und ein einziges NaN legt den Mix lahm.
  if (const int64_t bei = erstes_unendliches(static_cast<const float*>(p), frames * 2); bei >= 0) {
    if (gesperrt) munlock(p, bytes);
    munmap(p, bytes);
    if (konto_) konto_->entlaste(kb);
    grund = "format";
    meldung = datei + ": NaN oder Inf bei Frame " + std::to_string(bei / 2);
    return nullptr;
  }
  // K1-Fix-2 Punkt 3: der Kopf, den der Callback je Sample liest, in eigenen Seiten und gesperrt (der Kern sperrt beim
  // Start nur MCL_CURRENT; später angelegter Heap wäre auslagerbar)
  std::unique_ptr<ArrAudio> a;
  int kopf_fehler = 0;
  try {
    a = std::make_unique<ArrAudio>();
  } catch (const std::bad_alloc&) {
    kopf_fehler = ENOMEM;
  }
  if (a && sperren_ && mlock(a.get(), static_cast<size_t>(arr_audio_kopf())) != 0) kopf_fehler = errno;
  if (kopf_fehler) {
    if (gesperrt) munlock(p, bytes);
    munmap(p, bytes);
    if (konto_) konto_->entlaste(kb);
    grund = "zu_gross";
    meldung = datei + ": Kopf " + std::strerror(kopf_fehler);
    return nullptr;
  }
  std::snprintf(a->sha256, sizeof a->sha256, "%s", sha256.c_str());
  a->daten = static_cast<const float*>(p);
  a->frames = frames;
  a->abbild = p;
  a->bytes = bytes;
  a->ref = 1;
  a->gesperrt = gesperrt;
  gesperrt_ += b;
  ArrAudio* roh = a.get();
  audio_.emplace(sha256, std::move(a));
  return roh;
}

void ArrAudioCache::ausgeliefert(const ArrSnapshot* s) {
  if (!s) return;
  std::vector<std::string> shas;
  shas.reserve(s->audios.size());
  for (const ArrAudio* a : s->audios) shas.emplace_back(a->sha256);
  draussen_.emplace_back(s, std::move(shas));
}

void ArrAudioCache::zurueckgegeben(const ArrSnapshot* s) {
  for (auto it = draussen_.begin(); it != draussen_.end(); ++it)
    if (it->first == s) {
      draussen_.erase(it);
      return;
    }
}

int64_t ArrAudioCache::ausgehend_bytes() const {
  if (draussen_.empty()) return 0;
  std::map<std::string, int32_t> zahl;   // out snapshots naming the audio (each names it once)
  for (const auto& d : draussen_)
    for (const std::string& sha : d.second) ++zahl[sha];
  int64_t summe = 0;
  for (const auto& [sha, n] : zahl) {
    const auto it = audio_.find(sha);   // looked up by key: an entry freed meanwhile is simply not there (no pointer is kept)
    if (it != audio_.end() && it->second->ref == n) summe += static_cast<int64_t>(it->second->bytes);
  }
  return summe;
}

bool ArrAudioCache::budget_pruefen(std::string& grund, std::string& meldung) const {
  const int64_t aus = ausgehend_bytes();   // audio the new load also names has ref > 1 now and is no longer outgoing
  if (gesperrt_ - aus <= budget_) return true;
  grund = "zu_gross";
  meldung = "arr_budget: " + std::to_string((gesperrt_ - aus) >> 20) + " MiB > " + std::to_string(budget_ >> 20) + " MiB" +
            (aus > 0 ? " (without " + std::to_string(aus >> 20) + " MiB of the outgoing playback)" : "");
  return false;
}

bool ArrAudioCache::audio_gehalten(const ArrAudio* a, const WarpWerk* w) const {
  if (std::atomic_ref<int32_t>(const_cast<ArrAudio*>(a)->halter).load(std::memory_order_seq_cst) > 0) return true;
  return w && w->haelt(a);
}

void ArrAudioCache::audio_freigeben(ArrAudio* a) {
  auto it = audio_.find(a->sha256);
  if (it == audio_.end()) return;
  if (a->gesperrt) munlock(a->abbild, a->bytes);
  munmap(a->abbild, a->bytes);
  if (konto_) konto_->entlaste(static_cast<int64_t>(a->bytes) + arr_audio_kopf());   // Daten und Kopf
  gesperrt_ -= static_cast<int64_t>(a->bytes);
  audio_.erase(it);   // gibt den Kopf frei (munmap seiner Seiten hebt die Sperre auf)
}

void ArrAudioCache::gib(ArrAudio* a) {
  if (!a || --a->ref > 0) return;
  if (audio_.find(a->sha256) == audio_.end()) return;
  if (audio_gehalten(a, werk_)) {   // K4: a launcher voice plays it on: the entry outlives the snapshot
    if (std::find(audio_aufgeschoben_.begin(), audio_aufgeschoben_.end(), a) == audio_aufgeschoben_.end()) audio_aufgeschoben_.push_back(a);
    return;
  }
  audio_freigeben(a);
}

int ArrAudioCache::audio_nachholen(const WarpWerk* w) {
  if (!w) w = werk_;
  int frei = 0;
  for (size_t i = 0; i < audio_aufgeschoben_.size();) {
    ArrAudio* a = audio_aufgeschoben_[i];
    if (a->ref > 0) {   // a later snapshot named it again (hole): it is live
      audio_aufgeschoben_.erase(audio_aufgeschoben_.begin() + static_cast<std::ptrdiff_t>(i));
      continue;
    }
    if (audio_gehalten(a, w)) {
      ++i;
      continue;
    }
    audio_aufgeschoben_.erase(audio_aufgeschoben_.begin() + static_cast<std::ptrdiff_t>(i));
    audio_freigeben(a);
    ++frei;
  }
  return frei;
}

// ---- groove machines K1: streams held past their snapshot ----------------------------------------------------------------
bool ArrAudioCache::mstrom_uebernehmen(ArrSnapshot& s, ArrMzStrom* m) {
  if (!m || std::atomic_ref<int32_t>(m->halter).load(std::memory_order_seq_cst) <= 0) return false;
  auto it = std::find(s.mstroeme.begin(), s.mstroeme.end(), m);
  if (it == s.mstroeme.end()) return false;
  s.mstroeme.erase(it);
  const int64_t b = static_cast<int64_t>(arr_seiten(m->bytes));
  int64_t gebucht = 0;
  if (s.gesperrt_bytes >= b) {   // the snapshot booked (and locked) it: the booking and the lock move to the deferred entry
    s.gesperrt_bytes -= b;
    gebucht = b;
  }
  mstrom_aufgeschoben_.push_back({m, gebucht});
  return true;
}

int ArrAudioCache::mstrom_nachholen() {
  int frei = 0;
  for (size_t i = 0; i < mstrom_aufgeschoben_.size();) {
    const MzAufgeschoben e = mstrom_aufgeschoben_[i];
    if (std::atomic_ref<int32_t>(e.m->halter).load(std::memory_order_seq_cst) > 0) {
      ++i;
      continue;
    }
    mstrom_aufgeschoben_.erase(mstrom_aufgeschoben_.begin() + static_cast<std::ptrdiff_t>(i));
    if (sperren_ && e.gebucht) munlock(e.m, arr_seiten(e.m->bytes));
    if (konto_ && e.gebucht) konto_->entlaste(e.gebucht);
    ArrMzStrom::frei(e.m);
    ++frei;
  }
  return frei;
}

// ---- S20: graph store -------------------------------------------------------------------------------------------------
namespace {
constexpr size_t BK_DATEI_MAX = 4u << 20;   // a graph file larger than this is refused (a real graph is a few KiB)
}

int32_t ArrAudioCache::bk_hole(int nr, const std::string& graph, CypherBk** h, uint64_t* gen, std::string& grund,
                               std::string& meldung, bool effekt, int lat_max, int* lat, const std::string* modulation) {
  grund = "format";
  // arr-bk: for an insert stage (effekt) a graph file that is not there is its own reason: the loader plays the stage dry instead of refusing the whole playback
  const char* const fehlt = effekt ? "bk_graph_fehlt" : "format";
  if (bk_ordner_.empty()) {
    grund = fehlt;
    meldung = "graph " + graph + ": no graph folder set";
    return -1;
  }
  const std::string pfad = bk_ordner_ + "/" + graph + ".json";
  std::ifstream f(pfad, std::ios::binary);
  if (!f) {
    grund = fehlt;
    meldung = "graph " + graph + ": " + pfad + " cannot be read";
    return -1;
  }
  std::string text((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
  if (text.size() > BK_DATEI_MAX) {
    meldung = "graph " + graph + ": file larger than " + std::to_string(BK_DATEI_MAX >> 20) + " MiB";
    return -1;
  }
  if (modulation) {   // the track's own matrix: replaces the file's list; the engine checks it completely when it builds the graph. An unreadable file is left to the engine.
    json g = json::parse(text, nullptr, false);
    const json m = json::parse(*modulation, nullptr, false);
    if (g.is_object() && m.is_array()) {
      if (m.empty()) g.erase("modulation");
      else {
        g["format"] = "baukasten/3";
        g["modulation"] = m;
      }
      text = g.dump();
    }
  }
  const std::string schluessel = std::to_string(nr) + "|" + graph + "|" + std::to_string(arr_id(text));
  for (size_t i = 0; i < bk_.size(); ++i) {
    if (bk_[i].schluessel != schluessel) continue;
    ++bk_[i].ref;
    *h = bk_[i].h;
    *gen = bk_[i].gen;
    if (lat) *lat = bk_[i].lat;
    return static_cast<int32_t>(i);
  }
  char fehler[256] = {};
  const std::string wurzel = bk_ordner_ + "/samples";
  CypherBk* b = cypher_bk_neu_wurzel(text.c_str(), 48000.0, wurzel.c_str(), fehler, sizeof fehler);
  if (!b) {
    meldung = "graph " + graph + ": " + fehler;
    return -1;
  }
  if (effekt) {   // arr-bk slice 3: an insert stage needs an effect graph; its latency goes into the delay compensation (up to the dry ring of the stage)
    if (!cypher_bk_hat_eingang(b)) {
      cypher_bk_frei(b);
      meldung = "graph " + graph + " is an instrument graph (it has no input node), an effect graph is expected";
      return -1;
    }
    const uint32_t l = cypher_bk_latenz(b);
    if (l > static_cast<uint32_t>(lat_max)) {
      cypher_bk_frei(b);
      meldung = "graph " + graph + " has a latency of " + std::to_string(l) + " samples (an insert stage takes at most " + std::to_string(lat_max) + ")";
      return -1;
    }
    if (lat) *lat = static_cast<int>(l);
  } else {
    if (cypher_bk_hat_eingang(b)) {
      cypher_bk_frei(b);
      meldung = "graph " + graph + " is an effect graph, an instrument is expected";
      return -1;
    }
    const uint32_t l = cypher_bk_latenz(b);   // the latency joins the delay compensation of the strip (arr_pdc.h), like a stage at the head of the chain
    if (l > static_cast<uint32_t>(ARR_BK_INSTR_LAT_MAX)) {
      cypher_bk_frei(b);
      meldung = "graph " + graph + " has a latency of " + std::to_string(l) + " samples (an instrument graph on a project track takes at most " + std::to_string(ARR_BK_INSTR_LAT_MAX) + ")";
      return -1;
    }
    if (lat) *lat = static_cast<int>(l);
  }
  size_t slot = 0;
  while (slot < bk_.size() && !bk_[slot].schluessel.empty()) ++slot;
  if (slot == bk_.size()) bk_.emplace_back();
  bk_[slot].schluessel = schluessel;
  bk_[slot].h = b;
  bk_[slot].gen = ++bk_zaehler_;
  bk_[slot].ref = 1;
  bk_[slot].lat = lat ? *lat : 0;
  *h = b;
  *gen = bk_[slot].gen;
  return static_cast<int32_t>(slot);
}

void ArrAudioCache::bk_gib(int32_t slot) {
  if (slot < 0 || static_cast<size_t>(slot) >= bk_.size() || bk_[slot].schluessel.empty()) return;
  BkEintrag& e = bk_[slot];
  if (--e.ref > 0) return;
  CypherBk* h = e.h;
  e.schluessel.clear();
  e.h = nullptr;
  e.ref = 0;
  if (bk_leser_ && bk_leser_->nutzt(h)) {
    bk_aufgeschoben_.push_back(h);   // the sink fades it for one more block: freed in a later pass
    return;
  }
  cypher_bk_frei(h);
}

bool ArrAudioCache::bk_nachholen() {
  bool arbeit = false;
  for (size_t i = 0; i < bk_aufgeschoben_.size();) {
    if (bk_leser_ && bk_leser_->nutzt(bk_aufgeschoben_[i])) {
      ++i;
      continue;
    }
    cypher_bk_frei(bk_aufgeschoben_[i]);
    bk_aufgeschoben_[i] = bk_aufgeschoben_.back();
    bk_aufgeschoben_.pop_back();
    arbeit = true;
  }
  return arbeit;
}

int ArrAudioCache::bk_eintraege() const {
  int n = 0;
  for (const BkEintrag& e : bk_) n += e.h != nullptr;
  return n;
}

// ---- 1.9: kit store ----------------------------------------------------------------------------------------------------
namespace {
// Lock the pages a range touches. The unlock below takes only the pages the range owns completely: Linux locks do not count, so a
// munlock on a boundary page that a heap neighbour shares would also drop the neighbour's lock (the core's mlockall at start, or another
// kit). A sound smaller than a page therefore stays locked after its Kit is freed; that is a few KiB of resident memory, not a risk.
void kit_bereich_sperren(const void* p, size_t n, size_t* seite_aus, int* e) {
  const size_t seite = static_cast<size_t>(sysconf(_SC_PAGESIZE));
  const uintptr_t a = reinterpret_cast<uintptr_t>(p) & ~(seite - 1);
  const uintptr_t z = (reinterpret_cast<uintptr_t>(p) + n + seite - 1) & ~(seite - 1);
  *seite_aus = z - a;
  if (mlock(reinterpret_cast<void*>(a), z - a) != 0) *e = errno;
}
void kit_bereich_entsperren(const void* p, size_t n) {
  const size_t seite = static_cast<size_t>(sysconf(_SC_PAGESIZE));
  const uintptr_t a = (reinterpret_cast<uintptr_t>(p) + seite - 1) & ~(seite - 1);
  const uintptr_t z = (reinterpret_cast<uintptr_t>(p) + n) & ~(seite - 1);
  if (z > a) munlock(reinterpret_cast<void*>(a), z - a);
}
int64_t kit_bytes(const Kit& k) {
  int64_t b = 0;
  for (const KitKlang& kl : k.klang) b += kl.frames * 2 * static_cast<int64_t>(sizeof(float));
  return b;
}
}  // namespace

void ArrAudioCache::kit_freigeben(KitEintrag&& e) {
  if (!e.k) return;
  if (sperren_)
    for (const KitKlang& kl : e.k->klang)
      if (!kl.daten.empty()) kit_bereich_entsperren(kl.daten.data(), kl.daten.size() * sizeof(float));
  if (konto_) konto_->entlaste(e.bytes);
  e.k.reset();
  e.bytes = 0;
}

int32_t ArrAudioCache::kit_hole(const std::string& name, const Kit** k, uint64_t* gen, std::string& grund, std::string& meldung) {
  grund = "format";
  if (!bk_name_ok(name)) {   // the parser has checked it already; this is the last line before a path is built from the name
    meldung = "kit_hole: invalid kit name";
    return -1;
  }
  if (!kit_lader_) {
    meldung = "kit " + name + ": no kit loader";
    return -1;
  }
  const std::string ordner = kit_ordner_ + "/" + name;
  struct stat st {};
  if (kit_ordner_.empty() || stat((ordner + "/kit.json").c_str(), &st) != 0) {
    meldung = "kit " + name + ": folder " + ordner + " has no readable kit.json";
    return -1;
  }
  const std::string schluessel =
      name + "|" + std::to_string(st.st_mtim.tv_sec) + "." + std::to_string(st.st_mtim.tv_nsec) + "|" + std::to_string(st.st_size);
  for (size_t i = 0; i < kit_.size(); ++i) {
    if (kit_[i].schluessel != schluessel) continue;
    ++kit_[i].ref;
    *k = kit_[i].k.get();
    *gen = kit_[i].gen;
    return static_cast<int32_t>(i);
  }
  std::string fehler;
  std::unique_ptr<Kit> neu = kit_lader_(ordner, &fehler);
  if (!neu) {
    meldung = "kit " + name + ": " + fehler;
    return -1;
  }
  const int64_t bytes = kit_bytes(*neu);
  if (konto_ && !konto_->belaste(bytes)) {
    grund = "zu_gross";
    meldung = "speicher_budget (kit " + name + "): " + std::to_string((konto_->gesperrt() + bytes) >> 20) + " MiB > " +
              std::to_string(konto_->budget() >> 20) + " MiB";
    return -1;
  }
  if (sperren_) {
    int e = 0;
    for (const KitKlang& kl : neu->klang) {
      size_t n = 0;
      if (!kl.daten.empty() && !e) kit_bereich_sperren(kl.daten.data(), kl.daten.size() * sizeof(float), &n, &e);
    }
    if (e) {
      for (const KitKlang& kl : neu->klang)
        if (!kl.daten.empty()) kit_bereich_entsperren(kl.daten.data(), kl.daten.size() * sizeof(float));
      if (konto_) konto_->entlaste(bytes);
      grund = "zu_gross";
      meldung = "kit " + name + ": mlock " + std::strerror(e);
      return -1;
    }
  }
  size_t slot = 0;
  while (slot < kit_.size() && !kit_[slot].schluessel.empty()) ++slot;
  if (slot == kit_.size()) kit_.emplace_back();
  kit_[slot].schluessel = schluessel;
  kit_[slot].k = std::move(neu);
  kit_[slot].gen = ++kit_zaehler_;
  kit_[slot].ref = 1;
  kit_[slot].bytes = bytes;
  *k = kit_[slot].k.get();
  *gen = kit_[slot].gen;
  return static_cast<int32_t>(slot);
}

void ArrAudioCache::kit_gib(int32_t slot) {
  if (slot < 0 || static_cast<size_t>(slot) >= kit_.size() || kit_[slot].schluessel.empty()) return;
  KitEintrag& e = kit_[slot];
  if (--e.ref > 0) return;
  KitEintrag frei = std::move(e);
  e.schluessel.clear();
  e.ref = 0;
  e.bytes = 0;
  if (kit_leser_ && kit_leser_->nutzt(frei.k.get())) {
    kit_aufgeschoben_.push_back(std::move(frei));   // the sink plays it for one more block: freed in a later pass
    return;
  }
  kit_freigeben(std::move(frei));
}

bool ArrAudioCache::kit_nachholen() {
  bool arbeit = false;
  for (size_t i = 0; i < kit_aufgeschoben_.size();) {
    if (kit_leser_ && kit_leser_->nutzt(kit_aufgeschoben_[i].k.get())) {
      ++i;
      continue;
    }
    kit_freigeben(std::move(kit_aufgeschoben_[i]));
    if (i + 1 != kit_aufgeschoben_.size()) kit_aufgeschoben_[i] = std::move(kit_aufgeschoben_.back());
    kit_aufgeschoben_.pop_back();
    arbeit = true;
  }
  return arbeit;
}

int ArrAudioCache::kit_eintraege() const {
  int n = 0;
  for (const KitEintrag& e : kit_) n += e.k != nullptr;
  return n;
}


}  // namespace cdj

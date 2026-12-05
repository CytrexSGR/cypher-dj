// Tempo map 2 task 3 (E3): an unwarped audio clip is entered by the tempo map. A transport start (or a swap or a wrap) inside an unwarped clip used to find the source position on the
// clock extrapolated backwards from the start (the clip start at the tempo of the start), which is right at one tempo and wrong across a tempo change: the audio then ran off its
// beats. With a map in the playback the entry takes the clip start from the closed form of the map (projekt_uhr), so the source position of every later sample is the map integral.
// The map is the acceptance map {120; [64,140,1], [96,100,32]}, one audio track, one unwarped clip over the project beats 56..132 (76 beats). Its audio holds one impulse at the
// frame the map puts the beat b (56..131) at, counted from the clip start.
//   (a) the transport starts at 0, 60, 70 and 110 (the master first brought to the map's tempo there, as the server does): for every impulse from one beat after the start (the
//       fade-in of an entry in the middle of a clip is skipped) the peak of the PM post point lies within one sample of the sample at which the project beat b is crossed
//   (b) the error of the old one-tempo entry for the start at 70 is reported next to it (impulse of beat 71: 0.6044 s)
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <fstream>
#include <memory>
#include <string>
#include <vector>

#include "arr_run.h"
#include "cypherdj/arr_tempo_map.h"
#include "cypherdj/clock.h"

bool g_waechter = false;

using k35::N;

namespace {

const char* KARTE = "{\"basis_bpm\":120,\"punkte\":[[64,140,1],[96,100,32]]}";
constexpr double CLIP_START = 56.0, CLIP_LAENGE = 76.0;

// the acceptance map as a Karte alone (absolute beats from 0 at sample 0)
cdj::Karte referenz() {
  cdj::Karte r(120.0, 0);
  PRUEF(r.rampe(64.0, 140.0, 1.0) && r.rampe(96.0, 100.0, 32.0));
  return r;
}

struct Aufbau {
  k35::Arbeitsbestand ab;
  std::unique_ptr<arr35::Lauf> x;
  std::vector<int64_t> impuls_frame;   // the frame of the impulse of beat 56 + i in the clip's audio
  explicit Aufbau(const char* name) : ab(name) {
    x.reset(new arr35::Lauf(ab.pfad, name));
    const cdj::Karte ref = referenz();
    const double s56 = ref.sample_at(CLIP_START);
    const int64_t frames = std::llround(ref.sample_at(CLIP_START + CLIP_LAENGE) - s56) + 4800;
    std::vector<float> d(static_cast<size_t>(frames) * 2, 0.0f);
    for (int b = 0; b < static_cast<int>(CLIP_LAENGE); ++b) {
      const int64_t f = std::llround(ref.sample_at(CLIP_START + b) - s56);
      impuls_frame.push_back(f);
      d[static_cast<size_t>(f) * 2] = d[static_cast<size_t>(f) * 2 + 1] = 1.0f;
    }
    const std::string sha(64, 'e');
    std::ofstream(x->ordner.pfad + "/audio/" + sha + ".f32", std::ios::binary)
        .write(reinterpret_cast<const char*>(d.data()), static_cast<std::streamsize>(d.size() * sizeof(float)));
    const std::string sp = "{\"nr\":1,\"art\":\"audio\",\"clips\":[" + x->ordner.clip("c1", CLIP_START, CLIP_LAENGE, sha, frames) + "]}";
    x->ordner.roh(1, "{\"format\":\"cypherdj-arr/2\",\"nr\":1,\"tempo_karte\":" + std::string(KARTE) + ",\"spuren\":[" + sp + "]}");
    cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(x->ordner.pfad, 1, x->cache);
    PRUEF(e.snap != nullptr);
    if (!e.snap) std::printf("load: %s %s\n", e.grund.c_str(), e.meldung.c_str());
    cdj::Befehl b = x->neu(cdj::Befehl::ARR_LADEN, "andreas");
    b.zeiger = e.snap.release();
    b.arr_nr = 1;
    x->sende(b);
    x->zyklen(x->kern->sample() + 4 * N);
  }
  const cdj::Arrangement& arr() const { return x->kern->arrangement(); }
  const cdj::Karte& karte() const { return x->kern->karte(); }
  void zyklus() { x->zyklen(x->kern->sample() + N); }
  bool bis_quittung(int64_t id, int32_t st, int max_zyklen = 60000) {
    for (int i = 0; i < max_zyklen && !x->quittung(id, st); ++i) zyklus();
    return x->quittung(id, st) != nullptr;
  }
  double tempo_bei(double p) const { return cdj::tempo_bei(*arr().snapshot(), p); }
  double jetzt_beat() const { return karte().beat_at(static_cast<double>(x->kern->sample())); }
  // what the server's tempoAnMaster does: the master to `bpm` over one beat, then wait for receipt 3 and let the finished segments go
  void master_auf(double bpm) {
    cdj::Befehl r = x->neu(cdj::Befehl::TEMPO_RAMPE, "andreas");
    r.ab_beat = std::ceil(jetzt_beat()) + 2.0;
    r.ziel_bpm = bpm;
    r.dauer_beats = 1.0;
    const int64_t id = x->sende(r);
    PRUEF(bis_quittung(id, 3, 4000));
    for (int i = 0; i < 16; ++i) zyklus();
  }
  // the Kern sample at which project beat p is reached inside the block that starts at s (-1: not inside); the block owns its first sample, so a crossing on it is found
  int64_t kreuzung(int64_t s, double p) const {
    const cdj::Karte& k = karte();
    if (!(arr().projekt_beat_bei(k, s - 1) < p && p <= arr().projekt_beat_bei(k, s + N - 1))) return -1;
    int64_t lo = s, hi = s + N - 1;
    while (lo < hi) {
      const int64_t m = (lo + hi) / 2;
      if (arr().projekt_beat_bei(k, m) >= p) hi = m; else lo = m + 1;
    }
    return lo;
  }
};

struct Ergebnis {
  int geprueft = 0, fehlend = 0;
  int64_t schlimmste = 0;
  double spitze = 0.0;
};

// Start at `von`, play until beat `bis_beat` is crossed plus a block, and compare every impulse of the beats in (max(von, 56), 132) with the sample of its crossing
Ergebnis messe_start(Aufbau& a, double von, double bis_beat) {
  Ergebnis r;
  a.master_auf(a.tempo_bei(von));
  const int64_t sid = a.x->start(von, 0);
  PRUEF(a.bis_quittung(sid, 2, 4000));
  const double erst = std::max(von, CLIP_START) + 1.0;
  std::vector<int64_t> t;   // the crossing sample per beat b = erst .. bis_beat - 1
  for (double b = erst; b < bis_beat; b += 1.0) t.push_back(-1);
  for (int i = 0; i < 60000; ++i) {
    const int64_t s = a.x->kern->sample();
    bool fertig = true;
    for (size_t j = 0; j < t.size(); ++j) {
      if (t[j] < 0) t[j] = a.kreuzung(s, erst + static_cast<double>(j));
      fertig = fertig && t[j] >= 0;
    }
    if (fertig) break;
    a.x->lauf(s + N);
  }
  a.x->lauf(a.x->kern->sample() + 4 * N);
  const std::vector<float>& pm = a.x->pm_l;
  for (size_t j = 0; j < t.size(); ++j) {
    ++r.geprueft;
    if (t[j] < 0) {
      std::printf("   beat %.0f was never crossed\n", erst + static_cast<double>(j));
      ++r.fehlend;
      continue;
    }
    int64_t best = -1;
    double wert = 0.0;
    for (int64_t k = t[j] - 3; k <= t[j] + 3; ++k)
      if (k >= 0 && k < static_cast<int64_t>(pm.size()) && std::fabs(pm[static_cast<size_t>(k)]) > wert) {
        wert = std::fabs(pm[static_cast<size_t>(k)]);
        best = k;
      }
    if (best < 0 || wert < 1e-3) {
      std::printf("   no impulse at beat %.0f (crossing sample %lld)\n", erst + static_cast<double>(j), static_cast<long long>(t[j]));
      ++r.fehlend;
      continue;
    }
    r.spitze = std::max(r.spitze, wert);
    r.schlimmste = std::max<int64_t>(r.schlimmste, std::llabs(best - t[j]));
  }
  return r;
}
}  // namespace

int main() {
  {  // (a) the transport starts before, at and inside the tempo changes of the clip
    for (const double von : {0.0, 60.0, 70.0, 110.0}) {
      char n[80];
      std::snprintf(n, sizeof n, "test_kern_arr_tempo_karte_audio_a%d", static_cast<int>(von));
      Aufbau a(n);
      const Ergebnis r = messe_start(a, von, CLIP_START + CLIP_LAENGE);
      std::printf("a: start %.0f: %d impulses checked, %d not found at their beat, the worst offset is %lld samples, peak %.4f\n", von, r.geprueft, r.fehlend,
                  static_cast<long long>(r.schlimmste), r.spitze);
      PRUEF(r.geprueft >= 20);
      PRUEF(r.fehlend == 0);
      PRUEF(r.schlimmste <= 1);
    }
  }
  {  // (b) the error of the one-tempo entry that the map replaces, for the start at 70 (printed, no verdict: the old code is gone)
    const cdj::Karte ref = referenz();
    const double alt = 14.0 * 60.0 / 140.0;   // the old entry: the 14 beats since the clip start at the tempo of the start
    const double neu = (ref.sample_at(70.0) - ref.sample_at(CLIP_START)) / 48000.0;
    std::printf("b: start 70: the old entry puts the clip start %.4f s before the start, the map %.4f s: the impulse of beat 71 was off by %.4f s\n", alt, neu, neu - alt);
    PRUEF(std::fabs((neu - alt) - 0.6044) < 1e-3);
  }
  PRUEF_ENDE();
}

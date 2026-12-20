// Live stream compressor (strom/<n>/komp/*): the kern reports its gain reduction and its stage levels, like the channel compressor of a container.
// A kit stream (stream 5, a constant 0.8 sound of 10000 frames, three hits) runs through the compressor; the events are read from the kern's event ring.
//  M1 compressor off: no /zustand/komp and no /e/stufe_pegel for erz/5 (negative control, the whole run)
//  M2 compressor on (threshold -20 dB, ratio 4): Ereignis::KOMP with pfad "erz/5" at 10 Hz (one per 4800 samples, give or take one block), nothing for another stream,
//     all values finite and >= 0, and the largest one is a real reduction (> 6 dB while the hit sounds)
//  M3 the same run reports Ereignis::STUFE_PEGEL "komp/erz/5": the highest input is the hit (> -10 dBFS), and some report during a hit has its output peak at least 6 dB below its input
//     (the first report of a hit holds the attack, so it is the lowest ratio of out to in that counts, not the first)
//  M4 switched off again: the stream ends, no event of erz/5 in the last stretch (the fade-out of 480 samples is long over)
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <memory>
#include <string>
#include <vector>

#include "arr_run.h"
#include "cypherdj/generator.h"
#include "cypherdj/kit.h"
#include "check.h"

bool g_waechter = false;

namespace cdj {
struct KernPruefZugang {   // friend of Kern (tests only, declared in core.h): the Erzeuger
  static Erzeuger& erz(Kern& k) { return *k.erz_; }
};
}  // namespace cdj

static constexpr double SPB = 22500.0;   // samples per beat at 128 bpm
static constexpr int64_t ENDE_AUS = static_cast<int64_t>(10.0 * SPB);   // the compressor is switched off here
static constexpr int64_t ENDE = ENDE_AUS + 48000;

struct Mess {
  std::vector<cdj::Ereignis> komp, stufe;
  int fremd = 0;   // events of a stream other than erz/5
};

static Mess fahre(const std::string& ab, const char* name, bool an) {
  arr35::Lauf x(ab, name);
  auto kit = std::make_unique<cdj::Kit>();
  cdj::KitKlang& kl = kit->klang[0];
  kl.name = "x:0";
  kl.frames = 10000;
  kl.ende = 10000;
  kl.geteilt = std::make_shared<std::vector<float>>(static_cast<size_t>(kl.frames) * 2, 0.8f);
  kit->n = 1;
  cdj::Erzeuger& erz = cdj::KernPruefZugang::erz(*x.kern);
  erz.setze_strom(5, kit.get());
  auto f = std::make_unique<cdj::ErzFenster>();
  f->strom = 5;
  f->sendung = 1;
  f->ab_beat = 0.0;
  f->bis_beat = 64.0;
  for (int i = 0; i < 3; ++i) f->ev[f->n++] = cdj::ErzEv{6.0 + i, 0, 1, 1.0f};
  erz.fenster(*f, 0.0);
  if (an) {
    x.teil("strom/5/komp/an", 1.0f, 0.0, 0.0);
    x.teil("strom/5/komp/schwelle", -20.0f, 0.0, 0.0);
    x.teil("strom/5/komp/ratio", 4.0f, 0.0, 0.0);
  }
  x.start(0.0, 0);
  bool aus_gesendet = false;
  while (x.kern->sample() < ENDE) {
    const int64_t n0 = x.kern->sample();
    if (an && !aus_gesendet && n0 >= ENDE_AUS) {
      x.teil("strom/5/komp/an", 0.0f, 0.0, 0.0);
      aus_gesendet = true;
    }
    x.lauf(n0 + k35::N);
  }
  Mess m;
  for (const cdj::Ereignis& e : x.ev) {
    const bool k = e.art == cdj::Ereignis::KOMP, s = e.art == cdj::Ereignis::STUFE_PEGEL;
    if (!k && !s) continue;
    const bool unser = std::strcmp(e.pfad, k ? "erz/5" : "komp/erz/5") == 0;
    if (!unser) {
      // the containers' own channel compressors are off in this test: anything else that reports is a stray
      if (std::strncmp(e.pfad, "erz/", 4) == 0 || std::strncmp(e.pfad, "komp/erz/", 9) == 0) ++m.fremd;
      continue;
    }
    (k ? m.komp : m.stufe).push_back(e);
  }
  erz.setze_strom(5, nullptr);   // the kit dies after the Kern's Erzeuger stops using it
  return m;
}

int main() {
  k35::Arbeitsbestand arb("test_kern_strom_komp_meldung_ab");
  const std::string ab = arb.pfad;
  // M1
  {
    Mess m = fahre(ab, "test_kern_strom_komp_meldung_m1", false);
    std::printf("M1: off: %zu komp events, %zu stage-level events\n", m.komp.size(), m.stufe.size());
    PRUEF(m.komp.empty() && m.stufe.empty());
  }
  Mess m = fahre(ab, "test_kern_strom_komp_meldung_m2", true);
  // M2
  {
    float gross = 0.0f;
    int ok = 0, davor = 0;
    for (const cdj::Ereignis& e : m.komp) {
      PRUEF(std::isfinite(e.wert) && e.wert >= 0.0f);
      gross = std::max(gross, e.wert);
      if (e.sample < ENDE_AUS) ++davor;
      ++ok;
    }
    std::printf("M2: %d komp events (%d while on), largest reduction %.2f dB, strays %d\n", ok, davor, gross, m.fremd);
    PRUEF(m.fremd == 0);
    // switched on at the start, off at ENDE_AUS: one event per 4800 samples while it runs, the fade-out adds at most one
    const int erwartet = static_cast<int>(ENDE_AUS / 4800);
    PRUEF(davor >= erwartet - 3 && davor <= erwartet + 1);
    PRUEF(gross > 6.0f);
  }
  // M3
  {
    float ein_max = -200.0f, beste = 0.0f;   // beste: the smallest aus - ein among the reports that carry a hit
    for (const cdj::Ereignis& e : m.stufe) {
      PRUEF(std::isfinite(e.pegel[0]) && std::isfinite(e.pegel[1]));
      ein_max = std::max(ein_max, e.pegel[0]);
      if (e.pegel[0] > -10.0f) beste = std::min(beste, e.pegel[1] - e.pegel[0]);
    }
    std::printf("M3: %zu stage-level events, highest input %.2f dBFS, strongest drop input to output %.2f dB\n", m.stufe.size(), ein_max, beste);
    PRUEF(!m.stufe.empty());
    PRUEF(ein_max > -10.0f);
    PRUEF(beste < -6.0f);
  }
  // M4
  {
    int spaet = 0;
    for (const cdj::Ereignis& e : m.komp) if (e.sample > ENDE_AUS + 4800) ++spaet;
    for (const cdj::Ereignis& e : m.stufe) if (e.sample > ENDE_AUS + 4800) ++spaet;
    std::printf("M4: %d events after the switch-off plus one period\n", spaet);
    PRUEF(spaet == 0);
  }
  PRUEF_ENDE();
}

// The fader loop of a strip whose gains stand still (mischen_spur, summe_fest / spitze_fest / send_fest) against the sample loop. A course on spur/<n>/mute that repeats
// the value of the row forces the sample loop and changes nothing else, so both runs must be bit-equal: the output, the peaks and the sends into a return.
// Cases: plain tracks, fader and pan off centre, a muted track, solo, a group in between with its own mute fade, a send post and pre fader, block lengths off the vector width.
#include <cstdio>
#include <cstring>
#include <functional>
#include <memory>
#include <string>
#include <vector>

#include "arr_build.h"
#include "cypherdj/arrangement.h"
#include "check.h"

using namespace arrtest;
using cdj::ArrArt;

static constexpr int N = 5;
static constexpr int64_t BIS = 60000;

struct Lauf {
  std::vector<float> l, r;
  float spitze[N + 2] = {};
};

static Lauf spiele(const Audio& a, const Audio& b, bool langsam, bool pre, const std::vector<std::pair<std::string, float>>& regler, const std::function<void(Treiber&, int64_t)>& tue = {}) {
  auto t_ = std::make_unique<Treiber>();
  Treiber& t = *t_;
  Bau bau(1);
  for (int sp = 1; sp <= N; ++sp) {
    const std::string id = "c" + std::to_string(sp);
    bau.spur(sp, ArrArt::audio).clip(sp, id.c_str(), 0.0, 8.0, sp % 2 ? &a.a : &b.a);
  }
  bau.ausgang(4, 1).ausgang(5, 1);
  bau.s->ret_da[0] = true;
  bau.s->ret_pre[0] = pre;
  std::vector<int> stumm;
  std::vector<std::vector<float>> wert(N, std::vector<float>(256, 0.0f));
  for (int sp = 1; sp <= N; ++sp) stumm.push_back(t.tab.suche(("spur/" + std::to_string(sp) + "/mute").c_str()));
  for (const auto& [pfad, w] : regler) {
    const int z = t.tab.suche(pfad.c_str());
    PRUEF(z >= 0);
    t.arr.setze_sofort(z, w);
    for (int sp = 0; sp < N; ++sp)
      if (z == stumm[sp]) wert[sp].assign(256, w);
  }
  t.laden(bau.fertig());
  t.arr.start(0.0, 0, false, 0, 537, 256, t.k);
  t.vor_block = [&](int64_t s) {
    if (tue) tue(t, s);
    if (langsam)
      for (int sp = 0; sp < N; ++sp) t.arr.verlauf(stumm[sp], wert[sp].data());
  };
  t.lauf(BIS);
  Lauf e;
  e.l = t.l;
  e.r = t.r;
  for (int sp = 0; sp < N; ++sp) e.spitze[sp] = t.arr.spitze_lesen(sp);
  e.spitze[N] = t.arr.spitze_gruppe_lesen(0);
  e.spitze[N + 1] = t.arr.spitze_ret_lesen(0);
  return e;
}

static bool gleich(const std::vector<float>& a, const std::vector<float>& b) { return a.size() == b.size() && std::memcmp(a.data(), b.data(), a.size() * sizeof(float)) == 0; }

int main() {
  const auto a = Audio::sinus(200000, 441.7, 0.31f);
  const auto b = Audio::sinus(200000, 97.3, 0.47f);
  using R = std::vector<std::pair<std::string, float>>;
  const struct { const char* name; R regler; bool pre; } faelle[] = {
      {"plain", {}, false},
      {"fader and pan", {{"spur/1/fader", -7.3f}, {"spur/2/pan", 0.37f}, {"spur/3/pan", -0.81f}, {"spur/4/fader", 2.9f}}, false},
      {"mute", {{"spur/2/mute", 1.0f}}, false},
      {"solo", {{"spur/3/solo", 1.0f}}, false},
      {"group solo", {{"grp/1/solo", 1.0f}, {"grp/1/fader", -3.1f}}, false},
      {"send post", {{"spur/1/send/1", -9.1f}, {"spur/4/send/1", -4.7f}, {"spur/1/fader", -5.0f}, {"spur/4/pan", 0.6f}, {"grp/1/pan", -0.2f}}, false},
      {"send pre", {{"spur/1/send/1", -9.1f}, {"spur/5/send/1", -4.7f}, {"spur/1/fader", -200.0f}, {"spur/5/pan", 0.6f}}, true},
  };
  std::vector<float> plain;
  for (const auto& f : faelle) {
    const Lauf schnell = spiele(*a, *b, false, f.pre, f.regler), langsam = spiele(*a, *b, true, f.pre, f.regler);
    double e = 0.0;
    for (float x : schnell.l) e += static_cast<double>(x) * x;
    std::printf("%s: energy %.1f\n", f.name, e);
    PRUEF(e > 1.0);
    PRUEF(gleich(schnell.l, langsam.l) && gleich(schnell.r, langsam.r));
    PRUEF(std::memcmp(schnell.spitze, langsam.spitze, sizeof schnell.spitze) == 0);
    if (plain.empty()) plain = schnell.l;
    else PRUEF(!gleich(plain, schnell.l));   // the case reaches the output
  }
  {   // a group muted while its members send: the fade of the group is a course per sample, a mute of a track in the middle of the run starts the sample loop and ends in the fast one
    const R r = {{"spur/4/send/1", -6.0f}, {"spur/1/send/1", -12.0f}};
    const auto tue = [](Treiber& t, int64_t s) {
      if (s == 256 * 150) t.arr.setze_sofort(t.tab.suche("grp/1/mute"), 1.0f);
      if (s == 256 * 190) t.arr.setze_sofort(t.tab.suche("spur/3/fader"), -11.0f);
    };
    const Lauf schnell = spiele(*a, *b, false, false, r, tue), langsam = spiele(*a, *b, true, false, r, tue);
    PRUEF(gleich(schnell.l, langsam.l) && gleich(schnell.r, langsam.r));
    PRUEF(!gleich(plain, schnell.l));
  }
  std::printf("ok\n");
  return 0;
}

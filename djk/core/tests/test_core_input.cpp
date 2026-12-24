// An audio input as the source of a place (/k/container/input plus /k/container/quelle art 3, spec 2026-12-23 I1). Real kernel, mixer and strips,
// the recorder in front of the fader reads what the strip made of its input.
// Cases:
//   1 a place with a player (A), a module place (E) and the last one (H) hear exactly their pair: the recording in front of the fader is the pair, sample for sample
//   2 a pair change on a sounding input: no step larger than the 480-sample blend allows, the old pair ramps out before the new one ramps in
//   3 art 3 back to 1 closes the player strip, as after a module
//   4 a missing port, NaN and infinity give silence, a wild value is clamped to 8
//   5 no allocation in the cycle, including the pair change
//   6 refusals: the loop player place, a pair the console does not have, an offset out of range, a delay above 100 ms, art 4, Stop Cypher
//   7 the recording offset of the input shifts the recording window of that place by that many samples
#include <algorithm>
#include <cstdlib>
#include <limits>
#include <new>

#include "cypherdj/capture.h"
#include "core35.h"

bool g_waechter = false;
static long g_allokationen = 0;
void* operator new(std::size_t n) {
  if (g_waechter) ++g_allokationen;
  void* p = std::malloc(n ? n : 1);
  if (!p) throw std::bad_alloc();
  return p;
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, std::size_t) noexcept { std::free(p); }

using namespace k35;

namespace {
constexpr int PLAYER = cdj::Kern::CONTAINER_ART_PLAYER, INPUT = cdj::Kern::CONTAINER_ART_INPUT;
const char* MID = "a2a0000000000e01";

// A sample that names its index, so a shift of one sample shows: exact in float, never zero.
float wert(int64_t s, int seite) { return static_cast<float>((s * (seite ? 7 : 3)) % 997 + 1) / 4096.0f; }

int64_t input_setzen(Lauf& x, int platz, int paar, int versatz = 0, int verzoegerung = 0, const char* quelle = "andreas") {
  cdj::Befehl b = x.neu(cdj::Befehl::CONTAINER_INPUT, quelle);
  b.nr = platz;
  b.an = paar;
  b.versatz_f = versatz;
  b.fassung = verzoegerung;
  return x.sende(b);
}
int64_t art_setzen(Lauf& x, int platz, int art, const char* quelle = "andreas") {
  cdj::Befehl b = x.neu(cdj::Befehl::CONTAINER_QUELLE, quelle);
  b.nr = platz;
  b.an = art;
  return x.sende(b);
}
void quellen(Lauf& x, int paar) {
  x.ein_quelle[paar] = [](int64_t s) { return wert(s, 0); };
  x.ein_quelle_r[paar] = [](int64_t s) { return wert(s, 1); };
}
// A recording of 4 beats (beats 4..8) in front of the fader of `platz`, asked for at beat 2; runs to beat 12.
struct Aufnahme {
  std::vector<float> daten;
  int64_t ab_sample = -1;
  int32_t versatz = -1;
};
cdj::Mitschnitt* bestelle(Lauf& x, int platz) {
  auto* mt = new cdj::Mitschnitt();
  std::snprintf(mt->name, sizeof mt->name, "rec%d", platz);
  mt->beats = 4;
  mt->frames = 4 * SPB;
  mt->daten.assign(static_cast<size_t>(mt->frames) * 2, -999.0f);
  mt->abgriff = static_cast<int8_t>(cdj::MITSCHNITT_CONTAINER1 + platz - 1);
  mt->vor_fader = true;
  cdj::Befehl b = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
  b.nr = 1;
  b.zeiger = mt;
  x.sende(b);
  return mt;
}
Aufnahme hole(cdj::Mitschnitt* mt) {
  PRUEF(mt->gefuellt == mt->frames);
  Aufnahme a{mt->daten, mt->ab_sample, mt->versatz};
  delete mt;
  return a;
}
}  // namespace

int main() {
  Arbeitsbestand ab("test_kern_input");
  traeger(ab.pfad, MID, "--ohne-klick --freq 20 --traeger 0.9");

  {  // 1 and 5: the strip gets exactly the pair, on a deck place, a module place and the last place
    for (const int platz : {1, 5, cdj::PULT_PLACES - 1}) {
      Lauf x(ab.pfad);
      quellen(x, 2);
      const int64_t q1 = input_setzen(x, platz, 2);
      const int64_t q2 = art_setzen(x, platz, INPUT);
      x.zyklen(2 * SPB);
      PRUEF(x.quittung(q1, 1) && x.quittung(q1, 3) && !x.quittung(q1, 6));
      PRUEF(x.quittung(q2, 1) && x.quittung(q2, 3) && !x.quittung(q2, 6));
      PRUEF(x.kern->container_art(platz - 1) == INPUT);
      PRUEF(x.kern->container_gewicht_input(platz - 1) == cdj::CONTAINER_BLENDE);
      cdj::Mitschnitt* mt = bestelle(x, platz);
      g_allokationen = 0;
      x.bewachen = true;
      x.zyklen(12 * SPB);
      x.bewachen = false;
      PRUEF(g_allokationen == 0);
      const Aufnahme a = hole(mt);
      PRUEF(a.ab_sample == 4 * SPB && a.versatz == 0);
      long falsch = 0;
      for (int64_t i = 0; i < 4 * SPB; ++i)
        if (a.daten[2 * i] != wert(a.ab_sample + i, 0) || a.daten[2 * i + 1] != wert(a.ab_sample + i, 1)) ++falsch;
      std::printf("1: place %d: %ld of %lld frames differ from the pair\n", platz, falsch, static_cast<long long>(4 * SPB));
      PRUEF(falsch == 0);
      const auto ev = x.alle(cdj::Ereignis::CONTAINER_QUELLE);
      PRUEF(ev.size() == 1 && ev[0].deck == platz && ev[0].status == INPUT);
    }
  }
  {  // 2 and 5: a pair change blends out and in, no click
    Lauf x(ab.pfad);
    x.ein_quelle[1] = [](int64_t) { return 0.5f; };
    x.ein_quelle[3] = [](int64_t) { return -0.25f; };
    input_setzen(x, 1, 1);
    art_setzen(x, 1, INPUT);
    x.zyklen(2 * SPB);
    cdj::Mitschnitt* mt = bestelle(x, 1);
    x.zyklen(5 * SPB);
    input_setzen(x, 1, 3);
    g_allokationen = 0;
    x.bewachen = true;
    x.zyklen(12 * SPB);
    x.bewachen = false;
    PRUEF(g_allokationen == 0);
    const Aufnahme a = hole(mt);
    float schritt = 0.0f;
    int64_t null_frames = 0;
    for (int64_t i = 1; i < 4 * SPB; ++i) {
      schritt = std::max(schritt, std::fabs(a.daten[2 * i] - a.daten[2 * (i - 1)]));
      if (a.daten[2 * i] == 0.0f) ++null_frames;
    }
    std::printf("2: largest step %.6f, first %.3f, last %.3f, zero frames %lld\n", schritt, a.daten[0], a.daten[2 * (4 * SPB - 1)], static_cast<long long>(null_frames));
    PRUEF(a.daten[0] == 0.5f && a.daten[2 * (4 * SPB - 1)] == -0.25f);
    PRUEF(schritt <= 0.5f / cdj::CONTAINER_BLENDE + 1e-6f);
    PRUEF(null_frames == 1);   // the old pair is completely out before the new one comes in
  }
  {  // 3 art 3 -> 1 closes the strip of a loaded player
    Lauf x(ab.pfad);
    quellen(x, 1);
    x.laden(1, MID);
    input_setzen(x, 1, 1);
    art_setzen(x, 1, INPUT);
    x.zyklen(2 * SPB);
    x.teil("deck/1/fader", 0.0f, 0.0, 0.0, "andreas");
    x.zyklen(3 * SPB);
    PRUEF(x.wert("deck/1/fader") == 0.0);
    art_setzen(x, 1, PLAYER);
    x.zyklen(4 * SPB);
    std::printf("3: fader after input -> player: %.1f dB\n", x.wert("deck/1/fader"));
    PRUEF(x.wert("deck/1/fader") <= -199.0);
  }
  {  // 4 silence for a missing port and for numbers that are none, a clamp for wild ones
    Lauf x(ab.pfad);
    x.ein_quelle[1] = [](int64_t s) {
      return s % 4 == 0 ? std::numeric_limits<float>::quiet_NaN() : s % 4 == 1 ? std::numeric_limits<float>::infinity() : s % 4 == 2 ? 100.0f : -100.0f;
    };
    input_setzen(x, 1, 1);
    art_setzen(x, 1, INPUT);
    input_setzen(x, 5, 4);   // pair 4 has no port in this run
    art_setzen(x, 5, INPUT);
    x.zyklen(2 * SPB);
    cdj::Mitschnitt* m1 = bestelle(x, 1);
    cdj::Mitschnitt* m5 = bestelle(x, 5);
    x.zyklen(12 * SPB);
    const Aufnahme a = hole(m1), b = hole(m5);
    long falsch = 0, laut = 0;
    for (int64_t i = 0; i < 4 * SPB; ++i) {
      const int64_t s = a.ab_sample + i;
      const float soll = s % 4 == 2 ? 8.0f : s % 4 == 3 ? -8.0f : 0.0f;
      if (a.daten[2 * i] != soll || a.daten[2 * i + 1] != soll) ++falsch;
      if (b.daten[2 * i] != 0.0f || b.daten[2 * i + 1] != 0.0f) ++laut;
    }
    std::printf("4: %ld frames off the expectation, %ld frames not silent on the pair without a port\n", falsch, laut);
    PRUEF(falsch == 0);
    PRUEF(laut == 0);
  }
  {  // 6 refusals
    Lauf x(ab.pfad);
    const int lp = cdj::PULT_PLACES;   // the loop player is the last place
    PRUEF(cdj::kind_of_place(lp) == cdj::PultPlaceKind::loops);
    const int64_t a = input_setzen(x, lp, 1), b = art_setzen(x, lp, INPUT), c = input_setzen(x, 1, cdj::EIN_PAARE + 1), d = input_setzen(x, 0, 1),
                  e = input_setzen(x, 1, 1, 48001), f = input_setzen(x, 1, 1, 0, 4801), g = art_setzen(x, 1, INPUT + 1), h = input_setzen(x, 1, -1);
    x.zyklen(SPB);
    for (const int64_t id : {a, b, c, d, e, f, g, h}) {
      const Q* q = x.quittung(id, 6);
      PRUEF(q && q->grund == "ausserhalb_bereich");
      PRUEF(!x.quittung(id, 3));
    }
    PRUEF(x.kern->container_art(0) == PLAYER && x.kern->container_art(lp - 1) == PLAYER);
    const int64_t ok = input_setzen(x, 1, 0);   // pair 0: no device, allowed and silent
    x.zyklen(2 * SPB);
    PRUEF(x.quittung(ok, 3));
    x.sende(x.neu(cdj::Befehl::KI_STOPP, "andreas"));
    x.zyklen(3 * SPB);
    const int64_t i = input_setzen(x, 1, 1, 0, 0, "cypher");
    x.zyklen(4 * SPB);
    const Q* q = x.quittung(i, 6);
    PRUEF(q && q->grund == "ki_gestoppt");
  }
  {  // 7 the recording offset of the input
    Lauf x(ab.pfad);
    quellen(x, 1);
    constexpr int VERSATZ = 300;
    input_setzen(x, 1, 1, VERSATZ);
    art_setzen(x, 1, INPUT);
    x.zyklen(2 * SPB);
    cdj::Mitschnitt* mt = bestelle(x, 1);
    x.zyklen(12 * SPB);
    const Aufnahme a = hole(mt);
    PRUEF(a.versatz == VERSATZ && a.ab_sample == 4 * SPB + VERSATZ);
    long falsch = 0;
    for (int64_t i = 0; i < 4 * SPB; ++i)
      if (a.daten[2 * i] != wert(4 * SPB + VERSATZ + i, 0)) ++falsch;
    std::printf("7: offset %d: %ld frames differ\n", a.versatz, falsch);
    PRUEF(falsch == 0);
  }
  {  // 8 the channel level: a strip that hears an input reports like any strip, on a deck with an empty player and on a module place
    Lauf x(ab.pfad);
    x.ein_quelle[2] = [](int64_t s) { return s % 2 ? 0.5f : -0.5f; };
    for (const int platz : {1, 5}) {
      input_setzen(x, platz, 2);
      art_setzen(x, platz, INPUT);
    }
    x.zyklen(SPB);
    x.teil("deck/1/fader", 0.0f, 0.0, 0.0, "andreas");   // the level is read behind the fader
    x.teil("place/5/fader", 0.0f, 0.0, 0.0, "andreas");
    x.zyklen(2 * SPB);
    const auto laut = [&](const char* pfad, size_t ab_index) {
      float sp = -200.0f;
      long n = 0;
      const auto ev = x.alle(cdj::Ereignis::PEGEL);
      for (size_t i = ab_index; i < ev.size(); ++i)
        if (!std::strcmp(ev[i].pfad, pfad)) {
          sp = std::max(sp, ev[i].pegel[0]);
          ++n;
        }
      return std::pair<long, float>(n, sp);
    };
    for (const char* pfad : {"deck/1", "place/5"}) {
      const auto [n, sp] = laut(pfad, 0);
      std::printf("8: %s: %ld reports, peak %.1f dB\n", pfad, n, sp);
      PRUEF(n > 0 && sp > -20.0f);
    }
    PRUEF(laut("deck/2", 0).first == 0);   // an empty deck without an input stays silent
    art_setzen(x, 1, PLAYER);
    x.zyklen(3 * SPB);
    const size_t ab_index = x.alle(cdj::Ereignis::PEGEL).size();
    x.zyklen(5 * SPB);
    PRUEF(laut("deck/1", ab_index).first == 0);   // back on the empty player: no level any more
    PRUEF(laut("place/5", ab_index).first > 0);
  }
  PRUEF_ENDE();
}

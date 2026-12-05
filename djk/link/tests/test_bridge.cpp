// The bridge's logic against the stand-in session, fed by a real tempo map (cdj::Karte).
#include <cmath>
#include <cstdint>
#include <cstdio>

#include "mock_session.h"
#include "bridge.h"
#include "cypherdj/clock.h"

using namespace cdj::link;

static int fehler = 0;
#define PRUEFE(cond, ...)                                  \
  do {                                                     \
    if (!(cond)) {                                         \
      std::fprintf(stderr, "FAIL %s:%d %s: ", __FILE__, __LINE__, #cond); \
      std::fprintf(stderr, __VA_ARGS__);                   \
      std::fputc('\n', stderr);                            \
      ++fehler;                                            \
    }                                                      \
  } while (0)

constexpr int ZYKLUS = 256;
constexpr int64_t T_START_NS = 5000000000LL;  // arbitrary CLOCK_MONOTONIC reading of the core's sample 0

// One core: a map, its cycle counter and the /uhr stream built as core.cpp does it.
struct Kern {
  cdj::Karte karte;
  int64_t t_start_ns;
  int64_t n0 = 0;
  explicit Kern(double bpm, int64_t t0 = T_START_NS) : karte(bpm, 0), t_start_ns(t0) {}
  int64_t mono_ns(int64_t sample) const { return t_start_ns + (int64_t)std::llround((double)sample * 1e9 / cdj::RATE); }
  // Sends the /uhr of the current cycle and returns the host time at which the bridge steps (100 us later).
  int64_t zyklus(Bruecke& b) {
    const int64_t mono = mono_ns(n0);
    b.uhr(n0, mono, karte.beat_at((double)n0), karte.bpm_at((double)n0), karte.k_at((double)n0));
    n0 += ZYKLUS;
    return mono / 1000 + 100;
  }
  // The core beat at the host time t_us (ns resolution), for constant tempo or ramp alike.
  double beat_bei_us(double t_us) const { return karte.beat_at((t_us * 1000.0 - (double)t_start_ns) * cdj::RATE / 1e9); }
};

static void schritt(Bruecke& b, AttrappeSitzung& s, int64_t t) {
  s.setze_jetzt(t);
  b.schritt(t);
}

static double bar_phase(double beat) { return beat - 4.0 * std::floor(beat / 4.0); }

static void fall_a_konstant() {
  AttrappeSitzung s;
  Bruecke b(s);
  Kern k(128.0);
  b.an(true);
  double maxd = 0;
  for (int i = 0; i < 600 * 48000 / ZYKLUS; ++i) {
    const int64_t t = k.zyklus(b);
    schritt(b, s, t);
    maxd = std::fmax(maxd, std::fabs(s.lesen(t).beat - k.beat_bei_us((double)t)));
  }
  PRUEFE(maxd < 1e-6, "max beat difference %g", maxd);
  PRUEFE(s.commits().size() == 1, "commits %zu", s.commits().size());
  PRUEFE(std::fabs(s.tempo() - 128.0) < 1e-9, "tempo %g", s.tempo());
}

static void fall_b_takt() {
  AttrappeSitzung s;
  Bruecke b(s);
  Kern k(128.0);
  b.an(true);
  for (int i = 0; i < 4000; ++i) schritt(b, s, k.zyklus(b));
  // Host time of a core bar one (beat multiple of 4) well after the start.
  const double sample = k.karte.sample_at(4.0 * 100);
  const double t_us = ((double)k.t_start_ns + sample * 1e9 / cdj::RATE) / 1000.0;
  const double ph = bar_phase(s.beat_bei((int64_t)std::llround(t_us)));
  const double d = std::fmin(ph, 4.0 - ph);
  PRUEFE(d < 1e-6, "session phase at a core bar one: %g", ph);
}

static void fall_c_rampe() {
  AttrappeSitzung s;
  Bruecke b(s);
  Kern k(128.0);
  b.an(true);
  PRUEFE(k.karte.rampe(8.0, 140.0, 4.0), "ramp 1");
  PRUEFE(k.karte.rampe(12.0, 100.0, 4.0), "ramp 2");
  const double t_r0 = k.karte.sample_at(8.0) / cdj::RATE;   // seconds after start
  const double t_r1 = k.karte.sample_at(16.0) / cdj::RATE;
  const int64_t ende_us = (int64_t)((double)k.t_start_ns / 1000.0 + t_r1 * 1e6);
  size_t commits_vor = 0, commits_ende = 0, commits_nach = 0;
  int64_t letzter = -1;
  size_t ramp_commits = 0;
  bool ok_schritt = true;
  for (int i = 0; i < (int)((t_r1 + 6.0) * 48000 / ZYKLUS); ++i) {
    const int64_t t = k.zyklus(b);
    const size_t vor = s.commits().size();
    schritt(b, s, t);
    const bool commit = s.commits().size() > vor;
    const double rel = (double)(t - (int64_t)(k.t_start_ns / 1000)) / 1e6;
    if (commit) {
      if (letzter >= 0 && t - letzter < 20000) ok_schritt = false;
      letzter = t;
      // right after a commit both errors are within the bounds
      const SitzungsStand ss = s.lesen(t);
      const double bk = k.beat_bei_us((double)t);
      const double tk = k.karte.bpm_at(((double)t * 1000.0 - (double)k.t_start_ns) * cdj::RATE / 1e9);
      if (std::fabs(ss.tempo - tk) > 0.01 || std::fabs(ss.beat - bk) * 60000.0 / tk > 0.5) ok_schritt = false;
      if (rel >= t_r0 && rel <= t_r1 + 0.1) ++ramp_commits;
    }
    if (t >= ende_us + 100000) {
      // 100 ms after the ramp end
      const SitzungsStand ss = s.lesen(t);
      const double tk = k.karte.bpm_at(((double)t * 1000.0 - (double)k.t_start_ns) * cdj::RATE / 1e9);
      PRUEFE(std::fabs(ss.tempo - tk) <= 0.01, "tempo error %g after the ramp", std::fabs(ss.tempo - tk));
      if (commit) ++commits_nach;
      if (t >= ende_us + 100000 + 1) ++commits_ende;
    } else if (commit) {
      ++commits_vor;
    }
  }
  PRUEFE(ok_schritt, "commits at least 20 ms apart and exact at the commit");
  PRUEFE((double)ramp_commits <= (t_r1 + 0.1 - t_r0) / 0.020 + 2, "ramp commits %zu", ramp_commits);
  PRUEFE(ramp_commits > 10, "the ramp was followed (%zu commits)", ramp_commits);
  PRUEFE(commits_nach == 0, "commits after 100 ms past the ramp end: %zu", commits_nach);
  (void)commits_vor;
  (void)commits_ende;
}

static void fall_d_fremd() {
  AttrappeSitzung s;
  Bruecke b(s);
  Kern k(128.0);
  b.an(true);
  int64_t t = 0;
  for (int i = 0; i < 400; ++i) schritt(b, s, t = k.zyklus(b));
  const size_t n = s.commits().size();
  s.fremd(90.0, t + 1000);
  PRUEFE(std::fabs(s.tempo() - 90.0) < 1e-9, "foreign tempo");
  schritt(b, s, t = k.zyklus(b));  // the same cycle time order: next cycle
  PRUEFE(s.commits().size() == n + 1, "commits %zu, expected %zu", s.commits().size(), n + 1);
  PRUEFE(std::fabs(s.tempo() - 128.0) < 1e-9, "tempo after the correction %g", s.tempo());
  const Stand st = b.stand(t);
  PRUEFE(std::fabs(st.tempo_fehler_bpm - 38.0) < 0.5, "reported tempo error %g", st.tempo_fehler_bpm);
}

static void fall_e_neustart() {
  AttrappeSitzung s;
  Bruecke b(s);
  Kern k(128.0);
  b.an(true);
  int64_t t = 0;
  for (int i = 0; i < 400; ++i) schritt(b, s, t = k.zyklus(b));
  const size_t n = s.commits().size();
  // 3 s without /uhr: no commit, the core counts as gone
  for (int64_t u = t + 100000; u <= t + 3000000; u += 5333) schritt(b, s, u);
  PRUEFE(s.commits().size() == n, "commits while silent: %zu", s.commits().size() - n);
  PRUEFE(!b.stand(t + 3000000).kern, "kern must be false while silent");
  // a fresh core: sample 0, beat 0, other tempo, later start
  b.neustart();
  Kern neu(120.0, k.t_start_ns + 10000000000LL);
  for (int i = 0; i < 400; ++i) schritt(b, s, t = neu.zyklus(b));
  PRUEFE(s.commits().size() == n + 1, "commits after the restart: %zu", s.commits().size() - n);
  PRUEFE(std::fabs(s.tempo() - 120.0) < 1e-9, "tempo %g", s.tempo());
  PRUEFE(std::fabs(s.lesen(t).beat - neu.beat_bei_us((double)t)) < 1e-6, "session follows the new axis");
  PRUEFE(b.stand(t).kern, "kern true again");
}

static void fall_f_aus() {
  AttrappeSitzung s;
  Bruecke b(s);
  Kern k(128.0);
  b.an(true);
  int64_t t = 0;
  for (int i = 0; i < 100; ++i) schritt(b, s, t = k.zyklus(b));
  PRUEFE(b.ist_an() && s.ist_an(), "on");
  b.an(false);
  PRUEFE(!b.ist_an(), "off leaves the session");
  const size_t n = s.commits().size();
  s.fremd(60.0, t);
  for (int i = 0; i < 100; ++i) schritt(b, s, t = k.zyklus(b));
  PRUEFE(s.commits().size() == n, "no commit while off");
  b.an(true);
  schritt(b, s, t = k.zyklus(b));
  PRUEFE(s.commits().size() == n + 1, "on again commits once at the next step");
  for (int i = 0; i < 100; ++i) schritt(b, s, t = k.zyklus(b));
  PRUEFE(s.commits().size() == n + 1, "and no more");
}

static void fall_g_latenz() {
  AttrappeSitzung s;
  Bruecke b(s);
  Kern k(128.0);
  b.an(true);
  b.vorhalt(480);
  b.geraet_us(5000);
  PRUEFE(b.latenz_us() == 15000, "latency %lld", (long long)b.latenz_us());
  int64_t t = 0;
  for (int i = 0; i < 400; ++i) schritt(b, s, t = k.zyklus(b));
  const double erwartet = k.beat_bei_us((double)t - 15000.0);
  PRUEFE(std::fabs(s.lesen(t).beat - erwartet) < 1e-6, "session beat %.9f, core beat 15 ms ago %.9f", s.lesen(t).beat, erwartet);
}

static void fall_h_alt() {
  AttrappeSitzung s;
  Bruecke b(s);
  Kern k(128.0);
  b.an(true);
  const int64_t t = k.zyklus(b);
  schritt(b, s, t + 1500000);  // the newest /uhr is 1.5 s old
  PRUEFE(s.commits().empty(), "no commit on an old /uhr");
  PRUEFE(!b.stand(t + 1500000).kern, "kern false");
  schritt(b, s, t + 900000);  // 0.9 s old is still good
  PRUEFE(s.commits().size() == 1, "a /uhr 0.9 s old still counts");
}

int main() {
  fall_a_konstant();
  fall_b_takt();
  fall_c_rampe();
  fall_d_fremd();
  fall_e_neustart();
  fall_f_aus();
  fall_g_latenz();
  fall_h_alt();
  if (fehler) return 1;
  std::puts("test_bruecke: ok");
  return 0;
}

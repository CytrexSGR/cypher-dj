// FX3 after-sound (2026-12-16, Andreas: FX3 used on deck 4, then closed; the master kept playing rhythmic sixteenths at 131 BPM,
// about -34 dBFS, no channel showed a level, only removing the graph on fx/3 stopped it).
//
// Cause measured here with the shipped device fx-remix and the knob values of that evening (fx/3/bk/*): the isolate section in TRANS/ROLL mode
// (knob 6 = type 2) with MID and HI right of the centre repeats the first captured sixteenth of the band for as long as the knob stays
// (remix_dsp isolate.rs, roll[]), independently of the input. The send return of a graph runs every block without a wake gate (D5, so that
// an echo tail survives a silent send, mixer_graph.cpp send_rueckweg), so the loop sounded on the master for ever once the deck stopped.
//
// Rule since this fix (Mixer::send_rueckweg, send_belegt, MIX_RUECK_*): live rule "nothing that is running is taken away". A return with at
// least one channel assigned to it (FX3 key on, blend still running, or the post-fader send 3/4 of a strip open) runs as before and never
// closes: a held roll with the deck stopped is a legitimate move. Only a return that NO channel feeds any more AND whose bus input has been
// silent AND whose knob row has not moved for MIX_RUECK_RUHE samples fades out over MIX_RUECK_FADE samples, the graph is reset (buffers
// empty) and it sleeps; input on the bus, a new assignment or a move of one of its knobs wakes it at once. A tail that decays (D5:
// test_mixer_bk (t)) is unaffected, it is over long before.
//
//  (a) positive control: after the channel left FX3 and went silent the roll still sounds for the first seconds (the Remix repeats)
//  (b) the return is silent at the end (-80 dBFS) although the knobs never moved: nothing sounds for ever without an input AND without a channel
//  (c) the fade has no click: no sample step in the fade is larger than the steps of the loop itself
//  (d) a feed on the bus wakes the return again, and what comes out is the new feed (graph reset, no old loop)
//  (e) a knob move wakes it without any input (pad drum of the Remix, no channel assigned)
//  (f) a send that is fed all the time never closes (a sustained tone through a pass-through graph stays exact)
//  (g) a graph set anew while the return slept is audible at once
//  (h) channel STILL assigned, deck stopped: the held roll keeps playing past 8 s and to the end (14 s), level unchanged
//  (i) same through an open post-fader send 3 (no FX3 key): runs on; closing that send lets it sleep like (b)
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iterator>
#include <memory>
#include <string>

#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/mixer.h"
#include "check.h"

namespace sw = cypherdj::stellwerk;

constexpr int N = 256;
constexpr double SR = 48000.0;
constexpr double BPM = 131.0;

static CypherBk* graph(const std::string& json) {
  char f[256] = {};
  CypherBk* g = cypher_bk_neu(json.c_str(), SR, f, sizeof f);
  if (!g) std::fprintf(stderr, "graph: %s\n", f);
  PRUEF(g != nullptr);
  return g;
}
static std::string demo(const char* name) {
  std::ifstream j(std::string(CYPHERDJ_DJK "/instruments/modular_dsp/demos/") + name);
  return std::string((std::istreambuf_iterator<char>(j)), std::istreambuf_iterator<char>());
}
static const char* DURCH =
    R"({"format":"baukasten/2","name":"durch","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"e.l","nach":"o.l"},{"von":"e.r","nach":"o.r"}]})";

struct Lauf {
  std::unique_ptr<sw::ReglerTabelle> tab_ = std::make_unique<sw::ReglerTabelle>();   // heap: the table is large
  sw::ReglerTabelle& tab = *tab_;
  std::unique_ptr<cdj::Mixer> m;
  float w[cdj::MIX_BK_ZEILEN][sw::BK_REGLER_N];
  float ml[N], mr[N], cl[N], cr[N];
  float aus_l[N] = {}, aus_r[N] = {};
  long t = 0;
  unsigned long rs = 0x9E3779B97F4A7C15ull;
  Lauf() : m(std::make_unique<cdj::Mixer>(tab)) {
    for (const char* p : {"deck/1/fader", "deck/2/fader", "pad/1/fader", "pad/2/fader"}) {
      const int r = tab.suche(p);
      PRUEF(r >= 0);
      m->setze_sofort(r, 0.0f);
    }
    for (int z = 0; z < cdj::MIX_BK_ZEILEN; ++z) for (int i = 0; i < sw::BK_REGLER_N; ++i) w[z][i] = 0.5f;
    m->setze_bk_wert(w);
  }
  float rausch() { rs ^= rs << 13; rs ^= rs >> 7; rs ^= rs << 17; return static_cast<float>(static_cast<double>(rs >> 40) / 8388608.0 - 1.0); }
  // fx/3 knob nr (1-based) of the device
  void knopf(int nr, float v) { w[cdj::MIX_BK_SEND_ZEILE][nr - 1] = v; }
  // One block. feed: 0 silence, 1 rhythmic noise (a burst on every sixteenth, deck/1), 2 steady 1 kHz sine.
  void block(int feed) {
    const double sechzehntel = SR * 60.0 / BPM / 4.0;
    for (int i = 0; i < N; ++i) {
      float v = 0.0f;
      if (feed == 1) {
        const double ph = std::fmod(static_cast<double>(t + i), sechzehntel) / sechzehntel;
        v = rausch() * 0.5f * static_cast<float>(std::exp(-6.0 * ph));
      } else if (feed == 2) {
        v = static_cast<float>(0.25 * std::sin(2.0 * 3.14159265358979323846 * 1000.0 * static_cast<double>(t + i) / SR));
      }
      m->eingang_l(0)[i] = v;
      m->eingang_r(0)[i] = v;
    }
    m->fx_takt(static_cast<double>(t) / SR * BPM / 60.0, BPM / 60.0 / SR);
    m->verarbeite(N, ml, mr, cl, cr);
    std::memcpy(aus_l, m->master_summe_l(), sizeof aus_l);
    std::memcpy(aus_r, m->master_summe_r(), sizeof aus_r);
    t += N;
  }
  float spitze() const {
    float p = 0.0f;
    for (int i = 0; i < N; ++i) p = std::fmax(p, std::fmax(std::fabs(aus_l[i]), std::fabs(aus_r[i])));
    return p;
  }
  float schritt(float vor) const {   // largest sample step in the block, vor = last sample of the block before
    float s = 0.0f, v = vor;
    for (int i = 0; i < N; ++i) { s = std::fmax(s, std::fabs(aus_l[i] - v)); v = aus_l[i]; }
    return s;
  }
  // run for `sek` seconds, returns the peak over the whole run
  float lauf(int feed, double sek) {
    float p = 0.0f;
    for (long b = 0; b < static_cast<long>(sek * SR / N); ++b) { block(feed); p = std::fmax(p, spitze()); }
    return p;
  }
};

// The knobs of that evening (normalised 0..1, as GET /lage of the page server shows fx/3/bk/n); the rest stays at its default 0.5.
static void abend(Lauf& l) {
  const struct { int nr; float v; } k[] = {{1, 0.51f}, {2, 0.0f}, {3, 0.25f}, {4, 0.51f}, {5, 0.63f}, {6, 0.33f}, {7, 0.26f},
                                           {8, 0.8f}, {9, 0.84f}, {13, 1.0f}, {26, 0.77f}, {27, 0.93f}};
  for (const auto& e : k) l.knopf(e.nr, e.v);
}

int main() {
  const std::string remix = demo("fx-remix.json");
  PRUEF(!remix.empty());
  constexpr int F3 = cdj::Mixer::FX3_EINHEIT;
  const int deck1 = cdj::Mixer::kanal_index("deck/1");
  PRUEF(deck1 >= 0);

  // (a) + (b) + (c): the evening
  {
    Lauf l;
    abend(l);
    l.m->setze_send_graph(2, graph(remix));
    l.m->fx_zuweisung_setze(F3, deck1, true);
    l.lauf(1, 3.0);                                   // deck 4 plays through FX3, the roll catches a sixteenth
    l.m->fx_zuweisung_setze(F3, deck1, false);        // FX3 closed: the channel leaves, the machine stops
    l.lauf(0, 0.3);                                   // the blend and the first tail
    const float ring = l.lauf(0, 0.7);                // (a) 0.3..1.0 s after: the roll repeats
    std::printf("(a) roll after the channel left, 0.3..1.0 s: peak %.5f (%.1f dBFS)\n", ring, 20.0 * std::log10(std::fmax(ring, 1e-9f)));
    PRUEF(ring > 3e-3f);
    // the loop's own step size over the whole time it runs at full level (it differs from cycle to cycle: a cycle is not a whole number of samples)
    float eigen = 0.0f, vor = l.aus_l[N - 1];
    const long fade_von = static_cast<long>(7.0 * SR);   // the fade starts at 7.0 s at the earliest (3.0 s + MIX_RUECK_RUHE)
    while (l.t < fade_von) { l.block(0); eigen = std::fmax(eigen, l.schritt(vor)); vor = l.aus_l[N - 1]; }
    // through the fade (7.0 .. 8.0 s)
    float fade_schritt = 0.0f;
    const long bis = static_cast<long>((3.0 + 5.2) * SR);   // samples: 8.2 s, the fade is over
    while (l.t < bis) { l.block(0); const float st = l.schritt(vor); fade_schritt = std::fmax(fade_schritt, st); vor = l.aus_l[N - 1]; }
    // (b) nothing at the end although no knob moved
    const float ende = l.lauf(0, 6.0);
    std::printf("(b) 8.2..14.2 s (stop at 3.0 s): peak %.7f (%.1f dBFS); (c) loop step %.5f, fade step %.5f\n", ende,
                20.0 * std::log10(std::fmax(ende, 1e-9f)), eigen, fade_schritt);
    PRUEF(ende < 1e-4f);
    // (c) no click: the fade never steps harder than the loop does itself
    PRUEF(fade_schritt <= eigen * 1.02f + 1e-6f);

    // (d) a feed wakes the return, the old loop is gone: what we hear is the new feed through the Remix
    l.m->fx_zuweisung_setze(F3, deck1, true);
    const float neu = l.lauf(1, 0.6);
    std::printf("(d) woken by a feed: peak %.5f\n", neu);
    PRUEF(neu > 3e-3f && std::isfinite(neu));

    // (e) asleep again (channel off, silence), then one knob moves: the pad kick of the Remix sounds without any input
    l.m->fx_zuweisung_setze(F3, deck1, false);
    l.lauf(0, 8.0);
    PRUEF(l.lauf(0, 1.0) < 1e-4f);                    // really asleep
    l.knopf(14, 1.0f);                                // kick
    const float kick = l.lauf(0, 0.5);
    std::printf("(e) knob 14 (kick) while asleep: peak %.5f\n", kick);
    PRUEF(kick > 3e-3f && std::isfinite(kick));
  }

  // (h) the live move: roll, stop the deck, let it ride. The channel stays assigned, the input is silent for 11 s: the roll must still sound
  {
    Lauf l;
    abend(l);
    l.m->setze_send_graph(2, graph(remix));
    l.m->fx_zuweisung_setze(F3, deck1, true);
    l.lauf(1, 3.0);
    l.lauf(0, 5.2);                                   // past the 4 s idle count plus the fade of the old rule (8.2 s)
    const float p1 = l.lauf(0, 3.0);
    const float p2 = l.lauf(0, 3.0);                  // 11.2 .. 14.2 s
    std::printf("(h) assigned, input silent, 8.2..11.2 s: peak %.5f, 11.2..14.2 s: peak %.5f\n", p1, p2);
    PRUEF(p1 > 3e-3f && p2 > 3e-3f);
    PRUEF(p2 > 0.5f * p1);                            // no fade, no decay
  }

  // (i) the same through the post-fader send 3 of the strip (no FX3 key): an open send is a channel on the return
  {
    Lauf l;
    abend(l);
    l.m->setze_send_graph(2, graph(remix));
    const int rs = l.tab.suche("deck/1/send/3");
    PRUEF(rs >= 0);
    l.m->setze_sofort(rs, 0.0f);                      // 0 dB: open
    l.lauf(1, 3.0);
    const float offen = l.lauf(0, 8.0);               // 3 .. 11 s, input silent, send open
    const float spaet = l.lauf(0, 2.0);
    std::printf("(i) send 3 open, input silent: peak %.5f / %.5f\n", offen, spaet);
    PRUEF(offen > 3e-3f && spaet > 3e-3f);
    l.m->setze_sofort(rs, -200.0f);                   // the send closes: nothing feeds the return any more
    l.lauf(0, 7.0);
    const float danach = l.lauf(0, 2.0);
    std::printf("(i) send 3 closed, 7 s later: peak %.7f\n", danach);
    PRUEF(danach < 1e-4f);
  }

  // (f) a return that is fed all the time never closes: pass-through graph, steady sine, 12 s, level exact at the end
  {
    Lauf l;
    l.m->setze_send_graph(2, graph(DURCH));
    l.m->fx_zuweisung_setze(F3, deck1, true);
    l.lauf(2, 12.0);
    PRUEF(l.spitze() > 0.2f);                         // 0.25 sine, fader 0 dB, return at unity
  }

  // (g) the return slept (graph reset, silent), then a new graph is set: audible at once
  {
    Lauf l;
    l.m->setze_send_graph(2, graph(DURCH));
    l.lauf(0, 7.0);                                   // idle: fades and sleeps
    CypherBk* fr[8];
    l.m->setze_send_graph(2, graph(DURCH));           // another graph (the old goes to the free list)
    l.m->fx_zuweisung_setze(F3, deck1, true);
    l.lauf(2, 0.2);
    PRUEF(l.spitze() > 0.2f);
    for (int nf = l.m->bk_frei(fr, 8), i = 0; i < nf; ++i) cypher_bk_frei(fr[i]);
  }
  PRUEF_ENDE();
  return 0;
}

// Effect chains in the kern (INTERFACES section 1.5 "Effect chains", 5.5i, 5.5j): graphs on chain slots over KANAL_GRAPH, the knob rows of
// slots 2.., the state report, and the overload protection with test clocks. The guard alone is checked first.
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <memory>
#include <string>
#include <vector>

#include "cypherdj/chain_guard.h"
#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/core.h"
#include "cypherdj/pult_table.h"
#include "cypherdj/state.h"
#include "check.h"

namespace {

constexpr int N = 256;
const std::string STRIP = cdj::PULT_CONTAINER_PFAD[0];   // the first strip of pult.json

// The chain events carry the slot (1..4) in the event's deck field.
int slot_of(const cdj::Ereignis& e) { return e.deck; }

CypherBk* graph(const char* json) {
  char f[256] = {};
  CypherBk* g = cypher_bk_neu(json, 48000.0, f, sizeof f);
  if (!g) std::fprintf(stderr, "graph: %s\n", f);
  PRUEF(g != nullptr);
  return g;
}
const char* KNOB =   // input times knob 2
    R"({"format":"baukasten/2","name":"r2","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"r","art":"regler","nr":2,"min":0,"max":1},{"id":"a","art":"mul"},{"id":"b","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"e.l","nach":"a.a"},{"von":"r.aus","nach":"a.b"},{"von":"e.r","nach":"b.a"},{"von":"r.aus","nach":"b.b"},{"von":"a.aus","nach":"o.l"},{"von":"b.aus","nach":"o.r"}]})";
const char* KONST =   // sounds on its own, so its slot is computed in every block
    R"({"format":"baukasten/2","name":"konst","stimmen":1,"knoten":[{"id":"c","art":"konst","wert":0.3},{"id":"o","art":"ausgang"}],"kanten":[{"von":"c.aus","nach":"o.x"}]})";

struct Lauf {
  std::unique_ptr<unsigned char[]> mem{new unsigned char[CDJ_RING_BYTES]()};
  cdj_ring_kopf* ring = reinterpret_cast<cdj_ring_kopf*>(mem.get());
  std::unique_ptr<cdj::Befehlsring> bef{new cdj::Befehlsring()};
  std::unique_ptr<cdj::Ereignisring> ere{new cdj::Ereignisring()};
  std::unique_ptr<cdj::Kern> kern;
  std::vector<cdj::Ereignis> ereignisse;
  int64_t id = 100;
  Lauf() {
    ring->version = CDJ_RING_VERSION;
    ring->rate = CDJ_RING_RATE;
    ring->kanaele = CDJ_RING_KANAELE;
    ring->cap = CDJ_RING_CAP;
    std::memcpy(ring->magic, "CDJB", 4);
    kern.reset(new cdj::Kern(128.0, ring, bef.get(), ere.get()));
  }
  void zyklen(int anzahl) {
    for (int k = 0; k < anzahl; ++k) {
      const int64_t n0 = kern->sample();
      kern->zyklus(N, n0 * 20833);
      cdj::Ereignis e;
      while (ere->hole(e)) {
        if (e.art == cdj::Ereignis::CHAIN_STATE || e.art == cdj::Ereignis::CHAIN_OVERLOAD || e.art == cdj::Ereignis::QUITTUNG || e.art == cdj::Ereignis::REGLER)
          ereignisse.push_back(e);
      }
    }
  }
  void graph_setzen(const char* slot, CypherBk* g) {
    cdj::Befehl b{};
    b.art = cdj::Befehl::KANAL_GRAPH;
    b.id = ++id;
    std::snprintf(b.quelle, sizeof b.quelle, "andreas");
    std::snprintf(b.pfad, sizeof b.pfad, "%s", slot);
    b.zeiger = g;
    PRUEF(bef->schiebe(b));
  }
  void teil(const char* pfad, float wert) {
    cdj::Befehl t{};
    t.art = cdj::Befehl::TEIL;
    t.id = ++id;
    std::snprintf(t.quelle, sizeof t.quelle, "pruefstand");
    std::snprintf(t.pfad, sizeof t.pfad, "%s", pfad);
    t.wert = wert;
    t.politik = 1;
    PRUEF(bef->schiebe(t));
  }
  std::vector<cdj::Ereignis> von(int art) const {
    std::vector<cdj::Ereignis> r;
    for (const auto& e : ereignisse)
      if (e.art == art) r.push_back(e);
    return r;
  }
};

// The test clocks: the callback clock moves one period per reading (load 1.0), the slot clock 300 us per reading (a graph costs 5.6 % of the period).
int64_t g_last = 0, g_last_schritt = 0, g_slot = 0;
int64_t last_uhr() noexcept { return g_last += g_last_schritt; }
int64_t slot_uhr() noexcept { return g_slot += 1200000; }   // each slot takes 22 per cent of the period, alone enough for the protection
// Two graphs in a block, four readings: the first one takes 67 per cent of the period, the second one 6.
int64_t g_reading = 0;
int64_t uneven_uhr() noexcept { return g_slot += g_reading++ % 4 == 1 ? 3600000 : 300000; }
int64_t light_uhr() noexcept { return g_slot += 300000; }

// The clocks of a callback whose load is made of its chain slots: every reading of the callback clock is 10 % of the period, every computed graph 40 %.
int64_t g_uhr = 0;
bool g_im_graphen = false;
int64_t grund_uhr() noexcept { return g_uhr += 533333; }
int64_t teuer_uhr() noexcept {   // read before and after each graph
  if (g_im_graphen) g_uhr += 2133333;
  g_im_graphen = !g_im_graphen;
  return g_uhr;
}

// input times knob 2, which starts at 0
const char* KNOB0 =
    R"({"format":"baukasten/2","name":"r0","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"r","art":"regler","nr":2,"min":0,"max":1,"vorgabe":0},{"id":"a","art":"mul"},{"id":"b","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"e.l","nach":"a.a"},{"von":"r.aus","nach":"a.b"},{"von":"e.r","nach":"b.a"},{"von":"r.aus","nach":"b.b"},{"von":"a.aus","nach":"o.l"},{"von":"b.aus","nach":"o.r"}]})";

// A switched off slot is not computed any more, so the protection relieves the callback and stops once it is relieved.
void entlastung() {
  Lauf a;
  a.zyklen(10);
  for (const char* slot : {"deck/1", "deck/1.2", "deck/1.3"}) a.graph_setzen(slot, graph(KONST));
  a.zyklen(10);
  a.kern->setze_chain_uhren(&grund_uhr, &teuer_uhr);
  a.kern->setze_chain_schutz(true);
  a.ereignisse.clear();
  a.zyklen(5 * 188);   // 130 % of the period: two slots have to go (50 %), not a third
  const auto u = a.von(cdj::Ereignis::CHAIN_OVERLOAD);
  PRUEF(u.size() == 2);
  PRUEF(a.kern->mixer().chain_on(0, 0) && !a.kern->mixer().chain_on(0, 1) && !a.kern->mixer().chain_on(0, 2));
  PRUEF(a.kern->mixer().chain_asleep(0, 1) && a.kern->mixer().chain_asleep(0, 2));
  PRUEF(a.kern->mixer().chain_cost(0, 1) < 1e-3f && a.kern->mixer().chain_cost(0, 2) < 1e-3f);
  PRUEF(a.kern->mixer().chain_cost(0, 0) > 0.3f);
  // the hand switches one on again: it is computed
  a.kern->setze_chain_schutz(false);
  a.teil("deck/1.2/on", 1.0f);
  a.zyklen(5);
  PRUEF(!a.kern->mixer().chain_asleep(0, 1) && a.kern->mixer().chain_cost(0, 1) > 0.3f);
}

// The start rows follow the load: the graph in the slot never hears them, the new one never plays with the rows before them.
void zeilen_nach_dem_laden() {
  Lauf a;
  a.zyklen(10);
  a.graph_setzen("master", graph(KONST));   // 0.3 on the master sum
  a.graph_setzen("master.2", graph(KNOB0));
  a.teil("master.2/bk/2", 0.9f);
  a.zyklen(200);
  const float voll = 0.27f;
  auto summe = [&] { return a.kern->mixer().master_summe_l(); };
  auto abweichung = [&](float soll) {
    float d = 0.0f;
    for (int i = 0; i < N; ++i) d = std::max(d, std::fabs(summe()[i] - soll));
    return d;
  };
  PRUEF(abweichung(voll) < 1e-4f);
  a.graph_setzen("master.2", graph(KNOB0));
  a.zyklen(1);   // the load, one block before its row
  PRUEF(abweichung(voll) < 1e-4f);
  a.teil("master.2/bk/2", 0.0f);
  a.zyklen(1);
  PRUEF(abweichung(voll) < 1e-4f);   // the old graph keeps its knobs
  a.zyklen(1);   // the change: the old one fades out, the new one has its row and is silent from the first sample
  float d = 0.0f;
  for (int i = 0; i < N; ++i) {   // t: the ramp. Old graph: input closing; dry: what neither graph covers (the new one: input times output gain)
    const float t = static_cast<float>(i + 1) / 480.0f;
    d = std::max(d, std::fabs(summe()[i] - (voll * (1.0f - t) + 0.3f * t * (1.0f - t))));
  }
  std::printf("rows after the load: distance to the fade with a silent new graph %.2e\n", d);
  PRUEF(d < 1e-4f);
  a.zyklen(3);
  PRUEF(abweichung(0.0f) == 0.0f);
}

void wache() {
  cdj::ChainGuard w;
  int tripped = 0;
  PRUEF(!w.block(0.9, 0.2, N) && !w.block(0.9, 0.2, N));
  PRUEF(w.block(0.9, 0.2, N));   // the third loaded block
  for (int i = 0; i < 186; ++i) tripped += w.block(0.9, 0.2, N);
  PRUEF(tripped == 0);           // once per second at most: 186 blocks are 47616 samples
  for (int i = 0; i < 3; ++i) tripped += w.block(0.9, 0.2, N);
  PRUEF(tripped == 1);
  cdj::ChainGuard a, b, c;
  for (int i = 0; i < 1000; ++i) {
    PRUEF(!a.block(0.84, 0.5, N));   // not above 85 %
    PRUEF(!b.block(0.99, 0.19, N));  // late for another reason: the chains take less than a fifth
    PRUEF(!c.block(i % 40 == 0 ? 0.9 : 0.1, 0.5, N));   // two in 64 blocks
  }
}

}  // namespace

int main() {
  wache();
  entlastung();
  zeilen_nach_dem_laden();

  // state report: one message per slot twice a second while the chain holds a graph, once more after it is empty
  {
    Lauf a;
    a.zyklen(200);
    PRUEF(a.von(cdj::Ereignis::CHAIN_STATE).empty());
    a.graph_setzen("deck/1.3", graph(KNOB));
    a.teil("deck/1.3/mix", 0.25f);
    a.teil("deck/1/order", 6.0f);
    a.ereignisse.clear();
    a.zyklen(188);   // one second
    const auto z = a.von(cdj::Ereignis::CHAIN_STATE);
    PRUEF(z.size() == 8);
    if (z.size() == 8) {
      for (int s = 0; s < 4; ++s) PRUEF(z[4 + s].pfad == STRIP && slot_of(z[4 + s]) == s + 1 && z[4 + s].status == 6 && z[4 + s].pegel[0] == 1.0f);
      PRUEF(z[6].pegel[1] == 0.25f && z[4].pegel[1] == 1.0f);
    }
    a.graph_setzen("deck/1.3", nullptr);
    a.zyklen(6 * 188);   // the graph rings out (2 s), then one last report
    a.ereignisse.clear();
    a.zyklen(188);
    PRUEF(a.von(cdj::Ereignis::CHAIN_STATE).empty());
    // the knob rows of slot 2: deck/1.2/bk/2 reaches the graph there
    a.graph_setzen("deck/1.2", graph(KNOB));
    a.zyklen(10);
    PRUEF(a.kern->mixer().chain_graph(0, 1) != nullptr);
  }

  // overload: one slot, not slot 1, the dearest; once per second; off stays in the row, the graph stays
  {
    Lauf a;
    a.zyklen(10);
    a.graph_setzen("deck/1", graph(KONST));
    a.graph_setzen("deck/1.2", graph(KONST));
    a.graph_setzen("master.3", graph(KONST));
    a.zyklen(10);
    a.graph_setzen("master.3", graph(KONST));   // the replaced graph rings out: this slot computes two graphs and is the dearest
    a.zyklen(2);
    a.kern->setze_chain_uhren(&last_uhr, &slot_uhr);
    g_last_schritt = N * 1000000000LL / 48000;
    a.ereignisse.clear();
    a.zyklen(20);
    PRUEF(a.von(cdj::Ereignis::CHAIN_OVERLOAD).empty());   // the protection is off until it is turned on
    a.kern->setze_chain_schutz(true);
    a.zyklen(6);
    auto u = a.von(cdj::Ereignis::CHAIN_OVERLOAD);
    PRUEF(u.size() == 1);
    if (u.size() == 1) {
      PRUEF(std::string(u[0].pfad) == "master" && slot_of(u[0]) == 3);
      PRUEF(u[0].pegel[0] > 5.0f && u[0].pegel[1] > 85.0f);
    }
    bool zeile = false;
    for (const auto& e : a.von(cdj::Ereignis::REGLER)) zeile = zeile || (std::string(e.pfad) == "master.3/on" && e.wert == 0.0f);
    PRUEF(zeile);
    a.zyklen(1);
    PRUEF(!a.kern->mixer().chain_on(cdj::CHAIN_MASTER, 2));
    PRUEF(a.kern->mixer().chain_on(0, 0) && a.kern->mixer().chain_on(0, 1) && a.kern->mixer().chain_on(cdj::CHAIN_MASTER, 0));
    PRUEF(a.kern->mixer().chain_graph(cdj::CHAIN_MASTER, 2) != nullptr);
    a.zyklen(160);
    PRUEF(a.von(cdj::Ereignis::CHAIN_OVERLOAD).size() == 1);
    a.zyklen(40);   // past one second: the next slot, still not slot 1
    u = a.von(cdj::Ereignis::CHAIN_OVERLOAD);
    PRUEF(u.size() == 2);
    if (u.size() == 2) PRUEF(u[1].pfad == STRIP && slot_of(u[1]) == 2);
    a.zyklen(200);   // only slot 1 is left: then it goes too
    u = a.von(cdj::Ereignis::CHAIN_OVERLOAD);
    PRUEF(u.size() == 3 && slot_of(u[2]) == 1);
    // the hand switches the slot on again
    a.kern->setze_chain_schutz(false);
    a.teil("master.3/on", 1.0f);
    a.zyklen(3);
    PRUEF(a.kern->mixer().chain_on(cdj::CHAIN_MASTER, 2));
  }

  // overload: a slot 1 that costs far more than every other one goes first, and the light effect beside it stays on
  {
    Lauf a;
    a.zyklen(10);
    a.graph_setzen("deck/1", graph(KONST));
    a.graph_setzen("deck/1.2", graph(KONST));
    a.zyklen(20);
    g_reading = 0;
    a.kern->setze_chain_uhren(&last_uhr, &uneven_uhr);
    g_last_schritt = N * 1000000000LL / 48000;
    a.ereignisse.clear();
    a.kern->setze_chain_schutz(true);
    a.zyklen(6);
    a.kern->setze_chain_uhren(&last_uhr, &light_uhr);
    const auto u = a.von(cdj::Ereignis::CHAIN_OVERLOAD);
    PRUEF(u.size() == 1);
    if (u.size() == 1) PRUEF(u[0].pfad == STRIP && slot_of(u[0]) == 1);
    a.zyklen(400);   // two more seconds of a late callback: the chains take 6 per cent, the light one is not the reason
    PRUEF(a.von(cdj::Ereignis::CHAIN_OVERLOAD).size() == 1);
    PRUEF(!a.kern->mixer().chain_on(0, 0) && a.kern->mixer().chain_on(0, 1));
  }

  // restart state: the chain rows are stored and come back
  {
    auto abbild = std::make_unique<cdj_z_echtzeit>();
    {
      Lauf a;
      a.zyklen(10);
      a.teil("deck/1.2/on", 0.0f);
      a.teil("deck/1.2/mix", 0.5f);
      a.teil("deck/1.2/bk/7", 0.75f);
      a.teil("deck/1/order", 6.0f);
      a.zyklen(10);
      a.kern->abbild(*abbild);
    }
    Lauf b;
    PRUEF(b.kern->regler_uebernehmen(*abbild) > 0);
    b.zyklen(3);
    PRUEF(!b.kern->mixer().chain_on(0, 1));
    PRUEF(b.kern->mixer().chain_mix(0, 1) == 0.5f);
    PRUEF(b.kern->mixer().chain_order(0) == 6);
  }

  PRUEF_ENDE();
}

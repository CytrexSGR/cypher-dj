// Live tap through the net thread and the kern (INTERFACES 4.13 /k/scope/tap, 6.6): the command and its refusals, the slots of places and streams,
// an emptied place, off without a write, and master and cue bit-equal with and without a tap (the tap only reads).
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <vector>

#include "cypherdj/net.h"
#include "cypherdj/scope_ring.h"
#include "peer.h"
#include "core25.h"
#include "osc_addresses.h"
#include "check.h"

namespace v = cypherdj::osc;

namespace {

struct Ring {
  cdj_scope_head* h = static_cast<cdj_scope_head*>(std::aligned_alloc(64, CDJ_SCOPE_BYTES));
  Ring() { cdj_scope_init(h); }
  ~Ring() { std::free(h); }
  cdj_scope_slot* slot(int s) const { return cdj_scope_slot_of(h, static_cast<unsigned>(s)); }
  uint64_t w(int s) const { return cdj_lade(&slot(s)->w); }
  double peak(int s, uint64_t n) const {
    const float* d = cdj_scope_data(h, static_cast<unsigned>(s), 0);
    double m = 0.0;
    for (uint64_t i = w(s) - n; i < w(s); ++i) m = std::max(m, static_cast<double>(std::fabs(d[i % CDJ_SCOPE_CAP])));
    return m;
  }
};

void tap(Kern25& k, int64_t id, int slot, int kind, int nr, int point = 0, int art = 0, const char* quelle = "andreas") {
  cdj::Befehl b = k.neu(cdj::Befehl::SCOPE_TAP, id, quelle);
  b.nr = slot;
  b.deck = kind;
  b.fassung = nr;
  b.politik = point;
  b.form = art;
  k.bef->schiebe(b);
}

void teil_netz() {
  auto bef = std::make_unique<cdj::Befehlsring>();
  auto ere = std::make_unique<cdj::Ereignisring>();
  cdj::Netz netz(0, false, bef.get(), ere.get());
  Gegenstelle g;
  {
    cdj::osc::Schreiber s(v::k_hallo);
    s.s("x").i(g.port).i(1);
    netz.paket(s.daten(), s.groesse());
    PRUEF(g.warte("/k/willkommen", 200));
  }
  auto send = [&](int64_t id, const char* quelle, int slot, int kind, int nr, int point, int art) {
    cdj::osc::Schreiber s(v::k_scope_tap);
    s.h(id).s(quelle).i(slot).i(kind).i(nr).i(point).i(art);
    netz.paket(s.daten(), s.groesse());
  };
  cdj::Befehl b;
  send(5, "leitstand", 1, CDJ_SCOPE_STAGE, 3, 1, 2);
  PRUEF(bef->hole(b) && b.art == cdj::Befehl::SCOPE_TAP && b.id == 5 && b.nr == 1 && b.deck == CDJ_SCOPE_STAGE && b.fassung == 3 && b.politik == 1 && b.form == 2);
  const int falsch[][5] = {{2, 1, 1, 0, 0}, {-1, 1, 1, 0, 0}, {0, 8, 1, 0, 0}, {0, 1, 0, 0, 0}, {0, 1, 10, 0, 0}, {0, 1, 1, 1, 0}, {0, 2, 17, 0, 0},
                           {0, 3, 129, 0, 0}, {0, 4, 17, 0, 0}, {0, 5, 9, 0, 0}, {0, 6, 2, 0, 0}, {0, 3, 1, 2, 0}, {0, 3, 1, 0, 1}, {0, 7, 1, 0, 0},
                           {0, 7, 1, 0, 12}, {0, 7, 161, 0, 1}, {0, 7, 9, 0, 4}, {0, 0, 1, 0, 0}};
  int64_t id = 100;
  for (const auto& f : falsch) {
    send(++id, "andreas", f[0], f[1], f[2], f[3], f[4]);
    const bool nein = g.warte("/q", 200) && g.m.werte[0].h == id && g.m.werte[2].i == 6 && !bef->hole(b);
    if (!nein) std::fprintf(stderr, "not refused: slot %d kind %d nr %d point %d art %d\n", f[0], f[1], f[2], f[3], f[4]);
    PRUEF(nein);
  }
  send(200, "niemand", 0, CDJ_SCOPE_PLACE, 1, 0, 0);
  PRUEF(g.warte("/q", 200) && g.m.werte[2].i == 6 && !bef->hole(b));
  send(201, "cypher", 0, CDJ_SCOPE_OFF, 0, 0, 0);
  PRUEF(bef->hole(b) && b.deck == CDJ_SCOPE_OFF);
}

void teil_kern() {
  Ring ring;
  Kern25 ohne, mit;
  {
    // a core without a ring refuses
    tap(ohne, 1, 0, CDJ_SCOPE_PLACE, 5);
    ohne.zyklus(256);
    const cdj::Ereignis* q = ohne.q(1, 6);
    PRUEF(q && !std::strcmp(q->grund, "datei_fehlt"));
    mit.zyklus(256);   // both cores at the same sample
  }
  mit.kern->connect_scope(ring.h);
  ohne.mitschreiben = mit.mitschreiben = false;
  for (Kern25* k : {&ohne, &mit}) {
    k->klick(2, "place/5", 1);
    k->klick(3, "master", 1);
  }
  ohne.zyklus(256);
  mit.zyklus(256);
  PRUEF(ring.w(0) == 0 && ring.w(1) == 0);   // nothing selected: nothing written
  tap(mit, 10, 0, CDJ_SCOPE_PLACE, 5);
  tap(mit, 11, 1, CDJ_SCOPE_STREAM, 2);
  tap(mit, 12, 2, CDJ_SCOPE_PLACE, 1);   // there is no third slot
  std::vector<float> a, b;
  auto fahr = [&](int zyklen) {
    for (int i = 0; i < zyklen; ++i) {
      const uint64_t wa = cdj_lade(&ohne.ring->w), wb = cdj_lade(&mit.ring->w);
      ohne.zyklus(256);
      mit.zyklus(256);
      for (int f = 0; f < 256; ++f)
        for (int c = 0; c < 4; ++c) {
          a.push_back(cdj_ring_daten(ohne.ring)[((wa + static_cast<uint64_t>(f)) % CDJ_RING_CAP) * 4 + static_cast<uint64_t>(c)]);
          b.push_back(cdj_ring_daten(mit.ring)[((wb + static_cast<uint64_t>(f)) % CDJ_RING_CAP) * 4 + static_cast<uint64_t>(c)]);
        }
    }
  };
  fahr(200);
  PRUEF(mit.q(10, 1) && mit.q(10, 3) && mit.q(11, 3) && mit.q(12, 6));
  PRUEF(ring.w(0) == 200u * 256u && ring.w(1) == 200u * 256u);
  PRUEF(ring.slot(0)->state == CDJ_SCOPE_STATE_LIVE && ring.slot(1)->state == CDJ_SCOPE_STATE_LIVE);
  std::printf("kern: place/5 peak %.3f, stream 2 peak %.3f\n", ring.peak(0, 16384), ring.peak(1, 16384));
  PRUEF(ring.peak(0, 16384) > 0.01);   // the test click of the strip
  PRUEF(ring.peak(1, 16384) == 0.0);   // a stream nobody plays
  // switching while it sounds, then off: the ring stops, master and cue stay bit-equal to the core without a tap
  tap(mit, 13, 0, CDJ_SCOPE_PLACE, 1);
  fahr(20);
  PRUEF(ring.slot(0)->state == CDJ_SCOPE_STATE_GONE && ring.peak(0, 4096) == 0.0);   // place 1: a player with nothing loaded
  tap(mit, 14, 0, CDJ_SCOPE_PLACE, 5);
  fahr(120);   // more than one beat: the click comes once a beat
  PRUEF(ring.slot(0)->state == CDJ_SCOPE_STATE_LIVE && ring.peak(0, 30720) > 0.01);
  {   // the place is emptied while it is tapped
    cdj::Befehl c = mit.neu(cdj::Befehl::CONTAINER_QUELLE, 15, "andreas");
    c.nr = 5;
    c.an = cdj::Kern::CONTAINER_ART_LEER;
    mit.bef->schiebe(c);
    mit.zyklus(256);
    PRUEF(ring.slot(0)->state == CDJ_SCOPE_STATE_GONE && ring.peak(0, 256) == 0.0);
    c.id = 16;
    c.an = cdj::Kern::CONTAINER_ART_PLAYER;
    mit.bef->schiebe(c);
    mit.zyklus(256);
    ohne.zyklus(256);
    ohne.zyklus(256);
  }
  tap(mit, 17, 0, CDJ_SCOPE_OFF, 0);
  tap(mit, 18, 1, CDJ_SCOPE_OFF, 0);
  mit.zyklus(256);
  ohne.zyklus(256);
  const uint64_t w0 = ring.w(0), w1 = ring.w(1);
  fahr(10);
  PRUEF(ring.w(0) == w0 && ring.w(1) == w1 && ring.slot(0)->state == CDJ_SCOPE_STATE_OFF);
  double peak = 0.0;
  for (float x : a) peak = std::max(peak, static_cast<double>(std::fabs(x)));
  size_t ab = a.size(), n_ab = 0;
  for (size_t i = 0; i < a.size() && i < b.size(); ++i)
    if (a[i] != b[i]) {
      ab = std::min(ab, i);
      ++n_ab;
    }
  std::printf("kern: %zu output samples compared, %zu differ (first at %zu), peak %.3f\n", a.size(), n_ab, ab, peak);
  PRUEF(peak > 0.01 && a.size() == b.size() && !std::memcmp(a.data(), b.data(), a.size() * sizeof(float)));
}

}  // namespace

int main() {
  teil_netz();
  teil_kern();
  PRUEF_ENDE();
}

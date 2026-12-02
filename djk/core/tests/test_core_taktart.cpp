// Time signature phase 2, task T1: the core counts bars of n beats (/k/taktart, INTERFACES §4.2, §5.3, §6.1).
// The bars count from core beat 0: after a switch at beat 12.3 to n = 3 the next bar is beat 15 (takt 6). Receipts 1 and 3,
// a value outside 2..12 is 6 ausserhalb_bereich and the meter stays, /k/set/neu keeps the meter, no allocation in the cycle.
#include <cstdlib>
#include <cstring>
#include <new>
#include <vector>

#include "cypherdj/core.h"
#include "check.h"

static bool g_waechter = false;
static long g_allokationen = 0;
void* operator new(std::size_t n) {
  if (g_waechter) ++g_allokationen;
  void* p = std::malloc(n ? n : 1);
  if (!p) throw std::bad_alloc();
  return p;
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, std::size_t) noexcept { std::free(p); }

struct Stand {
  cdj_ring_kopf* ring;
  cdj::Befehlsring* bef = new cdj::Befehlsring();
  cdj::Ereignisring* ere = new cdj::Ereignisring();
  cdj::Kern* kern;
  std::vector<cdj::Ereignis> q;
  std::vector<cdj::Ereignis> takt;
  Stand() {
    ring = (cdj_ring_kopf*)std::aligned_alloc(64, CDJ_RING_BYTES);
    std::memset(ring, 0, CDJ_RING_BYTES);
    std::memcpy(ring->magic, "CDJB", 4);
    ring->version = CDJ_RING_VERSION; ring->rate = CDJ_RING_RATE; ring->kanaele = CDJ_RING_KANAELE;
    ring->cap = CDJ_RING_CAP;
    kern = new cdj::Kern(120.0, ring, bef, ere);
  }
  ~Stand() { delete kern; delete bef; delete ere; std::free(ring); }
  void set_neu(int64_t id, double bpm) {
    cdj::Befehl x{};
    x.art = cdj::Befehl::SET_NEU; x.id = id; std::strcpy(x.quelle, "pruefstand"); x.bpm = bpm;
    bef->schiebe(x);
  }
  void taktart(int64_t id, int32_t beats) {
    cdj::Befehl x{};
    x.art = cdj::Befehl::TAKTART; x.id = id; std::strcpy(x.quelle, "pruefstand"); x.nr = beats;
    bef->schiebe(x);
  }
  void bis(int64_t s) {
    g_waechter = true;
    while (kern->sample() < s) {
      kern->zyklus(256, 0);
      cdj::Ereignis e;
      while (ere->hole(e)) {
        g_waechter = false;
        if (e.art == cdj::Ereignis::QUITTUNG) q.push_back(e);
        if (e.art == cdj::Ereignis::TAKT) takt.push_back(e);
        g_waechter = true;
      }
    }
    g_waechter = false;
  }
  std::vector<int> stati(int64_t id) const {
    std::vector<int> v;
    for (auto& e : q) if (e.id == id) v.push_back(e.status);
    return v;
  }
  const cdj::Ereignis* quittung(int64_t id, int status) const {
    for (auto& e : q) if (e.id == id && e.status == status) return &e;
    return nullptr;
  }
  const cdj::Ereignis* takt_nr(int64_t nr) const {
    for (auto& e : takt) if (e.takt == nr) return &e;
    return nullptr;
  }
};

static const int64_t BEAT = 24000;  // 120 BPM at 48 kHz

int main() {
  // 1) switch at beat 12.3 to 3: the bars 4 (beat 12) stay as they were, then beat 15, 18, 21 are takt 6, 7, 8; the beat field is n * (takt - 1)
  {
    Stand st;
    st.set_neu(1, 120.0);
    st.bis((int64_t)(12.3 * BEAT));
    st.taktart(2, 3);
    st.bis(24 * BEAT);
    PRUEF((st.stati(2) == std::vector<int>{1, 3}));
    const cdj::Ereignis* t4 = st.takt_nr(4);
    PRUEF(t4 && t4->sample == 12 * BEAT);
    PRUEF(!st.takt_nr(5));  // beat 16 of the old 4/4 grid is no bar any more
    const cdj::Ereignis* t6 = st.takt_nr(6);
    const cdj::Ereignis* t7 = st.takt_nr(7);
    const cdj::Ereignis* t8 = st.takt_nr(8);
    PRUEF(t6 && t6->sample == 15 * BEAT && t6->beat == 15.0);
    PRUEF(t7 && t7->sample == 18 * BEAT && t7->beat == 18.0);
    PRUEF(t8 && t8->sample == 21 * BEAT && t8->beat == 21.0);
    PRUEF(t6 && t6->phrase == 1 && t8 && t8->phrase == 1);  // 8 bars of 3 beats = 24 beats per phrase: takt 9 starts phrase 2
  }
  // 2) n = 12 from the start: bars every 12 beats, a phrase is 8 bars = 96 beats
  {
    Stand st;
    st.set_neu(1, 120.0);
    st.taktart(2, 12);
    st.bis(100 * BEAT);
    const cdj::Ereignis* t2 = st.takt_nr(2);
    const cdj::Ereignis* t8 = st.takt_nr(8);
    const cdj::Ereignis* t9 = st.takt_nr(9);
    PRUEF(t2 && t2->sample == 12 * BEAT);
    PRUEF(t8 && t8->sample == 84 * BEAT && t8->phrase == 1);
    PRUEF(t9 && t9->sample == 96 * BEAT && t9->phrase == 2);
  }
  // 3) 3/4 phrase: takt 9 is beat 24 and phrase 2
  {
    Stand st;
    st.set_neu(1, 120.0);
    st.taktart(2, 3);
    st.bis(30 * BEAT);
    const cdj::Ereignis* t9 = st.takt_nr(9);
    PRUEF(t9 && t9->sample == 24 * BEAT && t9->phrase == 2);
  }
  // 4) outside 2..12: 6 ausserhalb_bereich, the meter stays at 3
  {
    Stand st;
    st.set_neu(1, 120.0);
    st.taktart(2, 3);
    st.bis(256);
    const int32_t falsch[] = {0, 1, 13, -1, 1000};
    for (int i = 0; i < 5; ++i) st.taktart(10 + i, falsch[i]);
    st.bis(20 * BEAT);
    for (int i = 0; i < 5; ++i) {
      PRUEF((st.stati(10 + i) == std::vector<int>{6}));
      const cdj::Ereignis* a = st.quittung(10 + i, 6);
      PRUEF(a && !std::strcmp(a->grund, "ausserhalb_bereich"));
    }
    const cdj::Ereignis* t7 = st.takt_nr(7);
    PRUEF(t7 && t7->sample == 18 * BEAT);
  }
  // 5) the bar fields of the audio ring count in n: 3/4 at 120 BPM is 72000 frames per bar
  {
    Stand st;
    st.set_neu(1, 120.0);
    st.taktart(2, 3);
    st.bis(10 * BEAT);  // in the bar 9..12
    PRUEF_NAH((double)cdj_lade(&st.ring->takt_frames), 72000.0, 0);
    const cdj::Ereignis* t4 = st.takt_nr(4);  // beat 9
    PRUEF(t4 && t4->sample == 9 * BEAT);
  }
  // 6) /k/set/neu keeps the meter: after the new axis the bars are still 3 beats
  {
    Stand st;
    st.set_neu(1, 120.0);
    st.taktart(2, 3);
    st.bis(7 * BEAT);
    st.takt.clear();
    st.set_neu(3, 120.0);
    st.bis(8 * BEAT + 7 * BEAT);
    // the new axis starts at the next cycle: beat 0 there, bars at 3 and 6 beats after it
    PRUEF(st.takt.size() >= 3);
    if (st.takt.size() >= 3) PRUEF(st.takt[1].takt == 2 && st.takt[1].beat == 3.0);
  }
  PRUEF(g_allokationen == 0);
  PRUEF_ENDE();
}

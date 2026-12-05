// Kern schreibt den Hüllkurven-Ring §6.2 am Mess-Abgriff (vor dem Fader, nach EQ und Filter, ADR 008): ein
// geschlossenes Deck (Fader −200 dB, Vorgabe) ist im Kanal deck/1 sichtbar, erreicht aber master nicht;
// Slot 11 (stream 9) ohne Quelle bleibt konstant null (K9: Slot-Tabelle by name, 0, 1 = Container A, B, 2, 3 = Player 3, 4, 12, 13 = Container C, D, 8..10 = Ströme 5..7, Fall 10); das 48er-Raster hält auch über einen Sample-Sprung (/k/set/neu, M1).
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <algorithm>
#include <vector>

#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/hulls.h"
#include "core35.h"

bool g_waechter = false;

using namespace k35;

namespace {
const char* G = R"({"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"v","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"o.x"}]})";
}

static cdj_huellen_kopf* neue_huellen() {
  auto* h = (cdj_huellen_kopf*)std::aligned_alloc(64, CDJ_HUELLEN_BYTES);
  cdj_huellen_init(h);
  return h;
}

// Alle Datensätze eines Kanals von r_von bis r_bis (exklusiv) aus dem Ring lesen.
static std::vector<cdj_huellen_satz> lies(cdj_huellen_kopf* h, uint64_t r_von, uint64_t r_bis, unsigned kanal) {
  std::vector<cdj_huellen_satz> v;
  for (uint64_t r = r_von; r < r_bis; ++r) v.push_back(*cdj_huellen_ort(h, r, kanal));
  return v;
}

int main() {
  Arbeitsbestand ab("test_kern_huellen");
  traeger(ab.pfad, "c1c0000000000e01", "--freq 1000 --ohne-klick --traeger 0.25");

  // Fall 1+2: Ring im Speicher, verbunden, Deck geladen und gestartet (MINOR 3: nur geladen bleibt stumm).
  Lauf x(ab.pfad, "config/controller/softcontroller.json");
  cdj_huellen_kopf* h = neue_huellen();
  x.kern->verbinde_huellen(h);
  x.laden(1, "c1c0000000000e01");
  x.zyklen(10 * N);
  x.start(1, 2.0);
  const uint64_t r0 = cdj_lade(&h->w);

  // Fall 3+4: 1 s Zyklen fahren.
  x.zyklen(x.kern->sample() + 48000);
  const uint64_t r1 = cdj_lade(&h->w);
  const uint64_t geschrieben = r1 - r0;
  std::printf("huellen: %llu Datensaetze in ~1s (r0=%llu r1=%llu)\n", (unsigned long long)geschrieben,
              (unsigned long long)r0, (unsigned long long)r1);
  PRUEF(geschrieben >= 990);

  const auto deck1 = lies(h, r0, r1, 0);
  const auto master = lies(h, r0, r1, 14);
  const auto erz5 = lies(h, r0, r1, 11);  // slot 11 = stream 9: no source in this test, silent

  bool deck1_sichtbar = false;
  for (const auto& s : deck1)
    if (s.spitze > 0.01f) deck1_sichtbar = true;
  PRUEF(deck1_sichtbar);  // hinter geschlossenem Fader sichtbar (Mess-Abgriff vor dem Fader)

  bool master_still = true;
  for (const auto& s : master)
    if (s.spitze >= 1e-6f) master_still = false;
  PRUEF(master_still);  // geschlossener Fader erreicht den Master nicht

  bool erz5_null = true;
  for (const auto& s : erz5)
    if (s.band[0] != 0.0f || s.band[1] != 0.0f || s.band[2] != 0.0f || s.band[3] != 0.0f || s.band[4] != 0.0f ||
        s.band[5] != 0.0f || s.spitze != 0.0f)
      erz5_null = false;
  PRUEF(erz5_null);

  // Fall 4: sample steigt je Datensatz um 48, (sample+1) % 48 == 0, beat steigt monoton.
  bool schritt48 = true, raster48 = true, monoton = true;
  for (size_t i = 0; i < master.size(); ++i) {
    if ((master[i].sample + 1) % 48 != 0) raster48 = false;
    if (i > 0) {
      if (master[i].sample - master[i - 1].sample != 48) schritt48 = false;
      if (master[i].beat <= master[i - 1].beat) monoton = false;
    }
  }
  PRUEF(schritt48);
  PRUEF(raster48);
  PRUEF(monoton);

  // Fall 5: Negativ-Kontrolle — ein zweiter Kern ohne verbundenen Ring stürzt nicht ab und schreibt nichts hinein.
  {
    Lauf x2(ab.pfad, "config/controller/softcontroller.json");
    cdj_huellen_kopf* h2 = neue_huellen();
    // bewusst NICHT verbinden (verbinde_huellen bleibt bei der Vorgabe nullptr)
    x2.laden(1, "c1c0000000000e01");
    x2.zyklen(10 * N);
    x2.start(1, 2.0);
    x2.zyklen(x2.kern->sample() + 20000);  // lief ohne Absturz bis hierher
    PRUEF(cdj_lade(&h2->w) == 0);  // der separate Puffer wurde nie berührt
    std::free(h2);
  }

  // Fall 6: Fader-Probe — deck/1/fader auf 0 (Quelle andreas, Dauer 0), 0,5 s fahren: jetzt erreicht master.
  const uint64_t r2 = cdj_lade(&h->w);
  x.teil("deck/1/fader", 0.0f, x.kern->karte().beat_at((double)x.kern->sample()), 0.0, "andreas");
  x.zyklen(x.kern->sample() + 24000);
  const uint64_t r3 = cdj_lade(&h->w);
  const auto master2 = lies(h, r2, r3, 14);
  bool master_jetzt_laut = false;
  for (const auto& s : master2)
    if (s.spitze > 0.01f) master_jetzt_laut = true;
  PRUEF(master_jetzt_laut);

  // Fall 7: Sample-Sprung /k/set/neu — danach wieder (sample+1)%48==0 für jeden Datensatz, und alle belegten
  // Kanäle (deck/1 geladen, master, cue immer) tragen im selben Datensatz dasselbe sample.
  const uint64_t r4 = cdj_lade(&h->w);
  cdj::Befehl neu_b = x.neu(cdj::Befehl::SET_NEU, "pruefstand");
  neu_b.bpm = 128.0;
  x.sende(neu_b);
  x.zyklen(x.kern->sample() + 20000);
  const uint64_t r5 = cdj_lade(&h->w);
  const auto master_nach = lies(h, r4, r5, 14);
  const auto deck1_nach = lies(h, r4, r5, 0);
  const auto cue_nach = lies(h, r4, r5, 15);
  PRUEF(!master_nach.empty());
  bool nach_raster48 = true, gleiches_sample = true;
  for (size_t i = 0; i < master_nach.size(); ++i) {
    if ((master_nach[i].sample + 1) % 48 != 0) nach_raster48 = false;
    if (i < deck1_nach.size() && deck1_nach[i].sample != master_nach[i].sample) gleiches_sample = false;
    if (i < cue_nach.size() && cue_nach[i].sample != master_nach[i].sample) gleiches_sample = false;
  }
  PRUEF(nach_raster48);
  PRUEF(gleiches_sample);

  std::free(h);

  // Fall 8 (Nachfahrt Hauptinstanz 2026-09-28): der Schreiber lief über MIX_KANAELE (18) statt 16 Ring-Kanäle und schrieb
  // an der letzten Ring-Zeile 128 Bytes hinter das Ende (Kosten-Lauf: free(): invalid next size; ASan: SEGV in
  // AnalyseBaender::verarbeite). Wächter-Bytes hinter dem Ring, einen vollen Umlauf fahren: sie bleiben unberührt, und
  // in jeder Zeile tragen alle 16 Kanäle dasselbe sample.
  {
    constexpr size_t WACHE = 4096;
    auto* roh = (unsigned char*)std::aligned_alloc(64, CDJ_HUELLEN_BYTES + WACHE);
    std::memset(roh + CDJ_HUELLEN_BYTES, 0xA5, WACHE);
    auto* hw = (cdj_huellen_kopf*)roh;
    cdj_huellen_init(hw);
    Lauf y(ab.pfad, "config/controller/softcontroller.json");
    y.kern->verbinde_huellen(hw);
    y.laden(1, "c1c0000000000e01");
    y.zyklen(10 * N);
    y.start(1, 2.0);
    y.zyklen(y.kern->sample() + (int64_t)CDJ_HUELLEN_CAP * 48 + 48000);   // mehr als ein Umlauf
    const uint64_t w = cdj_lade(&hw->w);
    PRUEF(w > CDJ_HUELLEN_CAP);
    bool wache_heil = true;
    for (size_t i = 0; i < WACHE; ++i)
      if (roh[CDJ_HUELLEN_BYTES + i] != 0xA5) wache_heil = false;
    PRUEF(wache_heil);
    bool zeilen_gleich = true;
    for (uint64_t r = w - 1000; r < w; ++r)
      for (unsigned c = 1; c < CDJ_HUELLEN_KANAELE; ++c)
        if (cdj_huellen_ort(hw, r, c)->sample != cdj_huellen_ort(hw, r, 0)->sample) zeilen_gleich = false;
    PRUEF(zeilen_gleich);
    std::printf("Fall 8: w=%llu, Wache %s, Zeilen %s\n", (unsigned long long)w, wache_heil ? "heil" : "ZERSTOERT",
                zeilen_gleich ? "gleich" : "VERSCHOBEN");
    std::free(roh);
  }

  // Fall 9 (K9, slot table): player 3 plays and leads into container C (pad/1): slot 2 (raw buffer of player 3) and slot 12
  // (container C strip tap) carry the signal, slot 13 (container D, nothing loaded on deck 4) and slot 3 stay silent. With the
  // slots C and D swapped (mutation HUELLE_SLOT_C_VERTAUSCHT) slot 12 is silent and slot 13 carries it: red.
  {
    Lauf z(ab.pfad, "config/controller/softcontroller.json");
    cdj_huellen_kopf* h3 = neue_huellen();
    z.kern->verbinde_huellen(h3);
    z.laden(3, "c1c0000000000e01");
    z.zyklen(10 * N);
    z.start(3, 2.0);
    const uint64_t q0 = cdj_lade(&h3->w);
    z.zyklen(z.kern->sample() + 72000);   // the start at beat 2.0 is about 0.94 s away
    const uint64_t q1 = cdj_lade(&h3->w);
    auto laut = [&](unsigned kanal) {
      for (const auto& s : lies(h3, q0, q1, kanal))
        if (s.spitze > 0.01f) return true;
      return false;
    };
    PRUEF(laut(2));
    PRUEF(laut(12));
    PRUEF(!laut(13));
    PRUEF(!laut(3));
    PRUEF(!laut(0));
    std::free(h3);
  }
  // Fall 10 (stream slot table): the host returns of streams 5, 6 and 7 carry 0.5, 0.1 and 0.25. Slot 8 must show stream 5, slot 9 stream 6, slot 10
  // stream 7 (until 2026-12-01 every slot read the next stream: slot 8 carried stream 6, stream 5 was in no slot). Slot 11 (stream 9) and slots 4..6
  // (streams 1..3) have no source here and stay silent.
  {
    Lauf t(ab.pfad, "config/controller/softcontroller.json");
    cdj_huellen_kopf* h4 = neue_huellen();
    t.kern->verbinde_huellen(h4);
    t.erz_quelle[4] = [](int64_t) { return 0.5f; };
    t.erz_quelle[5] = [](int64_t) { return 0.1f; };
    t.erz_quelle[6] = [](int64_t) { return 0.25f; };
    t.zyklen(10 * N);
    const uint64_t u0 = cdj_lade(&h4->w);
    t.zyklen(t.kern->sample() + 24000);
    const uint64_t u1 = cdj_lade(&h4->w);
    auto spitze = [&](unsigned kanal) {
      float m = 0.0f;
      for (const auto& s : lies(h4, u0, u1, kanal)) m = std::max(m, s.spitze);
      return m;
    };
    PRUEF(std::fabs(spitze(8) - 0.5f) < 0.01f);
    PRUEF(std::fabs(spitze(9) - 0.1f) < 0.01f);
    PRUEF(std::fabs(spitze(10) - 0.25f) < 0.01f);
    PRUEF(spitze(11) == 0.0f);
    PRUEF(spitze(4) == 0.0f && spitze(5) == 0.0f && spitze(6) == 0.0f);
    std::printf("Fall 10: slots 8..10 = %.3f %.3f %.3f\n", spitze(8), spitze(9), spitze(10));
    t.kern->verbinde_huellen(nullptr);
    std::free(h4);
  }
  // Fall 11 (slot 11 = stream 9): a Baukasten graph sounds on stream 9 (no host return reaches it, so the harness cannot feed it). Slot 11 must carry the
  // stream buffer peak of strom_l[8]; slots 8..10 (streams 5..7) and 4..6 stay silent. Stream 9 read through a wrong index would leave slot 11 silent.
  {
    Lauf t(ab.pfad, "config/controller/softcontroller.json");
    cdj_huellen_kopf* h5 = neue_huellen();
    t.kern->verbinde_huellen(h5);
    char f[256] = {};
    CypherBk* g = cypher_bk_neu(G, 48000.0, f, sizeof f);
    PRUEF(g != nullptr);
    auto s = t.neu(cdj::Befehl::ERZ_STROM, "erzeuger");
    s.nr = 9;
    s.form = -1;
    s.politik = 1;
    s.zeiger = g;
    t.sende(s);
    auto* fe = new cdj::ErzFenster{};
    fe->strom = 9;
    fe->sendung = 1;
    fe->ab_beat = 0.0;
    fe->bis_beat = 8.0;
    cdj::ErzEv e{1.0, 57, 1, 1.0f};
    e.dauer = 4.0;
    fe->ev[fe->n++] = e;
    auto c = t.neu(cdj::Befehl::ERZ_FENSTER, "erzeuger");
    c.zeiger = fe;
    t.sende(c);
    t.zyklen(10 * N);
    const uint64_t v0 = cdj_lade(&h5->w);
    float puffer = 0.0f;
    for (int zyk = 0; zyk < 400; ++zyk) {
      t.zyklen(t.kern->sample() + N);
      const cdj::Quellpuffer& q = t.kern->quellpuffer();
      for (int i = 0; i < N; ++i) puffer = std::max(puffer, std::fabs(q.strom_l[8][i]));
    }
    const uint64_t v1 = cdj_lade(&h5->w);
    auto spitze = [&](unsigned kanal) {
      float m = 0.0f;
      for (const auto& x : lies(h5, v0, v1, kanal)) m = std::max(m, x.spitze);
      return m;
    };
    PRUEF(puffer > 0.01f);
    PRUEF(std::fabs(spitze(11) - puffer) < 0.01f * puffer + 0.001f);
    PRUEF(spitze(8) == 0.0f && spitze(9) == 0.0f && spitze(10) == 0.0f);
    PRUEF(spitze(4) == 0.0f && spitze(5) == 0.0f && spitze(6) == 0.0f);
    std::printf("Fall 11: slot 11 = %.3f (stream 9 buffer %.3f), slots 8..10 silent\n", spitze(11), puffer);
    t.kern->verbinde_huellen(nullptr);
    std::free(h5);
  }
  // Fall 12 (wave 28 K4, stream 10): the ring has no 17th slot, so stream 10 sits in the extension channel behind the 16 (CDJ_HUELLEN_STROM_SLOTS X(10, 16)).
  // A Baukasten graph sounds on stream 10: the extension channel must carry the peak of strom_l[9], on the same 48-sample grid as the master, while slots 8..11
  // and 4..6 stay silent. A ring whose header says no extension (a ring from before) is written in its 16 channels only and its extension bytes stay untouched.
  {
    for (const bool mit : {true, false}) {
      Lauf t(ab.pfad, "config/controller/softcontroller.json");
      constexpr size_t WACHE = 4096;
      auto* roh = (unsigned char*)std::aligned_alloc(64, CDJ_HUELLEN_BYTES + WACHE);
      std::memset(roh, 0xA5, CDJ_HUELLEN_BYTES + WACHE);   // 0xA5 everywhere: an untouched byte shows
      auto* h6 = (cdj_huellen_kopf*)roh;
      cdj_huellen_init(h6);
      if (!mit) h6->reserve[0] = 0;
      t.kern->verbinde_huellen(h6);
      char f[256] = {};
      CypherBk* g = cypher_bk_neu(G, 48000.0, f, sizeof f);
      PRUEF(g != nullptr);
      auto s = t.neu(cdj::Befehl::ERZ_STROM, "erzeuger");
      s.nr = 10;
      s.form = -1;
      s.politik = 1;
      s.zeiger = g;
      t.sende(s);
      auto* fe = new cdj::ErzFenster{};
      fe->strom = 10;
      fe->sendung = 1;
      fe->ab_beat = 0.0;
      fe->bis_beat = 8.0;
      cdj::ErzEv e{1.0, 57, 1, 1.0f};
      e.dauer = 4.0;
      fe->ev[fe->n++] = e;
      auto c = t.neu(cdj::Befehl::ERZ_FENSTER, "erzeuger");
      c.zeiger = fe;
      t.sende(c);
      t.zyklen(10 * N);
      const uint64_t v0 = cdj_lade(&h6->w);
      float puffer = 0.0f;
      for (int zyk = 0; zyk < 400; ++zyk) {
        t.zyklen(t.kern->sample() + N);
        const cdj::Quellpuffer& q = t.kern->quellpuffer();
        for (int i = 0; i < N; ++i) puffer = std::max(puffer, std::fabs(q.strom_l[9][i]));
      }
      const uint64_t v1 = cdj_lade(&h6->w);
      PRUEF(puffer > 0.01f);
      auto spitze = [&](unsigned kanal) {
        float m = 0.0f;
        for (const auto& x : lies(h6, v0, v1, kanal)) m = std::max(m, x.spitze);
        return m;
      };
      PRUEF(spitze(8) == 0.0f && spitze(9) == 0.0f && spitze(10) == 0.0f && spitze(11) == 0.0f);
      PRUEF(spitze(4) == 0.0f && spitze(5) == 0.0f && spitze(6) == 0.0f);
      PRUEF(roh[CDJ_HUELLEN_BYTES] == 0xA5 && roh[CDJ_HUELLEN_BYTES + WACHE - 1] == 0xA5);   // nothing behind the ring
      if (mit) {
        float z = 0.0f;
        bool raster = true, gleich = true;
        for (uint64_t r = v0; r < v1; ++r) {
          const cdj_huellen_satz* x = cdj_huellen_zusatz_ort(h6, r, 0);
          z = std::max(z, x->spitze);
          if (x->sample != cdj_huellen_ort(h6, r, 14)->sample || x->beat != cdj_huellen_ort(h6, r, 14)->beat) gleich = false;
          if ((x->sample + 1) % 48 != 0) raster = false;
        }
        PRUEF(std::fabs(z - puffer) < 0.01f * puffer + 0.001f);
        PRUEF(raster && gleich);
        std::printf("Fall 12: extension channel (stream 10) = %.3f (stream 10 buffer %.3f), grid %s\n", z, puffer, raster && gleich ? "ok" : "BAD");
      } else {
        const unsigned char* ze = (const unsigned char*)cdj_huellen_zusatz_ort(h6, 0, 0);
        bool unberuehrt = true;
        for (size_t i = 0; i < (size_t)CDJ_HUELLEN_CAP * 64; ++i)
          if (ze[i] != 0xA5) unberuehrt = false;
        PRUEF(unberuehrt);   // a ring without the extension flag: not one byte of the extension region is written
        std::printf("Fall 12: ring without the extension flag: extension untouched\n");
      }
      t.kern->verbinde_huellen(nullptr);
      std::free(roh);
    }
  }
  PRUEF_ENDE();
}

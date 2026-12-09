// Pad shots (rollslip task 16, spec 3.7, INTERFACES 4.6 /k/schuss, 17 I3b). Two parts, no JACK:
//   A) net thread over real UDP (e, f): /k/schuss is checked for form and range, the shot file below
//      <arbeitsbestand>/<id>/fassungen/<bpm1000>_r<f>/schuesse/<nr>.f32 is read for the tempo of the clock, a missing file is refused with
//      material_fehlt, a range or form violation with ausserhalb_bereich, and the ring stays empty for every refusal
//   B) core (core35.h, a click shot written by the test):
//      a) andreas, pad 1, ab_beat 8: the first sample of the shot is in player_l[2] at llround(sample_at(8)) exactly, receipts 1 queued, 2 at the
//         start sample, 3 at the end sample, the buffer comes back with SCHUSS_FREI; the other pad stays silent
//      b) pegel_db -6 gives the peak 0.5 * 10^(-6/20); +6 and -60 are taken
//      c) a second shot on pad 1 during the first: the first fades out linearly over 240 frames from the sample of the second, which starts at
//         its sample; receipt 3 of the first at the end of its fade; no allocation in the callback across it
//      d) cypher on an open pad without a licence: 6 kein_hoerschein at the start sample, silence, buffer back; with a licence whose content ends
//         in /s1 it plays (the same licence does not carry shot 2); with hoerschein_pflicht off it plays; on a closed pad it plays without
//      g) no allocation in the callback across start, replace and end; every buffer comes back exactly once
//      h) late: politik 0 -> 4 zu_spaet, politik 1 -> at the block start with receipt 5
//      i) /k/set/neu drops a waiting shot (7 abbruch) and cuts a sounding one; the buffers come back
//      j) the backstop in the core: pad 3, pegel 7 and a tempo the clock does not have are refused with 6, the buffer comes back
#include <arpa/inet.h>
#include <netinet/in.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>

#include <atomic>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <new>
#include <string>
#include <thread>

#include "cypherdj/net.h"
#include "cypherdj/schuss.h"
#include "peer.h"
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

namespace v = cypherdj::osc;
namespace fs = std::filesystem;
using namespace k35;

static const char* MID = "f0000000000000b6";

// a shot of `frames` stereo frames, every sample `wert` (the click: the edge at its first frame)
static cdj::SchussPuffer* puffer(int frames, float wert) {
  auto* p = new cdj::SchussPuffer();
  p->daten.assign(2 * static_cast<size_t>(frames), wert);
  return p;
}

static bool hole(cdj::Befehlsring* rb, cdj::Befehl& b) {
  for (int t = 0; t < 500; ++t) {
    if (rb->hole(b)) return true;
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
  return false;
}

// writes <ab>/<mid>/fassungen/<bpm1000>_r<f>/schuesse/<nr>.f32 with `frames` stereo frames of `wert`
static void schreibe_schuss(const std::string& ab, const char* mid, int bpm1000, int fassung, int nr, int frames, float wert) {
  const fs::path d = fs::path(ab) / mid / "fassungen" / (std::to_string(bpm1000) + "_r" + std::to_string(fassung)) / "schuesse";
  fs::create_directories(d);
  std::FILE* f = std::fopen((d / (std::to_string(nr) + ".f32")).c_str(), "wb");
  PRUEF(f != nullptr);
  if (!f) return;
  std::vector<float> x(2 * static_cast<size_t>(frames), wert);
  std::fwrite(x.data(), sizeof(float), x.size(), f);
  std::fclose(f);
}

// ---- A) the net thread -------------------------------------------------------------------------------------------------------------------
static void teil_a() {
  Arbeitsbestand ab("test_kern_schuss_netz");
  schreibe_schuss(ab.pfad, MID, 128000, 1, 1, 3000, 0.5f);
  auto* bef = new cdj::Befehlsring();
  auto* ere = new cdj::Ereignisring();
  std::atomic<bool> stop{false};
  cdj::Netz netz(0, true, bef, ere);
  netz.setze_schuss_ordner(ab.pfad);
  std::thread faden([&] { netz.laufen(stop); });
  Gegenstelle g(netz.port());
  { cdj::osc::Schreiber s(v::k_hallo); s.s("pruefstand").i(g.port).i(1); g.sende(s); }
  PRUEF(g.warte("/k/willkommen", 500));
  cdj::Ereignis u{};   // the clock of the core: 128 BPM, the tempo the shot folder is named by
  u.art = cdj::Ereignis::UHR;
  u.bpm = 128.0;
  PRUEF(ere->schiebe(u));
  PRUEF(g.warte("/uhr", 500));

  cdj::Befehl b{};
  auto schuss = [&](int64_t id, const char* quelle, const char* mat, int fassung, int nr, int pad, float db, int politik) {
    cdj::osc::Schreiber s(v::k_schuss);
    s.h(id).s(quelle).d(64.0).s(mat).i(fassung).i(nr).i(pad).f(db).i(politik);
    g.sende(s);
  };
  auto abgelehnt = [&](int64_t id, const char* grund) {
    PRUEF(g.warte("/q", 500) && g.h(0) == id && g.i(2) == 6 && !std::strcmp(g.s(5), grund));
    PRUEF(!bef->hole(b));
  };
  // taken: the buffer holds the 3000 frames of the file, the fields reach the callback
  schuss(1, "cypher", MID, 1, 1, 2, -6.0f, 1);
  PRUEF(hole(bef, b) && b.art == cdj::Befehl::SCHUSS && b.id == 1 && b.deck == 2 && b.nr == 1 && b.fassung == 1 && b.politik == 1);
  PRUEF(!std::strcmp(b.material_id, MID) && !std::strcmp(b.quelle, "cypher") && b.ab_beat == 64.0);
  PRUEF_NAH(b.wert, -6.0, 1e-6);
  const auto* p = static_cast<const cdj::SchussPuffer*>(b.zeiger);
  PRUEF(p != nullptr && p->frames() == 3000);
  if (p) PRUEF(p->daten[0] == 0.5f && p->daten[5999] == 0.5f);
  delete p;
  // the edges of the range are taken
  schuss(2, "andreas", MID, 1, 1, 1, -60.0f, 0);
  PRUEF(hole(bef, b) && b.id == 2 && b.deck == 1);
  delete static_cast<const cdj::SchussPuffer*>(b.zeiger);
  schuss(3, "andreas", MID, 1, 1, 1, 6.0f, 0);
  PRUEF(hole(bef, b) && b.id == 3);
  delete static_cast<const cdj::SchussPuffer*>(b.zeiger);
  // e) a missing file (another number, another version, another tempo of the clock)
  schuss(4, "andreas", MID, 1, 9, 1, 0.0f, 0);
  abgelehnt(4, "material_fehlt");
  schuss(5, "andreas", MID, 2, 1, 1, 0.0f, 0);
  abgelehnt(5, "material_fehlt");
  schuss(6, "andreas", "f0000000000000b7", 1, 1, 1, 0.0f, 0);
  abgelehnt(6, "material_fehlt");
  // f) range and form
  schuss(7, "andreas", MID, 1, 1, 1, 7.0f, 0);
  abgelehnt(7, "ausserhalb_bereich");
  schuss(8, "andreas", MID, 1, 1, 3, 0.0f, 0);
  abgelehnt(8, "ausserhalb_bereich");
  schuss(9, "andreas", MID, 1, 1, 0, 0.0f, 0);
  abgelehnt(9, "ausserhalb_bereich");
  schuss(10, "andreas", MID, 1, 1, 1, -60.5f, 0);
  abgelehnt(10, "ausserhalb_bereich");
  schuss(11, "andreas", MID, 1, 1, 1, 0.0f, 2);
  abgelehnt(11, "ausserhalb_bereich");
  schuss(12, "andreas", MID, 0, 1, 1, 0.0f, 0);
  abgelehnt(12, "ausserhalb_bereich");
  schuss(13, "andreas", "nicht-hex", 1, 1, 1, 0.0f, 0);
  abgelehnt(13, "ausserhalb_bereich");
  schuss(14, "dj", MID, 1, 1, 1, 0.0f, 0);
  abgelehnt(14, "ausserhalb_bereich");
  schuss(15, "andreas", MID, 1, 0, 1, 0.0f, 0);   // shot number 0 does not exist
  abgelehnt(15, "ausserhalb_bereich");
  // a path trick in the id never leaves the shot folder
  schuss(16, "andreas", "../../../etc/pass", 1, 1, 1, 0.0f, 0);
  abgelehnt(16, "ausserhalb_bereich");
  // the core hands a shot buffer back: the net thread takes it from the ring and frees it (a later UHR reaching us proves the order)
  cdj::Ereignis fr{};
  fr.art = cdj::Ereignis::SCHUSS_FREI;
  fr.status = 1;
  fr.zeiger = puffer(100, 0.1f);
  PRUEF(ere->schiebe(fr));
  PRUEF(ere->schiebe(u));
  PRUEF(g.warte("/uhr", 500));
  stop = true;
  faden.join();
  delete bef;
  delete ere;
}

// ---- B) the core -------------------------------------------------------------------------------------------------------------------------
struct SLauf : Lauf {
  std::vector<float> pl[2];   // player_l[2] and player_l[3], one value per sample of the time axis
  explicit SLauf(const std::string& ab) : Lauf(ab) {}
  void bis(int64_t s) {
    while (kern->sample() < s) {
      const int64_t n0 = kern->sample();
      zyklen(n0 + N);
      for (int p = 0; p < 2; ++p) {
        pl[p].resize(n0 + N);
        std::memcpy(&pl[p][n0], kern->quellpuffer().player_l[2 + p], sizeof(float) * N);
      }
    }
  }
  int64_t sample_von(double beat) const { return std::llround(kern->karte().sample_at(beat)); }
  int64_t schuss(int pad, double ab, int nr, float db, cdj::SchussPuffer* p, const char* quelle = "andreas", int politik = 0) {
    cdj::Befehl b = neu(cdj::Befehl::SCHUSS, quelle);
    b.deck = pad;
    b.ab_beat = ab;
    b.nr = nr;
    b.wert = db;
    b.politik = politik;
    b.fassung = 1;
    b.zeiger = p;
    std::snprintf(b.material_id, sizeof b.material_id, "%s", MID);
    return sende(b);
  }
  // the first sample in [von, bis) of pad `p` (0 or 1) that is not zero, -1 when none
  int64_t erste(int p, int64_t von, int64_t bis) const {
    for (int64_t i = von; i < bis && i < static_cast<int64_t>(pl[p].size()); ++i)
      if (pl[p][i] != 0.0f) return i;
    return -1;
  }
  float spitze(int p, int64_t von, int64_t bis) const {
    float m = 0.0f;
    for (int64_t i = von; i < bis && i < static_cast<int64_t>(pl[p].size()); ++i) m = std::fmax(m, std::fabs(pl[p][i]));
    return m;
  }
  // how often the core handed this buffer back (SCHUSS_FREI, status 1)
  int zurueck(const cdj::SchussPuffer* p) const {
    int n = 0;
    for (const auto& e : ev)
      if (e.art == cdj::Ereignis::SCHUSS_FREI && e.status == 1 && e.zeiger == p) ++n;
    return n;
  }
  // a part that opens the fader of a pad (as Andreas' hand), so that I3b sees an open pad
  void pad_auf(int pad, double ab) {
    char pfad[24];
    std::snprintf(pfad, sizeof pfad, "pad/%d/fader", pad);
    teil(pfad, 0.0f, ab, 0.0, "andreas");
  }
  int64_t hoerschein(const char* hs, const char* kanal, int nr, double gueltig_bis) {
    cdj::Befehl b = neu(cdj::Befehl::HOERSCHEIN);
    std::snprintf(b.hoerschein, sizeof b.hoerschein, "%s", hs);
    std::snprintf(b.pfad, sizeof b.pfad, "%s", kanal);
    std::snprintf(b.material_id, sizeof b.material_id, "%s", MID);
    b.bpm = 128.0;
    b.bpm_milli = 128000;
    b.fassung = 1;
    b.nr = nr;
    b.ab_beat = gueltig_bis;
    b.quell_von = -1e9;
    b.quell_bis = 1e9;
    return sende(b);
  }
};

static void teil_b() {
  Arbeitsbestand ab("test_kern_schuss");

  // a) one shot: start sample, receipts, end, buffer back
  {
    SLauf x(ab.pfad);
    x.bis(4 * N);
    auto* p = puffer(3000, 0.5f);
    const int64_t id = x.schuss(1, 8.0, 1, 0.0f, p);
    const int64_t S = x.sample_von(8.0);
    PRUEF(S == 8 * SPB);
    x.bis(S + 4000);
    PRUEF(x.erste(0, 0, S + 4000) == S);
    PRUEF(x.pl[0][S - 1] == 0.0f);
    PRUEF_NAH(x.pl[0][S], 0.5, 1e-9);
    PRUEF_NAH(x.pl[0][S + 2999], 0.5, 1e-9);
    PRUEF(x.pl[0][S + 3000] == 0.0f);
    PRUEF(x.spitze(1, 0, S + 4000) == 0.0f);   // pad 2 stays silent
    const Q* q1 = x.quittung(id, 1);
    const Q* q2 = x.quittung(id, 2);
    const Q* q3 = x.quittung(id, 3);
    PRUEF(q1 && q1->sample < S);
    PRUEF(q2 && q2->sample == S && q2->grund.empty());
    PRUEF(q3 && q3->sample == S + 3000);
    PRUEF(!x.quittung(id, 6) && !x.quittung(id, 4) && !x.quittung(id, 5));
    PRUEF(x.zurueck(p) == 1);
    delete p;
  }

  // b) the level: -6 dB, +6 dB, -60 dB
  {
    SLauf x(ab.pfad);
    x.bis(4 * N);
    auto* p1 = puffer(2000, 0.5f);
    auto* p2 = puffer(2000, 0.1f);
    auto* p3 = puffer(2000, 0.5f);
    x.schuss(1, 8.0, 1, -6.0f, p1);
    x.schuss(2, 9.0, 1, 6.0f, p2);
    x.schuss(1, 10.0, 1, -60.0f, p3);
    x.bis(11 * SPB);
    PRUEF_NAH(x.spitze(0, 8 * SPB, 8 * SPB + 2000), 0.5 * gain(-6.0), 1e-6);
    PRUEF_NAH(x.spitze(1, 9 * SPB, 9 * SPB + 2000), 0.1 * gain(6.0), 1e-6);
    PRUEF_NAH(x.spitze(0, 10 * SPB, 10 * SPB + 2000), 0.5 * gain(-60.0), 1e-6);
    PRUEF(x.zurueck(p1) == 1 && x.zurueck(p2) == 1 && x.zurueck(p3) == 1);
    delete p1;
    delete p2;
    delete p3;
  }

  // c) and g) a second shot on the same pad during the first; no allocation in the callback
  {
    SLauf x(ab.pfad);
    x.bis(4 * N);
    auto* p1 = puffer(3000, 0.5f);
    auto* p2 = puffer(2000, 0.25f);
    auto* p3 = puffer(1000, 0.125f);
    const int64_t id1 = x.schuss(1, 8.0, 1, 0.0f, p1);
    const double b2 = 8.0 + 1000.0 / SPB;
    const int64_t id2 = x.schuss(1, b2, 2, 0.0f, p2);
    const int64_t S1 = x.sample_von(8.0), S2 = x.sample_von(b2);
    PRUEF(S2 == S1 + 1000);
    x.bewachen = true;
    g_allokationen = 0;
    x.bis(S1 + 5000);
    x.bewachen = false;
    PRUEF(g_allokationen == 0);
    PRUEF(x.erste(0, 0, S1 + 5000) == S1);
    PRUEF_NAH(x.pl[0][S1 + 999], 0.5, 1e-9);                       // the first plays on until the second starts
    for (int k = 0; k < cdj::SCHUSS_FADE; ++k)                     // then it fades out linearly, the second is at its level at once
      PRUEF_NAH(x.pl[0][S2 + k], 0.25 + 0.5 * (1.0 - k / 240.0), 1e-6);
    PRUEF_NAH(x.pl[0][S2 + 240], 0.25, 1e-9);                      // the fade is over
    PRUEF_NAH(x.pl[0][S2 + 1999], 0.25, 1e-9);
    PRUEF(x.pl[0][S2 + 2000] == 0.0f);
    const Q* q3a = x.quittung(id1, 3);
    const Q* q3b = x.quittung(id2, 3);
    PRUEF(q3a && q3a->sample == S2 + cdj::SCHUSS_FADE);
    PRUEF(q3b && q3b->sample == S2 + 2000);
    PRUEF(x.quittung(id2, 2) && x.quittung(id2, 2)->sample == S2);
    PRUEF(x.zurueck(p1) == 1 && x.zurueck(p2) == 1);
    // a third one inside the fade of the second cuts the fade of the first at once: it is not lost, the buffer still comes back
    const int64_t id3 = x.schuss(1, 12.0, 3, 0.0f, p3);
    const int64_t S3 = x.sample_von(12.0);
    x.bis(S3 + 1500);
    PRUEF(x.quittung(id3, 2) && x.quittung(id3, 2)->sample == S3);
    PRUEF(x.zurueck(p3) == 1);
    delete p1;
    delete p2;
    delete p3;
  }
  {   // three shots within 240 frames: the fading one is cut by the third, every buffer comes back once
    SLauf x(ab.pfad);
    x.bis(4 * N);
    auto* p1 = puffer(3000, 0.5f);
    auto* p2 = puffer(3000, 0.25f);
    auto* p3 = puffer(1000, 0.125f);
    const int64_t id1 = x.schuss(1, 8.0, 1, 0.0f, p1);
    x.schuss(1, 8.0 + 1000.0 / SPB, 2, 0.0f, p2);
    x.schuss(1, 8.0 + 1100.0 / SPB, 3, 0.0f, p3);
    const int64_t S1 = x.sample_von(8.0);
    x.bis(S1 + 6000);
    PRUEF(x.zurueck(p1) == 1 && x.zurueck(p2) == 1 && x.zurueck(p3) == 1);
    const Q* q3a = x.quittung(id1, 3);
    PRUEF(q3a && q3a->sample == S1 + 1100);   // cut at the start of the third
    PRUEF_NAH(x.pl[0][S1 + 1100], 0.125 + 0.25 * (1.0 - 0.0 / 240.0), 1e-6);   // third full, second at the start of its fade
    delete p1;
    delete p2;
    delete p3;
  }

  // d) I3b: cypher on an open pad
  {
    SLauf x(ab.pfad);
    x.kern->hoerschein_pflicht(true);
    x.bis(4 * N);
    x.pad_auf(1, 2.0);
    x.bis(3 * SPB);
    auto* p1 = puffer(2000, 0.5f);
    const int64_t i1 = x.schuss(1, 8.0, 1, 0.0f, p1, "cypher");
    const int64_t S1 = x.sample_von(8.0);
    x.bis(S1 + 3000);
    const Q* q6 = x.quittung(i1, 6);
    PRUEF(q6 && q6->grund == "kein_hoerschein" && q6->sample == S1);
    PRUEF(!x.quittung(i1, 2) && x.spitze(0, 0, S1 + 3000) == 0.0f);
    PRUEF(x.zurueck(p1) == 1);
    // a licence naming shot 1 on pad/1
    const int64_t h1 = x.hoerschein("h1", "pad/1", 1, 200.0);
    x.bis(9 * SPB);
    PRUEF(x.quittung(h1, 3));
    auto* p2 = puffer(2000, 0.5f);
    auto* p3 = puffer(2000, 0.5f);
    const int64_t i2 = x.schuss(1, 10.0, 1, 0.0f, p2, "cypher");
    const int64_t i3 = x.schuss(1, 11.0, 2, 0.0f, p3, "cypher");   // shot 2: the licence names shot 1
    x.bis(12 * SPB);
    PRUEF(x.quittung(i2, 2) && x.quittung(i2, 2)->sample == 10 * SPB);
    PRUEF_NAH(x.spitze(0, 10 * SPB, 10 * SPB + 2000), 0.5, 1e-9);
    const Q* q6b = x.quittung(i3, 6);
    PRUEF(q6b && q6b->grund == "kein_hoerschein" && x.spitze(0, 11 * SPB, 11 * SPB + 2000) == 0.0f);
    PRUEF(x.zurueck(p2) == 1 && x.zurueck(p3) == 1);
    // a licence of another pad does not carry pad 1; the licence key of the player (deck/3) does
    x.hoerschein("h2", "pad/2", 3, 200.0);
    x.hoerschein("h3", "deck/3", 4, 200.0);
    auto* p4 = puffer(2000, 0.5f);
    auto* p5 = puffer(2000, 0.5f);
    auto* p6 = puffer(2000, 0.5f);
    const int64_t i4 = x.schuss(1, 13.0, 3, 0.0f, p4, "cypher");   // licence h2 names pad/2: refused on pad 1
    const int64_t i5 = x.schuss(1, 14.0, 4, 0.0f, p5, "cypher");   // licence h3 names the player of pad 1
    x.bis(15 * SPB);
    PRUEF(x.quittung(i4, 6) && x.quittung(i4, 6)->grund == "kein_hoerschein");
    PRUEF(x.quittung(i5, 2));
    // hoerschein_pflicht off: it plays without a licence
    x.kern->hoerschein_pflicht(false);
    const int64_t i6 = x.schuss(1, 16.0, 7, 0.0f, p6, "cypher");
    x.bis(17 * SPB);
    PRUEF(x.quittung(i6, 2) && x.quittung(i6, 2)->sample == 16 * SPB);
    delete p1;
    delete p2;
    delete p3;
    delete p4;
    delete p5;
    delete p6;
  }
  {   // a closed pad is the pre-listen: no licence needed. And andreas needs none on an open pad.
    SLauf x(ab.pfad);
    x.kern->hoerschein_pflicht(true);
    x.bis(4 * N);
    auto* p1 = puffer(2000, 0.5f);
    const int64_t i1 = x.schuss(2, 8.0, 1, 0.0f, p1, "cypher");   // pad/2 is closed
    x.pad_auf(1, 2.0);
    auto* p2 = puffer(2000, 0.5f);
    const int64_t i2 = x.schuss(1, 9.0, 1, 0.0f, p2, "andreas");   // pad/1 is open, but it is Andreas' own
    x.bis(10 * SPB);
    PRUEF(x.quittung(i1, 2) && x.quittung(i2, 2));
    PRUEF(!x.quittung(i1, 6) && !x.quittung(i2, 6));
    delete p1;
    delete p2;
  }
  {   // I3b holds for every source except andreas, not only cypher: a shot of another source on an open pad needs a licence too
    SLauf x(ab.pfad);
    x.kern->hoerschein_pflicht(true);
    x.bis(4 * N);
    x.pad_auf(1, 2.0);
    auto* p1 = puffer(2000, 0.5f);
    auto* p2 = puffer(2000, 0.5f);
    const int64_t i1 = x.schuss(1, 8.0, 1, 0.0f, p1, "leitstand");
    const int64_t i2 = x.schuss(1, 9.0, 1, 0.0f, p2, "werkstatt");
    x.bis(10 * SPB);
    PRUEF(x.quittung(i1, 6) && x.quittung(i1, 6)->grund == "kein_hoerschein" && !x.quittung(i1, 2));
    PRUEF(x.quittung(i2, 6) && x.quittung(i2, 6)->grund == "kein_hoerschein" && !x.quittung(i2, 2));
    PRUEF(x.zurueck(p1) == 1 && x.zurueck(p2) == 1);
    delete p1;
    delete p2;
  }

  // h) late shots
  {
    SLauf x(ab.pfad);
    x.bis(10 * SPB);
    auto* p1 = puffer(1000, 0.5f);
    auto* p2 = puffer(1000, 0.5f);
    const int64_t i1 = x.schuss(1, 2.0, 1, 0.0f, p1, "andreas", 0);   // beat 2 is long gone
    const int64_t i2 = x.schuss(2, 2.0, 1, 0.0f, p2, "andreas", 1);
    const int64_t t0 = x.kern->sample();
    x.bis(10 * SPB + 4 * N);
    const Q* q4 = x.quittung(i1, 4);
    PRUEF(q4 && q4->grund == "zu_spaet" && !x.quittung(i1, 2) && !x.quittung(i1, 5));
    PRUEF(x.zurueck(p1) == 1);
    const Q* q5 = x.quittung(i2, 5);
    PRUEF(q5 && q5->sample >= t0 && q5->sample < t0 + 2 * N && !x.quittung(i2, 2) && !x.quittung(i2, 4));
    PRUEF(q5 && x.erste(1, t0, 10 * SPB + 4 * N) == q5->sample);   // it sounds from the block start it was moved to
    PRUEF(x.quittung(i2, 3));
    delete p1;
    delete p2;
  }

  // i) a new time axis drops a waiting shot and cuts a sounding one
  {
    SLauf x(ab.pfad);
    x.bis(4 * N);
    auto* p1 = puffer(40000, 0.5f);
    auto* p2 = puffer(2000, 0.5f);
    const int64_t i1 = x.schuss(1, 8.0, 1, 0.0f, p1);
    const int64_t i2 = x.schuss(2, 20.0, 1, 0.0f, p2);
    x.bis(8 * SPB + 1000);   // the first sounds
    PRUEF(x.quittung(i1, 2) && !x.quittung(i1, 3));
    cdj::Befehl b = x.neu(cdj::Befehl::SET_NEU, "pruefstand");
    b.bpm = 128.0;
    x.sende(b);
    x.zyklen(x.kern->sample() + 4 * N);
    const Q* q7 = x.quittung(i2, 7);
    PRUEF(q7 && q7->grund == "abbruch" && !x.quittung(i2, 2));
    PRUEF(x.quittung(i1, 3));   // the sounding one ends with the old axis
    PRUEF(x.zurueck(p1) == 1 && x.zurueck(p2) == 1);
    delete p1;
    delete p2;
  }

  // j) the backstop in the core
  {
    SLauf x(ab.pfad);
    x.bis(4 * N);
    auto* p1 = puffer(100, 0.5f);
    auto* p2 = puffer(100, 0.5f);
    auto* p3 = puffer(100, 0.5f);
    const int64_t i1 = x.schuss(3, 8.0, 1, 0.0f, p1);
    const int64_t i2 = x.schuss(1, 8.0, 1, 7.0f, p2);
    const int64_t i3 = x.schuss(1, 8.0, 1, 0.0f, nullptr);   // no buffer
    cdj::Befehl bt = x.neu(cdj::Befehl::SCHUSS, "andreas");   // the net thread looked at 130 BPM, the clock runs 128: not this version
    bt.deck = 1;
    bt.ab_beat = 8.0;
    bt.nr = 1;
    bt.fassung = 1;
    bt.bpm_milli = 130000;
    bt.zeiger = p3;
    std::snprintf(bt.material_id, sizeof bt.material_id, "%s", MID);
    const int64_t i4 = x.sende(bt);
    x.bis(4 * N + 4 * N);
    PRUEF(x.quittung(i4, 6) && x.quittung(i4, 6)->grund == "material_fehlt" && x.zurueck(p3) == 1);
    PRUEF(x.quittung(i1, 6) && x.quittung(i1, 6)->grund == "ausserhalb_bereich" && x.zurueck(p1) == 1);
    PRUEF(x.quittung(i2, 6) && x.quittung(i2, 6)->grund == "ausserhalb_bereich" && x.zurueck(p2) == 1);
    PRUEF(x.quittung(i3, 6));
    delete p1;
    delete p2;
    delete p3;
  }
}

int main() {
  teil_a();
  teil_b();
  PRUEF_ENDE();
}

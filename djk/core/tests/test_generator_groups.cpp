// Strudel machine (drum rack), plan 2026-12-16 W3-A: groups of a kit (round robin, random, velocity layers) at the voice start of the Erzeuger.
// A variant is told by its level: the sound of member i is a constant 0.1 * (i + 1), so the peak of a hit divided by its velocity names the member.
//   1  implicit round robin (a kit file without `gruppen`): 8 hits of the head of a bank with 4 variants play 0 1 2 3 0 1 2 3; a bank with one variant
//      and a note that is not a head play as before
//   2  the round advances by onset, not by window: a window that is replaced before its onset (re-sent three times, once in the middle of the run)
//      does not move it
//   3  an explicit variant (ErzEv::variante, tail flag 107) plays the named note and leaves the round alone
//   4  velocity layers (`schichten`): velocity 0.2 / 0.9 pick layer 1 / 2, round robin inside the layer, the layers keep their own rounds
//   5  `zufall` is deterministic: the same hit at the same sample gives the same member (twice in a row and in a second Erzeuger), all members
//      come up, and it is not a round robin
//   6  a pad hit (Erzeuger::pad) picks the same way (round robin, layer by its velocity), the round is shared with the pattern hits of the stream
//   7  another kit on the stream (setze_strom) starts the round again, the same kit again does not
//   8  the opt-out `"gruppen": []` and a kit without banks play one variant always; the loader makes the implicit groups (n_implizit) and an
//      explicit `gruppen` replaces them; lade_kits moves the groups of the second kit to KIT_NOTEN + note
//   9  every member plays with its own pad defaults (pan 0 on member 1 only)
//  10  the allocation trap (alloc_intercept.h): no allocation, lock or sleep in block() and pad() while groups are picked
#include <unistd.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <memory>
#include <string>
#include <vector>

#include "cypherdj/generator.h"
#include "cypherdj/kit.h"
#include "cypherdj/kit_param_ev.h"
#include "check.h"
#include "alloc_intercept.h"   // last: replaces malloc and relatives. Exactly one translation unit per program includes it.

namespace fs = std::filesystem;

namespace {

constexpr int N = 128;                 // the quantum of the studio
constexpr double SPB = 22500.0;        // samples per beat at 128 bpm and 48 kHz
constexpr int64_t ABSTAND = 4096;      // samples between two hits (32 blocks): a sound (1000 frames) has ended before the next one
constexpr int64_t LAENGE = 1000;       // frames of a member

void f32_konstant(const fs::path& p, float x) {
  std::vector<float> d(static_cast<size_t>(LAENGE) * 2, x);
  std::ofstream o(p, std::ios::binary);
  o.write(reinterpret_cast<const char*>(d.data()), static_cast<std::streamsize>(d.size() * sizeof(float)));
}

// A kit folder: `banken` is a list of (bank name, variants); the sounds sit on notes 0, 1, 2, ... in this order, member i of a bank at level 0.1 * (i + 1).
// `kopf` goes into the top of kit.json (for example "gruppen": ...), `schema` is its schema.
struct BankSpec { const char* name; int n; };
std::unique_ptr<cdj::Kit> lade(const fs::path& dir, const char* ordner, std::initializer_list<BankSpec> banken, const std::string& kopf = "", int schema = 1,
                               const std::string& pad_json = "") {
  fs::create_directories(dir / ordner);
  std::string j = "{\"schema\":" + std::to_string(schema) + ",\"name\":\"" + ordner + "\"," + kopf + "\"klaenge\":[";
  int note = 0;
  bool erster = true;
  for (const BankSpec& b : banken)
    for (int v = 0; v < b.n; ++v) {
      const std::string datei = std::string(b.name) + "_" + std::to_string(v) + ".f32";
      f32_konstant(dir / ordner / datei, 0.1f * static_cast<float>(v + 1));
      j += std::string(erster ? "" : ",") + "{\"note\":" + std::to_string(note) + ",\"name\":\"" + b.name + ":" + std::to_string(v) + "\",\"datei\":\"" + datei +
           "\",\"frames\":" + std::to_string(LAENGE) + (v == 1 ? pad_json : "") + "}";
      erster = false;
      ++note;
    }
  std::ofstream(dir / ordner / "kit.json") << j << "]}";
  std::string f;
  auto k = cdj::lade_kit((dir / ordner).string(), &f);
  if (!k) std::fprintf(stderr, "lade %s: %s\n", ordner, f.c_str());
  PRUEF(k);
  return k;
}

struct Welt {
  cdj::Karte karte{128.0, 0};
  std::unique_ptr<cdj::Erzeuger> erz = std::make_unique<cdj::Erzeuger>();   // several MB: on the heap
  std::vector<float> puffer_l = std::vector<float>(cdj::MIX_KANAELE * N), puffer_r = puffer_l;
  float* l[cdj::MIX_KANAELE];
  float* r[cdj::MIX_KANAELE];
  std::vector<float> aus_l, aus_r;   // stream 1 over all blocks
  int64_t s = 0;
  AbfangZahlen az;
  bool abfang = false;
  Welt() {
    for (int k = 0; k < cdj::MIX_KANAELE; ++k) { l[k] = &puffer_l[k * N]; r[k] = &puffer_r[k * N]; }
    aus_l.reserve(1 << 20);
    aus_r.reserve(1 << 20);
  }
  void block() {
    std::fill(puffer_l.begin(), puffer_l.end(), 0.0f);
    std::fill(puffer_r.begin(), puffer_r.end(), 0.0f);
    if (abfang) abfang_an();
    erz->block(karte, s, N, l, r);
    if (abfang) { abfang_aus(); az += abfang_zahlen(); }
    aus_l.insert(aus_l.end(), l[0], l[0] + N);
    aus_r.insert(aus_r.end(), r[0], r[0] + N);
    s += N;
  }
  void bis(int64_t ende) { while (s < ende) block(); }
  // a window [ab, bis) beats with the given events (it replaces the events of the stream that are not played yet in that range)
  void fenster(const std::vector<cdj::ErzEv>& evs, double ab_beat = 0.0, double bis_beat = 64.0) {
    auto f = std::make_unique<cdj::ErzFenster>();
    f->strom = 1;
    f->sendung = 1;
    f->ab_beat = ab_beat;
    f->bis_beat = bis_beat;
    for (const auto& e : evs) f->ev[f->n++] = e;
    erz->fenster(*f, ab_beat);
  }
};

cdj::ErzEv ev_bei(int64_t smp, int note, float vel) { return cdj::ErzEv{static_cast<double>(smp) / SPB, note, 1, vel}; }

// n hits of `note` at ABSTAND, ABSTAND, ...: the events
std::vector<cdj::ErzEv> reihe(int n, int note, float vel, int64_t ab = ABSTAND) {
  std::vector<cdj::ErzEv> v;
  for (int i = 0; i < n; ++i) v.push_back(ev_bei(ab + i * ABSTAND, note, vel));
  return v;
}

float spitze(const std::vector<float>& v, int64_t von, int64_t bis) {
  float m = 0.0f;
  for (int64_t i = std::max<int64_t>(von, 0); i < bis && i < static_cast<int64_t>(v.size()); ++i) m = std::fmax(m, std::fabs(v[static_cast<size_t>(i)]));
  return m;
}

// The member the hit at sample t played (its level divided by the velocity, in tenths minus one); -1: silent
int mitglied(const std::vector<float>& v, int64_t t, float vel) {
  const float sp = spitze(v, t, t + LAENGE);
  if (!(sp > 0.0f)) return -1;
  return static_cast<int>(std::lround(sp / (vel * 0.1f))) - 1;
}

std::vector<int> folge(const std::vector<float>& v, int n, float vel, int64_t ab = ABSTAND) {
  std::vector<int> r;
  for (int i = 0; i < n; ++i) r.push_back(mitglied(v, ab + i * ABSTAND, vel));
  return r;
}

std::string zeige(const std::vector<int>& v) {
  std::string t;
  for (int x : v) t += std::to_string(x) + " ";
  return t;
}

bool gleich(const std::vector<int>& a, std::initializer_list<int> b) { return a == std::vector<int>(b); }

}  // namespace

int main() {
  using namespace cdj;
  const fs::path dir = fs::path("/dev/shm") / ("test_erzeuger_gruppen_" + std::to_string(getpid()));
  fs::create_directories(dir);
  // hh: notes 0..3 (4 variants), bd: note 4 (one variant), sn: notes 5, 6 (2 variants)
  auto kit = lade(dir, "impl", {{"hh", 4}, {"bd", 1}, {"sn", 2}});
  PRUEF(kit && kit->n_implizit == 2 && kit->n_gruppen == 0);
  if (!kit) return 1;

  {  // 1) implicit round robin
    Welt w;
    w.erz->setze_strom(1, kit.get());
    w.fenster(reihe(8, 0, 1.0f));
    w.bis(10 * ABSTAND);
    const auto f = folge(w.aus_l, 8, 1.0f);
    std::printf("1 implicit rr: %s\n", zeige(f).c_str());
    PRUEF(gleich(f, {0, 1, 2, 3, 0, 1, 2, 3}));
    // the bank with one variant and a member that heads nothing play as asked
    Welt a;
    a.erz->setze_strom(1, kit.get());
    a.fenster(reihe(3, 4, 1.0f));
    a.bis(5 * ABSTAND);
    PRUEF(gleich(folge(a.aus_l, 3, 1.0f), {0, 0, 0}));
    Welt b;
    b.erz->setze_strom(1, kit.get());
    b.fenster(reihe(3, 2, 1.0f));   // note 2 is hh:2, not a head
    b.bis(5 * ABSTAND);
    PRUEF(gleich(folge(b.aus_l, 3, 1.0f), {2, 2, 2}));
    // two heads keep two rounds: hh (note 0) and sn (note 5)
    Welt c;
    c.erz->setze_strom(1, kit.get());
    std::vector<ErzEv> evs;
    for (int i = 0; i < 4; ++i) {
      evs.push_back(ev_bei(ABSTAND * (2 * i + 1), 0, 1.0f));
      evs.push_back(ev_bei(ABSTAND * (2 * i + 2), 5, 1.0f));
    }
    c.fenster(evs);
    c.bis(10 * ABSTAND);
    const auto fc = folge(c.aus_l, 8, 1.0f);
    std::printf("1 two heads: %s\n", zeige(fc).c_str());
    PRUEF(gleich(fc, {0, 0, 1, 1, 2, 0, 3, 1}));
  }
  {  // 2) a replaced window does not advance the round
    Welt w;
    w.erz->setze_strom(1, kit.get());
    auto evs = reihe(8, 0, 1.0f);
    w.fenster(evs);
    w.fenster(evs);
    w.fenster(evs);
    w.bis(3 * ABSTAND + 500);   // the hits at ABSTAND, 2 * ABSTAND and 3 * ABSTAND have run (the third has started)
    // the rest of the pattern again, from the next beat on: the events that are not played yet are replaced
    const double jetzt = static_cast<double>(w.s) / SPB;
    std::vector<ErzEv> rest;
    for (const ErzEv& e : evs) if (e.beat >= jetzt) rest.push_back(e);
    PRUEF(rest.size() == 5);
    w.fenster(rest, jetzt);
    w.fenster(rest, jetzt);
    w.bis(10 * ABSTAND);
    const auto f = folge(w.aus_l, 8, 1.0f);
    std::printf("2 replaced windows: %s\n", zeige(f).c_str());
    PRUEF(gleich(f, {0, 1, 2, 3, 0, 1, 2, 3}));
  }
  {  // 3) the pattern names the variant itself (flag 107): that note plays, the round stays where it was
    Welt w;
    w.erz->setze_strom(1, kit.get());
    auto evs = reihe(6, 0, 1.0f);
    evs[2].variante = true;   // the head named on purpose: hh:0 again, not the next variant
    evs[3].variante = true;
    w.fenster(evs);
    w.bis(8 * ABSTAND);
    const auto f = folge(w.aus_l, 6, 1.0f);
    std::printf("3 explicit variant: %s\n", zeige(f).c_str());
    PRUEF(gleich(f, {0, 1, 0, 0, 2, 3}));
  }
  {  // 4) velocity layers: 4 members, threshold 0.5: members 0 1 are layer 1, members 2 3 layer 2; each layer has its own round robin
    auto sk = lade(dir, "schichten", {{"k", 4}, {"x", 1}}, R"("gruppen":[{"art":"schichten","noten":[0,1,2,3],"schwellen":[0.5]}],)", 3);
    PRUEF(sk && sk->n_gruppen == 1 && sk->n_implizit == 0);
    Welt w;
    w.erz->setze_strom(1, sk.get());
    std::vector<ErzEv> evs;
    const float vs[8] = {0.2f, 0.9f, 0.2f, 0.9f, 0.2f, 0.9f, 0.4f, 0.5f};
    for (int i = 0; i < 8; ++i) evs.push_back(ev_bei(ABSTAND * (i + 1), 0, vs[i]));
    w.fenster(evs);
    w.bis(10 * ABSTAND);
    std::vector<int> f;
    for (int i = 0; i < 8; ++i) f.push_back(mitglied(w.aus_l, ABSTAND * (i + 1), vs[i]));
    std::printf("4 layers: %s\n", zeige(f).c_str());
    // 0.2 -> layer 1 (members 0, 1 in turn), 0.9 -> layer 2 (members 2, 3 in turn), 0.4 -> layer 1, 0.5 (threshold itself) -> layer 2
    PRUEF(f[0] == 0 && f[1] == 2 && f[2] == 1 && f[3] == 3 && f[4] == 0 && f[5] == 2 && f[6] == 1 && f[7] == 3);
    // three layers: thresholds 0.3 and 0.7 over 6 members
    auto sk3 = lade(dir, "schichten3", {{"k", 6}}, R"("gruppen":[{"art":"schichten","noten":[0,1,2,3,4,5],"schwellen":[0.3,0.7]}],)", 3);
    PRUEF(sk3 && sk3->n_gruppen == 1);
    Welt v;
    v.erz->setze_strom(1, sk3.get());
    std::vector<ErzEv> e3;
    const float v3[6] = {0.1f, 0.5f, 0.95f, 0.29f, 0.3f, 0.7f};
    for (int i = 0; i < 6; ++i) e3.push_back(ev_bei(ABSTAND * (i + 1), 0, v3[i]));
    v.fenster(e3);
    v.bis(8 * ABSTAND);
    std::vector<int> g;
    for (int i = 0; i < 6; ++i) g.push_back(mitglied(v.aus_l, ABSTAND * (i + 1), v3[i]));
    std::printf("4 three layers: %s\n", zeige(g).c_str());
    PRUEF(gleich(g, {0, 2, 4, 1, 3, 5}));   // layer by thresholds <= velocity: 0.1 -> 1, 0.5 -> 2, 0.95 -> 3, 0.29 -> 1 (second), 0.3 -> 2 (second), 0.7 -> 3 (second)
  }
  {  // 5) zufall: deterministic per (stream, group, onset sample)
    auto zk = lade(dir, "zufall", {{"r", 4}}, R"("gruppen":[{"art":"zufall","noten":[0,1,2,3]}],)", 3);
    PRUEF(zk && zk->n_gruppen == 1);
    const int n = 64;
    std::vector<std::vector<int>> lauf;
    for (int k = 0; k < 3; ++k) {   // the third run is a second Erzeuger with the same pattern again
      Welt w;
      w.erz->setze_strom(1, zk.get());
      w.fenster(reihe(n, 0, 1.0f));
      w.bis((n + 2) * ABSTAND);
      lauf.push_back(folge(w.aus_l, n, 1.0f));
    }
    PRUEF(lauf[0] == lauf[1] && lauf[1] == lauf[2]);
    bool alle[4] = {};
    bool rr = true;
    for (int i = 0; i < n; ++i) {
      if (lauf[0][i] >= 0 && lauf[0][i] < 4) alle[lauf[0][i]] = true;
      if (lauf[0][i] != i % 4) rr = false;
    }
    std::printf("5 zufall: %s\n", zeige(std::vector<int>(lauf[0].begin(), lauf[0].begin() + 16)).c_str());
    PRUEF(alle[0] && alle[1] && alle[2] && alle[3]);
    PRUEF(!rr);
    // another onset sample gives another draw (the hash sees the sample): the same pattern shifted by one sample is not the same sequence
    Welt w;
    w.erz->setze_strom(1, zk.get());
    w.fenster(reihe(n, 0, 1.0f, ABSTAND + 1));
    w.bis((n + 2) * ABSTAND);
    PRUEF(folge(w.aus_l, n, 1.0f, ABSTAND + 1) != lauf[0]);
    // the random pick holds no round: a pad hit and a pattern hit at the same sample would give the same member (the hash), so we only check that no count moves
    PRUEF(w.erz->stimmen() == 0);
  }
  {  // 6) a pad hit picks like a pattern hit; the round is the stream's
    Welt w;
    w.erz->setze_strom(1, kit.get());
    for (int i = 0; i < 6; ++i) {
      w.erz->pad(1, 0, 1.0f);
      w.bis(w.s + ABSTAND);
    }
    std::vector<int> f;
    for (int i = 0; i < 6; ++i) f.push_back(mitglied(w.aus_l, i * ABSTAND, 1.0f));
    std::printf("6 pad hits: %s\n", zeige(f).c_str());
    PRUEF(f[0] == 0 && f[1] == 1 && f[2] == 2 && f[3] == 3 && f[4] == 0 && f[5] == 1);
    // pad hits and pattern hits share the round: pad, pattern, pad, pattern
    Welt m;
    m.erz->setze_strom(1, kit.get());
    m.fenster({ev_bei(2 * ABSTAND, 0, 1.0f), ev_bei(4 * ABSTAND, 0, 1.0f)});
    m.erz->pad(1, 0, 1.0f);   // hh:0 at the first block
    m.bis(2 * ABSTAND - ABSTAND / 2);
    m.bis(3 * ABSTAND);
    m.erz->pad(1, 0, 1.0f);   // hh:2 (the pattern hit at 2 * ABSTAND took hh:1)
    m.bis(6 * ABSTAND);
    PRUEF(mitglied(m.aus_l, 0, 1.0f) == 0 && mitglied(m.aus_l, 2 * ABSTAND, 1.0f) == 1);
    PRUEF(mitglied(m.aus_l, 3 * ABSTAND, 1.0f) == 2 && mitglied(m.aus_l, 4 * ABSTAND, 1.0f) == 3);
    // layers by the velocity of a pad hit
    auto sk = lade(dir, "schichten_pad", {{"k", 4}}, R"("gruppen":[{"art":"schichten","noten":[0,1,2,3],"schwellen":[0.5]}],)", 3);
    Welt p;
    p.erz->setze_strom(1, sk.get());
    const float vs[4] = {0.2f, 0.9f, 0.3f, 0.8f};
    for (int i = 0; i < 4; ++i) {
      p.erz->pad(1, 0, vs[i]);
      p.bis(p.s + ABSTAND);
    }
    std::vector<int> g;
    for (int i = 0; i < 4; ++i) g.push_back(mitglied(p.aus_l, i * ABSTAND, vs[i]));
    std::printf("6 pad layers: %s\n", zeige(g).c_str());
    PRUEF(gleich(g, {0, 2, 1, 3}));
  }
  {  // 7) a new kit on the stream starts the round again, the same kit again does not
    Welt w;
    w.erz->setze_strom(1, kit.get());
    w.fenster(reihe(2, 0, 1.0f, ABSTAND));   // hh:0, hh:1
    w.bis(3 * ABSTAND);
    w.erz->setze_strom(1, kit.get());        // the same object: nothing changes
    w.fenster(reihe(1, 0, 1.0f, 4 * ABSTAND), 3 * ABSTAND / SPB);   // would be hh:2
    w.bis(5 * ABSTAND + 1000);
    PRUEF(mitglied(w.aus_l, 4 * ABSTAND, 1.0f) == 2);
    auto zweit = lade(dir, "impl2", {{"hh", 4}, {"bd", 1}, {"sn", 2}});   // the same sounds, a new Kit object (a reload)
    w.erz->setze_strom(1, zweit.get());
    w.fenster(reihe(1, 0, 1.0f, 6 * ABSTAND), 5 * ABSTAND / SPB + 0.1);
    w.bis(8 * ABSTAND);
    std::printf("7 kit change: member %d\n", mitglied(w.aus_l, 6 * ABSTAND, 1.0f));
    PRUEF(mitglied(w.aus_l, 6 * ABSTAND, 1.0f) == 0);
    w.bis(w.s + 4 * N);   // let the retire handling of the old kit run (nothing reads it any more)
  }
  {  // 8) opt-out, kits without banks, loader
    auto aus = lade(dir, "aus", {{"hh", 4}}, R"("gruppen":[],)", 3);
    PRUEF(aus && aus->n_implizit == 0 && aus->n_gruppen == 0 && aus->gruppen_explizit == 1);
    Welt w;
    w.erz->setze_strom(1, aus.get());
    w.fenster(reihe(4, 0, 1.0f));
    w.bis(6 * ABSTAND);
    PRUEF(gleich(folge(w.aus_l, 4, 1.0f), {0, 0, 0, 0}));
    auto einzeln = lade(dir, "einzeln", {{"a", 1}, {"b", 1}, {"c", 1}});
    PRUEF(einzeln && einzeln->n_implizit == 0);
    // the implicit group of the loader: head hh:0 (note 0), members 0 1 2 3; sn: head 5, members 5 6
    PRUEF(kit->implizit[0].n_noten == 4 && kit->implizit[0].noten[0] == 0 && kit->implizit[0].noten[3] == 3 && kit->implizit[0].art == KG_RR);
    PRUEF(kit->implizit[1].n_noten == 2 && kit->implizit[1].noten[0] == 5 && kit->implizit[1].noten[1] == 6);
    // a bank whose variants have a gap (x:0, x:2) is no group (the generator would not reach x:2 through the ring either), a bank without x:0 neither
    fs::create_directories(dir / "luecke");
    f32_konstant(dir / "luecke/a.f32", 0.1f);
    std::ofstream(dir / "luecke/kit.json") << R"({"schema":1,"name":"luecke","klaenge":[
      {"note":0,"name":"x:0","datei":"a.f32","frames":1000},{"note":1,"name":"x:2","datei":"a.f32","frames":1000},
      {"note":2,"name":"y:1","datei":"a.f32","frames":1000},{"note":3,"name":"y:2","datei":"a.f32","frames":1000}]})";
    std::string fe;
    auto lk = lade_kit((dir / "luecke").string(), &fe);
    PRUEF(lk && lk->n_implizit == 0);
    // lade_kits: the implicit groups of b move with its notes; an explicit key in a leaves b's implicit groups alone, and a's own gone
    auto a = lade(dir, "ka", {{"hh", 2}});
    auto b = lade(dir, "kb", {{"sn", 3}});
    std::string f2;
    auto ab = lade_kits((dir / "ka").string(), (dir / "kb").string(), &f2);
    PRUEF(ab && f2.empty() && ab->n_implizit == 2);
    if (ab) {
      PRUEF(ab->implizit[0].noten[0] == 0 && ab->implizit[0].n_noten == 2);
      PRUEF(ab->implizit[1].noten[0] == KIT_NOTEN && ab->implizit[1].n_noten == 3 && ab->implizit[1].noten[2] == KIT_NOTEN + 2);
      Welt z;
      z.erz->setze_strom(1, ab.get());
      z.fenster(reihe(4, KIT_NOTEN, 1.0f));
      z.bis(6 * ABSTAND);
      PRUEF(gleich(folge(z.aus_l, 4, 1.0f), {0, 1, 2, 0}));
    }
    auto ea = lade(dir, "kea", {{"hh", 2}}, R"("gruppen":[],)", 3);
    auto eb = lade(dir, "keb", {{"sn", 3}});
    auto eab = lade_kits((dir / "kea").string(), (dir / "keb").string(), &f2);
    PRUEF(eab && eab->n_implizit == 1 && eab->gruppen_explizit == 1 && eab->implizit[0].noten[0] == KIT_NOTEN);
  }
  {  // 9) every member plays with its own pad defaults: member 1 has pan 0
    auto pk = lade(dir, "pad", {{"hh", 2}}, "", 3, R"(,"pan":0.0)");
    PRUEF(pk && pk->n_implizit == 1);
    Welt w;
    w.erz->setze_strom(1, pk.get());
    w.fenster(reihe(2, 0, 1.0f));
    w.bis(4 * ABSTAND);
    const float l0 = spitze(w.aus_l, ABSTAND, ABSTAND + LAENGE), r0 = spitze(w.aus_r, ABSTAND, ABSTAND + LAENGE);
    const float l1 = spitze(w.aus_l, 2 * ABSTAND, 2 * ABSTAND + LAENGE), r1 = spitze(w.aus_r, 2 * ABSTAND, 2 * ABSTAND + LAENGE);
    std::printf("9 own pad defaults: member 0 l %.3f r %.3f, member 1 l %.3f r %.3f\n", (double)l0, (double)r0, (double)l1, (double)r1);
    PRUEF(l0 > 0.0f && r0 > 0.0f);          // member 0 has no pan: both sides
    PRUEF(l1 > 0.0f && r1 < 1e-6f);         // member 1: pan 0, left only
  }
  if (ALLOC_ABFANG_VERFUEGBAR) {  // 10) the allocation trap: nothing in block() and pad() while groups are picked (round robin, layers, random, pad hits)
    auto sk = lade(dir, "schichten_a", {{"k", 4}, {"z", 3}}, R"("gruppen":[{"art":"schichten","noten":[0,1,2,3],"schwellen":[0.5]},{"art":"zufall","noten":[4,5,6]}],)", 3);
    Welt w;
    w.abfang = true;
    w.erz->setze_strom(1, sk.get());
    std::vector<ErzEv> evs;
    for (int i = 0; i < 20; ++i) evs.push_back(ev_bei(1024 * (i + 1), (i % 2) ? 0 : 4, (i % 3) ? 0.9f : 0.2f));
    w.fenster(evs);
    w.bis(2 * N);
    abfang_an();
    for (int i = 0; i < 6; ++i) w.erz->pad(1, i % 2 ? 0 : 4, 0.7f);
    abfang_aus();
    w.az += abfang_zahlen();
    w.bis(24000);
    std::printf("10 trap: allocations %ld, frees %ld, locks %ld, sleeps %ld\n", w.az.alloc, w.az.frei, w.az.sperren, w.az.schlafen);
    PRUEF(w.az.summe() == 0);
    PRUEF(w.erz->gestohlen() == 0 && spitze(w.aus_l, 0, 24000) > 0.0f);
  } else {
    std::printf("10 trap: skipped (sanitizer build)\n");
  }
  std::error_code ec;
  fs::remove_all(dir, ec);
  PRUEF_ENDE();
  return 0;
}

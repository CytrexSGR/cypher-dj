// Machine offline render task 2 (spec R3, R4): `rendere()` launches the machine of a module playback through the same command the page server sends live.
//   (a) one RB-338 machine track, 16 sixteenth notes, head `maschine_start`: the output is not silent and the onsets sit on the steps
//   (b) a live-driven Kern (ARR_LADEN, ARR_START, ARR_ZELLE_START through the command ring at the same core beat) gives the same master as the render (null test, < -90 dBFS;
//       a one-sample shift of one side must fail the same test)
//   (c) two runs [[1,0],[2,4]]: slot 2 starts at beat 4
//   (d) maschine_start with live or in /3 is refused as `format`; a playback without the key renders the same bytes as the same file with a machine-less key
//   (e) task 5: a TAKT-16 machine (two bk tracks with the repo graph takt-stimme): every voice plays its steps like the same notes on a plain bk track
//   (f) task 5: a `frei` machine (one rb338 and one bk track): both sound, and the render is the sum of the two alone
//   (g) task 5: 16 takt-stimme machine tracks load, launch and sound (no refused launch)
// Mutation: none of its own.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <memory>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

#include "arr_file.h"
#include "cypherdj/arr_playback.h"
#include "cypherdj/core.h"
#include "cypherdj/loader.h"
#include "cypherdj/render.h"
#include "cypherdj/ring.h"
#include "check.h"

using json = nlohmann::json;

namespace {

constexpr double BPM = 120.0;
constexpr int64_t SPB = 24000;   // samples per beat at 120 BPM

// a stream of `ton` on `schritte` sixteenth steps (a note on at k * 0.25, off 0.125 later), pass of `pass` beats
json strom(int ton, int schritte, double pass, int vel = 100) {
  json n = json::array();
  for (int k = 0; k < schritte; ++k) {
    n.push_back({k * 0.25, ton, vel, 1});
    n.push_back({k * 0.25 + 0.125, ton, 0, 0});
  }
  return {{"pass_beats", pass}, {"einlauf", {{"n", n}}}, {"schleife", json::array({json{{"n", n}}})}};
}

json spur(int nr, const char* id, json mzellen) {
  return {{"nr", nr}, {"art", "intern"}, {"geraet", "rb338"}, {"parameter", json::object()}, {"noten", json::array()}, {"id", id}, {"maschine", 1}, {"mzellen", mzellen}};
}

// a bk machine track (TAKT-16 voice) on the graph `takt-stimme`
json spur_bk(int nr, const char* id, json mzellen, int maschine = 1) {
  return {{"nr", nr}, {"art", "intern"}, {"geraet", "bk"}, {"graph", "takt-stimme"}, {"parameter", json::object()}, {"noten", json::array()},
          {"id", id}, {"maschine", maschine}, {"mzellen", mzellen}};
}

// the same notes on a plain bk track (no machine): the reference of what the graph plays for them
json spur_bk_plain(int nr, const std::vector<std::pair<double, int>>& noten) {
  json n = json::array();
  int k = 0;
  for (const auto& e : noten) n.push_back({{"id", "c" + std::to_string(nr) + "/n" + std::to_string(++k)}, {"beat", e.first}, {"laenge", 0.125},
      {"ton", e.second}, {"vel", 100}});
  return {{"nr", nr}, {"art", "intern"}, {"geraet", "bk"}, {"graph", "takt-stimme"}, {"parameter", json::object()}, {"noten", n}};
}

// a stream of single notes at the given beats (on, off 0.125 later), pass of `pass` beats
json strom_bei(const std::vector<std::pair<double, int>>& noten, double pass) {
  json n = json::array();
  for (const auto& e : noten) {
    n.push_back({e.first, e.second, 100, 1});
    n.push_back({e.first + 0.125, e.second, 0, 0});
  }
  return {{"pass_beats", pass}, {"einlauf", {{"n", n}}}, {"schleife", json::array({json{{"n", n}}})}};
}

std::string datei(const char* format, int64_t nr, const json& spuren, const json* start, bool live = false) {
  json j = {{"format", format}, {"nr", nr}, {"spuren", spuren}};
  if (start) j["maschine_start"] = *start;
  if (live) j["live"] = true;
  return j.dump();
}

cdj::RenderErgebnis render(const std::string& ordner, int64_t nr, double bis = 4.0, int quantum = 256, const std::string& bk = "") {
  cdj::RenderAuftrag r;
  r.arr_ordner = ordner;
  r.nr = nr;
  r.von_beat = 0.0;
  r.bis_beat = bis;
  r.bpm = BPM;
  r.quantum = quantum;
  r.regler_projekt = true;
  r.bk_ordner = bk;
  return cdj::rendere(r);
}

// first sample at or above `schwelle` after at least `ruhe` samples below it; the onsets of the whole file
std::vector<int64_t> einsaetze(const std::vector<float>& x, float schwelle, int ruhe) {
  std::vector<int64_t> o;
  int64_t still = ruhe;
  for (size_t i = 0; i < x.size(); ++i) {
    if (std::fabs(x[i]) >= schwelle) {
      if (still >= ruhe) o.push_back(static_cast<int64_t>(i));
      still = 0;
    } else {
      ++still;
    }
  }
  return o;
}

// The live order, by hand: the same Kern as `rendere` builds, loaded and driven through the command ring: ARR_LADEN, ARR_ZELLE_START for the core beat of the transport start
// sample (3 cycles after the command: Arrangement::start, vorhalt 2n + n), ARR_START, all in the first cycle. Returns the master aligned like the render's file
// (index 0 = start sample + limiter lead) and the start sample the core reported.
struct LiveErgebnis {
  std::vector<float> l;
  int64_t start = -1;
  std::string fehler;
  std::vector<int> quittungen;   // status of the machine launch receipts, in order
};

LiveErgebnis live(const std::string& ordner, int64_t nr, const char* pfad, int slot, int64_t frames, int quantum = 256) {
  LiveErgebnis erg;
  cdj::SpeicherKonto konto(512LL << 20);
  cdj::ArrAudioCache cache(&konto, 256LL << 20, false);
  cache.setze_host_da(true);
  cdj::ArrLadeErgebnis w = cdj::lade_wiedergabe(ordner, nr, cache, true);
  if (!w.snap) {
    erg.fehler = w.grund;
    return erg;
  }
  auto ring_mem = std::make_unique<unsigned char[]>(CDJ_RING_BYTES);
  auto* ring = reinterpret_cast<cdj_ring_kopf*>(ring_mem.get());
  std::memset(ring, 0, CDJ_RING_KOPF);
  ring->version = CDJ_RING_VERSION;
  ring->rate = CDJ_RING_RATE;
  ring->kanaele = CDJ_RING_KANAELE;
  ring->cap = CDJ_RING_CAP;
  std::memcpy(ring->magic, "CDJB", 4);
  auto bef = std::make_unique<cdj::Befehlsring>();
  auto ere = std::make_unique<cdj::Ereignisring>();
  auto lr = std::make_unique<cdj::LaderRinge>();
  const cdj::RenderAuftrag def;   // the same defaults the render builds its Kern with
  auto kern = std::make_unique<cdj::Kern>(BPM, ring, bef.get(), ere.get());
  kern->verbinde_lader(lr.get());
  kern->setze_pruefmodus(false);
  kern->sperre_metronom(true);
  kern->setze_filter_guete(def.filter_guete);
  kern->setze_limiter_dbtp(def.limiter_dbtp);
  kern->setze_kanal_limiter(def.kanal_limiter_vorhalt_ms, def.kanal_limiter_echtspitze);
  kern->setze_arr_dj_als_master();
  kern->setze_arr_lin_synchron();
  kern->hall_sofort();
  const int vorhalt = kern->mixer().limiter_vorhalt() + kern->mixer().kanal_latenz();
  const int n = quantum;
  const int64_t start_erwartet = 3LL * n;   // pinned: the start rule for a command taken at sample 0 (frueh = s + 2n + n, no stage, no warp)
  cdj::Befehl b{};
  b.art = cdj::Befehl::ARR_LADEN;
  b.id = 1;
  std::snprintf(b.quelle, sizeof b.quelle, "andreas");
  b.zeiger = w.snap.release();
  b.arr_nr = nr;
  bef->schiebe(b);
  cdj::Befehl z{};
  z.art = cdj::Befehl::ARR_ZELLE_START;
  z.id = 3;
  std::snprintf(z.quelle, sizeof z.quelle, "andreas");
  std::snprintf(z.pfad, sizeof z.pfad, "%s", pfad);
  z.nr = slot;
  z.ab_beat = kern->karte().beat_at(static_cast<double>(start_erwartet));
  bef->schiebe(z);
  cdj::Befehl s{};
  s.art = cdj::Befehl::ARR_START;
  s.id = 2;
  std::snprintf(s.quelle, sizeof s.quelle, "andreas");
  s.ab_beat = 0.0;
  bef->schiebe(s);
  erg.l.assign(static_cast<size_t>(frames), 0.0f);
  const int64_t ab = start_erwartet + vorhalt;
  for (int64_t zyk = 0; zyk * n < ab + frames; ++zyk) {
    const int64_t n0 = kern->sample();
    const uint64_t w0 = cdj_lade(&ring->w);
    kern->zyklus(n, n0 * 20833);
    cdj::Ereignis x;
    while (ere->hole(x)) {
      if (x.art == cdj::Ereignis::ARR_ALT) cdj::gib_wiedergabe(static_cast<cdj::ArrSnapshot*>(const_cast<void*>(x.zeiger)), cache);
      if (x.art != cdj::Ereignis::QUITTUNG) continue;
      if (x.id == 2 && x.status == 2) erg.start = x.sample;
      if (x.id == 3) erg.quittungen.push_back(x.status);
    }
    const float* d = cdj_ring_daten_c(ring);
    for (int i = 0; i < n; ++i) {
      const int64_t j = n0 + i - ab;
      if (j < 0 || j >= frames) continue;
      erg.l[static_cast<size_t>(j)] = d[((w0 + static_cast<uint64_t>(i)) % CDJ_RING_CAP) * 4 + 0];
    }
  }
  if (const cdj::ArrSnapshot* rest = kern->arrangement().snapshot()) cdj::gib_wiedergabe(const_cast<cdj::ArrSnapshot*>(rest), cache);
  return erg;
}

// residual of two signals in dBFS (peak of the difference), `shift` samples of b against a
double rest_db(const std::vector<float>& a, const std::vector<float>& b, int shift = 0) {
  double m = 0.0;
  for (size_t i = 0; i + static_cast<size_t>(shift) < a.size() && i < b.size(); ++i)
    m = std::max(m, std::fabs(static_cast<double>(a[i]) - static_cast<double>(b[i + static_cast<size_t>(shift)])));
  return m > 0.0 ? 20.0 * std::log10(m) : -200.0;
}

int64_t erster(const std::vector<float>& x, size_t ab = 0) {
  for (size_t i = ab; i < x.size(); ++i)
    if (x[i] != 0.0f) return static_cast<int64_t>(i);
  return -1;
}

}  // namespace

int main() {
  arrdatei::Ordner o("test_render_maschine");
  const json hat = json::array({strom(42, 16, 4.0)});
  const json start1 = {{"laeufe", json::array({json::array({1, 0})})}, {"periode", 0}};
  o.roh(1, datei("cypherdj-arr/4", 1, json::array({spur(1, "s1", hat)}), &start1));
  const cdj::RenderErgebnis a = render(o.pfad, 1);
  {  // a: sounds; start rule pinned; every step on its sample (a one-step pattern per step: the first sample that is not zero)
    std::printf("a: error '%s' %s, frames %lld, peak %.5f, start_sample %lld\n", a.fehler.c_str(), a.meldung.c_str(), static_cast<long long>(a.frames), a.spitze,
                static_cast<long long>(a.start_sample));
    PRUEF(a.fehler.empty() && a.spitze > 0.0f && a.maschine_abgelehnt == 0);
    PRUEF(a.start_sample == 3 * 256);   // the start rule the launch is derived from
    int64_t worst = 0;
    for (int k = 0; k < 16; ++k) {
      json n = json::array({json::array({k * 0.25, 42, 100, 1}), json::array({k * 0.25 + 0.125, 42, 0, 0})});
      json st = {{"pass_beats", 4.0}, {"einlauf", {{"n", n}}}, {"schleife", json::array({json{{"n", n}}})}};
      o.roh(100 + k, datei("cypherdj-arr/4", 100 + k, json::array({spur(1, "s1", json::array({st}))}), &start1));
      const cdj::RenderErgebnis r = render(o.pfad, 100 + k);
      const int64_t f = erster(r.l);
      worst = std::max<int64_t>(worst, std::llabs(f - std::llround(k * 6000.0)));
      PRUEF(r.fehler.empty() && f >= 0);
    }
    std::printf("a: worst distance of a step onset to round(k * 6000): %lld samples\n", static_cast<long long>(worst));
    PRUEF(worst <= 1);   // the RB-338 voice's first sample is 0, so the first non-zero sample is step + 1
    PRUEF(erster(a.l) <= 1);   // step 0 on the first sample of the render
  }
  {  // b: live order against the render, the null test of the project (residual below -90 dBFS; one sample of shift must fail)
    const LiveErgebnis lv = live(o.pfad, 1, "s1", 1, a.frames);
    PRUEF(lv.fehler.empty() && lv.start == 3 * 256);
    const double rest = rest_db(a.l, lv.l);
    const double kontrolle = rest_db(a.l, lv.l, 1);
    std::printf("b: residual %.1f dBFS, one sample shifted %.1f dBFS, live receipts:", rest, kontrolle);
    for (int q : lv.quittungen) std::printf(" %d", q);
    std::printf("\n");
    PRUEF(rest < -90.0);
    PRUEF(kontrolle > -90.0);   // the control: the null test sees a one-sample error
    PRUEF(!lv.quittungen.empty() && lv.quittungen.front() == 1);
  }
  {  // c: two runs [[1,0],[2,4]]: slot 2 starts at beat 4 (slot 1 a note at beat 0.5 of its pass, slot 2 a note at beat 3 of its pass: at beat 7 of the file, and silence before it,
     // where slot 1 would have played its next pass)
    const json n1 = {{"pass_beats", 4.0}, {"einlauf", {{"n", json::array({json::array({0.5, 42, 100, 1}), json::array({0.625, 42, 0, 0})})}}},
                                              {"schleife", json::array({json{{"n", json::array({json::array({0.5, 42, 100, 1}), json::array({0.625, 42, 0, 0})})}}})}};
    const json n2 = {{"pass_beats", 4.0}, {"einlauf", {{"n", json::array({json::array({3.0, 42, 100, 1}), json::array({3.125, 42, 0, 0})})}}},
                     {"schleife", json::array({json{{"n", json::array({json::array({3.0, 42, 100, 1}), json::array({3.125, 42, 0, 0})})}}})}};
    const json zwei = {{"laeufe", json::array({json::array({1, 0}), json::array({2, 4})})}, {"periode", 0}};
    o.roh(2, datei("cypherdj-arr/4", 2, json::array({spur(1, "s1", json::array({n1, n2}))}), &zwei));
    const cdj::RenderErgebnis c = render(o.pfad, 2, 8.0);
    std::printf("c: error '%s' %s, rejected %d, first %lld, first after beat 2: %lld\n", c.fehler.c_str(), c.meldung.c_str(), c.maschine_abgelehnt, static_cast<long long>(erster(c.l)),
                static_cast<long long>(erster(c.l, 2 * SPB)));
    PRUEF(c.fehler.empty() && c.maschine_abgelehnt == 0);
    PRUEF(std::llabs(erster(c.l) - SPB / 2) <= 1);                          // slot 1: its note at beat 0.5
    PRUEF(std::llabs(erster(c.l, 2 * SPB) - 7 * SPB) <= 1);   // slot 2 from beat 4: its note at beat 7; slot 1 does not play its note of the next pass at beat 4.5
    // the chain starts over: periode 8, the list again from beat 8 (slot 1's note at beat 8.5)
    const json rund = {{"laeufe", json::array({json::array({1, 0}), json::array({2, 4})})}, {"periode", 8}};
    o.roh(3, datei("cypherdj-arr/4", 3, json::array({spur(1, "s1", json::array({n1, n2}))}), &rund));
    const cdj::RenderErgebnis r = render(o.pfad, 3, 12.0);
    std::printf("c: periode 8: error '%s', first after beat 7.9: %lld\n", r.fehler.c_str(), static_cast<long long>(erster(r.l, 190000)));
    PRUEF(r.fehler.empty() && r.maschine_abgelehnt == 0);
    PRUEF(std::llabs(erster(r.l, 190000) - (8 * SPB + SPB / 2)) <= 1);
    // a run on an empty slot (5, the track has two cells) is a stop, as the page server sends it: slot 1 plays its first pass and nothing after beat 4
    const json weg = {{"laeufe", json::array({json::array({1, 0}), json::array({5, 4})})}, {"periode", 0}};
    o.roh(4, datei("cypherdj-arr/4", 4, json::array({spur(1, "s1", json::array({n1, n2}))}), &weg));
    const cdj::RenderErgebnis ab = render(o.pfad, 4, 8.0);
    std::printf("c: stop run: error '%s', first %lld, first after beat 2: %lld\n", ab.fehler.c_str(), static_cast<long long>(erster(ab.l)), static_cast<long long>(erster(ab.l, 2 * SPB)));
    PRUEF(ab.fehler.empty() && ab.maschine_abgelehnt == 0 && std::llabs(erster(ab.l) - SPB / 2) <= 1 && erster(ab.l, 2 * SPB) < 0);
  }
  {  // d: the key outside /4, or with live, is `format`; invalid lists too
    const json spuren = json::array({spur(1, "s1", hat)});
    o.roh(10, datei("cypherdj-arr/4", 10, spuren, &start1, true));
    o.roh(11, datei("cypherdj-arr/3", 11, json::array({json{{"nr", 1}, {"art", "intern"}, {"geraet", "rb338"}, {"parameter", json::object()}, {"noten", json::array()}}}), &start1));
    const std::vector<std::pair<const char*, json>> falsch = {
        {"first beat not 0", {{"laeufe", json::array({json::array({1, 2})})}, {"periode", 0}}},
        {"not increasing", {{"laeufe", json::array({json::array({1, 0}), json::array({2, 0})})}, {"periode", 0}}},
        {"slot 17", {{"laeufe", json::array({json::array({17, 0})})}, {"periode", 0}}},
        {"periode not beyond the last beat", {{"laeufe", json::array({json::array({1, 0}), json::array({2, 4})})}, {"periode", 4}}},
        {"empty list", {{"laeufe", json::array()}, {"periode", 0}}},
        {"no periode", {{"laeufe", json::array({json::array({1, 0})})}}},
    };
    int nr = 20;
    for (const auto& f : falsch) {
      o.roh(nr, datei("cypherdj-arr/4", nr, spuren, &f.second));
      const cdj::RenderErgebnis r = render(o.pfad, nr++);
      std::printf("d: %s -> '%s' %s\n", f.first, r.fehler.c_str(), r.meldung.c_str());
      PRUEF(r.fehler == "format");
    }
    const cdj::RenderErgebnis l = render(o.pfad, 10), v3 = render(o.pfad, 11);
    std::printf("d: live -> '%s' %s; /3 -> '%s' %s\n", l.fehler.c_str(), l.meldung.c_str(), v3.fehler.c_str(), v3.meldung.c_str());
    PRUEF(l.fehler == "format" && l.meldung.find("maschine_start") != std::string::npos);
    PRUEF(v3.fehler == "format" && v3.meldung.find("maschine_start") != std::string::npos);
    // no key: the machine track never launches (silent) and a plain track beside it renders as it does alone; the key on a playback without a machine track changes nothing
    const json plain = {{"nr", 2}, {"art", "intern"}, {"geraet", "rb338"}, {"parameter", json::object()},
                        {"noten", json::array({json{{"id", "c2/n1"}, {"beat", 0.5}, {"laenge", 0.25}, {"ton", 42}, {"vel", 100}}})}};
    o.roh(40, datei("cypherdj-arr/4", 40, json::array({plain}), nullptr));
    o.roh(41, datei("cypherdj-arr/4", 41, json::array({plain}), &start1));
    o.roh(42, datei("cypherdj-arr/4", 42, json::array({spur(1, "s1", hat), plain}), nullptr));
    const cdj::RenderErgebnis p0 = render(o.pfad, 40), p1 = render(o.pfad, 41), p2 = render(o.pfad, 42);
    std::printf("d: plain peak %.5f, with the key %.5f, machine track without the key %.5f\n", p0.spitze, p1.spitze, p2.spitze);
    PRUEF(p0.fehler.empty() && p1.fehler.empty() && p2.fehler.empty() && p0.spitze > 0.0f);
    PRUEF(p0.l == p1.l && p0.r == p1.r);
    PRUEF(p0.l == p2.l && p0.r == p2.r);
  }
  {  // e/f/g: TAKT-16 and `frei` machines, with the repo's own graph `takt-stimme` (task 5)
    const std::string bk = o.pfad + "/bk";
    std::filesystem::create_directories(bk);
    std::filesystem::copy_file(std::string(CYPHERDJ_DJK) + "/instruments/modular_dsp/demos/takt-stimme.json", bk + "/takt-stimme.json",
                               std::filesystem::copy_options::overwrite_existing);
    // the graph reads `amiga-rauschen.f32` from <bk>/samples: the factory burst of build_amiga_samples.py (4096 stereo float frames, 15-bit
    // shift register, falling amplitude)
    std::filesystem::create_directories(bk + "/samples");
    {
      std::ofstream f(bk + "/samples/amiga-rauschen.f32", std::ios::binary);
      int reg = 1;
      for (int i = 0; i < 4096; ++i) {
        const int a = 110 * (4096 - i) * (4096 - i) / (4096 * 4096);
        const float v = static_cast<float>((reg & 1 ? -a : a) / 128.0);
        f.write(reinterpret_cast<const char*>(&v), 4);
        f.write(reinterpret_cast<const char*>(&v), 4);
        reg = (reg >> 1) | (((reg ^ (reg >> 1)) & 1) << 14);
      }
    }
    const json start = {{"laeufe", json::array({json::array({1, 0})})}, {"periode", 0}};
    const std::vector<std::pair<double, int>> v1 = {{0.0, 60}, {1.0, 62}, {2.0, 64}, {3.0, 65}};
    const std::vector<std::pair<double, int>> v2 = {{0.5, 67}, {1.5, 69}, {2.5, 71}, {3.5, 72}};
    // e: voice 1 alone, voice 2 alone, both: each machine render equals the plain bk track with the same notes; the two voices together are their sum
    o.roh(50, datei("cypherdj-arr/4", 50, json::array({spur_bk(1, "v1", json::array({strom_bei(v1, 4.0)}))}), &start));
    o.roh(51, datei("cypherdj-arr/4", 51, json::array({spur_bk(2, "v2", json::array({strom_bei(v2, 4.0)}))}), &start));
    o.roh(52, datei("cypherdj-arr/4", 52, json::array({spur_bk(1, "v1", json::array({strom_bei(v1, 4.0)})), spur_bk(2, "v2",
        json::array({strom_bei(v2, 4.0)}))}), &start));
    o.roh(53, datei("cypherdj-arr/4", 53, json::array({spur_bk_plain(1, v1)}), nullptr));
    o.roh(54, datei("cypherdj-arr/4", 54, json::array({spur_bk_plain(2, v2)}), nullptr));
    const cdj::RenderErgebnis e1 = render(o.pfad, 50, 4.0, 256, bk), e2 = render(o.pfad, 51, 4.0, 256, bk), e12 = render(o.pfad, 52, 4.0, 256, bk);
    const cdj::RenderErgebnis p1 = render(o.pfad, 53, 4.0, 256, bk), p2 = render(o.pfad, 54, 4.0, 256, bk);
    std::printf("e: errors '%s' '%s' '%s' '%s' '%s', rejected %d %d %d, peaks %.5f %.5f %.5f (plain %.5f %.5f)\n", e1.fehler.c_str(),
        e2.fehler.c_str(), e12.fehler.c_str(),
                p1.fehler.c_str(), p2.fehler.c_str(), e1.maschine_abgelehnt, e2.maschine_abgelehnt, e12.maschine_abgelehnt, e1.spitze, e2.spitze,
                    e12.spitze, p1.spitze, p2.spitze);
    PRUEF(e1.fehler.empty() && e2.fehler.empty() && e12.fehler.empty() && p1.fehler.empty() && p2.fehler.empty());
    PRUEF(e1.maschine_abgelehnt == 0 && e2.maschine_abgelehnt == 0 && e12.maschine_abgelehnt == 0);
    PRUEF(e1.spitze > 0.0f && e2.spitze > 0.0f && p1.spitze > 0.0f && p2.spitze > 0.0f);   // positive controls: the graph sounds
    const std::vector<int64_t> on1 = einsaetze(e1.l, 1e-4f, 3000), on2 = einsaetze(e2.l, 1e-4f, 3000), q1 = einsaetze(p1.l, 1e-4f, 3000),
        q2 = einsaetze(p2.l, 1e-4f, 3000);
    std::printf("e: onsets voice 1 %zu (plain %zu), voice 2 %zu (plain %zu)\n", on1.size(), q1.size(), on2.size(), q2.size());
    PRUEF(on1.size() >= 4 && on1.size() == q1.size() && on2.size() >= 4 && on2.size() == q2.size());
    for (size_t k = 0; k < on1.size() && k < q1.size(); ++k) PRUEF(std::llabs(on1[k] - q1[k]) <= 1);
    for (size_t k = 0; k < on2.size() && k < q2.size(); ++k) PRUEF(std::llabs(on2[k] - q2[k]) <= 1);
    PRUEF(std::llabs(erster(e1.l) - erster(p1.l)) <= 1);
    PRUEF(std::llabs(erster(e2.l) - erster(p2.l)) <= 1);
    PRUEF(erster(e2.l) > erster(e1.l) + SPB / 4);   // voice 2 starts at beat 0.5: the voices do not start together
    std::vector<float> sum(e1.l.size());
    for (size_t i = 0; i < sum.size() && i < e2.l.size(); ++i) sum[i] = e1.l[i] + e2.l[i];
    const double rest = rest_db(e12.l, sum);
    std::printf("e: both voices against the sum of the two alone: %.1f dBFS\n", rest);
    PRUEF(e12.l.size() == e1.l.size() && rest < -60.0);
    PRUEF(e12.l != e1.l && e12.l != e2.l);
    // f: a `frei` machine: one rb338 and one bk track in the same machine; both sound, together they are their sum
    const json rb = json::array({strom(42, 16, 4.0)});
    o.roh(60, datei("cypherdj-arr/4", 60, json::array({spur(1, "s1", rb)}), &start));
    o.roh(61, datei("cypherdj-arr/4", 61, json::array({spur_bk(2, "v2", json::array({strom_bei(v2, 4.0)}))}), &start));
    o.roh(62, datei("cypherdj-arr/4", 62, json::array({spur(1, "s1", rb), spur_bk(2, "v2", json::array({strom_bei(v2, 4.0)}))}), &start));
    const cdj::RenderErgebnis f1 = render(o.pfad, 60, 4.0, 256, bk), f2 = render(o.pfad, 61, 4.0, 256, bk), f12 = render(o.pfad, 62, 4.0, 256, bk);
    std::printf("f: errors '%s' '%s' '%s', rejected %d, peaks rb %.5f bk %.5f both %.5f\n", f1.fehler.c_str(), f2.fehler.c_str(), f12.fehler.c_str(),
        f12.maschine_abgelehnt, f1.spitze,
                f2.spitze, f12.spitze);
    PRUEF(f1.fehler.empty() && f2.fehler.empty() && f12.fehler.empty() && f12.maschine_abgelehnt == 0);
    PRUEF(f1.spitze > 0.0f && f2.spitze > 0.0f && f12.spitze > 0.0f);
    std::vector<float> fsum(f1.l.size());
    for (size_t i = 0; i < fsum.size() && i < f2.l.size(); ++i) fsum[i] = f1.l[i] + f2.l[i];
    const double frest = rest_db(f12.l, fsum);
    std::printf("f: both against the sum of the two alone: %.1f dBFS\n", frest);
    PRUEF(f12.l.size() == f1.l.size() && frest < -60.0);
    PRUEF(f12.l != f1.l && f12.l != f2.l);   // each of the two contributes to the mix
    // g: 16 takt-stimme tracks (the slot limit of the bk device), each its own note: all load, all launch, the render sounds
    json viele = json::array();
    for (int k = 0; k < 16; ++k) {
      const std::string id = "v" + std::to_string(k + 1);
      viele.push_back(spur_bk(k + 1, id.c_str(), json::array({strom_bei({{k * 0.25, 48 + k}}, 4.0)})));
    }
    o.roh(70, datei("cypherdj-arr/4", 70, viele, &start));
    const cdj::RenderErgebnis g = render(o.pfad, 70, 4.0, 256, bk);
    std::printf("g: error '%s' %s, rejected %d, peak %.5f\n", g.fehler.c_str(), g.meldung.c_str(), g.maschine_abgelehnt, g.spitze);
    PRUEF(g.fehler.empty() && g.maschine_abgelehnt == 0 && g.spitze > 0.0f);
    // every one of the sixteen voices contributes: the render without voice k differs from the full one (the noise burst of one voice
    // rings into the next step, so onsets
    // would not count them)
    int fehlt = 0;
    for (int k = 0; k < 16; ++k) {
      json weniger = json::array();
      for (int j = 0; j < 16; ++j)
        if (j != k) weniger.push_back(viele[static_cast<size_t>(j)]);
      o.roh(80 + k, datei("cypherdj-arr/4", 80 + k, weniger, &start));
      const cdj::RenderErgebnis w = render(o.pfad, 80 + k, 4.0, 256, bk);
      PRUEF(w.fehler.empty() && w.maschine_abgelehnt == 0);
      if (w.l == g.l) ++fehlt;
    }
    std::printf("g: voices that make no difference: %d\n", fehlt);
    PRUEF(fehlt == 0);
  }
  PRUEF_ENDE();
}

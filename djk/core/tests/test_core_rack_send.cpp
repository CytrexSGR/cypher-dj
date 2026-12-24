// Strudel machine W2-G (ADR 024, Sends), the whole way inside the kernel: a kit stream hit with `room` / `delay` (Erzeuger send buffers) -> the `strom` track strip of the arrangement -> the DJ pair of its
// group -> the module weight of the container -> the container strip (trim, fader, crossfader weight) -> the send bus input of fx/3 (room) or fx/4 (delay). Container C (pad/1) holds the module.
// Cases:
//  K1 graph on fx/3, hit with room 0.5 (kit constant 0.8): the fx/3 bus input peaks at 0.8 x 0.5 x 1 (pan centre) = 0.4, the fx/4 bus input stays exactly 0
//  K2 graph on fx/4, hit with delay 0.25: the fx/4 bus input peaks at 0.2, fx/3 exactly 0
//  K3 no graph on the buses: nothing arrives anywhere (the buses are silent), and the master (the dry) is bit-identical to the same run without any send level
//  K5 a SILENT graph on fx/3 (input unconnected to its output) with room 0.5: the send arrives at the bus input, and the master (the dry stream) stays bit-identical to the run without sends,
//     so the dry balance changes by 0 dB (the plan's acceptance: at most 0.1 dB)
//  K4 the container fader at -6 dB scales the share by x0.5012 and the dry by the same factor (the strip's gain)
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <memory>
#include <string>
#include <vector>

#include "arr_run.h"
#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/generator.h"
#include "cypherdj/kit.h"
#include "cypherdj/kit_param_ev.h"
#include "check.h"

bool g_waechter = false;

namespace cdj {
struct KernPruefZugang {   // friend of Kern (tests only, declared in core.h): the Erzeuger and the non-const mixer
  static Erzeuger& erz(Kern& k) { return *k.erz_; }
  static Mixer& mixer(Kern& k) { return *k.mixer_; }
};
}  // namespace cdj

static constexpr double SPB = 22500.0;   // samples per beat at 128 bpm
static constexpr float MITTE = 1.0f;   // the track strip at centre pan: 0 dB (balance law)
static const char* DURCH =
    R"({"format":"baukasten/2","name":"durch","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"e.l","nach":"o.l"},{"von":"e.r","nach":"o.r"}]})";
static const char* STUMM =
    R"({"format":"baukasten/2","name":"stumm","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"o","art":"ausgang"}],"kanten":[]})";
static const char* PROJEKT =
    R"({"format":"cypherdj-arr/4","nr":1,"spuren":[{"nr":1,"art":"intern","quelle":{"art":"strom","strom":5},"ausgang":{"art":"gruppe","nr":1}}],"live":true,"gruppen":[{"nr":1,"ausgang":{"art":"dj","nr":3}}]})";

struct Lauf1 {
  std::vector<float> bus[2];   // the send bus inputs of fx/3 and fx/4 over all blocks (first N samples of each block)
  std::vector<float> master;
};

static cdj::KitKlangParam kp_aus(float room, float delay) {
  cdj::KitKlangParam p;
  if (room > 0.0f) cdj::kit_param_setze(p, cdj::KP_ROOM, room);
  if (delay > 0.0f) cdj::kit_param_setze(p, cdj::KP_DELAY, delay);
  return p;
}

static Lauf1 fahre(const std::string& ab, const char* name, float room, float delay, bool graph3, bool graph4, float fader_db, const char* graph3_json = DURCH,
                   float track_db = 0.0f) {
  arr35::Lauf x(ab, name);
  x.teil("pad/1/fader", fader_db, 0.0, 0.0);
  if (track_db != 0.0f) x.teil("spur/1/fader", track_db, 0.0, 0.0);
  {
    cdj::Befehl b = x.neu(cdj::Befehl::CONTAINER_QUELLE, "andreas");
    b.nr = 3;
    b.an = cdj::Kern::CONTAINER_ART_MODUL;
    x.sende(b);
  }
  x.ordner.roh(1, PROJEKT);
  cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(x.ordner.pfad, 1, x.cache);
  PRUEF(e.snap != nullptr);
  {
    cdj::Befehl b = x.neu(cdj::Befehl::ARR_LADEN, "andreas");
    b.zeiger = e.snap.release();
    b.arr_nr = 1;
    x.sende(b);
  }
  // the kit: a constant 0.8 sound of 10000 frames on stream 5
  auto kit = std::make_unique<cdj::Kit>();
  cdj::KitKlang& kl = kit->klang[0];
  kl.name = "x:0";
  kl.frames = 10000;
  kl.ende = 10000;
  kl.geteilt = std::make_shared<std::vector<float>>(static_cast<size_t>(kl.frames) * 2, 0.8f);
  kit->n = 1;
  cdj::Erzeuger& erz = cdj::KernPruefZugang::erz(*x.kern);
  erz.setze_strom(5, kit.get());
  auto f = std::make_unique<cdj::ErzFenster>();
  f->strom = 5;
  f->sendung = 1;
  f->ab_beat = 0.0;
  f->bis_beat = 64.0;
  for (int i = 0; i < 3; ++i) {   // three hits, one per beat from beat 6 (well after the count-in of the arrangement)
    cdj::ErzEv ev{6.0 + i, 0, 1, 1.0f};
    ev.kp = kp_aus(room, delay);
    f->ev[f->n++] = ev;
  }
  erz.fenster(*f, 0.0);
  cdj::Mixer& mx = cdj::KernPruefZugang::mixer(*x.kern);
  char fehl[256] = {};
  if (graph3) mx.setze_send_graph(2, cypher_bk_neu(graph3_json, 48000.0, fehl, sizeof fehl));
  if (graph4) mx.setze_send_graph(3, cypher_bk_neu(DURCH, 48000.0, fehl, sizeof fehl));
  x.start(0.0, 0);
  Lauf1 r;
  const int64_t bis = static_cast<int64_t>(10.0 * SPB);
  while (x.kern->sample() < bis) {
    const int64_t n0 = x.kern->sample();
    x.lauf(n0 + k35::N);
    for (int b = 0; b < 2; ++b) r.bus[b].insert(r.bus[b].end(), x.kern->mixer().fx_l(2 + b), x.kern->mixer().fx_l(2 + b) + k35::N);
  }
  r.master = x.l;
  erz.setze_strom(5, nullptr);   // the kit dies after the Kern's Erzeuger stops using it
  return r;
}
static float spitze(const std::vector<float>& v) {
  float p = 0.0f;
  for (float x : v) p = std::fmax(p, std::fabs(x));
  return p;
}

int main() {
  k35::Arbeitsbestand arb("test_kern_rack_send_ab");
  const std::string ab = arb.pfad;
  const float db6 = std::pow(10.0f, -6.0f / 20.0f);
  // K1
  Lauf1 a = fahre(ab, "test_kern_rack_send_k1", 0.5f, 0.0f, true, false, 0.0f);
  std::printf("K1: fx/3 input peak %.4f (expected %.4f), fx/4 input peak %.3g, master peak %.4f\n", spitze(a.bus[0]), 0.8f * 0.5f * MITTE, spitze(a.bus[1]), spitze(a.master));
  PRUEF(std::fabs(spitze(a.bus[0]) - 0.8f * 0.5f * MITTE) < 2e-3f);
  PRUEF(spitze(a.bus[1]) == 0.0f);
  // K2
  Lauf1 b = fahre(ab, "test_kern_rack_send_k2", 0.0f, 0.25f, false, true, 0.0f);
  std::printf("K2: fx/4 input peak %.4f (expected %.4f), fx/3 input peak %.3g\n", spitze(b.bus[1]), 0.8f * 0.25f * MITTE, spitze(b.bus[0]));
  PRUEF(std::fabs(spitze(b.bus[1]) - 0.8f * 0.25f * MITTE) < 2e-3f);
  PRUEF(spitze(b.bus[0]) == 0.0f);
  // K3
  Lauf1 c = fahre(ab, "test_kern_rack_send_k3", 0.5f, 0.25f, false, false, 0.0f);
  Lauf1 d = fahre(ab, "test_kern_rack_send_k3o", 0.0f, 0.0f, false, false, 0.0f);
  std::printf("K3: no graph: buses %.3g / %.3g, master peak %.4f, dry identical to the run without sends: %s\n", spitze(c.bus[0]), spitze(c.bus[1]), spitze(c.master),
              c.master.size() == d.master.size() && std::memcmp(c.master.data(), d.master.data(), c.master.size() * sizeof(float)) == 0 ? "yes" : "NO");
  PRUEF(spitze(c.bus[0]) == 0.0f && spitze(c.bus[1]) == 0.0f);
  PRUEF(spitze(c.master) > 0.3f);   // the dry hit is heard
  PRUEF(c.master.size() == d.master.size() && std::memcmp(c.master.data(), d.master.data(), c.master.size() * sizeof(float)) == 0);
  // K4: both runs with the track 6 dB down, so that dry plus return (0.8 + 0.4 at fader 0) stays under the master limiter and the master scales linearly
  Lauf1 a4 = fahre(ab, "test_kern_rack_send_k4a", 0.5f, 0.0f, true, false, 0.0f, DURCH, -6.0206f);
  Lauf1 e6 = fahre(ab, "test_kern_rack_send_k4", 0.5f, 0.0f, true, false, -6.0f, DURCH, -6.0206f);
  std::printf("K4: container fader -6 dB: fx/3 input peak %.4f vs %.4f x %.4f, master %.4f vs %.4f x %.4f\n", spitze(e6.bus[0]), db6, spitze(a4.bus[0]), spitze(e6.master), db6, spitze(a4.master));
  PRUEF(spitze(a4.bus[0]) > 0.15f);
  PRUEF(std::fabs(spitze(e6.bus[0]) / spitze(a4.bus[0]) - db6) < 3e-3f);
  PRUEF(std::fabs(spitze(e6.master) / spitze(a4.master) - db6) < 3e-3f);
  // K5
  Lauf1 g = fahre(ab, "test_kern_rack_send_k5", 0.5f, 0.0f, true, false, 0.0f, STUMM);
  const bool gleich = g.master.size() == d.master.size() && std::memcmp(g.master.data(), d.master.data(), g.master.size() * sizeof(float)) == 0;
  std::printf("K5: silent graph on fx/3: bus input peak %.4f (expected %.4f), dry identical to the run without sends: %s\n", spitze(g.bus[0]), 0.8f * 0.5f * MITTE, gleich ? "yes" : "NO");
  PRUEF(std::fabs(spitze(g.bus[0]) - 0.8f * 0.5f * MITTE) < 2e-3f);
  PRUEF(gleich);
  PRUEF_ENDE();
}

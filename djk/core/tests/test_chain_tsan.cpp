// The change path of the effect chains across the two threads (run under ThreadSanitizer with -DCYPHERDJ_TSAN=ON; without it a plain stress run):
// the net thread loads graphs (/k/kanal/graph), queues them and frees what comes back; the callback takes them over, lets the old ones ring out,
// reorders and switches. Every graph that was replaced has to come back.
#include <atomic>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <memory>
#include <string>
#include <thread>

#include <unistd.h>

#include "cypherdj/core.h"
#include "cypherdj/mixer.h"
#include "cypherdj/net.h"
#include "check.h"

namespace v = cypherdj::osc;
namespace fs = std::filesystem;

int main() {
  constexpr int N = 256;
  const fs::path dir = fs::path("/dev/shm") / ("test_chain_tsan_" + std::to_string(getpid()));
  fs::create_directories(dir / "bk");
  std::ofstream(dir / "bk/echo.json") << R"({"format":"baukasten/2","name":"echo","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"d","art":"delay","zeit":10,"fb":0.3,"mix":0.5,"max":100},{"id":"o","art":"ausgang"}],"kanten":[{"von":"e.l","nach":"d.l"},{"von":"e.r","nach":"d.r"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}]})";
  std::ofstream(dir / "bk/lim.json") << R"({"format":"baukasten/2","name":"lim","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"d","art":"limiter","decke":0,"vorlauf":0.5,"release":100},{"id":"o","art":"ausgang"}],"kanten":[{"von":"e.l","nach":"d.l"},{"von":"e.r","nach":"d.r"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}]})";

  std::unique_ptr<unsigned char[]> mem{new unsigned char[CDJ_RING_BYTES]()};
  auto* ring = reinterpret_cast<cdj_ring_kopf*>(mem.get());
  ring->version = CDJ_RING_VERSION;
  ring->rate = CDJ_RING_RATE;
  ring->kanaele = CDJ_RING_KANAELE;
  ring->cap = CDJ_RING_CAP;
  std::memcpy(ring->magic, "CDJB", 4);
  auto bef = std::make_unique<cdj::Befehlsring>();
  auto ere = std::make_unique<cdj::Ereignisring>();
  auto kern = std::make_unique<cdj::Kern>(128.0, ring, bef.get(), ere.get());
  {
    cdj::Netz netz(0, false, bef.get(), ere.get());
    netz.setze_bk_ordner((dir / "bk").string());
    std::atomic<bool> fertig{false};
    std::atomic<int64_t> zyklen{0};
    std::thread callback([&] {
      while (!fertig.load(std::memory_order_acquire)) {
        const int64_t n0 = kern->sample();
        kern->zyklus(N, n0 * 20833);
        zyklen.fetch_add(1, std::memory_order_release);
        std::this_thread::sleep_for(std::chrono::microseconds(200));
      }
    });
    const auto warte = [&](int64_t weiter) {   // until the callback has run that many more cycles, events fetched meanwhile
      const int64_t bis = zyklen.load(std::memory_order_acquire) + weiter;
      while (zyklen.load(std::memory_order_acquire) < bis) {
        netz.ereignisse_senden();
        std::this_thread::sleep_for(std::chrono::microseconds(100));
      }
    };
    const char* slots[] = {"deck/1", "deck/1.2", "deck/1.3", "master.2"};
    const char* namen[] = {"echo", "lim", "echo", "", "echo"};
    int64_t id = 0;
    for (int i = 0; i < 400; ++i) {
      cdj::osc::Schreiber s(v::k_kanal_graph);
      s.h(++id).s("andreas").s(slots[i % 4]).s(namen[i % 5]);
      netz.paket(s.daten(), s.groesse());
      if (i % 7 == 0) {   // order and on of the same chain while graphs change
        cdj::Befehl t{};
        t.art = cdj::Befehl::TEIL;
        t.id = 100000 + i;
        std::snprintf(t.quelle, sizeof t.quelle, "pruefstand");
        std::snprintf(t.pfad, sizeof t.pfad, "%s", i % 14 ? "deck/1/order" : "deck/1.2/on");
        t.wert = i % 14 ? static_cast<float>(i % 24) : static_cast<float>(i % 28 ? 1 : 0);
        t.politik = 1;
        bef->schiebe(t);
      }
      warte(i % 3);
    }
    warte(2000);   // every leaving graph rings out (2 s hold) and comes back
    netz.ereignisse_senden();
    fertig.store(true, std::memory_order_release);
    callback.join();
    netz.ereignisse_senden();
    PRUEF(kern->mixer().bk_verloren() == 0);
    for (int s = 0; s < cdj::CHAIN_SLOTS; ++s) PRUEF(!kern->mixer().chain_leaving(0, s));
    std::printf("%lld cycles, 400 graph changes\n", static_cast<long long>(zyklen.load()));
  }
  fs::remove_all(dir);
  PRUEF_ENDE();
}

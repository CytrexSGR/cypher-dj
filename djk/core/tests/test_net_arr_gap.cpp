// D1 K1 Slice 9 (A10): Laden einer großen Wiedergabe blockiert den Netz-Faden nicht. Drei Fäden wie im Betrieb: Callback
// (Kern::zyklus alle 5,33 ms), Netz (laufen), Arrangement-Lade-Faden (laufen, mit MAP_POPULATE und mlock). Eine
// Gegenstelle misst die Abstände der /uhr-Pakete vor, während und nach dem Laden. Grenze: größte Lücke beim Laden höchstens
// 10 ms über der größten Lücke ohne Laden (Grundrauschen dieses Rechners). Die Datei liegt auf dem Datenträger des
// Bauordners (wie ~/.cache, nicht /dev/shm) und ist vor dem Laden aus dem Seiten-Cache geworfen: das Laden liest wirklich.
// Größe: CYPHERDJ_ARR_LUECKE_MB (Vorgabe 200; die Abnahme A10 fährt 500).
// Mutation: ARR_NETZ_WARTET (das Netz wartet aufs Laden) macht den Test rot.
// Wave 29 K3: the arrival time of a /uhr is the kernel's receive stamp of the packet (SO_TIMESTAMPNS), not the time at which this thread read it. Before, a pause of the reading
// thread itself (preempted by the loading thread or by other tests of a full run) showed as a gap of the clock followed by a burst of packets read back to back, and a pause of
// 10 ms over the quiet reference was enough to fail the test. The reading thread is part of the test, not of what the test measures.
// Wave 30 C2: the two windows are comparable. The largest gap of a window grows with its length (every packet is one more draw of the noise of this machine), so the load window
// (from the order until 0.3 s behind the receipt, up to 20 s) was compared with a quiet reference of 1.5 s, and a long load alone could fail. The quiet reference is now measured
// the same way over a window of exactly the length of the load window (right after the load, the same packets, the same stamps, the same function), and the reference is the
// larger of that and the 1.5 s before the load. A statistic that does not grow with the window (a quantile) would not see the one stall this test is about, so the maximum stays.
// Where the kernel stamps cannot be switched on (SO_TIMESTAMPNS refused) the test is skipped with a sentence (exit 77, SKIP_RETURN_CODE in CMakeLists.txt) and measures nothing: the
// receive time of the reading thread is exactly the flaw that the stamp removes.
#include <poll.h>
#include <sys/socket.h>
#include <sys/uio.h>
#include <time.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cerrno>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <thread>

#include "arr_file.h"
#include "cypherdj/arr_loader.h"
#include "cypherdj/net.h"
#include "peer.h"
#include "check.h"

namespace v = cypherdj::osc;

static int64_t uhr_ns(clockid_t id) {
  timespec t;
  clock_gettime(id, &t);
  return static_cast<int64_t>(t.tv_sec) * 1000000000LL + t.tv_nsec;
}
static int64_t jetzt_ns() { return uhr_ns(CLOCK_MONOTONIC); }   // loop deadlines and the callback's clock
static int64_t echtzeit_ns() { return uhr_ns(CLOCK_REALTIME); }  // the clock of the kernel's receive stamps: the measurement windows are given in it

// größte Lücke vor einem /uhr-Paket (ms), das in [von, bis) ankam (auch die Lücke, die vor von begann)
struct Messung {
  std::vector<int64_t> t;
  double groesste(int64_t von, int64_t bis) const {
    double m = 0.0;
    for (size_t i = 1; i < t.size(); ++i)
      if (t[i] >= von && t[i] < bis) m = std::max(m, (t[i] - t[i - 1]) / 1e6);
    return m;
  }
};

int main() {
  const char* e = std::getenv("CYPHERDJ_ARR_LUECKE_MB");
  const int64_t mb = e ? std::atoll(e) : 200;
  const int64_t frames = mb * (1LL << 20) / 8;
  arrdatei::Ordner o("test_netz_arr_luecke", ".");   // Bauordner: ext4 wie ~/.cache
  const std::string a = o.audio('a', frames, 0.0f);
  o.kalt(a);
  o.wiedergabe(1, "{\"nr\":1,\"art\":\"audio\",\"clips\":[" + o.clip("c1", 0.0, 1.0, a, frames) + "]}");

  auto mem = std::make_unique<unsigned char[]>(CDJ_RING_BYTES);
  auto* ring = reinterpret_cast<cdj_ring_kopf*>(mem.get());
  std::memset(ring, 0, sizeof *ring);
  auto bef = std::make_unique<cdj::Befehlsring>();
  auto ere = std::make_unique<cdj::Ereignisring>();
  auto ringe = std::make_unique<cdj::ArrLaderRinge>();
  cdj::SpeicherKonto konto(3800LL << 20);
  cdj::ArrLader lader(o.pfad, &konto, 3800LL << 20, true);
  auto kern = std::make_unique<cdj::Kern>(128.0, ring, bef.get(), ere.get());
  cdj::Netz netz(0, false, bef.get(), ere.get());
  netz.verbinde_arr(ringe.get());
  Gegenstelle g(netz.port());
  const int an = 1;
  if (setsockopt(g.sock, SOL_SOCKET, SO_TIMESTAMPNS, &an, sizeof an) != 0) {
    std::printf("arr_luecke: skipped, the kernel receive stamp (SO_TIMESTAMPNS) cannot be switched on here (%s); without it the gaps would be measured on the reading thread, which is the flaw this test avoids\n",
                std::strerror(errno));
    return 77;
  }
  {
    cdj::osc::Schreiber s(v::k_hallo);
    s.s("x").i(g.port).i(1);
    g.sende(s);
  }
  std::atomic<bool> stop{false};
  std::thread callback([&] {
    int64_t naechster = jetzt_ns();
    while (!stop.load()) {
      kern->zyklus(256, jetzt_ns());
      naechster += 5333333;
      std::this_thread::sleep_until(std::chrono::steady_clock::time_point(std::chrono::nanoseconds(naechster)));
    }
  });
  std::thread netz_faden([&] { netz.laufen(stop); });
  std::thread lade_faden([&] { lader.laufen(*ringe, stop); });

  Messung m;
  bool geladen = false;   // Quittung 3 von /k/arr/laden (id 91) gesehen
  int ohne_stempel = 0;   // packets that came without a kernel receive stamp (read time used instead; must stay 0)
  // empfängt bis bis_ns (oder bis geladen, wenn bis_geladen): Ankunftszeit jedes /uhr, Quittung 3 der Ladung
  auto empfang = [&](int64_t bis_ns, bool bis_geladen) {
    char buf[2048];
    while (jetzt_ns() < bis_ns && !(bis_geladen && geladen)) {
      pollfd pf{g.sock, POLLIN, 0};
      if (poll(&pf, 1, 1) <= 0) continue;
      iovec iov{buf, sizeof buf};
      alignas(cmsghdr) char steuer[CMSG_SPACE(sizeof(timespec))];
      msghdr mh{};
      mh.msg_iov = &iov;
      mh.msg_iovlen = 1;
      mh.msg_control = steuer;
      mh.msg_controllen = sizeof steuer;
      const ssize_t r = recvmsg(g.sock, &mh, MSG_DONTWAIT);
      int64_t angekommen = -1;   // when the packet reached the socket
      for (cmsghdr* c = CMSG_FIRSTHDR(&mh); c; c = CMSG_NXTHDR(&mh, c))
        if (c->cmsg_level == SOL_SOCKET && c->cmsg_type == SCM_TIMESTAMPNS) {
          timespec ts{};
          std::memcpy(&ts, CMSG_DATA(c), sizeof ts);
          angekommen = static_cast<int64_t>(ts.tv_sec) * 1000000000LL + ts.tv_nsec;
        }
      cdj::osc::Nachricht n;
      if (r <= 0 || !cdj::osc::lesen(buf, static_cast<size_t>(r), n)) continue;
      if (!std::strcmp(n.adresse, "/uhr")) {
        if (angekommen < 0) {
          ++ohne_stempel;
          angekommen = echtzeit_ns();
        }
        m.t.push_back(angekommen);
      }
      else if (!std::strcmp(n.adresse, "/q") && n.werte[0].h == 91 && n.werte[2].i == 3) geladen = true;
    }
  };
  empfang(jetzt_ns() + 500'000'000, false);     // einschwingen
  const int64_t ohne_von = echtzeit_ns() - 500'000'000;   // the settling half second counts as reference too: more noise samples of this machine
  empfang(jetzt_ns() + 1'000'000'000, false);   // ohne Laden
  const int64_t mit_von = echtzeit_ns();
  {
    cdj::osc::Schreiber s(v::k_arr_laden);
    s.h(91).s("andreas").i(1);
    g.sende(s);
  }
  empfang(jetzt_ns() + 20'000'000'000LL, true);
  const int64_t lade_ende = echtzeit_ns();
  empfang(jetzt_ns() + 300'000'000, false);
  const int64_t mit_bis = echtzeit_ns();
  // the quiet reference of the same length as the load window, measured the same way (wave 30 C2)
  const int64_t nach_von = mit_bis;
  empfang(jetzt_ns() + (mit_bis - mit_von), false);
  const int64_t nach_bis = echtzeit_ns();
  stop = true;
  callback.join();
  netz_faden.join();
  lade_faden.join();

  const double vor = m.groesste(ohne_von, mit_von), nach = m.groesste(nach_von, nach_bis), ohne = std::max(vor, nach), mit = m.groesste(mit_von, mit_bis);
  std::printf("arr_luecke: %lld MiB, /uhr-Lücke vor dem Laden %.2f ms (%.1f s), nach dem Laden %.2f ms (%.1f s, so lang wie das Ladefenster), beim Laden %.2f ms (%.1f s), Laden %.0f ms, geladen %d\n",
              (long long)mb, vor, (mit_von - ohne_von) / 1e9, nach, (nach_bis - nach_von) / 1e9, mit, (mit_bis - mit_von) / 1e9, (lade_ende - mit_von) / 1e6, geladen ? 1 : 0);
  PRUEF(geladen);
  PRUEF(m.t.size() > 200);
  PRUEF(ohne_stempel == 0);
  PRUEF(mit <= ohne + 10.0);
  if (const cdj::ArrSnapshot* s = kern->arrangement().snapshot()) {
    ringe->rueckgabe.schiebe(const_cast<cdj::ArrSnapshot*>(s));
    lader.einmal(*ringe);
  }
  PRUEF_ENDE();
}

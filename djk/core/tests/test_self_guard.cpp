// The self-watchdog (slice 18, plan finding B5; ADR 016 addendum 2026-12-24): a small process of its own that kills the core when
// it hangs. A fake core (a child process) plays the callback: it marks "inside" (stall.h), counts w and leaves.
// Failure cases that must kill: stopped (SIGSTOP), a callback that sleeps or spins and does not come out, a dead callback thread,
// callbacks that never move w, a server that calls nobody for longer than the server limit.
// Cases that must NOT kill: the server calls nobody for a while, the callback thread only waits for a CPU, the first cycle after a
// standstill, an orderly end, a counter that never rose, a watchdog that is off, the grace after graph changes.
// Also: the watchdog releases the ring and dies with the core (PR_SET_PDEATHSIG). Its journal lines are read from a memfd.
#include <pthread.h>
#include <sched.h>
#include <signal.h>
#include <sys/mman.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#include <atomic>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

#include "cypherdj/edges.h"
#include "cypherdj/self_guard.h"
#include "check.h"

struct Geteilt {
  cdj::WaechterSeite seite;
  int64_t t_halt_ns;  // last rise of w
  int waechter_pid;
  int ring_beim_waechter;  // 1: the mapping to be released is still in /proc/<watchdog>/maps
};

static bool abgebildet(int pid, const void* adr) {  // is adr the start of a mapping in /proc/pid/maps?
  char pfad[64], zeile[512], soll[32];
  std::snprintf(pfad, sizeof pfad, "/proc/%d/maps", pid);
  std::snprintf(soll, sizeof soll, "%lx-", (unsigned long)adr);
  FILE* f = std::fopen(pfad, "r");
  if (!f) return false;
  bool ja = false;
  while (std::fgets(zeile, sizeof zeile, f)) ja = ja || !std::strncmp(zeile, soll, std::strlen(soll));
  std::fclose(f);
  return ja;
}

static int64_t jetzt_ns() {
  timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return (int64_t)t.tv_sec * 1000000000LL + t.tv_nsec;
}

static void warte_ms(int ms) { usleep((useconds_t)ms * 1000); }

static void zaehle(Geteilt* g) {  // the body of a cycle: w rises
  __atomic_fetch_add(&g->seite.zaehler, 256, __ATOMIC_RELEASE);
  __atomic_store_n(&g->t_halt_ns, jetzt_ns(), __ATOMIC_RELEASE);
}
static void zyklus(Geteilt* g) {  // one whole callback
  cdj::InCallback drin(&g->seite.callback);
  zaehle(g);
}
static void zyklen_bis(Geteilt* g, int64_t bis) {
  while (jetzt_ns() < bis) {
    zyklus(g);
    usleep(5000);
  }
}
static void zyklen(Geteilt* g, int ms) { zyklen_bis(g, jetzt_ns() + (int64_t)ms * 1000000); }
static void haenge(Geteilt* g, int ms) {  // inside the callback and asleep: a deadlock
  cdj::InCallback drin(&g->seite.callback);
  warte_ms(ms);
}
static void drehe(Geteilt* g, int ms) {  // inside the callback and spinning: an endless loop
  cdj::InCallback drin(&g->seite.callback);
  const int64_t bis = jetzt_ns() + (int64_t)ms * 1000000;
  while (jetzt_ns() < bis) {
  }
}

// A callback thread that gets (next to) no CPU: idle priority where allowed, pinned to one CPU that HOGS other threads keep busy
// for hog_ms. Several hogs, so that it also starves where the whole test runs at idle priority (the laptop runner does).
static constexpr int HOGS = 12;
struct Hunger {
  Geteilt* g;
  int cpu;
  int64_t hog_bis = 0;
  std::atomic<bool> drin{false}, satt{false};
};
static void* hog(void* p);
static void an_cpu(int cpu) {
  cpu_set_t s;
  CPU_ZERO(&s);
  CPU_SET(cpu, &s);
  if (pthread_setaffinity_np(pthread_self(), sizeof s, &s) != 0) _exit(9);
}
static void* hungernder_callback(void* p) {
  auto* h = (Hunger*)p;
  an_cpu(h->cpu);
  sched_param sp{};
  (void)pthread_setschedparam(pthread_self(), SCHED_IDLE, &sp);
  {
    cdj::InCallback drin(&h->g->seite.callback);
    h->drin = true;
    while (!h->satt.load()) {
    }
    zaehle(h->g);
  }
  return nullptr;
}
static void verhungere(Geteilt* g, int hog_ms) {
  cpu_set_t alle;
  if (sched_getaffinity(0, sizeof alle, &alle) != 0) _exit(9);
  int cpu = 0;
  while (!CPU_ISSET(cpu, &alle)) ++cpu;
  Hunger h{g, cpu};
  pthread_t cb, hogs[HOGS];
  if (pthread_create(&cb, nullptr, hungernder_callback, &h) != 0) _exit(9);
  while (!h.drin.load()) usleep(200);
  h.hog_bis = jetzt_ns() + (int64_t)hog_ms * 1000000;
  for (auto& t : hogs)
    if (pthread_create(&t, nullptr, hog, &h) != 0) _exit(9);
  for (auto& t : hogs) pthread_join(t, nullptr);
  h.satt = true;
  pthread_join(cb, nullptr);
}
static void* hog(void* p) {
  auto* h = (Hunger*)p;
  an_cpu(h->cpu);
  while (jetzt_ns() < h->hog_bis) {
  }
  return nullptr;
}

static void* ein_zyklus(void* p) {
  zyklus((Geteilt*)p);
  return nullptr;
}

enum class Art {
  anhalten, durchlaufen, geordnet, nie_scharf, aus, haenger_in_karenz, haenger_nach_karenz, neue_karenz,
  stillstand_ohne_neue_karenz, dauer_unruhe, karenz_rand, karenz_rand_haenger,
  server_kurz, server_lang, server_tot, server_dann_haenger, server_dann_langsam, dreht, verhungert, faden_tot, ohne_fortschritt, zweimal
};

// Fake core as a child process: starts the watchdog, runs cycles for `zaehl_ms` (every 5 ms), then does what `art` says.
static int attrappe(Geteilt* g, Art art, int grenze_ms, int zaehl_ms, int log_fd, void* ring = nullptr, size_t ring_n = 0) {
  std::memset(g, 0, sizeof *g);
  const pid_t p = fork();
  if (p == 0) {
    if (dup2(log_fd, 2) != 2) _exit(9);
    const bool nachverbinden = art == Art::neue_karenz || art == Art::stillstand_ohne_neue_karenz || art == Art::dauer_unruhe ||
                               art == Art::karenz_rand || art == Art::karenz_rand_haenger;
    const bool karenz = art == Art::haenger_in_karenz || art == Art::haenger_nach_karenz || nachverbinden;
    const pid_t w = cdj::starte_selbstwaechter(&g->seite, art == Art::aus ? 0 : grenze_ms, ring, ring_n, karenz);
    __atomic_store_n(&g->waechter_pid, (int)w, __ATOMIC_RELEASE);
    int64_t* const scharf_ab = &g->seite.scharf_ab;
    if (nachverbinden) __atomic_store_n(scharf_ab, jetzt_ns(), __ATOMIC_RELEASE);  // connected already, grace over
    if (ring && w > 0) {
      usleep(20000);
      g->ring_beim_waechter = abgebildet(w, ring) ? 1 : 0;
    }
    if (art != Art::nie_scharf) zyklen(g, zaehl_ms);
    switch (art) {
      case Art::haenger_in_karenz:  // like main: connected, grace 300 ms; a callback hangs for 3 limits inside it
        __atomic_store_n(scharf_ab, jetzt_ns() + 300 * 1000000LL, __ATOMIC_RELEASE);
        haenge(g, grenze_ms * 3);
        zyklen_bis(g, __atomic_load_n(scharf_ab, __ATOMIC_ACQUIRE) + (int64_t)grenze_ms * 4 * 1000000);
        break;
      case Art::haenger_nach_karenz:  // grace over after 100 ms, then the callback hangs: still a hang
        __atomic_store_n(scharf_ab, jetzt_ns() + 100 * 1000000LL, __ATOMIC_RELEASE);
        zyklen(g, 200);
        haenge(g, grenze_ms * 4);
        break;
      case Art::neue_karenz:  // Paket 2 Slice 1 (B1): a NEW grace before a later jack_connect covers a 150 ms callback
        __atomic_store_n(scharf_ab, jetzt_ns() + 400 * 1000000LL, __ATOMIC_RELEASE);
        haenge(g, grenze_ms * 3);
        zyklen(g, 100);
        break;
      case Art::stillstand_ohne_neue_karenz:  // control: the same without the grace
        haenge(g, grenze_ms * 3);
        zyklen(g, 100);
        break;
      case Art::karenz_rand_haenger: {  // MINOR-1: a hang that starts 420 ms into a grace of 500 ms and never ends
        const int64_t t0 = jetzt_ns();
        __atomic_store_n(scharf_ab, t0 + 500 * 1000000LL, __ATOMIC_RELEASE);
        zyklen_bis(g, t0 + 420 * 1000000LL);
        haenge(g, 1000);
        break;
      }
      case Art::karenz_rand: {  // MINOR-5: 101 ms that start 420 ms into the grace and run over its end by 21 ms
        const int64_t t0 = jetzt_ns();
        __atomic_store_n(scharf_ab, t0 + 500 * 1000000LL, __ATOMIC_RELEASE);
        zyklen_bis(g, t0 + 420 * 1000000LL);
        haenge(g, 101);
        zyklen(g, 200);
        break;
      }
      case Art::dauer_unruhe: {  // MAJOR-2: graph events every 300 ms (each +500 ms grace) do not hide a real hang for ever
        cdj::InCallback drin(&g->seite.callback);
        const int64_t bis = jetzt_ns() + 1500 * 1000000LL;
        while (jetzt_ns() < bis) {
          cdj::karenz_verlaengern(scharf_ab, jetzt_ns() + 500 * 1000000LL);
          usleep(300 * 1000);
        }
        break;
      }
      case Art::server_kurz:  // the server calls nobody for 150 ms, then cycles again
        warte_ms(150);
        zyklen(g, 100);
        break;
      case Art::server_lang:
        warte_ms(1500);
        zyklen(g, 100);
        break;
      case Art::server_tot:
        warte_ms(3000);
        zyklen(g, 100);
        break;
      case Art::server_dann_haenger:  // the standstill turns into a hang: the server calls again and the callback does not return
        warte_ms(500);
        haenge(g, 1000);
        break;
      case Art::server_dann_langsam:  // the first cycle after a standstill is slow (page faults), w still old while inside
        warte_ms(300);
        {
          cdj::InCallback drin(&g->seite.callback);
          warte_ms(30);
          zaehle(g);
        }
        zyklen(g, 100);
        break;
      case Art::dreht:
        drehe(g, 1000);
        break;
      case Art::verhungert:
        verhungere(g, 700);
        zyklen(g, 100);
        break;
      case Art::faden_tot: {  // the thread that ran the last callback ends, nobody calls again
        pthread_t t;
        if (pthread_create(&t, nullptr, ein_zyklus, g) != 0) _exit(9);
        pthread_join(t, nullptr);
        warte_ms(1000);
        break;
      }
      case Art::ohne_fortschritt: {  // the callback comes and goes, w does not move
        const int64_t bis = jetzt_ns() + 1000 * 1000000LL;
        while (jetzt_ns() < bis) {
          cdj::InCallback drin(&g->seite.callback);
          usleep(1000);
        }
        break;
      }
      case Art::zweimal:  // two standstills, each one reported once
        warte_ms(300);
        zyklen(g, 100);
        warte_ms(300);
        zyklen(g, 100);
        break;
      case Art::geordnet:
        __atomic_store_n(&g->seite.ende, 1, __ATOMIC_RELEASE);
        warte_ms(grenze_ms * 4);
        break;
      case Art::anhalten:
        raise(SIGSTOP);  // like series.sh --art stop
        warte_ms(grenze_ms * 4);
        break;
      case Art::durchlaufen:
        zyklen(g, grenze_ms * 4);
        break;
      case Art::nie_scharf:
      case Art::aus:
        warte_ms(grenze_ms * 4);
        break;
    }
    _exit(7);
  }
  int st = 0;  // wait at most 8 s; a core the watchdog has not killed by then is ended by the test (SIGTERM, counts as a failure)
  for (int i = 0; i < 1600 && waitpid(p, &st, WNOHANG) == 0; ++i) usleep(5000);
  if (waitpid(p, &st, WNOHANG) == 0) {
    kill(p, SIGTERM);
    kill(p, SIGCONT);
    waitpid(p, &st, 0);
  }
  return st;
}

static bool lebt(int pid) {  // process there and no zombie
  if (pid <= 0) return false;
  char pfad[64], b[256] = {0};
  std::snprintf(pfad, sizeof pfad, "/proc/%d/stat", pid);
  FILE* f = std::fopen(pfad, "r");
  if (!f) return false;
  const size_t n = std::fread(b, 1, sizeof b - 1, f);
  std::fclose(f);
  const char* z = std::strrchr(b, ')');
  return n > 0 && z && z[1] == ' ' && z[2] != 'Z' && z[2] != 'X';
}

struct Lauf {
  int st;
  double ms;  // from the last rise of w to the end of the fake core
  std::string log;
  bool getoetet() const { return WIFSIGNALED(st) && WTERMSIG(st) == SIGKILL; }
  bool lebte() const { return WIFEXITED(st) && WEXITSTATUS(st) == 7; }
};

static int zahl_in(const std::string& s, const char* teil) {
  int n = 0;
  for (size_t p = s.find(teil); p != std::string::npos; p = s.find(teil, p + 1)) ++n;
  return n;
}

static Lauf lauf(Geteilt* g, const char* name, Art art, int grenze_ms, int zaehl_ms = 100, void* ring = nullptr, size_t ring_n = 0) {
  const int log = memfd_create("waechter-log", 0);
  Lauf l;
  l.st = attrappe(g, art, grenze_ms, zaehl_ms, log, ring, ring_n);
  l.ms = g->t_halt_ns ? (double)(jetzt_ns() - g->t_halt_ns) / 1e6 : 0.0;  // 0: w never rose
  usleep(20000);  // the watchdog may still be writing
  char b[4096];
  const ssize_t n = pread(log, b, sizeof b, 0);
  if (n > 0) l.log.assign(b, (size_t)n);
  close(log);
  std::fprintf(stderr, "   %s: %s after %.1f ms\n%s", name, l.getoetet() ? "killed" : (l.lebte() ? "alive" : "other end"), l.ms,
               l.log.c_str());
  return l;
}

int main() {
  auto* g = (Geteilt*)mmap(nullptr, sizeof(Geteilt), PROT_READ | PROT_WRITE, MAP_SHARED | MAP_ANONYMOUS, -1, 0);
  PRUEF(g != MAP_FAILED);
  const int grenze = 50;
  const int betrieb = 100;  // the limit of the unit (--waechter-ms 100)

  // 1) stopped (SIGSTOP) -> killed, not before the limit, at the latest limit + 80 ms (the upper bound only measures scheduling)
  {
    const Lauf l = lauf(g, "stopped", Art::anhalten, grenze);
    PRUEF(l.getoetet());
    PRUEF(l.ms >= grenze && l.ms <= grenze + 80);
    PRUEF(zahl_in(l.log, "Selbst-Waechter: SIGKILL") == 1);
  }
  // 2) control: the counter runs on -> normal end, not a line in the journal
  {
    const Lauf l = lauf(g, "running", Art::durchlaufen, grenze);
    PRUEF(l.lebte() && l.log.empty());
  }
  // 3) control: orderly end (flag), then the counter stands for 4 limits -> no kill
  PRUEF(lauf(g, "orderly end", Art::geordnet, grenze).lebte());
  // 4) control: the counter never rose (no cycle yet) -> not armed
  PRUEF(lauf(g, "never armed", Art::nie_scharf, grenze, 0).lebte());
  // 5) control: watchdog off (0 ms) -> no process, no kill
  {
    PRUEF(lauf(g, "off", Art::aus, grenze).lebte());
    PRUEF(g->waechter_pid == 0);
  }
  // 6) the watchdog dies with the core (PR_SET_PDEATHSIG)
  {
    (void)lauf(g, "parent gone", Art::durchlaufen, grenze, 20);
    const int w = g->waechter_pid;
    PRUEF(w > 0);
    for (int i = 0; i < 20 && lebt(w); ++i) usleep(5000);
    PRUEF(!lebt(w));
  }
  // 7) the watchdog releases the ring (else it counts as a second holder, test bench 16); control: the fake core holds it
  {
    void* ring = mmap(nullptr, 1 << 16, PROT_READ | PROT_WRITE, MAP_SHARED | MAP_ANONYMOUS, -1, 0);
    PRUEF(abgebildet(getpid(), ring));
    (void)lauf(g, "ring", Art::durchlaufen, grenze, 100, ring, 1 << 16);
    PRUEF(g->waechter_pid > 0 && g->ring_beim_waechter == 0);
    munmap(ring, 1 << 16);
  }
  // 8) 2026-09-27: with scharf_ab armed only after connect plus grace. Hang inside the grace: no kill; after it: kill
  PRUEF(lauf(g, "hang inside the grace", Art::haenger_in_karenz, grenze, 30).lebte());
  PRUEF(lauf(g, "hang after the grace", Art::haenger_nach_karenz, grenze, 30).getoetet());
  // 9) Paket 2 Slice 1 (B1): scharf_ab set into the future mid-run works after the first arming too
  PRUEF(lauf(g, "150 ms callback with new grace", Art::neue_karenz, grenze).lebte());
  PRUEF(lauf(g, "150 ms callback without new grace", Art::stillstand_ohne_neue_karenz, grenze).getoetet());
  // 10) MAJOR-2: endless graph events and a hang -> killed after ~300 ms (grace limit), not never
  {
    const Lauf l = lauf(g, "endless grace and hang", Art::dauer_unruhe, grenze);
    PRUEF(l.getoetet());
    PRUEF(l.ms >= 300 && l.ms <= 400);
  }
  // 11) MINOR-5: a standstill running over the end of the grace counts from the end
  PRUEF(lauf(g, "101 ms over the end of the grace", Art::karenz_rand, grenze).lebte());
  // 12) MINOR-1: a hang running over the end of the grace is killed `limit` after it
  {
    const Lauf l = lauf(g, "hang over the end of the grace", Art::karenz_rand_haenger, grenze);
    PRUEF(l.getoetet());
    PRUEF(l.ms >= 125 && l.ms <= 240);  // ~130; the mutation (limit from the start only) kills after ~303 ms
  }
  // 13) the server calls nobody for 150 ms and for 1.5 s: no kill, one line, and one with the length when w moves again
  {
    const Lauf l = lauf(g, "server silent 150 ms", Art::server_kurz, betrieb);
    PRUEF(l.lebte());
    PRUEF(zahl_in(l.log, "audio server calls nobody") == 1);
    PRUEF(zahl_in(l.log, "w moves again after") == 1);
  }
  {
    const Lauf l = lauf(g, "server silent 1.5 s", Art::server_lang, betrieb);
    PRUEF(l.lebte());
    PRUEF(zahl_in(l.log, "audio server calls nobody") == 1);
    PRUEF(zahl_in(l.log, "SIGKILL") == 0);
    const size_t p = l.log.find("w moves again after ");
    PRUEF(p != std::string::npos);
    if (p != std::string::npos) {
      const double laenge = std::atof(l.log.c_str() + p + std::strlen("w moves again after "));
      PRUEF(laenge >= 1500 && laenge <= 1700);
    }
  }
  // 14) 3 s: the restart comes after all, at the server limit of 2 s
  {
    const Lauf l = lauf(g, "server silent 3 s", Art::server_tot, betrieb);
    PRUEF(l.getoetet());
    PRUEF(l.ms >= 2000 && l.ms <= 2200);
    PRUEF(zahl_in(l.log, "audio server calls nobody") >= 1);
    PRUEF(zahl_in(l.log, "Selbst-Waechter: SIGKILL") == 1);
  }
  // 15) the standstill turns into a hang: killed about one limit after the callback was entered (500 ms + 100 ms)
  {
    const Lauf l = lauf(g, "server silent, then hang", Art::server_dann_haenger, betrieb);
    PRUEF(l.getoetet());
    PRUEF(l.ms >= 585 && l.ms <= 750);
  }
  // 16) the first cycle after a standstill takes 30 ms: w is old while the core is inside, and that is no hang
  PRUEF(lauf(g, "slow first cycle after a standstill", Art::server_dann_langsam, betrieb).lebte());
  // 17) an endless loop in the callback: killed at the limit
  {
    const Lauf l = lauf(g, "spins in the callback", Art::dreht, betrieb);
    PRUEF(l.getoetet());
    PRUEF(l.ms >= betrieb && l.ms <= betrieb + 150);
  }
  // 18) the callback thread is ready and gets no CPU for 700 ms: killing would make it worse
  {
    const Lauf l = lauf(g, "callback thread starved", Art::verhungert, betrieb);
    PRUEF(l.lebte());
    PRUEF(zahl_in(l.log, "waits for a CPU") == 1);
  }
  // 19) the callback thread is dead: the limit of the watchdog, not the server limit
  {
    const Lauf l = lauf(g, "callback thread gone", Art::faden_tot, betrieb);
    PRUEF(l.getoetet());
    PRUEF(l.ms >= betrieb && l.ms <= betrieb + 150);
  }
  // 20) callbacks come and go and w does not move: broken, killed at the limit
  {
    const Lauf l = lauf(g, "callbacks without progress", Art::ohne_fortschritt, betrieb);
    PRUEF(l.getoetet());
    PRUEF(l.ms >= betrieb && l.ms <= betrieb + 150);
  }
  // 21) two standstills: each reported once
  {
    const Lauf l = lauf(g, "two standstills", Art::zweimal, betrieb);
    PRUEF(l.lebte());
    PRUEF(zahl_in(l.log, "audio server calls nobody") == 2 && zahl_in(l.log, "w moves again after") == 2);
  }
  PRUEF_ENDE();
}

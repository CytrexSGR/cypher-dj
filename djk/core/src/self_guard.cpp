#include "cypherdj/self_guard.h"

#include <poll.h>
#include <signal.h>
#include <sys/mman.h>
#include <sys/prctl.h>
#include <time.h>
#include <unistd.h>

#include <algorithm>
#include <cstdarg>
#include <cstdio>

namespace cdj {

static const int64_t KARENZ_GRENZE_NS = 300000000LL;  // the limit inside the grace (MAJOR-2)

static int64_t mono_ns() {
  timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return (int64_t)t.tv_sec * 1000000000LL + t.tv_nsec;
}

// A journal line of the watchdog: no allocation, and it never delays a kill (the line is dropped when stderr would block).
__attribute__((format(printf, 1, 2))) static void say(const char* format, ...) {
  char line[256];
  va_list args;
  va_start(args, format);
  const int n = std::vsnprintf(line, sizeof line, format, args);
  va_end(args);
  pollfd out{2, POLLOUT, 0};
  if (n <= 0 || poll(&out, 1, 0) != 1 || !(out.revents & POLLOUT)) return;
  const ssize_t written = write(2, line, std::min<size_t>(static_cast<size_t>(n), sizeof line - 1));
  (void)written;
}

WaechterSeite* waechter_seite() noexcept {
  void* p = mmap(nullptr, sizeof(WaechterSeite), PROT_READ | PROT_WRITE, MAP_SHARED | MAP_ANONYMOUS, -1, 0);
  if (p == MAP_FAILED) return nullptr;
  auto* s = (WaechterSeite*)p;
  s->zaehler = 0;
  s->ende = 0;
  s->scharf_ab = 0;
  s->callback = {};
  return s;
}

pid_t starte_selbstwaechter(const WaechterSeite* seite, int ms, void* loesen, size_t n, bool grace) noexcept {
  if (ms <= 0) return 0;
  const pid_t kern = getpid();
  const pid_t p = fork();
  if (p != 0) return p;  // the core (or -1)
  // The watchdog: dies with the core; only plain calls from here on
  prctl(PR_SET_PDEATHSIG, SIGKILL);
  prctl(PR_SET_NAME, "kern-waechter");
  if (getppid() != kern) _exit(0);  // the core is gone already
  if (loesen && n) munmap(loesen, n);  // the watchdog does not hold the ring
  const int64_t limit = (int64_t)ms * 1000000;
  const long poll_ns = ms >= 10 ? 2000000L : 500000L;  // death at most 2 ms after the limit
  StallJudge judge(limit);
  uint64_t last_w = __atomic_load_n(&seite->zaehler, __ATOMIC_ACQUIRE);
  bool armed = false;
  bool reported = false;  // the journal line of this standstill is out
  judge.look(mono_ns(), 0, last_w, [] { return CoreProbe{}; });
  for (;;) {
    timespec t{0, poll_ns};
    nanosleep(&t, nullptr);
    if (getppid() != kern) _exit(0);
    if (__atomic_load_n(&seite->ende, __ATOMIC_ACQUIRE)) _exit(0);  // orderly end
    const uint64_t seq = __atomic_load_n(&seite->callback.seq, __ATOMIC_ACQUIRE);  // before w (StallJudge::look)
    const uint64_t w = __atomic_load_n(&seite->zaehler, __ATOMIC_ACQUIRE);
    const int64_t now = mono_ns();
    const int64_t stood_before = judge.standing_ns(now);
    const Stall s = judge.look(now, seq, w, [&] { return probe_core(kern, __atomic_load_n(&seite->callback.tid, __ATOMIC_RELAXED)); });
    if (w != last_w) {
      last_w = w;
      if (reported) say("Selbst-Waechter: w moves again after %.1f ms without progress\n", (double)stood_before / 1e6);
      reported = false;
      if (!armed && grace) {  // only after the outputs are connected, plus a grace (self_guard.h)
        const int64_t from = __atomic_load_n(&seite->scharf_ab, __ATOMIC_ACQUIRE);
        armed = from > 0 && now >= from;
      } else {
        armed = true;
      }
      continue;
    }
    if (!armed) continue;
    // Paket 2 Slice 1 (B1, MAJOR-2): the grace applies to EVERY kill for a fault, but as a higher limit, not as none: when the
    // core sets scharf_ab into the future (before a later jack_connect, or on port events), a hang is killed only after 300 ms.
    // The start of the standstill stays, else events every 300 ms would hide a hang for ever (measured: 5 s hang, no kill).
    // MINOR-5: the limit counts from the end of the grace (max(start, from)), the higher grace limit from the start.
    const int64_t since = judge.since_ns();
    const int64_t from = grace ? __atomic_load_n(&seite->scharf_ab, __ATOMIC_ACQUIRE) : 0;
    const bool due = now - since >= std::max(limit, KARENZ_GRENZE_NS) || now - std::max(since, from) >= limit;
    const double stood_ms = (double)(now - since) / 1e6;
    if (now - since >= kServerStallLimitNs || (due && stall_is_fault(s))) {
      say("Selbst-Waechter: SIGKILL to %d, w has stood for %.1f ms at %llu: %s\n", (int)kern, stood_ms, (unsigned long long)w,
          stall_text(s));
      kill(kern, SIGKILL);
      _exit(0);
    }
    if (due && !reported && (s == Stall::server_silent || s == Stall::starved)) {
      say("Selbst-Waechter: w has stood for %.1f ms at %llu and %s: no kill before %lld ms\n", stood_ms, (unsigned long long)w,
          stall_text(s), (long long)(kServerStallLimitNs / 1000000));
      reported = true;
    }
  }
}

}  // namespace cdj

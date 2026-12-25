// What a standing w means (stall.h, ADR 016 addendum 2026-12-24): every verdict of StallJudge with invented time and an invented
// /proc, and probe_core on real processes and threads (running, asleep, gone, stopped).
#include <pthread.h>
#include <signal.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <unistd.h>

#include <atomic>
#include <cstdint>
#include <cstdio>

#include "cypherdj/stall.h"
#include "check.h"

using cdj::CoreProbe;
using cdj::Stall;

static constexpr int64_t ms = 1000000;

// A judge with the limit of the unit (100 ms), a callback that runs every 5 ms until `until`, and a probe that can be set.
struct Bench {
  cdj::StallJudge judge{100 * ms};
  uint64_t seq = 0, w = 0;
  int64_t now = 0;
  CoreProbe probe{'S', 'S', 1000 * ms};
  int probes = 0;
  int64_t cpu_per_ms = 0;  // CPU the callback thread gets per millisecond of the bench

  Stall look() {
    return judge.look(now, seq, w, [&] {
      ++probes;
      return probe;
    });
  }
  void run(int64_t until) {
    for (; now < until * ms; now += 5 * ms) {
      seq += 2;
      w += 256;
      look();
    }
  }
  // w stands until `until`; one look every 2 ms
  Stall stand(int64_t until) {
    Stall s = Stall::moving;
    for (; now <= until * ms; now += 2 * ms) {
      probe.thread_cpu_ns += 2 * cpu_per_ms;
      s = look();
    }
    now -= 2 * ms;
    return s;
  }
};

static void judge_cases() {
  {  // a running core costs no look into /proc, and short gaps say nothing
    Bench b;
    b.run(1000);
    PRUEF(b.probes == 0);
    PRUEF(b.stand(1000 + 40) == Stall::moving);
    PRUEF(b.probes == 0);
  }
  {  // not inside the callback: the server calls nobody, however long
    Bench b;
    b.run(1000);
    PRUEF(b.stand(1150) == Stall::server_silent);
    PRUEF(b.stand(4000) == Stall::server_silent);
  }
  {  // inside and asleep: hung once it has been inside for the limit minus the entry slack
    Bench b;
    b.run(1000);
    b.seq += 1;
    PRUEF(b.stand(1060) == Stall::entered);
    PRUEF(b.stand(1100) == Stall::hung);
    b.probe.thread = 'D';
    PRUEF(b.stand(1200) == Stall::hung);
  }
  {  // inside and spinning (ready, gets its CPU): hung
    Bench b;
    b.run(1000);
    b.seq += 1;
    b.probe.thread = 'R';
    b.cpu_per_ms = ms;
    PRUEF(b.stand(1100) == Stall::hung);
  }
  {  // inside, ready, no CPU: starved; once it gets the CPU and spins on, it is hung
    Bench b;
    b.run(1000);
    b.seq += 1;
    b.probe.thread = 'R';
    b.cpu_per_ms = ms / 100;
    PRUEF(b.stand(1100) == Stall::starved);
    PRUEF(b.stand(1800) == Stall::starved);
    b.cpu_per_ms = ms;
    PRUEF(b.stand(2000) == Stall::hung);
  }
  {  // CPU time unknown: never called starved
    Bench b;
    b.run(1000);
    b.seq += 1;
    b.probe.thread = 'R';
    b.probe.thread_cpu_ns = -1;
    PRUEF(b.stand(1100) == Stall::hung);
  }
  {  // stopped process (SIGSTOP) and traced thread, inside or not
    Bench b;
    b.run(1000);
    b.probe.process = 'T';
    PRUEF(b.stand(1100) == Stall::stopped);
    b.seq += 1;
    b.probe.process = 'S';
    b.probe.thread = 't';
    PRUEF(b.stand(1200) == Stall::stopped);
  }
  {  // the callback thread is gone
    Bench b;
    b.run(1000);
    b.probe.thread = 0;
    PRUEF(b.stand(1100) == Stall::thread_gone);
    b.probe.thread = 'Z';
    PRUEF(b.stand(1200) == Stall::thread_gone);
  }
  {  // callbacks come and go without moving w: one such call says nothing, two say broken
    Bench b;
    b.run(1000);
    b.stand(1020);
    b.seq += 2;
    PRUEF(b.stand(1100) == Stall::server_silent);
    b.seq += 2;
    PRUEF(b.stand(1200) == Stall::no_progress);
  }
  {  // the first cycle after a long standstill: inside, w still old -> nothing is said against the core
    Bench b;
    b.run(1000);
    b.stand(1500);
    b.now += 2 * ms;
    b.seq += 1;
    PRUEF(b.stand(1530) == Stall::entered);
    PRUEF(!cdj::stall_is_fault(Stall::entered));
    b.seq += 1;
    b.w += 256;
    PRUEF(b.look() == Stall::moving);
  }
  PRUEF(cdj::stall_is_fault(Stall::hung) && cdj::stall_is_fault(Stall::stopped) && cdj::stall_is_fault(Stall::thread_gone) &&
        cdj::stall_is_fault(Stall::no_progress));
  PRUEF(!cdj::stall_is_fault(Stall::server_silent) && !cdj::stall_is_fault(Stall::starved) && !cdj::stall_is_fault(Stall::moving));
}

static std::atomic<int> thread_id{0};
static int wake[2];
static void* sleeper(void*) {  // blocked in one read until the test writes: no wake-ups a look could catch as R
  thread_id = static_cast<int>(::gettid());
  char c;
  PRUEF(read(wake[0], &c, 1) == 1);
  return nullptr;
}

// The probe once it answers `want`, else the last one after 5 s: a thread or process reaches its state when it gets a CPU.
template <class Want>
static CoreProbe probe_until(pid_t pid, int32_t tid, Want&& want) {
  CoreProbe p = cdj::probe_core(pid, tid);
  for (int i = 0; i < 500 && !want(p); ++i) {
    usleep(10000);
    p = cdj::probe_core(pid, tid);
  }
  return p;
}

static void probe_cases() {
  const pid_t me = getpid();
  const CoreProbe self = cdj::probe_core(me, static_cast<int32_t>(::gettid()));
  PRUEF(self.thread == 'R' && self.thread_cpu_ns > 0);

  pthread_t t;
  PRUEF(pipe(wake) == 0);
  PRUEF(pthread_create(&t, nullptr, sleeper, nullptr) == 0);
  while (thread_id.load() == 0) usleep(1000);
  PRUEF(probe_until(me, thread_id.load(), [](const CoreProbe& p) { return p.thread == 'S'; }).thread == 'S');
  PRUEF(write(wake[1], "x", 1) == 1);
  pthread_join(t, nullptr);  // the kernel removes the thread from /proc a moment later
  PRUEF(probe_until(me, thread_id.load(), [](const CoreProbe& p) { return p.thread == 0; }).thread == 0);

  const pid_t child = fork();
  if (child == 0) {
    for (;;) pause();
  }
  PRUEF(probe_until(child, 0, [](const CoreProbe& p) { return p.process == 'S'; }).process == 'S');
  kill(child, SIGSTOP);
  const CoreProbe halted = probe_until(child, 0, [](const CoreProbe& p) { return p.process == 'T' && p.thread == 'T'; });
  PRUEF(halted.process == 'T' && halted.thread == 'T');
  kill(child, SIGKILL);
  waitpid(child, nullptr, 0);
  PRUEF(cdj::probe_core(child, 0).process == 0);
}

int main() {
  judge_cases();
  probe_cases();
  PRUEF_ENDE();
}

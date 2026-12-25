// What a standing ring counter w means (ADR 016, addendum 2026-12-24). Both watchdogs of the core, the self-watchdog process
// (self_guard.h) and the systemd message (watchdog.h, a thread of its own), kill or stay quiet by this.
//   the core is at fault     it is inside its audio callback and does not come out, its process is stopped, its callback thread
//                            is gone, or callbacks come and go without moving w: the limit of the watchdog applies
//   the core is not at fault the audio server calls nobody (a driver changes, a device is removed, the server stands), or the
//                            callback thread is ready and gets no CPU: a restart helps nothing, up to kServerStallLimitNs
// The callback writes CallbackMark, nothing else; the watchdogs read it, w and /proc. Why not a second client of the same graph
// (the fallback path) as the witness: it may not be running, it is not called either while the server stands, and it cannot tell
// a hanging core from a starved one.
#pragma once

#include <sys/types.h>
#include <unistd.h>

#include <cstdint>

namespace cdj {

// Written by the audio callback only.
struct CallbackMark {
  uint64_t seq;  // +1 on entry and +1 on leaving: odd = inside the callback
  int32_t tid;   // kernel thread id of the thread that ran the latest callback, 0 before the first
};

// The first object of the callback: the constructor marks "inside", the destructor "left", on every return path. No lock, no
// allocation; the only system call is one gettid() the first time a thread enters. nullptr: does nothing.
class InCallback {
 public:
  explicit InCallback(CallbackMark* mark) noexcept : mark_(mark) {
    if (!mark_) return;
    static thread_local int32_t tid = 0;
    if (tid == 0) tid = static_cast<int32_t>(::gettid());
    __atomic_store_n(&mark_->tid, tid, __ATOMIC_RELAXED);
    __atomic_store_n(&mark_->seq, mark_->seq + 1, __ATOMIC_RELEASE);
  }
  ~InCallback() {  // after the callback published w: a reader that sees the leave also sees that w
    if (mark_) __atomic_store_n(&mark_->seq, mark_->seq + 1, __ATOMIC_RELEASE);
  }
  InCallback(const InCallback&) = delete;
  InCallback& operator=(const InCallback&) = delete;

 private:
  CallbackMark* mark_;
};

enum class Stall {
  moving,         // w moved, or stands for too short a time to say anything
  entered,        // inside the callback, not for long enough to say anything
  server_silent,  // not inside the callback: the audio server calls nobody
  starved,        // inside, but the callback thread is ready and gets no CPU
  hung,           // inside and does not come out
  stopped,        // the process is stopped or traced
  thread_gone,    // the callback thread does not exist any more
  no_progress,    // callbacks come and go and w does not move
};

// true: the core is broken and a restart helps.
constexpr bool stall_is_fault(Stall s) {
  return s == Stall::hung || s == Stall::stopped || s == Stall::thread_gone || s == Stall::no_progress;
}
const char* stall_text(Stall s) noexcept;  // for the journal

// How long a standstill that is not the core's fault is left alone before the restart comes after all. A graph that changes its
// driver was measured standing around 100 ms (2026-09-27 while a card was connected: 100.5 ms; 2026-12-24 when Bluetooth
// headphones signed off: 100.4 ms, and the core was killed for it). 2 s leaves a factor of twenty for slower devices and for
// suspend and resume, and is short enough that a client whose connection to the server is really lost soon gets a fresh one.
constexpr int64_t kServerStallLimitNs = 2'000'000'000LL;

// A callback counts as "does not come out" once it has been inside for the watchdog limit minus this (one period plus jitter),
// so that a hang that starts with the first cycle after the previous one is still found at the limit.
constexpr int64_t kEntrySlackNs = 10'000'000LL;

// What /proc says about the core. State letters as in /proc/<pid>/stat; thread 0: there is no such thread.
struct CoreProbe {
  char process;
  char thread;
  int64_t thread_cpu_ns;  // CPU time of the callback thread, -1: unknown
};
// open, read and close of three files in /proc: no allocation, no lock. tid 0: the thread fields describe the process.
CoreProbe probe_core(pid_t pid, int32_t tid) noexcept;

// Follows one core from look to look. hang_ns: the limit of the watchdog that asks.
class StallJudge {
 public:
  explicit StallJudge(int64_t hang_ns) noexcept : hang_(hang_ns) {}

  // One look. seq must be read BEFORE w: the callback publishes w before it marks that it left. probe() is only called when w
  // has been standing for half the limit, so a running core costs no look into /proc.
  template <class Probe>
  Stall look(int64_t now_ns, uint64_t seq, uint64_t w, Probe&& probe) noexcept {
    if (note(now_ns, seq, w) || now_ns - since_ < hang_ / 2) return Stall::moving;
    return judge(now_ns, probe());
  }
  int64_t standing_ns(int64_t now_ns) const noexcept { return now_ns - since_; }
  int64_t since_ns() const noexcept { return since_; }  // the look that saw w move last
  uint64_t w() const noexcept { return w_; }

 private:
  bool note(int64_t now_ns, uint64_t seq, uint64_t w) noexcept;  // true: w moved
  Stall judge(int64_t now_ns, const CoreProbe& p) noexcept;

  int64_t hang_;
  bool first_ = true;
  uint64_t w_ = 0;
  int64_t since_ = 0;
  uint64_t base_ = 0;       // seq with every call that was under way at the last move of w finished
  uint64_t seq_ = 0;
  int64_t seq_since_ = 0;   // first look that saw this seq
  bool sampled_ = false;    // the two samples belong to this seq
  int64_t cpu0_ = -1, t0_ = 0, cpu1_ = -1, t1_ = 0;  // CPU time of the callback thread: the older and the newer sample
};

}  // namespace cdj

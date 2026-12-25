#include "cypherdj/stall.h"

#include <fcntl.h>
#include <unistd.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>

namespace cdj {

const char* stall_text(Stall s) noexcept {
  switch (s) {
    case Stall::moving: return "no cycle finished";
    case Stall::entered: return "the callback was entered just now";
    case Stall::server_silent: return "the audio server calls nobody";
    case Stall::starved: return "the callback thread waits for a CPU";
    case Stall::hung: return "the callback does not return";
    case Stall::stopped: return "the process is stopped";
    case Stall::thread_gone: return "the callback thread is gone";
    case Stall::no_progress: return "the callback runs without moving w";
  }
  return "?";
}

// The first bytes of a file in /proc, without stdio (which allocates). false: not there or not readable.
static bool read_head(const char* path, char* buf, size_t cap) noexcept {
  const int fd = open(path, O_RDONLY | O_CLOEXEC);
  if (fd < 0) return false;
  const ssize_t n = read(fd, buf, cap - 1);
  close(fd);
  if (n <= 0) return false;
  buf[n] = 0;
  return true;
}

// The state letter of a stat file: the first field after the name in parentheses. 0: unreadable.
static char state_of(const char* path) noexcept {
  char b[256];
  if (!read_head(path, b, sizeof b)) return 0;
  const char* p = std::strrchr(b, ')');
  return p && p[1] == ' ' ? p[2] : 0;
}

CoreProbe probe_core(pid_t pid, int32_t tid) noexcept {
  char path[64];
  std::snprintf(path, sizeof path, "/proc/%d/stat", (int)pid);
  const char process = state_of(path);
  const int thread_id = tid > 0 ? tid : (int)pid;
  std::snprintf(path, sizeof path, "/proc/%d/task/%d/stat", (int)pid, thread_id);
  CoreProbe p{process, state_of(path), -1};
  char b[96];
  std::snprintf(path, sizeof path, "/proc/%d/task/%d/schedstat", (int)pid, thread_id);
  if (read_head(path, b, sizeof b)) {  // "<cpu ns> <wait ns> <slices>"; 0 means the kernel does not count
    const long long cpu = std::strtoll(b, nullptr, 10);
    if (cpu > 0) p.thread_cpu_ns = cpu;
  }
  return p;
}

bool StallJudge::note(int64_t now_ns, uint64_t seq, uint64_t w) noexcept {
  if (first_ || w != w_) {
    first_ = false;
    w_ = w;
    since_ = now_ns;
    base_ = (seq + 1) & ~static_cast<uint64_t>(1);
    seq_ = seq;
    seq_since_ = now_ns;
    sampled_ = false;
    return true;
  }
  if (seq != seq_) {
    seq_ = seq;
    seq_since_ = now_ns;
    sampled_ = false;
  }
  return false;
}

Stall StallJudge::judge(int64_t now_ns, const CoreProbe& p) noexcept {
  const auto halted = [](char c) { return c == 'T' || c == 't'; };
  if (halted(p.process) || halted(p.thread)) return Stall::stopped;
  if (p.thread == 0 || p.thread == 'Z' || p.thread == 'X') return Stall::thread_gone;
  if (seq_ >= base_ + 4) return Stall::no_progress;  // two whole callbacks came and went
  if (!(seq_ & 1)) return Stall::server_silent;
  if (!sampled_) {
    sampled_ = true;
    cpu0_ = cpu1_ = p.thread_cpu_ns;
    t0_ = t1_ = now_ns;
  } else if (now_ns - t1_ >= hang_ / 2) {  // the CPU share is that of the last half to whole limit, not of the whole standstill
    cpu0_ = cpu1_;
    t0_ = t1_;
    cpu1_ = p.thread_cpu_ns;
    t1_ = now_ns;
  }
  // Long enough inside, and watched long enough to know whether the thread got a CPU meanwhile.
  if (now_ns - seq_since_ < hang_ - kEntrySlackNs || now_ns - t0_ < hang_ / 4) return Stall::entered;
  // Ready to run but less than a quarter of the time on a CPU: starved. A spinning real-time thread has all of it; a sleeping
  // one (S, D) is blocked inside the callback. A quarter, not nothing: a starved thread still gets a time slice now and then.
  if (p.thread == 'R' && cpu0_ >= 0 && p.thread_cpu_ns >= 0 && (p.thread_cpu_ns - cpu0_) * 4 < now_ns - t0_) return Stall::starved;
  return Stall::hung;
}

}  // namespace cdj

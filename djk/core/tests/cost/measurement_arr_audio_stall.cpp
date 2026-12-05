// Wave 30 C3: does loading arrangement audio stall the other threads of the process? A measurement tool, no test (the numbers belong in the report).
//
// The loader (ArrAudioCache::hole, src/arr_audio_cache.cpp) maps a file with MAP_POPULATE and locks it with mlock. The wave 29 report suspects that the populate holds the
// mmap lock of the process for the whole load, so that an mmap, munmap or brk of another thread (a malloc that grows or trims) queues behind it and every page fault of the
// process queues behind that writer (a stall of 172 ms of the net thread was seen). This tool runs exactly that call, ArrAudioCache::hole with sperren = true on a file of
// <mb> MiB, while a second thread of the process does, 1000 times per second, what a thread of the core does to the address space, and times every step:
//   mmap     mmap of 256 KiB anonymous memory (what malloc does for a large block, and what grows an arena)
//   fault    the first touch of the new mapping (a page fault of a new VMA)
//   fault_p  the first touch of one more page of an anonymous region mapped before (a page fault in a mapping that already exists)
//   munmap   the munmap of the 256 KiB (what free or an arena trim does)
//   malloc   malloc(96), touch, free (a small allocation of the kind the net thread makes per packet)
// Per load the largest time of each step is printed in ms, with the load time. The stall of the second thread of a load is the largest of the five. Each load starts from
// a cold file (fdatasync and POSIX_FADV_DONTNEED, so the load reads the disk as a first load does) or a warm one (page cache), as the second argument says.
// Usage: messung_arr_audio_stall [mb=200] [loads=10] [kalt|warm|beide=beide]   (the file lies in the working directory, on the disk of the build folder, and is removed at the end)
#include <fcntl.h>
#include <sys/mman.h>
#include <time.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <thread>
#include <vector>

#include "cypherdj/arr_playback.h"

namespace {
int64_t jetzt_ns() {
  timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return static_cast<int64_t>(t.tv_sec) * 1000000000LL + t.tv_nsec;
}

struct Schritte {
  double mmap_ms = 0, fault_ms = 0, fault_p_ms = 0, munmap_ms = 0, malloc_ms = 0;
  int64_t ticks = 0;
  double groesste() const { return std::max({mmap_ms, fault_ms, fault_p_ms, munmap_ms, malloc_ms}); }
};

// The second thread: one round every millisecond until stop; the largest time of each step lands in out.
void zweiter_faden(std::atomic<bool>& stop, std::atomic<bool>& laeuft, Schritte& out) {
  constexpr size_t POOL = 64u << 20;   // pages touched one by one, 1000 per second: more than a load of a second or two needs
  char* pool = static_cast<char*>(mmap(nullptr, POOL, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0));
  size_t seite = 0;
  int64_t soll = jetzt_ns();
  while (!stop.load()) {
    soll += 1'000'000;
    timespec ts{static_cast<time_t>(soll / 1000000000LL), static_cast<long>(soll % 1000000000LL)};
    clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &ts, nullptr);
    if (!laeuft.load()) continue;
    Schritte r;
    int64_t t0 = jetzt_ns();
    char* p = static_cast<char*>(mmap(nullptr, 256 << 10, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0));
    int64_t t1 = jetzt_ns();
    if (p != MAP_FAILED) *static_cast<volatile char*>(p) = 1;
    int64_t t2 = jetzt_ns();
    if (pool != MAP_FAILED && (seite + 1) * 4096 <= POOL) *static_cast<volatile char*>(pool + 4096 * seite++) = 1;
    int64_t t3 = jetzt_ns();
    if (p != MAP_FAILED) munmap(p, 256 << 10);
    int64_t t4 = jetzt_ns();
    void* m = std::malloc(96);
    if (m) *static_cast<volatile char*>(m) = 1;
    std::free(m);
    int64_t t5 = jetzt_ns();
    out.mmap_ms = std::max(out.mmap_ms, (t1 - t0) / 1e6);
    out.fault_ms = std::max(out.fault_ms, (t2 - t1) / 1e6);
    out.fault_p_ms = std::max(out.fault_p_ms, (t3 - t2) / 1e6);
    out.munmap_ms = std::max(out.munmap_ms, (t4 - t3) / 1e6);
    out.malloc_ms = std::max(out.malloc_ms, (t5 - t4) / 1e6);
    ++out.ticks;
  }
  if (pool != MAP_FAILED) munmap(pool, POOL);
}

void schreibe(const char* pfad, int64_t bytes) {
  const int fd = open(pfad, O_WRONLY | O_CREAT | O_TRUNC, 0644);
  std::vector<float> d(1 << 20, 0.25f);   // 4 MiB
  for (int64_t n = 0; n < bytes;) {
    const int64_t k = std::min<int64_t>(bytes - n, static_cast<int64_t>(d.size() * sizeof(float)));
    if (write(fd, d.data(), static_cast<size_t>(k)) != k) std::perror("write");
    n += k;
  }
  fsync(fd);
  close(fd);
}

void kalt(const char* pfad) {
  const int fd = open(pfad, O_RDONLY);
  if (fd < 0) return;
  fdatasync(fd);
  posix_fadvise(fd, 0, 0, POSIX_FADV_DONTNEED);
  close(fd);
}
}  // namespace

int main(int argc, char** argv) {
  const int64_t mb = argc > 1 ? std::atoll(argv[1]) : 200;
  const int loads = argc > 2 ? std::atoi(argv[2]) : 10;
  const std::string modus = argc > 3 ? argv[3] : "beide";
  const std::string datei = "messung_arr_audio_stall_" + std::to_string(getpid()) + ".f32";
  const int64_t bytes = mb << 20, frames = bytes / 8;
  schreibe(datei.c_str(), bytes);

  std::atomic<bool> stop{false}, laeuft{false};
  Schritte schritte;
  std::thread faden(zweiter_faden, std::ref(stop), std::ref(laeuft), std::ref(schritte));

  // the quiet reference: the same thread, nothing loading, 3 s
  laeuft = true;
  std::this_thread::sleep_for(std::chrono::seconds(3));
  laeuft = false;
  std::printf("quiet (3 s, %lld ticks): mmap %.3f fault %.3f fault_p %.3f munmap %.3f malloc %.3f ms, largest %.3f ms\n", (long long)schritte.ticks, schritte.mmap_ms,
              schritte.fault_ms, schritte.fault_p_ms, schritte.munmap_ms, schritte.malloc_ms, schritte.groesste());

  std::printf("%-5s %4s %9s %8s %8s %8s %8s %8s %9s %6s\n", "file", "load", "load_ms", "mmap", "fault", "fault_p", "munmap", "malloc", "stall_ms", "ticks");
  for (const char* art : {"kalt", "warm"}) {
    if (modus != "beide" && modus != art) continue;
    double schlimmst = 0.0;
    std::vector<double> alle;
    for (int i = 1; i <= loads; ++i) {
      if (!std::strcmp(art, "kalt")) kalt(datei.c_str());
      else {   // warm: read once so that the pages are in the cache
        const int fd = open(datei.c_str(), O_RDONLY);
        std::vector<char> puffer(1 << 20);
        while (read(fd, puffer.data(), puffer.size()) > 0) {}
        close(fd);
      }
      cdj::SpeicherKonto konto(3800LL << 20);
      Schritte r;
      {
        cdj::ArrAudioCache cache(&konto, 3800LL << 20, true);
        std::string grund, meldung;
        schritte = Schritte{};
        laeuft = true;
        const int64_t t0 = jetzt_ns();
        cdj::ArrAudio* a = cache.hole(std::string(64, 'a'), datei, frames, grund, meldung);
        const int64_t t1 = jetzt_ns();
        std::this_thread::sleep_for(std::chrono::milliseconds(30));   // a step that was blocked by the load still has to finish and be recorded
        laeuft = false;
        r = schritte;
        if (!a) {
          std::printf("load failed: %s %s\n", grund.c_str(), meldung.c_str());
          stop = true;
          faden.join();
          std::remove(datei.c_str());
          return 1;
        }
        std::printf("%-5s %4d %9.1f %8.3f %8.3f %8.3f %8.3f %8.3f %9.3f %6lld\n", art, i, (t1 - t0) / 1e6, r.mmap_ms, r.fault_ms, r.fault_p_ms, r.munmap_ms, r.malloc_ms, r.groesste(),
                    (long long)r.ticks);
        cache.gib(a);
      }
      schlimmst = std::max(schlimmst, r.groesste());
      alle.push_back(r.groesste());
    }
    std::sort(alle.begin(), alle.end());
    std::printf("%s: %d loads of %lld MiB, stall of the second thread: median %.3f ms, largest %.3f ms\n", art, loads, (long long)mb, alle[alle.size() / 2], schlimmst);
  }
  stop = true;
  faden.join();
  std::remove(datei.c_str());
  return 0;
}

// cypherdj-abgriff: the tap. Copies the live master (L, R) of a running kern from the audio ring
// (/dev/shm/cypherdj[-<i>]/bus, INTERFACES 6.1) to stdout, for the sender of the live stream. Read only, like the two
// recorders: the ring is opened O_RDONLY and mapped PROT_READ, nothing is written, the kern is never signalled. The ring
// carries the master behind the master limiter (with a voice on stimme_eingang the sum of music and voice).
//
// stdout: interleaved float32 little-endian stereo (master L, R) at 48 kHz, in blocks of --block frames (default 1024). A
//   block is only shorter when the ring had no more frames at that moment (the rest of a block is never held back) or at
//   the end. The first frame is the write position at start: live, no backlog.
// stderr: one JSON object per line, stdout carries nothing else:
//   {"e":"liest"}              reading (at start, and again when the ring came back)
//   {"e":"warte"}              the ring stands still: it was let go, see below
//   {"e":"luecke","frames":n}  the reader fell behind more than the ring holds (overrun); n frames are missing, reading
//                              goes on at the new position (nothing is filled in)
//   {"e":"sprung"}             the kern restarted with a new time axis; the frames up to the jump are kept
//   {"e":"spitze","db":x}      every 10 s: the peak of the last 10 s in dBFS (-200.0 for silence)
//
// A studio restart must not be blocked: djk-start refuses a ring that any process holds (mapped or open). So when the write
// position has not moved for 500 ms the tap unmaps and closes the ring and waits: every 250 ms it opens the file, reads the
// 64 header bytes with pread and closes it again (no mapping, no handle between two polls). When the position moved
// between two polls it maps the ring again and goes on as after a jump (no gap is reported for the time of the pause).
// Nothing is written to stdout while waiting; the sender feeds silence meanwhile.
//
// Call: cypherdj-abgriff [--ring <path> | --instanz <i>] [--block <frames>]
// The default ring is the one of CYPHERDJ_INSTANZ. --instanz <i> (a letter a to i) names the ring of that test instance.
// Return: 0 stopped by SIGTERM or SIGINT, 2 call, 3 ring missing or not a ring of version 1 at start, 5 writing to stdout failed
// (a closed reader, EPIPE, included).
#include <fcntl.h>
#include <signal.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

#include <atomic>
#include <cerrno>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <memory>
#include <string>
#include <vector>

#include "cypherdj/call_number.h"
#include "cypherdj/instance.h"
#include "cypherdj/ring_capture.h"

namespace {

using Takt = std::chrono::steady_clock;

constexpr const char* PROGRAMM = "cypherdj-abgriff";
constexpr auto STILLSTAND = std::chrono::milliseconds(500);   // the write position did not move: let go of the ring
constexpr auto KOPF_ABSTAND = std::chrono::milliseconds(250);  // header poll while the ring is let go
constexpr auto SPITZE_ABSTAND = std::chrono::seconds(10);
constexpr auto TICK_NS = 10 * 1000 * 1000L;   // reading period: 10 ms, far below the 1.19 s the ring holds

std::atomic<bool> g_halt{false};
void halt(int) { g_halt = true; }

void zeile(const char* text) {
  const size_t n = std::strlen(text);
  if (::write(STDERR_FILENO, text, n) < 0) {}   // a closed stderr must not stop the tap
}

void ereignis(const char* art) {
  char b[64];
  std::snprintf(b, sizeof b, "{\"e\":\"%s\"}\n", art);
  zeile(b);
}

void ereignis_luecke(int64_t frames) {
  char b[96];
  std::snprintf(b, sizeof b, "{\"e\":\"luecke\",\"frames\":%lld}\n", static_cast<long long>(frames));
  zeile(b);
}

void ereignis_spitze(float spitze) {
  char b[96];
  std::snprintf(b, sizeof b, "{\"e\":\"spitze\",\"db\":%.1f}\n", spitze > 0.0f ? 20.0 * std::log10(spitze) : -200.0);
  zeile(b);
}

// The ring mapped read only; nullptr when the file is missing, has the wrong size or is not a ring of version 1.
const cdj_ring_kopf* ring_abbilden(const std::string& pfad) {
  const int fd = ::open(pfad.c_str(), O_RDONLY | O_CLOEXEC);
  if (fd < 0) return nullptr;
  struct stat st;
  if (::fstat(fd, &st) != 0 || st.st_size != static_cast<off_t>(CDJ_RING_BYTES)) {
    ::close(fd);
    return nullptr;
  }
  void* p = ::mmap(nullptr, CDJ_RING_BYTES, PROT_READ, MAP_SHARED, fd, 0);
  ::close(fd);
  if (p == MAP_FAILED) return nullptr;
  const auto* k = static_cast<const cdj_ring_kopf*>(p);
  if (!cdj_ring_gueltig(k)) {
    ::munmap(p, CDJ_RING_BYTES);
    return nullptr;
  }
  return k;
}

void ring_loslassen(const cdj_ring_kopf* k) { ::munmap(const_cast<cdj_ring_kopf*>(k), CDJ_RING_BYTES); }

// The 64 header bytes by pread: no mapping, the file is not held after the call.
bool kopf_lesen(const std::string& pfad, cdj_ring_kopf& k) {
  const int fd = ::open(pfad.c_str(), O_RDONLY | O_CLOEXEC);
  if (fd < 0) return false;
  const ssize_t n = ::pread(fd, &k, sizeof k, 0);
  ::close(fd);
  return n == static_cast<ssize_t>(sizeof k) && cdj_ring_gueltig(&k);
}

// Interleaved output in blocks. gib() keeps the rest below one block, leeren() writes it.
class Ausgabe {
 public:
  explicit Ausgabe(size_t block) : block_(block) {}
  bool gib(const std::vector<float>& l, const std::vector<float>& r) {
    for (size_t i = 0; i < l.size(); ++i) {
      puffer_.push_back(l[i]);
      puffer_.push_back(r[i]);
    }
    size_t pos = 0;
    while (puffer_.size() - pos >= block_ * 2) {
      if (!schreibe(puffer_.data() + pos, block_ * 2)) return false;
      pos += block_ * 2;
    }
    puffer_.erase(puffer_.begin(), puffer_.begin() + static_cast<std::ptrdiff_t>(pos));
    return true;
  }
  bool leeren() {
    if (puffer_.empty()) return true;
    const bool ok = schreibe(puffer_.data(), puffer_.size());
    puffer_.clear();
    return ok;
  }
  bool rest() const { return !puffer_.empty(); }

 private:
  // blocking write; a signal that stops the tap ends it early (the process is leaving anyway)
  static bool schreibe(const float* f, size_t n) {
    const char* p = reinterpret_cast<const char*>(f);
    size_t rest = n * sizeof(float);
    while (rest > 0) {
      const ssize_t k = ::write(STDOUT_FILENO, p, rest);
      if (k < 0) {
        if (errno == EINTR) {
          if (g_halt) return true;
          continue;
        }
        return false;
      }
      p += k;
      rest -= static_cast<size_t>(k);
    }
    return true;
  }
  size_t block_;
  std::vector<float> puffer_;
};

void tick() {
  const timespec t{0, TICK_NS};
  nanosleep(&t, nullptr);
}

}  // namespace

int main(int argc, char** argv) {
  if (!cdj::instanz_gueltig(PROGRAMM)) return 2;
  std::string ring_pfad, instanz;
  bool hat_instanz = false;
  int64_t block = 1024;
  bool falsch = false;
  for (int i = 1; i < argc; ++i) {
    const bool wert = i + 1 < argc;
    if (!std::strcmp(argv[i], "--ring") && wert) ring_pfad = argv[++i];
    else if (!std::strcmp(argv[i], "--instanz") && wert) {
      instanz = argv[++i];
      hat_instanz = true;
      if (instanz.empty() || cdj_instanz_k(instanz.c_str()) < 0)
        return cdj::wert_falsch(PROGRAMM, "--instanz", instanz.c_str(), "letter a to i");
    } else if (!std::strcmp(argv[i], "--block") && wert) {
      if (!cdj::lies_ganz(argv[++i], 1, 16384, block)) return cdj::wert_falsch(PROGRAMM, "--block", argv[i], "number of frames in 1 to 16384");
    } else falsch = true;
  }
  if (falsch || (hat_instanz && !ring_pfad.empty())) {
    std::fprintf(stderr, "usage: cypherdj-abgriff [--ring <path> | --instanz <i>] [--block <frames>]\n");
    return 2;
  }
  if (ring_pfad.empty()) {
    char ordner[128];
    cdj_shm_ordner(ordner, sizeof ordner, hat_instanz ? instanz.c_str() : cdj_instanz());
    ring_pfad = std::string(ordner) + "/bus";
  }
  const cdj_ring_kopf* ring = ring_abbilden(ring_pfad);
  if (!ring) {
    std::fprintf(stderr, "%s: missing or not a ring of version 1\n", ring_pfad.c_str());
    return 3;
  }
  signal(SIGPIPE, SIG_IGN);   // a closed reader is a failed write (exit 5), not a death by signal
  struct sigaction sa{};
  sa.sa_handler = halt;       // no SA_RESTART: a write blocked on a full pipe returns EINTR
  sigaction(SIGINT, &sa, nullptr);
  sigaction(SIGTERM, &sa, nullptr);

  Ausgabe aus(static_cast<size_t>(block));
  auto leser = std::make_unique<cdj::RingLeser>(ring);
  cdj::RingMitschnitt mt;
  bool neu = true;               // the next lies() of a new reader only fixes the start
  bool nach_ueberlauf = false;   // the new reader follows an overrun: its start tells how many frames are missing
  int64_t erwartet_w = -1;       // ring index (w) of the next frame to hand out; -1: unknown (start, resume)
  bool liest = true;             // false: the ring is let go
  auto letzte_bewegung = Takt::now();
  auto naechster_kopf = Takt::now();
  uint64_t stand_w = 0, stand_smw = 0;   // the header values at the last poll while the ring is let go
  float spitze = 0.0f;
  auto naechste_spitze = Takt::now() + SPITZE_ABSTAND;
  bool schreibfehler = false;
  ereignis("liest");

  while (!g_halt) {
    const auto jetzt = Takt::now();
    if (liest) {
      mt.l.clear();
      mt.r.clear();
      mt.fehler.clear();
      const bool ok = leser->lies(mt);
      const bool behalten = ok || mt.fehler == "sprung";   // frames up to a jump are good (w runs on over it)
      if (behalten && !mt.l.empty()) {
        for (size_t i = 0; i < mt.l.size(); ++i) spitze = std::fmax(spitze, std::fmax(std::fabs(mt.l[i]), std::fabs(mt.r[i])));
        if (!aus.gib(mt.l, mt.r)) { schreibfehler = true; break; }
        erwartet_w += erwartet_w >= 0 ? static_cast<int64_t>(mt.l.size()) : 0;
        letzte_bewegung = jetzt;
      } else if (ok && mt.l.empty() && aus.rest() && !aus.leeren()) {   // nothing new: hand out the rest of a block
        schreibfehler = true;
        break;
      }
      if (!ok) {
        if (mt.fehler == "ungueltig") {   // the header is no ring any more: let go and wait like for a stand still
          stand_w = stand_smw = 0;
          ring_loslassen(ring);
          ring = nullptr;
          leser.reset();
          liest = false;
          naechster_kopf = jetzt + KOPF_ABSTAND;
          ereignis("warte");
        } else {
          leser = std::make_unique<cdj::RingLeser>(ring);
          neu = true;
          letzte_bewegung = jetzt;
          if (mt.fehler == "sprung") {
            ereignis("sprung");
            erwartet_w = -1;
          } else {
            nach_ueberlauf = true;
          }
          continue;   // no pause: the new reader fixes its start at once, so a jump loses no frame
        }
      } else if (neu) {
        neu = false;
        const int64_t smw = static_cast<int64_t>(cdj_lade(&ring->sample_minus_w));
        const int64_t w_neu = mt.s0 - smw;
        if (nach_ueberlauf && erwartet_w >= 0 && w_neu > erwartet_w) ereignis_luecke(w_neu - erwartet_w);
        nach_ueberlauf = false;
        erwartet_w = w_neu;
      } else if (jetzt - letzte_bewegung >= STILLSTAND) {   // no new frame for 500 ms: let go of the ring
        if (!aus.leeren()) { schreibfehler = true; break; }
        stand_w = cdj_lade(&ring->w);
        stand_smw = cdj_lade(&ring->sample_minus_w);
        ring_loslassen(ring);
        ring = nullptr;
        leser.reset();
        liest = false;
        naechster_kopf = jetzt + KOPF_ABSTAND;
        ereignis("warte");
      }
    } else if (jetzt >= naechster_kopf) {
      naechster_kopf = jetzt + KOPF_ABSTAND;
      cdj_ring_kopf k;
      if (kopf_lesen(ring_pfad, k)) {
        if (k.w != stand_w || k.sample_minus_w != stand_smw) {   // moved since the last poll: map again
          ring = ring_abbilden(ring_pfad);
          if (ring) {
            leser = std::make_unique<cdj::RingLeser>(ring);
            neu = true;
            nach_ueberlauf = false;
            erwartet_w = -1;
            liest = true;
            letzte_bewegung = jetzt;
            ereignis("liest");
          }
        }
        stand_w = k.w;
        stand_smw = k.sample_minus_w;
      }
    }
    if (jetzt >= naechste_spitze) {
      ereignis_spitze(spitze);
      spitze = 0.0f;
      naechste_spitze = jetzt + SPITZE_ABSTAND;
    }
    tick();
  }
  if (!schreibfehler && !aus.leeren()) schreibfehler = true;
  if (schreibfehler) {
    std::fprintf(stderr, "%s: writing to stdout failed\n", PROGRAMM);
    return 5;
  }
  return 0;
}

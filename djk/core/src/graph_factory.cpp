// Baukasten S3b Task 1: das Graph-Werk (graph_factory.h). Plätze mit Zustandsautomat FREI -> AUFTRAG -> RECHNET -> FERTIG -> FREI,
// Fäden nach dem Muster von warp_factory.cpp (sem_t je Faden, Wartezeit 5 ms, SCHED_FIFO unter JACK).
#include "cypherdj/graph_factory.h"

#include "cypherdj/clock.h"   // RATE

#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <semaphore.h>
#include <time.h>

#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstring>
#include <system_error>
#include <thread>

#include <cypherdj/dsp/denormal.h>

namespace cdj {
namespace {

constexpr int WARTE_MS = 5;
constexpr int JACK_ABSTAND = 7;   // SCHED_FIFO JACK − 7: unter Warp (−6) und Keylock (−5)

enum Zustand : int { FREI = 0, AUFTRAG = 1, RECHNET = 2, FERTIG = 3 };

struct alignas(64) Platz {
  std::atomic<int> zustand{FREI};
  CypherBk* bk = nullptr;      // vom Callback vor AUFTRAG gesetzt, danach nur der Rechner
  int64_t s = 0;
  int n = 0;
  int off = 0;                 // callback only: where l()/r() point (a block taken in parts)
  bool war_rechnet = false;    // nur der Callback: der Platz war im Vorzyklus schon verspätet
  // Time budget (graph_factory.h)
  const CypherBk* cost_bk = nullptr;        // callback only: whose cost this is
  std::atomic<int64_t> cost{0};             // thread time of one block in ns (smoothed maximum), 0: not measured
  std::atomic<int64_t> peak{0};             // the same, falling far more slowly: what the callback has to reckon with
  std::atomic<uint64_t> measured{0};        // cycle of the last measurement
  std::atomic<int> over{0};                 // measurements in a row dearer than a whole block, at most OVER_MAX
  std::atomic<int> owed{0};                 // recent blocks without output, decaying: who is served first (callback writes)
  std::atomic<uint64_t> issued{0};          // cycle in which the waiting job was handed out
  int64_t booked = 0;                       // callback only: cost reserved for this cycle
  alignas(64) float l[MIX_BLOCK];
  alignas(64) float r[MIX_BLOCK];
};

int echte_prio(unsigned long faden, int prio) {
  sched_param sp{};
  sp.sched_priority = prio;
  return pthread_setschedparam(static_cast<pthread_t>(faden), SCHED_FIFO, &sp);
}

// From two dear measurements in a row on a graph is parked: GW_PARK_BLOCKS, then twice as long each time, up to GW_STALE_BLOCKS.
constexpr int OVER_MAX = 5;
static_assert(GW_PARK_BLOCKS << (OVER_MAX - 2) == GW_STALE_BLOCKS);
constexpr uint64_t park_blocks(int over) noexcept { return static_cast<uint64_t>(GW_PARK_BLOCKS) << (over - 2); }

int64_t clock_ns(clockid_t id) noexcept {   // neither clock ever blocks
  timespec t;
  clock_gettime(id, &t);
  return static_cast<int64_t>(t.tv_sec) * 1000000000LL + t.tv_nsec;
}

class WerkImpl final : public GraphWerk {
 public:
  explicit WerkImpl(const GraphWerkOptionen& o)
      : faeden_(std::clamp(o.faeden, 0, GW_FAEDEN_MAX)), rechne_(o.rechne ? o.rechne : &cypher_bk_block),
        slept_(o.slept ? o.slept : o.rechne ? nullptr : &cypher_bk_slept), prio_(o.prio_setzen ? o.prio_setzen : &echte_prio), clock_(o.clock), plaetze_(new Platz[GW_PLAETZE]) {
    for (int i = 0; i < GW_PLAETZE; ++i) {   // Seiten vorwärmen (keine Seitenfehler im Callback)
      std::memset(plaetze_[i].l, 0, sizeof plaetze_[i].l);
      std::memset(plaetze_[i].r, 0, sizeof plaetze_[i].r);
    }
    synchron_.store(faeden_ == 0, std::memory_order_release);
    for (int w = 0; w < faeden_; ++w) sem_init(&sem_[w], 0, 0);
    try {
      for (int w = 0; w < faeden_ && !o.stepped; ++w) t_[w] = std::thread([this, w] { faden(w); });
    } catch (const std::system_error& e) {   // Prüfung R1: ein Faden startet nicht → synchron statt std::terminate
      std::fprintf(stderr, "Graph-Werk: Faden startet nicht (%s), rechne synchron\n", e.what());
      stoppe();   // synchron_ zuerst, dann gestartete Fäden wecken und joinen; faeden() meldet 0
    }
  }
  ~WerkImpl() override {
    stoppe();
    for (int w = 0; w < faeden_; ++w) sem_destroy(&sem_[w]);
  }

  // ---------------------------------------------------------------- Callback
  bool frei(int platz) const noexcept override { return gueltig(platz) && pl(platz).zustand.load(std::memory_order_acquire) == FREI; }

  bool auftrag(int platz, CypherBk* bk, int64_t s, int n) noexcept override {
    if (!gueltig(platz)) return false;
    Platz& p = pl(platz);
    if (p.zustand.load(std::memory_order_acquire) != FREI) return false;
    if (n <= 0 || n > MIX_BLOCK) return false;
    p.bk = bk;
    p.s = s;
    p.n = n;
    p.war_rechnet = false;
    adopt(platz, bk);
    p.issued.store(cycle_.load(std::memory_order_relaxed), std::memory_order_relaxed);
    auftraege_.fetch_add(1, std::memory_order_relaxed);
    if (synchron_.load(std::memory_order_acquire)) {
      p.zustand.store(RECHNET, std::memory_order_relaxed);   // synchron: kein Faden greift auf den Platz
      rechne_platz(p);
      return true;
    }
    p.zustand.store(AUFTRAG, std::memory_order_seq_cst);   // vor dem Wecken; ein trotzdem verpasster Wecker kostet höchstens WARTE_MS, der Callback stiehlt sonst
    if (!held_) wake();
    return true;
  }

  void hold_jobs() noexcept override { held_ = true; }
  void post_jobs() noexcept override {
    held_ = false;
    if (!synchron_.load(std::memory_order_acquire)) wake();
  }

  Abholung abholen(int platz, int64_t s, int n, int rest) noexcept override {
    if (!gueltig(platz)) return Abholung::LEER;
    Platz& p = pl(platz);
    for (;;) {
      int z = p.zustand.load(std::memory_order_acquire);
      switch (z) {
        case AUFTRAG: {
          // Not the block asked for (another block length, a jump of the sample position): nobody computes it, the slot is free.
          const bool other = !fits(p, s, n, rest);
          // not booked for this block: the job stays with the caller, its notes are in the handle
          if (!other && budgeted() && p.booked <= 0) {
            verspaetet_.fetch_add(1, std::memory_order_relaxed);
            missed(p);
            return Abholung::VERSPAETET;
          }
          int e = AUFTRAG;
          if (!p.zustand.compare_exchange_strong(e, other ? FREI : RECHNET, std::memory_order_acq_rel, std::memory_order_acquire)) continue;   // ein Faden war schneller: neu lesen
          if (other) {
            verworfen_.fetch_add(1, std::memory_order_relaxed);
            cancelled_.fetch_add(1, std::memory_order_relaxed);
            if (budgeted() && p.booked <= 0) missed(p);
            return Abholung::VERWORFEN;
          }
          gestohlen_.fetch_add(1, std::memory_order_relaxed);
          const int64_t t0 = now();
          rechne_platz(p);
          spent_ += now() - t0;
          continue;   // jetzt FERTIG
        }
        case RECHNET:
          verspaetet_.fetch_add(1, std::memory_order_relaxed);
          if (p.war_rechnet) haengt_.fetch_add(1, std::memory_order_relaxed);
          p.war_rechnet = true;
          missed(p);
          unbook(p);
          return Abholung::VERSPAETET;
        case FERTIG: {
          p.war_rechnet = false;
          if (!fits(p, s, n, rest)) {
            p.zustand.store(FREI, std::memory_order_release);
            verworfen_.fetch_add(1, std::memory_order_relaxed);
            if (budgeted() && p.booked <= 0) missed(p);
            return Abholung::VERWORFEN;
          }
          p.off = static_cast<int>(s - p.s);
          if (rest <= 0) p.zustand.store(FREI, std::memory_order_release);   // the last part: else the block stays for the next
          served(p);
          unbook(p);
          return Abholung::GUELTIG;
        }
        default:
          return Abholung::LEER;
      }
    }
  }

  void anlauf(int platz, CypherBk* bk, int n) noexcept override {
    if (!gueltig(platz)) return;
    Platz& p = pl(platz);
    if (p.zustand.load(std::memory_order_acquire) != FREI || n <= 0 || n > MIX_BLOCK) return;
    anlauf_.fetch_add(1, std::memory_order_relaxed);
    adopt(platz, bk);
    unbook(p);
    served(p);
    const int64_t t0 = now();
    compute(p, bk, n);
    spent_ += now() - t0;
  }

  // ---------------------------------------------------------------- Callback: time budget
  void begin_cycle(int64_t start_ns, int64_t period_ns) noexcept override {
    if (period_ns <= 0) return;
    const int64_t t = now();
    start_ = start_ns > 0 && t >= start_ns && t - start_ns < 4 * period_ns ? start_ns : t;
    const int64_t was = period_.load(std::memory_order_relaxed);
    if (was > 0 && was != period_ns) scale_costs(period_ns, was);   // another block length: a graph costs what it costs per frame
    period_.store(period_ns, std::memory_order_relaxed);
    deadline_.store(start_ + period_ns, std::memory_order_relaxed);   // the next cycle collects what is handed out in this one
    cycle_.fetch_add(1, std::memory_order_release);
    spent_ = booked_ = 0;
    for (int i = 0; i < GW_PLAETZE; ++i) plaetze_[i].booked = 0;
  }

  void end_cycle() noexcept override {
    const int64_t period = period_.load(std::memory_order_relaxed);
    if (period <= 0) return;
    const int64_t o = std::clamp<int64_t>(now() - start_ - spent_, 0, period);
    // What the cycle costs besides the graphs the callback computed: a decaying maximum of what has happened twice. A single
    // slow cycle says nothing about the next one; a second one within the memory of the first (seen_) counts.
    other_ = std::max(std::min(o, seen_), other_ - other_ / 64);
    seen_ = std::max(o, seen_ - seen_ / 64);
  }

  bool waits_for_callback(int platz, int64_t s, int n, int rest) const noexcept override {
    if (!gueltig(platz)) return false;
    const Platz& p = pl(platz);
    const int z = p.zustand.load(std::memory_order_acquire);
    return z != RECHNET && !(z == FERTIG && fits(p, s, n, rest));
  }

  bool reserve(int platz, const CypherBk* bk) noexcept override {
    if (!gueltig(platz)) return false;
    Platz& p = pl(platz);
    unbook(p);
    int64_t cost = 1;
    if (budgeted()) {
      const Platz* m = measured_for(platz, bk);
      cost = m ? m->peak.load(std::memory_order_relaxed) : 0;   // being wrong here costs the whole mix a period
      const int64_t limit = period_.load(std::memory_order_relaxed) * GW_LIMIT_PERCENT / 100;
      if (cost <= 0 || spent_ + booked_ + other_ + cost > limit || now() - start_ + booked_ + cost > limit) return false;
    }
    p.booked = cost;
    booked_ += cost;
    return true;
  }

  int owed(int platz) const noexcept override { return gueltig(platz) ? pl(platz).owed.load(std::memory_order_relaxed) : 0; }

  void forget(const CypherBk* bk) noexcept override {
    for (int i = 0; i < GW_PLAETZE; ++i)
      if (plaetze_[i].cost_bk == bk) {
        plaetze_[i].cost_bk = nullptr;
        plaetze_[i].owed.store(0, std::memory_order_relaxed);
      }
  }

  bool retry(int platz) noexcept override {
    if (!gueltig(platz)) return true;
    Platz& p = pl(platz);
    if (p.over.load(std::memory_order_relaxed) < 2) return true;
    if (cycle_.load(std::memory_order_relaxed) - p.measured.load(std::memory_order_relaxed) < static_cast<uint64_t>(GW_RETRY_BLOCKS)) return false;
    p.cost.store(0, std::memory_order_relaxed);   // unmeasured: a thread takes it next, the callback leaves it alone
    p.peak.store(0, std::memory_order_relaxed);
    p.over.store(1, std::memory_order_relaxed);   // one measurement dearer than a block parks it again
    return true;
  }

  // ---------------------------------------------------------------- Worker
  bool cancel(int platz) noexcept override {
    if (!gueltig(platz)) return false;
    int e = AUFTRAG;
    if (!pl(platz).zustand.compare_exchange_strong(e, FREI, std::memory_order_acq_rel, std::memory_order_relaxed)) return false;
    verworfen_.fetch_add(1, std::memory_order_relaxed);
    cancelled_.fetch_add(1, std::memory_order_relaxed);
    return true;
  }

  void release(int platz) noexcept override {
    if (!gueltig(platz)) return;
    int e = FERTIG;
    pl(platz).zustand.compare_exchange_strong(e, FREI, std::memory_order_acq_rel, std::memory_order_relaxed);
  }

  // Which waiting job thread w starts (graph_factory.h: "Who is served"). Without begin_cycle(): the most owed, own slots first.
  int take_job(int w) noexcept override {
    const uint64_t cycle = cycle_.load(std::memory_order_acquire);
    const bool timed = period_.load(std::memory_order_relaxed) > 0;
    const bool first = !timed || w < 0 || w >= GW_FAEDEN_MAX || taken_[w] != cycle;
    const bool cheapest = timed && (faeden_ == 1 ? (cycle & 1) == 0 : w == 0);
    const int64_t left = timed ? deadline_.load(std::memory_order_relaxed) - now() : 0;
    for (;;) {
      int best = -1, best_owed = 0;
      int64_t best_cost = 0;
      bool best_own = false;
      for (int i = 0; i < GW_PLAETZE; ++i) {
        const Platz& p = plaetze_[i];
        if (p.zustand.load(std::memory_order_acquire) != AUFTRAG) continue;
        int64_t cost = 0;   // unmeasured counts as cheapest: a new graph is heard at once
        if (timed) {
          if (p.issued.load(std::memory_order_relaxed) != cycle) continue;   // due in this cycle: the callback's
          const int over = p.over.load(std::memory_order_relaxed);
          if (over >= 2 && cycle - p.measured.load(std::memory_order_relaxed) < park_blocks(over))
            continue;   // parked: dearer than a block
          cost = p.cost.load(std::memory_order_relaxed);
          if (!first && cost > left) continue;   // it would end after the block and hold this thread into the next one
        }
        const int owed = p.owed.load(std::memory_order_relaxed);
        const bool own = faeden_ > 0 && i % faeden_ == w;
        bool better = best < 0;
        if (!better && cheapest) better = cost != best_cost ? cost < best_cost : owed != best_owed ? owed > best_owed : own && !best_own;
        else if (!better) better = owed != best_owed ? owed > best_owed : cost != best_cost ? cost > best_cost : own && !best_own;
        if (better) {
          best = i;
          best_owed = owed;
          best_cost = cost;
          best_own = own;
        }
      }
      if (best < 0) return -1;
      int e = AUFTRAG;
      if (plaetze_[best].zustand.compare_exchange_strong(e, RECHNET, std::memory_order_acq_rel, std::memory_order_relaxed)) {
        if (w >= 0 && w < GW_FAEDEN_MAX) taken_[w] = cycle;
        return best;
      }
    }
  }

  void finish_job(int platz) noexcept override {
    if (gueltig(platz) && pl(platz).zustand.load(std::memory_order_relaxed) == RECHNET) rechne_platz(pl(platz));
  }

  const float* l(int platz) const noexcept override { return gueltig(platz) ? pl(platz).l + pl(platz).off : nullptr; }
  const float* r(int platz) const noexcept override { return gueltig(platz) ? pl(platz).r + pl(platz).off : nullptr; }

  // ---------------------------------------------------------------- Betrieb
  int faeden() const noexcept override { return synchron_.load(std::memory_order_acquire) ? 0 : faeden_; }

  int prioritaet(int jack_prio) override {
    if (faeden_ == 0 || synchron_.load(std::memory_order_acquire)) return 0;
    if (jack_prio <= 0) {
      std::fprintf(stderr, "Graph-Werk: keine JACK-Priorität bekannt (%d): rechnet synchron im Callback\n", jack_prio);
      const int n = faeden_;
      rueckfall();
      return n;
    }
    sched_param sp{};
    sp.sched_priority = std::max(1, jack_prio - JACK_ABSTAND);
    int fehl = 0;
    for (int w = 0; w < faeden_; ++w) {
      const int r = prio_(static_cast<unsigned long>(t_[w].native_handle()), sp.sched_priority);
      if (r != 0) {
        ++fehl;
        std::fprintf(stderr, "Graph-Werk: Faden %d ohne SCHED_FIFO %d (JACK %d): %s\n", w + 1, sp.sched_priority, jack_prio, std::strerror(r));
      }
    }
    if (fehl > 0) {
      std::fprintf(stderr, "Graph-Werk: %d von %d Fäden ohne SCHED_FIFO: rechnet synchron im Callback\n", fehl, faeden_);
      rueckfall();
    } else {
      std::fprintf(stderr, "Graph-Werk: %d Fäden SCHED_FIFO %d (JACK %d)\n", faeden_, sp.sched_priority, jack_prio);
    }
    return fehl;
  }

  void stoppe() override {
    synchron_.store(true, std::memory_order_seq_cst);   // zuerst: der Callback rechnet ab jetzt selbst; erst dann gehen die Fäden
    if (stop_.exchange(true)) return;
    for (int w = 0; w < faeden_; ++w) sem_post(&sem_[w]);
    for (int w = 0; w < faeden_; ++w)
      if (t_[w].joinable()) t_[w].join();
  }

  GraphZaehler zaehler() const noexcept override {
    GraphZaehler z;
    z.auftraege = auftraege_.load(std::memory_order_relaxed);
    z.gestohlen = gestohlen_.load(std::memory_order_relaxed);
    z.anlauf = anlauf_.load(std::memory_order_relaxed);
    z.verspaetet = verspaetet_.load(std::memory_order_relaxed);
    z.verworfen = verworfen_.load(std::memory_order_relaxed);
    z.haengt = haengt_.load(std::memory_order_relaxed);
    z.panik = panik_.load(std::memory_order_relaxed);
    z.cancelled = cancelled_.load(std::memory_order_relaxed);
    return z;
  }

 private:
  static bool gueltig(int platz) noexcept { return platz >= 0 && platz < GW_PLAETZE; }
  Platz& pl(int platz) noexcept { return plaetze_[platz]; }   // nur nach gueltig()
  const Platz& pl(int platz) const noexcept { return plaetze_[platz]; }

  void rueckfall() { stoppe(); }   // synchron_ zuerst (in stoppe), dann die Fäden

  void wake() noexcept {
    for (int w = 0; w < faeden_; ++w) {   // wartefrei, höchstens ein Wecker steht an
      int v = 0;
      if (sem_getvalue(&sem_[w], &v) == 0 && v > 0) continue;
      sem_post(&sem_[w]);
    }
  }

  int64_t now() const noexcept { return clock_ ? clock_() : clock_ns(CLOCK_MONOTONIC); }
  int64_t thread_time() const noexcept { return clock_ ? clock_() : clock_ns(CLOCK_THREAD_CPUTIME_ID); }

  // The callback decides by cost only once begin_cycle() runs and threads exist that can take what it leaves.
  bool budgeted() const noexcept { return period_.load(std::memory_order_relaxed) > 0 && !synchron_.load(std::memory_order_acquire); }

  // A block without output weighs GW_OWED_MISS, every served block takes an eighth off: a slot that keeps losing goes first.
  static void missed(Platz& p) noexcept {
    p.owed.store(std::min(p.owed.load(std::memory_order_relaxed) + GW_OWED_MISS, 1 << 20), std::memory_order_relaxed);
  }
  static void served(Platz& p) noexcept {
    const int o = p.owed.load(std::memory_order_relaxed);
    p.owed.store(o - (o + 7) / 8, std::memory_order_relaxed);
  }

  // The job holds the block asked for: s to s + n, with rest frames of the cycle behind it.
  static bool fits(const Platz& p, int64_t s, int n, int rest) noexcept { return p.s <= s && p.s + p.n == s + n + rest; }

  void unbook(Platz& p) noexcept {
    booked_ -= p.booked;
    p.booked = 0;
  }

  // The slot that holds a measurement of bk: itself, or its partner (the graph that rings out was measured in the active slot).
  const Platz* measured_for(int platz, const CypherBk* bk) const noexcept {
    if (plaetze_[platz].cost_bk == bk) return &plaetze_[platz];
    const Platz& partner = plaetze_[(platz + PULT_STREAMS) % GW_PLAETZE];
    return partner.cost_bk == bk ? &partner : nullptr;
  }

  // Before bk computes on the slot (which the callback owns): another graph means another cost.
  void adopt(int platz, const CypherBk* bk) noexcept {
    Platz& p = plaetze_[platz];
    if (p.cost_bk == bk) return;
    const Platz* m = measured_for(platz, bk);
    p.cost.store(m ? m->cost.load(std::memory_order_relaxed) : 0, std::memory_order_relaxed);
    p.peak.store(m ? m->peak.load(std::memory_order_relaxed) : 0, std::memory_order_relaxed);
    p.measured.store(m ? m->measured.load(std::memory_order_relaxed) : 0, std::memory_order_relaxed);
    p.over.store(m ? m->over.load(std::memory_order_relaxed) : 0, std::memory_order_relaxed);
    p.owed.store(0, std::memory_order_relaxed);
    p.cost_bk = bk;
  }

  void scale_costs(int64_t period, int64_t was) noexcept {
    for (int i = 0; i < GW_PLAETZE; ++i) {
      Platz& p = plaetze_[i];
      p.cost.store(p.cost.load(std::memory_order_relaxed) * period / was, std::memory_order_relaxed);
      p.peak.store(p.peak.load(std::memory_order_relaxed) * period / was, std::memory_order_relaxed);
    }
    other_ = other_ * period / was;
    seen_ = seen_ * period / was;
  }

  // The estimate after a block that took m: up at once, down by a 1/fall of the distance; an old one is replaced.
  static int64_t follow(int64_t k, int64_t m, int64_t fall, bool old) noexcept { return k <= 0 || m >= k || old ? m : k - (k - m) / fall; }

  // One block of bk into the slot's buffers, its thread time into the cost estimate. The caller owns the slot.
  void compute(Platz& p, CypherBk* bk, int n) noexcept {
    const int64_t t0 = thread_time();
    p.off = 0;
    {
      cypherdj::dsp::DenormalSchutz schutz;   // D11: FTZ/DAZ je Rechnung
      if (rechne_(bk, p.l, p.r, static_cast<size_t>(n)) < 0) panik_.fetch_add(1, std::memory_order_relaxed);
    }
    const int64_t m = std::max<int64_t>(thread_time() - t0, 1);
    const uint64_t cycle = cycle_.load(std::memory_order_relaxed);
    const int64_t period = period_.load(std::memory_order_relaxed);
    // A skipped block says nothing about what the graph costs: the estimate stays, and stays fresh.
    if (slept_ && slept_(bk)) {
      if (p.cost.load(std::memory_order_relaxed) > 0) p.measured.store(cycle, std::memory_order_relaxed);
      return;
    }
    // A part of a cycle says nothing about what a whole block costs.
    if (static_cast<int64_t>(n * 1e9 / RATE) < period && p.cost.load(std::memory_order_relaxed) > 0) return;
    const bool old = cycle - p.measured.load(std::memory_order_relaxed) >= static_cast<uint64_t>(GW_STALE_BLOCKS);
    p.cost.store(follow(p.cost.load(std::memory_order_relaxed), m, GW_COST_FALL, old), std::memory_order_relaxed);
    p.peak.store(follow(p.peak.load(std::memory_order_relaxed), m, GW_PEAK_FALL, old), std::memory_order_relaxed);
    p.measured.store(cycle, std::memory_order_relaxed);
    p.over.store(period > 0 && m > period ? std::min(p.over.load(std::memory_order_relaxed) + 1, OVER_MAX) : 0, std::memory_order_relaxed);
  }

  // Der Platz steht auf RECHNET und gehört dem Aufrufer.
  void rechne_platz(Platz& p) noexcept {
    compute(p, p.bk, p.n);
    p.zustand.store(FERTIG, std::memory_order_release);
  }

  void faden(int w) {
    char nm[16];
    std::snprintf(nm, sizeof nm, "graph-werk-%d", w % 100 + 1);
    pthread_setname_np(pthread_self(), nm);
    while (!stop_.load(std::memory_order_acquire)) {
      while (sem_trywait(&sem_[w]) == 0) {   // Wecker vor dem Suchen leeren: ein Auftrag nach der Suche weckt wieder
      }
      const int p = take_job(w);
      if (p >= 0) finish_job(p);
      else warte(&sem_[w]);
    }
  }

  static void warte(sem_t* s) {
    timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    t.tv_nsec += static_cast<long>(WARTE_MS) * 1000000L;
    while (t.tv_nsec >= 1000000000L) {
      t.tv_nsec -= 1000000000L;
      ++t.tv_sec;
    }
    while (sem_clockwait(s, CLOCK_MONOTONIC, &t) != 0 && errno == EINTR) {
    }
  }

  int faeden_;
  GraphRechne rechne_;
  GraphSlept slept_;
  GraphPrioSetzer prio_;
  int64_t (*clock_)();
  // time budget: period, deadline and cycle are read by the threads, the rest belongs to the callback
  std::atomic<int64_t> period_{0}, deadline_{0};
  std::atomic<uint64_t> cycle_{0};
  int64_t start_ = 0, spent_ = 0, booked_ = 0, other_ = 0, seen_ = 0;
  bool held_ = false;                        // callback only: hold_jobs()
  uint64_t taken_[GW_FAEDEN_MAX] = {};       // per worker, its own: the cycle of its last job
  std::unique_ptr<Platz[]> plaetze_;
  std::atomic<bool> synchron_{false};   // der Konstruktor setzt es nach faeden_
  std::atomic<bool> stop_{false};
  sem_t sem_[GW_FAEDEN_MAX];
  std::thread t_[GW_FAEDEN_MAX];
  std::atomic<uint64_t> auftraege_{0}, gestohlen_{0}, anlauf_{0}, verspaetet_{0}, verworfen_{0}, haengt_{0}, panik_{0}, cancelled_{0};
};

}  // namespace

std::unique_ptr<GraphWerk> graph_werk_neu(const GraphWerkOptionen& o) { return std::make_unique<WerkImpl>(o); }

}  // namespace cdj

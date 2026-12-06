// Mehrkern slice 3.1: the sticky plan of the track phase (arr_track_phase.h).
#include "cypherdj/arr_track_phase.h"

#include <time.h>

#include "cypherdj/arrangement.h"

namespace cdj {

void ArrSpurPlan::baue(const ArrSenke* const* senken, int bahnen, const bool* rest) noexcept {
  if (bahnen < 1) bahnen = 1;
  if (bahnen > BAHNEN) bahnen = BAHNEN;
  const bool behalten = gebaut_ && bahnen == bahnen_;   // the old lanes only mean something for the same lane count
  int8_t alt[ARR_SPUREN];
  for (int i = 0; i < ARR_SPUREN; ++i) alt[i] = behalten ? bahn_von_[i] : static_cast<int8_t>(-1);
  bahnen_ = bahnen;
  gebaut_ = true;
  for (int b = 0; b < BAHNEN; ++b) n_[b] = 0;
  n_rest_ = 0;
#ifdef CYPHERDJ_MUTATION_SPUR_PLAN_LAESST_SPUR_AUS
  bool ausgelassen = false;   // error case: the first track that could run on a lane is left out of every list
#endif
  for (int i = 0; i < ARR_SPUREN; ++i) {
    bahn_von_[i] = -1;
    const ArrSenke* s = senken[i];
    if (rest && rest[i]) {   // a track the caller must run itself (a fade in this block), also one without a sink now
      rest_[n_rest_++] = i;
      continue;
    }
    if (!s) continue;
    if (!s->parallel_faehig(i)) {
      rest_[n_rest_++] = i;
      continue;
    }
#ifdef CYPHERDJ_MUTATION_SPUR_PLAN_LAESST_SPUR_AUS
    if (!ausgelassen) {
      ausgelassen = true;
      continue;
    }
#endif
    int b = alt[i];
    if (b < 0 || b >= bahnen) {
      b = 0;
      for (int k = 1; k < bahnen; ++k)
        if (n_[k] < n_[b]) b = k;
    }
    liste_[b][n_[b]++] = i;
    bahn_von_[i] = static_cast<int8_t>(b);
  }
}

namespace {

// Seam spin: bounded by a wall-clock cap so a failing test ends red instead of hanging. Only ever reached with a SpurHaken attached.
std::atomic<bool> g_haken_aufgegeben{false};   // set once a wait hit the cap: every later seam wait returns at once, so a red test ends fast

template <class F>
void haken_warten(F&& bedingung) {
  timespec t0;
  clock_gettime(CLOCK_MONOTONIC, &t0);
  while (!bedingung()) {
    if (g_haken_aufgegeben.load(std::memory_order_relaxed)) return;
    cpu_pause();
    timespec t1;
    clock_gettime(CLOCK_MONOTONIC, &t1);
    if ((t1.tv_sec - t0.tv_sec) * 1000000000LL + (t1.tv_nsec - t0.tv_nsec) > 3000000000LL) {
      g_haken_aufgegeben.store(true, std::memory_order_relaxed);
      return;
    }
  }
}

}  // namespace

void ArrSpurLauf::job(void* ctx, int lane) {
  ArrSpurLauf* self = static_cast<ArrSpurLauf*>(ctx);
  if (SpurHaken* h = self->haken_)
    if (h->halte_vor_claim_bahn.load() == lane) {
      h->drin.fetch_add(1);   // counts as held: the first unit of the caller can wait for it (a test must not race the worker's wake-up)
      haken_warten([&] { return h->frei.load(); });
    }
  self->bahn_laufen(lane);
}

// One lane: its own list from the front, then the other lists from the end. Every unit is claimed with one CAS; a unit seen as claimed is skipped, so
// after one full pass nothing is free (a unit never goes back to free).
// The abort flag is read before every claim: a worker the caller left behind at the hard limit returns after the unit it holds (decision 3).
void ArrSpurLauf::bahn_laufen(int lane) {
  const ArrSpurPlan& p = *plan_;
  const uint32_t ph = phase_.load(std::memory_order_acquire);
  // No mutation: when the caller sets the flag every unit of the phase is claimed already (the caller drains every list before its join), so the flag and the
  // phase in the claim word are a second line no test can tell from the first.
  auto weiter = [&] { return !abbruch_.load(std::memory_order_acquire); };
  for (int k = 0; k < p.n(lane) && weiter(); ++k)
    if (nimm(p.spur(lane, k), lane, ph)) einheit(lane, p.spur(lane, k), ph);
  if (SpurHaken* h = haken_)   // seam: a worker steals only after every worker the test counts on computed a unit of its own list and the held unit is held (else a fast one empties the lists of the slow ones)
    if (lane >= 1) haken_warten([&] { return h->worker_fertig.load() >= h->warte_worker.load() && h->drin.load() >= h->warte_drin.load(); });
  for (int off = 1; off < p.bahnen(); ++off) {
    const int b = (lane + off) % p.bahnen();
    for (int k = p.n(b) - 1; k >= 0 && weiter(); --k)
      if (nimm(p.spur(b, k), lane, ph)) einheit(lane, p.spur(b, k), ph);
  }
}

void ArrSpurLauf::einheit(int lane, int spur, uint32_t ph) {
  SpurHaken* h = haken_;
  if (h) {
    if (h->vor) h->vor(lane);
    if (lane == 0 && !erste_[0].exchange(true)) {   // the first unit of the caller waits until the test's workers are in place
      haken_warten([&] { return h->drin.load() >= h->warte_drin.load() && h->worker_fertig.load() >= h->warte_worker.load(); });
    }
    if (lane == h->halte_bahn.load() && !gehalten_.exchange(true)) {
      h->drin.fetch_add(1);
      haken_warten([&] { return h->frei.load(); });
    }
  }
  const int64_t t0 = einheit_zeit();
  f_(ctx_, spur, arbeit_[lane]);
  {   // cost estimate of the track: peak hold with slow decay, in thread CPU time. One writer at a time (the CAS claim gives the unit to exactly one thread per block).
    int64_t d = einheit_zeit() - t0;
    if (d < 0) d = 0;
    const int64_t alt = kosten_ns_[spur].load(std::memory_order_relaxed);
    const int64_t abkling = alt - alt / KOSTEN_ABKLING;
    kosten_ns_[spur].store(d > abkling ? d : abkling, std::memory_order_relaxed);
  }
  if (fest_) {   // decision 2: the result goes into the track bus only while the unit is still claimed by this lane in this phase
    eingelesen(spur);   // a read f left open (it cannot: the Arrangement closes it before its sink call) ends here
    uint32_t erw = wort(ph, lane, Z_GENOMMEN);
#ifdef CYPHERDJ_MUTATION_SPUR_SCHREIBT_VERWORFENE
    zustand_[spur].store(wort(ph, lane, Z_SCHREIBT), std::memory_order_release);   // error case: a dropped unit still writes the track bus the caller already filled with the fade
    const bool meins = true;
#else
    const bool meins = zustand_[spur].compare_exchange_strong(erw, wort(ph, lane, Z_SCHREIBT), std::memory_order_acq_rel);
#endif
    if (meins) {
      fest_(ctx_, spur, arbeit_[lane]);
      zustand_[spur].store(wort(ph, lane, Z_FERTIG), std::memory_order_release);
    } else {
      verworfen_.fetch_add(1, std::memory_order_relaxed);
    }
  } else {
    zustand_[spur].store(wort(ph, lane, Z_FERTIG), std::memory_order_release);
  }
  lane_n_[lane].n.fetch_add(1, std::memory_order_relaxed);
  if (h) {
    if (h->nach) h->nach(lane);
    if (lane >= 1 && !fertig0_[lane].exchange(true)) h->worker_fertig.fetch_add(1);
  }
}

namespace {
int64_t echt_ns() {
  timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return static_cast<int64_t>(t.tv_sec) * 1000000000LL + t.tv_nsec;
}
constexpr int64_t START_PLAUSIBEL_NS = 1000000000LL;   // a cycle stamp more than a second away (either way) is from another clock: unknown
}  // namespace

void ArrSpurLauf::setze_haken(SpurHaken* h) {
  haken_ = h;
  g_haken_aufgegeben.store(false, std::memory_order_relaxed);
}

int64_t ArrSpurLauf::einheit_zeit() const {
#ifdef CYPHERDJ_MUTATION_SPUR_KOSTEN_WANDZEIT
  return jetzt();   // error case: the unit is measured on the wall clock, a worker preempted inside it raises its own allowance
#endif
  if (SpurHaken* h = haken_) {
    const int64_t v = h->einheit_uhr_ns.load(std::memory_order_relaxed);
    if (v != 0) return v;
    const int64_t w = h->uhr_ns.load(std::memory_order_relaxed);
    if (w != 0) return w;
  }
  if (test_.jetzt_ns != 0) return test_.jetzt_ns;
  timespec t;
  clock_gettime(CLOCK_THREAD_CPUTIME_ID, &t);
  return static_cast<int64_t>(t.tv_sec) * 1000000000LL + t.tv_nsec;
}

int64_t ArrSpurLauf::jetzt() const {
  if (haken_) {
    const int64_t v = haken_->uhr_ns.load(std::memory_order_relaxed);
    if (v != 0) return v;
  }
  return test_.jetzt_ns != 0 ? test_.jetzt_ns : echt_ns();
}

bool ArrSpurLauf::spaet_dran(int64_t start_ns, int m) {
  if (start_ns == 0) return false;
  const int64_t d = jetzt() - start_ns;
  if (d <= -START_PLAUSIBEL_NS || d >= START_PLAUSIBEL_NS) return false;
  if (d < 0) return false;   // the sub-block starts ahead of its nominal start (a later sub-block of a split cycle): on time
  if (d * 100 < periode_ns(m) * SPAET_START_PROZENT) return false;
  ++z.seriell_spaet;
  return true;
}

int64_t ArrSpurLauf::grenze_echt(int64_t start_ns, int m, int64_t echt0) const {
  int64_t start_echt = echt0;
  if (start_ns != 0) {
    const int64_t d = jetzt() - start_ns;
    if (d > -START_PLAUSIBEL_NS && d < START_PLAUSIBEL_NS) start_echt = echt0 - d;   // d < 0: the nominal start is still ahead
  }
#ifdef CYPHERDJ_MUTATION_SPUR_GRENZE_AB_LAUF
  start_echt = echt0;   // error case: the limit is measured from the entry into laufen(), not from the start of the cycle
#endif
  return start_echt + (test_.grenze_ns != 0 ? test_.grenze_ns : periode_ns(m) * GRENZE_PROZENT / 100);
}

void ArrSpurLauf::seriell_gemessen(int64_t dauer_ns, int m) {
  const int64_t d = test_.seriell_ns > 0 ? test_.seriell_ns : dauer_ns;
#ifndef CYPHERDJ_MUTATION_SPUR_SERIELL_NIE_TEUER   // error case: the serial fallback is never measured as too slow (test_arr_spur_pool case 33 a must go red)
  if (d > periode_ns(m) * GRENZE_PROZENT / 100) {
    seriell_teuer_ = true;
    ++z.seriell_teuer;
  }
#else
  (void)d;
#endif
}

bool ArrSpurLauf::konto_pruefen(HallPool& pool, [[maybe_unused]] int modus) {
  if (pool.an(HallPool::SPUR)) {
    auto_aus_gesehen_ = false;
#ifndef CYPHERDJ_MUTATION_SPUR_NEU_OHNE_GESUND
    if (auto_aus_n_ > 0 && ++auto_gesund_ >= AUTO_GESUND_BLOECKE) {   // a long healthy run: the next stall starts the back-off at the first wait again
      auto_aus_n_ = 0;
      auto_gesund_ = 0;
    }
#endif
    return true;
  }
  auto_gesund_ = 0;
#ifdef CYPHERDJ_MUTATION_SPUR_NEU_NUR_AUTO
  if (modus != 2) return false;   // error case: only mode auto retries, the studio's mode an stays off for good
#endif
  if (!auto_aus_gesehen_) {   // the first block that finds the account off: this is one switch-off
    auto_aus_gesehen_ = true;
    if (auto_aus_n_ < 1000) ++auto_aus_n_;
    auto_blocks_ = 0;
  }
  // The serial phase since the switch-off was over the pool's own hard limit: serial is not the safer side, every block of the back-off would be late.
  // Switch on again at once (the back-off count stays: a stall that is real and cheap to compute serially still waits as before).
  if (seriell_teuer_) {
    if (!pool.wieder_an(HallPool::SPUR)) return false;   // a worker still holds a job: the next block tries again, the flag stays
    seriell_teuer_ = false;
    auto_aus_gesehen_ = false;
    ++z.auto_neu;
    ++z.neu_teuer;
    return true;
  }
#ifdef CYPHERDJ_MUTATION_SPUR_NEU_OHNE_STAFFEL
  const int warte = AUTO_WARTE_BLOECKE;   // error case: the wait never grows
#else
  const int warte = neu_wartezeit(auto_aus_n_);
#endif
  if (auto_blocks_ < warte) ++auto_blocks_;   // saturates: no overflow however long the account stays off
  if (auto_blocks_ < warte) return false;
  if (!pool.wieder_an(HallPool::SPUR)) return false;   // a worker still holds a job: try again with the next block
  auto_aus_gesehen_ = false;
  ++z.auto_neu;
  return true;
}

void ArrSpurLauf::laufen(const ArrSpurPlan& plan, HallPool& pool, ArrArbeit* arbeit, Einheit f, void* ctx, Rest rest, void* rest_ctx, uint32_t mxcsr, int64_t start_ns, int m,
                         Einheit fest, bool abkoppeln) {
  // the join of the last phase is complete (or its late units were dropped), so no unit may still be claimed; then every planned unit is free again in the new phase
  for (int i = 0; i < ARR_SPUREN; ++i)
    if (haelt(zustand_[i].load(std::memory_order_relaxed))) ++z.unfertig;
  const uint32_t ph = (phase_.load(std::memory_order_relaxed) + 1) & PHASE_MASKE;
  phase_.store(ph, std::memory_order_relaxed);   // published to the workers by schicke (seq_cst)
  abbruch_.store(false, std::memory_order_relaxed);
  for (int b = 0; b < plan.bahnen(); ++b)
    for (int k = 0; k < plan.n(b); ++k) zustand_[plan.spur(b, k)].store(wort(ph, 0, Z_FREI), std::memory_order_relaxed);
  n_weg_ = 0;
  abgek_bits_ = 0;
  plan_ = &plan;
  arbeit_ = arbeit;
  f_ = f;
  fest_ = fest;
  ctx_ = ctx;
  for (int b = 0; b < BAHNEN; ++b) {
    erste_[b].store(false, std::memory_order_relaxed);
    fertig0_[b].store(false, std::memory_order_relaxed);
  }
  gehalten_.store(false, std::memory_order_relaxed);
  if (SpurHaken* h = haken_) {
    h->drin.store(0, std::memory_order_relaxed);
    h->worker_fertig.store(0, std::memory_order_relaxed);
  }
#ifdef CYPHERDJ_MUTATION_SPUR_OHNE_MXCSR
  mxcsr = 0;   // error case: the workers keep their own FTZ|DAZ state, a subnormal result of the caller's path becomes 0
#endif
  // The hard wait limit on the real clock: start of the cycle (translated when a test moved the scheduler's clock) plus 75 percent of the period of m samples,
  // or, when the start is unknown, from now. The override is nanoseconds after that start.
  const int64_t echt0 = echt_ns();
  const int64_t grenze_ns = grenze_echt(start_ns, m, echt0);
#ifdef CYPHERDJ_MUTATION_SPUR_WARTE_AB_LAUF
  const int64_t t_eintritt = jetzt();   // error case: the join wait is measured from the entry, so the caller's own work counts as waiting
#endif
  const int n_w = (plan.bahnen() - 1 < pool.faeden()) ? plan.bahnen() - 1 : pool.faeden();
  bool gesandt[HallPool::MAX_W] = {};
  for (int w = 0; w < n_w; ++w) {
#ifdef CYPHERDJ_MUTATION_SPUR_ALLE_BAHN_1
    const int lane = 1;   // error case: every worker uses lane 1 (the probe bug)
#else
    const int lane = w + 1;
#endif
    gesandt[w] = pool.schicke(w, &ArrSpurLauf::job, this, lane, HallPool::SPUR, mxcsr);
  }
  const uint64_t n0 = lane_n_[0].n;
  // Card t_7458afe1: the serial remainder first, it overlaps with the workers; no worker can take it, while they can steal the caller's list. In a swap block the
  // remainder holds the fades of the tracks that left: started last it came on top of the caller's share of the lane units.
  rest(rest_ctx);
  bahn_laufen(0);   // the caller's own list, then whatever the workers have not claimed
  z.einheiten_caller += lane_n_[0].n - n0;
  // The join. A job that never started is taken back (nothing waits for an unstarted job); it counts late only when the worker missed its deadline. A job that
  // started is waited for, never abandoned: it holds a unit or is about to claim one. The wait after the caller ran dry is the stall signal below the hard limit.
  bool gestartet = false, gewartet = false;
  int64_t t_warte = 0;
  int64_t erlaubt_ns = 0;   // snapshot at the start of the wait: the usual duration of the longest unit a worker still holds
  for (int w = 0; w < n_w; ++w) {
    if (!gesandt[w]) continue;
    const bool lief_noch = !pool.fertig(w);
    if (lief_noch && pool.hole_zurueck(w, pool.frist_um(w))) continue;
    gestartet = true;
    if (lief_noch && !gewartet) {
      gewartet = true;
      t_warte = jetzt();                                  // read first: a test moves its clock when it sees am_join
#ifdef CYPHERDJ_MUTATION_SPUR_WARTE_AB_LAUF
      t_warte = t_eintritt;
#endif
      // Every free unit is claimed by now and each worker holds at most one, so the longest usual duration among the claimed (not done) units is the expected
      // upper bound of this wait: a worker that was in the middle of such a unit when the caller ran dry is work stealing at its normal pace, not a stall.
      for (int b = 0; b < plan.bahnen(); ++b)
        for (int k = 0; k < plan.n(b); ++k) {
          const int sp = plan.spur(b, k);
          if (!haelt(zustand_[sp].load(std::memory_order_acquire))) continue;
          const int64_t c = kosten_ns_[sp].load(std::memory_order_relaxed);
          if (c > erlaubt_ns) erlaubt_ns = c;
        }
#ifdef CYPHERDJ_MUTATION_SPUR_WARTE_OHNE_KOSTEN
      erlaubt_ns = 0;   // error case: the rule ignores the estimate, a unit of 1 ms on a worker counts as a stall
#endif
      if (haken_) haken_->am_join.fetch_add(1);
    }
#ifndef CYPHERDJ_MUTATION_SPUR_OHNE_JOIN   // error case: the caller does not wait for a started job and returns while a worker still computes
#ifdef CYPHERDJ_MUTATION_SPUR_WARTET_UNBEGRENZT
    pool.warte(w, grenze_ns);   // error case: the old join, a job running at the hard limit is waited for until it is done (the stall of 2026-12-06)
#else
    // decision 1: at the hard limit the caller stops waiting. The old join, no limit: without a commit function (the units write the bus themselves) and when the
    // caller forbids the drop (abkoppeln false: a freeze, tap or export run, review M1)
    const bool bis_grenze = fest_ && abkoppeln;
    if (bis_grenze ? !pool.warte_bis(w, grenze_ns) : !pool.warte(w, grenze_ns)) {
      if (bis_grenze && pool.abgekoppelt(w)) {
        abgek_bits_ |= 1u << w;
        abbruch_.store(true, std::memory_order_release);   // the late worker claims nothing more
      }
    }
#endif
#endif
  }
  if (abgek_bits_ != 0) {
    for (int w = 0; w < n_w; ++w)
      if (abgek_bits_ & (1u << w)) ++z.abgekoppelt;
    // Every free unit was claimed by the caller or a worker before the join, and every worker that is not decoupled is done: a unit still claimed belongs to a
    // decoupled worker. It is dropped (1 -> 3); a unit that is writing its bus (4) is waited for, that is one copy of the block.
    for (int b = 0; b < plan.bahnen(); ++b)
      for (int k = 0; k < plan.n(b); ++k) {
        const int sp = plan.spur(b, k);
        for (;;) {
          uint32_t v = zustand_[sp].load(std::memory_order_acquire);
          const uint32_t st = st_von(v);
          if (st == Z_SCHREIBT || st == Z_LIEST) {   // no limit, but one copy of the block only (see the class comment)
            cpu_pause();
            continue;
          }
          if (st != Z_GENOMMEN) break;
          if (!zustand_[sp].compare_exchange_strong(v, (v & ~7u) | Z_WEG, std::memory_order_acq_rel)) continue;
          weg_spur_[n_weg_] = sp;
          weg_worker_[n_weg_] = lane_von(v) - 1;
          ++n_weg_;
          ++z.ausgesetzt;
          break;
        }
      }
  }
  if (gestartet) ++z.blocks_parallel;
  if (gewartet) {
    const int64_t wartezeit = jetzt() - t_warte;
    if (wartezeit > z.warte_max_ns) z.warte_max_ns = wartezeit;
    // late = longer than the base threshold plus the allowance for the units the workers still held (estimate plus a quarter); no estimate: the base threshold alone
    if (wartezeit > (test_.warte_spaet_ns != 0 ? test_.warte_spaet_ns : WARTE_SPAET_NS) + erlaubt_ns + erlaubt_ns / 4) {
      ++z.warte_spaet;
      pool.spaet_melden(HallPool::SPUR);   // one late event of the track account: five in 64 blocks switch the track phases off
    }
  }
}

}  // namespace cdj

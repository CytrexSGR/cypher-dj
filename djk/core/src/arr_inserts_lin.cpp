// The linear-phase EQ engines of the insert pool and their design thread, see arr_inserts_lin.h.
#include "cypherdj/arr_inserts_lin.h"

#include <sys/resource.h>

#include <chrono>
#include <cmath>
#include <cstring>
#include <stdexcept>

#include "cypherdj/arr_inserts.h"   // the row indices of an eq stage (INS_P_EQ_*)

namespace cdj {

static_assert(ARR_LIN_WERTE == INS_EQ_STATISCH - 1, "the design reads the static rows 1..58 of an eq stage");

ArrLinPool::ArrLinPool() {
  if (EqLin::latenz() != EQ_LIN_LATENZ) throw std::runtime_error("linear EQ: the engine reports another latency than EQ_LIN_LATENZ");
  for (auto& m : m_) {
    m = std::make_unique<Motor>();
    m->d = std::make_unique<EqLinEntwurf>(m->f);
  }
  faden_ = std::thread([this] { lauf(); });
}

ArrLinPool::~ArrLinPool() {
  halt_.store(true, std::memory_order_release);
  if (faden_.joinable()) faden_.join();
}

void ArrLinPool::ring_leere(int i) {
  std::memset(m_[i]->ring_l, 0, sizeof m_[i]->ring_l);
  std::memset(m_[i]->ring_r, 0, sizeof m_[i]->ring_r);
}

void ArrLinPool::beginnen(int i) {
  m_[i]->f.neu_beginnen();
  ring_leere(i);
}

void ArrLinPool::veroeffentliche(int i, const float* werte) {
  Motor& m = *m_[i];
  const uint32_t s = m.seq.load(std::memory_order_relaxed);
  m.seq.store(s + 1, std::memory_order_relaxed);   // odd: a write is running
  std::atomic_thread_fence(std::memory_order_release);
  for (int k = 0; k < ARR_LIN_WERTE; ++k) {
    uint32_t u;
    std::memcpy(&u, werte + k, sizeof u);
    m.w[k].store(u, std::memory_order_relaxed);
  }
  m.seq.store(s + 2, std::memory_order_release);
  if (!synchron()) return;
  // offline: design here, on this thread; a design the thread has just begun is waited out and the newest values go in after it
  for (int n = 0; n < 100000 && m.gesehen.load(std::memory_order_acquire) != s + 2; ++n) {
    if (!entwerfe(i)) std::this_thread::yield();
  }
}

bool ArrLinPool::entwerfe(int i) {
  Motor& m = *m_[i];
  if (m.beschaeftigt.exchange(true, std::memory_order_acquire)) return false;
  bool getan = false;
  uint32_t buf[ARR_LIN_WERTE];
  uint32_t s1 = 0;
  bool ok = false;
  for (int versuch = 0; versuch < 16 && !ok; ++versuch) {   // the seqlock read: a write in flight (odd, or changed meanwhile) is retried
    s1 = m.seq.load(std::memory_order_acquire);
    if (s1 == 0 || s1 == m.gesehen.load(std::memory_order_relaxed)) break;   // nothing new
    if ((s1 & 1u) != 0) continue;                                            // a write is in flight
    for (int k = 0; k < ARR_LIN_WERTE; ++k) buf[k] = m.w[k].load(std::memory_order_relaxed);
    std::atomic_thread_fence(std::memory_order_acquire);
    ok = m.seq.load(std::memory_order_relaxed) == s1;
  }
  if (ok) {
    float e[ARR_LIN_WERTE];
    std::memcpy(e, buf, sizeof e);   // e[k] is row k + 1
    CypherEqBand b[8];
    for (int k = 0; k < 8; ++k) {
      const int o = INS_P_EQ_B0 + k * INS_EQ_BAND_PARAM - 1;
      b[k] = CypherEqBand{static_cast<double>(e[o + INS_P_EQ_B_FREQ]), static_cast<double>(e[o + INS_P_EQ_B_GAIN]), static_cast<double>(e[o + INS_P_EQ_B_Q]),
                          static_cast<uint8_t>(e[o + INS_P_EQ_B_AN] >= 0.5f ? 1 : 0), static_cast<uint8_t>(std::lround(e[o + INS_P_EQ_B_TYP])),
                          static_cast<uint8_t>(std::lround(e[o + INS_P_EQ_B_STEIL])), static_cast<uint8_t>(std::lround(e[o + INS_P_EQ_B_PLATZ]))};
    }
    if (m.d->entwerfen(b, 8, e[INS_P_EQ_PROPQ - 1] >= 0.5f, static_cast<double>(e[INS_P_EQ_OUT - 1]))) entwuerfe_.fetch_add(1, std::memory_order_relaxed);
    m.gesehen.store(s1, std::memory_order_release);
    getan = true;
  }
  m.beschaeftigt.store(false, std::memory_order_release);
  return getan;
}

void ArrLinPool::lauf() {
  setpriority(PRIO_PROCESS, 0, 10);   // on Linux this is the calling thread: the design never competes with the callback for the cores it runs on
  while (!halt_.load(std::memory_order_acquire)) {
    bool arbeit = false;
    if (!synchron())
      for (int i = 0; i < ARR_LIN_MOTOREN; ++i)
        if (offen(i)) arbeit = entwerfe(i) || arbeit;
    std::this_thread::sleep_for(std::chrono::milliseconds(arbeit ? 1 : 5));
  }
}

}  // namespace cdj

// Linear-phase EQ stages of the insert pool (strand 13 slice 5, plan D11): ARR_LIN_MOTOREN engines (eq_lin.h) that the EQ slots of the arrangement take and give back at a swap
// (ArrInserts::tausche), each with a dry ring of its own (EQ_LIN_LATENZ samples, L and R) and a mailbox for the band values.
//
// Real-time rule: the callback never waits for a design. When the rows of a stage change, ArrInserts::setze_lin() hands the band values to veroeffentliche(), which only writes
// the mailbox (a seqlock: one writer, the callback; atomic words, no lock, no allocation). ONE design thread (SCHED_OTHER, nice 10, started with the pool) polls the mailboxes, builds
// the kernel (cypher_eq_lin_entwerfen: allocates, a few ms) and publishes it to the engine, which takes it at its next 256-sample boundary and crosses over to it in 256 samples (Rust side).
// Until the first kernel arrives an engine is a pure delay, so the latency never changes and a new stage is audible only when its design is there.
//
// Offline (the export render, tests): setze_synchron(true) makes veroeffentliche() design on the calling thread and return when the kernel is published, so an export does not depend on
// thread timing (bit-exact repeats). Never set live: it allocates and waits.
#pragma once

#include <atomic>
#include <cstdint>
#include <memory>
#include <thread>

#include "cypherdj/eq_lin.h"

namespace cdj {

constexpr int ARR_LIN_MOTOREN = 16;           // linear stages at once (plan D11); the loader refuses more (zu_viele_linear)
constexpr int ARR_LIN_WERTE = 58;             // the values of one stage the design reads: rows 1..58 of an eq stage (out, propq, b1..b8), the dynamic rows and the key are ignored
constexpr int ARR_LIN_RING = EQ_LIN_LATENZ;   // the dry ring of a stage holds exactly its latency

class ArrLinPool {
 public:
  ArrLinPool();                                // builds the engines (allocates) and starts the design thread
  ~ArrLinPool();
  ArrLinPool(const ArrLinPool&) = delete;
  ArrLinPool& operator=(const ArrLinPool&) = delete;

  void setze_synchron(bool ja) { synchron_.store(ja, std::memory_order_relaxed); }
  bool synchron() const { return synchron_.load(std::memory_order_relaxed); }

  // ---- engine i (0..ARR_LIN_MOTOREN - 1); callback or serial swap, no allocation, no wait
  void beginnen(int i);                        // a new owner: state to zero, a pure delay in force, the dry ring cleared
  void leeren(int i) { m_[i]->f.leeren(); }    // state to zero (NaN guard, a stage that rests)
  void block(int i, float* l, float* r, int n) { m_[i]->f.block(l, r, n); }
  float* ring_l(int i) { return m_[i]->ring_l; }
  float* ring_r(int i) { return m_[i]->ring_r; }
  void ring_leere(int i);
  // The band values of the stage changed: rows 1..ARR_LIN_WERTE of the eq stage (the order of the contract). Callback only (one writer per engine). Asynchronous: writes the mailbox.
  // Synchronous: designs and publishes before it returns.
  void veroeffentliche(int i, const float* werte);

  // ---- readings (test seams)
  uint64_t entwuerfe() const { return entwuerfe_.load(std::memory_order_relaxed); }   // designs published since the pool was built
  bool kern_bereit(int i) const { return m_[i]->f.kern_bereit(); }                   // a designed kernel waits for the callback
  bool offen(int i) const { return m_[i]->seq.load(std::memory_order_relaxed) != m_[i]->gesehen.load(std::memory_order_relaxed); }   // a mailbox value waits for the design

 private:
  struct Motor {
    EqLin f;
    std::unique_ptr<EqLinEntwurf> d;
    std::atomic<uint32_t> seq{0};                          // even: stable; the first publication makes it 2
    std::atomic<uint32_t> w[ARR_LIN_WERTE];                // the float values as bit patterns
    std::atomic<uint32_t> gesehen{0};                      // the seq the last design read
    std::atomic<bool> beschaeftigt{false};                 // a design runs on this engine (one thread per design handle)
    float ring_l[ARR_LIN_RING] = {};
    float ring_r[ARR_LIN_RING] = {};
    Motor() { for (auto& x : w) x.store(0, std::memory_order_relaxed); }
  };
  bool entwerfe(int i);                        // designs what the mailbox holds if it is new; false when busy or nothing to do
  void lauf();                                 // the design thread
  std::unique_ptr<Motor> m_[ARR_LIN_MOTOREN];
  std::atomic<bool> synchron_{false};
  std::atomic<bool> halt_{false};
  std::atomic<uint64_t> entwuerfe_{0};
  std::thread faden_;
};

}  // namespace cdj

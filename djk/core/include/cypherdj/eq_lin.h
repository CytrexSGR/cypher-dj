// Linear-phase EQ engine (Rust eq_dsp::linear over reverb_ffi, see cypher_eq_ffi.h): RAII wrappers for the real-time side (EqLin) and the design side (EqLinEntwurf).
// EqLin::block runs in the audio callback (no allocation, no lock); EqLinEntwurf::entwerfen allocates and takes milliseconds, so only a design thread (or an offline render) calls it.
// The latency is the same for every stage, whatever the bands: EQ_LIN_LATENZ samples (kernel centre plus block buffering).
#pragma once
#include <stdexcept>
#include <cypherdj/dsp/denormal.h>
#include "cypherdj/cypher_eq_ffi.h"

namespace cdj {

constexpr int EQ_LIN_LATENZ = 2048;   // = cypher_eq_lin_latenz(); the pool constructor checks it against the engine

class EqLin {
 public:
  EqLin() : h_(cypher_eq_lin_neu()) {
    if (!h_) throw std::runtime_error("Cypher EQ linear: Anlegen gescheitert");
  }
  ~EqLin() { cypher_eq_lin_frei(h_); }
  EqLin(const EqLin&) = delete;
  EqLin& operator=(const EqLin&) = delete;
  void block(float* l, float* r, int n) {
    cypherdj::dsp::DenormalSchutz schutz;
    cypher_eq_lin_block(h_, l, r, static_cast<size_t>(n));
  }
  void leeren() { cypher_eq_lin_leeren(h_); }                // state to zero, kernels kept
  void neu_beginnen() { cypher_eq_lin_neu_beginnen(h_); }    // a new owner: state to zero, a pure delay in force, a waiting kernel dropped
  bool kern_bereit() const { return cypher_eq_lin_kern_bereit(h_) != 0; }
  static int latenz() { return static_cast<int>(cypher_eq_lin_latenz()); }
  const CypherEqLin* roh() const { return h_; }
 private:
  CypherEqLin* h_;
};

// The design side of one stage (one per stage; stays valid when the stage object is gone). Not real-time.
class EqLinEntwurf {
 public:
  explicit EqLinEntwurf(const EqLin& f, double fs = 48000.0) : d_(cypher_eq_lin_entwurf_neu(f.roh(), fs)) {
    if (!d_) throw std::runtime_error("Cypher EQ linear: Entwurf anlegen gescheitert");
  }
  ~EqLinEntwurf() { cypher_eq_lin_entwurf_frei(d_); }
  EqLinEntwurf(const EqLinEntwurf&) = delete;
  EqLinEntwurf& operator=(const EqLinEntwurf&) = delete;
  bool entwerfen(const CypherEqBand* b, int n, bool prop_q, double ausgang_db) { return cypher_eq_lin_entwerfen(d_, b, static_cast<uint32_t>(n), prop_q ? 1 : 0, ausgang_db) != 0; }
 private:
  CypherEqLinEntwurf* d_;
};

}  // namespace cdj

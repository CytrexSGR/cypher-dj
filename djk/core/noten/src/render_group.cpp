// Pitch-only render of the engine `teilton-2`: a port of the pitch edit of m21_k_teilton.py as BERICHT_teilton2.md section 8, B states it
// (steps 6 to 13, without the time edit): edit groups, shift per sample with raised cosine ramps, the oscillator bank of the moved partials
// and y = x - h + h'. The envelope and phase readings are in hull.cpp and phase.cpp. What differs from the numpy prototype, and why:
//  - the fundamental phase and the partials are per channel (A5 analyses against the partial 1 of each channel, as the prototype does);
//  - the window of the analysis, the outside of the file and the frames are as in teiltoene.cpp (samples outside the source are zero);
//  - the oscillator bank is a float kernel on 8 lanes like harmonisch (target_clones), the sine and cosine come from double;
//  - the estimate of the envelope mixing reads the refined analysis (the port has no analysis without the f0 refinement).
#pragma GCC diagnostic ignored "-Wpsabi"
#include "render_intern.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <memory>

namespace cdj::noten::render_intern {
namespace {


/// Adds the vibrato and drift shift of every note of the group with a form target to `st` (over [r0, r1)): the extra shift read at the
/// old position tau (`tau(i)` for the index i of the region), shaped by the edge ramps of `rampen` with unit delta.
template <class Tau>
void formDazu(const Gruppe& g, int w, Tau tau, std::vector<double>& st) {
  for (size_t idx = 0; idx < g.it.size(); ++idx) {
    if (!g.it[idx].form) continue;
    Gruppe eins = g;
    for (size_t j = 0; j < eins.it.size(); ++j) eins.it[j].st = j == idx ? 1.0 : 0.0;
    const std::vector<double> gew = rampen(eins, w);
    const Eintrag& it = g.it[idx];
    for (size_t i = 0; i < st.size(); ++i) if (gew[i] != 0.0) st[i] += gew[i] * it.formBei(tau(i));
  }
}

// ------------------------------------------------------------------------------------------------ oscillator bank

/// out[n] = sum_k (br0 cos(k psi) - bi0 sin(k psi)) + lam (dbr cos(k psi) - dbi sin(k psi)); cc, sc, c2: cos, sin, 2 cos of psi, the lanes
/// past the stretch are zero. The powers come from the Chebyshev recurrence c(k+1) = 2 cos(psi) c(k) - c(k-1).
__attribute__((target_clones("avx2,fma", "default")))
void bankKern(int n16, int kn, const float* cc, const float* sc, const float* c2, const float* lam, const float* br0, const float* bi0,
              const float* dbr, const float* dbi, float* out) {
  for (int t = 0; t < n16; t += 16) {
    v8 cp0 = {1, 1, 1, 1, 1, 1, 1, 1}, cp1 = cp0, sp0 = {0, 0, 0, 0, 0, 0, 0, 0}, sp1 = sp0;
    v8 cc0 = laden(cc + t), cc1 = laden(cc + t + 8), sc0 = laden(sc + t), sc1 = laden(sc + t + 8);
    const v8 d0 = laden(c2 + t), d1 = laden(c2 + t + 8);
    v8 a0 = sp0, a1 = sp0, b0 = sp0, b1 = sp0;
    for (int k = 0; k < kn; ++k) {
      const float r0 = br0[k], i0 = bi0[k], r1 = dbr[k], i1 = dbi[k];
      a0 += r0 * cc0 - i0 * sc0;
      a1 += r0 * cc1 - i0 * sc1;
      b0 += r1 * cc0 - i1 * sc0;
      b1 += r1 * cc1 - i1 * sc1;
      const v8 n0 = d0 * cc0 - cp0, n1 = d1 * cc1 - cp1, m0 = d0 * sc0 - sp0, m1 = d1 * sc1 - sp1;
      cp0 = cc0; cp1 = cc1; cc0 = n0; cc1 = n1;
      sp0 = sc0; sp1 = sc1; sc0 = m0; sc1 = m1;
    }
    speichern(out + t, a0 + laden(lam + t) * b0);
    speichern(out + t + 8, a1 + laden(lam + t + 8) * b1);
  }
}

/// The partials b[c][m] (frame m at the sample uf[m], linear in time between the frames) of `nkan` channels on the samples
/// [uf.front(), uf.back()] with the phase of the fundamental psi[c] (one value per sample and channel). out[c] has uf.back() -
/// uf.front() + 1 values. Returns false when a SIGTERM is pending.
bool bank(const std::vector<std::vector<Komplex>>* b, int nkan, const std::vector<int64_t>& uf, const std::vector<double>* psi,
          std::vector<double>* out) {
  const size_t nfr = uf.size();
  const int64_t n0 = uf.front();
  for (int c = 0; c < nkan; ++c) out[c].assign(static_cast<size_t>(uf.back() - n0 + 1), 0.0);
  if (nfr < 2) return true;
  std::vector<float> cc, sc, c2, lam, ob, br0, bi0, dbr, dbi;
  for (size_t m = 0; m + 1 < nfr; ++m) {
    if ((m & 15) == 0 && abbruchAngefordert()) return false;
    const int64_t a = uf[m], e = uf[m + 1] + (m + 2 == nfr ? 1 : 0);
    const int len = static_cast<int>(e - a), n16 = (len + 15) & ~15;
    if (len <= 0) continue;
    cc.assign(static_cast<size_t>(n16), 1.0f);
    sc.assign(static_cast<size_t>(n16), 0.0f);
    c2.assign(static_cast<size_t>(n16), 2.0f);
    lam.assign(static_cast<size_t>(n16), 0.0f);
    ob.assign(static_cast<size_t>(n16), 0.0f);
    const double dt = static_cast<double>(uf[m + 1] - uf[m]);
    for (int i = 0; i < len; ++i) lam[static_cast<size_t>(i)] = static_cast<float>(std::clamp(static_cast<double>(a + i - uf[m]) / dt, 0.0, 1.0));
    for (int c = 0; c < nkan; ++c) {
      for (int i = 0; i < len; ++i) {
        const double p = psi[c][static_cast<size_t>(a + i - n0)];
        const float cs = static_cast<float>(std::cos(p));
        cc[static_cast<size_t>(i)] = cs;
        sc[static_cast<size_t>(i)] = static_cast<float>(std::sin(p));
        c2[static_cast<size_t>(i)] = cs + cs;
      }
      const std::vector<Komplex>& u0 = b[c][m];
      const std::vector<Komplex>& u1 = b[c][m + 1];
      const size_t kn = std::max(u0.size(), u1.size());
      if (kn == 0) continue;
      br0.assign(kn, 0.0f); bi0.assign(kn, 0.0f); dbr.assign(kn, 0.0f); dbi.assign(kn, 0.0f);
      for (size_t k = 0; k < kn; ++k) {
        const Komplex p = k < u0.size() ? u0[k] : Komplex(0.0, 0.0), r = k < u1.size() ? u1[k] : Komplex(0.0, 0.0);
        br0[k] = static_cast<float>(p.real());
        bi0[k] = static_cast<float>(p.imag());
        dbr[k] = static_cast<float>(r.real() - p.real());
        dbi[k] = static_cast<float>(r.imag() - p.imag());
      }
      bankKern(n16, static_cast<int>(kn), cc.data(), sc.data(), c2.data(), lam.data(), br0.data(), bi0.data(), dbr.data(), dbi.data(), ob.data());
      for (int i = 0; i < len; ++i) out[c][static_cast<size_t>(a + i - n0)] = ob[static_cast<size_t>(i)];
    }
  }
  return true;
}

// ------------------------------------------------------------------------------------------------ one group

/// f in Hz per sample over [t.s0, t.s1): the track the phase was integrated from, from the differences of the phase (phi[i] = 2 pi / sr
/// sum_{m<i} f[m]); the last sample holds the one before.
std::vector<double> frequenzAusPhase(const Teiltoene& t) {
  const size_t n = t.phi.size();
  std::vector<double> f(n, 0.0);
  const double k = SR / (2.0 * PI);
  for (size_t i = 0; i + 1 < n; ++i) f[i] = (t.phi[i + 1] - t.phi[i]) * k;
  if (n >= 2) f[n - 1] = f[n - 2];
  return f;
}

/// The partials of the analysis at the sample `pos` (linear between the frame centres, held outside), both channels, zero padded to one
/// length, as one frame of `tmp` with the pitch `f`.
void frameBei(const Teiltoene& an, int64_t pos, double f, Teiltoene& tmp) {
  const size_t nfr = an.f0.size();
  size_t m0 = 0, m1 = 0;
  double lam = 0.0;
  if (nfr > 1) {
    const int64_t t0 = an.j0 * HOP;
    int64_t m = pos >= t0 ? (pos - t0) / HOP : -1;
    m = std::clamp<int64_t>(m, 0, static_cast<int64_t>(nfr) - 2);
    lam = std::clamp(static_cast<double>(pos - (an.j0 + m) * HOP) / HOP, 0.0, 1.0);
    m0 = static_cast<size_t>(m);
    m1 = m0 + 1;
  }
  size_t kk = 0;
  for (const auto* v : {&an.b_l[m0], &an.b_l[m1], &an.b_r[m0], &an.b_r[m1]}) kk = std::max(kk, v->size());
  tmp.f0.assign(1, f);
  tmp.b_l.assign(1, {});
  tmp.b_r.assign(1, {});
  for (int c = 0; c < 2; ++c) {
    const auto& v0 = c == 0 ? an.b_l[m0] : an.b_r[m0];
    const auto& v1 = c == 0 ? an.b_l[m1] : an.b_r[m1];
    auto& o = c == 0 ? tmp.b_l[0] : tmp.b_r[0];
    o.assign(kk, Komplex(0.0, 0.0));
    for (size_t k = 0; k < kk; ++k) {
      const Komplex p = k < v0.size() ? v0[k] : Komplex(0.0, 0.0), q = k < v1.size() ? v1[k] : Komplex(0.0, 0.0);
      o[k] = p * (1.0 - lam) + q * lam;
    }
  }
}

}  // namespace

/// Renders the group into `aus` (which holds the source, or the earlier render with the range of the group restored from the source).
/// False on SIGTERM.
bool rendereGruppe(const Stereo& x, const Teiltoene& an, const Gruppe& g, double mischung, Stereo& aus) {
  const int64_t r0 = g.r0, r1 = g.r1, nreg = r1 - r0, w0 = an.s0;
  const int w = rampeSamples();
  bool stimmhaft = false;
  for (double f : an.f0) if (f > 0.0) { stimmhaft = true; break; }
  if (!stimmhaft) return true;                       // no partials: y = x - 0 + 0
  std::vector<double> st = rampen(g, w);
  formDazu(g, w, [&](size_t i) { return static_cast<double>(r0) + static_cast<double>(i); }, st);
  std::vector<double> rho(static_cast<size_t>(nreg));
  for (int64_t i = 0; i < nreg; ++i) rho[static_cast<size_t>(i)] = std::pow(2.0, st[static_cast<size_t>(i)] / 12.0);
  const std::vector<double> fs = frequenzAusPhase(an);
  auto fAt = [&](int64_t pos) { return fs[static_cast<size_t>(pos - w0)]; };

  const std::vector<double>* alphaC[2] = {&an.alpha1, &an.alpha1_r};

  // ---- frames of the new partials: the first sample, every hop inside, the last sample
  std::vector<int64_t> uf;
  uf.push_back(r0);
  for (int64_t p = (r0 / HOP + 1) * HOP; p < r1 - 1; p += HOP) uf.push_back(p);
  uf.push_back(r1 - 1);
  const size_t nfr = uf.size();
  std::vector<std::vector<Komplex>> bneu[2];
  bneu[0].assign(nfr, {});
  bneu[1].assign(nfr, {});
  Teiltoene tmp;
  std::vector<double> amp, ph;
  bool gleich = true;
  for (size_t m = 0; m < nfr; ++m) {
    const int64_t pos = uf[m];
    const double rf = rho[static_cast<size_t>(pos - r0)];
    frameBei(an, pos, fAt(pos), tmp);
    if (tmp.b_l[0] != tmp.b_r[0]) gleich = false;
    if (std::fabs(rf - 1.0) < 1e-12) {               // no shift here: the partials stay exactly as they are
      bneu[0][m] = tmp.b_l[0];
      bneu[1][m] = tmp.b_r[0];
      continue;
    }
    for (int c = 0; c < 2; ++c) {
      leseHuelle(tmp, c, 0, rf, amp, mischung);
      lesePhase(tmp, c, 0, rf, ph, mischung);
      auto& o = bneu[c][m];
      o.resize(amp.size());
      for (size_t k = 0; k < amp.size(); ++k) o[k] = std::polar(amp[k], ph[k]);
    }
  }

  // ---- phase of the fundamental: the integral of the moved track plus the measured drift of partial 1 (its increments times rho)
  std::vector<double> phiN(static_cast<size_t>(nreg));
  {
    double summe = 0.0;
    const double kf = 2.0 * PI / SR;
    const double start = an.phi[static_cast<size_t>(r0 - w0)];
    for (int64_t i = 0; i < nreg; ++i) {
      phiN[static_cast<size_t>(i)] = start + kf * summe;
      summe += fAt(r0 + i) * rho[static_cast<size_t>(i)];
    }
    // the region ends at an unedited point: a smooth extra phase over the last ramp makes the phase at the end the old one modulo 2 pi
    const double d = phiN.back() - an.phi[static_cast<size_t>(r1 - 1 - w0)];
    const double korr = -(d - 2.0 * PI * std::nearbyint(d / (2.0 * PI)));
    const int64_t wo = std::max<int64_t>(2, std::min<int64_t>(w, nreg / 2));
    for (int64_t j = 0; j < wo; ++j) phiN[static_cast<size_t>(nreg - wo + j)] += korr * cosRampe(static_cast<double>(j) / (wo - 1.0));
  }
  std::vector<double> psi[2];
  for (int c = 0; c < (gleich ? 1 : 2); ++c) {
    psi[c].resize(static_cast<size_t>(nreg));
    const std::vector<double>& ak = *alphaC[c];
    const size_t nfa = ak.size();
    auto alpha = [&](int64_t pos) {
      const double fpos = static_cast<double>(pos - an.j0 * HOP) / HOP;
      if (fpos <= 0.0) return ak.front();
      if (fpos >= static_cast<double>(nfa - 1)) return ak.back();
      const size_t m = static_cast<size_t>(fpos);
      return ak[m] + (fpos - static_cast<double>(m)) * (ak[m + 1] - ak[m]);
    };
    double al = alpha(r0), vor = al;
    for (int64_t i = 0; i < nreg; ++i) {
      const double a = alpha(r0 + i);
      if (i > 0) al += rho[static_cast<size_t>(i)] * (a - vor);
      vor = a;
      psi[c][static_cast<size_t>(i)] = phiN[static_cast<size_t>(i)] + al;
    }
  }

  // ---- synthesis, the old partials on the margin range, and y = x - h + h' inside the notes
  std::vector<double> hneu[2];
  if (!bank(bneu, gleich ? 1 : 2, uf, psi, hneu)) return false;
  if (gleich) hneu[1] = hneu[0];
  std::vector<double> halt;
  for (int c = 0; c < (gleich ? 1 : 2); ++c) {
    harmonisch(an, c, halt);
    if (abbruchAngefordert()) return false;
    for (const Eintrag& it : g.it) {
      for (int64_t u = it.an; u < it.en; ++u) {
        const std::vector<float>& q = c == 0 ? x.l : x.r;
        const float y = static_cast<float>(static_cast<double>(q[static_cast<size_t>(u)]) - halt[static_cast<size_t>(u - w0)] + hneu[c][static_cast<size_t>(u - r0)]);
        (c == 0 ? aus.l : aus.r)[static_cast<size_t>(u)] = y;
        if (gleich) aus.r[static_cast<size_t>(u)] = y;
      }
    }
  }
  return true;
}

namespace {

// ------------------------------------------------------------------------------------------------ one group with time edits

/// splitmix64 (D5 of the strand plan): the noise of a render depends on the seed only.
struct Zufall {
  uint64_t s;
  explicit Zufall(uint64_t seed) : s(seed) {}
  uint64_t naechste() {
    uint64_t z = (s += 0x9E3779B97F4A7C15ull);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    return z ^ (z >> 31);
  }
  double phase() { return -PI + 2.0 * PI * (static_cast<double>(naechste() >> 11) * (1.0 / 9007199254740992.0)); }
};

/// np.interp of a per-sample series that starts at sample s0, at the fractional position pos (held outside).
double beiSample(const std::vector<double>& v, int64_t s0, double pos) {
  const double x = pos - static_cast<double>(s0);
  if (v.empty()) return 0.0;
  if (x <= 0.0) return v.front();
  const double last = static_cast<double>(v.size() - 1);
  if (x >= last) return v.back();
  const size_t m = static_cast<size_t>(x);
  return v[m] + (x - static_cast<double>(m)) * (v[m + 1] - v[m]);
}

/// frameBei at a fractional sample position (the prototype's `_b_bei`).
void frameBeiZeit(const Teiltoene& an, double pos, double f, Teiltoene& tmp) {
  const size_t nfr = an.f0.size();
  size_t m0 = 0, m1 = 0;
  double lam = 0.0;
  if (nfr > 1) {
    const double t0 = static_cast<double>(an.j0 * HOP);
    int64_t m = pos >= t0 ? static_cast<int64_t>(std::floor((pos - t0) / HOP)) : -1;
    m = std::clamp<int64_t>(m, 0, static_cast<int64_t>(nfr) - 2);
    lam = std::clamp((pos - static_cast<double>((an.j0 + m) * HOP)) / HOP, 0.0, 1.0);
    m0 = static_cast<size_t>(m);
    m1 = m0 + 1;
  }
  size_t kk = 0;
  for (const auto* v : {&an.b_l[m0], &an.b_l[m1], &an.b_r[m0], &an.b_r[m1]}) kk = std::max(kk, v->size());
  tmp.f0.assign(1, f);
  tmp.b_l.assign(1, {});
  tmp.b_r.assign(1, {});
  for (int c = 0; c < 2; ++c) {
    const auto& v0 = c == 0 ? an.b_l[m0] : an.b_r[m0];
    const auto& v1 = c == 0 ? an.b_l[m1] : an.b_r[m1];
    auto& o = c == 0 ? tmp.b_l[0] : tmp.b_r[0];
    o.assign(kk, Komplex(0.0, 0.0));
    for (size_t k = 0; k < kk; ++k) {
      const Komplex p = k < v0.size() ? v0[k] : Komplex(0.0, 0.0), q = k < v1.size() ? v1[k] : Komplex(0.0, 0.0);
      o[k] = p * (1.0 - lam) + q * lam;
    }
  }
}

/// The residual r (channels `nkan`, samples from o0 on) read along the time map as noise (prototype `_rauschstrecken`): STFT (1024, hop
/// 256, sin^2 window) of r at the old position of every new frame, magnitudes kept, phases uniform random (the phase differences of the
/// channels to the first one kept, so a stereo image survives), overlap-add on the new time, gain 4/3. `tauBei(u)` is the old position
/// of the new sample u. out[c] gets the samples [u_lo, u_hi).
template <class TauBei>
void rauschstrecken(const std::vector<double>* r, int nkan, int64_t o0, TauBei tauBei, int64_t u_lo, int64_t u_hi, uint64_t seed,
                    std::vector<double>* out) {
  const int64_t nn = NOISE_N, hp = NOISE_HOP, nout = u_hi - u_lo;
  const int64_t nfr = (nout + nn + hp - 1) / hp + 1;
  std::vector<double> win(static_cast<size_t>(nn));
  for (int64_t i = 0; i < nn; ++i) {
    const double s = std::sin(PI * (static_cast<double>(i) + 0.5) / static_cast<double>(nn));
    win[static_cast<size_t>(i)] = s * s;
  }
  std::vector<double> buf[2];
  for (int c = 0; c < nkan; ++c) buf[c].assign(static_cast<size_t>(hp * (nfr - 1) + nn), 0.0);
  Zufall z(seed);
  std::vector<Komplex> spec[2], y;
  std::vector<double> ph(static_cast<size_t>(nn / 2 + 1));
  const int64_t rn = static_cast<int64_t>(r[0].size());
  for (int64_t m = 0; m < nfr; ++m) {
    const int64_t tm = u_lo - nn + hp * m;
    const int64_t cold = static_cast<int64_t>(std::nearbyint(tauBei(tm + nn / 2)));
    const int64_t s0 = cold - nn / 2 - o0;
    for (int c = 0; c < nkan; ++c) {
      spec[c].assign(static_cast<size_t>(nn), Komplex(0.0, 0.0));
      for (int64_t i = 0; i < nn; ++i) {
        const int64_t j = s0 + i;
        if (j >= 0 && j < rn) spec[c][static_cast<size_t>(i)] = Komplex(r[c][static_cast<size_t>(j)] * win[static_cast<size_t>(i)], 0.0);
      }
      fft(spec[c], false);
    }
    for (size_t k = 0; k < ph.size(); ++k) ph[k] = z.phase();
    ph.front() = 0.0;
    ph.back() = 0.0;
    for (int c = 0; c < nkan; ++c) {
      y.assign(static_cast<size_t>(nn), Komplex(0.0, 0.0));
      for (int64_t k = 0; k <= nn / 2; ++k) {
        const Komplex sk = spec[c][static_cast<size_t>(k)];
        const double dif = std::arg(sk) - std::arg(spec[0][static_cast<size_t>(k)]);
        Komplex v = std::polar(std::abs(sk), ph[static_cast<size_t>(k)] + dif);
        if (k == 0 || k == nn / 2) v = Komplex(v.real(), 0.0);   // irfft reads the real part of DC and Nyquist
        y[static_cast<size_t>(k)] = v;
        if (k > 0 && k < nn / 2) y[static_cast<size_t>(nn - k)] = std::conj(v);
      }
      fft(y, true);
      double* b = buf[c].data() + hp * m;
      for (int64_t i = 0; i < nn; ++i) b[i] += y[static_cast<size_t>(i)].real() * win[static_cast<size_t>(i)];
    }
  }
  for (int c = 0; c < nkan; ++c) {
    out[c].resize(static_cast<size_t>(nout));
    for (int64_t i = 0; i < nout; ++i) out[c][static_cast<size_t>(i)] = buf[c][static_cast<size_t>(nn + i)] * NOISE_GAIN;
  }
}

}  // namespace

/// Renders a group with at least one time edit into `aus` (prototype `_render_gruppe`): the whole region [r0, r1) is written. A
/// time-edited note is read along a piecewise linear time map tau (head and tail zones at rate 1, the middle stretched; a pure move is a
/// shift over the whole note), its partials at tau shifted by st, the residual copied where the map runs at rate 1 and made as noise in
/// the stretched middle (D4: a pure move copies it everywhere); what the new interval vacates fades to silence. False on SIGTERM.
bool rendereGruppeZeit(const Stereo& x, const Teiltoene& an, const Gruppe& g, double mischung, Stereo& aus) {
  const int64_t r0 = g.r0, r1 = g.r1, nreg = r1 - r0, w0 = an.s0;
  const int w = rampeSamples();
  const int64_t q = static_cast<int64_t>(FADE_S * SR), cz = static_cast<int64_t>(KOPIE_S * SR), leer = static_cast<int64_t>(LEER_S * SR);
  const size_t N = static_cast<size_t>(nreg);
  std::vector<double> tau(N), mc(N, 0.0), fa(N, 1.0), wb(N, 1.0), gg(N, 1.0);
  std::vector<char> innote(N, 0);
  for (int64_t i = 0; i < nreg; ++i) tau[static_cast<size_t>(i)] = static_cast<double>(r0 + i);
  // v[a, a + c) = fn(j), j = 0 .. c - 1, clipped to the region
  auto setze = [&](std::vector<double>& v, int64_t a, int64_t c, auto fn) {
    for (int64_t j = 0; j < c; ++j) {
      const int64_t i = a + j;
      if (i >= 0 && i < nreg) v[static_cast<size_t>(i)] = fn(v[static_cast<size_t>(i)], j);
    }
  };
  auto rauf = [](int64_t j, int64_t c) { return cosRampe((static_cast<double>(j) + 1.0) / (static_cast<double>(c) + 1.0)); };
  for (const Eintrag& it : g.it) {
    const int64_t i0 = it.an - r0, i1 = it.en - r0;
    for (int64_t i = i0; i < i1; ++i) innote[static_cast<size_t>(i)] = 1;
    if (!it.zeit) {
      for (int64_t i = i0; i < i1; ++i) mc[static_cast<size_t>(i)] = 1.0;
      continue;
    }
    if (it.en - it.an == it.eo - it.ao) {   // D4: a pure move is a shift, the residual is copied over the whole note
      const int64_t d = it.an - it.ao;
      for (int64_t i = i0; i < i1; ++i) {
        tau[static_cast<size_t>(i)] = static_cast<double>(r0 + i - d);
        mc[static_cast<size_t>(i)] = 1.0;
      }
    } else {
      const int64_t p[4] = {it.an, it.an + it.H, it.en - it.T, it.en};
      const int64_t qq[4] = {it.ao, it.ao + it.H, it.eo - it.T, it.eo};
      std::vector<int> keep = {0};
      for (int kx : {1, 2}) if (p[kx] > p[kx - 1] && p[kx] < p[3]) keep.push_back(kx);
      keep.push_back(3);
      size_t s = 0;
      for (int64_t i = i0; i < i1; ++i) {
        const double u = static_cast<double>(r0 + i);
        while (s + 2 < keep.size() && u >= static_cast<double>(p[keep[s + 1]])) ++s;
        const double x0 = static_cast<double>(p[keep[s]]), x1 = static_cast<double>(p[keep[s + 1]]);
        const double y0 = static_cast<double>(qq[keep[s]]), y1 = static_cast<double>(qq[keep[s + 1]]);
        double v;
        if (u <= x0) v = y0;
        else if (u >= x1) v = y1;
        else v = y0 + (u - x0) * (y1 - y0) / (x1 - x0);
        tau[static_cast<size_t>(i)] = v;
      }
      if (it.H > 0) {
        const int64_t c = std::min(cz, it.H / 2);
        setze(mc, i0, it.H - c, [](double, int64_t) { return 1.0; });
        setze(mc, i0 + it.H - c, c, [&](double, int64_t j) { return 1.0 - rauf(j, c); });
      }
      if (it.T > 0) {
        const int64_t c = std::min(cz, it.T / 2);
        setze(mc, i1 - it.T + c, it.T - c, [](double, int64_t) { return 1.0; });
        setze(mc, i1 - it.T, c, [&](double, int64_t j) { return rauf(j, c); });
      }
    }
    if (it.an != it.ao) setze(fa, i0, q, [&](double v, int64_t j) { return v * rauf(j, q); });
    if (it.en != it.eo) setze(fa, i1 - q, q, [&](double v, int64_t j) { return v * (1.0 - rauf(j, q)); });
    if (it.an < it.ao) setze(gg, i0, q, [&](double, int64_t j) { return rauf(j, q); });
    if (it.en > it.eo) setze(gg, i1 - q, q, [&](double, int64_t j) { return 1.0 - rauf(j, q); });
    // what the new interval vacates is silent, but only inside the old interval (with its margins): a move by more than the note's
    // length leaves the source between the old and the new interval alone
    if (it.an > it.ao) {   // vacated start: the old head fades out, then silence (and the source returns after the old end)
      const int64_t b = std::min(it.an, it.eo);
      const int64_t c = std::min(leer, (b - it.ao) / (b < it.an ? 2 : 1));
      setze(wb, it.ao - r0, b - it.ao, [](double, int64_t) { return 0.0; });
      setze(wb, it.ao - r0, c, [&](double, int64_t j) { return 1.0 - rauf(j, c); });
      if (b < it.an) setze(wb, b - r0 - c, c, [&](double, int64_t j) { return rauf(j, c); });
    }
    if (it.en < it.eo) {   // vacated end: silence, then the old tail returns (and the source fades out before the old start)
      const int64_t b = std::max(it.en, it.ao);
      const int64_t c = std::min(leer, (it.eo - b) / (b > it.en ? 2 : 1));
      setze(wb, b - r0, it.eo - b, [](double, int64_t) { return 0.0; });
      setze(wb, it.eo - r0 - c, c, [&](double, int64_t j) { return rauf(j, c); });
      if (b > it.en) setze(wb, b - r0, c, [&](double, int64_t j) { return 1.0 - rauf(j, c); });
    }
  }
  std::vector<double> st = rampen(g, w);
  formDazu(g, w, [&](size_t i) { return tau[i]; }, st);
  std::vector<double> rho(N);
  for (size_t i = 0; i < N; ++i) rho[i] = std::pow(2.0, st[i] / 12.0);
  // anchors: the samples where the time map jumps (and the start of every time-edited note). There the phase of the fundamental and
  // the drift of partial 1 start again from the old values at tau (a pure move is then an exact copy, deviation from the prototype),
  // and the frames of the new partials get a frame on both sides, so no frame interpolates across the jump.
  std::vector<char> anker(N, 0);
  for (size_t i = 1; i < N; ++i) {
    const double d = tau[i] - tau[i - 1];
    if (d < 0.0 || d > DEHNUNG_MAX + 0.5) anker[i] = 1;
  }
  for (const Eintrag& it : g.it)
    if (it.zeit && it.an > r0) anker[static_cast<size_t>(it.an - r0)] = 1;

  bool stimmhaft = false;
  for (double f : an.f0) if (f > 0.0) { stimmhaft = true; break; }
  bool gleich = x.l == x.r || std::equal(x.l.begin() + w0, x.l.begin() + an.s1, x.r.begin() + w0);
  gleich = gleich && an.alpha1 == an.alpha1_r;
  for (size_t m = 0; gleich && m < an.b_l.size(); ++m) gleich = an.b_l[m] == an.b_r[m];
  const int nkan = gleich ? 1 : 2;

  // ---- old partials and residual on the analysis range
  std::vector<double> rw[2];
  {
    std::vector<double> halt;
    for (int c = 0; c < nkan; ++c) {
      const std::vector<float>& src = c == 0 ? x.l : x.r;
      if (stimmhaft) harmonisch(an, c, halt);
      else halt.assign(static_cast<size_t>(an.s1 - an.s0), 0.0);
      rw[c].resize(halt.size());
      for (size_t i = 0; i < halt.size(); ++i) rw[c][i] = static_cast<double>(src[static_cast<size_t>(w0) + i]) - halt[i];
      if (abbruchAngefordert()) return false;
    }
  }

  // ---- new partials: frames on the new timeline, read at tau, shifted by st
  std::vector<double> hneu[2];
  if (stimmhaft) {
    const std::vector<double> fs = frequenzAusPhase(an);
    auto fAt = [&](double pos) { return beiSample(fs, w0, pos); };
    std::vector<int64_t> uf;
    uf.push_back(r0);
    for (int64_t p = (r0 / HOP + 1) * HOP; p < r1 - 1; p += HOP) uf.push_back(p);
    uf.push_back(r1 - 1);
    for (size_t i = 1; i < N; ++i) {
      if (!anker[i]) continue;
      uf.push_back(r0 + static_cast<int64_t>(i) - 1);
      uf.push_back(r0 + static_cast<int64_t>(i));
    }
    std::sort(uf.begin(), uf.end());
    uf.erase(std::unique(uf.begin(), uf.end()), uf.end());
    const size_t nfr = uf.size();
    std::vector<std::vector<Komplex>> bneu[2];
    bneu[0].assign(nfr, {});
    bneu[1].assign(nfr, {});
    Teiltoene tmp;
    std::vector<double> amp, ph;
    for (size_t m = 0; m < nfr; ++m) {
      const double pos = tau[static_cast<size_t>(uf[m] - r0)];
      const double rf = rho[static_cast<size_t>(uf[m] - r0)];
      frameBeiZeit(an, pos, fAt(pos), tmp);
      if (std::fabs(rf - 1.0) < 1e-12) {
        bneu[0][m] = tmp.b_l[0];
        bneu[1][m] = tmp.b_r[0];
        continue;
      }
      for (int c = 0; c < nkan; ++c) {
        leseHuelle(tmp, c, 0, rf, amp, mischung);
        lesePhase(tmp, c, 0, rf, ph, mischung);
        auto& o = bneu[c][m];
        o.resize(amp.size());
        for (size_t k = 0; k < amp.size(); ++k) o[k] = std::polar(amp[k], ph[k]);
      }
    }
    std::vector<double> phiN(N);
    {
      double summe = 0.0;
      const double kf = 2.0 * PI / SR;
      double start = beiSample(an.phi, w0, tau[0]);
      for (size_t i = 0; i < N; ++i) {
        if (anker[i]) {
          start = beiSample(an.phi, w0, tau[i]);
          summe = 0.0;
        }
        phiN[i] = start + kf * summe;
        summe += fAt(tau[i]) * rho[i];
      }
      const Eintrag& last = g.it.back();
      if (last.en == last.eo && r1 == last.eo) {
        const double d = phiN.back() - beiSample(an.phi, w0, tau.back());
        const double korr = -(d - 2.0 * PI * std::nearbyint(d / (2.0 * PI)));
        const int64_t wo = std::max<int64_t>(2, std::min<int64_t>(w, nreg / 2));
        for (int64_t j = 0; j < wo; ++j) phiN[static_cast<size_t>(nreg - wo + j)] += korr * cosRampe(static_cast<double>(j) / (wo - 1.0));
      }
    }
    // the drift of partial 1 is a frequency offset of the old timeline: its increments are multiplied by rho and divided by the rate
    // rate = np.gradient(tau) within each stretch between anchors (one-sided at its ends), at least 1e-3
    std::vector<double> rate(N, 1.0);
    for (size_t i = 0; i < N; ++i) {
      const bool links = i > 0 && !anker[i], rechts = i + 1 < N && !anker[i + 1];
      if (links && rechts) rate[i] = 0.5 * (tau[i + 1] - tau[i - 1]);
      else if (rechts) rate[i] = tau[i + 1] - tau[i];
      else if (links) rate[i] = tau[i] - tau[i - 1];
      rate[i] = std::max(rate[i], 1e-3);
    }
    const std::vector<double>* alphaC[2] = {&an.alpha1, &an.alpha1_r};
    std::vector<double> psi[2];
    for (int c = 0; c < nkan; ++c) {
      psi[c].resize(N);
      const std::vector<double>& ak = *alphaC[c];
      const size_t nfa = ak.size();
      auto alpha = [&](double pos) {
        const double fpos = (pos - static_cast<double>(an.j0 * HOP)) / HOP;
        if (fpos <= 0.0) return ak.front();
        if (fpos >= static_cast<double>(nfa - 1)) return ak.back();
        const size_t m = static_cast<size_t>(fpos);
        return ak[m] + (fpos - static_cast<double>(m)) * (ak[m + 1] - ak[m]);
      };
      double al = alpha(tau[0]), vor = al;
      for (size_t i = 0; i < N; ++i) {
        const double a = alpha(tau[i]);
        if (anker[i]) al = a;
        else if (i > 0) al += rho[i] / rate[i] * (a - vor);
        vor = a;
        psi[c][i] = phiN[i] + al;
      }
    }
    if (!bank(bneu, nkan, uf, psi, hneu)) return false;
  } else {
    for (int c = 0; c < nkan; ++c) hneu[c].assign(N, 0.0);
  }

  // ---- residual along the time map: copied where mc = 1, noise in the stretched middle
  std::vector<double> rt[2];
  for (int c = 0; c < nkan; ++c) {
    rt[c].resize(N);
    const int64_t rn = static_cast<int64_t>(rw[c].size());
    for (size_t i = 0; i < N; ++i) {
      const int64_t cop = std::clamp<int64_t>(static_cast<int64_t>(std::nearbyint(tau[i])) - w0, 0, rn - 1);
      rt[c][i] = mc[i] * rw[c][static_cast<size_t>(cop)];
    }
  }
  const int64_t nn = NOISE_N;
  auto tauBei = [&](int64_t uu) {
    uu = std::clamp<int64_t>(uu, r0 - nn, r1 + nn - 1);
    if (uu < r0) return tau.front() - static_cast<double>(r0 - uu);
    if (uu > r1 - 1) return tau.back() + static_cast<double>(uu - (r1 - 1));
    return tau[static_cast<size_t>(uu - r0)];
  };
  for (const Eintrag& it : g.it) {
    if (!it.zeit) continue;
    const int64_t i0 = it.an - r0, i1 = it.en - r0;
    double mmin = 1.0;
    for (int64_t i = i0; i < i1; ++i) mmin = std::min(mmin, mc[static_cast<size_t>(i)]);
    if (!(mmin < 1.0)) continue;
    if (abbruchAngefordert()) return false;
    std::vector<double> rs[2];
    const uint64_t seed = (static_cast<uint64_t>(r0) << 16) ^ static_cast<uint64_t>(it.index);
    rauschstrecken(rw, nkan, w0, tauBei, it.an, it.en, seed, rs);
    for (int c = 0; c < nkan; ++c)
      for (int64_t i = i0; i < i1; ++i) rt[c][static_cast<size_t>(i)] += (1.0 - mc[static_cast<size_t>(i)]) * rs[c][static_cast<size_t>(i - i0)];
  }

  // ---- y: the new note inside, the faded source outside the new intervals, and the outer fade against the source
  for (int c = 0; c < nkan; ++c) {
    const std::vector<float>& src = c == 0 ? x.l : x.r;
    for (size_t i = 0; i < N; ++i) {
      const double xr = static_cast<double>(src[static_cast<size_t>(r0) + i]);
      const double y = innote[i] ? rt[c][i] + hneu[c][i] * fa[i] : wb[i] * xr;
      const float v = static_cast<float>((1.0 - gg[i]) * xr + gg[i] * y);
      (c == 0 ? aus.l : aus.r)[static_cast<size_t>(r0) + i] = v;
      if (gleich) aus.r[static_cast<size_t>(r0) + i] = v;
    }
  }
  return true;
}


}  // namespace cdj::noten::render_intern

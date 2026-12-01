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

namespace cdj::noten {

using namespace render_intern;

// ------------------------------------------------------------------------------------------------ envelope mixing

namespace {

struct Probe {
  double f = 0;
  std::vector<double> la;    // mean log amplitude per partial
  int nv = 0;                // number of partials
  std::vector<double> amp;   // mean amplitude per partial
};

double median(std::vector<double> v) {
  std::sort(v.begin(), v.end());
  const size_t n = v.size();
  return n % 2 ? v[n / 2] : 0.5 * (v[n / 2 - 1] + v[n / 2]);
}

/// np.interp(x, arange(n), fp[:n]) for x in [0, n - 1].
double interp1(double x, const std::vector<double>& fp, int n) {
  const int i = std::min(static_cast<int>(std::floor(x)), n - 2);
  if (n < 2) return fp[0];
  const double l = x - i;
  return fp[static_cast<size_t>(i)] * (1.0 - l) + fp[static_cast<size_t>(i) + 1] * l;
}

/// Mean over the ordered pairs (A, B) of notes of the rms error (dB) with which the partials of B follow from those of A when the envelope
/// is read with the mixing `beta`, the mean level difference removed; NaN without a pair; and the number of pairs.
std::pair<double, int> mischFehler(const std::vector<Probe>& sn, double beta) {
  std::vector<double> es;
  for (size_t ia = 0; ia < sn.size(); ++ia) {
    for (size_t ib = 0; ib < sn.size(); ++ib) {
      const Probe& A = sn[ia];
      const Probe& B = sn[ib];
      if (ia == ib || std::fabs(12.0 * std::log2(B.f / A.f)) < MISCH_MIN_ST) continue;
      const int nvb = B.nv, nva = A.nv;
      const double r = std::pow(B.f / A.f, 1.0 - beta);
      std::vector<double> db(static_cast<size_t>(nvb));
      double dbmax = -1e300;
      for (int k = 0; k < nvb; ++k) {
        db[static_cast<size_t>(k)] = 20.0 * std::log10(std::max(B.amp[static_cast<size_t>(k)], 1e-12));
        dbmax = std::max(dbmax, db[static_cast<size_t>(k)]);
      }
      std::vector<double> d;
      for (int k = 0; k < nvb; ++k) {
        const double kap = (k + 1) * r;
        if (!(kap <= nva && db[static_cast<size_t>(k)] > dbmax - 50.0)) continue;
        const double pred = interp1(std::clamp(kap - 1.0, 0.0, static_cast<double>(nva - 1)), A.la, nva);
        d.push_back((pred - B.la[static_cast<size_t>(k)]) * (20.0 / std::log(10.0)));
      }
      if (d.size() < 4) continue;
      double mu = 0;
      for (double v : d) mu += v;
      mu /= static_cast<double>(d.size());
      double s = 0;
      for (double v : d) s += (v - mu) * (v - mu);
      es.push_back(std::sqrt(s / static_cast<double>(d.size())));
    }
  }
  if (es.empty()) return {std::nan(""), 0};
  double m = 0;
  for (double v : es) m += v;
  return {m / static_cast<double>(es.size()), static_cast<int>(es.size())};
}

}  // namespace

double schaetzeMischung(const Stereo& x, const Kurve& k, const std::vector<AudioNote>& liste) {
  std::vector<const AudioNote*> cand;
  for (const AudioNote& n : liste) if (n.qe - n.qa >= MISCH_FENSTER1 - MISCH_FENSTER0 + 0.1) cand.push_back(&n);
  std::stable_sort(cand.begin(), cand.end(), [](const AudioNote* a, const AudioNote* b) { return a->qton < b->qton; });
  if (cand.size() > MISCH_NMAX) {
    std::vector<const AudioNote*> w;
    int letzte = -1;
    const double schritt = static_cast<double>(cand.size() - 1) / static_cast<double>(MISCH_NMAX - 1);
    for (size_t i = 0; i < MISCH_NMAX; ++i) {
      const int idx = static_cast<int>(std::nearbyint(static_cast<double>(i) * schritt));
      if (idx != letzte) w.push_back(cand[static_cast<size_t>(idx)]);
      letzte = idx;
    }
    cand = w;
  }
  std::vector<Probe> sn;
  for (const AudioNote* n : cand) {
    const int64_t s0 = static_cast<int64_t>((n->qa + MISCH_FENSTER0) * SR);
    const int64_t s1 = static_cast<int64_t>(std::min(n->qa + MISCH_FENSTER1, n->qe - 0.03) * SR);
    if (static_cast<double>(s1 - s0) < 0.15 * SR || s1 > x.frames()) continue;
    const Teiltoene an = analysiere(x, k, s0, s1);
    std::vector<size_t> ok;
    for (size_t i = 0; i < an.f0.size(); ++i) if (an.f0[i] > 0.0) ok.push_back(i);
    if (ok.size() < 3) continue;
    size_t kk = 0;
    for (size_t i : ok) kk = std::max({kk, an.b_l[i].size(), an.b_r[i].size()});
    std::vector<double> mean(kk, 0.0), lmean(kk, 0.0), mx(kk, 0.0);
    for (size_t i : ok) {
      for (size_t j = 0; j < kk; ++j) {
        const double a = 0.5 * ((j < an.b_l[i].size() ? std::abs(an.b_l[i][j]) : 0.0) + (j < an.b_r[i].size() ? std::abs(an.b_r[i][j]) : 0.0));
        mean[j] += a;
        lmean[j] += std::log(std::max(a, 1e-12));
        mx[j] = std::max(mx[j], a);
      }
    }
    int nv = 0;
    for (size_t j = 0; j < kk; ++j) if (mx[j] > 0.0) nv = static_cast<int>(j) + 1;
    if (nv == 0) continue;
    Probe p;
    std::vector<double> f;
    for (size_t i : ok) f.push_back(an.f0[i]);
    p.f = median(f);
    p.la.resize(kk);
    p.amp.resize(kk);
    for (size_t j = 0; j < kk; ++j) {
      p.la[j] = lmean[j] / static_cast<double>(ok.size());
      p.amp[j] = mean[j] / static_cast<double>(ok.size());
    }
    p.nv = nv;
    sn.push_back(std::move(p));
  }
  std::pair<double, int> es[5];
  for (int i = 0; i < 5; ++i) es[i] = mischFehler(sn, MISCH_GITTER[i]);
  if (sn.size() < 2 || es[0].second < 3 || std::isnan(es[0].first)) return 0.0;
  int best = 0;
  double bw = 1e300;
  for (int i = 0; i < 5; ++i) {
    const double v = std::isnan(es[i].first) ? 1e300 : es[i].first;
    if (v < bw) { bw = v; best = i; }
  }
  return es[0].first - es[best].first >= MISCH_VORTEIL_DB ? MISCH_GITTER[best] : 0.0;
}

}  // namespace cdj::noten

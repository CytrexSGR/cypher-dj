// Note fit for short low notes (engine `teilton-3`): a port of `_kamm_rahmen` and `_noten_fit` (modus "rahmen") of m21_k_teilton.py (see notenfit.h).
#include "notenfit.h"

#include <algorithm>
#include <cmath>
#include <complex>

namespace cdj::noten {
namespace {

constexpr double PI = 3.14159265358979323846;
constexpr int FEIN_PERIODEN = 4, FEIN_L_MIN = 1024, FEIN_L_MAX = 6144, FEIN_K = 12;
constexpr double FEIN_SUCHE_CT = 300.0, FEIN_RASTER_CT = 4.0, FEIN_FEIN_CT = 16.0, FEIN_FEIN_RASTER_CT = 2.0, FEIN_FMAX = 5000.0;
constexpr double FIT_SALIENZ = 0.8, FIT_STIMMHAFT_MAX = 0.75, FIT_ABSTAND_CT = 100.0;
constexpr int FIT_RAHMEN_MAX = 64;

/// |sum_n seg[n] e^{-j w n}|^2 by a rotating phasor (the magnitude does not depend on the origin of n).
double dftLeistung(const std::vector<double>& seg, double w) {
  const std::complex<double> z(std::cos(w), -std::sin(w));
  std::complex<double> ph(1.0, 0.0), acc(0.0, 0.0);
  for (size_t n = 0; n < seg.size(); ++n) {
    acc += seg[n] * ph;
    ph *= z;
    if ((n & 1023) == 1023) ph /= std::abs(ph);
  }
  return std::norm(acc);
}

}  // namespace

Kamm kammRahmen(const std::vector<double>& mono, int64_t centre, double f_erw, int64_t versatz) {
  const int ln = std::clamp(static_cast<int>(std::nearbyint(FEIN_PERIODEN * SR / f_erw)), FEIN_L_MIN, FEIN_L_MAX);
  const int64_t s0 = centre - ln / 2 - versatz, nm = static_cast<int64_t>(mono.size());
  if (std::max<int64_t>(s0, 0) >= std::min<int64_t>(s0 + ln, nm)) return {f_erw, 0.0};
  std::vector<double> seg(static_cast<size_t>(ln), 0.0);   // samples outside the source are zero
  double energie = 0;
  for (int n = 0; n < ln; ++n) {
    const int64_t q = s0 + n;
    if (q < 0 || q >= nm) continue;
    const double hann = 0.5 - 0.5 * std::cos(2.0 * PI * n / (ln - 1));
    seg[static_cast<size_t>(n)] = mono[static_cast<size_t>(q)] * hann;
    energie += seg[static_cast<size_t>(n)] * seg[static_cast<size_t>(n)];
  }
  if (energie < 1e-14) return {f_erw, 0.0};
  size_t nfft = 1;
  while (nfft < static_cast<size_t>(8 * ln)) nfft <<= 1;
  std::vector<std::complex<double>> X(nfft, {0.0, 0.0});
  for (int n = 0; n < ln; ++n) X[static_cast<size_t>(n)] = seg[static_cast<size_t>(n)];
  fft(X, false);
  const size_t nb = nfft / 2 + 1;
  std::vector<double> p(nb);
  for (size_t i = 0; i < nb; ++i) p[i] = std::norm(X[i]);
  const double df = static_cast<double>(SR) / static_cast<double>(nfft);
  const int nd = static_cast<int>(std::floor(2 * FEIN_SUCHE_CT / FEIN_RASTER_CT + 1e-9)) + 1;
  const double fmax = f_erw * std::pow(2.0, FEIN_SUCHE_CT / 1200.0);
  const int kk = std::clamp(static_cast<int>(std::floor(FEIN_FMAX / fmax)), 3, FEIN_K);
  int bi = 0;
  double be = -1;
  std::vector<double> e(static_cast<size_t>(nd));
  for (int i = 0; i < nd; ++i) {
    const double f = f_erw * std::pow(2.0, (-FEIN_SUCHE_CT + i * FEIN_RASTER_CT) / 1200.0);
    double s = 0;
    for (int k = 1; k <= kk; ++k) {
      const double pos = f * k / df;
      const size_t i0 = std::min(static_cast<size_t>(std::floor(pos)), nb - 2);
      const double fr = pos - static_cast<double>(i0);
      s += p[i0] * (1 - fr) + p[i0 + 1] * fr;
    }
    e[static_cast<size_t>(i)] = s;
    if (s > be) { be = s; bi = i; }   // the first maximum, as argmax
  }
  if (bi == 0 || bi == nd - 1) return {f_erw, 0.0};
  const double dmitte = -FEIN_SUCHE_CT + bi * FEIN_RASTER_CT;
  const int nff = static_cast<int>(std::floor(2 * FEIN_FEIN_CT / FEIN_FEIN_RASTER_CT + 1e-9)) + 1;
  std::vector<double> ef(static_cast<size_t>(nff));
  std::vector<double> dd(static_cast<size_t>(nff));
  int j = 0;
  for (int i = 0; i < nff; ++i) {
    dd[static_cast<size_t>(i)] = dmitte - FEIN_FEIN_CT + i * FEIN_FEIN_RASTER_CT;
    const double ff = f_erw * std::pow(2.0, dd[static_cast<size_t>(i)] / 1200.0);
    double s = 0;
    for (int k = 1; k <= kk; ++k) s += dftLeistung(seg, 2.0 * PI * ff * k / SR);
    ef[static_cast<size_t>(i)] = s;
    if (s > ef[static_cast<size_t>(j)]) j = i;
  }
  double dl = 0.0;
  if (j > 0 && j < nff - 1) {
    const double den = ef[static_cast<size_t>(j - 1)] - 2 * ef[static_cast<size_t>(j)] + ef[static_cast<size_t>(j + 1)];
    dl = den < 0 ? 0.5 * (ef[static_cast<size_t>(j - 1)] - ef[static_cast<size_t>(j + 1)]) / den : 0.0;
  }
  const double fi = f_erw * std::pow(2.0, (dd[static_cast<size_t>(j)] + dl * FEIN_FEIN_RASTER_CT) / 1200.0);
  double zw = 0;
  for (int k = 1; k <= kk; ++k) zw += dftLeistung(seg, 2.0 * PI * fi * (k + 0.5) / SR);
  return {fi, ef[static_cast<size_t>(j)] / std::max(ef[static_cast<size_t>(j)] + zw, 1e-30)};
}

double kammSalienz(const std::vector<double>& mono, int64_t centre, double f_erw, int64_t versatz) { return kammRahmen(mono, centre, f_erw, versatz).salienz; }

bool fuelleNote(Kurve& k, const std::vector<double>& mono, int64_t versatz, double qa, double qe, double qton) {
  const int64_t nf = static_cast<int64_t>(k.f0_ct.size());
  const int64_t i0 = static_cast<int64_t>(std::ceil(qa * SR / HOP)), i1 = std::min<int64_t>(static_cast<int64_t>(qe * SR / HOP), nf);
  if (i1 <= i0) return false;
  int64_t stimmhaft = 0;
  for (int64_t t = i0; t < i1; ++t) stimmhaft += k.f0_ct[static_cast<size_t>(t)] > 0.0;
  if (static_cast<double>(stimmhaft) / static_cast<double>(i1 - i0) >= FIT_STIMMHAFT_MAX) return false;
  const double f_erw = 440.0 * std::pow(2.0, (qton - 69.0) / 12.0);
  const int64_t schritt = std::max<int64_t>(2, (i1 - i0 + FIT_RAHMEN_MAX - 1) / FIT_RAHMEN_MAX);
  // the measured frames: periodic at the note pitch and near it. A measured frame gives its own pitch (the note follows the real pitch of the signal)
  std::vector<double> ct;   // pitch in cents of a measured frame that passes the gate, 0 for one that does not
  for (int64_t t = i0; t < i1; t += schritt) {
    const Kamm m = kammRahmen(mono, t * HOP, f_erw, versatz);
    const double c = 100.0 * (69.0 + 12.0 * std::log2(m.f / 440.0));
    ct.push_back(m.salienz >= FIT_SALIENZ && std::fabs(c - qton * 100.0) <= FIT_ABSTAND_CT ? c : 0.0);
  }
  bool geaendert = false;
  for (int64_t t = i0; t < i1; ++t) {
    if (k.f0_ct[static_cast<size_t>(t)] > 0.0) continue;
    // an unvoiced frame takes the result of the nearest measured frame (ties to even, as Python round)
    const size_t m = std::min<size_t>(static_cast<size_t>(std::nearbyint(static_cast<double>(t - i0) / static_cast<double>(schritt))), ct.size() - 1);
    if (ct[m] > 0.0) {
      k.f0_ct[static_cast<size_t>(t)] = ct[m];
      geaendert = true;
    }
  }
  return geaendert;
}

}  // namespace cdj::noten

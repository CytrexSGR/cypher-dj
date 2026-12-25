#include "cypherdj/dsp/analysis_bands.h"

#include <cmath>

namespace cypherdj::dsp {

AnalyseBaender::AnalyseBaender(const BaenderKoeff& k) {
  for (int b = 0; b < kBaender; ++b) {
    n_sek_[b] = k.band[b].n_sektionen;
    for (int s = 0; s < n_sek_[b]; ++s) {
      const double* c = k.band[b].sos[s];
      sek_[b][s] = {c[0] / c[3], c[1] / c[3], c[2] / c[3], c[4] / c[3], c[5] / c[3]};
    }
  }
  for (int s = 0; s < 2; ++s) {
    const double* c = k.k_filter.sos[s];
    ksek_[s] = {c[0] / c[3], c[1] / c[3], c[2] / c[3], c[4] / c[3], c[5] / c[3]};
  }
  zuruecksetzen(0);
}

void AnalyseBaender::zuruecksetzen(int64_t erstes_sample) {
  for (auto& band : z_)
    for (auto& sek : band)
      for (auto& kanal : sek) kanal[0] = kanal[1] = 0.0;
  for (auto& sek : kz_)
    for (auto& kanal : sek) kanal[0] = kanal[1] = 0.0;
  for (double& s : summe_band_) s = 0.0;
  summe_k_ = 0.0;
  spitze_ = 0.0f;
  int64_t rest = erstes_sample % kFenster;
  if (rest < 0) rest += kFenster;
  im_fenster_ = static_cast<int>(rest);
  leer_ = true;
}

// Both channels of one sample side by side (SSE2, part of the x86-64 baseline; on other targets the compiler splits it).
typedef double Paar __attribute__((vector_size(16)));

// One biquad section in direct form II transposed, the order of operations of scipy.signal.sosfilt, per channel.
static inline Paar biquad(Paar x, double b0, double b1, double b2, double a1, double a2, double (*z)[2]) {
  Paar& z0 = *reinterpret_cast<Paar*>(z[0]);
  Paar& z1 = *reinterpret_cast<Paar*>(z[1]);
  const Paar y = b0 * x + z0;
  z0 = b1 * x - a1 * y + z1;
  z1 = b2 * x - a2 * y;
  return y;
}

void AnalyseBaender::fenster_schliessen(int i, HuellenWerte* aus, int max_aus, int& geschrieben, bool& ueberlauf) {
  if (geschrieben < max_aus) {
    HuellenWerte& h = aus[geschrieben++];
    // values below 1e-30 (-600 dB amplitude, -300 dB power) are written as 0: no subnormal float leaves here (B4)
    for (int b = 0; b < kBaender; ++b) {
      const double v = std::sqrt(summe_band_[b] / (2 * kFenster));
      h.band[b] = v < 1e-30 ? 0.0f : static_cast<float>(v);
    }
    const double kl = summe_k_ / kFenster;
    h.k_leistung = kl < 1e-30 ? 0.0f : static_cast<float>(kl);
    h.spitze = spitze_;
    h.ende_offset = i;
  } else {
    ueberlauf = true;
  }
  for (double& s : summe_band_) s = 0.0;
  summe_k_ = 0.0;
  spitze_ = 0.0f;
  im_fenster_ = 0;
}

int AnalyseBaender::verarbeite(const float* l, const float* r, int n, HuellenWerte* aus, int max_aus) {
  int geschrieben = 0;
  bool ueberlauf = false;
  if (leer_) {
    bool still = true;
    for (int i = 0; i < n; ++i) still &= l[i] == 0.0f && r[i] == 0.0f;   // a NaN is not
    if (still) {   // the filters would answer exactly 0: only the windows move on
      int da = 0;   // samples of the block already counted
      while (n - da >= kFenster - im_fenster_) {
        da += kFenster - im_fenster_;
        fenster_schliessen(da - 1, aus, max_aus, geschrieben, ueberlauf);
      }
      im_fenster_ += n - da;
      return ueberlauf ? -1 : geschrieben;
    }
  }
  for (int i = 0; i < n; ++i) {
    const Paar x = {static_cast<double>(l[i]), static_cast<double>(r[i])};
    const float a = std::fmax(std::fabs(l[i]), std::fabs(r[i]));
    if (a > spitze_) spitze_ = a;
    Paar y = x;
    for (int s = 0; s < 2; ++s) {
      const Sektion& q = ksek_[s];
      y = biquad(y, q.b0, q.b1, q.b2, q.a1, q.a2, kz_[s]);
    }
    y *= y;
    summe_k_ += y[0];   // left before right, as ever: the sum is not associative
    summe_k_ += y[1];
    for (int b = 0; b < kBaender; ++b) {
      Paar v = x;
      for (int s = 0; s < n_sek_[b]; ++s) {
        const Sektion& q = sek_[b][s];
        v = biquad(v, q.b0, q.b1, q.b2, q.a1, q.a2, z_[b][s]);
      }
      v *= v;
      summe_band_[b] += v[0];
      summe_band_[b] += v[1];
    }
    if (++im_fenster_ == kFenster) fenster_schliessen(i, aus, max_aus, geschrieben, ueberlauf);
  }
  // Denormalisierte Zahlen vermeiden (Zustände klingen nach Stille ab): winzige Zustände auf 0.
  // Beitrag unter 1e-30 (-600 dB), ändert keinen float32-Wert eines Datensatzes.
  leer_ = true;
  const auto glaetten = [this](double& v) {
    if (std::fabs(v) < 1e-30) v = 0.0;
    leer_ = leer_ && v == 0.0;
  };
  for (auto& band : z_)
    for (auto& sek : band)
      for (auto& zustand : sek)
        for (double& v : zustand) glaetten(v);
  for (auto& sek : kz_)
    for (auto& zustand : sek)
      for (double& v : zustand) glaetten(v);
  return ueberlauf ? -1 : geschrieben;
}

}  // namespace cypherdj::dsp

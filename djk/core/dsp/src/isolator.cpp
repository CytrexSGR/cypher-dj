#include <cypherdj/dsp/isolator.h>

#include <algorithm>
#include <cmath>

namespace cypherdj::dsp {

namespace {
constexpr double kPi = 3.14159265358979323846;
// Smootherstep: no kink at either end.
float glatt(float u) { return u * u * u * (u * (u * 6.0f - 15.0f) + 10.0f); }
}  // namespace

Isolator::Isolator(double fs, double grenze_tief_hz, double grenze_hoch_hz) {
    for (Kanal& k : k_) {
        k.tp_hoch = lr8_tiefpass(grenze_hoch_hz, fs);
        k.hp_hoch = lr8_hochpass(grenze_hoch_hz, fs);
        k.tp_tief = lr8_tiefpass(grenze_tief_hz, fs);
        k.hp_tief_mitte = lr8_hochpass(grenze_tief_hz, fs);
        k.hp_tief_hoch = lr8_hochpass(grenze_tief_hz, fs);
    }
    // The band sum is the all-pass with the Butterworth-4 poles of both crossovers once (LR8 = Butterworth-4 twice, the second copy cancels).
    const double q1 = 1.0 / (2.0 * std::sin(1.0 * kPi / 8.0));
    const double q2 = 1.0 / (2.0 * std::sin(3.0 * kPi / 8.0));
    const double fc[4] = {grenze_tief_hz, grenze_tief_hz, grenze_hoch_hz, grenze_hoch_hz};
    const double q[4] = {q1, q2, q1, q2};
    for (int s = 0; s < 4; ++s) {
        ap_k0_[s] = 1.0 / std::tan(kPi * fc[s] / fs);
        ap_q_[s] = q[s];
    }
}

void Isolator::leeren() {
    m_ = 0;
    w_ = 0;
    for (auto& kanal : ap_)
        for (Allpass& a : kanal) a = Allpass{};
    for (Kanal& k : k_) {
        k.tp_hoch.leeren();
        k.hp_hoch.leeren();
        k.tp_tief.leeren();
        k.hp_tief_mitte.leeren();
        k.hp_tief_hoch.leeren();
    }
}

void Isolator::abschneiden(double schwelle) {
    for (Kanal& k : k_) {
        k.tp_hoch.abschneiden(schwelle);
        k.hp_hoch.abschneiden(schwelle);
        k.tp_tief.abschneiden(schwelle);
        k.hp_tief_mitte.abschneiden(schwelle);
        k.hp_tief_hoch.abschneiden(schwelle);
    }
    for (auto& kanal : ap_)
        for (Allpass& a : kanal) {
            auf_null_unter(a.x1, schwelle);
            auf_null_unter(a.x2, schwelle);
            auf_null_unter(a.y1, schwelle);
            auf_null_unter(a.y2, schwelle);
        }
}

bool Isolator::leer() const {
    for (const Kanal& k : k_)
        if (!(k.tp_hoch.leer() && k.hp_hoch.leer() && k.tp_tief.leer() && k.hp_tief_mitte.leer() && k.hp_tief_hoch.leer())) return false;
    for (const auto& kanal : ap_)
        for (const Allpass& a : kanal)
            if (!(a.x1 == 0.0 && a.x2 == 0.0 && a.y1 == 0.0 && a.y2 == 0.0)) return false;
    return true;
}

void Isolator::verarbeite(const float* in_l, const float* in_r, float* out_l, float* out_r, int n,
                          const float* g_tief, const float* g_mitte, const float* g_hoch) {
    const float* in[2] = {in_l, in_r};
    float* out[2] = {out_l, out_r};
    for (int i = 0; i < n; ++i) {
        const float gt = g_tief[i], gm = g_mitte[i], gh = g_hoch[i];
        double a1[4] = {}, a2[4] = {};   // all-pass coefficients of this sample (identical for both channels)
        if (umgehen_) {
            // The counters move one step per sample and are decided per sample, so the result does not depend on the block size.
            const bool neutral = gt == 1.0f && gm == 1.0f && gh == 1.0f;
            const float abw = neutral ? 0.0f : std::max({std::fabs(gt - 1.0f), std::fabs(gm - 1.0f), std::fabs(gh - 1.0f)});
            const bool nass_wunsch = abw >= kGrossAbw || (w_ > 0 && m_ < kMorph) || (m_ == kMorph && !neutral);
            if (nass_wunsch) { if (w_ < kUebergang) ++w_; }
            else if (w_ > 0) --w_;
            if (!neutral || w_ > 0) { if (m_ < kMorph) ++m_; }
            else if (m_ > 0) {
                --m_;
                if (m_ == 0)   // back at the bypass: exactly dry again, the all-pass states restart from zero (identity gives zero states)
                    for (auto& kanal : ap_)
                        for (Allpass& a : kanal) a = Allpass{};
            }
            if (m_ > 0) {
                const double u = static_cast<double>(glatt(static_cast<float>(m_) / static_cast<float>(kMorph)));
                for (int s = 0; s < 4; ++s) {
                    const double ka = u * ap_k0_[s];
                    const double nrm = 1.0 / (ka * ka + ka / ap_q_[s] + 1.0);
                    a1[s] = 2.0 * (1.0 - ka * ka) * nrm;
                    a2[s] = (ka * ka - ka / ap_q_[s] + 1.0) * nrm;
                }
            }
        }
        for (int c = 0; c < 2; ++c) {
            Kanal& k = k_[c];
            const double x = in[c][i];
            const double a = k.tp_hoch.schritt(x);   // Tief + Mitte
            const double b = k.hp_hoch.schritt(x);   // Hoch
            const double t = k.tp_tief.schritt(a);
            const double m = k.hp_tief_mitte.schritt(a);
            const double h = k.hp_tief_hoch.schritt(b);
            band_[0][c][i] = static_cast<float>(t);
            band_[1][c][i] = static_cast<float>(m);
            band_[2][c][i] = static_cast<float>(h);
            const float nass = static_cast<float>(t * gt + m * gm + h * gh);   // W: the designed response
            if (!umgehen_) { out[c][i] = nass; continue; }
            double v = x;   // the morph cascade runs whenever the morph is not at the bypass, also under W, so that it is warm for the way back
            if (m_ > 0)
                for (int s = 0; s < 4; ++s) {
                    Allpass& f = ap_[c][s];
                    const double y = a2[s] * v + a1[s] * f.x1 + f.x2 - a1[s] * f.y1 - a2[s] * f.y2;
                    f.x2 = f.x1; f.x1 = v; f.y2 = f.y1; f.y1 = y;
                    v = y;
                }
            if (w_ == kUebergang) { out[c][i] = nass; continue; }
            // P: the gentle path
            const float sanft = m_ == 0
                ? static_cast<float>(x) + 0.0f   // bit-identical to the input, except that -0.0 becomes +0.0 (as through the filters; a sleeping strip outputs +0.0)
                : static_cast<float>(v + (static_cast<double>(gt) - 1.0) * t + (static_cast<double>(gm) - 1.0) * m + (static_cast<double>(gh) - 1.0) * h);
            out[c][i] = w_ == 0 ? sanft : sanft + (nass - sanft) * glatt(static_cast<float>(w_) / static_cast<float>(kUebergang));
        }
    }
}

}  // namespace cypherdj::dsp

// LR8-Isolator 246/2484 Hz, drei Bänder, Stereo (ADR 008, Dossier 04 §4.1).
// Aufbau wie Mixxx linkwitzriley8eqeffect.cpp: zuerst bei 2484 Hz teilen, dann bei 246 Hz;
// das Hoch-Band läuft zum Phasenabgleich durch den Hochpass bei 246 Hz. Die drei Bänder werden
// getrennt gerechnet, damit sie vor dem Band-Gain abgreifbar sind (INTERFACES §5.6).
// Teil der öffentlichen Naht von cypherdj_dsp.
#pragma once

#include <cstdint>

#include <cypherdj/dsp/biquad.h>
#include <cypherdj/dsp/values.h>

namespace cypherdj::dsp {

enum class Band : std::uint8_t { tief = 0, mitte = 1, hoch = 2 };

class Isolator {
public:
    explicit Isolator(double fs = kAbtastrate, double grenze_tief_hz = 246.0, double grenze_hoch_hz = 2484.0);
    void leeren();
    // All filter states exactly zero: zero input then gives exactly zero output and leaves the states as they are.
    bool leer() const;
    // Filter states below `schwelle` in magnitude become exactly zero (see Kanalzug).
    void abschneiden(double schwelle);
    // in → out, 1 ≤ n ≤ kMaxFrames; in und out dürfen gleich sein.
    // g_*: linearer Band-Gain je Sample (EQ mal (1 − Kill)).
    void verarbeite(const float* in_l, const float* in_r, float* out_l, float* out_r, int n,
                    const float* g_tief, const float* g_mitte, const float* g_hoch);
    // Opt-in (Kanalzug): while all three band gains are exactly 1, out = in bit-identically (the LR8 split sums to an
    // all-pass whose phase rotation raises the peaks of clamped signals by up to 9 dB). Off by default (Spur, iso_ref keep the all-pass).
    // The all-pass A = sum of the bands rotates 30-250 Hz by 80 to 210 degrees, so a plain dry/wet crossfade would cancel there. The bypass
    // is left and entered by a phase morph instead: a warm cascade of four all-pass biquads (the poles of the two crossovers, whose
    // product is exactly A) whose coefficients move from the identity (kappa = 0) to A over kMorph samples; magnitude 1 at every step.
    // Gentle path P = morph(x) + sum((g_i - 1) * band_i): exact dry at neutral, exact A*x - ... once the morph is complete. A large
    // gain deviation (kill, deep cut: |g - 1| >= kGrossAbw) cannot wait for the morph (P kills nothing: x - band_i is not A*x - band_i),
    // it crossfades to the plain band sum W over kUebergang samples (the morph keeps running underneath, hidden, and W is held until it
    // is complete). The settled state of an active strip is W itself.
    void neutral_umgehen(bool an) { umgehen_ = an; }
    static constexpr int kMorph = 8192;      // samples of the phase morph (170 ms at 48 kHz)
    static constexpr int kUebergang = 512;   // samples of the crossfade P <-> W
    static constexpr float kGrossAbw = 0.2f; // |g - 1| from which W takes over at once (about -1.9 dB cut or +1.6 dB boost)
    // Morph position 0..kMorph (0 = bypass) and wet share 0..kUebergang (kUebergang = plain band sum); for tests.
    int morph() const { return m_; }
    int nass() const { return w_; }
    // True when the transition has settled for constant gains that are neutral (`neutral`) or not: a silent strip may only sleep then, so
    // sleeping and running stay equal (running would move the counters on). Always true without the bypass option.
    bool abgeklungen(bool neutral) const { return !umgehen_ || (neutral ? m_ == 0 && w_ == 0 : m_ == kMorph && w_ == kUebergang); }
    // Bandsignal vor dem Band-Gain aus dem letzten verarbeite()-Aufruf (kanal 0 = L, 1 = R).
    const float* band(Band b, int kanal) const { return band_[static_cast<int>(b)][kanal]; }

private:
    struct Kanal {
        Lr8 tp_hoch, hp_hoch, tp_tief, hp_tief_mitte, hp_tief_hoch;
    };
    // All-pass biquad in direct form I (its state is the history of real signals, which keeps the level steady while the
    // coefficients move; transposed form II and the normalized lattice both swell or dip by several dB when morphed).
    struct Allpass {
        double x1 = 0.0, x2 = 0.0, y1 = 0.0, y2 = 0.0;
    };
    Kanal k_[2];
    bool umgehen_ = false;
    int m_ = 0;   // morph position
    int w_ = 0;   // wet share
    double ap_k0_[4];   // 1 / tan(pi fc / fs) of the four sections: 246 Hz Q1, 246 Hz Q2, 2484 Hz Q1, 2484 Hz Q2
    double ap_q_[4];
    Allpass ap_[2][4];
    float band_[3][2][kMaxFrames] = {};
};

}  // namespace cypherdj::dsp

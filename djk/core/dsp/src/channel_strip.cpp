#include <cypherdj/dsp/channel_strip.h>

#include <algorithm>
#include <array>

#include <cypherdj/dsp/denormal.h>

#ifdef CYPHERDJ_DSP_MUTATION_ALLOKATION
#include <vector>
#endif

namespace cypherdj::dsp {

namespace {
constexpr Regler kEq[3] = {Regler::eq_tief, Regler::eq_mitte, Regler::eq_hoch};
constexpr Regler kKill[3] = {Regler::kill_tief, Regler::kill_mitte, Regler::kill_hoch};
// One source, initial values: send s (0-based) is the regler send_1 + s. Built, not listed, so a larger kAnzahlSends cannot leave a
// slot at Regler(0) (trim); the check below makes kAnzahlSends and the send entries of controls.h move together.
constexpr std::array<Regler, kAnzahlSends> make_send_reglers() noexcept {
    std::array<Regler, kAnzahlSends> a{};
    for (int s = 0; s < kAnzahlSends; ++s) a[s] = static_cast<Regler>(static_cast<int>(Regler::send_1) + s);
    return a;
}
constexpr bool sends_are_send_reglers() noexcept {
    for (int s = 0; s < kAnzahlSends; ++s) {
        const int i = static_cast<int>(Regler::send_1) + s;
        if (i >= kAnzahlRegler || !kReglerInfo[i].pfad.starts_with("send/")) return false;
    }
    return true;
}
static_assert(sends_are_send_reglers(), "channel_strip.h kAnzahlSends: one regler send_1..send_N per send, consecutive in controls.h (kReglerInfo send/<n>)");
constexpr std::array<Regler, kAnzahlSends> kSend = make_send_reglers();
// Decay floor of the filter states. FTZ/DAZ does not make the double recursions of the biquads and SVFs decay to zero: they
// stay on a floor near the smallest normal double (measured with an LR8 impulse response under FTZ/DAZ: the stage states stay at
// 2e-308 to 7e-308 for good, also after 3 million samples). Exactly zero
// states are what lets a silent strip sleep (Kanalzug::ruhig), so a state below this threshold is set to exactly zero at the end of
// every block. 1e-300 lies about 255 decades below the smallest float denormal (1e-45), so it cannot show in a float output, and
// it is applied on every path (also with the mixer's sleep switch off), so sleeping and running compare equal by construction.
constexpr double kStilleSchwelle = 1e-300;
#ifdef CYPHERDJ_DSP_MUTATION_ALLOKATION
volatile float g_mutation_senke = 0.0f;
#endif
}  // namespace

Kanalzug::Kanalzug(double fs) : iso_(fs), filter_(fs), color_(fs) {
    iso_.neutral_umgehen(true);   // neutral EQ and kill: bit-identical bypass instead of the all-pass (peaks of clamped signals)
    for (int i = 0; i < kAnzahlRegler; ++i) bahn_[i] = Bahn(static_cast<Regler>(i), fs);
}

void Kanalzug::zuruecksetzen() {
    for (int i = 0; i < kAnzahlRegler; ++i) bahn_[i].setze_sofort(kReglerInfo[i].vorgabe);
    iso_.leeren();
    filter_.leeren();
    color_.leeren();
}

void Kanalzug::zustaende_leeren() {
    iso_.leeren();
    filter_.leeren();
    color_.leeren();
}

void Kanalzug::setze_sofort(Regler r, float wert) { bahn_[static_cast<int>(r)].setze_sofort(wert); }
void Kanalzug::setze(Regler r, float wert) { bahn_[static_cast<int>(r)].setze(wert); }
bool Kanalzug::rampe(Regler r, float nach, std::int64_t dauer_samples, Form form) {
    return bahn_[static_cast<int>(r)].rampe(nach, dauer_samples, form);
}
bool Kanalzug::verlauf(Regler r, const float* werte) { return bahn_[static_cast<int>(r)].verlauf(werte); }

bool Kanalzug::db_gains(Regler r, float* g, int n, double& konst) {
    Bahn& b = bahn_[static_cast<int>(r)];
    if (!b.block(werte_, n)) {
        konst = db_zu_linear(b.wert());
        return false;
    }
    for (int i = 0; i < n; ++i) g[i] = static_cast<float>(db_zu_linear(werte_[i]));
    return true;
}

bool Kanalzug::send_offen(int s) const {
    if (s < 0 || s >= kAnzahlSends) return false;
    const Bahn& b = bahn_[static_cast<int>(kSend[s])];
    return b.faehrt() || !ist_stumm(static_cast<double>(b.wert()));
}

bool Kanalzug::ruhig() const {
    for (int i = 0; i < kAnzahlRegler; ++i)
        if (bahn_[i].faehrt()) return false;
    const double k = static_cast<double>(bahn_[static_cast<int>(Regler::filter)].wert());
    if (!color_.ruhig(k)) return false;
    if (!iso_.leer()) return false;
    {   // the isolator bypass: asleep only once its phase morph and crossfade have settled for the (constant) band gains, as verarbeite_vor() would compute them
        bool neutral = true;
        for (int b = 0; b < 3; ++b) {
            float g = static_cast<float>(db_zu_linear(bahn_[static_cast<int>(kEq[b])].wert()));
            const float kill = bahn_[static_cast<int>(kKill[b])].wert();
            if (kill != 0.0f) g *= 1.0f - kill;
            neutral = neutral && g == 1.0f;
        }
        if (!iso_.abgeklungen(neutral)) return false;
    }
    if (color_.art() == ColorArt::filter && !filter_.leer()) return false;
    return true;
}

void Kanalzug::verarbeite(const float* in_l, const float* in_r, int n, const KanalzugAusgang& aus) {
    verarbeite_vor(in_l, in_r, n);
    verarbeite_nach(n, aus);
}

void Kanalzug::verarbeite_vor(const float* in_l, const float* in_r, int n) {
    [[maybe_unused]] DenormalSchutz schutz;
#ifdef CYPHERDJ_DSP_MUTATION_ALLOKATION
    // Mutation für test_waechter (Task 9): allokiert in jedem Prozessaufruf.
    std::vector<float> mutation(static_cast<std::size_t>(n), in_l[0]);
    g_mutation_senke = mutation[static_cast<std::size_t>(n) - 1];
#endif
    float* a_l = abgriff_[0];
    float* a_r = abgriff_[1];

    // 1. Trim
    double k = 1.0;
    trim_rampe_ = db_gains(Regler::trim, g_trim_, n, k);
    trim_konst_ = static_cast<float>(k);
    if (trim_rampe_) {
        for (int i = 0; i < n; ++i) { a_l[i] = in_l[i] * g_trim_[i]; a_r[i] = in_r[i] * g_trim_[i]; }
    } else {
        const float g = static_cast<float>(k);
        for (int i = 0; i < n; ++i) { a_l[i] = in_l[i] * g; a_r[i] = in_r[i] * g; }
    }

    // 2. Band-Gains: EQ (dB) mal (1 − Kill)
    for (int b = 0; b < 3; ++b) {
        float* g = g_band_[b];
        if (!db_gains(kEq[b], g, n, k)) std::fill(g, g + n, static_cast<float>(k));
        Bahn& kill = bahn_[static_cast<int>(kKill[b])];
        if (kill.block(werte_, n)) {
            for (int i = 0; i < n; ++i) g[i] *= static_cast<float>(1.0 - werte_[i]);
        } else if (kill.wert() != 0.0f) {
            const float f = 1.0f - kill.wert();
            for (int i = 0; i < n; ++i) g[i] *= f;
        }
    }

    // 3. Isolator und 4. Filter, beide an Ort und Stelle im Abgriff-Puffer
    iso_.verarbeite(a_l, a_r, a_l, a_r, n, g_band_[0], g_band_[1], g_band_[2]);
    Bahn& fb = bahn_[static_cast<int>(Regler::filter)];
    if (!fb.block(k_filter_, n)) std::fill(k_filter_, k_filter_ + n, static_cast<double>(fb.wert()));
    // SOUND COLOR FX: Art FILTER ist der DjFilter selbst (bitgleich zu vorher), jede andere Art ersetzt ihn
    if (color_.art() == ColorArt::filter) filter_.verarbeite(a_l, a_r, n, k_filter_);
    else color_.verarbeite(a_l, a_r, n, k_filter_);
    // ab hier: a_l/a_r ist der Abgriff nach Filter, vor dem Fader (ADR 008 Punkt 4, INTERFACES §6.2)

    // End of the block: filter states below kStilleSchwelle become exactly zero (see the constant). Part of the awake path in every
    // case, so the sleep state of the mixer (ruhig()) is bit-equal to running by construction.
    iso_.abschneiden(kStilleSchwelle);
    if (color_.art() == ColorArt::filter) filter_.abschneiden(kStilleSchwelle);
}

void Kanalzug::verarbeite_nach(int n, const KanalzugAusgang& aus) {
    [[maybe_unused]] DenormalSchutz schutz;
    double k = 0.0;
    const float* a_l = abgriff_[0];
    const float* a_r = abgriff_[1];

    // 5. Fader
    float* h_l = aus.haupt_l;
    float* h_r = aus.haupt_r;
    const bool zus_fader_ramp = db_gains(Regler::fader, g_fader_, n, k);
    const double zus_fader_k = k;
    if (zus_fader_ramp) {
        for (int i = 0; i < n; ++i) { h_l[i] = a_l[i] * g_fader_[i]; h_r[i] = a_r[i] * g_fader_[i]; }
    } else {
        const float g = static_cast<float>(k);
        for (int i = 0; i < n; ++i) { h_l[i] = a_l[i] * g; h_r[i] = a_r[i] * g; }
    }

    // 5b. Loop lane strip K4: the extra pair takes the same trim and fader gain (per sample or constant, as above)
    if (aus.zus_ein_l && aus.zus_ein_r && aus.zus_aus_l && aus.zus_aus_r) {
        const float gt = trim_konst_;
        const float gf = static_cast<float>(zus_fader_k);
        for (int i = 0; i < n; ++i) {
            const float g = (trim_rampe_ ? g_trim_[i] : gt) * (zus_fader_ramp ? g_fader_[i] : gf);
            aus.zus_aus_l[i] = aus.zus_ein_l[i] * g;
            aus.zus_aus_r[i] = aus.zus_ein_r[i] * g;
        }
    }

    // 5c. Strudel machine W2-G: the stream send shares take the same trim and fader gain
    for (int q = 0; q < 2; ++q) {
        if (!aus.zus2_ein_l[q] || !aus.zus2_ein_r[q] || !aus.zus2_aus_l[q] || !aus.zus2_aus_r[q]) continue;
        const float gt = trim_konst_;
        const float gf = static_cast<float>(zus_fader_k);
        for (int i = 0; i < n; ++i) {
            const float g = (trim_rampe_ ? g_trim_[i] : gt) * (zus_fader_ramp ? g_fader_[i] : gf);
            aus.zus2_aus_l[q][i] = aus.zus2_ein_l[q][i] * g;
            aus.zus2_aus_r[q][i] = aus.zus2_ein_r[q][i] * g;
        }
    }

    // 6. Sends nach dem Fader; die Bahnen laufen auch ohne Bus weiter
    for (int s = 0; s < kAnzahlSends; ++s) {
        float* s_l = aus.send_l[s];
        float* s_r = aus.send_r[s];
        const bool faehrt = db_gains(kSend[s], g_send_, n, k);
        if (s_l == nullptr || s_r == nullptr) continue;
        if (faehrt) {
            for (int i = 0; i < n; ++i) { s_l[i] += h_l[i] * g_send_[i]; s_r[i] += h_r[i] * g_send_[i]; }
        } else if (k != 0.0) {
            const float g = static_cast<float>(k);
            for (int i = 0; i < n; ++i) { s_l[i] += h_l[i] * g; s_r[i] += h_r[i] * g; }
        }
    }
}

}  // namespace cypherdj::dsp

// Task 4: LR8-Isolator gegen Dossier 04 §4.1 (analytisch nachgerechnet: kreuz_isolator.py).
#include <cypherdj/dsp/biquad.h>
#include <cypherdj/dsp/isolator.h>

#include <algorithm>
#include <cstdio>
#include <cstring>
#include <memory>
#include <vector>

#include "measure.h"
#include "check.h"

using namespace cypherdj::dsp;

namespace {

// Läuft x in 256er-Blöcken durch den Isolator, konstante Band-Gains, Mono auf beiden Kanälen.
std::vector<float> durch(const std::vector<float>& x, float gt, float gm, float gh) {
    auto iso = std::make_unique<Isolator>();
    std::vector<float> y(x.size()), r(x.size());
    std::vector<float> g0(kMaxFrames, gt), g1(kMaxFrames, gm), g2(kMaxFrames, gh);
    for (std::size_t p = 0; p < x.size(); p += 256) {
        const int n = static_cast<int>(std::min<std::size_t>(256, x.size() - p));
        iso->verarbeite(&x[p], &x[p], &y[p], &r[p], n, g0.data(), g1.data(), g2.data());
    }
    return y;
}

std::vector<float> impulsantwort(float gt, float gm, float gh) {
    std::vector<float> x(65536, 0.0f);
    x[0] = 1.0f;
    return durch(x, gt, gm, gh);
}

double max_abweichung_db(const std::vector<float>& h) {
    double m = 0.0;
    for (double f : messen::log_frequenzen(30.0, 16000.0, 200)) m = std::max(m, std::fabs(messen::betrag_db(h, f)));
    return m;
}

// Dämpfung eines Sinus der Frequenz f in dB (Einschwingen 1 s, Messung 1 s bis 2 s).
double daempfung_db(double f, float gt, float gm, float gh) {
    const auto x = messen::sinus(f, 0.5, 96000);
    const auto y = durch(x, gt, gm, gh);
    return messen::db(messen::rms(y, 48000, 96000) / messen::rms(x, 48000, 96000));
}

// Fehlerfall für die Flachheits-Messung: Butterworth-Weiche 4. Ordnung, parallel (04 §4.1: +2,94 dB).
std::vector<float> impulsantwort_bw4() {
    const double q1 = 1.0 / (2.0 * std::sin(messen::kPi / 8.0)), q2 = 1.0 / (2.0 * std::sin(3.0 * messen::kPi / 8.0));
    auto bw4 = [&](bool hoch, double fc) {
        Lr8 f;  // nur die ersten zwei Abschnitte werden benutzt: Butterworth 4
        f.b[0].k = hoch ? hochpass_2(fc, q1, messen::kFs) : tiefpass_2(fc, q1, messen::kFs);
        f.b[1].k = hoch ? hochpass_2(fc, q2, messen::kFs) : tiefpass_2(fc, q2, messen::kFs);
        return f;
    };
    Lr8 t = bw4(false, 246), m1 = bw4(true, 246), m2 = bw4(false, 2484), h = bw4(true, 2484);
    std::vector<float> y(65536);
    for (std::size_t i = 0; i < y.size(); ++i) {
        const double x = i == 0 ? 1.0 : 0.0;
        const double a = t.b[1].schritt(t.b[0].schritt(x));
        const double b = m2.b[1].schritt(m2.b[0].schritt(m1.b[1].schritt(m1.b[0].schritt(x))));
        const double c = h.b[1].schritt(h.b[0].schritt(x));
        y[i] = static_cast<float>(a + b + c);
    }
    return y;
}

}  // namespace

int main() {
    // Summe der drei Bänder bei EQ 0 dB flach, 30 Hz bis 16 kHz (Abnahme ±0,1 dB; analytisch 7,5e−8 dB).
    const double flach = max_abweichung_db(impulsantwort(1, 1, 1));
    std::printf("neutral: max |dB| 30 Hz..16 kHz = %.6f\n", flach);
    PRUEF(flach <= 0.1);
    // Positiv-Kontrolle der Messung: die Butterworth-Weiche muss auffallen (04 §4.1: 2,9382 dB).
    const double bw = max_abweichung_db(impulsantwort_bw4());
    std::printf("bw4-Weiche: max |dB| = %.4f\n", bw);
    PRUEF_NAH(bw, 2.938, 0.01);

    // Kill Mitte: Bandmitte √(246·2484) = 781,7 Hz ≥ 74 dB (04 §4.1: 74,619). Der Steckbrief nennt „1 kHz“;
    // dort liegt der LR8 246/2484 bei 63,57 dB (scipy-Gegenrechnung tests/kill_1khz_scipy.py: 63,571),
    // ≥ 74 dB ist bei 1 kHz mit diesen Grenzen nicht erreichbar (Befund B1 im Plan).
    const double km = -daempfung_db(781.7, 1, 0, 1);
    const double k1k = -daempfung_db(1000.0, 1, 0, 1);
    std::printf("kill mitte: 781,7 Hz %.3f dB, 1 kHz %.3f dB\n", km, k1k);
    PRUEF(km >= 74.0);
    PRUEF_NAH(km, 74.62, 0.3);
    PRUEF_NAH(k1k, 63.57, 0.3);
    // Kill Tief bei 60 Hz (04: 98,05) und Kill Hoch bei 10 kHz (04: 107,2)
    const double kt = -daempfung_db(60.0, 0, 1, 1);
    const double kh = -daempfung_db(10000.0, 1, 1, 0);
    std::printf("kill tief 60 Hz %.3f dB, kill hoch 10 kHz %.3f dB\n", kt, kh);
    PRUEF_NAH(kt, 98.05, 0.5);
    PRUEF_NAH(kh, 107.21, 0.5);
    // Negativ-Kontrolle: Kill Mitte lässt 60 Hz und 10 kHz unberührt (04: höchstens 0,006 dB)
    PRUEF(std::fabs(daempfung_db(60.0, 1, 0, 1)) <= 0.01);
    PRUEF(std::fabs(daempfung_db(10000.0, 1, 0, 1)) <= 0.01);
    // Mitte −12 dB in der Bandmitte (04: −11,995)
    const double m12 = daempfung_db(781.7, 1, static_cast<float>(std::pow(10.0, -12.0 / 20.0)), 1);
    std::printf("mitte -12 dB: %.4f dB\n", m12);
    PRUEF_NAH(m12, -11.995, 0.01);

    // Gruppenlaufzeit neutral wie 04 §4.1 (aus der Faust-Impulsantwort, NP analytisch bestätigt):
    // 3,734 / 3,995 / 5,116 / 0,570 / 0,027 ms. Gleiche Laufzeit heißt gleicher Aufbau wie die gemessene Kette.
    {
        const auto h = impulsantwort(1, 1, 1);
        const double f[5] = {30.0, 100.0, 246.0, 1000.0, 10000.0};
        const double soll[5] = {3.734, 3.995, 5.116, 0.570, 0.027};
        for (int i = 0; i < 5; ++i) {
            const double t = messen::laufzeit_ms(h, f[i]);
            std::printf("laufzeit %7.0f Hz: %.4f ms (04: %.3f)\n", f[i], t, soll[i]);
            PRUEF_NAH(t, soll[i], 0.005);
        }
    }

    // Bandabgriffe: Summe der drei Bänder gleich Ausgang bei Gain 1
    {
        auto iso = std::make_unique<Isolator>();
        const auto x = messen::sinus(440.0, 0.5, 256);
        std::vector<float> y(256), r(256), g(kMaxFrames, 1.0f);
        iso->verarbeite(x.data(), x.data(), y.data(), r.data(), 256, g.data(), g.data(), g.data());
        double m = 0.0;
        for (int i = 0; i < 256; ++i) {
            const double s = static_cast<double>(iso->band(Band::tief, 0)[i]) + iso->band(Band::mitte, 0)[i] +
                             iso->band(Band::hoch, 0)[i];
            m = std::max(m, std::fabs(s - y[i]));
        }
        PRUEF(m < 1e-6);
    }
    // Bypass (opt-in, Kanalzug): neutral gains give out == in bit-identically; the default instance keeps the all-pass.
    {
        const auto x = messen::sinus(440.0, 0.5, 4096);
        std::vector<float> y(4096), r(4096), g(kMaxFrames, 1.0f);
        auto iso = std::make_unique<Isolator>();
        iso->neutral_umgehen(true);
        for (std::size_t p = 0; p < x.size(); p += 256)
            iso->verarbeite(&x[p], &x[p], &y[p], &r[p], 256, g.data(), g.data(), g.data());
        PRUEF(std::memcmp(x.data(), y.data(), x.size() * sizeof(float)) == 0);
        PRUEF(std::memcmp(x.data(), r.data(), x.size() * sizeof(float)) == 0);
        PRUEF(iso->nass() == 0 && iso->morph() == 0);
        const auto ap = durch(x, 1, 1, 1);   // default instance: all-pass, not equal
        PRUEF(std::memcmp(x.data(), ap.data(), x.size() * sizeof(float)) != 0);
    }
    // Switching bypass <-> active is click-free: the largest sample-to-sample step of the output stays within 1.5x the step of the
    // input (sine 100 Hz, amplitude 0.5), also across a gain change in the middle of the stream (kill of the mid band).
    {
        const int N = 32768;
        const auto x = messen::sinus(100.0, 0.5, N);
        std::vector<float> y(N), r(N), g1(kMaxFrames, 1.0f), gk(kMaxFrames, 1.0f);
        std::fill(gk.begin(), gk.end(), 0.0f);
        auto iso = std::make_unique<Isolator>();
        iso->neutral_umgehen(true);
        int phase_wechsel = 0;
        for (int p = 0; p < N; p += 256) {
            const bool aktiv = (p / 8192) % 2 == 1;   // blocks 0-31 neutral, 32-63 active (mid killed), 64-95 neutral, 96-127 active
            const float* gm = aktiv ? gk.data() : g1.data();
            iso->verarbeite(&x[p], &x[p], &y[p], &r[p], 256, g1.data(), gm, g1.data());
            if (p > 0 && aktiv != (((p - 256) / 8192) % 2 == 1)) ++phase_wechsel;
        }
        PRUEF(phase_wechsel == 3);
        double dx = 0.0, dy = 0.0;
        for (int i = 1; i < N; ++i) {
            dx = std::max(dx, static_cast<double>(std::fabs(x[i] - x[i - 1])));
            dy = std::max(dy, static_cast<double>(std::fabs(y[i] - y[i - 1])));
        }
        std::printf("max step in %.5f out %.5f\n", dx, dy);
        PRUEF(dy <= 1.5 * dx);
    }
    // Transition envelope: leaving and entering the bypass must not dip the bass. Tone of amplitude 0.5, bass gain moved by a smoothstep over 480 samples
    // (the 10 ms EQ ramp of the strip) from one steady state to the other. The level of every one-period window stays within 1 dB of the
    // two steady levels (the range between them widened by 1 dB). The old dry/wet crossfade dipped 60-150 Hz by up to 7 dB halfway.
    {
        auto huellkurve_db = [](double f0, float g_von, float g_nach, double& pegel_von, double& pegel_nach, double& tief, double& hoch) {
            const int vor = 24000, zeit = 12000, N = vor + 480 + zeit * 2;
            const auto x = messen::sinus(f0, 0.5, N);
            std::vector<float> gb(N, g_von), eins(N, 1.0f), y(N), r(N);
            for (int i = 0; i < N; ++i) {
                const double u = std::min(1.0, std::max(0.0, (i - vor) / 480.0));
                gb[i] = static_cast<float>(g_von + (g_nach - g_von) * (u * u * (3.0 - 2.0 * u)));
            }
            auto iso = std::make_unique<Isolator>();
            iso->neutral_umgehen(true);
            for (int p = 0; p < N; p += 256) {
                const int n = std::min(256, N - p);
                iso->verarbeite(&x[p], &x[p], &y[p], &r[p], n, &gb[p], &eins[p], &eins[p]);
            }
            const int P = static_cast<int>(48000.0 / f0 + 0.5);
            auto pegel = [&](int a) { return messen::db(messen::rms(y, a, a + P) / (0.5 / std::sqrt(2.0))); };
            pegel_von = pegel(vor - 2 * P);
            pegel_nach = pegel(N - 2 * P);
            tief = 1e9; hoch = -1e9;
            for (int a = vor - 2 * P; a + P <= N; a += P / 4) {
                const double d = pegel(a);
                tief = std::min(tief, d);
                hoch = std::max(hoch, d);
            }
        };
        struct Fall { double f; float von, nach; };
        const float g01 = 1.0116194f, gm1 = 0.8912509f;   // +0.1 dB, -1 dB
        const Fall faelle[] = {{60, 1.0f, g01}, {100, 1.0f, g01}, {150, 1.0f, g01}, {60, g01, 1.0f}, {100, g01, 1.0f}, {150, g01, 1.0f},
                               {500, 1.0f, g01}, {1000, 1.0f, g01}, {4000, 1.0f, g01}, {8000, 1.0f, g01}, {1000, g01, 1.0f}, {4000, g01, 1.0f},
                               {60, 1.0f, gm1}, {100, 1.0f, gm1}, {150, 1.0f, gm1}, {60, gm1, 1.0f}, {100, gm1, 1.0f}, {150, gm1, 1.0f}};
        for (const Fall& fa : faelle) {
            double von, nach, tief, hoch;
            huellkurve_db(fa.f, fa.von, fa.nach, von, nach, tief, hoch);
            std::printf("  %5.0f Hz  g %.4f -> %.4f: steady %.2f -> %.2f dB, window levels %.2f .. %.2f dB\n", fa.f, fa.von, fa.nach, von, nach, tief, hoch);
            PRUEF(tief >= std::min(von, nach) - 1.0);
            PRUEF(hoch <= std::max(von, nach) + 1.0);
        }
        // Control: the old way (crossfade of the dry signal with the all-pass output over 512 samples) dips by far more than 1 dB at 100 Hz.
        {
            const int N = 4096;
            const auto x = messen::sinus(100.0, 0.5, N);
            const auto ap = durch(x, 1.0f, 1.0f, 1.0f);
            double tief = 1e9;
            for (int a = 0; a + 480 <= N; a += 120) {
                double s = 0.0;
                for (int i = a; i < a + 480; ++i) {
                    const double u = std::min(1.0, std::max(0.0, (i - 1800) / 512.0));
                    const double w = u * u * (3.0 - 2.0 * u), o = x[i] + (ap[i] - x[i]) * w;
                    s += o * o;
                }
                if (a >= 1500 && a <= 2400) tief = std::min(tief, messen::db(std::sqrt(s / 480.0) / (0.5 / std::sqrt(2.0))));
            }
            std::printf("  control, old crossfade at 100 Hz: lowest window %.2f dB\n", tief);
            PRUEF(tief < -3.0);
        }
        // Beyond kGrossAbw the plain band sum takes over by a short crossfade: report (no bound) the bass behaviour of a -6 dB cut and a kill.
        for (const double fz : {1000.0, 4000.0}) {   // the other bands while the bass is cut hard: report only (the fast crossfade P -> W)
            double von, nach, tief, hoch;
            huellkurve_db(fz, 1.0f, 0.0f, von, nach, tief, hoch);
            std::printf("  %5.0f Hz while the bass is killed: window levels %.2f .. %.2f dB (steady %.2f)\n", fz, tief, hoch, nach);
        }
        for (const float gz : {0.5011872f, 0.0f}) {
            double von, nach, tief, hoch;
            huellkurve_db(100.0, 1.0f, gz, von, nach, tief, hoch);
            std::printf("  100 Hz  g 1 -> %.4f: steady %.2f -> %.2f dB, window levels %.2f .. %.2f dB\n", gz, von, nach, tief, hoch);
            PRUEF(hoch <= von + 1.5);   // a cut or kill never raises the bass by more than 1.5 dB on the way
        }
    }
    // One band with a different gain: the morph cascade ends exactly in the band sum. Gain 1.0116 on the bass band, white-ish noise, long run:
    // after the morph and the crossfade the output equals the plain all-pass (default instance) at +0.1 dB, sample for sample.
    {
        const int N = 30000;
        std::vector<float> x(N);
        unsigned s = 12345u;
        for (int i = 0; i < N; ++i) { s = s * 1664525u + 1013904223u; x[i] = (static_cast<float>(s >> 8) / 8388608.0f - 1.0f) * 0.3f; }
        std::vector<float> y(N), r(N), y2(N), g1(N, 1.0f), gb(N, 1.0116194f);
        auto a = std::make_unique<Isolator>();
        auto b = std::make_unique<Isolator>();
        a->neutral_umgehen(true);
        for (int p = 0; p < N; p += 256) {
            const int n = std::min(256, N - p);
            a->verarbeite(&x[p], &x[p], &y[p], &r[p], n, &gb[p], &g1[p], &g1[p]);
            b->verarbeite(&x[p], &x[p], &y2[p], &r[p], n, &gb[p], &g1[p], &g1[p]);
        }
        PRUEF(a->morph() == Isolator::kMorph && a->nass() == Isolator::kUebergang);
        double dmax = 0.0;
        for (int i = N - 2000; i < N; ++i) dmax = std::max(dmax, static_cast<double>(std::fabs(y[i] - y2[i])));
        PRUEF(dmax == 0.0);   // settled: the bypass instance runs the very same band sum
        // The cascade itself: its morph state at the end is the all-pass of the bands; checked by leaving W again at neutral gains,
        // where the output must be the (warm) cascade, equal to the all-pass output until the morph runs back.
        std::vector<float> x2(N, 0.0f);
        for (int i = 0; i < N; ++i) x2[i] = x[i];
        std::vector<float> g1b(N, 1.0f), y3(N), y4(N);
        auto c = std::make_unique<Isolator>();
        c->neutral_umgehen(true);
        auto d = std::make_unique<Isolator>();
        for (int p = 0; p < N; p += 256) {
            const int n = std::min(256, N - p);
            if (p < 12000) {   // first 12000 samples with bass +0.1 dB: settle
                c->verarbeite(&x2[p], &x2[p], &y3[p], &r[p], n, &gb[p], &g1[p], &g1[p]);
                d->verarbeite(&x2[p], &x2[p], &y4[p], &r[p], n, &gb[p], &g1[p], &g1[p]);
            } else {
                c->verarbeite(&x2[p], &x2[p], &y3[p], &r[p], n, &g1b[p], &g1[p], &g1[p]);
                d->verarbeite(&x2[p], &x2[p], &y4[p], &r[p], n, &g1b[p], &g1[p], &g1[p]);
            }
        }
        // Right after the gains turn neutral (block at 12032) the warm cascade, blended in over 512 samples, reproduces the all-pass output (the
        // morph back towards the bypass only starts once the blend is done).
        double dm = 0.0;
        for (int i = 12000; i < 12032 + 400; ++i) dm = std::max(dm, static_cast<double>(std::fabs(y3[i] - y4[i])));
        std::printf("  warm cascade vs all-pass right after leaving W: max diff %.3g\n", dm);
        PRUEF(dm < 1e-5);   // cascade == band sum: both are the same all-pass
        PRUEF(c->morph() < Isolator::kMorph);
    }
    // Clamped square, ~126 Hz at 0.9: peak rise through the strip's isolator (bypass option) against the input.
    {
        const int N = 96000;
        std::vector<float> x(N), r(N), g1(N, 1.0f), gb(N, 1.0116194f);
        for (int i = 0; i < N; ++i) x[i] = ((i / 190) % 2) ? 0.9f : -0.9f;
        auto peak = [&](bool umgehen, const std::vector<float>& gt) {
            std::vector<float> y(N);
            auto iso = std::make_unique<Isolator>();
            iso->neutral_umgehen(umgehen);
            for (int p = 0; p < N; p += 256) iso->verarbeite(&x[p], &x[p], &y[p], &r[p], 256, &gt[p], &g1[p], &g1[p]);
            double pk = 0.0;
            for (int i = N - 24000; i < N; ++i) pk = std::max(pk, static_cast<double>(std::fabs(y[i])));
            return pk;
        };
        const double p_neutral = peak(true, g1), p_aktiv = peak(true, gb), p_allpass = peak(false, g1);
        std::printf("square 0.9: peak at neutral %.4f (rise %.3f dB), bass +0.1 dB %.4f (%.2f dB), plain all-pass %.4f (%.2f dB)\n",
                    p_neutral, messen::db(p_neutral / 0.9), p_aktiv, messen::db(p_aktiv / 0.9), p_allpass, messen::db(p_allpass / 0.9));
        PRUEF(p_neutral == 0.9f);                // neutral: no rise at all
        PRUEF(p_allpass > 0.9 * 1.1);            // the all-pass raises the peaks of a square (Gibbs and phase rotation): why the bypass exists
    }
    return pruef::ende();
}

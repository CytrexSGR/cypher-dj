// Shared by render.cpp, render_group.cpp and render_mischung.cpp: the constants, the edit group types and the helpers of the pitch and
// time render of the engine `teilton-2` (split from render.cpp, moved as is). Internal to the noten library; not a public interface.
#pragma once
#include "render.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <memory>

namespace cdj::noten::render_intern {

using Komplex = std::complex<double>;
using Bereiche = std::vector<std::pair<int64_t, int64_t>>;

inline constexpr double PI = 3.14159265358979323846;
inline constexpr double RAMPE_S = 0.020;          // the pitch change is ramped in and out over at most 20 ms
inline constexpr int RAND = 2048;                 // margin of the analysis around a region
inline constexpr double NUR_RAND_S = 0.040;       // incremental: the range around a named note

// time edits (prototype m21_k_teilton.py)
inline constexpr double DEHNUNG_MIN = 0.25, DEHNUNG_MAX = 4.0;   // stretch of a note: new length / detected length
inline constexpr double PRE_S = 0.006, POST_S = 0.012;           // release margins of a time-edited note
inline constexpr double KOPF_S = 0.040;                          // attack after the unvoiced lead that keeps its length
inline constexpr int64_t MESS_MIN = 4096;                        // the shortest range the pitch of a note is measured over (samples)
inline constexpr double RAND_FREI_S = 0.012;                     // the tail that keeps its length after the last voiced frame
inline constexpr double FADE_S = 0.004;                          // fade of h' and cross fade where a note edge was moved in time
inline constexpr double KOPIE_S = 0.008;                         // cross fade between the rate-1 zones and the stretched middle
inline constexpr double LEER_S = 0.010;                          // fade into the silence of a vacated stretch
inline constexpr int NOISE_N = 1024, NOISE_HOP = 256;            // STFT of the noise stretch
inline constexpr int FORM_FENSTER = 47;                          // vibrato and drift: the drift is the centred moving mean over 47 frames
inline constexpr double NOISE_GAIN = 1.0 / 0.75;                 // 1 / sqrt(0.5625): the incoherent addition of the random-phase frames

inline constexpr double MISCH_FENSTER0 = 0.10, MISCH_FENSTER1 = 0.35;   // the part of a note used for the estimate: seconds after its start
inline constexpr size_t MISCH_NMAX = 6;
inline constexpr double MISCH_MIN_ST = 2.5;
inline constexpr double MISCH_GITTER[5] = {0.0, 0.25, 0.5, 0.75, 1.0};
inline constexpr double MISCH_VORTEIL_DB = 2.0;

typedef float v8 __attribute__((vector_size(32)));
inline v8 laden(const float* p) { v8 v; std::memcpy(&v, p, sizeof v); return v; }
inline void speichern(float* p, v8 v) { std::memcpy(p, &v, sizeof v); }

inline double cosRampe(double t) { t = std::clamp(t, 0.0, 1.0); return 0.5 * (1.0 - std::cos(PI * t)); }

inline int rampeSamples() { return static_cast<int>(RAMPE_S * SR); }

/// The pitch deviation of a note split into drift and vibrato (contract notes.md, "Vibrato and drift"; D12 of the strand plan), per
/// frame j0 .. j0 + size - 1 of the curve, in semitones. Empty when the note has no voiced frame.
struct Form {
  int64_t j0 = 0;
  std::vector<double> drift, vib;
};

// ------------------------------------------------------------------------------------------------ edit groups

struct Eintrag {
  int64_t ao = 0, eo = 0;   // old interval in samples (a time edit: with its release margins)
  int64_t an = 0, en = 0;   // new interval (a pitch edit: the old one)
  int64_t kan = 0, ken = 0; // the new interval without the release margins (the overlap check)
  int64_t H = 0, T = 0;     // time edit: head and tail zones (samples) that keep their length
  double st = 0;            // semitone offset
  bool zeit = false;        // the interval moves or changes its length
  int index = 0;            // index of the note in the list (seed of the noise)
  double vibF = 1, driftF = 1;   // vibrato and drift factors (1 = unchanged)
  std::shared_ptr<const Form> form;   // their decomposition; null when neither factor acts

  /// The extra semitone shift (drift_f - 1) * drift + (vib_f - 1) * vibrato at the OLD sample position `pos` (linear between the frames,
  /// held outside the note).
  double formBei(double pos) const {
    const std::vector<double>& d = form->drift;
    const std::vector<double>& v = form->vib;
    const double x = pos / HOP - static_cast<double>(form->j0);
    double dd, vv;
    if (x <= 0.0) { dd = d.front(); vv = v.front(); }
    else if (x >= static_cast<double>(d.size() - 1)) { dd = d.back(); vv = v.back(); }
    else {
      const size_t m = static_cast<size_t>(x);
      const double l = x - static_cast<double>(m);
      dd = d[m] + l * (d[m + 1] - d[m]);
      vv = v[m] + l * (v[m + 1] - v[m]);
    }
    return (driftF - 1.0) * dd + (vibF - 1.0) * vv;
  }
};

struct Gruppe {
  std::vector<Eintrag> it;
  int64_t r0 = 0, r1 = 0;
};

inline int64_t samples(double s) { return static_cast<int64_t>(std::nearbyint(s * SR)); }

std::vector<Eintrag> eintraege(const std::vector<AudioNote>& liste, int64_t n, const Kurve& k);   // render.cpp
bool gruppiere(const std::vector<Eintrag>& items, std::vector<Gruppe>& gr);                            // render.cpp
std::vector<double> rampen(const Gruppe& g, int w);                                                    // render.cpp

/// Renders one group (pitch edits only / with at least one time edit) into `aus`; false on SIGTERM. Both in render_group.cpp.
bool rendereGruppe(const Stereo& x, const Teiltoene& an, const Gruppe& g, double mischung, Stereo& aus);
bool rendereGruppeZeit(const Stereo& x, const Teiltoene& an, const Gruppe& g, double mischung, Stereo& aus);

}  // namespace cdj::noten::render_intern

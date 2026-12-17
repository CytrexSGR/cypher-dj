// cdj_noten: note fit for short low notes (engine `teilton-3`, BERICHT_teilton3.md sections 5 and 6.2, gate per frame). In the render only: the pitch
// curve file, `analyse`, `segment` and `pruefe` do not use it.
#pragma once
#include <cstdint>
#include <vector>

#include "intern.h"

namespace cdj::noten {

/// Result of one comb frame: the refined pitch in Hz and the salience (harmonic share of the comb energy, 0..1).
struct Kamm {
  double f = 0;
  double salienz = 0;
};

/// The comb frame centred at sample `centre` of `mono` at the expected pitch `f_erw` (Hz): the harmonic comb sum (k = 1..K, K
/// up to 12 within 5 kHz) is maximised over +-300 cents (coarse grid of 4 cents on an 8 times zero padded spectrum, then exact DFT on a 2
/// cent grid within +-16 cents, parabolic peak), over itself plus the same sum half way between the harmonics. Window: Hann of four periods
/// of f_erw, 1024 to 6144 samples. Salience 0 (and f = f_erw) when the window is silent (samples outside `mono` are zero; `versatz`: the
/// source sample of mono[0]), or the coarse maximum is on the edge of the range. A port of `_kamm_rahmen` of m21_k_teilton.py.
Kamm kammRahmen(const std::vector<double>& mono, int64_t centre, double f_erw, int64_t versatz = 0);

/// The salience of `kammRahmen`.
double kammSalienz(const std::vector<double>& mono, int64_t centre, double f_erw, int64_t versatz = 0);

/// The note fit of one edited note [qa, qe) seconds with the note pitch `qton` (float MIDI): if the curve is voiced in less than 75 % of the
/// note's frames, the frames are measured (every second frame from ceil(qa sr / hop), at most 64 of them, the step grows for longer notes) and
/// an UNVOICED curve frame takes the result of the nearest measured frame when its comb salience at the note pitch is at least 0.8 and its
/// measured pitch is within 100 cents of the note pitch: it gets that measured pitch (the fit follows the real pitch of the signal). Frames
/// that fail stay unvoiced; voiced frames are never changed. `mono` is the mean of the channels over the samples [versatz, versatz + mono.size())
/// of the source (the window of a frame must lie inside it or in the zeros outside the source: versatz <= qa sr - 3200 and the end at least
/// 3200 samples after qe sr, or the file edges). True when the curve changed.
bool fuelleNote(Kurve& k, const std::vector<double>& mono, int64_t versatz, double qa, double qe, double qton);

}  // namespace cdj::noten

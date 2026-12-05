// Tempo map task 4: the offline render plays the tempo map of the playback (INTERFACES.md 4.11, spec D2).
//
// The render builds its Kern with RenderAuftrag::bpm (the tempo at von_beat) and loads the playback; the arming of task 2 (arr_tempo_map.h) puts the map on the
// clock, so the frames and the music follow it with no render code of their own. Fixture: the acceptance map (base 120, step to 140 at 64, ramp to 100 over 32 beats
// from 96, ramp to 150 over 16 beats from 160) and one audio track with a one-frame impulse at every project beat 0..200 (an impulse is the exact onset of a note: it has no attack).
//   (a) von 0, bis 200: the onset of every beat lies within one block of sample_at(beat) of the reference clock, and `frames` is the map integral of [von, bis)
//   (b) von 80 (inside the 140 plateau), bpm 140 = the tempo at von_beat, bis 170: the same against the reference clock shifted to von; the ramps lie inside the range
//   (c) the counter-check start (the arming happened before `frames` is computed): case (a)'s frames are not the base-tempo ones (a render that ignored the map
//       would give 200 beats at 120 BPM = 4 800 000 frames)
// The playback without the key renders bit-identical to before: test_render_produktion_bitgleich (not repeated here).
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <string>
#include <vector>

#include "arr_file.h"
#include "cypherdj/arr_playback.h"
#include "cypherdj/render.h"
#include "cypherdj/clock.h"
#include "check.h"

namespace {

const char* KARTE = "{\"basis_bpm\":120,\"punkte\":[[64,140],[96,100,32],[160,150,16]]}";

cdj::Karte referenz() {
  cdj::Karte k(120.0, 0);
  PRUEF(k.rampe(64.0, 140.0, 1.0) && k.rampe(96.0, 100.0, 32.0) && k.rampe(160.0, 150.0, 16.0));
  return k;
}

// the onsets of the impulse train: runs of samples above a fifth of the peak, one onset per run (a run ends after 2000 quiet samples)
std::vector<int64_t> einsaetze(const cdj::RenderErgebnis& e) {
  float spitze = 0.0f;
  for (const float v : e.l) spitze = std::max(spitze, std::fabs(v));
  std::vector<int64_t> r;
  int64_t letzter = -100000;
  for (size_t i = 0; i < e.l.size(); ++i) {
    if (std::fabs(e.l[i]) <= 0.2f * spitze) continue;
    if (static_cast<int64_t>(i) - letzter > 2000) r.push_back(static_cast<int64_t>(i));
    letzter = static_cast<int64_t>(i);
  }
  return r;
}

cdj::RenderErgebnis lauf(arrdatei::Ordner& o, int nr, double von, double bis, double bpm) {
  cdj::RenderAuftrag r;
  r.arr_ordner = o.pfad;
  r.nr = nr;
  r.von_beat = von;
  r.bis_beat = bis;
  r.bpm = bpm;
  r.quantum = 256;
  r.regler_projekt = true;
  return cdj::rendere(r);
}

}  // namespace

int main() {
  arrdatei::Ordner o("test_render_tempo_karte");
  const std::string sha = o.impuls('a', 4000);
  std::string clips;
  for (int b = 0; b <= 200; ++b) clips += std::string(b ? "," : "") + o.clip(("c" + std::to_string(b)).c_str(), b, 0.25, sha, 4000);
  const std::string sp = "{\"nr\":1,\"art\":\"audio\",\"clips\":[" + clips + "]}";
  o.roh(1, std::string("{\"format\":\"cypherdj-arr/2\",\"nr\":1,\"tempo_karte\":") + KARTE + ",\"spuren\":[" + sp + "]}");
  const cdj::Karte ref = referenz();
  const int N = 256;
  {  // (a) the whole map from beat 0
    const cdj::RenderErgebnis e = lauf(o, 1, 0.0, 200.0, 120.0);
    PRUEF(e.fehler.empty());
    if (!e.fehler.empty()) std::printf("a: %s %s\n", e.fehler.c_str(), e.meldung.c_str());
    const int64_t soll = std::llround(ref.sample_at(200.0));
    std::printf("a: frames %lld, the map integral %lld (the base tempo would give 4800000)\n", (long long)e.frames, (long long)soll);
    PRUEF(std::llabs(e.frames - soll) <= 1);
    PRUEF(e.frames != 4800000);   // (c)
    const std::vector<int64_t> on = einsaetze(e);
    PRUEF(on.size() == 200);   // beats 0..199: the clip of beat 200 starts at the end of the range
    int64_t schlimmst = 0;
    for (size_t b = 0; b < on.size(); ++b) {
      const int64_t s = std::llround(ref.sample_at(static_cast<double>(b)));
      schlimmst = std::max<int64_t>(schlimmst, std::llabs(on[b] - s));
      PRUEF(std::llabs(on[b] - s) <= N);
    }
    std::printf("a: %zu onsets, worst deviation from sample_at(beat) %lld samples (limit %d)\n", on.size(), (long long)schlimmst, N);
  }
  {  // (b) von 80, the tempo there is 140
    const cdj::RenderErgebnis e = lauf(o, 1, 80.0, 170.0, 140.0);
    PRUEF(e.fehler.empty());
    if (!e.fehler.empty()) std::printf("b: %s %s\n", e.fehler.c_str(), e.meldung.c_str());
    const double s80 = ref.sample_at(80.0);
    const int64_t soll = std::llround(ref.sample_at(170.0) - s80);
    std::printf("b: frames %lld, the map integral of [80, 170) %lld\n", (long long)e.frames, (long long)soll);
    PRUEF(std::llabs(e.frames - soll) <= 1);
    const std::vector<int64_t> on = einsaetze(e);
    PRUEF(on.size() == 90);
    int64_t schlimmst = 0;
    for (size_t i = 0; i < on.size(); ++i) {
      const int64_t s = std::llround(ref.sample_at(80.0 + static_cast<double>(i)) - s80);
      schlimmst = std::max<int64_t>(schlimmst, std::llabs(on[i] - s));
      PRUEF(std::llabs(on[i] - s) <= N);
    }
    std::printf("b: %zu onsets, worst deviation %lld samples (limit %d)\n", on.size(), (long long)schlimmst, N);
  }
  {  // (d) a full map of ARR_TEMPO_KARTE_MAX entries: every ramp is armed before `frames` is computed (the render has no hand, so no segments are held back)
    std::string punkte;
    cdj::Karte ref31(120.0, 0);
    for (int i = 0; i < cdj::ARR_TEMPO_KARTE_MAX; ++i) {
      const double beat = 6.0 * (i + 1), bpm = (i % 2) ? 120.0 : 150.0;
      punkte += std::string(i ? "," : "") + "[" + std::to_string(beat) + "," + std::to_string(bpm) + ",1]";
      PRUEF(ref31.rampe(beat, bpm, 1.0));
    }
    arrdatei::Ordner o2("test_render_tempo_karte_voll");
    const std::string sha2 = o2.impuls('a', 4000);
    const std::string sp2 = "{\"nr\":1,\"art\":\"audio\",\"clips\":[" + o2.clip("c0", 0, 0.25, sha2, 4000) + "]}";
    o2.roh(1, std::string("{\"format\":\"cypherdj-arr/2\",\"nr\":1,\"tempo_karte\":{\"basis_bpm\":120,\"punkte\":[") + punkte + "]},\"spuren\":[" + sp2 + "]}");
    const cdj::RenderErgebnis e = lauf(o2, 1, 0.0, 200.0, 120.0);
    PRUEF(e.fehler.empty());
    if (!e.fehler.empty()) std::printf("d: %s %s\n", e.fehler.c_str(), e.meldung.c_str());
    const int64_t soll = std::llround(ref31.sample_at(200.0));
    std::printf("d: frames %lld, the map integral with %d entries %lld\n", (long long)e.frames, cdj::ARR_TEMPO_KARTE_MAX, (long long)soll);
    PRUEF(std::llabs(e.frames - soll) <= 1);
  }
  PRUEF_ENDE();
}

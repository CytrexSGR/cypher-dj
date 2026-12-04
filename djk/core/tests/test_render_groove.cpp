// Groove task 4 (plan 2026-12-04 midi-groove-stage): the offline render of a track with midi.groove equals the same groove written by hand.
//   A  16 notes of one pitch on 1/16, length 1/16, midi {groove {swing 66, raster 0.25, humanise 0}}
//   B  the same notes, the odd ones moved by hand to beat + 0.08 and cut at the next note, no midi
//   C  A without midi
// A equals B sample for sample (FNV over L then R), differs from C, is deterministic and carries signal. A second pair: A with Humanise 20 ms
// renders twice identical and differs from the plain swing. The tail of A covers the last delayed note.
// Call: test_render_groove
#include <cstdio>
#include <string>

#include "arr_file.h"
#include "cypherdj/render.h"
#include "check.h"

namespace {

constexpr int STEPS = 16;
constexpr double RASTER = 0.25;
constexpr double VERSATZ = 0.08;   // 66 % swing of a 1/16 pair: 2 * 0.25 * 0.66 - 0.25 beats

uint64_t fnv(const std::vector<float>& v, uint64_t h) {
  const auto* b = reinterpret_cast<const uint8_t*>(v.data());
  for (size_t i = 0; i < v.size() * sizeof(float); ++i) {
    h ^= b[i];
    h *= 1099511628211ULL;
  }
  return h;
}

uint64_t hash(const cdj::RenderErgebnis& e) { return fnv(e.r, fnv(e.l, 1469598103934665603ULL)); }

// one RB-338 track; moved: odd notes at beat + VERSATZ, length cut at the next note; midi: the "midi" member (empty: none)
std::string spur(bool bewegt, const std::string& midi) {
  std::string s;
  char b[200];
  for (int i = 0; i < STEPS; ++i) {
    const bool odd = (i % 2) == 1;
    const double beat = i * RASTER + (bewegt && odd ? VERSATZ : 0.0);
    // an odd note is cut at the next start (the next even note, unmoved); the last note has no successor and keeps its length
    const double laenge = bewegt && odd && i + 1 < STEPS ? RASTER - VERSATZ : RASTER;
    std::snprintf(b, sizeof b, "%s{\"id\":\"c1/n%d\",\"beat\":%.17g,\"laenge\":%.17g,\"ton\":42,\"vel\":100}", i ? "," : "", i + 1, beat, laenge);
    s += b;
  }
  return "{\"nr\":1,\"art\":\"intern\",\"geraet\":\"rb338\",\"parameter\":{\"cutoff\":0.6,\"resonanz\":0.3},\"noten\":[" + s + "]" +
         (midi.empty() ? "" : ",\"midi\":" + midi) + "}";
}

cdj::RenderErgebnis render(const std::string& spur_json, const char* name) {
  arrdatei::Ordner o(name);
  o.wiedergabe2(1, spur_json, "");   // format /2: the midi member exists only there
  cdj::RenderAuftrag r;
  r.arr_ordner = o.pfad;
  r.nr = 1;
  r.von_beat = 0.0;
  r.bis_beat = 8.0;   // two bars: the notes fill the first beats, the rest is the tail
  r.bpm = 128.0;
  r.regler_projekt = true;
  return cdj::rendere(r);
}

// summed energy of the left channel in [von, bis)
double energie(const cdj::RenderErgebnis& e, size_t von, size_t bis) {
  double s = 0.0;
  for (size_t i = von; i < bis && i < e.l.size(); ++i) s += static_cast<double>(e.l[i]) * e.l[i];
  return s;
}

}  // namespace

int main() {
  const std::string swing = "{\"groove\":{\"swing\":66,\"raster\":0.25,\"humanise\":0}}";
  const std::string hum = "{\"groove\":{\"swing\":66,\"raster\":0.25,\"humanise\":20}}";
  const cdj::RenderErgebnis a = render(spur(false, swing), "test_render_groove_a");
  const cdj::RenderErgebnis b = render(spur(true, ""), "test_render_groove_b");
  const cdj::RenderErgebnis c = render(spur(false, ""), "test_render_groove_c");
  std::printf("A '%s' peak %.4f, B '%s' peak %.4f, C '%s' peak %.4f\n", a.fehler.c_str(), a.spitze, b.fehler.c_str(), b.spitze, c.fehler.c_str(), c.spitze);
  PRUEF(a.fehler.empty() && b.fehler.empty() && c.fehler.empty());
  PRUEF(a.spitze > 0.01f && b.spitze > 0.01f && c.spitze > 0.01f);   // a hash over silence pins nothing
  PRUEF(a.frames == 8 * 22500 && a.l.size() == b.l.size() && a.l.size() == c.l.size());
  PRUEF(hash(a) == hash(b));   // the groove render is the hand-moved notes
  PRUEF(a.l == b.l && a.r == b.r);
  PRUEF(hash(a) != hash(c));   // the stage moves something
  PRUEF(hash(render(spur(false, swing), "test_render_groove_a2")) == hash(a));   // deterministic

  // the tail covers the last delayed note: its ON at beat 3.75 + 0.08 = 3.83 (86175 samples); the render holds signal after it
  const size_t spaet = static_cast<size_t>(3.83 * 22500) + 2000;
  PRUEF(energie(a, spaet, spaet + 4000) > 0.0);
  PRUEF(a.l.size() > spaet + 4000);

  // Humanise 20 ms: deterministic, and not the plain swing
  const cdj::RenderErgebnis h1 = render(spur(false, hum), "test_render_groove_h1");
  const cdj::RenderErgebnis h2 = render(spur(false, hum), "test_render_groove_h2");
  PRUEF(h1.fehler.empty() && h1.spitze > 0.01f);
  PRUEF(hash(h1) == hash(h2) && h1.l == h2.l);
  PRUEF(hash(h1) != hash(a));
  PRUEF_ENDE();
}

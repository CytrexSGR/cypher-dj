// Role offset per track and pink Humanise in the offline render (feat humanize-rosa). The render goes through the same note scheduling as live play.
//   A  8 notes of one pitch from beat 1, track key versatz_ms +6 (288 samples at 48 kHz)
//   B  the same notes moved by hand to beat + 288 / 22500, no versatz_ms: A equals B sample for sample
//   C  the plain notes; A differs from C. Early offset: versatz_ms -3 equals the notes moved by -144 samples.
//   D  a rejected value (versatz_ms 60) and a versatz_ms on an audio-less wrong key are refused by the loader
//   E  pink Humanise 20 ms and velocity 30: renders twice identical, differs from white and from the plain stage, another seed (saat) differs
// Notes carry velocity 118: the RB-338 accent starts at 120, so the velocity move of E can flip it and show in the render.
// 128 BPM, 48 kHz: one beat = 22500 samples.
// Call: test_render_versatz
#include <cstdio>
#include <string>

#include "arr_file.h"
#include "cypherdj/render.h"
#include "check.h"

namespace {

constexpr int NOTEN = 8;

uint64_t fnv(const std::vector<float>& v, uint64_t h) {
  const auto* b = reinterpret_cast<const uint8_t*>(v.data());
  for (size_t i = 0; i < v.size() * sizeof(float); ++i) {
    h ^= b[i];
    h *= 1099511628211ULL;
  }
  return h;
}
uint64_t hash(const cdj::RenderErgebnis& e) { return fnv(e.r, fnv(e.l, 1469598103934665603ULL)); }

// one RB-338 track: notes at beat 1 + i/2 + shift_samples / 22500, `extra` = more members of the track object (versatz_ms, midi)
std::string spur(int64_t schub_samples, const std::string& extra) {
  std::string s;
  char b[200];
  for (int i = 0; i < NOTEN; ++i) {
    const double beat = 1.0 + 0.5 * i + static_cast<double>(schub_samples) / 22500.0;
    std::snprintf(b, sizeof b, "%s{\"id\":\"c1/n%d\",\"beat\":%.17g,\"laenge\":0.25,\"ton\":42,\"vel\":118}", i ? "," : "", i + 1, beat);
    s += b;
  }
  return "{\"nr\":1,\"art\":\"intern\",\"geraet\":\"rb338\",\"parameter\":{\"cutoff\":0.6,\"resonanz\":0.3,\"accent\":0.9},\"noten\":[" + s + "]" + extra + "}";
}

cdj::RenderErgebnis render(const std::string& spur_json, const char* name) {
  arrdatei::Ordner o(name);
  o.wiedergabe2(1, spur_json, "");
  cdj::RenderAuftrag r;
  r.arr_ordner = o.pfad;
  r.nr = 1;
  r.von_beat = 0.0;
  r.bis_beat = 8.0;
  r.bpm = 128.0;
  r.regler_projekt = true;
  return cdj::rendere(r);
}

// first sample whose magnitude exceeds a small threshold
size_t erstes_signal(const cdj::RenderErgebnis& e) {
  for (size_t i = 0; i < e.l.size(); ++i)
    if (e.l[i] > 1e-4f || e.l[i] < -1e-4f) return i;
  return e.l.size();
}

// one note at `beat` (id n1), track extra members
std::string spur1(double beat, const std::string& extra) {
  char b[200];
  std::snprintf(b, sizeof b, "{\"id\":\"c1/n1\",\"beat\":%.17g,\"laenge\":0.25,\"ton\":42,\"vel\":118}", beat);
  return std::string("{\"nr\":1,\"art\":\"intern\",\"geraet\":\"rb338\",\"parameter\":{\"cutoff\":0.6,\"resonanz\":0.3,\"accent\":0.9},\"noten\":[") + b + "]" + extra + "}";
}

cdj::RenderErgebnis render_ab(const std::string& spur_json, const char* name, double von) {
  arrdatei::Ordner o(name);
  o.wiedergabe2(1, spur_json, "");
  cdj::RenderAuftrag r;
  r.arr_ordner = o.pfad;
  r.nr = 1;
  r.von_beat = von;
  r.bis_beat = von + 4.0;
  r.bpm = 128.0;
  r.regler_projekt = true;
  return cdj::rendere(r);
}

}  // namespace

int main() {
  const cdj::RenderErgebnis a = render(spur(0, ",\"versatz_ms\":6"), "test_render_versatz_a");
  const cdj::RenderErgebnis b = render(spur(288, ""), "test_render_versatz_b");
  const cdj::RenderErgebnis c = render(spur(0, ""), "test_render_versatz_c");
  std::printf("A '%s' peak %.4f, B '%s' peak %.4f, C '%s' peak %.4f\n", a.fehler.c_str(), a.spitze, b.fehler.c_str(), b.spitze, c.fehler.c_str(), c.spitze);
  PRUEF(a.fehler.empty() && b.fehler.empty() && c.fehler.empty());
  PRUEF(a.spitze > 0.01f && b.spitze > 0.01f && c.spitze > 0.01f);
  PRUEF(a.l.size() == c.l.size() && b.l.size() == c.l.size());
  PRUEF(hash(a) == hash(b) && a.l == b.l && a.r == b.r);   // +6 ms is the hand-moved notes, 288 samples
  PRUEF(hash(a) != hash(c));
  const size_t fa = erstes_signal(a), fc = erstes_signal(c);
  std::printf("first signal: plain %zu, +6 ms %zu\n", fc, fa);
  PRUEF(fc >= 22500 && fa == fc + 288);   // by exactly the right number of samples

  // early: -3 ms = 144 samples
  const cdj::RenderErgebnis e1 = render(spur(0, ",\"versatz_ms\":-3"), "test_render_versatz_e1");
  const cdj::RenderErgebnis e2 = render(spur(-144, ""), "test_render_versatz_e2");
  PRUEF(e1.fehler.empty() && e2.fehler.empty() && e1.spitze > 0.01f);
  PRUEF(hash(e1) == hash(e2) && e1.l == e2.l);
  PRUEF(erstes_signal(e1) + 144 == fc);
  // no offset key and an explicit 0 are the same render
  PRUEF(hash(render(spur(0, ",\"versatz_ms\":0"), "test_render_versatz_z")) == hash(c));

  // the loader refuses values outside -50..50 and a non-number
  PRUEF(!render(spur(0, ",\"versatz_ms\":60"), "test_render_versatz_x1").fehler.empty());
  PRUEF(!render(spur(0, ",\"versatz_ms\":\"6\""), "test_render_versatz_x2").fehler.empty());

  // pink Humanise 20 ms with a velocity move
  auto stufe = [](const char* art, int vel, int saat) {
    return std::string(",\"midi\":{\"groove\":{\"swing\":50,\"raster\":0.25,\"humanise\":20,\"art\":\"") + art + "\",\"vel\":" + std::to_string(vel) +
           "},\"saat\":" + std::to_string(saat) + "}";
  };
  const cdj::RenderErgebnis r1 = render(spur(0, stufe("rosa", 30, 7)), "test_render_versatz_r1");
  const cdj::RenderErgebnis r2 = render(spur(0, stufe("rosa", 30, 7)), "test_render_versatz_r2");
  const cdj::RenderErgebnis r3 = render(spur(0, stufe("rosa", 30, 8)), "test_render_versatz_r3");
  const cdj::RenderErgebnis w1 = render(spur(0, stufe("weiss", 30, 7)), "test_render_versatz_w1");
  const cdj::RenderErgebnis p0 = render(spur(0, stufe("rosa", 0, 7)), "test_render_versatz_p0");
  PRUEF(r1.fehler.empty() && r1.spitze > 0.01f && w1.fehler.empty() && p0.fehler.empty());
  PRUEF(hash(r1) == hash(r2) && r1.l == r2.l);   // same seed, same export
  PRUEF(hash(r1) != hash(r3));                   // another seed
  PRUEF(hash(r1) != hash(w1));                   // pink is not white
  PRUEF(hash(r1) != hash(p0));                   // the velocity move is heard
  PRUEF(hash(p0) != hash(c));                    // the timing move is heard

  // F  an early offset never loses the first hit: a note on the very first beat of the render (and of a render that starts at beat 2) still sounds
  for (double von : {0.0, 2.0}) {
    const cdj::RenderErgebnis n0 = render_ab(spur1(von, ""), "test_render_versatz_f0", von);
    const cdj::RenderErgebnis n1 = render_ab(spur1(von, ",\"versatz_ms\":-3"), "test_render_versatz_f1", von);
    const cdj::RenderErgebnis n2 = render_ab(spur1(von, ",\"versatz_ms\":6"), "test_render_versatz_f2", von);
    std::printf("note on the first beat %.0f: plain peak %.4f, -3 ms %.4f, +6 ms %.4f\n", von, n0.spitze, n1.spitze, n2.spitze);
    PRUEF(n0.spitze > 0.01f && n1.spitze > 0.01f && n2.spitze > 0.01f);
    PRUEF(n1.spitze > 0.5f * n0.spitze);
  }

  // G  under swing the offset stays a constant shift (the stage works on the logical place of a note), on and off the swung step
  const std::string gr = ",\"midi\":{\"groove\":{\"swing\":66,\"raster\":0.25,\"humanise\":0},\"saat\":1}";
  for (double beat : {1.0, 1.25, 1.5}) {
    const long base = static_cast<long>(erstes_signal(render_ab(spur1(beat, gr), "test_render_versatz_g0", 0.0)));
    for (int ms : {6, -3}) {
      const long f = static_cast<long>(erstes_signal(render_ab(spur1(beat, gr + ",\"versatz_ms\":" + std::to_string(ms)), "test_render_versatz_g1", 0.0)));
      std::printf("swing 66, note beat %.2f, %+d ms: shift %+ld samples (expected %+d)\n", beat, ms, f - base, ms * 48);
      PRUEF(f - base == ms * 48);
    }
  }
  // H  a hit that an early offset pulls in front of the transport entry is clamped to the entry; under swing it still sounds AT the entry, exactly as without the offset
  //    (the swing warp must not stretch the clamped distance into a late hit). Notes on the first beat, from beat 0 and from beat 2, -3 ms and -50 ms.
  for (double von : {0.0, 2.0}) {
    const long base = static_cast<long>(erstes_signal(render_ab(spur1(von, gr), "test_render_versatz_h0", von)));
    for (int ms : {-3, -50}) {
      const long f = static_cast<long>(erstes_signal(render_ab(spur1(von, gr + ",\"versatz_ms\":" + std::to_string(ms)), "test_render_versatz_h1", von)));
      std::printf("swing 66, first note at the entry (beat %.0f), %+d ms: first signal %ld, without the offset %ld\n", von, ms, f, base);
      PRUEF(f == base);
    }
  }
  PRUEF_ENDE();
}

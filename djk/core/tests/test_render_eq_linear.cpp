// Strand 13 slice 5 (task 5.2): the export with a linear-phase EQ stage. The render designs the filter on its own thread of control (synchronous design), so the export does not
// depend on timing, and it skips the 2048 samples of delay like any other stage latency.
//  1 vorhalt (an impulse through a linear stage sits at the same file sample as without the stage; pdc_latenz is 2048),
//  2 pegel_und_paritaet (a 440 Hz sine through a Bell +6 dB at 440 Hz: the last second is 6 dB (within 0.5 dB) above the export without the stage; two renders of the same quantum are bit-equal; the quanta 128, 480 and 1024
//    differ from 256 by FFT rounding only, below 1e-5).
// No mutation for the synchronous design: the render lets the stages settle on silence before the music, so the design thread is in time anyway (measured); the synchronous design removes the race, it is not what turns this test red.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

#include "arr_file.h"
#include "cypherdj/render.h"
#include "check.h"

namespace {

std::string spur(const arrdatei::Ordner& o, const std::string& sha, bool mit_stufe) {
  std::string s = "{\"nr\":1,\"art\":\"audio\",\"clips\":[" + o.clip("c1", 0.0, 16.0, sha, 400000) + "]";
  if (mit_stufe) s += ",\"chain\":[{\"art\":\"eq\",\"slot\":1,\"an\":true,\"linear\":true}]";
  return s + "}";
}

cdj::RenderErgebnis render(const std::string& ordner, const std::vector<cdj::SpurRegler>& regler, int quantum, double bis_beat) {
  cdj::RenderAuftrag r;
  r.arr_ordner = ordner;
  r.nr = 1;
  r.von_beat = 0.0;
  r.bis_beat = bis_beat;
  r.bpm = 128.0;
  r.quantum = quantum;
  r.regler_projekt = true;
  r.spur_regler = regler;
  r.abgriff = cdj::RenderAbgriff::produktion;
  return cdj::rendere(r);
}

double rms(const std::vector<float>& v, size_t von, size_t bis) {
  double q = 0.0;
  for (size_t i = von; i < bis; ++i) q += static_cast<double>(v[i]) * v[i];
  return std::sqrt(q / static_cast<double>(bis - von));
}

}  // namespace

int main() {
  {  // 1 vorhalt
    arrdatei::Ordner o("test_render_eq_linear1");
    const std::string imp = o.impuls('e', 400000);
    auto projekt = [&](bool mit) { o.roh(1, "{\"format\":\"cypherdj-arr/2\",\"nr\":1,\"spuren\":[" + spur(o, imp, mit) + "]}"); };
    auto pos = [](const cdj::RenderErgebnis& e) {
      int64_t p = -1;
      float m = 0.0f;
      for (size_t i = 0; i < e.l.size(); ++i)
        if (std::fabs(e.l[i]) > m) { m = std::fabs(e.l[i]); p = static_cast<int64_t>(i); }
      return p;
    };
    projekt(false);
    const cdj::RenderErgebnis ohne = render(o.pfad, {}, 256, 8.0);
    projekt(true);
    const cdj::RenderErgebnis mit = render(o.pfad, {{"ins/eq/1/an", 1.0f}}, 256, 8.0);
    if (!ohne.fehler.empty() || !mit.fehler.empty()) std::fprintf(stderr, "render: %s %s | %s %s\n", ohne.fehler.c_str(), ohne.meldung.c_str(), mit.fehler.c_str(), mit.meldung.c_str());
    PRUEF(ohne.fehler.empty() && mit.fehler.empty());
    std::printf("1: no stage: impulse at file sample %lld (pdc %d); linear stage: impulse at %lld (pdc %d)\n", static_cast<long long>(pos(ohne)), ohne.pdc_latenz, static_cast<long long>(pos(mit)),
                mit.pdc_latenz);
    PRUEF(ohne.pdc_latenz == 0);
    PRUEF(mit.pdc_latenz == 2048);
    PRUEF(std::fabs(ohne.l[static_cast<size_t>(pos(ohne))]) > 0.5f);
    PRUEF(pos(mit) == pos(ohne));
    PRUEF(std::fabs(mit.l[static_cast<size_t>(pos(mit))]) > 0.5f * std::fabs(ohne.l[static_cast<size_t>(pos(ohne))]));   // the impulse comes out (flat bands), not as a smear
  }

  {  // 2 pegel_und_paritaet
    arrdatei::Ordner o("test_render_eq_linear2");
    const std::string a = o.sinus('a', 400000, 440.0, 0.30f);
    const std::vector<cdj::SpurRegler> regler = {{"ins/eq/1/an", 1.0f},   {"ins/eq/1/b1/an", 1.0f},   {"ins/eq/1/b1/typ", 0.0f},
                                                 {"ins/eq/1/b1/freq", 440.0f}, {"ins/eq/1/b1/gain", 6.0f}, {"ins/eq/1/b1/q", 1.0f}};
    o.roh(1, "{\"format\":\"cypherdj-arr/2\",\"nr\":1,\"spuren\":[" + spur(o, a, false) + "]}");
    const cdj::RenderErgebnis ohne = render(o.pfad, {}, 256, 16.0);
    o.roh(1, "{\"format\":\"cypherdj-arr/2\",\"nr\":1,\"spuren\":[" + spur(o, a, true) + "]}");
    const cdj::RenderErgebnis ref = render(o.pfad, regler, 256, 16.0);
    PRUEF(ohne.fehler.empty() && ref.fehler.empty());
    PRUEF(ohne.l.size() > 96000 && ref.l.size() == ohne.l.size());
    const size_t n = ref.l.size();
    const double db = 20.0 * std::log10(rms(ref.l, n - 48000, n) / std::max(rms(ohne.l, n - 48000, n), 1e-12));
    std::printf("2: last second: %.3f dB above the export without the stage (rms %.4f vs %.4f)\n", db, rms(ref.l, n - 48000, n), rms(ohne.l, n - 48000, n));
    PRUEF(rms(ohne.l, n - 48000, n) > 0.05);   // the sine is in the file (positive control)
    PRUEF(std::fabs(db - 6.0) < 0.5);
    const cdj::RenderErgebnis zwei = render(o.pfad, regler, 256, 16.0);
    PRUEF(zwei.fehler.empty() && zwei.frames == ref.frames && std::memcmp(zwei.l.data(), ref.l.data(), sizeof(float) * n) == 0 && std::memcmp(zwei.r.data(), ref.r.data(), sizeof(float) * n) == 0);
    // another quantum starts the music at another phase against the engine's 256-sample partition: the FFT rounding then differs in the last bit (about 2e-7), the filter itself does not
    for (int q : {128, 480, 1024}) {
      const cdj::RenderErgebnis x = render(o.pfad, regler, q, 16.0);
      PRUEF(x.fehler.empty() && x.frames == ref.frames);
      double m = 0.0;
      for (size_t i = 0; i < n && i < x.l.size(); ++i) m = std::max(m, std::fabs(static_cast<double>(x.l[i]) - ref.l[i]));
      std::printf("2: quantum %d against 256: largest difference %.2e\n", q, m);
      PRUEF(m < 1e-5);   // -100 dB against the peak 0.6
    }
  }
  PRUEF_ENDE();
}

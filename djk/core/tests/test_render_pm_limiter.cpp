// Export finding 13: the render reports the gain reduction of the production master limiter (the `lim` stage on the PM chain), not only the set limiter behind the tap.
// One track with a 0.25 sine (-12 dBFS peak, -15 dB at the PM after the -3 dB centre pan law) feeds the PM chain [utility, lim]; the limiter ceiling is -6 dB.
// The utility gain is the knob of the finding: +12 dB drives the limiter by about 3 dB, +13.5 dB by about 4.5 dB, so the two numbers must differ by about the
// 1.5 dB of the gain step (the old limiter_db_max, the set limiter behind the tap, did not move).
// Also: with no lim stage on the PM the fields are 0 and pm_limiter_stufen is 0; a quiet gain (0 dB) gives no reduction; p95 never exceeds max.
#include <cmath>
#include <cstdio>
#include <fstream>
#include <string>
#include <vector>

#include "arr_file.h"
#include "cypherdj/render.h"
#include "check.h"

int main() {
  arrdatei::Ordner o("test_render_pm_limiter");
  const int64_t frames = 400000;
  const std::string sha(64, 'b');
  {
    std::vector<float> d(static_cast<size_t>(frames) * 2);
    const double w = 2.0 * 3.14159265358979323846 * 220.0 / 48000.0;
    for (int64_t f = 0; f < frames; ++f) d[2 * f] = d[2 * f + 1] = static_cast<float>(0.25 * std::sin(w * static_cast<double>(f)));
    std::ofstream(o.pfad + "/audio/" + sha + ".f32", std::ios::binary).write(reinterpret_cast<const char*>(d.data()), static_cast<std::streamsize>(d.size() * sizeof(float)));
  }
  const std::string clip = o.clip("c1", 0.0, 8.0, sha, frames);
  const auto schreibe = [&](int64_t nr, const std::string& pm) {
    o.roh(nr, "{\"format\":\"cypherdj-arr/2\",\"nr\":" + std::to_string(nr) + ",\"spuren\":[{\"nr\":1,\"art\":\"audio\",\"ausgang\":{\"art\":\"master\"},\"clips\":[" + clip +
                  "]}],\"gruppen\":[],\"returns\":[]" + pm + "}");
  };
  schreibe(1, ",\"pm\":{\"chain\":[{\"art\":\"utility\",\"slot\":1,\"an\":true},{\"art\":\"lim\",\"slot\":1,\"an\":true}]}");
  schreibe(2, ",\"pm\":{\"chain\":[{\"art\":\"utility\",\"slot\":1,\"an\":true}]}");
  const auto render = [&](int64_t nr, float gain_db) {
    cdj::RenderAuftrag r;
    r.arr_ordner = o.pfad;
    r.nr = nr;
    r.von_beat = 0.0;
    r.bis_beat = 8.0;
    r.bpm = 128.0;
    r.regler_projekt = true;
    r.spur_regler = {{"ins/utility/1/an", 1.0f}, {"ins/utility/1/gain", gain_db}, {"ins/lim/1/an", 1.0f}, {"ins/lim/1/decke", -6.0f}};
    r.abgriff = cdj::RenderAbgriff::produktion;
    return cdj::rendere(r);
  };
  const cdj::RenderErgebnis leise = render(1, 0.0f);
  const cdj::RenderErgebnis g12 = render(1, 12.0f);
  const cdj::RenderErgebnis g135 = render(1, 13.5f);
  const cdj::RenderErgebnis ohne = render(2, 12.0f);
  std::fprintf(stderr, "errors: leise [%s] g12 [%s] g135 [%s] ohne [%s]\n", leise.fehler.c_str(), g12.fehler.c_str(), g135.fehler.c_str(), ohne.fehler.c_str());
  PRUEF(leise.fehler.empty() && g12.fehler.empty() && g135.fehler.empty() && ohne.fehler.empty());
  std::printf("pm limiter: +0 dB max %.2f p95 %.2f | +12 dB max %.2f p95 %.2f | +13.5 dB max %.2f p95 %.2f | stufen %d; no lim: stufen %d max %.2f; set limiter at +12/+13.5: %.2f / %.2f\n",
              leise.pm_limiter_db_max, leise.pm_limiter_db_p95, g12.pm_limiter_db_max, g12.pm_limiter_db_p95, g135.pm_limiter_db_max, g135.pm_limiter_db_p95,
              g12.pm_limiter_stufen, ohne.pm_limiter_stufen, ohne.pm_limiter_db_max, g12.limiter_db_max, g135.limiter_db_max);
  PRUEF(leise.pm_limiter_stufen == 1 && g12.pm_limiter_stufen == 1 && g135.pm_limiter_stufen == 1);
  PRUEF(leise.pm_limiter_db_max < 0.2f);                                           // -15 dBFS under a -6 dB ceiling: nothing to reduce
  PRUEF(g12.pm_limiter_db_max > 2.0f && g12.pm_limiter_db_max < 4.0f);             // about 3 dB
  PRUEF(g135.pm_limiter_db_max - g12.pm_limiter_db_max > 1.0f);                    // the 1.5 dB gain step shows up in the number
  PRUEF(g135.pm_limiter_db_p95 - g12.pm_limiter_db_p95 > 1.0f);
  PRUEF(g12.pm_limiter_db_p95 <= g12.pm_limiter_db_max + 1e-4f && g12.pm_limiter_db_p95 > 2.0f);
  PRUEF(ohne.pm_limiter_stufen == 0 && ohne.pm_limiter_db_max == 0.0f && ohne.pm_limiter_db_p95 == 0.0f);   // no lim stage: nothing to report
  PRUEF_ENDE();
}

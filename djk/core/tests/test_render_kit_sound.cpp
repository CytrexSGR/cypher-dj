// 8E-4d T1: kit sound parameters (kit.json schema 2) through the offline render (cdj::rendere, kit folder tests/data/kits, kit kit_ton).
//   1 note 0 (1 kHz sine, 200 ms, halbton 12) plays at 2000 Hz +-0.5 % (zero crossings over the middle 50 ms); above -20 dBFS it lasts
//     100 ms +-1 block (128). Not -60 dBFS as planned: the master chain rings for about 500 samples after the hard end of a sound at about
//     -34 dBFS (measured), the same response that smears the impulse in test_render_kit

//   2 note 5 (key-follow alias of note 0, tasten [0, 12]) plays at 1000 * 2^(17/12) = 2669.6 Hz +-0.5 %
//   3 choke: note 20 (500 ms sine, choke 1) at beat 0, note 21 (impulse, choke 1) at beat 0.5 (sample 12000, while the sine still plays;
//     the plan's beat 1 is the very end of the 500 ms sine): what is left of the sine, the render minus a render of note 21 alone (the
//     master chain answers the impulse itself for some hundred samples at about -76 dBFS), has an RMS over [12000 + 240 + 96, 12000 + 4800]
//     below -80 dBFS; the control kit kit_choke (the same sounds without choke, schema 1) is loud there
//   4 quantum 128 and 1024 are bit-equal, and two runs are bit-equal
// The control of the old path (kit_impuls, cases 1 to 3) is test_render_kit. Mutations: ARR_KIT_OHNE_TONHOEHE (1, 2), ARR_KIT_OHNE_CHOKE (3).
#include <cmath>
#include <cstdio>
#include <memory>
#include <string>
#include <vector>

#include "arr_file.h"
#include "cypherdj/render.h"
#include "cypherdj/state.h"
#include "check.h"

namespace {

const std::string KITS = std::string(CYPHERDJ_DJK) + "/core/tests/data/kits";

std::unique_ptr<cdj_z_echtzeit> fach_erz4() {
  auto f = std::make_unique<cdj_z_echtzeit>();
  f->n_regler = 1;
  std::snprintf(f->regler[0].pfad, sizeof f->regler[0].pfad, "erz/4/fader");
  f->regler[0].wert = 0.0f;
  return f;
}

struct Note {
  double beat;
  int ton;
};

std::string projekt(const char* kit, const std::vector<Note>& noten) {
  std::string j;
  for (size_t i = 0; i < noten.size(); ++i) {
    char n[160];
    std::snprintf(n, sizeof n, "%s{\"id\":\"k2/n%zu\",\"beat\":%.17g,\"laenge\":0.1,\"ton\":%d,\"vel\":127}", i ? "," : "", i, noten[i].beat, noten[i].ton);
    j += n;
  }
  return std::string("{\"nr\":2,\"art\":\"intern\",\"geraet\":\"kit\",\"kit\":\"") + kit + "\",\"noten\":[" + j + "]}";
}

cdj::RenderErgebnis render(const std::string& arr, int64_t nr, int quantum = 128) {
  cdj::RenderAuftrag r;
  r.arr_ordner = arr;
  r.nr = nr;
  r.von_beat = 0.0;
  r.bis_beat = 4.0;
  r.bpm = 120.0;
  r.quantum = quantum;
  r.kit_ordner = KITS;
  const auto fach = fach_erz4();
  r.regler = fach.get();
  return cdj::rendere(r);
}

double nulldurchgang_hz(const std::vector<float>& v, size_t von, size_t bis) {
  size_t erster = 0, letzter = 0;
  int n = 0;
  for (size_t i = von + 1; i < bis && i < v.size(); ++i)
    if ((v[i - 1] < 0.0f) != (v[i] < 0.0f)) {
      if (n == 0) erster = i;
      letzter = i;
      ++n;
    }
  return n > 1 ? 48000.0 * (n - 1) / 2.0 / static_cast<double>(letzter - erster) : 0.0;
}

// samples above -20 dBFS from the first to the last one in [von, bis)
int64_t laenge_ueber(const std::vector<float>& v, size_t von, size_t bis) {
  const float schwelle = 0.1f;   // -20 dBFS
  int64_t a = -1, b = -1;
  for (size_t i = von; i < bis && i < v.size(); ++i)
    if (std::fabs(v[i]) > schwelle) {
      if (a < 0) a = static_cast<int64_t>(i);
      b = static_cast<int64_t>(i);
    }
  return a < 0 ? 0 : b - a + 1;
}

double rms_db(const std::vector<float>& v, size_t von, size_t bis) {
  double s = 0.0;
  for (size_t i = von; i < bis; ++i) s += static_cast<double>(v[i]) * v[i];
  const double r = std::sqrt(s / static_cast<double>(bis - von));
  return r > 0.0 ? 20.0 * std::log10(r) : -400.0;
}

}  // namespace

int main() {
  arrdatei::Ordner o("test_render_kit_klang");
  o.wiedergabe(1, projekt("kit_ton", {{0.0, 0}, {1.0, 5}}));
  o.wiedergabe(2, projekt("kit_ton", {{0.0, 20}, {0.5, 21}}));
  o.wiedergabe(3, projekt("kit_choke", {{0.0, 20}, {0.5, 21}}));
  o.wiedergabe(4, projekt("kit_ton", {{0.5, 21}}));
  {  // 1 and 2: pitch, key-follow
    const cdj::RenderErgebnis e = render(o.pfad, 1);
    std::printf("render: error '%s' %s, frames %lld\n", e.fehler.c_str(), e.meldung.c_str(), static_cast<long long>(e.frames));
    PRUEF(e.fehler.empty() && e.l.size() == 96000);
    if (e.l.size() == 96000) {
      const double hz0 = nulldurchgang_hz(e.l, 2400 - 1200, 2400 + 1200);   // the middle 50 ms of the 100 ms sound
      const int64_t n0 = laenge_ueber(e.l, 0, 20000);
      const double hz5 = nulldurchgang_hz(e.l, 24000 + 1800 - 1200, 24000 + 1800 + 1200);   // the middle 50 ms of the 75 ms sound
      const double soll5 = 1000.0 * std::exp2(17.0 / 12.0);
      std::printf("case 1: note 0 at %.2f Hz (2000), %lld samples above -20 dBFS (4800 +-128)\n", hz0, static_cast<long long>(n0));
      std::printf("case 2: note 5 at %.2f Hz (%.2f)\n", hz5, soll5);
      PRUEF(std::fabs(hz0 / 2000.0 - 1.0) < 0.005);
      PRUEF(std::llabs(n0 - 4800) <= 128);
      PRUEF(std::fabs(hz5 / soll5 - 1.0) < 0.005);
    }
  }
  {  // 3: choke
    const cdj::RenderErgebnis c = render(o.pfad, 2), k = render(o.pfad, 3), i = render(o.pfad, 4);
    PRUEF(c.fehler.empty() && k.fehler.empty() && i.fehler.empty() && c.l.size() == 96000 && k.l.size() == 96000 && i.l.size() == 96000);
    if (c.l.size() == 96000 && k.l.size() == 96000 && i.l.size() == 96000) {
      std::vector<float> rest(c.l.size());
      for (size_t x = 0; x < rest.size(); ++x) rest[x] = c.l[x] - i.l[x];
      std::printf("case 3: RMS of the render itself after the choke %.1f dBFS (impulse alone %.1f dBFS)\n", rms_db(c.l, 12336, 16800), rms_db(i.l, 12336, 16800));
      const double db = rms_db(rest, 12000 + 240 + 96, 12000 + 4800), db_k = rms_db(k.l, 12000 + 240 + 96, 12000 + 4800);
      const double vorher = rms_db(c.l, 6000, 11900);
      std::printf("case 3: RMS after the choke %.1f dBFS (control without choke %.1f dBFS, before the choke %.1f dBFS)\n", db, db_k, vorher);
      PRUEF(db < -80.0);
      PRUEF(db_k > -15.0 && vorher > -15.0);
    }
  }
  {  // 4: quantum and repeat
    const cdj::RenderErgebnis a = render(o.pfad, 1, 128), b = render(o.pfad, 1, 1024), c = render(o.pfad, 1, 128);
    const cdj::RenderErgebnis d = render(o.pfad, 2, 128), e = render(o.pfad, 2, 1024);
    PRUEF(a.fehler.empty() && b.fehler.empty() && c.fehler.empty() && d.fehler.empty() && e.fehler.empty());
    PRUEF(a.l == b.l && a.r == b.r && a.l == c.l && a.r == c.r);
    PRUEF(d.l == e.l && d.r == e.r);
    PRUEF(a.spitze > 0.1f);
  }
  PRUEF_ENDE();
}

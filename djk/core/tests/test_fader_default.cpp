// The default of the channel fader follows the place kind (djk/contract/pult.json, strip_fader_default_db): the strip of the loop player
// starts at 0 dB (it has no hardware fader and makes no sound until a cell is launched), every other place and every bus starts closed.
// Because a row at its default is neither stored nor reported (§6.3), a loop strip that was closed on purpose differs from its default,
// so it is stored and comes back closed after a kern restart.
#include <cstdio>
#include <cstring>
#include <memory>
#include <string>

#include "cypherdj/state.h"
#include "core25.h"
#include "check.h"

static std::unique_ptr<cdj_z_echtzeit> state_of(const Kern25& a) {
  auto f = std::make_unique<cdj_z_echtzeit>();
  std::memset(f.get(), 0, sizeof *f);
  a.kern->abbild(*f);
  f->anker_sample = a.kern->sample() - 256;
  f->quantum = 256;
  return f;
}

static bool stored(const cdj_z_echtzeit& f, const std::string& path) {
  for (int i = 0; i < f.n_regler; ++i)
    if (path == f.regler[i].pfad) return true;
  return false;
}

static const cdj::Ereignis* report(const Kern25& k, const std::string& path) {
  for (const auto& e : k.ev)
    if (e.art == cdj::Ereignis::REGLER && path == e.pfad) return &e;
  return nullptr;
}

int main() {
  static_assert(cdj::PULT_LOOPS_PLACES_N > 0);
  const std::string loops = std::string(cdj::strip_of_place(cdj::PULT_LOOPS_PLACES[0])) + "/fader";

  // 1. the table: 0 dB for the place kind loops, closed for every other place and every bus
  Kern25 a;
  const auto& tab = a.kern->stellwerk().tabelle();
  for (int n = 1; n <= cdj::PULT_PLACES; ++n) {
    const std::string p = std::string(cdj::strip_of_place(n)) + "/fader";
    const int r = tab.suche(p.c_str());
    PRUEF(r >= 0);
    const float want = cdj::kind_of_place(n) == cdj::PultPlaceKind::loops ? 0.0f : -200.0f;
    if (tab.def(r).vorgabe != want) std::fprintf(stderr, "%s default %g, want %g\n", p.c_str(), tab.def(r).vorgabe, want);
    PRUEF(tab.def(r).vorgabe == want);
  }
  for (int b = 0; b < cdj::PULT_BUSSE; ++b) {
    const int r = tab.suche((std::string(cdj::PULT_BUS_PFAD[b]) + "/fader").c_str());
    PRUEF(r >= 0);
    PRUEF(tab.def(r).vorgabe == -200.0f);
  }

  // 2. a fresh core holds the loop strip open, without a report and without a stored row
  a.bis(48'000);
  const int row = tab.suche(loops.c_str());
  PRUEF(row >= 0);
  PRUEF(a.kern->stellwerk().wert(row) == 0.0f);
  PRUEF(report(a, loops) == nullptr);
  PRUEF(!stored(*state_of(a), loops));

  // 3. closed on purpose: reported, stored, and closed again after a restart
  a.teil(1, "cypher", "p", 0, loops.c_str(), 4.0, 0.0, -200.0f, 0, 0, "", "");
  a.bis(200'000);
  PRUEF(a.kern->stellwerk().wert(row) == -200.0f);
  PRUEF(report(a, loops) != nullptr);
  const auto f = state_of(a);
  PRUEF(stored(*f, loops));

  Kern25 b;
  PRUEF(b.kern->wiederherstellen(*f));
  b.kern->fortsetzen(204'096);
  b.bis(220'000);
  PRUEF(b.kern->stellwerk().wert(row) == -200.0f);
  const cdj::Ereignis* e = report(b, loops);
  PRUEF(e && e->wert == -200.0f);   // the replay for new subscribers holds it, so the page shows it closed
  PRUEF_ENDE();
}

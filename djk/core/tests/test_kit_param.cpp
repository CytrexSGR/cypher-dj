// Strudel machine, W0-2 (plan 2026-12-16): kit_param.h is the one place of the schema 3 parameter struct and every limit. The test
// pins that the table is sane (every range non-degenerate, every default inside its range), that it agrees with the contract
// (osc.json, the generated osc_addresses.h: code and name of every row), and that the group limits fit the kit.
// It compiles without the kern library: the header is POD and constants, no logic.
#include <cmath>
#include <cstdint>
#include <cstring>
#include <set>
#include <string>
#include <type_traits>

#include "cypherdj/kit.h"
#include "cypherdj/kit_param.h"
#include "osc_addresses.h"
#include "check.h"

namespace v = cypherdj::osc::werte;

// code name of the contract -> the kit.json key must be the same word (one name per parameter everywhere)
#define PARAMETER(X) \
  X(pan) X(cutoff) X(resonance) X(hcutoff) X(hresonance) X(bandf) X(bandq) X(lpenv) X(lpattack) X(lpdecay) X(lpsustain) X(lprelease) \
  X(ftype) X(shape) X(distort) X(crush) X(coarse) X(decay) X(sustain) X(room) X(delay) X(gain) X(accelerate) X(loop) X(loop_begin) \
  X(loop_end) X(nudge)

int main() {
  using namespace cdj;
  static_assert(std::is_trivially_copyable_v<KitKlangParam> && std::is_trivially_destructible_v<KitKlangParam>, "POD: lives in the voice and in the kit");
  static_assert(std::is_trivially_copyable_v<KitGruppe> && std::is_trivially_destructible_v<KitGruppe>, "POD");
  static_assert(KP_ANZAHL == 27 && KP_ANZAHL <= 32, "27 parameters, one bit each in a 32 bit mask");

  // 1. every limit is non-degenerate and every default lies inside its range
  std::set<std::string> schluessel;
  std::set<int> codes;
  for (int i = 0; i < KP_ANZAHL; ++i) {
    const KitParamFeld& f = KIT_PARAM_FELDER[i];
    PRUEF(f.schluessel && f.schluessel[0]);
    PRUEF(f.min < f.max);
    PRUEF(f.vorgabe >= f.min && f.vorgabe <= f.max);
    PRUEF(std::isfinite(f.min) && std::isfinite(f.max) && std::isfinite(f.vorgabe));
    PRUEF(f.code == KIT_CODE_ERSTER + i);
    PRUEF(schluessel.insert(f.schluessel).second);
    PRUEF(codes.insert(f.code).second);
    if (f.art == KP_SCHALTER) PRUEF(f.min == 0.0 && f.max == 1.0);
    if (f.art == KP_WAHL) PRUEF(f.min == 0.0 && f.max == 2.0);
  }
  PRUEF(KIT_PARAM_FELDER[0].code == 80 && KIT_PARAM_FELDER[KP_ANZAHL - 1].code == 106 && KIT_CODE_VARIANTE == 107);

  // 2. the table agrees with the contract: code and name of every row
  int i = 0;
#define X(name)                                                                                                       \
  PRUEF(std::strcmp(KIT_PARAM_FELDER[i].schluessel, #name) == 0);                                                      \
  PRUEF(KIT_PARAM_FELDER[i].code == static_cast<int>(v::ErzParameter::name));                                          \
  ++i;
  PARAMETER(X)
#undef X
  PRUEF(i == KP_ANZAHL);
  PRUEF(static_cast<int>(v::ErzParameter::variante) == KIT_CODE_VARIANTE);
  // the index enum names the same rows as the table
  PRUEF(std::strcmp(KIT_PARAM_FELDER[KP_PAN].schluessel, "pan") == 0 && std::strcmp(KIT_PARAM_FELDER[KP_NUDGE].schluessel, "nudge") == 0 &&
        std::strcmp(KIT_PARAM_FELDER[KP_LOOP_END].schluessel, "loop_end") == 0 && std::strcmp(KIT_PARAM_FELDER[KP_GAIN].schluessel, "gain") == 0);

  // 3. how a value combines with the pad default (plan section 1): gain multiplies, nudge adds, everything else overrides
  for (int k = 0; k < KP_ANZAHL; ++k) {
    const KitParamKombi soll = k == KP_GAIN ? KP_MULTIPLIZIERT : k == KP_NUDGE ? KP_ADDIERT : KP_UEBERSCHREIBT;
    PRUEF(KIT_PARAM_FELDER[k].kombi == soll);
  }

  // 4. the struct starts neutral: nothing set, and EVERY member sits at the default of its table row (the struct is the second copy of the
  //    table, so no row may drift from it); the member of a row has the name of the row's key
  const KitKlangParam p;
  PRUEF(p.gesetzt == 0);
  const double werte[KP_ANZAHL] = {
      p.pan, p.cutoff, p.resonance, p.hcutoff, p.hresonance, p.bandf, p.bandq, p.lpenv, p.lpattack, p.lpdecay, p.lpsustain, p.lprelease,
      static_cast<double>(p.ftype), p.shape, p.distort, p.crush, p.coarse, p.decay, p.sustain, p.room, p.delay, p.gain, p.accelerate, p.loop ? 1.0 : 0.0,
      p.loop_begin, p.loop_end, p.nudge};
  for (int k = 0; k < KP_ANZAHL; ++k) {
    // the struct holds floats: compare after the same rounding the loader applies (float of the table default)
    PRUEF(werte[k] == static_cast<double>(static_cast<float>(KIT_PARAM_FELDER[k].vorgabe)));
  }

  // 5. the generator-side humanize keys (kit level and per sound) have their own limits; the core only validates them
  for (const KitParamFeld& f : KIT_HUMANIZE_FELDER) {
    PRUEF(f.code == 0 && f.min == 0.0 && f.min < f.max && f.vorgabe == 0.0);
  }
  PRUEF(std::strcmp(KIT_HUMANIZE_FELDER[0].schluessel, "humanize_ms") == 0 && std::strcmp(KIT_HUMANIZE_FELDER[1].schluessel, "humanize_vel") == 0);

  // 6. groups: sizes fit the kit and the pool (a group needs two members at least, so a kit holds at most KIT_KLAENGE / 2 groups)
  PRUEF(KIT_GRUPPEN_MAX >= 1 && KIT_GRUPPEN_MAX <= KIT_KLAENGE / 2);
  PRUEF(KIT_GRUPPE_NOTEN_MAX >= 2 && KIT_GRUPPE_NOTEN_MAX <= KIT_KLAENGE);
  PRUEF(KIT_SCHICHTEN_MAX >= 2 && KIT_SCHICHTEN_MAX <= KIT_GRUPPE_NOTEN_MAX);
  const KitGruppe g;
  PRUEF(g.n_noten == 0 && g.n_schwellen == 0 && g.art == KG_RR);
  PRUEF(sizeof g.noten / sizeof g.noten[0] == static_cast<size_t>(KIT_GRUPPE_NOTEN_MAX));
  PRUEF(sizeof g.schwellen / sizeof g.schwellen[0] == static_cast<size_t>(KIT_SCHICHTEN_MAX - 1));
  // the note type holds every note of a kit (0..255)
  PRUEF(static_cast<int64_t>(KIT_KLAENGE) - 1 <= INT16_MAX);
  PRUEF_ENDE();
}

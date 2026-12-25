// Stepped controls in the human's hand (bug hunt MX-3). aus_x rounds a stepped curve, so the next grip used to start from the
// rounded value again and every part step was lost: a slowly turned knob stayed put until near its end, an encoder did nothing.
// The turn is kept unrounded per control; a value written from elsewhere takes over again.
#include "check.h"
#include "scenario.h"

using namespace probe;

namespace {
constexpr float cc(int v) { return static_cast<float>(v) / 127.0f; }
float wert(Lauf& l, const char* pfad) { return l.sw->wert(l.r(pfad)); }
void griff(Lauf& l, const char* pfad, float x, GriffArt art = GriffArt::absolut) {
  l.griff(l.sw->jetzt() + 10, pfad, x, art);
  l.zyklus();
}
}  // namespace

FALL(a_knob_turned_slowly_walks_through_every_step) {
  for (const char* pfad : {"color/art", "deck/1/ziel"}) {
    Lauf l;
    const float max = l.sw->tabelle().def(l.r(pfad)).max;
    griff(l, pfad, cc(0));   // first value: only the position
    int falsch = 0;
    for (int v = 1; v <= 127; ++v) {
      griff(l, pfad, cc(v));
      if (wert(l, pfad) != std::round(cc(v) * max)) ++falsch;
    }
    PRUEFE_GLEICH(falsch, 0);
    for (int v = 126; v >= 0; --v) griff(l, pfad, cc(v));
    PRUEFE_NAH(wert(l, pfad), 0, 0);
  }
}

FALL(b_encoder_notches_add_up) {
  Lauf l;
  for (int i = 0; i < 127; ++i) griff(l, "color/art", cc(1), GriffArt::relativ);
  PRUEFE_NAH(wert(l, "color/art"), 5, 0);
  for (int i = 0; i < 127; ++i) griff(l, "color/art", -cc(1), GriffArt::relativ);
  PRUEFE_NAH(wert(l, "color/art"), 0, 0);
}

FALL(c_a_value_written_elsewhere_is_where_the_next_notch_starts) {
  Lauf l;
  for (int i = 0; i < 9; ++i) griff(l, "color/art", cc(1), GriffArt::relativ);   // part of the way to step 1
  l.sw->setze_direkt(l.r("color/art"), 3);
  l.zyklus();
  griff(l, "color/art", cc(1), GriffArt::relativ);
  PRUEFE_NAH(wert(l, "color/art"), 3, 0);   // one notch from step 3 stays at 3, the old part turn is gone
  for (int i = 0; i < 20; ++i) griff(l, "color/art", cc(1), GriffArt::relativ);
  PRUEFE_NAH(wert(l, "color/art"), 4, 0);
}

PRUEF_MAIN

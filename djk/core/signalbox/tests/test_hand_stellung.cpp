// LC3 value feedback: the bridge told the device "this control is now at p" (GriffArt::stellung). The next absolute value must scale from that position,
// not from the last position the device reported.
//   (a) value changed elsewhere (0.80), feedback 102/127, one detent (103): the value moves to about 0.81, not far away
//   (b) a turn, rest, feedback of the value reached, one detent in either direction moves the value that way by about one detent
//   (c) a device that echoes the value it was sent (a resend of the position) leaves the value alone
//   (d) no feedback: the scaled takeover of the last reported position is unchanged (the control and the value meet at the stop)
//   (e) the feedback itself changes nothing else: no value, no holder, no grip event
#include "check.h"
#include "scenario.h"

using namespace probe;

namespace {
constexpr const char* R = "deck/1/fader";
constexpr int64_t Z0 = 256 * 20;

float wert_zu_x(Lauf& l, float x) { return ReglerTabelle::aus_x(l.sw->tabelle().def(l.r(R)).kurve, x); }
float x_von(Lauf& l) { return ReglerTabelle::zu_x(l.sw->tabelle().def(l.r(R)).kurve, l.sw->wert(l.r(R))); }
constexpr float cc(int v) { return static_cast<float>(v) / 127.0f; }
}  // namespace

FALL(a_wert_woanders_geaendert_dann_rueckmeldung_dann_eine_raste) {
  Lauf l;
  l.bis(Z0);
  l.griff(l.sw->jetzt() + 10, R, cc(127));                       // the core saw CC 127 last (position only)
  l.zyklus();
  l.zyklus();
  l.sw->setze_direkt(l.r(R), wert_zu_x(l, 0.80f));    // the value changed elsewhere (mouse)
  l.griff(l.sw->jetzt() + 10, R, cc(102), GriffArt::stellung);  // the bridge sent 102 to the device
  l.zyklus();
  l.zyklus();
  PRUEFE_NAH(x_von(l), 0.80, 1e-3);                   // the feedback moved nothing
  l.griff(l.sw->jetzt() + 10, R, cc(103));                      // one detent up
  l.zyklus();
  l.zyklus();
  PRUEFE_NAH(x_von(l), cc(103), 0.01);
}

FALL(b_nach_drehen_und_ruhe_beide_richtungen) {
  for (int richtung = -1; richtung <= 1; richtung += 2) {
    Lauf l;
    l.bis(Z0);
    l.griff(l.sw->jetzt() + 10, R, cc(50));
    l.zyklus();
    l.zyklus();
    l.griff(l.sw->jetzt() + 10, R, cc(90));                     // turned to 90: the value is somewhere
    l.zyklus();
    l.zyklus();
    const float x0 = x_von(l);
    l.griff(l.sw->jetzt() + 10, R, cc(73), GriffArt::stellung);   // rest, then the bridge sent the value as CC 73
    l.zyklus();
    l.zyklus();
    PRUEFE_NAH(x_von(l), x0, 1e-4);
    l.griff(l.sw->jetzt() + 10, R, cc(73 + richtung));
    l.zyklus();
    l.zyklus();
    const float d = x_von(l) - x0;
    PRUEFE(richtung * d > 0.0f);                      // the right direction
    PRUEFE(std::fabs(d) < 0.03f);                     // about one detent
  }
}

FALL(c_echo_des_gesendeten_bewegt_nichts) {
  Lauf l;
  l.bis(Z0);
  l.griff(l.sw->jetzt() + 10, R, cc(127));
  l.zyklus();
  l.zyklus();
  l.sw->setze_direkt(l.r(R), wert_zu_x(l, 0.80f));
  l.griff(l.sw->jetzt() + 10, R, cc(102), GriffArt::stellung);
  l.zyklus();
  l.zyklus();
  l.griff(l.sw->jetzt() + 10, R, cc(102));                      // the device echoes what it was sent
  l.zyklus();
  l.zyklus();
  PRUEFE_NAH(x_von(l), 0.80, 1e-3);
  PRUEFE_GLEICH(l.zahl(EreignisArt::halter, R), 0);   // the echo is a resend: no holder either
}

FALL(d_ohne_rueckmeldung_wie_bisher) {
  Lauf l;
  l.bis(Z0);
  l.griff(l.sw->jetzt() + 10, R, cc(127));
  l.zyklus();
  l.zyklus();
  l.sw->setze_direkt(l.r(R), wert_zu_x(l, 0.2308f));
  l.griff(l.sw->jetzt() + 10, R, cc(0));                        // all the way down: the value follows to the stop
  l.zyklus();
  l.zyklus();
  PRUEFE_NAH(x_von(l), 0.0, 1e-3);
  l.griff(l.sw->jetzt() + 10, R, cc(127));                      // and all the way up: they meet at the top
  l.zyklus();
  l.zyklus();
  PRUEFE_NAH(x_von(l), 1.0, 1e-3);
}

FALL(e_stellung_allein_aendert_nichts) {
  Lauf l;
  l.bis(Z0);
  l.beobachte(R);
  l.sw->setze_direkt(l.r(R), wert_zu_x(l, 0.4f));
  const float vor = l.sw->wert(l.r(R));
  l.griff(l.sw->jetzt() + 10, R, cc(30), GriffArt::stellung);
  l.zyklus();
  l.zyklus();
  PRUEFE_NAH(l.sw->wert(l.r(R)), vor, 1e-6);
  PRUEFE_GLEICH(l.zahl(EreignisArt::hand, R), 0);
}

PRUEF_MAIN

// One physical position per device (bug hunt MX-1) and the page's grip into a ramp (QH-1), through the whole core: MIDI bytes of hand_in with the
// shipped desk map (pult.json: deck/1/fader on channel 1, the APC20, and on channel 9, the S8), /k/hand/stellung and /test/hand as the net queues them.
//   1) the S8 told the core where its fader stands (top); the first move of the APC20 fader says only where that one stands, the next one scales from
//      there; the same when the S8 fader is used again
//   2) a position message (the bridge tells where the S8 fader stands) does not become the takeover point of the APC20 fader; the S8 itself, close to
//      the told position, scales from it
//   3) the page sends its position and then the value: into a running ramp of the agent one wheel notch ends the ramp (under the dead zone);
//      the position alone (a click) ends nothing and moves nothing
//   4) position and value of the page in one cycle keep their order
#include <cmath>
#include <fstream>

#include "core35.h"

bool g_waechter = false;

using namespace k35;

namespace {

constexpr const char* PULT = "config/controller/pult.json";
constexpr const char* FADER = "deck/1/fader";
constexpr int APC = 1, S8 = 9;

void ruhe(Lauf& x) { x.zyklen(x.kern->sample() + 8 * N); }
void cc(Lauf& x, int kanal, int wert) {
  x.midi_bei(x.kern->sample() + N, static_cast<uint8_t>(0xB0 | (kanal - 1)), 7, static_cast<uint8_t>(wert));
  ruhe(x);
}
void stellung(Lauf& x, double u) {
  cdj::Befehl b = x.neu(cdj::Befehl::HAND_STELLUNG, "andreas");
  std::snprintf(b.pfad, sizeof b.pfad, "%s", FADER);
  b.wert = static_cast<float>(u);
  x.sende(b);
  ruhe(x);
}
// the fader value as knob position 0..1 (curve fader_db, max 0 dB)
double u_von(const Lauf& x) { return gain(x.wert(FADER)); }
void setze_db(Lauf& x, float db) {
  x.teil(FADER, db, 0.0, 0.0);
  x.zyklen(x.kern->sample() + 16 * N);
}

void fall_zwei_fader(const std::string& ab) {
  Lauf x(ab, PULT);
  setze_db(x, 0.0f);
  cc(x, S8, 127);   // the S8 reports its position: first value
  PRUEF_NAH(u_von(x), 1.0, 1e-4);
  cc(x, APC, 40);   // the APC20 fader stands lower: position only
  PRUEF_NAH(u_von(x), 1.0, 1e-4);
  cc(x, APC, 41);   // one step up: at the top already
  PRUEF_NAH(u_von(x), 1.0, 1e-4);
  cc(x, APC, 39);   // two steps down, scaled from the APC20's own position
  PRUEF_NAH(u_von(x), 1.0 - 2.0 / 41.0, 2e-3);
  const double nach_apc = u_von(x);
  cc(x, S8, 126);   // the S8 again: position only, although it stands elsewhere than the value
  PRUEF_NAH(u_von(x), nach_apc, 1e-4);
  cc(x, S8, 124);
  PRUEF_NAH(u_von(x), nach_apc - (2.0 / 127.0) * nach_apc / (126.0 / 127.0), 2e-3);
}

void fall_stellung(const std::string& ab) {
  Lauf x(ab, PULT);
  setze_db(x, -6.0f);
  cc(x, APC, 20);
  stellung(x, 100.0 / 127.0);   // the bridge: the S8 fader stands at 100
  const double vor = u_von(x);
  cc(x, APC, 21);               // the APC20 is far from that position: another fader, position only
  PRUEF_NAH(u_von(x), vor, 1e-4);
  stellung(x, 100.0 / 127.0);
  cc(x, S8, 102);               // the told device: scales from the told position
  PRUEF_NAH(u_von(x), vor + (2.0 / 127.0) * (1.0 - vor) / (1.0 - 100.0 / 127.0), 2e-3);
}

void fall_seite_in_rampe(const std::string& ab) {
  Lauf x(ab, PULT);
  setze_db(x, -6.0f);
  stellung(x, 0.2);   // the position the core knows is stale
  const double beat = static_cast<double>(x.kern->sample()) / SPB;
  const int64_t id = x.teil(FADER, -30.0f, beat, 32.0, "cypher");
  x.zyklen(x.kern->sample() + 4 * SPB);
  const double u0 = u_von(x);
  stellung(x, u0);   // a click on the page: its position only
  PRUEF(x.quittung(id, 7) == nullptr);
  const double u1 = u_von(x);
  PRUEF(u1 < u0);    // the ramp goes on
  stellung(x, u1);   // one wheel notch: position, then the value
  x.test_hand(FADER, static_cast<float>(u1 + 0.02), x.kern->sample());
  ruhe(x);
  const Q* weg = x.quittung(id, 7);
  PRUEF(weg != nullptr);
  if (weg) PRUEF(weg->grund == "hand");
  PRUEF_NAH(u_von(x), u1 + 0.02, 5e-3);
  x.zyklen(x.kern->sample() + 8 * SPB);
  PRUEF_NAH(u_von(x), u1 + 0.02, 5e-3);
}

// The page sends position and value right after each other, and its sample is the clock it last saw, which is older than the cycle: both can
// land in one cycle. The position still has to count first.
void fall_seite_im_selben_zyklus(const std::string& ab) {
  Lauf x(ab, PULT);
  setze_db(x, -6.0f);
  stellung(x, 0.2);   // the position the core knows is stale
  const double u = u_von(x);
  cdj::Befehl b = x.neu(cdj::Befehl::HAND_STELLUNG, "andreas");
  std::snprintf(b.pfad, sizeof b.pfad, "%s", FADER);
  b.wert = static_cast<float>(u);
  x.sende(b);
  x.test_hand(FADER, static_cast<float>(u + 0.02), x.kern->sample() - 4 * N);
  ruhe(x);
  PRUEF_NAH(u_von(x), u + 0.02, 5e-3);
}

// An endless encoder counts from the position its device was given. A click on the page tells the core where the page's handle
// stands (/k/hand/shown) and gives the device nothing: the next detent stays one step. The bridge's message still moves the count.
void fall_endlos_nach_klick(const std::string& ab) {
  const std::string datei = ab + "/endless.json";
  std::ofstream(datei) << R"({"version":1,"geraet":"s","quelle_port":"q","ziel_port":"z","eintraege":[)"
                       << R"({"nachricht":{"typ":"cc","kanal":1,"nr":7},"ziel":"deck/1/filter","art":"absolut","endlos":true}]})";
  Lauf x(ab, datei.c_str());
  x.teil("deck/1/filter", 0.2f, 0.0, 0.0);
  x.zyklen(x.kern->sample() + 16 * N);
  cc(x, 1, 64);   // the encoder rests in the middle: first value
  const double raste = 2.0 / 127.0;   // filter -1..1
  auto melde = [&](int art, bool seite, double u) {
    cdj::Befehl b = x.neu(art, "andreas");
    std::snprintf(b.pfad, sizeof b.pfad, "deck/1/filter");
    b.wert = static_cast<float>(u);
    b.an = seite ? 1 : 0;   // what the net sets for /k/hand/shown
    x.sende(b);
    ruhe(x);
  };
  melde(cdj::Befehl::HAND_STELLUNG, true, (x.wert("deck/1/filter") + 1.0) / 2.0);   // the click
  double vor = x.wert("deck/1/filter");
  cc(x, 1, 65);
  PRUEF_NAH(x.wert("deck/1/filter") - vor, raste, 1e-3);
  melde(cdj::Befehl::HAND_STELLUNG, false, 100.0 / 127.0);   // the bridge set the device to 100
  vor = x.wert("deck/1/filter");
  cc(x, 1, 101);
  PRUEF_NAH(x.wert("deck/1/filter") - vor, raste, 1e-3);
}

}  // namespace

int main() {
  Arbeitsbestand ab("test_kern_hand_quelle");
  fall_endlos_nach_klick(ab.pfad);
  fall_zwei_fader(ab.pfad);
  fall_stellung(ab.pfad);
  fall_seite_in_rampe(ab.pfad);
  fall_seite_im_selben_zyklus(ab.pfad);
  PRUEF_ENDE();
}

// One source, input and MIDI port names: ein_<pair>_<L|R> and midi_ein_<port> are edge targets of the input edge file.
// The accepted set follows pult.json inputs (audio pairs, MIDI in ports); every refused form (zero, above the bound, leading
// zero, two digits, wrong suffix, no number) stays refused.
#include <string>
#include <vector>

#include "cypherdj/edges.h"
#include "check.h"

int main() {
  const std::string pre = "cypherdj-kern:";
  const std::vector<const char*> accepted = {"ein_1_L", "ein_4_R", "midi_ein_1", "midi_ein_8"};
  const std::vector<const char*> refused = {"ein_0_L", "ein_5_L", "ein_01_L", "ein_10_L", "ein_1_LR", "ein_1",
                                            "midi_ein_0", "midi_ein_9", "midi_ein_01", "midi_ein_10", "midi_ein_"};
  std::string text;
  for (const char* n : accepted) text += std::string("x:out\t") + n + "\n";
  for (const char* n : refused) text += std::string("x:out\t") + n + "\n";
  const std::vector<cdj::Kante> k = cdj::lies_eingangs_kanten(text, pre);
  PRUEF(k.size() == accepted.size());
  for (size_t i = 0; i < accepted.size() && i < k.size(); ++i) {
    PRUEF(k[i].quelle == "x:out");
    PRUEF(k[i].ziel == pre + accepted[i]);
  }
  PRUEF_ENDE();
}

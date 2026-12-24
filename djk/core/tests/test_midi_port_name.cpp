// test_midi_port_name: a mapping names a bridged ALSA port the way PipeWire 1.6 shows it; on PipeWire 1.0 (Ubuntu 24.04) the same
// port is called otherwise, and the kern has to find it there too (midi_port_name.h). The 1.0 names were read from a 24.04 server.
#include "cypherdj/hand_in.h"
#include "cypherdj/midi_port_name.h"
#include "check.h"

int main() {
  using cdj::midi_port_is;
  const char* hand = "Midi-Bridge:cypherdj-pult:hand (capture)";
  const char* led = "Midi-Bridge:cypherdj-pult:led (playback)";

  // the same name (1.6), and any name that is not one of the bridge
  PRUEF(midi_port_is(hand, hand));
  PRUEF(midi_port_is("q", "q"));
  PRUEF(!midi_port_is("q", "r"));

  // 24.04
  PRUEF(midi_port_is(hand, "Midi-Bridge:cypherdj-pult:(capture_0) hand"));
  PRUEF(midi_port_is(led, "Midi-Bridge:cypherdj-pult:(playback_1) led"));
  PRUEF(midi_port_is(hand, "Midi-Bridge:cypherdj-pult:(capture_12) hand"));
  // a port name that starts with the client name: 1.6 writes it once, 1.0 twice
  PRUEF(midi_port_is("Midi-Bridge:Midi Through: Port-0 (capture)", "Midi-Bridge:Midi Through:(capture_0) Midi Through Port-0"));

  // another port, direction, client, or something that only looks alike
  PRUEF(!midi_port_is(hand, "Midi-Bridge:cypherdj-pult:(capture_3) apc_aus"));
  PRUEF(!midi_port_is(hand, "Midi-Bridge:cypherdj-pult:(playback_0) hand"));
  PRUEF(!midi_port_is(led, "Midi-Bridge:cypherdj-pult:(capture_1) led"));
  PRUEF(!midi_port_is(hand, "Midi-Bridge:cypherdj-pult-a:(capture_0) hand"));
  PRUEF(!midi_port_is("Midi-Bridge:cypherdj-pult-a:hand (capture)", "Midi-Bridge:cypherdj-pult:(capture_0) hand"));
  PRUEF(!midi_port_is(hand, "Midi-Bridge:cypherdj-pult:(capture_) hand"));
  PRUEF(!midi_port_is(hand, "Midi-Bridge:cypherdj-pult:(capture_x) hand"));
  PRUEF(!midi_port_is(hand, "Midi-Bridge:cypherdj-pult:(capture_0) handle"));
  PRUEF(!midi_port_is(hand, "Other:cypherdj-pult:(capture_0) hand"));
  PRUEF(!midi_port_is("cypherdj-pult:hand", "Midi-Bridge:cypherdj-pult:(capture_0) hand"));
  PRUEF(!midi_port_is(hand, ""));

  // a test instance: the mapping name gets the instance first (hand_port_name), then it is found
  char mit[96];
  PRUEF(cdj::hand_port_name(hand, "a", mit, sizeof mit));
  PRUEF(midi_port_is(mit, "Midi-Bridge:cypherdj-pult-a:(capture_0) hand"));
  PRUEF_ENDE();
}

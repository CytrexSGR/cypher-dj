// midi_port_name.h: one bridged ALSA MIDI port, two JACK names. PipeWire 1.6 (Ubuntu 26.04) calls the port "hand" of the ALSA client
// "cypherdj-pult" "Midi-Bridge:cypherdj-pult:hand (capture)", PipeWire 1.0 (Ubuntu 24.04) "Midi-Bridge:cypherdj-pult:(capture_0) hand".
// Mapping files carry the first form; the kern looks for either among the ports of the server.
#pragma once
#include <string_view>

namespace cdj {

// true when `have`, a port of the server, is the port that `want`, a name from a mapping file, stands for
inline bool midi_port_is(std::string_view want, std::string_view have) {
  if (want == have) return true;
  // takes `what` off the front of `text`, false when the text starts otherwise
  const auto take = [](std::string_view& text, std::string_view what) {
    if (text.substr(0, what.size()) != what) return false;
    text.remove_prefix(what.size());
    return true;
  };
  constexpr std::string_view capture = " (capture)", playback = " (playback)";
  if (!take(want, "Midi-Bridge:") || !take(have, "Midi-Bridge:")) return false;
  std::string_view direction;
  if (want.size() > capture.size() && want.substr(want.size() - capture.size()) == capture) direction = "capture";
  else if (want.size() > playback.size() && want.substr(want.size() - playback.size()) == playback) direction = "playback";
  else return false;
  want.remove_suffix(direction.size() + 3);  // " (" and ")"
  // what is left is "<client>:<port>"; a client name may hold a ':' itself, so every one of them is tried as the border
  for (size_t at = want.find(':'); at != std::string_view::npos; at = want.find(':', at + 1)) {
    const std::string_view client = want.substr(0, at);
    std::string_view port = want.substr(at + 1), rest = have;
    if (!take(rest, client) || !take(rest, ":(") || !take(rest, direction) || !take(rest, "_")) continue;
    const size_t digits = rest.find_first_not_of("0123456789");
    if (digits == 0 || digits == std::string_view::npos) continue;
    rest.remove_prefix(digits);
    if (!take(rest, ") ")) continue;
    // 1.6 writes a client name once when the port name repeats it: "Midi Through: Port-0" is the port "Midi Through Port-0"
    if (!port.empty() && port.front() == ' ' && !take(rest, client)) continue;
    if (rest == port) return true;
  }
  return false;
}

}  // namespace cdj

// Pure routing of one received datagram to the bridge's logic and to an answer; no sockets.
#pragma once
#include <cstddef>
#include <cstdint>

#include "bridge.h"

namespace cdj::link {

struct Antwort {
  char daten[256];
  size_t groesse = 0;
};

class Kanal {
 public:
  explicit Kanal(Bruecke& b) : b_(b) {}

  // Handles one datagram at host time jetzt_us. Returns true and fills `antwort` when the datagram
  // is a page command that is answered (/link/an, /link/frage); every other datagram, wrong type
  // strings and garbage included, is ignored and returns false.
  bool paket(const char* p, size_t laenge, int64_t jetzt_us, Antwort& antwort);

 private:
  void stand_antwort(int32_t nr, int64_t jetzt_us, Antwort& antwort) const;
  Bruecke& b_;
};

}  // namespace cdj::link

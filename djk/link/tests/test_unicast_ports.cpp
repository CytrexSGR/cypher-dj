// Pins the local change to the pinned Link copy: the library's own unicast sockets never share a port.
// With SO_REUSEADDR on them (upstream) several ephemeral binds can land on one port when the host reserves a block inside
// the ephemeral range, and a unicast datagram then reaches only one of the sockets (a peer never joins). The sockets are
// opened through the library's Context on 127.0.0.1; nothing is sent, no Link session exists.
#include <cstdio>
#include <set>
#include <vector>

#include <ableton/platforms/Config.hpp>

int main() {
  using Ctx = ableton::link::platform::IoContext;
  Ctx io;
  const auto lo = ableton::discovery::makeAddress("127.0.0.1");
  constexpr int kRounds = 40, kPerRound = 4;  // 160 binds; about a third land on the reserved-block boundary
  std::set<unsigned short> seen;
  int total = 0;
  for (int r = 0; r < kRounds; ++r) {
    std::vector<Ctx::Socket<512>> held;  // keep every socket of the round open at the same time
    for (int i = 0; i < kPerRound; ++i) {
      held.push_back(io.openUnicastSocket<512>(lo));
      const unsigned short port = held.back().endpoint().port();
      for (size_t j = 0; j + 1 < held.size(); ++j) {
        if (held[j].endpoint().port() == port) {
          std::fprintf(stderr, "round %d: two unicast sockets share port %u\n", r, port);
          return 1;
        }
      }
      ++total;
      seen.insert(port);
    }
  }
  std::printf("ok: %d unicast sockets, %zu distinct ports seen, none shared inside a round\n", total, seen.size());
  return 0;
}

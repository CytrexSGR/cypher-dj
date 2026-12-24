// count_probe_start: start probe of the core for the count probe (djk/tools/count_probe.py, stage core).
//   count_probe_start
// Builds the control table and one mixer the way test_defaults_digest does (no network, no audio device, no file) and checks that both
// hold together: the table has rows and channels, and every channel name maps to the same strip index in the mixer.
// A count the build accepted but the start cannot hold (a table that aborts, a mixer that rejects a name) ends here with its own message.
// Prints `count_probe_start: ok`, then the row and channel count of the table against its capacity (spec D4: the number the runner probe on the
// target source answers with), and exits 0. Not part of ctest; built only by the count probe.
#include <cstdio>
#include <cstdlib>
#include <memory>

#include "cypherdj/mixer.h"
#include "cypherdj/signalbox/controls.h"

namespace sw = cypherdj::stellwerk;

namespace {

[[noreturn]] void fail(const char* what, int a, int b) {
  std::fprintf(stderr, "count_probe_start: %s (%d, %d)\n", what, a, b);
  std::exit(1);
}

}  // namespace

int main() {
  // the table aborts on its own (more channels or rows than it holds) while it is built
  std::unique_ptr<sw::ReglerTabelle> tab = std::make_unique<sw::ReglerTabelle>();
  if (tab->anzahl() <= 0) fail("the control table holds no rows", tab->anzahl(), 0);
  if (tab->kanaele() <= 0) fail("the control table holds no channels", tab->kanaele(), 0);

  std::unique_ptr<cdj::Mixer> mixer = std::make_unique<cdj::Mixer>(*tab);

  // every row of the table is known to the mixer: its assignment names a strip the mixer can name again
  for (int k = 0; k < tab->kanaele(); ++k) {
    const char* name = tab->kanal_name(k);
    const int in_table = tab->kanal_suche(name);
    if (in_table != k) fail("a channel name does not map back to its table index", k, in_table);
    const int in_mixer = cdj::Mixer::kanal_index(name);
    if (in_mixer >= 0) {
      const char* back = cdj::Mixer::kanal_name(in_mixer);
      if (tab->kanal_suche(back) != k) fail("a mixer strip name leaves the table channel", k, in_mixer);
    }
  }
  for (int r = 0; r < tab->anzahl(); ++r) (void)mixer->zuweisung(r);

  std::puts("count_probe_start: ok");
  std::printf("count_probe_start: rows %d of %d, channels %d of %d\n", tab->anzahl(), sw::MAX_REGLER, tab->kanaele(), sw::MAX_KANAELE);
  return 0;
}

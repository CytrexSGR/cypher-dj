// Wave 28 K4: how the kern opens the envelope ring file. A new file gets the extension block and its flag; a file of the size from before the extension
// (header and 16 channels) is grown in place with the first 16 channels untouched and the flag set; a file of any other size is refused. Temp folder only.
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include "../src/programm/start.h"
#include "cypherdj/hulls.h"

static int fehler = 0;
#define PRUEFE(x) do { if (!(x)) { std::printf("FEHLER %s:%d %s\n", __FILE__, __LINE__, #x); ++fehler; } } while (0)

static long groesse(const std::string& pfad) {
  struct stat st;
  return stat(pfad.c_str(), &st) == 0 ? (long)st.st_size : -1;
}

int main() {
  char vorlage[] = "/tmp/huellen_start_XXXXXX";
  const char* ordner = mkdtemp(vorlage);
  PRUEFE(ordner != nullptr);
  if (!ordner) return 2;
  const std::string neu = std::string(ordner) + "/neu", alt = std::string(ordner) + "/alt", krumm = std::string(ordner) + "/krumm";

  // a new file: full size, header valid, flag set
  cdj_huellen_kopf* h = programm::oeffne_huellen_pfad(neu.c_str());
  PRUEFE(h != nullptr);
  PRUEFE(groesse(neu) == (long)CDJ_HUELLEN_BYTES);
  PRUEFE(h && cdj_huellen_gueltig(h) && cdj_huellen_zusatz_n(h) == CDJ_HUELLEN_ZUSATZ);
  if (h) munmap(h, CDJ_HUELLEN_BYTES);

  // a ring of before: header version 1 / 16 channels, reserve zero, 16-channel size, some written bytes (a record pattern and w)
  {
    std::vector<unsigned char> alt_ring(CDJ_HUELLEN_BYTES_HAUPT, 0);
    cdj_huellen_kopf k;
    cdj_huellen_init(&k);
    k.reserve[0] = 0;
    cdj_setze(&k.w, 1234);
    std::memcpy(alt_ring.data(), &k, 64);
    for (size_t i = 64; i < alt_ring.size(); i += 4093) alt_ring[i] = (unsigned char)(i * 31u + 7u);
    FILE* f = std::fopen(alt.c_str(), "wb");
    std::fwrite(alt_ring.data(), 1, alt_ring.size(), f);
    std::fclose(f);
    PRUEFE(groesse(alt) == (long)CDJ_HUELLEN_BYTES_HAUPT);
    cdj_huellen_kopf* g = programm::oeffne_huellen_pfad(alt.c_str());
    PRUEFE(g != nullptr);
    PRUEFE(groesse(alt) == (long)CDJ_HUELLEN_BYTES);
    if (g) {
      PRUEFE(cdj_huellen_gueltig(g) && cdj_huellen_zusatz_n(g) == CDJ_HUELLEN_ZUSATZ);
      PRUEFE(cdj_lade(&g->w) == 1234);   // continued, not restarted
      bool gleich = true;
      for (size_t i = 64; i < alt_ring.size(); ++i)
        if (((unsigned char*)g)[i] != alt_ring[i]) { gleich = false; break; }
      PRUEFE(gleich);                      // the 16 channels are byte for byte what they were
      bool leer = true;
      for (size_t i = CDJ_HUELLEN_BYTES_HAUPT; i < CDJ_HUELLEN_BYTES; ++i)
        if (((unsigned char*)g)[i] != 0) { leer = false; break; }
      PRUEFE(leer);                        // the new extension block starts zero
      munmap(g, CDJ_HUELLEN_BYTES);
    }
  }
  // a file of any other size is refused and left as it is
  {
    int fd = open(krumm.c_str(), O_RDWR | O_CREAT, 0600);
    PRUEFE(ftruncate(fd, 5000) == 0);
    close(fd);
    PRUEFE(programm::oeffne_huellen_pfad(krumm.c_str()) == nullptr);
    PRUEFE(groesse(krumm) == 5000);
  }
  std::string rm = std::string("rm -rf '") + ordner + "'";
  if (std::system(rm.c_str()) != 0) std::printf("cleanup failed\n");
  std::printf("%s\n", fehler ? "ROT" : "GRUEN");
  return fehler ? 1 : 0;
}

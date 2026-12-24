// How the core opens the envelope ring file. A new file gets the main block, the extension block and its flag. A file that holds the main block plus
// k whole extension channels (0 <= k < this build's extension count) and a valid header is grown in place: the main block stays, the whole extension
// block is zero and the flag is set. A file of any other size, or a short file with an invalid header, is refused and left as it is. Temp folder only.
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

static constexpr size_t KANAL_BYTES = (size_t)CDJ_HUELLEN_CAP * 64u;   // one whole extension channel
static size_t mit_kanaelen(unsigned k) { return CDJ_HUELLEN_BYTES_HAUPT + k * KANAL_BYTES; }

// A ring file of `bytes` bytes whose header names k extension channels, with w = 1234 and a byte pattern behind the header.
static std::vector<unsigned char> ring_bild(size_t bytes, unsigned k) {
  std::vector<unsigned char> b(bytes, 0);
  cdj_huellen_kopf kopf;
  cdj_huellen_init(&kopf);
  kopf.reserve[0] = k;
  cdj_setze(&kopf.w, 1234);
  std::memcpy(b.data(), &kopf, 64);
  for (size_t i = 64; i < b.size(); i += 4093) b[i] = (unsigned char)(i * 31u + 7u);
  return b;
}
static void schreibe(const std::string& pfad, const std::vector<unsigned char>& b) {
  FILE* f = std::fopen(pfad.c_str(), "wb");
  PRUEFE(f != nullptr);
  if (!f) return;
  PRUEFE(std::fwrite(b.data(), 1, b.size(), f) == b.size());
  std::fclose(f);
}
static std::vector<unsigned char> lies(const std::string& pfad) {
  std::vector<unsigned char> b((size_t)groesse(pfad));
  FILE* f = std::fopen(pfad.c_str(), "rb");
  if (!f || std::fread(b.data(), 1, b.size(), f) != b.size()) b.clear();
  if (f) std::fclose(f);
  return b;
}

// Opens a file written from `vor`: it must be grown (or kept) to the full size, flag set, w kept, the main block as before. A file whose header already
// names this build's extension count keeps every byte; any other one has its whole extension block cleared (the stride changed, old history is wrong).
static void oeffnet(const std::string& pfad, const std::vector<unsigned char>& vor) {
  schreibe(pfad, vor);
  cdj_huellen_kopf* g = programm::oeffne_huellen_pfad(pfad.c_str());
  PRUEFE(g != nullptr);
  PRUEFE(groesse(pfad) == (long)CDJ_HUELLEN_BYTES);
  if (!g) return;
  PRUEFE(cdj_huellen_gueltig(g) && cdj_huellen_zusatz_n(g) == CDJ_HUELLEN_ZUSATZ);
  PRUEFE(cdj_lade(&g->w) == 1234);   // continued, not restarted
  const unsigned char* b = (const unsigned char*)g;
  unsigned k_vor = 0;
  std::memcpy(&k_vor, vor.data() + 20, sizeof k_vor);   // header reserve[0]
  const bool gleich = k_vor == CDJ_HUELLEN_ZUSATZ;
  const size_t behalten = gleich ? vor.size() : (size_t)CDJ_HUELLEN_BYTES_HAUPT;
  PRUEFE(std::memcmp(b + 64, vor.data() + 64, behalten - 64) == 0);
  if (!gleich && vor.size() > CDJ_HUELLEN_BYTES_HAUPT) {   // the case is only a proof when the old extension bytes were not already zero
    bool alt = false;
    for (size_t i = CDJ_HUELLEN_BYTES_HAUPT; i < vor.size(); ++i)
      if (vor[i] != 0) { alt = true; break; }
    PRUEFE(alt);
  }
  bool leer = true;
  for (size_t i = behalten; i < CDJ_HUELLEN_BYTES; ++i)
    if (b[i] != 0) { leer = false; break; }
  PRUEFE(leer);
  munmap(g, CDJ_HUELLEN_BYTES);
}

// Refused and left byte for byte as it was.
static void lehnt_ab(const std::string& pfad, const std::vector<unsigned char>& vor) {
  schreibe(pfad, vor);
  PRUEFE(programm::oeffne_huellen_pfad(pfad.c_str()) == nullptr);
  PRUEFE(lies(pfad) == vor);
}

int main() {
  char vorlage[] = "/tmp/huellen_start_XXXXXX";
  const char* ordner = mkdtemp(vorlage);
  PRUEFE(ordner != nullptr);
  if (!ordner) return 2;
  const std::string o = ordner;

  // a new file: full size, header valid, flag set
  const std::string neu = o + "/neu";
  cdj_huellen_kopf* h = programm::oeffne_huellen_pfad(neu.c_str());
  PRUEFE(h != nullptr);
  PRUEFE(groesse(neu) == (long)CDJ_HUELLEN_BYTES);
  PRUEFE(h && cdj_huellen_gueltig(h) && cdj_huellen_zusatz_n(h) == CDJ_HUELLEN_ZUSATZ);
  if (h) munmap(h, CDJ_HUELLEN_BYTES);

  // every shorter ring of whole channels: k = 0 is the ring of before the extension, the rest are rings of builds with fewer places
  for (unsigned k = 0; k < CDJ_HUELLEN_ZUSATZ; ++k) oeffnet(o + "/kurz", ring_bild(mit_kanaelen(k), k));
  // this build's size: valid, unchanged
  oeffnet(o + "/voll", ring_bild(CDJ_HUELLEN_BYTES, CDJ_HUELLEN_ZUSATZ));
  // a grow that stopped between the new length and the flag: the flag is completed
  oeffnet(o + "/ohne_fahne", ring_bild(CDJ_HUELLEN_BYTES, CDJ_HUELLEN_ZUSATZ - 1u));

  // no whole channel, one channel too long, a foreign file
  lehnt_ab(o + "/krumm", ring_bild(CDJ_HUELLEN_BYTES - 64, CDJ_HUELLEN_ZUSATZ));
  lehnt_ab(o + "/krumm2", ring_bild(CDJ_HUELLEN_BYTES_HAUPT + 5000, 0));
  lehnt_ab(o + "/lang", ring_bild(mit_kanaelen(CDJ_HUELLEN_ZUSATZ + 1u), CDJ_HUELLEN_ZUSATZ + 1u));
  lehnt_ab(o + "/winzig", std::vector<unsigned char>(5000, 0));
  // the right size but no ring header: not grown
  lehnt_ab(o + "/fremd", std::vector<unsigned char>(mit_kanaelen(0), 0));

  std::string rm = std::string("rm -rf '") + ordner + "'";
  if (std::system(rm.c_str()) != 0) std::printf("cleanup failed\n");
  std::printf("%s\n", fehler ? "ROT" : "GRUEN");
  return fehler ? 1 : 0;
}

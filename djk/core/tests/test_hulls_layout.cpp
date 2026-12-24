// Layout des Hüllkurven-Rings (INTERFACES §6.2): Kopf 64 Bytes, w bei 32, Datensatz 64 Bytes, Lage r·16+c.
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include "cypherdj/hulls.h"

static int fehler = 0;
#define PRUEFE(x) do { if (!(x)) { std::printf("FEHLER %s:%d %s\n", __FILE__, __LINE__, #x); ++fehler; } } while (0)

int main() {
  PRUEFE(sizeof(cdj_huellen_kopf) == 64);
  PRUEFE(sizeof(cdj_huellen_satz) == 64);
  PRUEFE(offsetof(cdj_huellen_kopf, w) == 32);
  PRUEFE(offsetof(cdj_huellen_satz, band) == 24);
  // wave 28 K4: the 16 channels keep their layout (an old reader sees the same ring); behind them sits an extension block: stream 10 and the five places without a player
  PRUEFE(CDJ_HUELLEN_BYTES_HAUPT == 64u + 16384u * 16u * 64u);
  PRUEFE(CDJ_HUELLEN_ZUSATZ == 6u);
  PRUEFE(CDJ_HUELLEN_BYTES == CDJ_HUELLEN_BYTES_HAUPT + 16384u * 6u * 64u);
  void* p = std::aligned_alloc(64, CDJ_HUELLEN_BYTES);
  std::memset(p, 0x5a, CDJ_HUELLEN_BYTES);
  auto* k = static_cast<cdj_huellen_kopf*>(p);
  PRUEFE(!cdj_huellen_gueltig(k));
  cdj_huellen_init(k);
  PRUEFE(cdj_huellen_gueltig(k));
  PRUEFE(std::memcmp(k->magic, "CDJH", 4) == 0 && k->rate_hz == 1000 && k->n_kanaele == 16 && k->cap == 16384);
  PRUEFE(cdj_lade(&k->w) == 0);
  PRUEFE(k->version == 1 && k->n_kanaele == 16);   // the fields an old reader checks are unchanged
  PRUEFE(k->reserve[0] == CDJ_HUELLEN_ZUSATZ);      // the new field: extension channels behind the 16
  PRUEFE(cdj_huellen_zusatz_n(k) == 6u);
  cdj_huellen_kopf alt = *k;                         // a header of a ring from before the extension: reserve all zero
  alt.reserve[0] = 0;
  PRUEFE(cdj_huellen_gueltig(&alt) && cdj_huellen_zusatz_n(&alt) == 0u);
  // the reader takes any extension count from 1 up to its bound (the extension slots of the pult.json ring) and uses it as the stride
  alt.reserve[0] = 1;
  PRUEFE(cdj_huellen_zusatz_n(&alt) == 1u);                       // a ring of a four-place build
  PRUEFE(cdj_huellen_zusatz_n_bis(&alt, 6u) == 1u);               // a reader of this build reads that ring too
  alt.reserve[0] = 6;
  PRUEFE(cdj_huellen_zusatz_n_bis(&alt, 6u) == 6u);               // six extension channels
  PRUEFE(cdj_huellen_zusatz_n(&alt) == (CDJ_HUELLEN_ZUSATZ >= 6u ? 6u : 0u));   // the bound of this build is the table: above it, none
  alt.reserve[0] = 7;                                             // above the bound: it uses none rather than guess
  PRUEFE(cdj_huellen_zusatz_n_bis(&alt, 6u) == 0u);
  PRUEFE(cdj_huellen_zusatz_n_bis(&alt, 1u) == 0u);
  alt.reserve[0] = 6;
  PRUEFE(cdj_huellen_zusatz_n_bis(&alt, 1u) == 0u);               // a reader with the bound of a four-place build refuses a ring of six
  // the stride is the count of the header: record r of channel x at HAUPT + ((r % cap) * n + x) * 64
  PRUEFE((char*)cdj_huellen_zusatz_ort_n(k, 5, 0, 6u) - (char*)p == (long)CDJ_HUELLEN_BYTES_HAUPT + 5 * 6 * 64);
  PRUEFE((char*)cdj_huellen_zusatz_ort_n(k, 5, 5, 6u) - (char*)p == (long)CDJ_HUELLEN_BYTES_HAUPT + (5 * 6 + 5) * 64);
  PRUEFE((char*)cdj_huellen_zusatz_ort_n(k, 16385, 2, 6u) - (char*)p == (long)CDJ_HUELLEN_BYTES_HAUPT + (1 * 6 + 2) * 64);
  PRUEFE((char*)cdj_huellen_zusatz_ort_n(k, 5, 0, 1u) == (char*)cdj_huellen_zusatz_ort_n(k, 5, 0, CDJ_HUELLEN_ZUSATZ) || CDJ_HUELLEN_ZUSATZ != 1u);
  // Lage: Datensatz r=16385 (läuft um auf 1), Kanal 3
  cdj_huellen_satz* s = cdj_huellen_ort(k, 16385, 3);
  PRUEFE((char*)s - (char*)p == 64 + (1 * 16 + 3) * 64);
  // the extension channel: record r at the end of the 16-channel block, one 64-byte record per row
  PRUEFE((char*)cdj_huellen_zusatz_ort(k, 16385, 0) - (char*)p == (long)CDJ_HUELLEN_BYTES_HAUPT + 1 * 6 * 64);
  PRUEFE((char*)cdj_huellen_zusatz_ort(k, 5, 0) - (char*)p == (long)CDJ_HUELLEN_BYTES_HAUPT + 5 * 6 * 64);
  PRUEFE((char*)cdj_huellen_zusatz_ort(k, 16383, 5) + 64 == (char*)p + CDJ_HUELLEN_BYTES);   // the last channel of the last record ends the file
  std::free(p);
  std::printf("%s\n", fehler ? "ROT" : "GRUEN");
  return fehler ? 1 : 0;
}

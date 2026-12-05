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
  // wave 28 K4: the 16 channels keep their layout (an old reader sees the same ring); stream 10 is an extension block behind them, one more channel
  PRUEFE(CDJ_HUELLEN_BYTES_HAUPT == 64u + 16384u * 16u * 64u);
  PRUEFE(CDJ_HUELLEN_ZUSATZ == 1u);
  PRUEFE(CDJ_HUELLEN_BYTES == CDJ_HUELLEN_BYTES_HAUPT + 16384u * 1u * 64u);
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
  PRUEFE(cdj_huellen_zusatz_n(k) == 1u);
  cdj_huellen_kopf alt = *k;                         // a header of a ring from before the extension: reserve all zero
  alt.reserve[0] = 0;
  PRUEFE(cdj_huellen_gueltig(&alt) && cdj_huellen_zusatz_n(&alt) == 0u);
  alt.reserve[0] = 7;                                // more than this build knows: it uses none rather than guess the stride
  PRUEFE(cdj_huellen_zusatz_n(&alt) == 0u);
  // Lage: Datensatz r=16385 (läuft um auf 1), Kanal 3
  cdj_huellen_satz* s = cdj_huellen_ort(k, 16385, 3);
  PRUEFE((char*)s - (char*)p == 64 + (1 * 16 + 3) * 64);
  // the extension channel: record r at the end of the 16-channel block, one 64-byte record per row
  PRUEFE((char*)cdj_huellen_zusatz_ort(k, 16385, 0) - (char*)p == (long)CDJ_HUELLEN_BYTES_HAUPT + 1 * 64);
  PRUEFE((char*)cdj_huellen_zusatz_ort(k, 5, 0) - (char*)p == (long)CDJ_HUELLEN_BYTES_HAUPT + 5 * 64);
  PRUEFE((char*)cdj_huellen_zusatz_ort(k, 16383, 0) + 64 == (char*)p + CDJ_HUELLEN_BYTES);   // the last record ends the file
  std::free(p);
  std::printf("%s\n", fehler ? "ROT" : "GRUEN");
  return fehler ? 1 : 0;
}

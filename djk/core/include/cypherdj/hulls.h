/* Hüllkurven-Ring Kern -> Analyse nach INTERFACES.md §6.2, Version 1 (cap 16384, Änderung 2026-09-28).
 * Little Endian, Kopf 64 Bytes, dann cap·16 Datensätze zu 64 Bytes; Datensatz r von Kanal c bei 64 + ((r % cap)·16 + c)·64.
 * Der Kern schreibt alle 16 Kanäle eines Datensatzes, dann w = r + 1 (Release). Anlegen: nur der Kern.
 * Wave 28 K4 (stream 10): the 16 channels keep their place and the header fields an old reader checks stay as they were (version 1, 16 channels), so an old
 * reader reads the same ring. Behind the 16-channel block comes an extension block of cap · n_zusatz records (n_zusatz = header reserve[0], 0 in a ring from
 * before): record r of extension channel x at CDJ_HUELLEN_BYTES_HAUPT + ((r % cap)·n_zusatz + x)·64, channel number 16 + x. The kern writes the extension
 * records of a row before it publishes w = r + 1, like the others. A ring file with fewer whole extension channels is
 * grown by the kern at start: the main block stays, the whole extension block is cleared before the new n_zusatz is set, so no record of the old stride
 * is read with the new one. */
#ifndef CYPHERDJ_HUELLEN_H
#define CYPHERDJ_HUELLEN_H
#include <stddef.h>
#include <stdint.h>
#include <string.h>
#include "cypherdj/ring.h"   /* cdj_lade, cdj_setze */
#include "cypherdj/pult_zahlen.h"   /* the slot counts and the Baukasten stream slots */

#define CDJ_HUELLEN_VERSION 1u
#define CDJ_HUELLEN_RATE 1000u
#define CDJ_HUELLEN_KANAELE CDJ_PULT_ENVELOPE_MAIN_SLOTS
#define CDJ_HUELLEN_CAP 16384u
#define CDJ_HUELLEN_ZUSATZ CDJ_PULT_ENVELOPE_EXTENSION_SLOTS   /* extension channels this build writes, and the bound of what it reads: slot 16 and the slots after it */
/* Ring slots of the Baukasten streams, X(stream, slot): the one table behind Kern::huellen_block and the huellen_slots key of kern-faehigkeiten.json
 * (streams 1..3 sit in slots 4..6, stream 8 has no slot, stream 10 sits in the extension channel 16). */
#define CDJ_HUELLEN_STROM_SLOTS(X) CDJ_PULT_ENVELOPE_BK_STREAM_SLOTS(X)
#define CDJ_HUELLEN_BYTES_HAUPT ((size_t)64 + (size_t)CDJ_HUELLEN_CAP * CDJ_HUELLEN_KANAELE * 64u)   /* the ring of before: header and 16 channels */
#define CDJ_HUELLEN_BYTES (CDJ_HUELLEN_BYTES_HAUPT + (size_t)CDJ_HUELLEN_CAP * CDJ_HUELLEN_ZUSATZ * 64u)

typedef struct {
  char magic[4];        /*  0: "CDJH" */
  uint32_t version;     /*  4 */
  uint32_t rate_hz;     /*  8 */
  uint32_t n_kanaele;   /* 12 */
  uint32_t cap;         /* 16 */
  uint32_t reserve[3];  /* 20: reserve[0] = n_zusatz (extension channels behind the 16, 0 in a ring from before), the rest 0 */
  uint64_t w;           /* 32: geschriebene Datensätze, monoton */
  uint8_t reserve2[24]; /* 40 */
} cdj_huellen_kopf;

#ifdef __cplusplus
static_assert(CDJ_HUELLEN_KANAELE == 16u && CDJ_HUELLEN_ZUSATZ >= 1u, "envelope ring v1 (hulls.h): 16 main channels and at least one extension channel; the extension count is the header's reserve[0] and the readers take it as the stride");
#else
_Static_assert(CDJ_HUELLEN_KANAELE == 16u && CDJ_HUELLEN_ZUSATZ >= 1u, "envelope ring v1 (hulls.h): 16 main channels and at least one extension channel; the extension count is the header's reserve[0] and the readers take it as the stride");
#endif

typedef struct {
  int64_t sample;       /*  0: letztes Sample des 48er-Fensters */
  double beat;           /*  8: Master-Beat an `sample` */
  double quell_beat;    /* 16: Quell-Beat des Decks an `sample`, NaN außer Decks */
  float band[6];        /* 24: RMS linear, Sub Tief Tiefmitte Mitte Präsenz Hoch */
  float k_leistung;     /* 48: mittlere K-gewichtete Leistung, Kanäle addiert */
  float spitze;         /* 52: Betragsmaximum */
  float reserve[2];     /* 56 */
} cdj_huellen_satz;

static inline void cdj_huellen_init(cdj_huellen_kopf* k) {
  memset(k, 0, 64);
  k->version = CDJ_HUELLEN_VERSION;
  k->rate_hz = CDJ_HUELLEN_RATE;
  k->n_kanaele = CDJ_HUELLEN_KANAELE;
  k->cap = CDJ_HUELLEN_CAP;
  k->reserve[0] = CDJ_HUELLEN_ZUSATZ;
  cdj_setze(&k->w, 0);
  memcpy(k->magic, "CDJH", 4);  /* zuletzt: erst dann gilt der Kopf */
}
/* Extension channels the ring carries and a reader with the bound `bis` can address: the header value when it lies in 1..bis (the stride of the block
 * is that value), else 0. The bound of a build is its extension slot count of the pult.json ring. */
static inline unsigned cdj_huellen_zusatz_n_bis(const cdj_huellen_kopf* k, unsigned bis) {
  return k->reserve[0] >= 1u && k->reserve[0] <= bis ? k->reserve[0] : 0u;
}
static inline unsigned cdj_huellen_zusatz_n(const cdj_huellen_kopf* k) {
  return cdj_huellen_zusatz_n_bis(k, CDJ_HUELLEN_ZUSATZ);
}
static inline int cdj_huellen_gueltig(const cdj_huellen_kopf* k) {
  return memcmp(k->magic, "CDJH", 4) == 0 && k->version == CDJ_HUELLEN_VERSION && k->rate_hz == CDJ_HUELLEN_RATE &&
         k->n_kanaele == CDJ_HUELLEN_KANAELE && k->cap == CDJ_HUELLEN_CAP;
}
static inline cdj_huellen_satz* cdj_huellen_ort(cdj_huellen_kopf* k, uint64_t r, unsigned c) {
  return (cdj_huellen_satz*)((char*)k + 64 + ((r % CDJ_HUELLEN_CAP) * CDJ_HUELLEN_KANAELE + c) * 64u);
}
/* Extension channel x (slot 16 + x) of record r in a ring whose header names n extension channels (stride n); only for x < n and a file of
 * CDJ_HUELLEN_BYTES_HAUPT + cap * n * 64 bytes. */
static inline cdj_huellen_satz* cdj_huellen_zusatz_ort_n(cdj_huellen_kopf* k, uint64_t r, unsigned x, unsigned n) {
  return (cdj_huellen_satz*)((char*)k + CDJ_HUELLEN_BYTES_HAUPT + ((r % CDJ_HUELLEN_CAP) * n + x) * 64u);
}
/* The same for a ring of this build (n = CDJ_HUELLEN_ZUSATZ; only for a ring with cdj_huellen_zusatz_n(k) == CDJ_HUELLEN_ZUSATZ). */
static inline cdj_huellen_satz* cdj_huellen_zusatz_ort(cdj_huellen_kopf* k, uint64_t r, unsigned x) {
  return cdj_huellen_zusatz_ort_n(k, r, x, CDJ_HUELLEN_ZUSATZ);
}
#ifdef __cplusplus
static_assert(sizeof(cdj_huellen_kopf) == 64, "Kopf 64");
static_assert(sizeof(cdj_huellen_satz) == 64, "Satz 64");
static_assert(offsetof(cdj_huellen_kopf, w) == 32, "w bei 32");
#endif
#endif

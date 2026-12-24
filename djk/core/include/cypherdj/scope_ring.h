/* Live tap ring kern -> page server (INTERFACES.md section 6.6, version 1): the real stereo samples of up to CDJ_SCOPE_SLOTS selected points of
 * the signal path (/k/scope/tap). Little endian. Layout: 64 bytes file header, then one 64-byte header per slot, then per slot cap floats left followed
 * by cap floats right (planar ring). Created by the kern only (O_CREAT, 0600). Readers (ui/areas/live/tap_ring.ts) use plain file reads:
 *  - the selection fields (kind, nr, point, art, since) change under gen: odd while they change; a reader reads gen before and after and needs the
 *    same even number.
 *  - w counts the frames written for the slot, monotonic, stored with release after the samples; frame f lives at f % cap. Frames before `since`
 *    belong to an earlier selection and are never part of the current one. */
#ifndef CYPHERDJ_SCOPE_RING_H
#define CYPHERDJ_SCOPE_RING_H

#include <stddef.h>
#include <stdint.h>
#include <string.h>

#include "cypherdj/ring.h" /* cdj_lade, cdj_setze */

#define CDJ_SCOPE_VERSION 1u
#define CDJ_SCOPE_RATE 48000u
#define CDJ_SCOPE_SLOTS 2u
#define CDJ_SCOPE_CAP 32768u /* frames per slot, 683 ms */
#define CDJ_SCOPE_HEAD 64u
#define CDJ_SCOPE_SLOT_HEAD 64u
#define CDJ_SCOPE_BYTES ((size_t)CDJ_SCOPE_HEAD + (size_t)CDJ_SCOPE_SLOTS * CDJ_SCOPE_SLOT_HEAD + (size_t)CDJ_SCOPE_SLOTS * 2u * CDJ_SCOPE_CAP * sizeof(float))

/* kind of a point (field `kind` of /k/scope/tap and of the slot header) */
#define CDJ_SCOPE_OFF 0
#define CDJ_SCOPE_PLACE 1  /* nr 1..places: the strip tap of a place, behind the whole channel strip, in front of the fader */
#define CDJ_SCOPE_STREAM 2 /* nr 1..streams: the raw stream buffer, in front of any fader */
#define CDJ_SCOPE_TRACK 3  /* nr 1..arrangement tracks; point 0 the strip input, 1 what the track sends on */
#define CDJ_SCOPE_GROUP 4  /* nr 1..groups; point 0 the member sum, 1 what the group sends on */
#define CDJ_SCOPE_RETURN 5 /* nr 1..returns; point 0 the input behind the Hall blend, 1 what the return sends on */
#define CDJ_SCOPE_PM 6     /* nr 1: the production master; point 0 in front of its chain, 1 behind chain and fader */
#define CDJ_SCOPE_STAGE 7  /* an insert stage: art = the stage kind (ArrInsArt), nr = its 1-based pool slot; point 0 in front of it, 1 behind it */
#define CDJ_SCOPE_KINDS 8

/* state of a slot */
#define CDJ_SCOPE_STATE_OFF 0
#define CDJ_SCOPE_STATE_LIVE 1
#define CDJ_SCOPE_STATE_GONE 2 /* the point does not exist (track deleted, place cleared, stage removed): zeros are written */

typedef struct {
  char magic[4]; /* "CDJS" */
  uint32_t version;
  uint32_t rate;
  uint32_t slots;
  uint32_t cap;
  uint32_t reserve[11];
} cdj_scope_head;

typedef struct {
  uint64_t gen;   /*  0 */
  uint64_t w;     /*  8 */
  uint64_t since; /* 16 */
  int32_t kind;   /* 24 */
  int32_t nr;     /* 28 */
  int32_t point;  /* 32 */
  int32_t art;    /* 36 */
  int32_t state;  /* 40 */
  int32_t reserve[5];
} cdj_scope_slot;

#ifdef __cplusplus
static_assert(sizeof(cdj_scope_head) == 64, "scope head 64");
static_assert(sizeof(cdj_scope_slot) == 64, "scope slot head 64");
static_assert(offsetof(cdj_scope_slot, w) == 8 && offsetof(cdj_scope_slot, kind) == 24 && offsetof(cdj_scope_slot, state) == 40, "scope slot layout");
#endif

static inline cdj_scope_slot* cdj_scope_slot_of(cdj_scope_head* h, unsigned s) {
  return (cdj_scope_slot*)((char*)h + CDJ_SCOPE_HEAD + s * CDJ_SCOPE_SLOT_HEAD);
}
/* channel c (0 left, 1 right) of slot s: CDJ_SCOPE_CAP floats */
static inline float* cdj_scope_data(cdj_scope_head* h, unsigned s, unsigned c) {
  return (float*)((char*)h + CDJ_SCOPE_HEAD + CDJ_SCOPE_SLOTS * CDJ_SCOPE_SLOT_HEAD) + (size_t)(s * 2u + c) * CDJ_SCOPE_CAP;
}
static inline void cdj_scope_init(cdj_scope_head* h) {
  memset(h, 0, CDJ_SCOPE_BYTES);
  h->version = CDJ_SCOPE_VERSION;
  h->rate = CDJ_SCOPE_RATE;
  h->slots = CDJ_SCOPE_SLOTS;
  h->cap = CDJ_SCOPE_CAP;
  memcpy(h->magic, "CDJS", 4); /* last: the header counts from here on */
}
static inline int cdj_scope_valid(const cdj_scope_head* h) {
  return memcmp(h->magic, "CDJS", 4) == 0 && h->version == CDJ_SCOPE_VERSION && h->rate == CDJ_SCOPE_RATE && h->slots == CDJ_SCOPE_SLOTS &&
         h->cap == CDJ_SCOPE_CAP;
}

#endif

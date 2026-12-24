// Live tap: the range check of a point of /k/scope/tap, shared by the net thread and the kern. For an insert stage it also resolves the global slot.
// Apart from scope_tap.h because it needs the pool sizes of arr_inserts.h, which includes scope_tap.h.
#pragma once

#include "cypherdj/arr_inserts.h"
#include "cypherdj/scope_tap.h"

namespace cdj {

// true: p names a point of this build (a point that exists in no playback is valid and reads "gone"). CDJ_SCOPE_OFF needs no number.
inline bool scope_point_valid(ScopePoint& p) {
  p.stage = -1;
  if (p.point != SCOPE_PRE && p.point != SCOPE_POST) return false;
  if (p.kind != CDJ_SCOPE_STAGE && p.art != 0) return false;
  auto in = [&](int hoch) { return p.nr >= 1 && p.nr <= hoch; };
  switch (p.kind) {
    case CDJ_SCOPE_OFF: return p.nr == 0 && p.point == 0;
    case CDJ_SCOPE_PLACE: return p.point == 0 && in(PULT_PLACES);
    case CDJ_SCOPE_STREAM: return p.point == 0 && in(PULT_STREAMS);
    case CDJ_SCOPE_TRACK: return in(ARR_SPUREN);
    case CDJ_SCOPE_GROUP: return in(ARR_GRUPPEN);
    case CDJ_SCOPE_RETURN: return in(ARR_RETURNS);
    case CDJ_SCOPE_PM: return p.nr == 1;
    case CDJ_SCOPE_STAGE:
      if (p.art < 1 || p.art > static_cast<int>(ArrInsArt::bild) || p.nr < 1 || p.nr > ARR_INS_ALLE) return false;
      p.stage = ins_global(static_cast<ArrInsArt>(p.art), p.nr - 1);
      return p.stage >= 0;
    default: return false;
  }
}

}  // namespace cdj

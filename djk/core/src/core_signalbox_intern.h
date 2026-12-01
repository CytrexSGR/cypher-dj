// Shared helpers of the Kern translation units split out of core_signalbox.cpp (core_commands25.cpp, core_melden.cpp).
#pragma once
#include <cstddef>
#include "cypherdj/core.h"

namespace cdj {

namespace stw_intern {

// Kopiert höchstens n − 1 Zeichen und schließt immer ab (gekürzt, wenn die Quelle länger ist).
inline void kopiere(char* ziel, const char* quelle, size_t n) {
  size_t i = 0;
  if (quelle)
    for (; i + 1 < n && quelle[i]; ++i) ziel[i] = quelle[i];
  ziel[i] = '\0';
}

inline cypherdj::stellwerk::Quelle quelle_von(const char* text) {
  cypherdj::stellwerk::Quelle q = cypherdj::stellwerk::Quelle::leitstand;
  cypherdj::stellwerk::quelle_aus_text(text, &q);  // das Netz lässt nur die sechs Namen aus §1.4 durch
  return q;
}

}  // namespace stw_intern

}  // namespace cdj

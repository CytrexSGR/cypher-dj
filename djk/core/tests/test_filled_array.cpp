// One source, initial values (spec 2026-12-20-one-source, "Initial values"): a member behind a generated count is filled with its value
// in every slot, so a larger count from djk/contract/pult.json cannot leave a new slot at zero. The helper is checked at sizes the console
// does not have today (5 and 9), and the input bank's defaults at today's size.
#include <cmath>
#include <cstdint>

#include "cypherdj/input.h"
#include "cypherdj/filled.h"
#include "check.h"

static_assert(cdj::filled<int, 5>(-1)[4] == -1, "the fifth slot is filled, not zero");
static_assert(cdj::filled<double, 9>(0.5)[8] == 0.5, "the ninth slot is filled, not zero");

int main() {
  const auto f = cdj::filled<float, 5>(NAN);
  for (float x : f) PRUEF(std::isnan(x));
  const auto g = cdj::filled<int16_t, 9>(-1);
  for (int16_t x : g) PRUEF(x == -1);
  cdj::EingangsBank b;
  for (int pair = 1; pair <= cdj::PULT_INPUT_PAIRS; ++pair) PRUEF(b.flanke(pair) == -1);
  PRUEF(b.flanke(cdj::PULT_INPUT_PAIRS + 1) == -1);   // out of range answers -1 as before
  PRUEF_ENDE();
}

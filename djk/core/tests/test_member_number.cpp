// Pins cdj::read_member_number (cypherdj/member_number.h), the one reader of the member number inside names that are no
// "/"-paths (for example "ein_1_L", "midi_ein_3", "deck1_loop"): decimal, at least one digit, no leading zero, bounded by the
// caller, no overflow, constexpr and noexcept. The parser tasks of the one-source core names strand rely on exactly these forms.
#include "cypherdj/member_number.h"

#include "check.h"

static_assert(cdj::read_member_number("2", 4, nullptr) == 2, "usable at compile time");
static_assert(noexcept(cdj::read_member_number("2", 4, nullptr)), "must not throw");

int main() {
  const char* e = nullptr;

  // Accepted forms: the number, and *end behind its last digit.
  PRUEF(cdj::read_member_number("1", 4, &e) == 1);
  PRUEF(*e == '\0');
  PRUEF(cdj::read_member_number("4_L", 4, &e) == 4);
  PRUEF(*e == '_');
  PRUEF(cdj::read_member_number("12/x", 16, &e) == 12);
  PRUEF(*e == '/');
  PRUEF(cdj::read_member_number("128", 128, &e) == 128);
  PRUEF(*e == '\0');

  // Refused forms: 0 is returned and *end points at the input.
  const char* const refused_bounded[] = {"0", "01", "x1", "-1", ""};
  for (const char* z : refused_bounded) {
    e = nullptr;
    PRUEF(cdj::read_member_number(z, 4, &e) == 0);
    PRUEF(e == z);
  }
  e = nullptr;
  const char* const five = "5";
  PRUEF(cdj::read_member_number(five, 4, &e) == 0);  // first number above the bound
  PRUEF(e == five);
  e = nullptr;
  const char* const ten = "10";
  PRUEF(cdj::read_member_number(ten, 9, &e) == 0);  // two digits above a one-digit bound
  PRUEF(e == ten);
  e = nullptr;
  const char* const huge = "99999999999";
  PRUEF(cdj::read_member_number(huge, 1000000, &e) == 0);  // must stop before the int overflows
  PRUEF(e == huge);

  // A null string is refused, and end may be null.
  PRUEF(cdj::read_member_number(nullptr, 4, &e) == 0);
  PRUEF(cdj::read_member_number("3", 4, nullptr) == 3);
  PRUEF(cdj::read_member_number("5", 4, nullptr) == 0);

  PRUEF_ENDE();
}

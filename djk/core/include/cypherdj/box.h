// Crate list (rollslip task 19, spec 3.8, INTERFACES 6.5): kiste.json parsed and checked in the net thread against the rules of
// contract/schemas/kiste.schema.json (at most 256 entries). The list keeps, per material, the highest version whose base equals the set base,
// with its stems flag and its position in the file; a material without such a version is not in the list (the encoder skips it, the file
// positions of the others stay). The list is immutable after construction: the callback reads it
// through a pointer it got in Befehl::KISTE and gives the old one back with Ereignis::SCHUSS_FREI (status 2); the net thread deletes it.
#pragma once

#include <cstddef>
#include <cstdint>
#include <string>

namespace cdj {

constexpr int KISTE_MAX = 256;

struct KisteEintrag {
  char material_id[24];  // 16 hex digits
  double basis_bpm;      // base tempo of the chosen version
  int32_t fassung;       // its version number
  int32_t mit_stems;     // 1: load it with its stems
  int32_t datei_index;   // position of the material in kiste.json (0-based, INTERFACES 5.8): what /e/taste kiste_wahl reports
};

class KisteListe {
 public:
  // Net thread only (allocates). nullptr = the text or file is not a valid crate file; `fehler` (if given) names the first broken field.
  // `set_basis_bpm` picks the version of each entry (equal to the milli-bpm). An empty list is valid.
  static KisteListe* aus_text(const std::string& text, double set_basis_bpm, char* fehler = nullptr, size_t fehler_n = 0);
  static KisteListe* aus_datei(const char* pfad, double set_basis_bpm, char* fehler = nullptr, size_t fehler_n = 0);

  int anzahl() const noexcept { return n_; }
  const KisteEintrag& eintrag(int i) const noexcept { return e_[i]; }  // 0 <= i < anzahl()

 private:
  int n_ = 0;
  KisteEintrag e_[KISTE_MAX];
};

}  // namespace cdj

// /k/schuss in the net thread (rollslip task 16, spec 3.7, INTERFACES 4.6): form and range are checked here, the shot file is read here (the
// callback never touches the disk) and travels to the core as a SchussPuffer pointer in Befehl::zeiger. The core hands it back with
// Ereignis::SCHUSS_FREI (status 1) and the net thread frees it. The path is built from the checked fields only:
//   <arbeitsbestand>/<material_id>/fassungen/<bpm1000>_r<fassung>/schuesse/<nr>.f32   (bpm = the tempo of the clock now, the folder name of the version)
#include <cmath>
#include <cstdio>
#include <cstring>

#include "cypherdj/rendition.h"
#include "cypherdj/box.h"
#include "cypherdj/net.h"
#include "cypherdj/net_help.h"
#include "cypherdj/schuss.h"

namespace cdj {

namespace v = cypherdj::osc;

using netz_hilfe::kopiere;
using netz_hilfe::quelle_ok;

SchussPuffer* schuss_lesen(const char* pfad) {
  std::FILE* f = std::fopen(pfad, "rb");
  if (!f) return nullptr;
  SchussPuffer* p = nullptr;
  if (std::fseek(f, 0, SEEK_END) == 0) {
    const long groesse = std::ftell(f);
    const long frames = groesse / 8;   // interleaved stereo float32
    if (groesse > 0 && groesse % 8 == 0 && frames <= SCHUSS_MAX_FRAMES && std::fseek(f, 0, SEEK_SET) == 0) {
      auto* neu = new SchussPuffer();
      neu->daten.resize(static_cast<size_t>(frames) * 2);
      if (std::fread(neu->daten.data(), sizeof(float), neu->daten.size(), f) == neu->daten.size()) {
        for (float& x : neu->daten)
          if (!std::isfinite(x)) x = 0.0f;   // a damaged file must not put NaN into the mix
        p = neu;
      } else {
        delete neu;
      }
    }
  }
  std::fclose(f);
  return p;
}

bool Netz::schuss_paket(const v::Adresse* a, const osc::Nachricht& m) {
  if (a->pfad != v::k_schuss.pfad) return false;
  namespace f = v::feld::k_schuss;
  if (m.anzahl < 9 || m.typen[0] != 'h' || m.typen[1] != 's' || m.typen[3] != 's') return true;   // never read a field of another form
  Befehl b{};
  b.art = Befehl::SCHUSS;
  b.id = m.werte[f::id].h;
  kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
  b.ab_beat = m.werte[f::ab_beat].d;
  kopiere(b.material_id, m.werte[f::material_id].s, sizeof b.material_id);
  b.fassung = m.werte[f::fassung].i;
  b.nr = m.werte[f::schuss_nr].i;
  b.deck = m.werte[f::pad].i;
  b.wert = m.werte[f::pegel_db].f;
  b.politik = m.werte[f::politik].i;
  auto ab = [&](const char* grund) {
    quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, grund);
    return true;
  };
  namespace g = v::bereich::k_schuss;
  if (!quelle_ok(b.quelle) || !material_id_gueltig(m.werte[f::material_id].s) || !std::isfinite(b.ab_beat) || b.fassung < g::fassung_min ||
      b.nr < 1 || b.deck < g::pad_min || b.deck > g::pad_max || !(b.wert >= SCHUSS_DB_MIN && b.wert <= SCHUSS_DB_MAX) ||
      (b.politik != 0 && b.politik != 1))
    return ab("ausserhalb_bereich");
  const long bpm1000 = std::lround(stand_bpm_ * 1000.0);
  if (schuss_ordner_.empty() || bpm1000 < 1 || bpm1000 > 999999) return ab("material_fehlt");
  char pfad[512];
  const int n = std::snprintf(pfad, sizeof pfad, "%s/%s/fassungen/%ld_r%d/schuesse/%d.f32", schuss_ordner_.c_str(), b.material_id, bpm1000,
                              static_cast<int>(b.fassung), static_cast<int>(b.nr));
  if (n <= 0 || n >= static_cast<int>(sizeof pfad)) return ab("material_fehlt");
  SchussPuffer* puffer = schuss_lesen(pfad);
  if (!puffer) return ab("material_fehlt");
  b.zeiger = puffer;
  b.bpm_milli = static_cast<int32_t>(bpm1000);
  if (!einreihen(b)) delete puffer;   // ring full: einreihen already answered with zu_spaet
  return true;
}

bool Netz::schuss_ereignis(const Ereignis& e) {
  if (e.art != Ereignis::SCHUSS_FREI || (e.status != 1 && e.status != 2)) return false;
  if (e.status == 2) delete static_cast<const KisteListe*>(e.zeiger);   // task 19: the replaced crate list
  else delete static_cast<const SchussPuffer*>(e.zeiger);
  return true;
}

}  // namespace cdj

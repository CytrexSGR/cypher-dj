#include "channel.h"

#include <cstring>

#include "cypherdj/osc.h"

namespace cdj::link {

namespace {
namespace f = cypherdj::osc;
bool ist(const char* adresse, const f::Adresse& a) { return a.pfad == adresse; }
bool typen_sind(const osc::Nachricht& n, const char* erwartet) { return std::strcmp(n.typen, erwartet) == 0; }
}  // namespace

void Kanal::stand_antwort(int32_t nr, int64_t jetzt_us, Antwort& antwort) const {
  const Stand st = b_.stand(jetzt_us);
  osc::Schreiber w("/link/stand", "iiiiddi");
  w.i(nr).i(st.an ? 1 : 0).i(st.teilnehmer).i(st.kern ? 1 : 0).d(st.tempo_fehler_bpm).d(st.phasen_fehler_ms).i((int32_t)st.latenz_us);
  if (!w.ok() || w.groesse() > sizeof antwort.daten) return;
  std::memcpy(antwort.daten, w.daten(), w.groesse());
  antwort.groesse = w.groesse();
}

bool Kanal::paket(const char* p, size_t laenge, int64_t jetzt_us, Antwort& antwort) {
  antwort.groesse = 0;
  osc::Nachricht n;
  if (!osc::lesen(p, laenge, n)) return false;

  if (std::strcmp(n.adresse, "/link/an") == 0) {
    if (!typen_sind(n, "i")) return false;
    b_.an(n.werte[0].i != 0);
    stand_antwort(0, jetzt_us, antwort);
    return antwort.groesse > 0;
  }
  if (std::strcmp(n.adresse, "/link/frage") == 0) {
    if (!typen_sind(n, "i")) return false;
    stand_antwort(n.werte[0].i, jetzt_us, antwort);
    return antwort.groesse > 0;
  }
  if (ist(n.adresse, f::uhr)) {
    if (!typen_sind(n, "hhddd")) return false;
    namespace u = f::feld::uhr;
    b_.uhr(n.werte[u::sample].h, n.werte[u::mono_ns].h, n.werte[u::beat].d, n.werte[u::bpm].d, n.werte[u::bpm_pro_s].d);
  } else if (ist(n.adresse, f::zustand_rec)) {
    if (!typen_sind(n, "iiihdiii")) return false;
    b_.vorhalt(n.werte[f::feld::zustand_rec::ausgang_vorhalt].i);
  } else if (ist(n.adresse, f::e_neustart)) {
    if (!typen_sind(n, "ih")) return false;
    b_.neustart();
  } else if (ist(n.adresse, f::e_luecke)) {
    if (!typen_sind(n, "hii")) return false;
    b_.luecke();
  }
  return false;
}

}  // namespace cdj::link

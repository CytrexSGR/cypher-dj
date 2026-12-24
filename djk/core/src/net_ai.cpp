// /k/vorschlag_kanal, /k/kiste and /k/latenz in the net thread (rollslip task 0: scaffold). Task 7 fills /k/vorschlag_kanal (suggestion channel),
// task 11 /k/latenz (declared return latency: target and range are checked here); task 19 /k/kiste (the crate file is read and checked here);
// an address nobody takes ends in unbekannte_adresse as before.
#include <unistd.h>

#include <cstdio>
#include <cstring>

#include "cypherdj/box.h"
#include "cypherdj/net.h"
#include "cypherdj/net_help.h"
#include "cypherdj/pult_table.h"
#include "cypherdj/signalbox/controls.h"

namespace cdj {

namespace v = cypherdj::osc;

using netz_hilfe::kopiere;
using netz_hilfe::quelle_ok;

namespace {

// "<vorsatz><digits>" with nothing after the digits (no sign, no space, at most 3 digits): the number, else -1
int ziel_nummer(const char* ziel, const char* vorsatz) {
  const size_t n = std::strlen(vorsatz);
  if (std::strncmp(ziel, vorsatz, n) != 0) return -1;
  const char* p = ziel + n;
  int wert = 0, stellen = 0;
  for (; *p >= '0' && *p <= '9' && stellen < 4; ++p, ++stellen) wert = wert * 10 + (*p - '0');
  return stellen > 0 && stellen <= 3 && *p == '\0' ? wert : -1;
}

// §4.7 /k/latenz: the MIDI streams of the studio (INTERFACES 4.8: 1, 2, 3, 5, 6, 7, 9, 10); returns the stream, or -1
int latenz_strom(const char* ziel) {
  const int m = ziel_nummer(ziel, "erz/");
  return m == 1 || m == 2 || m == 3 || (m >= 5 && m <= 7) || m == 9 || m == 10 ? m : -1;
}

constexpr int LATENZ_MAX_SAMPLES = 48000;

}  // namespace

// Task 19 (spec 3.8): read the crate file in the net thread, check it against the schema rules and hand the list to the callback (Befehl::KISTE,
// zeiger). A broken file: receipt 6 pruefung (not at start, `still`), the old list stays. A missing file at start is no event (a fresh stock has none).
bool Netz::kiste_lesen(int64_t id, const char* quelle, bool still) {
  if (still && (kiste_datei_.empty() || access(kiste_datei_.c_str(), F_OK) != 0)) return false;
  char fehler[96] = "";
  KisteListe* liste = kiste_datei_.empty() ? nullptr : KisteListe::aus_datei(kiste_datei_.c_str(), kiste_basis_, fehler, sizeof fehler);
  if (!liste) {
    std::fprintf(stderr, "Kiste %s: %s (die alte Liste bleibt)\n", kiste_datei_.c_str(), fehler[0] ? fehler : "kein Pfad");
    if (!still) quittung(id, quelle, 6, stand_sample_, stand_beat_, "pruefung");
    return false;
  }
  Befehl b{};
  b.art = Befehl::KISTE;
  b.id = id;
  kopiere(b.quelle, quelle, sizeof b.quelle);
  b.zeiger = liste;
  if (!einreihen(b, !still)) {   // ring full: einreihen already answered with zu_spaet
    delete liste;
    return false;
  }
  return true;
}

void Netz::kiste_start() { kiste_lesen(0, "kern", true); }

// Spec 3.8: the crate holds the highest version at the set base. /k/set/neu carries a new base, but the callback may refuse it (deck_laeuft), so the
// net thread keeps the request until its receipt passes: receipt 2 (applied) sets the base and re-reads the file, 6 (refused) or 7 drops it.
void Netz::set_neu_merken(int64_t id, const char* quelle, double bpm) {
  if (set_neu_offen_.size() >= 16) set_neu_offen_.erase(set_neu_offen_.begin());
  SetNeuOffen x{};
  x.id = id;
  kopiere(x.quelle, quelle, sizeof x.quelle);
  x.bpm = bpm;
  set_neu_offen_.push_back(x);
}

void Netz::set_neu_quittung(const Ereignis& e) {
  if (set_neu_offen_.empty() || e.status < 2) return;
  for (size_t i = 0; i < set_neu_offen_.size(); ++i) {
    if (set_neu_offen_[i].id != e.id || std::strcmp(set_neu_offen_[i].quelle, e.quelle) != 0) continue;
    const double bpm = set_neu_offen_[i].bpm;
    set_neu_offen_.erase(set_neu_offen_.begin() + static_cast<std::ptrdiff_t>(i));
    if (e.status == 2 && !kiste_datei_.empty()) {
      kiste_basis_ = bpm;
      kiste_lesen(0, "kern", true);
    }
    return;
  }
}

bool Netz::ki_paket(const v::Adresse* a, const osc::Nachricht& m) {
  if (a->pfad == v::k_vorschlag_kanal.pfad) {  // §4.7, spec 3.4: "" (none) or a channel that has a PFL row in the regulator table
    namespace f = v::feld::k_vorschlag_kanal;
    if (m.anzahl < 3 || m.typen[0] != 'h' || m.typen[1] != 's' || m.typen[2] != 's') return false;  // audit F02: never read a field of another form
    Befehl b{};
    b.art = Befehl::VORSCHLAG_KANAL;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    const char* kanal = m.werte[f::kanal].s;
    b.nr = -1;
    if (!quelle_ok(b.quelle)) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return true;
    }
    if (kanal[0] != '\0') {
      char zeile[64];
      const int n = std::snprintf(zeile, sizeof zeile, "%s/pfl", kanal);
      b.nr = std::strlen(kanal) < sizeof b.pfad && n > 0 && n < static_cast<int>(sizeof zeile) ? tabelle_->suche(zeile) : -1;
      if (b.nr < 0) {
        quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "unbekannter_regler");
        return true;
      }
      kopiere(b.pfad, kanal, sizeof b.pfad);
    }
    einreihen(b);
    return true;
  }
  if (a->pfad == v::k_kiste.pfad) {  // §4.7, spec 3.8: the net thread reads kiste.json; the form is ,hs
    namespace f = v::feld::k_kiste;
    if (m.anzahl < 2 || m.typen[0] != 'h' || m.typen[1] != 's') return false;  // audit F02
    const int64_t id = m.werte[f::id].h;
    char quelle[48];
    kopiere(quelle, m.werte[f::quelle].s, sizeof quelle);
    if (!quelle_ok(quelle)) {
      quittung(id, quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return true;
    }
    kiste_lesen(id, quelle, false);
    return true;
  }
  if (a->pfad == v::k_latenz.pfad) {  // §4.7, spec 3.5: ziel erz/<m> or fx/<n>, samples 0..48000, else ausserhalb_bereich
    namespace f = v::feld::k_latenz;
    if (m.anzahl < 4 || m.typen[0] != 'h' || m.typen[1] != 's' || m.typen[2] != 's' || m.typen[3] != 'i') return false;  // audit F02
    Befehl b{};
    b.art = Befehl::LATENZ;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    const char* ziel = m.werte[f::ziel].s;
    const int samples = m.werte[f::samples].i;
    const int strom = latenz_strom(ziel), fx = ziel_nummer(ziel, "fx/");
    const bool fx_ok = is_send(fx);
    if (!quelle_ok(b.quelle) || (strom < 0 && !fx_ok) || samples < 0 || samples > LATENZ_MAX_SAMPLES) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return true;
    }
    b.nr = strom > 0 ? strom : -fx;
    b.versatz_f = samples;
    kopiere(b.pfad, ziel, sizeof b.pfad);
    einreihen(b);
    return true;
  }
  return false;
}

}  // namespace cdj

// Hand-Weg: MIDI -> Ausgabe (INTERFACES §7.2, §7.3 Punkt 1). Echtzeitfest.
#include <cmath>

#include "hand/translator.h"

namespace hand {

int32_t rasten(Kodierung k, uint8_t wert) {
  const int v = wert & 0x7F;
  switch (k) {
    case Kodierung::zweierkomplement: return v < 64 ? v : v - 128;
    case Kodierung::versatz64: return v - 64;
    case Kodierung::keine: return 0;
  }
  return 0;
}

int Uebersetzer::ereignis(const uint8_t* d, size_t groesse, int64_t zyklus_s0, uint32_t versatz, uint32_t n,
                          Ausgabe* aus) {
  z_.ereignisse++;
  if (!m_ || groesse < 3) {
    z_.ignoriert++;
    return 0;
  }
  const uint8_t status = d[0] & 0xF0;
  const int kanal = (d[0] & 0x0F) + 1;
  const int nr = d[1] & 0x7F;
  const uint8_t wert = d[2] & 0x7F;
  NachrichtTyp typ;
  bool druck;
  if (status == 0xB0) {
    typ = NachrichtTyp::cc;
    druck = wert >= 64;
  } else if (status == 0x90) {
    typ = NachrichtTyp::note;
    druck = wert > 0;   // Note-On mit Velocity 0 ist Note-Off
  } else if (status == 0x80) {
    typ = NachrichtTyp::note;
    druck = false;
  } else {
    z_.ignoriert++;
    return 0;
  }
  const int idx = suche(*m_, typ, kanal, nr);
  if (idx < 0) {
    z_.unbekannt++;
    return 0;
  }
  const Eintrag& e = m_->eintrag[idx];
  const uint32_t v = versatz < n ? versatz : (n > 0 ? n - 1 : 0);
  aus->eintrag = static_cast<int16_t>(idx);
  aus->sample = zyklus_s0 + static_cast<int64_t>(v);   // §7.3 Punkt 1: am Versatz, nicht am Blockanfang
  aus->x = 0.0f;
  aus->wert = 0;
  switch (e.art) {
    case Art::absolut:   // nur cc (Mapping-Prüfung)
      if (e.ziel_art == ZielArt::taste) {   // taste/autonomie: Stufe 0 bis 3 aus der Stellung
        aus->art = AusgabeArt::taste;
        aus->wert = static_cast<int32_t>(std::lround(wert * 3.0 / 127.0));
      } else if (e.ziel_art == ZielArt::seite) {   // learn page targets task 4: the page server gets the CC value as it came
        aus->art = AusgabeArt::seite;
        aus->wert = wert;
      } else if (e.ziel_art == ZielArt::steuermakro) {   // control macros: the position, fanned out by the kern
        aus->art = AusgabeArt::steuermakro;
        aus->x = static_cast<float>(wert / 127.0);
        aus->wert = wert;
      } else if (e.ziel_art == ZielArt::regler && (e.endlos || e.faktor != 1.0f)) {
        // endless encoder (endlos, or a faktor): the CC is a step counter, not a position. Emit the delta.
        const int16_t vorher = letzter_[idx];
        letzter_[idx] = static_cast<int16_t>(wert);
        const int delta = vorher < 0 ? 0 : wert - vorher;
        if (vorher < 0 || delta == 0 || delta > RESYNC_SPRUNG || delta < -RESYNC_SPRUNG) {   // first value, no turn, resync
          z_.ignoriert++;
          return 0;
        }
        aus->art = AusgabeArt::regler_relativ;
        aus->x = static_cast<float>(delta * static_cast<double>(e.faktor) * SCHRITT_RELATIV);
        aus->wert = delta;
      } else {
        aus->art = AusgabeArt::regler_absolut;
        aus->x = static_cast<float>(wert / 127.0);
        aus->wert = wert;
      }
      break;
    case Art::relativ: {
      const int32_t r = rasten(e.kodierung, wert);
      if (r == 0) {
        z_.ignoriert++;
        return 0;
      }
      aus->wert = r;
      switch (e.ziel_art) {
        case ZielArt::regler:
          aus->art = AusgabeArt::regler_relativ;
          aus->x = static_cast<float>(r * static_cast<double>(e.faktor) * SCHRITT_RELATIV);
          break;
        case ZielArt::deck: aus->art = AusgabeArt::deck; break;
        case ZielArt::tempo: aus->art = AusgabeArt::tempo; break;
        case ZielArt::taste: aus->art = AusgabeArt::taste; break;
        case ZielArt::arr: aus->art = AusgabeArt::arr; break;   // die Mapping-Prüfung lässt nur taste zu
        case ZielArt::seite: aus->art = AusgabeArt::seite; break;   // die Mapping-Prüfung lässt nur absolut und taste zu
        case ZielArt::steuermakro: aus->art = AusgabeArt::steuermakro; break;   // the mapping check admits only absolut
      }
      break;
    }
    case Art::beruehrung:   // nur Regler (Mapping-Prüfung); Loslassen wirkt nicht
      if (!druck) {
        z_.ignoriert++;
        return 0;
      }
      aus->art = AusgabeArt::regler_beruehrung;
      aus->wert = 1;
      break;
    case Art::taste:
      if (e.ziel_art == ZielArt::regler && e.hold) {   // held: press and release both act
        aus->art = AusgabeArt::regler_hold;
        aus->wert = druck ? 1 : 0;
        break;
      }
      if (e.ziel_art == ZielArt::regler) {   // Schalter: Druck schaltet um, Loslassen wirkt nicht
        if (!druck) {
          z_.ignoriert++;
          return 0;
        }
        aus->art = e.stufen > 0 ? AusgabeArt::regler_stufe : AusgabeArt::regler_umschalten;
        aus->wert = 1;
      } else {
        aus->art = e.ziel_art == ZielArt::deck    ? AusgabeArt::deck
                   : e.ziel_art == ZielArt::arr   ? AusgabeArt::arr
                   : e.ziel_art == ZielArt::seite ? AusgabeArt::seite
                                                  : AusgabeArt::taste;
        aus->wert = druck ? 1 : 0;
      }
      break;
  }
  z_.ausgaben++;
  return 1;
}

void Uebersetzer::stellung(int16_t regler, double x) {
  if (!m_ || regler < 0) return;
  const double k = x < 0 ? 0 : x > 1 ? 127 : x * 127.0;
  const int16_t roh = static_cast<int16_t>(k + 0.5);
  for (int i = 0; i < m_->n_eintraege && i < MAX_EINTRAEGE; ++i) {
    const Eintrag& e = m_->eintrag[i];
    if (e.ziel_art == ZielArt::regler && e.regler == regler && e.art == Art::absolut && (e.endlos || e.faktor != 1.0f)) letzter_[i] = roh;
  }
}

const char* name(AusgabeArt a) {
  switch (a) {
    case AusgabeArt::regler_absolut: return "regler_absolut";
    case AusgabeArt::regler_relativ: return "regler_relativ";
    case AusgabeArt::regler_beruehrung: return "regler_beruehrung";
    case AusgabeArt::regler_umschalten: return "regler_umschalten";
    case AusgabeArt::regler_stufe: return "regler_stufe";
    case AusgabeArt::regler_hold: return "regler_hold";
    case AusgabeArt::deck: return "deck";
    case AusgabeArt::tempo: return "tempo";
    case AusgabeArt::taste: return "taste";
    case AusgabeArt::arr: return "arr";
    case AusgabeArt::seite: return "seite";
    case AusgabeArt::steuermakro: return "steuermakro";
  }
  return "?";
}

}  // namespace hand

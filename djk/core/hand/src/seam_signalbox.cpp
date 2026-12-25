// Hand-Weg: Ausgabe -> stellwerk::Griff, /test/hand -> stellwerk::Griff. Echtzeitfest.
#include "hand/seam_signalbox.h"

#include <cmath>

namespace hand {

bool zu_griff(const Ausgabe& a, const Mapping& m, float wert_jetzt, stellwerk::Griff* g, StufenMerker* merker,
              int64_t zyklus) {
  if (a.eintrag < 0 || a.eintrag >= m.n_eintraege) return false;
  const Eintrag& e = m.eintrag[a.eintrag];
  if (e.ziel_art != ZielArt::regler) return false;
  g->sample = a.sample;
  g->regler = e.regler;
  g->kurve = e.eigene_kurve ? &e.kurve : nullptr;
  switch (a.art) {
    case AusgabeArt::regler_absolut:
      g->art = stellwerk::GriffArt::absolut;
      g->x = a.x;
      return true;
    case AusgabeArt::regler_relativ:
      g->art = stellwerk::GriffArt::relativ;
      g->x = a.x;
      return true;
    case AusgabeArt::regler_beruehrung:
      g->art = stellwerk::GriffArt::beruehrung;
      g->x = 0.0f;
      return true;
    case AusgabeArt::regler_umschalten:
      g->art = stellwerk::GriffArt::relativ;
      g->x = wert_jetzt >= 0.5f ? -1.0f : 1.0f;
      g->kurve = nullptr;
      return true;
    case AusgabeArt::regler_hold:
      // a relative grip over the whole range, clamped by the Stellwerk: no takeover scaling and no first value that only sets a position
      g->art = stellwerk::GriffArt::relativ;
      g->x = a.wert != 0 ? 1.0f : -1.0f;
      g->kurve = nullptr;
      return true;
    case AusgabeArt::regler_stufe: {
      // stufen: position i = round(clamp01(value) * (N - 1)), next j = (i + 1) % N, new value j / (N - 1). The mapping
      // check only admits controls whose value is the position (range 0..1, linear), so the step is a relative grip of
      // (j - i') / (N - 1) from the current target; relative grips are clamped to 0..1 by the Stellwerk.
      const int n = e.stufen < 2 ? 2 : e.stufen;
      float v = wert_jetzt < 0.0f ? 0.0f : (wert_jetzt > 1.0f ? 1.0f : wert_jetzt);
      // An earlier press of this cycle is queued but not processed yet: the next step starts from where that one ends.
      StufenMerker::Platz* pl = nullptr;
      if (merker) {
        StufenMerker::Platz* frei = nullptr;
        for (auto& p : merker->platz) {
          if (p.regler == e.regler) { pl = &p; break; }
          if (!frei && p.regler < 0) frei = &p;
        }
        if (!pl) pl = frei;
        if (!pl) {   // table full: recycle a place of an older cycle, else plain behaviour
          for (auto& p : merker->platz)
            if (p.zyklus != zyklus) { pl = &p; break; }
        }
        if (pl) {
          if (pl->regler == e.regler && pl->zyklus == zyklus) v = pl->position;
          pl->regler = e.regler;
          pl->zyklus = zyklus;
        }
      }
      const int i = static_cast<int>(std::lround(v * (n - 1)));
      const int j = (i + 1) % n;
      if (pl) pl->position = static_cast<float>(j) / static_cast<float>(n - 1);
      g->art = stellwerk::GriffArt::relativ;
      g->x = static_cast<float>(j) / static_cast<float>(n - 1) - v;
      g->kurve = nullptr;
      return true;
    }
    default:
      return false;
  }
}

bool test_hand_griff(const stellwerk::ReglerTabelle& tab, const char* pfad, float midi_roh, int64_t sample,
                     stellwerk::Griff* g) {
  const int r = tab.suche(pfad);
  if (r < 0 || tab.def(r).transport) return false;
  g->sample = sample;
  g->regler = static_cast<int16_t>(r);
  g->art = stellwerk::GriffArt::absolut;
  g->x = midi_roh;
  g->kurve = nullptr;
  return true;
}

}  // namespace hand

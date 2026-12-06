// D1 K1 (Spec D1 2.1, 2.2, 2.12, 3.1, 6.27): das Modul Arrangement im Kern. Befehle /k/arr/* (§4.11) am Blockanfang, Quittungen
// 2 und 3 an Einsatz und Ende (am Sample), /zustand/arr (§5.13) mit 50 Hz beim Spielen und 2 Hz sonst, abgelöste und
// abgelehnte Schnappschüsse als ARR_ALT zurück an den Netz-Faden (Freigabe im Lade-Faden). Keine Allokation, keine
// Sperre, kein I/O.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>

#include "cypherdj/reverb_pool.h"
#include "cypherdj/core.h"

namespace cdj {

namespace {

bool ist_cypher(const char* q) { return !std::strcmp(q, "cypher"); }

}  // namespace

void Kern::arr_alt_melden(const ArrSnapshot* s) {
  if (!s) return;
  Ereignis x{};
  x.art = Ereignis::ARR_ALT;
  x.sample = sample_;
  x.zeiger = s;
#ifdef CYPHERDJ_MUTATION_ARR_ALT_OHNE_PLATZ
  melde(x);   // Fehlerfall: bei vollem Ring verloren, Audio bleibt gesperrt
#else
  if (arr_alt_offen_ || !ereignisse_->schiebe(x)) {   // der Platz ist frei (arr_befehl_wartet hält Laden zurück)
    if (!arr_alt_offen_) arr_alt_offen_ = s;
    else ++verloren_;   // abgelehntes Laden bei vollem Wartepuffer (Fix 10): gezählt, /zustand/kern ereignisse_verloren
  }
#endif
}

// Am Zyklusanfang vor den neuen Befehlen: die wartende Rückgabe erneut, dann die wartenden /k/arr/*-Befehle, bis ein
// Laden wieder auf den Platz warten muss
void Kern::arr_nachreichen() {
  if (arr_alt_offen_) {
    Ereignis x{};
    x.art = Ereignis::ARR_ALT;
    x.sample = sample_;
    x.zeiger = arr_alt_offen_;
    if (!ereignisse_->schiebe(x)) return;
    arr_alt_offen_ = nullptr;
  }
  const double beat0 = plan_.karte().beat_at((double)sample_);
  int i = 0;
  for (; i < arr_warte_n_; ++i) {
    if (arr_warte_[i].art == Befehl::ARR_LADEN && (arr_alt_offen_ || !arr_->tausch_frei(sample_))) break;   // real-time headroom task 2.2: no swap while a track worker is decoupled
    if (arr_warte_[i].art == Befehl::ARR_FREEZE) einsortieren_freeze(arr_warte_[i], beat0);   // Paket K3
    else if (arr_warte_[i].art == Befehl::ARR_ABGRIFF) einsortieren_abgriff(arr_warte_[i], beat0);   // 1.10 slice 7
    else if (arr_warte_[i].art == Befehl::ARR_EXPORT_LAUF) einsortieren_export(arr_warte_[i], beat0);   // plan 1.11 T12
    else einsortieren_arr(arr_warte_[i], beat0);
  }
  for (int j = i; j < arr_warte_n_; ++j) arr_warte_[j - i] = arr_warte_[j];
  arr_warte_n_ -= i;
}

bool Kern::arr_befehl_wartet(const Befehl& c) {
#ifdef CYPHERDJ_MUTATION_ARR_ALT_OHNE_PLATZ
  (void)c;
  return false;
#else
  // real-time headroom task 2.2: a load also waits while a pool worker of the track phase still computes a unit of the snapshot in force (Arrangement::tausch_frei
  // collects it when it is done and counts tausch_verschoben otherwise); the commands behind it keep their order
  if (arr_warte_n_ == 0 && !(c.art == Befehl::ARR_LADEN && (arr_alt_offen_ || !arr_->tausch_frei(sample_)))) return false;
#ifndef CYPHERDJ_MUTATION_ARR_WARTE_VORZIEHEN
  if (arr_warte_n_ == ARR_WARTE) {   // K1-Fix 10: voll: abgelehnt, nicht vorgezogen (die Reihenfolge bleibt)
    quittung(c.id, c.quelle, 4, sample_, plan_.karte().beat_at((double)sample_), "zu_spaet");
    if (c.art == Befehl::ARR_LADEN) arr_alt_melden(static_cast<const ArrSnapshot*>(c.zeiger));   // zurück oder gezählt
    if (c.art == Befehl::ARR_FREEZE && c.zeiger)   // Paket K3: der Auftrag geht zur Freigabe zurück
      freeze_melden(static_cast<ArrFreeze*>(const_cast<void*>(c.zeiger)), ARR_FREEZE_ABGELEHNT);
    if (c.art == Befehl::ARR_ABGRIFF && c.zeiger)   // 1.10 slice 7
      abgriff_melden(static_cast<ArrAbgriff*>(const_cast<void*>(c.zeiger)), ARR_ABGRIFF_ABGELEHNT);
    if (c.art == Befehl::ARR_EXPORT_LAUF && c.zeiger)   // plan 1.11 T12: the writer is told, it answers /e/export_lauf with the reason
      static_cast<ArrExportLauf*>(const_cast<void*>(c.zeiger))->verwerfen("zu_spaet");
    return true;
  }
#else
  if (arr_warte_n_ == ARR_WARTE) return false;   // Fehlerfall: voll: sofort ausführen (überholt die wartenden)
#endif
  arr_warte_[arr_warte_n_++] = c;
  return true;
#endif
}

void Kern::einsortieren_arr(const Befehl& c, double beat0) {
  const Karte& k = plan_.karte();
  auto ab = [&](const char* grund) { quittung(c.id, c.quelle, 6, sample_, beat0, grund); };
  switch (c.art) {
    case Befehl::ARR_LADEN: {
      const auto* neu = static_cast<const ArrSnapshot*>(c.zeiger);
      if (c.an == 1) return arr_ab_setzen(c, beat0);   // studio jam: pending until ab_beat (core_arr_ab.cpp)
      if (ist_cypher(c.quelle) && sw_->ki_gestoppt()) {   // Spec 2.12
        arr_alt_melden(neu);
        return ab("ki_gestoppt");
      }
      arr_tauschen(neu, sample_);
      quittung(c.id, c.quelle, 1, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      return;
    }
    case Befehl::ARR_START: {
      if (ist_cypher(c.quelle) && sw_->ki_gestoppt()) return ab("ki_gestoppt");
      if (!(c.ab_beat >= 0.0) || !std::isfinite(c.ab_beat) || c.politik < 0 || c.politik > 2)
        return ab("ausserhalb_bereich");   // das Netz prüft schon; hier auch am Netz vorbei
      const int64_t vorhalt = erz_midi_vorhalt(zyklus_n_);
      // 1.8 S4a.4 (D7): a recording that waits for its Einsatz brings its count-in: the entry moves 4 * bars core beats behind the first quant point. Any other start (a recording that
      // runs, no recording, the arrangement already waits) has none.
#ifdef CYPHERDJ_MUTATION_REC_VORZAEHLER_NICHT_GEREICHT
      const int vorzaehl_beats = 0;   // mutation (S4a.4): the count-in of the run never reaches Arrangement::start
#else
      const int vorzaehl_beats = aufnahme_.status() == 2 && arr_->status() == ArrStatus::steht ? takt_beats_ * aufnahme_.vorzaehler() : 0;
#endif
      if (!arr_->start(c.ab_beat, c.politik, ist_cypher(c.quelle), sample_, vorhalt, zyklus_n_, k, vorzaehl_beats))
        return ab("nicht_geladen");
      if (const int64_t s = arr_->hole_gestoppt(); s >= 0 && arr_stopp_id_) {   // ein laufender endete hier
        quittung(arr_stopp_id_, arr_stopp_quelle_, 3, s, beat0);
        arr_stopp_id_ = 0;
      }
#ifndef CYPHERDJ_MUTATION_ARR_START_ID_UEBERSCHRIEBEN
      arr_start_abbrechen(sample_, beat0, "abbruch");   // ein noch wartender Start endet hier ohne Einsatz
#endif
      arr_start_id_ = c.id;
      std::memcpy(arr_start_quelle_, c.quelle, sizeof arr_start_quelle_);
      quittung(c.id, c.quelle, 1, sample_, beat0);
      return;
    }
    case Befehl::ARR_STOPP:   // Spec 6.27: auch von cypher während des KI-Stopps (Anhalten ist die sichere Richtung)
      if (c.politik < 0 || c.politik > 2) return ab("ausserhalb_bereich");
      arr_ab_verwerfen(sample_, beat0);   // studio jam: a stop drops the pending playback (7 abbruch)
      quittung(c.id, c.quelle, 1, sample_, beat0);
      if (arr_->status() == ArrStatus::steht) {   // nichts zu stoppen: sofort fertig
        quittung(c.id, c.quelle, 3, sample_, beat0);
        return;
      }
      arr_->stopp(c.politik, sample_, k);
#ifndef CYPHERDJ_MUTATION_ARR_STOPP_ID_UEBERSCHRIEBEN
      if (arr_stopp_id_) quittung(arr_stopp_id_, arr_stopp_quelle_, 7, sample_, beat0, "abbruch");   // ersetzt: endet hier
#endif
      arr_stopp_id_ = c.id;
      std::memcpy(arr_stopp_quelle_, c.quelle, sizeof arr_stopp_quelle_);
      if (const int64_t s = arr_->hole_gestoppt(); s >= 0) {   // vor dem Einsatz gestoppt: schon jetzt
        quittung(c.id, c.quelle, 3, s, beat0);
        arr_stopp_id_ = 0;
        arr_start_abbrechen(s, beat0, "abbruch");
      }
      return;
    case Befehl::ARR_LOOP:
#ifndef CYPHERDJ_MUTATION_ARR_KI_NUR_LADEN_START
      if (ist_cypher(c.quelle) && sw_->ki_gestoppt()) return ab("ki_gestoppt");   // Spec 6.27, §4.7
#endif
      if (!std::isfinite(c.arr_von) || !std::isfinite(c.arr_bis) || c.arr_von < 0.0 || c.arr_bis - c.arr_von < 1.0 ||
          (c.an != 0 && c.an != 1))
        return ab("ausserhalb_bereich");
      arr_->loop(c.an == 1, c.arr_von, c.arr_bis, sample_, k);
      quittung(c.id, c.quelle, 1, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      return;
    case Befehl::ARR_METRONOM:
#ifndef CYPHERDJ_MUTATION_ARR_KI_NUR_LADEN_START
      if (ist_cypher(c.quelle) && sw_->ki_gestoppt()) return ab("ki_gestoppt");   // Spec 6.27, §4.7
#endif
      if (!(c.wert >= -60.0f && c.wert <= 0.0f) || c.nr < 0 || c.nr > 1 || (c.an != 0 && c.an != 1))
        return ab("ausserhalb_bereich");
      arr_->metronom(c.an == 1, c.wert, c.nr);
      quittung(c.id, c.quelle, 1, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      return;
    case Befehl::ARR_AUTO: {   // 1.12 S3 (§4.11 /k/arr/auto); the net thread checks the same, this is the backstop and the filter of D5 (in the Arrangement)
      const bool cy = ist_cypher(c.quelle);
      if (cy && sw_->ki_gestoppt()) return ab("ki_gestoppt");
      if (c.nr < 0 || c.nr > ARR_SPUREN || (c.an != 0 && c.an != 1)) return ab("format");
      if (c.politik < 0 || c.politik >= Arrangement::AUTO_FELDER) return ab("auto_ziel_unbekannt");
      if (c.nr == 0 && c.an == 0) return ab("format");
#ifndef CYPHERDJ_MUTATION_ARR_AUTO_CYPHER_UEBERSTEUERT   // error case: cypher may override
      if (cy && c.an == 0) return ab("nur_andreas");   // D9
#endif
      quittung(c.id, c.quelle, 1, sample_, beat0);
      if (c.nr == 0) arr_->auto_alle_freigeben(sample_);
      else auto_uebersteuern(auto_spur_index(c.nr), c.politik, c.an == 0);   // false (no lane, stopped, no change) is no refusal: acknowledged, nothing happens (D5)
      quittung(c.id, c.quelle, 3, sample_, beat0);
      return;
    }
    case Befehl::ARR_ARM: {   // 1.12 S3 (D11, §4.11 /k/arr/arm); the net thread checks the same, this is the backstop
      if (ist_cypher(c.quelle) && sw_->ki_gestoppt()) return ab("ki_gestoppt");
      if (c.nr < 0 || c.nr > ARR_SPUREN || (c.an != 0 && c.an != 1) || c.politik < 0 || c.politik > 2) return ab("format");
      if (c.nr == 0 && c.an == 1) return ab("format");   // spur 0 only disarms
#ifndef CYPHERDJ_MUTATION_ARR_ARM_CYPHER   // error case: any source may arm
      if (std::strcmp(c.quelle, "andreas")) return ab("nur_andreas");   // D11: only Andreas arms
#endif
      quittung(c.id, c.quelle, 1, sample_, beat0);
      const int von = c.nr == 0 ? 0 : auto_spur_index(c.nr), bis = c.nr == 0 ? ARR_SPUREN : von + 1;
      for (int i = von; i < bis; ++i) {
        const int8_t neu = c.an == 1 ? static_cast<int8_t>(c.politik + 1) : static_cast<int8_t>(0);
        if (!auto_arm_[i] != !neu) auto_armiert_ += neu ? 1 : -1;
        auto_arm_[i] = neu;
        if (c.an == 0) {   // disarmed: a held point is stale and goes; the rate window stays, so a quick re-arm cannot send inside 960 samples (an arm that repeats the mode changes nothing)
#ifdef CYPHERDJ_MUTATION_ARR_ARM_AUS_FENSTER_NEU   // error case: the disarm forgets the window too
          for (AutoPunkt& p : auto_punkt_[i]) p = AutoPunkt{};
#elif !defined(CYPHERDJ_MUTATION_ARR_ARM_AUS_BEHAELT)   // error case: the held point stays and comes out at the next arm
          for (AutoPunkt& p : auto_punkt_[i]) p.aus = false;
#endif
        }
      }
      quittung(c.id, c.quelle, 3, sample_, beat0);
      return;
    }
    case Befehl::ARR_NOTE: {   // sampler plan A1 task 7 (§4.11 /k/arr/note); the net thread checks the same, this is the backstop
      if (ist_cypher(c.quelle) && sw_->ki_gestoppt()) return ab("ki_gestoppt");
      if (c.nr < 1 || c.nr > ARR_SPUREN) return ab("spur_bereich");
      if (c.politik < 0 || c.politik > 127 || c.fassung < 0 || c.fassung > 127) return ab("ausserhalb_bereich");
      quittung(c.id, c.quelle, 1, sample_, beat0);
      // The same call as a held MIDI key (core_hand.cpp midi_ein_stempeln): the callback thread, before arr_->block of this cycle, the stamp clamped into the first sub-block.
      // No arm and no transport needed: a sink sounds while a playback is loaded. An empty track or none loaded: live_note returns without a note (like a live key).
      arr_->live_note(c.nr - 1, Arrangement::live_ziel(sample_, 0, zyklus_n_), static_cast<uint8_t>(c.politik), static_cast<uint8_t>(c.fassung), c.fassung > 0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      return;
    }
    case Befehl::ARR_STIFT: {   // kraken patch field (§4.11 /k/arr/stift); the net thread checks the same, this is the backstop
      if (ist_cypher(c.quelle) && sw_->ki_gestoppt()) return ab("ki_gestoppt");
      if (c.nr < 1 || c.nr > ARR_SPUREN) return ab("spur_bereich");
      if (c.form < 0 || c.form > 1 || c.politik < 0 || c.politik > 15 || c.fassung < 0 || c.fassung > 15 || !(c.wert >= -1.0f && c.wert <= 1.0f)) return ab("ausserhalb_bereich");
      quittung(c.id, c.quelle, 1, sample_, beat0);
      // The callback thread, before arr_->block of this cycle: the sink of the track now takes the pin with the snapshot generation of this moment. No arm and no transport needed.
      arr_->live_stift(c.nr - 1, c.form, c.politik, c.fassung, c.wert);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      return;
    }
    case Befehl::ARR_ZELLE_START:   // loop deck K6 (§4.11 /k/arr/zelle_start)
    case Befehl::ARR_ZELLE_STOPP:
      zelle_befehl(c, beat0);
      return;
    case Befehl::ARR_GERAET_WERT:   // groove machines K4 (§4.11 /k/arr/geraet_wert)
      geraet_wert_befehl(c, beat0);
      return;
    default:
      return;
  }
}

// 1.12 S3 (D8, D6): /e/auto. The ring of the Arrangement has ONE reader, this callback thread. Events the ring dropped (auto_ereignis_verloren rose) or this function could not push
// (event ring full) leave the reader behind. Then the queued events are discarded (the full state supersedes them) and every field that has a lane or was last reported as 1
// is reported with the truth (auto_uebersteuert, valid in this thread only). A field is reported until pushed; a full event ring continues the re-report in the next cycle.
void Kern::auto_melden(int64_t n0) {
  auto push = [&](int64_t sample, int spur, int feld, int zustand) {
    Ereignis x{};
    x.art = Ereignis::AUTO_ZUSTAND;
    x.sample = sample;
    x.deck = auto_spur_osc(spur);
    x.fassung = feld;
    x.status = zustand;
    if (!ereignisse_->schiebe(x)) return false;
    auto_gemeldet_[spur][feld] = zustand != 0;
    return true;
  };
  ArrAutoEreignis a;
#ifndef CYPHERDJ_MUTATION_ARR_AUTO_OHNE_ABGLEICH   // error case: lost events are never re-reported
  const uint32_t verloren = arr_->auto_ereignis_verloren();
  if (verloren != auto_verloren_gesehen_) {
    auto_verloren_gesehen_ = verloren;
    auto_abgleich_ = 0;
    while (arr_->auto_ereignis_holen(a)) {
    }
  }
#endif
  while (auto_abgleich_ < 0 && arr_->auto_ereignis_holen(a)) {
    if (a.spur < 0 || a.spur >= ARR_SPUREN || a.feld < 0 || a.feld >= Arrangement::AUTO_FELDER) continue;
    if (!push(a.sample, a.spur, a.feld, a.zustand)) {   // the event ring is full: this one is lost
#ifndef CYPHERDJ_MUTATION_ARR_AUTO_OHNE_ABGLEICH
      auto_abgleich_ = 0;
      while (arr_->auto_ereignis_holen(a)) {
      }
#endif
      break;
    }
  }
  if (auto_abgleich_ < 0) return;
  for (; auto_abgleich_ < ARR_SPUREN * Arrangement::AUTO_FELDER; ++auto_abgleich_) {
    const int spur = auto_abgleich_ / Arrangement::AUTO_FELDER, feld = auto_abgleich_ % Arrangement::AUTO_FELDER;
    const bool ist = arr_->auto_uebersteuert(spur, feld);
    if (!ist && !auto_gemeldet_[spur][feld] && !arr_->auto_lane_da(spur, feld)) continue;
#ifdef CYPHERDJ_MUTATION_ARR_AUTO_ABGLEICH_VERGISST   // error case: a full event ring ends the re-report, the rest is forgotten
    if (!push(n0, spur, feld, ist ? 1 : 0)) { auto_abgleich_ = -1; return; }
#else
    if (!push(n0, spur, feld, ist ? 1 : 0)) return;   // continue in the next cycle
#endif
  }
  auto_abgleich_ = -1;
}

bool Kern::dj_laeuft() const noexcept {
  if (ein_deck_laeuft()) return true;
  for (int s = 1; s <= ERZ_STROEME; ++s)
    if (erz_->offen(s) > 0) return true;
  return false;
}

bool Kern::arr_hand_start_stopp(int64_t s) noexcept {
  const Karte& k = plan_.karte();
  bool wirkung = false;
  if (arr_->status() != ArrStatus::steht) {
    arr_->stopp(0, s, k);
    if (arr_->status() == ArrStatus::steht) arr_start_abbrechen(s, k.beat_at((double)s), "hand");   // wartete noch
    wirkung = true;
  } else if (arr_->snapshot()) {
    const int64_t vorhalt = erz_midi_vorhalt(zyklus_n_);
#ifdef CYPHERDJ_MUTATION_ARR_HAND_IMMER_SOFORT
    wirkung = arr_->start(arr_->start_beat(), 0, false, s, vorhalt, zyklus_n_, k);   // Fehlerfall: ohne DJ-Quant
#else
    wirkung = arr_->start(arr_->start_beat(), dj_laeuft() ? 2 : 0, false, s, vorhalt, zyklus_n_, k);
#endif
  }
  Ereignis x{};
  x.art = Ereignis::HAND;
  x.sample = s;
  x.beat = k.beat_at((double)s);
  x.wert = 1.0f;
  std::memcpy(x.pfad, "arr/start_stopp", sizeof "arr/start_stopp");
  melde(x);
  return wirkung;
}

void Kern::arr_start_abbrechen(int64_t s, double b, const char* grund) {
  if (!arr_start_id_) return;
  quittung(arr_start_id_, arr_start_quelle_, 7, s, b, grund);
  arr_start_id_ = 0;
}

// Paket K3 (Spec 2.5, 2.12, 3.1): /k/arr/freeze. Quant wie die Hand-Zielart (Kern wählt: 2, wenn DJ-Teil läuft, sonst 0).
void Kern::einsortieren_freeze(const Befehl& c, double beat0) {
  auto* f = static_cast<ArrFreeze*>(const_cast<void*>(c.zeiger));
  if (!f) return quittung(c.id, c.quelle, 6, sample_, beat0, "form");
  auto ab = [&](const char* grund) {
    quittung(c.id, c.quelle, 6, sample_, beat0, grund);
    freeze_melden(f, ARR_FREEZE_ABGELEHNT);
  };
  if (ist_cypher(c.quelle) && sw_->ki_gestoppt()) return ab("ki_gestoppt");   // Spec 2.12
#ifndef CYPHERDJ_MUTATION_ARR_FREEZE_OHNE_RAMPENPRUEFUNG
  // Spec 6.33: eine offene Tempo-Rampe (angenommen, Einsatz an der nächsten Takt-Eins noch aus, oder laufend) veränderte
  // die Datei. Der Tempo-Plan hält jeden Eintrag bis zu seinem Ende; nur der Kern weiß das verlässlich. Tempo map 2 task 1: the map's own ramps
  // ("projekt") do not count, the run arms them itself; one that still runs on the clock after a stop does.
  if (plan_.eintraege_ausser("projekt") > 0 || plan_.karte().k_at(static_cast<double>(sample_)) != 0.0) return ab("tempo_rampe");
#endif
  const int64_t vorhalt = erz_midi_vorhalt(zyklus_n_);
  const char* grund = "";
  if (!arr_->freeze(f, dj_laeuft() ? 2 : 0, ist_cypher(c.quelle), sample_, vorhalt, zyklus_n_, plan_.karte(), grund))
    return ab(grund);
  arr_freeze_id_ = c.id;
  std::memcpy(arr_freeze_quelle_, c.quelle, sizeof arr_freeze_quelle_);
  quittung(c.id, c.quelle, 1, sample_, beat0);
}

// Nach arr_->block() eines Teilblocks: Freeze-Einsatz (2), Ende (3) oder Abbruch (7, Grund ki_stopp oder abbruch)
void Kern::arr_freeze_quittungen(const Karte& k) {
  arr_abgriff_quittungen(k);   // 1.10 slice 7: the tap's receipts ride on the call sites of the freeze's (core_signalbox.cpp stays untouched)
  arr_export_quittungen(k);    // plan 1.11 T12: and the export run's
  if (const int64_t s = arr_->hole_freeze_gestartet(); s >= 0 && arr_freeze_id_)
    quittung(arr_freeze_id_, arr_freeze_quelle_, 2, s, k.beat_at((double)s));
  ArrFreeze* f = arr_->hole_freeze_fertig();
  if (!f) return;
  const double b = k.beat_at((double)f->ende_s);
  if (f->status == 0) quittung(arr_freeze_id_, arr_freeze_quelle_, 3, f->ende_s, b);
  else
    quittung(arr_freeze_id_, arr_freeze_quelle_, 7, f->ende_s, b,
             sw_->ki_gestoppt() && arr_->von_cypher() ? "ki_stopp" : "abbruch");
  arr_freeze_id_ = 0;
  freeze_melden(f, f->status);
}

namespace {

bool schiebe_freeze(Ereignisring& r, ArrFreeze* f, int32_t status, int64_t s) {
  Ereignis x{};
  x.art = Ereignis::ARR_FREEZE;
  x.status = status;
  x.sample = s;
  x.zeiger = f;
  return r.schiebe(x);
}

}  // namespace

// Fix 2/P1: jede Rückgabe kommt an. Findet sie keinen Platz im Ring, hängt sie sich als eigener Knoten an die Kette der
// wartenden (rueck_naechster im Auftrag selbst: keine Allokation, keine Obergrenze, keine Sperre); freeze_nachreichen()
// schiebt sie am nächsten Zyklusanfang und vor jeder neuen Rückgabe in ihrer Reihenfolge nach (Fix 3/Q2: geprüft in
// test_kern_arr_freeze Fall 9, Mutation ARR_FREEZE_LIFO rot). Vorher hatte der Kern vier
// Plätze: bei vollem Ring und mehr Rückgaben zählte der Rest als verloren, auch die des laufenden Freeze (Fall 9, bis
// 99 MB Puffer belegt, kein /e/freeze).
void Kern::freeze_melden(ArrFreeze* f, int32_t status) {
  freeze_nachreichen();   // Reihenfolge: Wartendes zuerst
#ifdef CYPHERDJ_MUTATION_ARR_FREEZE_VERLIERBAR
  if (!schiebe_freeze(*ereignisse_, f, status, sample_)) ++verloren_;   // Fehlerfall: bei vollem Ring verloren (Leck)
  return;
#endif
  if (!freeze_kopf_ && schiebe_freeze(*ereignisse_, f, status, sample_)) return;
#ifdef CYPHERDJ_MUTATION_ARR_FREEZE_RUECKGABE_VERWERFEN
  if (freeze_wartend_ >= 4) {   // Fehlerfall (Stand fix1): vier Plätze, die nächste Rückgabe geht verloren
    ++verloren_;
    return;
  }
#endif
  f->rueck_status = status;
#ifdef CYPHERDJ_MUTATION_ARR_FREEZE_LIFO
  f->rueck_naechster = freeze_kopf_;   // Fehlerfall (Re-Review Fix 2, M2): vorn eingehängt, die jüngste geht zuerst hinaus
  freeze_kopf_ = f;
  if (!freeze_schwanz_) freeze_schwanz_ = f;
  ++freeze_wartend_;
  return;
#endif
  f->rueck_naechster = nullptr;
  if (freeze_schwanz_) freeze_schwanz_->rueck_naechster = f;
  else freeze_kopf_ = f;
  freeze_schwanz_ = f;
  ++freeze_wartend_;
}

void Kern::freeze_nachreichen() {
  while (freeze_kopf_) {
    ArrFreeze* f = freeze_kopf_;
    ArrFreeze* n = f->rueck_naechster;   // vor dem Schieben lesen: danach gehört der Auftrag dem Netz (es gibt ihn frei)
    if (!schiebe_freeze(*ereignisse_, f, f->rueck_status, sample_)) return;
    freeze_kopf_ = n;
    if (!n) freeze_schwanz_ = nullptr;
    --freeze_wartend_;
  }
}

// 1.10 slice 7 (/k/arr/abgriff): the sibling of einsortieren_freeze. Same quant rule, same refusals (ki_gestoppt, tempo_rampe, then those of Arrangement::abgriff).
void Kern::einsortieren_abgriff(const Befehl& c, double beat0) {
  auto* f = static_cast<ArrAbgriff*>(const_cast<void*>(c.zeiger));
  if (!f) return quittung(c.id, c.quelle, 6, sample_, beat0, "form");
  auto ab = [&](const char* grund) {
    quittung(c.id, c.quelle, 6, sample_, beat0, grund);
    abgriff_melden(f, ARR_ABGRIFF_ABGELEHNT);
  };
  if (ist_cypher(c.quelle) && sw_->ki_gestoppt()) return ab("ki_gestoppt");
  // an open tempo ramp moves the grid under the run (spec 6.33); not the map's own ("projekt"), unless it still runs on the clock after a stop
  if (plan_.eintraege_ausser("projekt") > 0 || plan_.karte().k_at(static_cast<double>(sample_)) != 0.0) return ab("tempo_rampe");
  const int64_t vorhalt = erz_midi_vorhalt(zyklus_n_);
  const char* grund = "";
  if (!arr_->abgriff(f, dj_laeuft() ? 2 : 0, ist_cypher(c.quelle), sample_, vorhalt, zyklus_n_, plan_.karte(), grund)) return ab(grund);
  arr_abgriff_id_ = c.id;
  std::memcpy(arr_abgriff_quelle_, c.quelle, sizeof arr_abgriff_quelle_);
  quittung(c.id, c.quelle, 1, sample_, beat0);
}

// plan 1.11 T12 (/k/arr/export_lauf): the sibling of einsortieren_abgriff. Same quant rule, same refusals (ki_gestoppt, tempo_rampe, then belegt while a recording takes or waits, then those
// of Arrangement::export_lauf). A refused job is handed back to its writer thread (verwerfen), which answers /e/export_lauf with the reason; the receipt 6 comes from here.
void Kern::einsortieren_export(const Befehl& c, double beat0) {
  auto* f = static_cast<ArrExportLauf*>(const_cast<void*>(c.zeiger));
  if (!f) return quittung(c.id, c.quelle, 6, sample_, beat0, "form");
  auto ab = [&](const char* grund) {
    quittung(c.id, c.quelle, 6, sample_, beat0, grund);
    f->verwerfen(grund);
  };
  if (ist_cypher(c.quelle) && sw_->ki_gestoppt()) return ab("ki_gestoppt");
  if (plan_.eintraege_ausser("projekt") > 0) return ab("tempo_rampe");   // an open tempo ramp moves the grid under the run (spec 6.33); the map's own ramps are armed for the run
  if (aufnahme_.status() != 0) return ab("belegt");      // a recording waits or runs
  const int64_t vorhalt = erz_midi_vorhalt(zyklus_n_);
  const char* grund = "";
  if (!arr_->export_lauf(f, dj_laeuft() ? 2 : 0, ist_cypher(c.quelle), sample_, vorhalt, zyklus_n_, plan_.karte(), grund)) return ab(grund);
  arr_export_id_ = c.id;
  std::memcpy(arr_export_quelle_, c.quelle, sizeof arr_export_quelle_);
  quittung(c.id, c.quelle, 1, sample_, beat0);
}

void Kern::arr_export_quittungen(const Karte& k) {
  if (const int64_t s = arr_->hole_export_gestartet(); s >= 0 && arr_export_id_)
    quittung(arr_export_id_, arr_export_quelle_, 2, s, k.beat_at((double)s));
  int32_t status = 0;
  int64_t ende_s = -1;
  if (!arr_->hole_export_fertig(status, ende_s)) return;
  const double b = k.beat_at((double)ende_s);
  if (status == 0) quittung(arr_export_id_, arr_export_quelle_, 3, ende_s, b);
  else
    quittung(arr_export_id_, arr_export_quelle_, 7, ende_s, b, sw_->ki_gestoppt() && arr_->von_cypher() ? "ki_stopp" : "abbruch");
  arr_export_id_ = 0;
}

void Kern::arr_abgriff_quittungen(const Karte& k) {
  if (const int64_t s = arr_->hole_abgriff_gestartet(); s >= 0 && arr_abgriff_id_)
    quittung(arr_abgriff_id_, arr_abgriff_quelle_, 2, s, k.beat_at((double)s));
  ArrAbgriff* f = arr_->hole_abgriff_fertig();
  if (!f) return;
  const double b = k.beat_at((double)f->ende_s);
  if (f->status == 0) quittung(arr_abgriff_id_, arr_abgriff_quelle_, 3, f->ende_s, b);
  else
    quittung(arr_abgriff_id_, arr_abgriff_quelle_, 7, f->ende_s, b, sw_->ki_gestoppt() && arr_->von_cypher() ? "ki_stopp" : "abbruch");
  arr_abgriff_id_ = 0;
  abgriff_melden(f, f->status);
}

namespace {

bool schiebe_abgriff(Ereignisring& r, ArrAbgriff* f, int32_t status, int64_t s) {
  Ereignis x{};
  x.art = Ereignis::ARR_ABGRIFF;
  x.status = status;
  x.sample = s;
  x.zeiger = f;
  return r.schiebe(x);
}

}  // namespace

// Every return arrives (as the freeze, fix 2/P1): without room in the ring the job hangs itself on a chain through its own rueck_naechster (no allocation, no upper bound,
// no lock) and abgriff_nachreichen() pushes it in order at the next cycle start and before any new return.
void Kern::abgriff_melden(ArrAbgriff* f, int32_t status) {
  abgriff_nachreichen();   // order: what waits first
  if (!abgriff_kopf_ && schiebe_abgriff(*ereignisse_, f, status, sample_)) return;
  f->rueck_status = status;
  f->rueck_naechster = nullptr;
  if (abgriff_schwanz_) abgriff_schwanz_->rueck_naechster = f;
  else abgriff_kopf_ = f;
  abgriff_schwanz_ = f;
  ++abgriff_wartend_;
}

void Kern::abgriff_nachreichen() {
  while (abgriff_kopf_) {
    ArrAbgriff* f = abgriff_kopf_;
    ArrAbgriff* n = f->rueck_naechster;   // read before pushing: afterwards the job belongs to the net thread
    if (!schiebe_abgriff(*ereignisse_, f, f->rueck_status, sample_)) return;
    abgriff_kopf_ = n;
    if (!n) abgriff_schwanz_ = nullptr;
    --abgriff_wartend_;
  }
}

// Nach arr_->block() eines Teilblocks: Quittung 2 am Einsatz-Sample, Quittung 3 am Stopp-Sample. Endete ein noch
// wartender Start (KI-Stopp eines von Cypher gestarteten), bekommt er 7.
void Kern::arr_quittungen(const Karte& k) {
  zelle_quittungen(k);   // loop deck K6: the launcher's receipts 3, 5, 7
  if (const int64_t s = arr_->hole_gestartet(); s >= 0 && arr_start_id_) {
    quittung(arr_start_id_, arr_start_quelle_, 2, s, k.beat_at((double)s));
    arr_start_id_ = 0;
  }
  if (const int64_t s = arr_->hole_gestoppt(); s >= 0) {
    if (arr_stopp_id_) quittung(arr_stopp_id_, arr_stopp_quelle_, 3, s, k.beat_at((double)s));
    arr_stopp_id_ = 0;
#ifndef CYPHERDJ_MUTATION_ARR_START_ID_UEBERSCHRIEBEN
    arr_start_abbrechen(s, k.beat_at((double)s), sw_->ki_gestoppt() && arr_->von_cypher() ? "ki_stopp" : "abbruch");
#endif
  }
}

// 1.10 Slice 2 (E2, P12): Absenkung des Set-Limiters nach jedem Mischer-Block lesen. Das Lesen setzt zurück (mixer.h).
void Kern::limiter_beobachten(int64_t s0, int m) {
  const float a = mixer_->limiter_absenkung_db();   // seit dem letzten Aufruf, <= 0
  if (a < limiter_db_min_) limiter_db_min_ = a;
  if (a < LIMITER_LAMPE_DB) {
    limiter_halte_db_ = s0 <= limiter_halte_bis_ ? std::min(limiter_halte_db_, a) : a;
    limiter_halte_bis_ = s0 + m + LIMITER_HALTE;
  } else if (s0 >= limiter_halte_bis_) {
    limiter_halte_db_ = 0.0f;
  }
  const bool an = limiter_halte_db_ < LIMITER_LAMPE_DB;
  if (an != limiter_lampe_) {
    limiter_lampe_ = an;
    limiter_wechsel_ = true;   // die Lampe wechselt sofort hinaus, nicht erst im 2-Hz-Takt
  }
}

// §5.13 /zustand/arr: 50 Hz (je 960 Samples), solange er wartet oder spielt, sonst 2 Hz (24 000), dazu bei jeder Änderung
void Kern::arr_zustand(int64_t n0, int n) {
  const ArrStatus st = arr_->status();
  const int64_t abstand = (st == ArrStatus::wartet || st == ArrStatus::spielt) ? 960 : 24000;
  const bool takt = (n0 + abstand - 1) / abstand * abstand < n0 + n;
  if (!arr_->hole_geaendert() && !takt && !limiter_wechsel_) return;
  limiter_wechsel_ = false;
  const ArrZustand z = arr_->zustand(plan_.karte(), n0);
  Ereignis e{};
  e.art = Ereignis::ARR_ZUSTAND;
  e.sample = n0;
  e.arr_nr = z.nr;
  e.arr_status = static_cast<int32_t>(z.status);
  e.arr_loop_an = z.loop_an ? 1 : 0;
  e.arr_beat = z.projekt_beat;
  e.arr_ursprung = z.ursprung_sample;
  e.arr_start_beat = z.start_beat;
  e.arr_metronom_an = z.metronom_an ? 1 : 0;
  e.arr_limiter_db = limiter_halte_db_;
  melde(e);
}

// 1.13 Slice 2 (§5.13b): Zähler des Warp-Werks im Arrangement. Gemeldet wird bei jeder Änderung und sonst mit 2 Hz, solange ein Werk hängt.
void Kern::warp_zustand(int64_t n0, int n) {
  const WarpWerk* w = arr_->warp_werk();
  if (!w) return;
  const auto sat = [](uint64_t x) { return static_cast<int32_t>(x > 0x7fffffffu ? 0x7fffffffu : x); };
  const int32_t v[4] = {arr_->werk_stimmen(), sat(arr_->warp_unterlauf()), sat(arr_->warp_kein_platz()), sat(arr_->warp_spaet())};
  const bool geaendert = std::memcmp(v, warp_gemeldet_, sizeof v) != 0;
  const bool takt = (n0 + 24000 - 1) / 24000 * 24000 < n0 + n;
  if (!geaendert && !takt) return;
  std::memcpy(warp_gemeldet_, v, sizeof v);
  Ereignis e{};
  e.art = Ereignis::WARP_ZUSTAND;
  e.sample = n0;
  e.warp_stimmen = v[0];
  e.warp_unterlauf = v[1];
  e.warp_kein_platz = v[2];
  e.warp_spaet = v[3];
  e.warp_faeden = w->faeden();
  melde(e);
}

// Strand 6 task 1.5 (§5.13 /zustand/mod): one event per modulator of the loaded snapshot at every multiple of 1920 samples (25 Hz), playing or stopped. The value is the
// output -1..1 before depth that the arrangement left at the last sample of its previous block (this report runs before arr_->block() of the cycle). No snapshot or no
// modulator: nothing. At most ARR_MODS events per report; nothing here allocates or locks.
void Kern::mod_zustand(int64_t n0, int n) {
  constexpr int64_t ABSTAND = 1920;
  if ((n0 + ABSTAND - 1) / ABSTAND * ABSTAND >= n0 + n) return;
  const ArrSnapshot* s = arr_->snapshot();
  if (!s || s->n_mod == 0) return;
  for (int k = 0; k < s->n_mod; ++k) {
    Ereignis e{};
    e.art = Ereignis::MOD_ZUSTAND;
    e.sample = n0;
    e.deck = s->mod[k].nr;
    e.wert = arr_->mod_ausgang(s->mod[k].nr);
    melde(e);
  }
}

// Strand 7 task 3.3 (§5.13 /zustand/arr/midi): at every multiple of 24 000 samples (2 Hz), playing or stopped, one event per track whose MIDI stage is on in the loaded
// snapshot: held input pitches and the three counters since that playback was loaded (Arrangement::midi_zaehler). A track reported before whose stage went away
// (another playback, or none) gets one event with zeros at the next tick, then nothing. The stage counters belong to the callback thread, which runs this too:
// they are copied into the event here and the net thread reads only the event ring, so nothing is shared, locked or allocated.
void Kern::midi_zustand(int64_t n0, int n) {
  constexpr int64_t ABSTAND = 24000;
  if ((n0 + ABSTAND - 1) / ABSTAND * ABSTAND >= n0 + n) return;
  for (int i = 0; i < ARR_SPUREN; ++i) {
    const bool an = arr_->midi_stufe_an(i);
    if (!an && !midi_gemeldet_[i]) continue;
    midi_gemeldet_[i] = an;
    Ereignis e{};
    e.art = Ereignis::MIDI_ZUSTAND;
    e.sample = n0;
    e.deck = i + 1;
    if (an) {
      const ArrMidiZaehler z = arr_->midi_zaehler(i);
      e.midi_zahl[0] = z.gehalten;
      e.midi_zahl[1] = z.ein;
      e.midi_zahl[2] = z.aus;
      e.midi_zahl[3] = z.verloren;
    }
    melde(e);
  }
}

// mehrkern Task 5 (§5.13): state of the Hall pool. Reported on every change and otherwise at 2 Hz (also without a pool: 0 0 0 0, so a late subscriber hears it too). A pool that switched itself off keeps
// reporting (an 0 with its counters), so the page and the end-of-run line can see it. The reads are relaxed atomics of the pool; nothing here allocates or locks.
void Kern::hall_zustand(int64_t n0, int n) {
  const HallPool* p = hall_pool_;   // without a pool the kern still says an 0, faeden 0 (hall_faeden 0, no free core, no threads), so /lage can tell it from an old kern
  const auto sat = [](uint64_t x) { return static_cast<int32_t>(x > 0x7fffffffu ? 0x7fffffffu : x); };
  const int32_t v[4] = {p && p->an() ? 1 : 0, p ? p->faeden() : 0, p ? sat(p->spaet()) : 0, p ? sat(p->zurueck()) : 0};
  const bool geaendert = std::memcmp(v, hall_gemeldet_, sizeof v) != 0;
  const bool takt = (n0 + 24000 - 1) / 24000 * 24000 < n0 + n;
  if (!geaendert && !takt) return;
  std::memcpy(hall_gemeldet_, v, sizeof v);
  Ereignis e{};
  e.art = Ereignis::HALL_ZUSTAND;
  e.sample = n0;
  e.hall_an = v[0];
  e.hall_faeden = v[1];
  e.hall_spaet = v[2];
  e.hall_zurueck = v[3];
  melde(e);
}

// mehrkern slice 3.2 task 7 (§5.13): state of the track phases. Same rhythm as the Hall pool: a message on every change of an, modus, haengt, spaet and otherwise at 2 Hz (also
// without a pool). The running counters (blocks_parallel, einheiten_*, seriell_summe) change every block, and zurueck changes whenever a track job that no worker had started is
// taken back, which is normal and not late: none of them causes a message of its own, they ride along with the beat only. Without a pool the counters of the tracks
// that run serially still count (seriell_summe grows per block that has tracks), the pool-side values are 0.
// Runs on the callback thread, the thread that owns the scheduler's plain counters; the pool's counters are relaxed atomics. Nothing here allocates or locks.
void Kern::spur_zustand(int64_t n0, int n) {
  const HallPool* p = hall_pool_;
  const int modus = p ? arr_->spur_pool_modus() : 0;   // without a pool the mode is aus whatever was asked for
  const auto sat = [](uint64_t x) { return static_cast<int32_t>(x > 0x7fffffffu ? 0x7fffffffu : x); };
  const HallPool::Konto K = HallPool::SPUR;
  // an: the track phases can fork right now (mode on, a pool with workers that run SCHED_FIFO, the track account not switched off)
  const ArrSpurLauf::Zaehler& zl = arr_->spur_lauf().z;
  // real-time headroom task 2.2: a worker left behind at the hard limit is sent at once like a hang; the dropped track blocks and the deferred swaps ride along
  const int32_t v[5] = {p && modus != 0 && p->faeden() > 0 && p->fifo() && p->an(K) ? 1 : 0, modus, p ? sat(p->haengt(K)) : 0, p ? sat(p->spaet(K)) : 0, sat(zl.abgekoppelt)};
  const int32_t zurueck = p ? sat(p->zurueck(K)) : 0;   // beat only (see above)
  const bool geaendert = std::memcmp(v, spur_gemeldet_, sizeof v) != 0;
  const bool takt = (n0 + 24000 - 1) / 24000 * 24000 < n0 + n;
  if (!geaendert && !takt) return;
  std::memcpy(spur_gemeldet_, v, sizeof v);
  const ArrSpurLauf& sl = arr_->spur_lauf();
  const ArrSpurLauf::Zaehler& z = sl.z;
  Ereignis e{};
  e.art = Ereignis::SPUR_ZUSTAND;
  e.sample = n0;
  e.spur_an = v[0];
  e.spur_modus = v[1];
  e.spur_haengt = v[2];
  e.spur_spaet = v[3];
  e.spur_zurueck = zurueck;
  const uint64_t a = spur_test_aufschlag_;   // TESTS ONLY (0 in the product): lets a ctest cross 2^31 without running for days
  e.spur_blocks_parallel = spur_zaehler31(z.blocks_parallel + a);
  e.spur_einheiten_worker = spur_zaehler31(sl.einheiten_worker() + a);
  e.spur_einheiten_caller = spur_zaehler31(z.einheiten_caller + a);
  e.spur_seriell = spur_zaehler31(z.seriell_weg + z.seriell_wenig + z.seriell_fifo + z.seriell_plan + z.seriell_aus + z.seriell_spaet + z.seriell_abgekoppelt + a);
  e.spur_abgekoppelt = v[4];
  e.spur_ausgesetzt = sat(z.ausgesetzt);
  e.spur_tausch_verschoben = sat(z.tausch_verschoben);
  e.spur_bk_schlafend = arr_bk_->schlafend();   // task 3.2: the instrument sleep, beat only (it changes whenever a track falls asleep or wakes)
  e.spur_bk_geschlafen_bloecke = spur_zaehler31(arr_bk_->geschlafen_bloecke());
  melde(e);
}

}  // namespace cdj

namespace cdj {

// plan 1.11 T5 (§4.11 /k/arr/ins_host, §5.13 /e/ins_host): the server's health flag of host h. The net thread checked the range. The flag is one source of the stage's health atomic (the other is the
// core's own edge check, main.cpp); the answer carries the health the stage has now.
void Kern::ins_host_befehl(const Befehl& c) {
  if (c.nr < 1 || c.nr > ARR_INS_HOST) return;
  arr_->host_stufe().setze_server(c.nr, c.an != 0);
  Ereignis e{};
  e.art = Ereignis::INS_HOST;
  e.sample = sample_;
  e.deck = c.nr;
  e.status = arr_->host_stufe().gesund(c.nr) ? 1 : 0;
  melde(e);
}

void Kern::ins_mess_melden(int h, int rundweg, ArrHostMessung::Grund g) {
  Ereignis e{};
  e.art = Ereignis::INS_MESS;
  e.sample = sample_;
  e.deck = h;
  e.status = rundweg;
  std::snprintf(e.grund, sizeof e.grund, "%s", ArrHostMessung::name(g));
  melde(e);
}

// /k/arr/ins_mess: only while the transport is stopped (not steht, i.e. waiting, playing or freezing, is `laeuft`) and the host is healthy (`host_fehlt`). A refusal answers at once; an armed
// measurement answers from ins_mess_block(). While it runs the stage of the host plays the dry path.
void Kern::ins_mess_befehl(const Befehl& c) {
  if (c.nr < 1 || c.nr > ARR_INS_HOST) return;
  const ArrHostMessung::Grund g = host_mess_.starte(c.nr, arr_->status() != ArrStatus::steht, arr_->host_stufe().gesund(c.nr));
  if (g != ArrHostMessung::Grund::ok) {
    ins_mess_melden(c.nr, -1, g);
    return;
  }
  arr_->host_stufe().setze_messung(c.nr, true);
}

void Kern::ins_mess_block(int off, int m) {
  for (int h = 1; h <= ARR_INS_HOST; ++h) {
    if (!host_mess_.aktiv(h)) continue;
    const bool fertig = host_mess_.block(h, ins_aus_[h - 1][0] ? ins_aus_[h - 1][0] + off : nullptr, ins_aus_[h - 1][1] ? ins_aus_[h - 1][1] + off : nullptr,
                                         ins_rueck_[h - 1][0] ? ins_rueck_[h - 1][0] + off : nullptr, ins_rueck_[h - 1][1] ? ins_rueck_[h - 1][1] + off : nullptr, m,
                                         arr_->status() != ArrStatus::steht, arr_->host_stufe().gesund(h));
    if (!fertig) continue;
    arr_->host_stufe().setze_messung(h, false);
    ins_mess_melden(h, host_mess_.rundweg(h), host_mess_.grund(h));
  }
}

// /zustand/ins_host: health and last round trip of the eight hosts, then whether the key ports are there (strand 2 task 3.3 fix B1), on change and at 2 Hz, only while the core has the host ports (a core without them has nothing to report).
void Kern::ins_host_zustand(int64_t n0, int n) {
  if (!host_ports_da()) return;
  int32_t v[2 * ARR_INS_HOST];
  for (int h = 1; h <= ARR_INS_HOST; ++h) {
    v[h - 1] = arr_->host_stufe().gesund(h) ? 1 : 0;
    v[ARR_INS_HOST + h - 1] = host_mess_.rundweg(h);
  }
  const bool geaendert = std::memcmp(v, host_gemeldet_, sizeof v) != 0;
  const bool takt = (n0 + 24000 - 1) / 24000 * 24000 < n0 + n;
  if (!geaendert && !takt) return;
  std::memcpy(host_gemeldet_, v, sizeof v);
  Ereignis e{};
  e.art = Ereignis::INS_HOST_ZUSTAND;
  e.sample = n0;
  for (int h = 0; h < ARR_INS_HOST; ++h) {
    e.host_gesund[h] = v[h];
    e.host_rundweg[h] = v[ARR_INS_HOST + h];
  }
  e.host_schluessel_da = schluessel_ports_da() ? 1 : 0;   // set once before the audio starts, so it never changes between two reports: it rides along
  melde(e);
}

}  // namespace cdj

namespace cdj {

// The one mapping from the launcher's refusal to the receipt-6 reason, shared by the cell launch and the machine value. Calls ab(reason) and returns true on a refusal, false when accepted.
template <class Ab>
static bool launch_grund_ab(LaunchGrund g, Ab&& ab) {
  switch (g) {
    case LaunchGrund::ok: return false;
    case LaunchGrund::zelle_leer: ab("zelle_leer"); return true;
    case LaunchGrund::spur_bereich: ab("spur_bereich"); return true;
    case LaunchGrund::ausserhalb_bereich: ab("ausserhalb_bereich"); return true;
    case LaunchGrund::nicht_geladen: ab("nicht_geladen"); return true;
  }
  return false;
}

// Loop deck K6 (§4.11 /k/arr/zelle_start, /k/arr/zelle_stopp). Callback thread, no allocation. The net thread checked the track id length and the source; here: ki_gestoppt first (as the other /k/arr/* cases),
// then the launcher's own checks. The refusal reasons are the launcher's (spur_bereich, zelle_leer, ausserhalb_bereich, nicht_geladen). An accepted command is answered 1 now; the launcher answers 3, 5 or 7 later
// (zelle_quittungen), and the table keeps the source of the id until then.
void Kern::zelle_befehl(const Befehl& c, double beat0) {
  auto ab = [&](const char* grund) { quittung(c.id, c.quelle, 6, sample_, beat0, grund); };
  const bool cypher = ist_cypher(c.quelle);
  if (cypher && sw_->ki_gestoppt()) return ab("ki_gestoppt");
  const size_t n = strnlen(c.pfad, sizeof c.pfad);
  const uint64_t kennung = arr_id(c.pfad, n);
  // A slot for the source of this id comes first, before the launcher takes the command: no slot free means the receipts waiting in the launcher are delivered now (they free their slots), so a receipt
  // never meets a lost source. Still none: more launches pending than the table holds, the command is refused and nothing was started.
  int frei = -1;
  for (int pass = 0; pass < 2 && frei < 0; ++pass) {
    for (int i = 0; i < ZELLE_QUELLEN && frei < 0; ++i)
      if (zelle_quelle_[i].id == 0) frei = i;
    if (frei < 0 && pass == 0) zelle_quittungen(plan_.karte());
  }
  if (frei < 0) return ab("spur_bereich");
  const LaunchGrund g = c.art == Befehl::ARR_ZELLE_START ? arr_->launch_start(kennung, c.nr, c.ab_beat, c.wert_beats, c.id, cypher)
                                                         : arr_->launch_stopp(kennung, c.ab_beat, c.id, cypher);
  if (launch_grund_ab(g, ab)) return;
  ZelleQuelle& ziel = zelle_quelle_[frei];
  ziel.id = c.id;
  std::memcpy(ziel.quelle, c.quelle, sizeof ziel.quelle);
  quittung(c.id, c.quelle, 1, sample_, beat0);
}

// Groove machines K4 (§4.11 /k/arr/geraet_wert). Callback thread, no allocation. Receipt 1 when the value is recorded (it reaches the sink at the start of the next block), else 6 with the launcher's reason;
// ki_gestoppt comes first like in every /k/arr/* case. No receipt 3 and no event.
void Kern::geraet_wert_befehl(const Befehl& c, double beat0) {
  auto ab = [&](const char* grund) { quittung(c.id, c.quelle, 6, sample_, beat0, grund); };
  if (ist_cypher(c.quelle) && sw_->ki_gestoppt()) return ab("ki_gestoppt");
  const size_t n = strnlen(c.pfad, sizeof c.pfad);
  if (launch_grund_ab(arr_->geraet_wert_live(arr_id(c.pfad, n), c.nr, c.wert), ab)) return;
  quittung(c.id, c.quelle, 1, sample_, beat0);
}

// After arr_->block() of a sub-block (and after the commands of the cycle): the launcher's receipts 3 (took effect), 5 (late) and 7 (dropped or replaced, reason abbruch) as /q. A receipt that carries no
// sample (7) gets the start of the cycle. The id's source comes from the table; the entry is freed.
void Kern::zelle_quittungen(const Karte& k) {
  LaunchMeldung m[16];
  for (int n; (n = arr_->launch_meldungen(m, 16)) > 0;)
    for (int i = 0; i < n; ++i) {
      const LaunchMeldung& x = m[i];
      const char* quelle = "";
      for (ZelleQuelle& z : zelle_quelle_)
        if (z.id == x.id) {
          quelle = z.quelle;
          break;
        }
      const int64_t s = x.sample >= 0 ? x.sample : sample_;
      const double b = x.sample >= 0 ? x.beat : k.beat_at(static_cast<double>(s));
      quittung(x.id, quelle, x.status, s, b, x.status == 7 ? "abbruch" : "");
      for (ZelleQuelle& z : zelle_quelle_)
        if (z.id == x.id) z.id = 0;
    }
}

// Loop deck K6 (§5.13 /zustand/zelle): one event per deck track whose state differs from the last one sent (a new track, a changed cell, pending launch or orphan flag), and every entry again at 2 Hz (the block
// that holds a multiple of 24000 samples), like /zustand/warp. A track that left the list (snapshot swap) is sent once more as silent. The state is read after the cycle's commands, so a command shows in the same cycle.
void Kern::zelle_zustand(int64_t n0, int n) {
  const int anzahl = arr_->launch_stand(zelle_stand_, ZELLE_STAND_MAX);
  const bool takt = (n0 + 24000 - 1) / 24000 * 24000 < n0 + n;
  auto senden = [&](const char* text, int zelle, int verwaist, double ab, double versatz, int wartend, double wartend_ab) {
    Ereignis e{};
    e.art = Ereignis::ZELLE_ZUSTAND;
    e.sample = n0;
    std::strncpy(e.pfad, text, sizeof e.pfad - 1);
    e.zelle_zelle = zelle;
    e.zelle_verwaist = verwaist;
    e.zelle_ab_beat = ab;
    e.zelle_versatz = versatz;
    e.zelle_wartend = wartend;
    e.zelle_wartend_ab = wartend >= 0 ? wartend_ab : 0.0;
    e.verloren = static_cast<int64_t>(arr_->launch_meldungen_verloren());
    melde(e);
  };
  ZelleGemeldet* const neu = zelle_neu_;
  for (int i = 0; i < anzahl; ++i) {
    const LaunchStand& s = zelle_stand_[i];
    ZelleGemeldet& g = neu[i];
    g.kennung = s.kennung;
    std::memcpy(g.text, s.text, sizeof g.text);
    g.zelle = s.zelle;
    g.verwaist = s.verwaist ? 1 : 0;
    g.ab = s.ab_beat;
    g.versatz = s.versatz_beats;
    g.wartend = s.wartend;
    g.wartend_ab = s.wartend >= 0 ? s.wartend_ab : 0.0;
    bool gleich = false;
    for (int j = 0; j < zelle_gemeldet_n_ && !gleich; ++j) {
      const ZelleGemeldet& o = zelle_gemeldet_[j];
      gleich = o.kennung == g.kennung && o.zelle == g.zelle && o.verwaist == g.verwaist && o.ab == g.ab && o.versatz == g.versatz && o.wartend == g.wartend && o.wartend_ab == g.wartend_ab;
    }
    if (!gleich || takt) senden(g.text, g.zelle, g.verwaist, g.ab, g.versatz, g.wartend, g.wartend_ab);
  }
  for (int j = 0; j < zelle_gemeldet_n_; ++j) {   // gone from the list: the last word is silent
    const ZelleGemeldet& o = zelle_gemeldet_[j];
    bool da = false;
    for (int i = 0; i < anzahl && !da; ++i) da = neu[i].kennung == o.kennung;
    if (!da && (o.zelle != 0 || o.wartend != -1 || o.verwaist != 0)) senden(o.text, 0, 0, 0.0, 0.0, -1, 0.0);
  }
  std::memcpy(zelle_gemeldet_, neu, sizeof(ZelleGemeldet) * static_cast<size_t>(anzahl));
  zelle_gemeldet_n_ = anzahl;
}

}  // namespace cdj

// Recording in the arrangement core (plan 1.8): the RecSpur/RecMidi hand-back events, the REC_* command intake (einsortieren_rec), the receipts of a take and /zustand/rec.
// Split out of core_arr.cpp (pure move). Callback thread: fixed fields, no allocation, no lock, no I/O.
#include <cmath>
#include <cstring>

#include "cypherdj/core.h"

namespace cdj {

namespace {

bool ist_cypher(const char* q) { return !std::strcmp(q, "cypher"); }

}  // namespace

// ---- 1.8 Aufnahme -------------------------------------------------------------------------------------------------------
ArrLage Kern::rec_arr_lage() const {
  return ArrLage{static_cast<int>(arr_->status()), arr_->einsatz_sample(), arr_->beendet_sample(), arr_->stopp_sample(), arr_->letzte_naht()};
}

void Kern::rec_alt_melden(RecSpur* p) {   // der abgelöste oder abgelehnte RecSpur geht zur Freigabe an den Netz-Faden (nie im Callback freigeben)
  if (!p) return;
#ifdef CYPHERDJ_MUTATION_REC_ALT_NICHT_ZURUECK
  return;   // mutation: the unused or replaced RecSpur is never handed back, the net thread never frees it
#endif
  Ereignis x{};
  x.art = Ereignis::REC_ALT;
  x.sample = sample_;
  x.zeiger = p;
  if (!ereignisse_->schiebe(x)) ++verloren_;   // gezählt (/zustand/kern ereignisse_verloren): ein Leck von 1 MB statt eines Absturzes
}

void Kern::rec_midi_alt_melden(RecMidi* p) {   // 1.8 T7a: the RecMidi that was not adopted, or the last one after the last MIDI bit went, goes back to the net thread
  if (!p) return;
#ifdef CYPHERDJ_MUTATION_REC_ALT_NICHT_ZURUECK
  return;
#endif
  Ereignis x{};
  x.art = Ereignis::REC_ALT;
  x.fassung = 1;   // the tag: zeiger is a RecMidi*, no new event number (D21)
  x.sample = sample_;
  x.zeiger = p;
  if (!ereignisse_->schiebe(x)) ++verloren_;
}

void Kern::einsortieren_rec(const Befehl& c, double beat0) {
  auto ab = [&](const char* grund) { quittung(c.id, c.quelle, 6, sample_, beat0, grund); };
  switch (c.art) {
    case Befehl::REC_SPUR: {
      if (c.deck == 30 && c.an == 1) {   // 1.8 T7a: eingang 30 = midi_ein_1 on an instrument track, a bit in the module, the RecMidi comes with the command
        RecMidi* neu_m = static_cast<RecMidi*>(const_cast<void*>(c.zeiger));
        if (ist_cypher(c.quelle) && sw_->ki_gestoppt()) { rec_midi_alt_melden(neu_m); return ab("ki_gestoppt"); }
        if (c.nr < 1 || c.nr > ARR_SPUREN || !neu_m) { rec_midi_alt_melden(neu_m); return ab(c.nr < 1 || c.nr > ARR_SPUREN ? "spur_bereich" : "datei_fehlt"); }
        const bool schon = aufnahme_.midi_maske().test(c.nr - 1);
        if (!schon && !aufnahme_.aendern_erlaubt()) { rec_midi_alt_melden(neu_m); return ab("aufnahme_laeuft"); }
        if (!schon) {   // a track has ONE input: an audio arm of this track goes (handed back), the MIDI bit is set
          rec_alt_melden(aufnahme_.setze(c.nr, nullptr));
          rec_midi_alt_melden(aufnahme_.setze_midi(c.nr, true, neu_m));
        } else {
          rec_midi_alt_melden(neu_m);   // already armed: nothing changes, the new recorder is not needed
        }
        quittung(c.id, c.quelle, 1, sample_, beat0);
        quittung(c.id, c.quelle, 3, sample_, beat0);
        return;
      }
      RecSpur* neu = static_cast<RecSpur*>(const_cast<void*>(c.zeiger));
      if (ist_cypher(c.quelle) && sw_->ki_gestoppt()) { rec_alt_melden(neu); return ab("ki_gestoppt"); }
      if (c.nr < 1 || c.nr > ARR_SPUREN) { rec_alt_melden(neu); return ab("spur_bereich"); }
      // 1.8 S3 (D12): the same input in the same mode only changes the monitor. That is done in place, in the callback, at any time (also while recording and while the
      // thread closes the last file); the armed set does not change, so neither aendern_erlaubt() nor zu_viele_scharf apply. The unused new RecSpur goes back to the net thread.
#ifndef CYPHERDJ_MUTATION_REC_MONITOR_NICHT_VOR_ORT
      if (neu) {
        if (const RecSpur* live = aufnahme_.spur(c.nr); live && live->eingang == neu->eingang && live->modus == neu->modus) {
          const_cast<RecSpur*>(live)->monitor.store(neu->monitor.load(std::memory_order_relaxed), std::memory_order_relaxed);
          rec_alt_melden(neu);
          quittung(c.id, c.quelle, 1, sample_, beat0);
          quittung(c.id, c.quelle, 3, sample_, beat0);
          return;
        }
      }
#endif
      if (!aufnahme_.aendern_erlaubt()) { rec_alt_melden(neu); return ab("aufnahme_laeuft"); }   // auch solange der Faden die Datei des letzten Takes noch schließt (m1)
      if (neu && aufnahme_.scharf_ohne(c.nr) >= REC_MAX_ARM) { rec_alt_melden(neu); return ab("zu_viele_scharf"); }
      rec_alt_melden(aufnahme_.setze(c.nr, neu));
#ifndef CYPHERDJ_MUTATION_LIVE_AUS_BEI_DISARM_FEHLT
      arr_->live_spur_aus(c.nr - 1, sample_);   // 1.8 T7b: the bit goes, a key held on this track gets its off now (the take is not running: aendern_erlaubt above)
#endif
      rec_midi_alt_melden(aufnahme_.setze_midi(c.nr, false, nullptr));   // 1.8 T7a: one input per track, an audio arm or a disarm clears the MIDI bit of the track
      quittung(c.id, c.quelle, 1, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      return;
    }
    case Befehl::REC_START: {
      if (ist_cypher(c.quelle) && sw_->ki_gestoppt()) return ab("ki_gestoppt");
      if (c.nr < 0 || c.fassung < 0 || c.fassung > 480000) return ab("ausserhalb_bereich");
      if (!(c.versatz_f == 0 || (c.versatz_f >= REC_FRIST_MIN && c.versatz_f <= REC_FRIST_MAX))) return ab("ausserhalb_bereich");   // frist_samples (M1)
      // 1.8 S4a.3 (D8): with a running transport the take begins at the next project bar (4/4, project beat = 0 mod 4), at least one cycle ahead; with the loop bracket on and the
      // bar at or behind the seam, at the seam that ends the running pass (the take then runs one whole pass). The transport is not touched. Without a running transport
      // the slice 1 path stays (the einsatz of the arrangement), and the count-in of the run is kept for the transport start that follows (D7).
      int64_t ab_sample = -1;
      if (arr_->status() == ArrStatus::spielt) {
        const Karte& k = plan_.karte();
        const int64_t frueh = sample_ + zyklus_n_;
        const double p0 = arr_->projekt_beat_bei(k, frueh);
#ifdef CYPHERDJ_MUTATION_REC_TAKT_VIER   // failure case (test_arr_taktart): the take waits for a bar of 4 beats, whatever the meter
        const double nd = 4.0;
#else
        const double nd = static_cast<double>(takt_beats_);
#endif
        const double p = nd * std::ceil(p0 / nd);
        ab_sample = arr_->sample_bei_projekt_beat(k, p, frueh);
        if (const int64_t w = arr_->naht_bei(k, frueh); w >= 0 && ab_sample >= w) ab_sample = w;
#ifdef CYPHERDJ_MUTATION_REC_LAUFEND_SOFORT
        ab_sample = frueh;   // mutation: no wait for the bar, the take begins in the next cycle
#endif
        if (ab_sample < frueh) ab_sample = frueh;   // rounding at the bar itself: never a start in the past
      }
      if (const char* g = aufnahme_.starte(c.id, c.nr, c.fassung, ist_cypher(c.quelle), sample_, rec_arr_lage(), c.versatz_f, ab_sample, c.politik)) return ab(g);
      rec_id_ = c.id;
      std::strncpy(rec_quelle_, c.quelle, sizeof rec_quelle_ - 1);
      quittung(c.id, c.quelle, 1, sample_, beat0);
      return;
    }
    case Befehl::REC_STOPP:
      quittung(c.id, c.quelle, 1, sample_, beat0);
      aufnahme_.stopp(sample_);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      return;
    default: return;
  }
}

void Kern::rec_meldungen(const Karte& k) {   // Quittungen des Start-Befehls: 2 am Einsatz, 3 am Ende, 7 Abbruch
  AufnahmeMeldung m;
  while (aufnahme_.hole_meldung(m)) {
    double beat = k.beat_at(static_cast<double>(m.sample));
    // 1.8 S4a.3 (D8): the receipt 2 of a take carries the PROJECT beat of its start while the arrangement plays (today's value is the core beat)
    if (m.art == AufnahmeMeldung::EINSATZ && arr_->status() == ArrStatus::spielt) beat = arr_->projekt_beat_bei(k, m.sample);
    quittung(rec_id_, rec_quelle_, m.art, m.sample, beat, m.grund);
  }
}

void Kern::rec_zustand_melden(int64_t n0, int n) {   // /zustand/rec: 10 Hz beim Aufnehmen, 2 Hz sonst
  const int64_t abstand = aufnahme_.status() == 0 ? 24000 : 4800;
  if ((n0 + abstand - 1) / abstand * abstand >= n0 + n) return;
  Ereignis z{};
  z.art = Ereignis::REC_ZUSTAND;
  z.sample = n0;
  z.status = aufnahme_.status() == 2 && arr_->zaehlt_ein() ? 1 : aufnahme_.status();   // 1.8 S4a.4: 1 counts in (the arrangement waits behind a count-in)
  z.id = aufnahme_.kennung();
  z.rec_scharf = aufnahme_.scharf();
  z.rec_midi_scharf = aufnahme_.midi_scharf();   // 1.8 T7a: eingang 30, next to the audio count
  z.rec_luecken = static_cast<int64_t>(aufnahme_.luecken());
#ifdef CYPHERDJ_MUTATION_REC_VORHALT_NULL
  z.fassung = 0;   // Fehlerfall (1.8 S0): der Ausgangsvorhalt fehlt im Bericht
#elif defined(CYPHERDJ_MUTATION_REC_VORHALT_OHNE_PDC)
  z.fassung = mixer_->limiter_vorhalt() + mixer_->kanal_latenz();   // error case (1.8 T2): the delay compensation of the insert chains is left out of the report
#else
  // 1.8 S0 (D9): what the core delays its master against the timeline. 1.8 T2: plus the delay compensation of the playback in force (pdc_latenz), because the music
  // sounds that many samples after the transport (the export skips exactly that much); a take recorded against the sounding music has to be shifted by it too.
  z.fassung = mixer_->limiter_vorhalt() + mixer_->kanal_latenz() + arr_->pdc_latenz();
#endif
  z.nframes = n;   // 1.8 S0: Zyklusgröße des Callbacks (quantum)
#ifdef CYPHERDJ_MUTATION_REC_ARR_BEAT_KERN
  z.arr_beat = arr_->status() == ArrStatus::spielt ? plan_.karte().beat_at(static_cast<double>(n0)) : 0.0;   // Fehlerfall (m2): der Kern-Beat statt des Projekt-Beats
#else
  z.arr_beat = arr_->status() == ArrStatus::spielt ? arr_->zustand(plan_.karte(), n0).projekt_beat : 0.0;     // Projekt-Beat wie /zustand/arr (m2)
#endif
  melde(z);
}

}  // namespace cdj

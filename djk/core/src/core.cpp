#include "cypherdj/core.h"

#include <cmath>
#include <cstdlib>
#include <cstring>

#include "cypherdj/check_cue.h"
#include "cypherdj/pult_table.h"

namespace cdj {

// index of the stream send target of pult.json (PULT_STREAM_SEND_TARGET: fx/3, fx/4) that `pfad` starts with, followed by '/'; -1 when none
static int stream_send_of_path(const char* pfad) {
  for (int s = 0; s < PULT_STREAM_SENDS; ++s) {
    const size_t n = std::strlen(PULT_STREAM_SEND_TARGET[s]);
    if (std::strncmp(pfad, PULT_STREAM_SEND_TARGET[s], n) == 0 && pfad[n] == '/') return s;
  }
  return -1;
}

Kern::Kern(double start_bpm, cdj_ring_kopf* ring, Befehlsring* befehle, Ereignisring* ereignisse)
    : plan_(start_bpm), ring_(ring), befehle_(befehle), ereignisse_(ereignisse) {
  w_ = cdj_lade(&ring_->w);  // INTERFACES §6.1: beim Start liest der Kern w und setzt fort
  // Ohr T14 (§17 I3a): Deck-Modell und Prüfer vor dem Stellwerk, das ihn als Pointer bekommt (Vorgabe: aus).
  deck_modell_ = std::make_unique<DeckModellImpl>(decks_, container_art_);
  pruefer_i3_ = std::make_unique<cypherdj::stellwerk::PrueferI3>(hoerschein_reg_, *deck_modell_);
  // Scheibe 25: Stellwerk und Mixer einmal hier (nicht im Callback), der Mixer mit der Regler-Tabelle des Stellwerks
  sw_ = std::make_unique<cypherdj::stellwerk::Stellwerk>(uhr_, pruefer_i3_.get());
  mixer_ = std::make_unique<Mixer>(sw_->tabelle());
  clock_regler_ = static_cast<int16_t>(sw_->tabelle().suche("clock"));   // Link and clock task 6
  chain_init();   // effect chains: the rows of the overload protection
  dj_rack_.reset(new RackPuffer());   // W2-G: zero-initialised, once, not in the callback
  erz_ = std::make_unique<Erzeuger>();  // Plan 2026-09-27: 400 KB, darum hier und nicht im Callback
  quell_mem_.reset(new float[static_cast<size_t>(QP_PUFFER) * MIX_BLOCK]());   // K3 (F2): the 112 source and send buffers, once, not in the callback
  quell_.binde(quell_mem_.get());
  ein_verz_.reset(new float[static_cast<size_t>(EIN_PAARE) * 2 * EIN_VERZ_RING]());   // the delay lines of the input pairs, once
  static_assert(ARR_SCHLUESSEL == PULT_PLACES + QP_STROEME && QP_STROEME == ERZ_STROEME, "the key table is the places, then the streams");
  for (int s = 0; s < QP_STROEME; ++s) {   // the place slots 0..PULT_PLACES - 1 start as nullptr: container_schluessel sets them per sub-block (P3 T1)
    schl_l_[PULT_PLACES + s] = quell_.strom_l[s];
    schl_r_[PULT_PLACES + s] = quell_.strom_r[s];
  }
  static_assert(KERN_BK_ZEILEN * cypherdj::stellwerk::BK_REGLER_N <= INT16_MAX, "bk_ort_ packs row * BK_REGLER_N + nr - 1 into an int16 (61 * 64 + 63 = 3967 at 64 knobs)");
  static_assert(ERZ_STROEME == cypherdj::stellwerk::STROM_BK_STROEME, "one knob row per stream");
  {  // Baukasten S5r + S14: Graph-Regler <kanal>/bk/<1..64> and fx/3|4/bk/<1..64> -> (row of bk_wert_, nr); start from the control values (default 0.5)
    const auto& tab = sw_->tabelle();
    for (int r = 0; r < cypherdj::stellwerk::MAX_REGLER; ++r) bk_ort_[r] = -1;
    for (int r = 0; r < tab.anzahl(); ++r) {
      const auto& d = tab.def(r);
      const bool strom_bk = d.rolle == cypherdj::stellwerk::Rolle::strom_bk;
      if (d.rolle != cypherdj::stellwerk::Rolle::bk_regler && !strom_bk) continue;
      int k = -1;
      int strip = -1, slot = 0;
      const char* bk_teil = std::strstr(d.pfad, "/bk/");
      if (bk_teil && chain_slot_of(std::string_view(d.pfad, static_cast<size_t>(bk_teil - d.pfad)), strip, slot) && slot > 0) {
        k = chain_knob_row(strip, slot);   // effect chains: the knob rows of slots 2..
      } else if (strom_bk) {   // container core K2: strom/<n>/bk/<k> -> row KERN_BK_STROM0 + n - 1
        const int n = std::atoi(d.pfad + 6);
        if (n >= 1 && n <= ERZ_STROEME) k = KERN_BK_STROM0 + n - 1;
      } else if (d.kanal >= 0) {
        k = Mixer::kanal_index(tab.kanal_name(d.kanal));
      } else if (const int s = stream_send_of_path(d.pfad); s >= 0) {
        k = MIX_BK_SEND_ZEILE + s;   // S14: fx/3/bk/<n> -> row 18, fx/4/bk/<n> -> row 19 (the stream send targets in their order)
      } else if (!std::strncmp(d.pfad, "master/bk/", 10)) {
        k = MIX_BK_MASTER_ZEILE;   // master insert graph: master/bk/<n> -> row 20
      }
      // the knob number is the number after the last '/', one or two digits (bk/1 is not bk/10..19)
      const char* slash = std::strrchr(d.pfad, '/');
      const int nr = slash ? std::atoi(slash + 1) : 0;
      if (k < 0 || nr < 1 || nr > cypherdj::stellwerk::BK_REGLER_N) continue;
      bk_ort_[r] = static_cast<int16_t>(k * cypherdj::stellwerk::BK_REGLER_N + nr - 1);
      bk_wert_[k][nr - 1] = sw_->wert(r);
    }
    mixer_->setze_bk_wert(bk_wert_);
    erz_->setze_bk_wert(&bk_wert_[KERN_BK_STROM0]);
  }
  arr_ = std::make_unique<Arrangement>(sw_->tabelle());
  arr_->set_scope(&scope_);   // live tap: idle until /k/scope/tap selects a point (connect_scope gives it its ring)
  // D1 K1: fixed buffers (sizeof(Arrangement) grows with ARR_SPUREN (now 128): it is 10,444,992 bytes since W2-K1 (16 group automation slots, ARR_AUTO_SLOTS 136 -> 152; measured 2026-12-01 in test_arr_auto_eingriff_kern), 9,832,640 bytes at 128 tracks since strand 5 slice 4 (EQ key: INS_PARAM_MAX 86, the key arrays cover the 160 eq slots; ArrInserts 2,519,816; measured 2026-11-27), 9,811,328 since strand 5 slice 3 (insert pool 456 slots: saett 32, trans 32, bild 16; regler_ins_ int32_t; 9,433,472 before it, measured 2026-11-27), 9,144,640 bytes since strand 2 task 3.3 (structural key of the host stages, +256; 9,144,384 in strand 1 slice 6; measured 2026-11-26, -O3 -std=gnu++20 -DCYPHERDJ_BUNGEE=1); the older figures below were measured at 32 tracks: 5,502,016 bytes at 32 tracks since strand 1 slice 5 (eight effect hosts, insert pool 380 slots), 5,225,472 since slice 4 at 376 slots (5,119,360 in slice 3b at 346 slots) and table 24576 rows (4,590,912 in slice 3 at 218 slots, 4,043,584 at 64 slots; measured 2026-11-26, -O3 -std=gnu++20 -DCYPHERDJ_BUNGEE=1), 1,925,440 bytes since the 64-knob widening (1,882,176 after the 32-knob one, ArrSnapshot 94,016 -> 134,976 bytes because ARR_PARAMETER went from 32 to 64), 1,882,176 bytes since the 32-knob widening (1,857,600 before it: the device-lane cursors auto_g_/auto_gr_ grew from 8 to 32 parameters; ArrSnapshot 63,296 -> 94,016 bytes because ARR_PARAMETER went from 8 to 32), 1,358,656 bytes with 32 tracks at the time of D1 K1 (1,327,296 before 1.10 slice 4a), of which 512 KiB lane buffers and 16 KiB event ring; measured 2026-11-04 with -O2 -std=gnu++20 -DCYPHERDJ_BUNGEE=1), not in the callback
  arr_pickup_.arr = arr_.get();   // 1.12 S3 (D2): the Stellwerk asks the Arrangement for the lane value at the first applied hand step
  arr_pickup_.sperre = &nachreichen_sperre_;
  sw_->setze_pickup(&arr_pickup_);
  {   // DJ view places, ADR 038, K5: DJ output n is container n - 1, interim until K8 the old mixer input of PULT_CONTAINER_PFAD[n - 1] (deck/1, deck/2, pad/1, pad/2); K8 replaces it with the container input
    for (int c = 0; c < Arrangement::DJ_KANAELE; ++c) dj_kanal_[c] = Mixer::kanal_index(PULT_CONTAINER_PFAD[c]);
  }
  // D1 K2b (Spec 2.4): die RB-338 spielt alle internen Spuren (je Spur-Slot eine Instanz)
  arr_rb_ = std::make_unique<ArrRbSenke>(*arr_);
  arr_bk_ = std::make_unique<ArrBkSenke>(*arr_);   // S20: a Baukasten graph per internal track with device bk
  arr_bk_->setze_zweiten_leser(&arr_->inserts());   // arr-bk slice 3: the graph store asks one reader; it also covers the Baukasten insert stages
  arr_kit_ = std::make_unique<ArrKitSenke>(*arr_);   // 1.9: a Kit per internal track with device kit (before the dispatcher that holds it)
  arr_intern_ = std::make_unique<ArrInternSenke>(*arr_, arr_rb_.get(), arr_bk_.get(), arr_kit_.get());
  arr_->setze_senke_intern(arr_intern_.get());
  for (int s = 0; s < ARR_WIRT_SLOTS; ++s) {   // D1 K2b: je Wirt-Slot eine Senke (MIDI und Rückweg über main.cpp)
    arr_wirt_[s] = std::make_unique<ArrWirtSenke>(s + 1, &zyklus_n_, &sample_);
    arr_->setze_senke_wirt(s + 1, arr_wirt_[s].get());
  }
  // 1.9 U6: the instrument rack routes its notes to the member slots of the dispatcher and to the Wirt sinks (made above)
  arr_rack_ = std::make_unique<ArrRackSenke>(*arr_, arr_intern_.get(), arr_wirt_[0].get(), arr_wirt_[1].get());
  arr_->setze_senke_rack(arr_rack_.get());
  arr_strom_ = std::make_unique<ArrStromSenke>(*arr_, quell_);   // container core K7: the strom tracks read the stream buffers (quell_ is bound above)
  arr_->setze_senke_strom(arr_strom_.get());
  for (int d = 0; d < PULT_DEVICE_PORTS_N; ++d) {   // external instruments: the notes of tracks leave on the device port of their cable, beside its clock
    arr_ext_[d] = std::make_unique<ArrExternSenke>(PULT_DEVICE_PORT[d], &dev_[d].lead, &sample_, *arr_);
    arr_->setze_senke_extern(d, arr_ext_[d].get());
  }
  decks_anlegen();  // Scheibe 31: Decks, Regler-Indizes für offen und hörbar (core_deck.cpp)
  std::memset(cue_l_, 0, sizeof cue_l_);
  std::memset(cue_r_, 0, sizeof cue_r_);
  // Ohr (§6.2): ein Analysator je Kanal, auf dem Heap (nicht im Callback), zunächst auf Sample 0 ausgerichtet.
  for (int k = 0; k < HUELLEN_ALLE; ++k) {
    huellen_an_[k] = std::make_unique<cypherdj::dsp::AnalyseBaender>(cypherdj::dsp::vertrag_baender());
    huellen_an_[k]->zuruecksetzen(0);
  }
}

Kern::~Kern() { keylock_faeden_stoppen(); }  // Keylock Task 2.5: die Fäden enden vor Decks und Dehnern

void Kern::melde(const Ereignis& e) {
  if (!ereignisse_->schiebe(e)) ++verloren_;
}

void Kern::quittung(int64_t id, const char* quelle, int32_t status, int64_t s, double b, const char* grund) {
  Ereignis e{};
  e.art = Ereignis::QUITTUNG;
  e.status = status;
  e.id = id;
  e.sample = s;
  e.beat = b;
  // Scheibe 25: quelle kann ein kurzes Literal sein (stellwerk::name), darum begrenzt kopieren, nicht memcpy über
  // sizeof (ASan: global-buffer-overflow in test_kern_hand); e ist genullt, bleibt also abgeschlossen.
  std::strncpy(e.quelle, quelle, sizeof e.quelle - 1);
  std::strncpy(e.grund, grund, sizeof e.grund - 1);
  melde(e);
}

// Prüfung beim Einsortieren am Blockanfang (§5.1 Status 1 heißt: im Ring und diese Prüfung bestanden)
void Kern::einsortieren(const Befehl& c) {
  const double beat0 = plan_.karte().beat_at((double)sample_);
  switch (c.art) {
    case Befehl::TAKTART:  // time signature phase 2 (§4.2): beats per bar from the next multiple of n core beats on; range checked again here
      if (c.nr < 2 || c.nr > 12) {
        quittung(c.id, c.quelle, 6, sample_, beat0, "ausserhalb_bereich");
        break;
      }
      quittung(c.id, c.quelle, 1, sample_, beat0);
      if (c.nr != takt_beats_) {
        takt_beats_ = c.nr;
        takt_wechsel_ = true;  // the first bar of the new length has no completed bar of its own before it
        arr_->takt_beats(c.nr);
      }
      quittung(c.id, c.quelle, 3, sample_, beat0);
      break;
    case Befehl::SET_NEU:  // §4.2: Beat 0 am nächsten Zyklus, §1.1: sample 0 ab dort
      if (ein_deck_laeuft()) {  // Scheibe 31, §4.2: abgelehnt, solange ein Deck läuft
        quittung(c.id, c.quelle, 6, sample_, beat0, "deck_laeuft");
        break;
      }
      for (int i = 0; i < plan_.eintraege(); ++i) {  // Rampen der alten Zeitachse enden hier (Befund B6 c im Plan)
        const RampeEintrag& e = plan_.eintrag(i);
        quittung(e.id, e.quelle, 7, sample_, beat0, "abbruch");
      }
      arr_ab_verwerfen(sample_, beat0);  // studio jam: a pending /k/arr/laden_ab counts in beats of the old axis
      set_neu_teile_ab();  // Scheibe 25: Planteile der alten Zeitachse ebenso
      decks_set_neu();     // Scheibe 31: wartende Deck-Befehle ebenso; geladene Decks bleiben geladen
      schuss_set_neu();    // task 16: waiting pad shots are dropped, sounding ones cut
      erz_->leeren();      // Plan 2026-09-27: Erzeuger-Ereignisse der alten Zeitachse ebenso
      {  // MVP 2 Scheibe 2, R-P1: every running recording counts as aborted
        Mitschnitt* weg[MITSCHNITT_SLOTS];
        const int nw = mitschnitt_aufnahme_.leeren(weg);
        for (int i = 0; i < nw; ++i) mitschnitt_melden(weg[i], 1);
      }
      plan_.neu(c.bpm);
      tempo_karte_.scharf = false;  // tempo map task 2: the entries of the old axis are gone with the plan; the next cycle arms again
      tempo_karte_.zustand = 0;     // tempo map task 3: a new axis starts the map aktiv again (an override belonged to the old axis)
      tempo_karte_.zustand_vor = 0; // the state of the previous cycle belonged to the old axis too: a stale 1 must not read as "left the map" in the first cycle of the new axis
      tempo_karte_.lauf_fix = false;  // the window of a run of the old axis is gone with the run (aborted below); a stale flag would skip the next run's window
      sample_ = 0;
      generation_ = 0;
      arr_->launch_alles_aus(0, false);   // loop deck K6 (plan deviation 4): a jump to another set is a new arrangement; launcher voices fade over ARR_NAHT from the new axis, pending launches get 7 abbruch
      takt_letzt_ = takt_vorletzt_ = -1;  // Taktfelder der neuen Zeitachse beginnen bei Beat 0
      takt_wechsel_ = false;
      neue_zeitachse_ = true;
      midi_ein_.achse_neu();
      ein_bank_.achse_neu();
      quittung(c.id, c.quelle, 1, 0, 0.0);
      quittung(c.id, c.quelle, 2, 0, 0.0);
      if (arr_->abgriff_laeuft()) {   // 1.10 slice 7: the tap aborts the same way
        arr_->abgriff_abbrechen(0, plan_.karte());
        arr_abgriff_quittungen(plan_.karte());
      }
      if (arr_->export_laeuft()) {   // plan 1.11 T12: the export run too
        arr_->export_abbrechen(0, plan_.karte());
        arr_export_quittungen(plan_.karte());
      }
      // Fix L1: ein wartender oder laufender Freeze bricht ab wie bei Start, Stopp, Laden und Rampe (Quittung 7 abbruch
      // und Rückgabe 1 am Sample 0 der neuen Achse); sonst liefe er auf ihr weiter und meldete sich als fertig
      if (arr_->freeze_laeuft()) {
        arr_->freeze_abbrechen(0, plan_.karte());
        arr_freeze_quittungen(plan_.karte());
      }
      break;
    case Befehl::ERZ_STROM: {  // §4.8 /erz/strom mit kit:<name>, midi:<p>:<c> oder bk:<name> (Baukasten S3a, form = -1)
      const bool bk = c.form < 0;
      erz_->setze_bk(c.nr, bk ? static_cast<CypherBk*>(const_cast<void*>(c.zeiger)) : nullptr);  // Kit/MIDI: Graph ab
      const Kit* alt = erz_->setze_strom(c.nr, bk ? nullptr : static_cast<const Kit*>(c.zeiger));
      erz_->setze_midi(c.nr, bk ? 0 : c.form, c.politik);  // Studio S5: midi:<p>:<c> (form = Port, politik = Kanal); Kit: form 0
      quittung(c.id, c.quelle, 1, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      if (alt) {  // das Netz gibt es frei; der Callback liest es nicht (mehr). Rack W1-A: ein Kit, aus dem noch Stimmen klingen, kommt später über alt_frei (core_sources.cpp)
        Ereignis x{};
        x.art = Ereignis::ERZ_ALT;
        x.sample = sample_;
        x.zeiger = alt;
        melde(x);
      }
      break;
    }
    case Befehl::ERZ_PAD:  // Rack W2-C §4.8 /erz/pad: the net thread checked the ranges; a stream without a kit, a note without a sound take it without effect (Erzeuger::pad)
      erz_->pad(c.nr, c.politik, c.wert);
      break;
    case Befehl::ERZ_FENSTER: {  // §4.8 Fenster ersetzen; das verbrauchte Fenster geht mit der Quittung zurück
      const auto* f = static_cast<const ErzFenster*>(c.zeiger);
      const ErzZaehler z = erz_->fenster(*f, beat0);  // Glanz 2.7: MIDI-Ströme prüft der Erzeuger gegen gesendet_bis
      Ereignis x{};
      x.art = Ereignis::ERZ_QUITTUNG;
      x.sample = sample_;
      x.deck = f->strom;
      x.fassung = f->sendung;
      x.erz_zahl[0] = z.verworfen;
      x.erz_zahl[1] = z.verworfen_anderes_muster;
      x.erz_zahl[2] = z.eingefuegt;
      x.erz_zahl[3] = z.zu_spaet;
      x.erz_zahl[4] = z.ungehoert;
      x.erz_zahl[5] = z.voll;
      x.zeiger = f;
      melde(x);
      break;
    }
    case Befehl::MITSCHNITT: {  // MVP 2 Scheibe 2 (§4.9 /k/loop/rec, ADR 025 Folgeplan)
      Mitschnitt* mt = static_cast<Mitschnitt*>(const_cast<void*>(c.zeiger));
      if (!std::strcmp(c.quelle, "cypher") && sw_->ki_gestoppt()) {  // §4.7 Stopp-Taste
        mitschnitt_melden(mt, 1);
        quittung(c.id, c.quelle, 6, sample_, beat0, "ki_gestoppt");
        break;
      }
      // Plan Tempo-Folge: jedes feste Tempo. Keylock Slice 4 (F3): abgelehnt nur, wenn jetzt eine Rampe läuft oder eine
      // (wartende oder laufende) Rampe vor dem Ende des Mitschnitts beginnt. Eine Rampe, die erst danach startet (auch auf
      // dem End-Beat), berührt die aufgenommenen Beats nicht; der Block in MitschnittAufnahme::block bricht ab, falls sie doch hineinreicht.
      mt->takt = takt_beats_;  // the bar an open recording starts and ends on
      const double ende_beat = MitschnittAufnahme::ab_beat(beat0, mt->raster()) + (double)(mt->offen ? LOOP_MAX_BEATS : mt->beats);
      bool tempo_fest = plan_.karte().k_at((double)sample_) == 0.0;
      for (int i = 0; i < plan_.eintraege(); ++i)
        if (plan_.eintrag(i).start_beat < ende_beat - 1e-9) tempo_fest = false;
      if (!tempo_fest) {
        mitschnitt_melden(mt, 1);
        quittung(c.id, c.quelle, 6, sample_, beat0, "ausserhalb_bereich");
        break;
      }
      // kanal-export: the master is heard limiter_vorhalt + kanal_latenz behind the beat map (the same delay /zustand/rec reports); a container strip sits on the time axis of its sources
      // O1 (measured, test_kern_mitschnitt K6): what a playback (loop deck cell, SEQ) puts into a container sounds arr_->pdc_latenz() behind the beat map, so a container fed by it gets that offset too.
      mt->versatz = mt->abgriff == MITSCHNITT_MASTER ? mixer_->limiter_vorhalt() + mixer_->kanal_latenz() : 0;
      // The master also carries the playback delay compensation when any container is fed by a playback (same sum as core_arr_rec.cpp: vorhalt + kanal_latenz + pdc_latenz).
      // With mixed sources the parts not fed by a playback then sit pdc_latenz early; accepted.
      if (mt->abgriff == MITSCHNITT_MASTER)
        for (int k = 0; k < Arrangement::DJ_KANAELE; ++k)
          if (dj_gereicht_[k]) {
            mt->versatz += arr_->pdc_latenz();
            break;
          }
      // dj_gereicht_ is read here, at the command; the window may start up to N beats later (the next multiple of the length). A hand-over change inside that gap is not followed (the offset would need to move after start()).
      if (mt->abgriff >= MITSCHNITT_CONTAINER1 && mt->abgriff < MITSCHNITT_MASTER && dj_gereicht_[mt->abgriff - MITSCHNITT_CONTAINER1]) mt->versatz = arr_->pdc_latenz();
      // spec 2026-12-23 I9: what plays into an input arrives a round trip late; its recording starts that much later (/k/container/input)
      if (mt->abgriff >= MITSCHNITT_CONTAINER1 && mt->abgriff < MITSCHNITT_MASTER && container_art_[mt->abgriff - MITSCHNITT_CONTAINER1] == CONTAINER_ART_INPUT)
        mt->versatz = container_versatz_[mt->abgriff - MITSCHNITT_CONTAINER1];
      const MitschnittStart st = mitschnitt_aufnahme_.start(mt, beat0, plan_.karte());
      if (st != MitschnittStart::ok) {
        mitschnitt_melden(mt, 1);
        quittung(c.id, c.quelle, 6, sample_, beat0, st == MitschnittStart::voll ? "ueberlappung" : "zu_lang");
        break;
      }
      quittung(c.id, c.quelle, 1, sample_, beat0);
      break;
    }
    case Befehl::MITSCHNITT_ENDE: {  // R-P3 (§4.9 /k/loop/rec_ende): ends the open recording called pfad on the next bar line; the recording itself is reported by /e/mitschnitt when it is full
      if (!std::strcmp(c.quelle, "cypher") && sw_->ki_gestoppt()) {
        quittung(c.id, c.quelle, 6, sample_, beat0, "ki_gestoppt");
        break;
      }
      Mitschnitt* beendet = mitschnitt_aufnahme_.ende(c.pfad, beat0, plan_.karte());
      if (!beendet) {
        quittung(c.id, c.quelle, 6, sample_, beat0, "ausserhalb_bereich");   // no open recording of that name runs (or its end is fixed already)
        break;
      }
      quittung(c.id, c.quelle, 1, sample_, beat0);
      if (beendet->abgebrochen) mitschnitt_melden(beendet, 1);   // the end came before the start: cancelled, /e/mitschnitt status 1 (no loop)
      break;
    }
    case Befehl::KLICK:
      if (c.pfad[0] && std::strcmp(c.pfad, "master")) {  // Scheibe 25: Z1 für die Kanäle aus §1.5
        klick_befehl(c, beat0);
        break;
      }
      quittung(c.id, c.quelle, 1, sample_, beat0);
      if (c.an) {
        klick_.an();
        klick_quittung_offen_ = true;  // Z1: Status 2 beim ersten Klick
        klick_id_ = c.id;
        std::memcpy(klick_quelle_, c.quelle, sizeof klick_quelle_);
        klick_seit_sample_ = sample_;
        klick_seit_beat_ = beat0;
      } else {
        klick_.aus();
        klick_quittung_offen_ = false;
        quittung(c.id, c.quelle, 2, sample_, beat0);
      }
      break;
    case Befehl::TEMPO_RAMPE:
      // 1.8 T9 (AK26): a tempo ramp would move the beat grid under a take that is waiting or running (status 2, 3 and the closing phase of 3)
      if (aufnahme_.status() != 0) { quittung(c.id, c.quelle, 6, sample_, beat0, "tempo_rampe"); break; }
      if (tempo_karte_gilt(*arr_, tempo_karte_)) {   // tempo map task 3 (D7): the hand wins over the map, nobody else may ramp while it plays
        if (std::strcmp(c.quelle, "andreas")) { quittung(c.id, c.quelle, 6, sample_, beat0, "tempo_karte"); break; }
        tempo_karte_.zustand = 2;
        tempo_karte_.scharf = false;
        plan_.storno_quelle("projekt");
      }
      if (arr_->abgriff_laeuft()) arr_->stopp(0, sample_, plan_.karte());   // 1.10 slice 7: a tap aborts on a ramp too (not part of the freeze mutation)
      if (arr_->export_laeuft()) arr_->stopp(0, sample_, plan_.karte());    // plan 1.11 T12: and an export run
      // Spec 6.33: eine Rampe, gleich von welcher Quelle, bricht einen wartenden oder laufenden Freeze ab wie ein Stopp
      // (Quittung 7 abbruch und Rückgabe 1 in arr_freeze_quittungen); die Rampe selbst gilt wie immer
      if (arr_->freeze_laeuft()) arr_->stopp(0, sample_, plan_.karte());
      // Welle 3 (ADR 028): laufende Decks folgen der Rampe im Varispeed (deck.cpp), bis Welle 2 hier kein_stretcher
      switch (plan_.rampe(c.id, c.quelle, c.ab_beat, c.ziel_bpm, c.dauer_beats, sample_)) {
        case Einsortiert::angenommen: quittung(c.id, c.quelle, 1, sample_, beat0); break;
        case Einsortiert::verspaetet: break;  // Quittung 5 am Start, in faellige()
        case Einsortiert::ueberlappung: quittung(c.id, c.quelle, 6, sample_, beat0, "ueberlappung"); break;
        case Einsortiert::karte_voll: quittung(c.id, c.quelle, 6, sample_, beat0, "karte_voll"); break;
      }
      break;
    case Befehl::TEMPO_KARTE: tempo_karte_befehl(c, beat0); break;   // tempo map task 3 (D7)
    case Befehl::SCOPE_TAP: scope_command(c, beat0); break;          // live tap (core_scope.cpp)
    case Befehl::STORNO:
      if (plan_.storno(c.ziel_id, c.quelle)) {
        quittung(c.ziel_id, c.quelle, 8, sample_, beat0);
        quittung(c.id, c.quelle, 1, sample_, beat0);
        quittung(c.id, c.quelle, 2, sample_, beat0);
      } else {  // schon gestartet, fertig, andere Quelle oder unbekannt (Befund B6 a im Plan)
        quittung(c.id, c.quelle, 6, sample_, beat0, "zu_spaet");
      }
      break;
    case Befehl::ARR_LADEN:
    case Befehl::ARR_START:
    case Befehl::ARR_STOPP:
    case Befehl::ARR_LOOP:
    case Befehl::ARR_METRONOM:
    case Befehl::ARR_AUTO:   // 1.12 S3: needs the lanes of the playback, so it waits behind a pending load like the rest
    case Befehl::ARR_NOTE:   // sampler plan A1 task 7: needs the sink of the playback, so it waits behind a pending load too
    case Befehl::ARR_ROLL:   // note repeat: as ARR_NOTE
    case Befehl::ARR_ZELLE_START:   // loop deck K6: the launcher reads the snapshot, so it waits behind a pending load like the rest
    case Befehl::ARR_ZELLE_STOPP:
    case Befehl::ARR_ZELLE_VERWERFEN:   // behind the launch it takes back
    case Befehl::ARR_GERAET_WERT:   // groove machines K4: reads the machine tracks of the snapshot, so it waits behind a pending load too
    case Befehl::ARR_GERAET_WERT_START:   // as the live value; behind the launch it belongs to, which the same queue holds
    case Befehl::ARR_STIFT:  // kraken patch field: the same wait as ARR_NOTE, behind queued arrangement commands or an open return only (a load still in the loader thread is not waited for; the generation stamp of the pin covers that, Arrangement::live_stift)
      if (!arr_befehl_wartet(c)) einsortieren_arr(c, beat0);  // D1 K1 (core_arr.cpp); wartet hinter einer Rückgabe
      break;
    case Befehl::ARR_ARM:   // 1.12 S3: touches no playback, so it does not wait behind a pending load
      einsortieren_arr(c, beat0);
      break;
    case Befehl::ARR_FREEZE:  // Paket K3 (core_arr.cpp); wartet wie die übrigen /k/arr/* hinter einem wartenden Laden
      if (!arr_befehl_wartet(c)) einsortieren_freeze(c, beat0);
      break;
    case Befehl::ARR_ABGRIFF:  // 1.10 slice 7 (core_arr.cpp): waits behind a pending load like the freeze
      if (!arr_befehl_wartet(c)) einsortieren_abgriff(c, beat0);
      break;
    case Befehl::ARR_EXPORT_LAUF:  // plan 1.11 T12 (core_arr.cpp): waits behind a pending load like the freeze
      if (!arr_befehl_wartet(c)) einsortieren_export(c, beat0);
      break;
    case Befehl::ARR_INS_HOST:   // plan 1.11 T5: health flag of the server, applied at once (an atomic), no playback involved
      ins_host_befehl(c);
      break;
    case Befehl::ARR_INS_MESS:   // plan 1.11 T5: round-trip measurement
      ins_mess_befehl(c);
      break;
    case Befehl::REC_SPUR:
    case Befehl::REC_START:
    case Befehl::REC_STOPP:
      einsortieren_rec(c, beat0);   // 1.8 (core_arr_rec.cpp)
      break;
    case Befehl::EXT_CLOCK:   // external instruments (§4.14, core_device.cpp): applied at once
    case Befehl::EXT_RUN:
    case Befehl::EXT_LEAD:
    case Befehl::EXT_PROBE:
      device_befehl(c, beat0);
      break;
    default:
      einsortieren25(c);  // Scheibe 25: Teile, Abbruch, KI, Hand (core_commands25.cpp)
      break;
  }
}

void Kern::zyklus(int n, int64_t mono_ns) {
  if (mitschnitt_wartend_) mitschnitt_nachreichen();  // MVP 2 Scheibe 3 (E4)
  if (freeze_kopf_) freeze_nachreichen();             // Paket K3: Freeze-Rückgaben, die nicht in den Ring passten
  if (abgriff_kopf_) abgriff_nachreichen();           // 1.10 slice 7: the same for the tap
  if (n > MAX_BLOCK) n = MAX_BLOCK;
  const int64_t chain_t0 = chain_schutz_ ? chain_uhr_() : 0;   // effect chains: the load of this cycle (core_chain.cpp)
  zyklus_n_ = n;  // D1 K1: Start-Regel des Arrangements (Vorhalt 2n und ein Zyklus)
  zyklus_ns_ = mono_ns;  // mehrkern 3.2: the true start of the cycle for the time gates of phase Q (audio() adds the offset of the sub-block)
  erz_->begin_cycle(mono_ns, n);  // time budget of the graph blocks the callback computes itself (graph_factory.h)
  keylock_uebernehmen();  // Keylock (Prüfung m5): gestellte Vorgabe übernehmen, danach kein setze_keylock_vorgabe mehr
  // Glanz 2.7 (F19): MIDI-Ströme um den Wirt-Rundweg vorziehen; vor dem Einsortieren, damit ERZ_FENSTER ihn schon kennt.
  // Wechselt das Quantum, springt der Vorhalt mit (bekannte Grenze, Plan Glanz 2.7).
  erz_->setze_midi_vorhalt(erz_midi_vorhalt(n));
  // 1) Vergangene Segmente verwerfen, Befehle am Blockanfang einsortieren, Fälliges im Block melden (§1.3, §4.2)
  neue_zeitachse_ = false;
  plan_.verwerfe_vor(sample_);
  if (nachreichen_in_ > 0 && --nachreichen_in_ == 0) teile_nachreichen();  // Scheibe 25: zweiter Zyklus nach Neustart
  // D1 K2b: MIDI der Wirt-Slots leeren, bevor Start, Stopp und Tausch schreiben; auch vor arr_nachreichen() (Fix F1: ein
  // nachgereichter Tausch schickt dort das Note-Aus einer klingenden Wirt-Note)
  for (auto& w : arr_wirt_) w->zyklus_anfang();
  arr_nachreichen();  // D1 K1: wartende ARR_ALT-Rückgabe und dahinter wartende /k/arr/*-Befehle zuerst
  Befehl c;
  while (befehle_->hole(c)) einsortieren(c);
  decks_uebernehmen();  // Scheibe 31: Rückgaben an den Lader, Lade-Ergebnisse tauschen, KI-Stopp
  midi_ein_stempeln(n);     // I08: roher MIDI-Eingang, jetzt auf der Achse dieses Zyklus
  hand_zyklus(sample_, n);  // Scheibe 35: MIDI dieses Zyklus am Versatz (nach /k/set/neu: Blockanfang der neuen Achse)
  const int64_t n0 = sample_;
  for (MidiAus& m : midi_aus_) m.leer();  // Studio S5: MIDI dieses Zyklus
  zyklus_n0_ = n0;
  tempo_karte_zyklus(plan_, *arr_, tempo_karte_, n0);  // tempo map task 2: arm the playback's tempo map before the plan reports starts
  plan_.faellige(n0, n, [&](const RampeEintrag& e, int32_t st, int64_t s, double b) { quittung(e.id, e.quelle, st, s, b); });
  const Karte& karte = plan_.karte();
  clock_zyklus(karte, n0, n);   // Link and clock task 6: the MIDI clock of this cycle on the final map
  device_zyklus(karte, n0, n);   // external instruments: the clock of each device port, and ALIGN
  const double beat0 = karte.beat_at((double)n0);
  roll_zyklus(karte, beat0, n0, n);   // note repeat: the hits of this cycle, before the arrangement renders it

  // 2) Uhr je Zyklus (§5.2)
  Ereignis u{};
  u.art = Ereignis::UHR;
  u.sample = n0;
  u.mono_ns = mono_ns;
  u.beat = beat0;
  u.bpm = karte.bpm_at((double)n0);
  u.k = karte.k_at((double)n0);
  u.generation = generation_;
  u.verloren = (int64_t)verloren_;  // Glanz 2.6: a lost event is visible in the net this way
  u.keylock_aus = keylock_knopf() ? 0 : 1;  // Keylock Task 3: Stand des Reglers (Diagnose)
  melde(u);
  decks_zustand(n0, n);  // Scheibe 31: /zustand/deck direkt nach /uhr desselben Zyklus (§5.5)
  komp_zustand(n0, n);   // Effekt-Sektion: Absenkung je aktivem Kompressor (§5.5c)
  mix_zustand(n0, n);    // 1.15 A6: Absenkung der Mix-Werkzeuge je Kanal (§5.5d)
  chain_zustand(n0, n);  // effect chains: /zustand/chain (§5.5i)
  arr_zustand(n0, n);    // D1 K1: /zustand/arr (§5.13)
  warp_zustand(n0, n);   // 1.13 Slice 2: /zustand/warp (§5.13b)
  mod_zustand(n0, n);    // strand 6 task 1.5: /zustand/mod (§5.13)
  midi_zustand(n0, n);   // strand 7 task 3.3: /zustand/arr/midi (§5.13)
  tempo_karte_melden(n0, n);   // tempo map task 3: /zustand/arr/tempo_karte (§5.13)
  zelle_zustand(n0, n);  // loop deck K6: /zustand/zelle (§5.13)
  ins_host_zustand(n0, n);   // plan 1.11 T5: /zustand/ins_host
  spur_zustand(n0, n);   // mehrkern slice 3.2 task 7: /zustand/spur_pool (§5.13)
  hall_zustand(n0, n);   // mehrkern Task 5: /zustand/hall_pool (§5.13)

  // 3) Takt-Anfänge in diesem Block (§5.3): Beats 4(t-1) mit llround(sample_at) in [n0, n0+n)
  const int takt_n = takt_beats_;
  const double nd = (double)takt_n;
  const double b_lo = karte.beat_at((double)n0 - 0.5);
  const double b_hi = karte.beat_at((double)(n0 + n) - 0.5);
  for (double b = nd * std::ceil(b_lo / nd); b < b_hi; b += nd) {
    const int64_t s = std::llround(karte.sample_at(b));
    if (s < n0 || s >= n0 + n) continue;
    Ereignis t{};
    t.art = Ereignis::TAKT;
    t.takt = takt_nr(b, takt_n);
    t.phrase = phrase_nr(b, takt_n);
    t.sample = s;
    t.beat = b;
    t.bpm = karte.bpm_at((double)s);
    melde(t);
    takt_vorletzt_ = takt_wechsel_ ? -1 : takt_letzt_;  // für die Taktfelder des Rings (Schritt 5)
    takt_wechsel_ = false;
    takt_letzt_ = s;
    takt_letzt_beat_ = b;
  }

  // 4) Scheibe 25: Stellwerk, Prüfklicks, Mixer (Kanalzüge, Master, Cue) in Teilblöcken (core_signalbox.cpp)
  audio(n0, n);
  ext_zyklus(karte, n0, n);
  pegel_melden(n0, n);  // Scheibe 35: /pegel (§5.6)
  decks_frist(n0, n);  // Scheibe 31: /e/frist (§5.9)
  auto_melden(n0);     // 1.12 S3: /e/auto (§5.13), after the grips of this cycle

  // 5) Audio-Ring: Daten, dann Taktfelder, dann w (je Release, §6.1)
  float* d = cdj_ring_daten(ring_);
  for (int i = 0; i < n; ++i) {
    const uint64_t f = (w_ + (uint64_t)i) % CDJ_RING_CAP;
    d[f * CDJ_RING_KANAELE + 0] = links_[i];
    d[f * CDJ_RING_KANAELE + 1] = rechts_[i];
    // Scheibe 18: Prüfsignal hinter --pruef-cue; sonst der Cue des Mixers (Scheibe 25)
    d[f * CDJ_RING_KANAELE + 2] = pruef_cue_ ? pruef_cue_wert(n0 + i) : cue_l_[i];
    d[f * CDJ_RING_KANAELE + 3] = pruef_cue_ ? pruef_cue_wert(n0 + i) : cue_r_[i];
  }
  // Taktfelder aus den gemerkten Taktanfängen, nicht aus der Karte: deren vergangene Segmente sind verworfen (§1.3),
  // ein Takt, der in einer Rampe begann, ließe sich aus ihr nicht mehr rechnen (Scheibe 08, test_befehle Fall 7).
  int64_t s_takt, takt_frames;
  if (takt_letzt_ >= 0) {
    s_takt = takt_letzt_;
    // Länge des zuletzt vollendeten Takts; im ersten Takt einer Zeitachse gibt es keinen, dann die des laufenden
    takt_frames = (takt_vorletzt_ >= 0) ? takt_letzt_ - takt_vorletzt_
                                        : std::llround(karte.sample_at(takt_letzt_beat_ + nd)) - takt_letzt_;
  } else {  // noch kein Taktanfang gesehen (Zeitachse beginnt nicht auf einer Eins): wie Scheibe 01 aus der Karte
    const double takt_b = nd * std::floor(karte.beat_at((double)(n0 + n - 1)) / nd);
    s_takt = std::llround(karte.sample_at(takt_b));
    takt_frames = (takt_b >= nd) ? s_takt - std::llround(karte.sample_at(takt_b - nd))
                                 : std::llround(karte.sample_at(takt_b + nd)) - s_takt;
  }
  // D1 K1 (§6.1): Kern-Sample des Frames f = f + sample_minus_w; vor w gesetzt (Release), gilt bis zum nächsten Sprung
  cdj_setze(&ring_->sample_minus_w, (uint64_t)(n0 - (int64_t)w_));
  cdj_setze(&ring_->takt_frames, (uint64_t)takt_frames);
  cdj_setze(&ring_->takt_anfang_w, (uint64_t)((int64_t)w_ + (s_takt - n0)));
  w_ += (uint64_t)n;
  cdj_setze(&ring_->w, w_);
  sample_ = n0 + n;
  keylock_wecken();  // Keylock Task 2.5: Vorbereiter und Arbeits-Threads (Aufträge und Ring-Verbrauch dieses Zyklus)
  keylock_antrieb();  // Bungee S2: statt der Fäden, im Callback selbst (nur mit keylock_maschine = bungee)
  erz_->end_cycle();  // what this cycle cost besides the graphs, for the time budget of the next one
  chain_wache(chain_t0, n, beat0);  // effect chains: overload protection, after everything this cycle cost
}

void Kern::mitschnitt_melden(const Mitschnitt* mt, int32_t status) {  // MVP 2 Scheibe 2, §5.11 /e/mitschnitt
  Ereignis x{};
  x.art = Ereignis::MITSCHNITT;
  x.status = status;
  x.sample = mt->ab_sample;
  x.beat = mt->ab_beat;
  x.fassung = mt->beats;
  std::memcpy(x.pfad, mt->name, sizeof x.pfad);
  x.zeiger = mt;
  mitschnitt_nachreichen();  // Reihenfolge: Wartendes zuerst
  if (mitschnitt_wartend_ == 0 && ereignisse_->schiebe(x)) return;
  if (mitschnitt_wartend_ < MITSCHNITT_WARTE) mitschnitt_wartet_[mitschnitt_wartend_++] = x;
  else ++verloren_;  // nicht erreichbar (MITSCHNITT_WARTE reicht für alle Plätze), gezählt statt still
}

void Kern::mitschnitt_nachreichen() {
  int w = 0;
  for (int i = 0; i < mitschnitt_wartend_; ++i)
    if (!ereignisse_->schiebe(mitschnitt_wartet_[i])) mitschnitt_wartet_[w++] = mitschnitt_wartet_[i];
  mitschnitt_wartend_ = w;
}


// Tempo map task 3 (D7, INTERFACES §4.11 /k/arr/tempo_karte): an 1 plays the playback's map again (armed from the current project beat by the next cycle), an 0 switches it off and
// cancels the entries that have not started (a ramp that runs goes on). Without a map in the playback the command is acknowledged and nothing changes.
void Kern::tempo_karte_befehl(const Befehl& c, double beat0) {
  quittung(c.id, c.quelle, 1, sample_, beat0);
  const ArrSnapshot* snap = arr_->snapshot();
  const int ziel = c.an ? 1 : 3;
  if (snap && snap->n_tempo > 0 && tempo_karte_.zustand != ziel) {
    tempo_karte_.zustand = ziel;
    tempo_karte_.scharf = false;   // the cycle arms again (an 1) or, in the state aus, cancels nothing more
    plan_.storno_quelle("projekt");
  }
  quittung(c.id, c.quelle, 2, sample_, beat0);
}

// /zustand/arr/tempo_karte: on every change of the state and at 2 Hz, like the other §5.13 reports (a late listener hears it too).
void Kern::tempo_karte_melden(int64_t n0, int n) {
  const bool takt = (n0 + 24000 - 1) / 24000 * 24000 < n0 + n;
  if (tempo_karte_.zustand == tempo_karte_gemeldet_ && !takt) return;
  tempo_karte_gemeldet_ = tempo_karte_.zustand;
  Ereignis e{};
  e.art = Ereignis::TEMPO_KARTE_ZUSTAND;
  e.sample = n0;
  e.tempo_karte_zustand = tempo_karte_.zustand;
  melde(e);
}

}  // namespace cdj

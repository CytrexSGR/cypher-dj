// Scheibe 25: der Kern und die zwei Bibliotheken im Callback. Befehle aus §4.3, §4.7 und §19.0 gehen ans Stellwerk
// (djk/core/signalbox, Scheibe 11), seine Verläufe je Sample in den Mixer (mixer.h, Kanalzüge aus djk/core/dsp,
// Scheibe 04), seine Ausgaben als /q, /e/regler, /e/hand, /e/halter, /e/ki, /e/invariante hinaus (§5.1, §5.7 bis §5.9).
// Reihenfolge je Teilblock: Griffe der Hand mit ihrem Sample ins Stellwerk, Stellwerk-Zyklus, Verläufe in den Mixer,
// Prüfklicks in die Eingänge, Mixer, Ausgaben. Innerhalb eines Samples ordnet das Stellwerk: Hand zuerst, dann Starts
// in Startfolge (Sample, Plan, Nummer), dann Rückgabe an frei (signalbox.h). Keine Allokation, keine Sperre, kein I/O.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <limits>

#include "cypherdj/core.h"
#include "cypherdj/pult_table.h"
#include "core_signalbox_intern.h"
#include "osc_addresses.h"  // Plan 3: Kanalliste der Beat-FX (fx_kanal) aus dem Vertrag

namespace cdj {

namespace sw = cypherdj::stellwerk;

namespace {

// "*" -> -1 (alle); "0,2,5" -> Anzahl; Formfehler -> -2. Ohne Allokation.
int teile_lesen(const char* liste, int32_t* nrs, int max) {
  if (!std::strcmp(liste, "*")) return -1;
  int n = 0;
  const char* p = liste;
  while (*p) {
    if (*p < '0' || *p > '9' || n >= max) return -2;
    int32_t v = 0;
    while (*p >= '0' && *p <= '9') {
      v = v * 10 + (*p - '0');
      if (v > 1000000) return -2;
      ++p;
    }
    nrs[n++] = v;
    if (*p == ',') {
      ++p;
      if (!*p) return -2;
    } else if (*p) {
      return -2;
    }
  }
  return n > 0 ? n : -2;
}

// the instrument streams of pult.json (0 = no target is checked by the caller); the same rule as net.cpp /k/live/tasten
constexpr bool instrument_stream(int n) noexcept {
  for (int i = 0; i < PULT_INSTRUMENT_STREAMS_N; ++i)
    if (PULT_INSTRUMENT_STREAMS[i] == n) return true;
  return false;
}

}  // namespace

using stw_intern::kopiere;
using stw_intern::quelle_von;

void Kern::einsortieren25(const Befehl& c) {
  const double beat0 = plan_.karte().beat_at((double)sample_);
  const sw::Quelle q = quelle_von(c.quelle);
  switch (c.art) {
    case Befehl::FX: {  // AUFTRAG 2026-09-28 (§4.10): Einheits-Parameter, am Blockanfang
      const int einheit = c.deck;
      namespace fxb = cypherdj::osc::bereich::k_fx;   // Arten aus dem Vertrag (seit 2026-10-11 bis 5 REVERB)
      if (einheit < 1 || einheit > Mixer::FX_EINHEITEN || c.nr < fxb::art_min || c.nr > fxb::art_max) {
        quittung(c.id, c.quelle, 6, sample_, beat0, "ausserhalb_bereich");
        break;
      }
      mixer_->fx_einheit_setze(einheit - 1, c.nr, c.dauer_beats, c.wert, static_cast<float>(c.wert_beats),
                               c.raster_beats, c.quell_beat, c.an != 0);
      arr_->fx_einheit_setze(einheit - 1, c.nr, c.dauer_beats, c.wert, static_cast<float>(c.wert_beats), c.an != 0);   // loop lane strip K3: the same unit settings feed the track instances
      quittung(c.id, c.quelle, 1, sample_, beat0);
      Ereignis x{};
      x.art = Ereignis::FX;
      x.sample = sample_;
      x.beat = beat0;
      x.deck = einheit;
      x.fx_art = c.nr;
      x.fx_beats = c.dauer_beats;
      x.fx_wet = c.wert;
      x.fx_param = static_cast<float>(c.wert_beats);
      x.beats_bis_ende = c.raster_beats;
      x.faktor = c.quell_beat;
      x.status = c.an != 0 ? 1 : 0;
      melde(x);
      quittung(c.id, c.quelle, 2, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      break;
    }
    case Befehl::FX_ZUWEISUNG: {  // §4.10: Kanal an/ab einer Einheit, am Blockanfang; das Netz hat schon geprüft
      const int einheit = c.deck;
      // Units 1 and 2 (Beat FX) take the channels of fx_kanal_12 (decks, pads, master; a stream has no channel in the core: its FX 1 and 2 are the rows spur/<n>/fx/1 and 2, see Arrangement::fx_slots_tauschen), unit 3 (FX3, insert on fx/3) every source
      // channel of fx_kanal_3 and never the master. Checked here as well, past the network layer.
      const bool fx3 = einheit == Mixer::FX3_EINHEIT + 1;
      bool erlaubt = false;
      if (fx3) {
        for (const auto& n : cypherdj::osc::werte::fx_kanal_3) erlaubt = erlaubt || n == c.pfad;
      } else {
        for (const auto& n : cypherdj::osc::werte::fx_kanal_12) erlaubt = erlaubt || n == c.pfad;
      }
      const bool master = !std::strcmp(c.pfad, "master");   // Mixer::kanal_index kennt "master" nicht (-1)
      const int k = master ? Mixer::FX_MASTER : Mixer::kanal_index(c.pfad);
      if (einheit < 1 || einheit > Mixer::FX3_EINHEIT + 1 || !erlaubt || k == Mixer::FX_KEIN) {
        quittung(c.id, c.quelle, 6, sample_, beat0, "ausserhalb_bereich");
        break;
      }
      mixer_->fx_zuweisung_setze(einheit - 1, k, c.an != 0);
      quittung(c.id, c.quelle, 1, sample_, beat0);
      Ereignis x{};
      x.art = Ereignis::FX_ZUWEISUNG;
      x.sample = sample_;
      x.beat = beat0;
      x.deck = einheit;
      kopiere(x.pfad, c.pfad, sizeof x.pfad);
      x.status = c.an != 0 ? 1 : 0;
      melde(x);
      quittung(c.id, c.quelle, 2, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      break;
    }
    case Befehl::KANAL_GRAPH: {  // Baukasten S3c (§4.10): am Blockanfang; das Netz hat geladen und geprüft
      CypherBk* g = static_cast<CypherBk*>(const_cast<void*>(c.zeiger));
      // S6: the send returns fx/3, fx/4 take graphs too. The mapping to the mixer's bus index (2, 3) sits here, before
      // Mixer::kanal_index (which returns -1 for fx/3).
      int send = -1;   // the stream send targets of pult.json (fx/3, fx/4) take graphs; send = their mixer index, send number - 1
      for (int s = 0; s < PULT_STREAM_SENDS; ++s)
        if (std::strcmp(c.pfad, PULT_STREAM_SEND_TARGET[s]) == 0) send = MIX_SEND_OF_STREAM_SEND[s];
      int strip = -1, slot = 0;
      const bool kette = chain_slot_of(c.pfad, strip, slot);   // a slot of an effect chain: a place strip or the master, <strip> or <strip>.<n>
      if (q == sw::Quelle::cypher && sw_->ki_gestoppt()) {  // §4.7 Stopp-Taste, Muster MITSCHNITT
        bk_zurueck(g, sample_);
        quittung(c.id, c.quelle, 6, sample_, beat0, "ki_gestoppt");
        break;
      }
      if (send < 0 && !kette) {  // am Netz vorbei: der Graph gehört uns noch, zurück in die Freigabe
        bk_zurueck(g, sample_);
        quittung(c.id, c.quelle, 6, sample_, beat0, "ausserhalb_bereich");
        break;
      }
      if (send >= 0) mixer_->setze_send_graph(send, g);
      else mixer_->setze_chain_graph(strip, slot, g, CHAIN_ROWS_WAIT);   // the rows the sender puts behind the load are there first
      {  // sofort abholen: ein Burst vieler Wechsel vor demselben Block liefe sonst über die Ablage (MIX_BK_FREI) und leckte
        CypherBk* frei[Mixer::MIX_BK_FREI];
        for (int nf; (nf = mixer_->bk_frei(frei, Mixer::MIX_BK_FREI)) > 0;)
          for (int i = 0; i < nf; ++i) bk_zurueck(frei[i], sample_);
      }
      quittung(c.id, c.quelle, 1, sample_, beat0);
      quittung(c.id, c.quelle, 2, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      break;
    }
    case Befehl::FX_ROUTING: {  // Ohr T17 (§4.10): post fader or insert, at the block start; every source may switch it (strand 11)
      if (q == sw::Quelle::cypher && sw_->ki_gestoppt()) {   // §4.7 stop key: Stop Cypher still stops this switch
        quittung(c.id, c.quelle, 6, sample_, beat0, "ki_gestoppt");
        break;
      }
      if (c.an != 0 && c.an != 1) {  // das Netz hat schon geprüft, hier auch am Netz vorbei
        quittung(c.id, c.quelle, 6, sample_, beat0, "ausserhalb_bereich");
        break;
      }
      mixer_->fx_routing_setze(c.an);
      quittung(c.id, c.quelle, 1, sample_, beat0);
      Ereignis x{};
      x.art = Ereignis::FX_ROUTING;
      x.sample = sample_;
      x.beat = beat0;
      x.status = c.an;
      melde(x);
      quittung(c.id, c.quelle, 2, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      break;
    }
    case Befehl::CONTAINER_QUELLE: {  // container core K8 (§4.10 /k/container/quelle): nr = container 1..4, an = art 0 leer, 1 player, 2 modul; at the block start, the net layer has checked too
      if (q == sw::Quelle::cypher && sw_->ki_gestoppt()) {   // §4.7 stop key, before the range check like in the net layer
        quittung(c.id, c.quelle, 6, sample_, beat0, "ki_gestoppt");
        break;
      }
      if (c.nr < 1 || c.nr > PULT_CONTAINER || c.an < CONTAINER_ART_LEER || c.an > CONTAINER_ART_INPUT ||
          (c.an == CONTAINER_ART_INPUT && kind_of_place(c.nr) == PultPlaceKind::loops)) {   // the loop player place takes no input
        quittung(c.id, c.quelle, 6, sample_, beat0, "ausserhalb_bereich");
        break;
      }
      const int art_vorher = container_art_[c.nr - 1];
      container_art_[c.nr - 1] = c.an;   // the weights follow sample by sample in container_fuellen (blend over CONTAINER_BLENDE)
      trim_auto_melden(PULT_CONTAINER_PLAYER[c.nr - 1] - 1);   // the auto gain the strip hears follows the art
      quittung(c.id, c.quelle, 1, sample_, beat0);
      if (c.an == CONTAINER_ART_PLAYER && art_vorher != CONTAINER_ART_PLAYER) container_player_schliessen(c.nr - 1, beat0, q == sw::Quelle::andreas);
      Ereignis x{};
      x.art = Ereignis::CONTAINER_QUELLE;
      x.sample = sample_;
      x.beat = beat0;
      x.deck = c.nr;
      x.status = c.an;
      melde(x);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      break;
    }
    case Befehl::CONTAINER_INPUT: {  // §4.10 /k/container/input (spec 2026-12-23 I1): nr = container, an = input pair (0 none), versatz_f = recording offset, fassung = delay
      if (q == sw::Quelle::cypher && sw_->ki_gestoppt()) {
        quittung(c.id, c.quelle, 6, sample_, beat0, "ki_gestoppt");
        break;
      }
      if (c.nr < 1 || c.nr > PULT_CONTAINER || kind_of_place(c.nr) == PultPlaceKind::loops || c.an < 0 || c.an > EIN_PAARE || c.versatz_f < 0 || c.versatz_f > 48000 ||
          c.fassung < 0 || c.fassung > EIN_VERZ_MAX) {
        quittung(c.id, c.quelle, 6, sample_, beat0, "ausserhalb_bereich");
        break;
      }
      container_paar_soll_[c.nr - 1] = c.an;   // input_fuellen ramps the old pair out first
      container_verz_soll_[c.nr - 1] = c.fassung;
      container_versatz_[c.nr - 1] = static_cast<int>(c.versatz_f);
      quittung(c.id, c.quelle, 1, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      break;
    }
    case Befehl::TEIL: {  // §4.3; Quittungen 1, 4, 6 kommen vom Stellwerk und räumen den Schatten mit auf
      SchattenTeil* t = schatten_.neu();
      if (!t) {
        quittung(c.id, c.quelle, 6, sample_, beat0, "ausserhalb_bereich");  // 256 offene Teile wie im Stellwerk
        break;
      }
      t->id = c.id;
      kopiere(t->quelle, c.quelle, sizeof t->quelle);
      kopiere(t->plan, c.plan, sizeof t->plan);
      t->nr = c.nr;
      kopiere(t->pfad, c.pfad, sizeof t->pfad);
      t->ab_beat = c.ab_beat;
      t->dauer_beats = c.dauer_beats;
      t->nach = c.wert;
      t->form = static_cast<uint8_t>(c.form);
      t->politik = static_cast<uint8_t>(c.politik);
      kopiere(t->gruppe, c.gruppe, sizeof t->gruppe);
      kopiere(t->hoerschein, c.hoerschein, sizeof t->hoerschein);
      sw_->teil(sw::TeilBefehl{c.id, q, c.plan, c.nr, c.pfad, c.ab_beat, c.dauer_beats, c.wert, c.form, c.politik,
                               c.gruppe, c.hoerschein});
      break;
    }
    case Befehl::ABBRUCH: {  // §4.3 /k/abbruch
      int32_t nrs[64];
      const int n = teile_lesen(c.liste, nrs, 64);
      if (n == -2) {
        quittung(c.id, c.quelle, 6, sample_, beat0, "ausserhalb_bereich");
        break;
      }
      sw_->abbruch(c.id, q, c.plan, nrs, n);
      if (n == -1) decks_abbruch(c.quelle, c.plan);  // Scheibe 31: wartende Deck-Teile des Plans (§4.3)
      break;
    }
    case Befehl::HAND_STELLUNG: {  // §4.3 /k/hand/stellung: position only, in order with the grips of the cycle; an unknown path is answered, a known one is silent
      const int r = sw_->tabelle().suche(c.pfad);
      if (r < 0) {
        quittung(c.id, c.quelle, 6, sample_, beat0, "ausserhalb_bereich");
        break;
      }
      // through the same queue as the grips: the position the page names counts before the value it sends right after (both may be in this cycle)
      hand_.rein(HandGriff{sample_, static_cast<int16_t>(r), c.wert, static_cast<uint8_t>(sw::GriffArt::stellung)});
      // an endless encoder counts on from the position the device was given; a screen's handle (an) was given to no device
      if (!c.an) hand_ein_.stellung(static_cast<int16_t>(r), c.wert);
      break;
    }
    case Befehl::HAND_FREI: {  // §4.3 /k/hand/frei: a project switch is a fresh start (Andreas, 2026-11-02); only Andreas' hand
      if (q != sw::Quelle::andreas) {
        quittung(c.id, c.quelle, 6, sample_, beat0, "nur_andreas");
        break;
      }
      sw_->hand_frei(c.liste, sample_);
      // A restart that restores holders replays them in the SECOND cycle (nachreichen_in_, teile_nachreichen): drop the named ones from that list,
      // else the holder would come back after this command.
      int n = 0;
      for (int i = 0; i < n_mensch_wieder_; ++i)
        if (!sw::pfad_in_liste(c.liste, sw_->tabelle().def(mensch_wieder_[i]).pfad)) mensch_wieder_[n++] = mensch_wieder_[i];
      n_mensch_wieder_ = n;
      quittung(c.id, c.quelle, 1, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      break;
    }
    case Befehl::KI_STOPP: sw_->ki_stopp(c.id, q); break;  // §4.7
    case Befehl::KI_FREI: sw_->ki_frei(c.id, q); break;
    case Befehl::KI_SPUR:
      if (sw_->ki_spur(c.id, q, c.liste)) ki_spur_id_ = c.id;   // eine abgelehnte Liste nimmt der gültigen im selben Zyklus die Kennung nicht
      break;
    case Befehl::KI_STUFE:  // §4.7: nur für LEDs (Scheibe 35); die Stufe durchsetzen tut der Leitstand
      ki_stufe_ = c.an;
      quittung(c.id, c.quelle, 1, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      break;
    case Befehl::VORSCHLAG_KANAL: {  // rollslip task 7 (§4.7 /k/vorschlag_kanal): the net thread resolved the row; the backstop checks it is a PFL row again
      const auto& tab = sw_->tabelle();
      const size_t n = std::strlen(c.pfad);
      const bool pfl = c.nr >= 0 && c.nr < tab.anzahl() && n >= 4 && std::strlen(tab.def(c.nr).pfad) == n + 4 &&
                       std::strncmp(tab.def(c.nr).pfad, c.pfad, n) == 0 && std::strcmp(tab.def(c.nr).pfad + n, "/pfl") == 0;
      if (c.nr != -1 && !pfl) {
        quittung(c.id, c.quelle, 6, sample_, beat0, "unbekannter_regler");
        break;
      }
      vorschlag_pfl_ = static_cast<int16_t>(c.nr);
      quittung(c.id, c.quelle, 1, sample_, beat0);
      quittung(c.id, c.quelle, 2, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      break;
    }
    case Befehl::LATENZ:  // rollslip task 11 (§4.7 /k/latenz): the net thread checked target and range; nr = stream (> 0) or -n for fx/<n>
      static_assert(sizeof fx_latenz_ / sizeof fx_latenz_[0] == PULT_SENDS, "core.h fx_latenz_: one latency per send of pult.json sends");
      if (c.nr > 0) erz_->setze_latenz(c.nr, static_cast<int>(c.versatz_f));
      else if (c.nr <= -1 && c.nr >= -PULT_SENDS) fx_latenz_[-c.nr - 1] = static_cast<int>(c.versatz_f);   // -n for fx/<n>, n a send of pult.json
      quittung(c.id, c.quelle, 1, sample_, beat0);
      quittung(c.id, c.quelle, 2, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      break;
    case Befehl::LED: {  // slice 35 B3 (§4.7 /k/led): a fixed table by name, sent by hand_led_hole() when it changes
      int i = 0;
      while (i < n_led_ext_ && std::strcmp(led_ext_[i].name, c.pfad) != 0) ++i;
      if (i == n_led_ext_ && n_led_ext_ < hand::MAX_LEDS) {
        std::strncpy(led_ext_[i].name, c.pfad, sizeof led_ext_[i].name - 1);
        led_ext_[i].name[sizeof led_ext_[i].name - 1] = '\0';
        ++n_led_ext_;
      }
      if (i < n_led_ext_) led_ext_[i].zustand = static_cast<int8_t>(c.an);
      quittung(c.id, c.quelle, 1, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      break;
    }
    case Befehl::MAPPING: {  // Scheibe 35, §4.7 /k/mapping: das Netz hat geladen und geprüft, der Tausch gilt ab diesem Zyklus
      const bool lern = c.nr >= 1 && c.nr <= MIDI_EIN_PORTS;  // S19: slots 1..8 are the learn tables of midi_ein_1..8, slot 0 the base mapping on hand_in
      const hand::Mapping* alt = lern ? lern_mapping_[c.nr - 1] : mapping_;
      if (lern) {
        setze_lern_mapping(static_cast<const hand::Mapping*>(c.zeiger), c.nr - 1);
      } else {
        setze_mapping(static_cast<const hand::Mapping*>(c.zeiger));
      }
      quittung(c.id, c.quelle, 1, sample_, beat0);
      quittung(c.id, c.quelle, 2, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      if (alt) {  // das Netz gibt es frei; der Kern liest es nach dem Tausch nicht mehr
        Ereignis x{};
        x.art = Ereignis::MAPPING_ALT;
        x.sample = sample_;
        x.zeiger = alt;
        melde(x);
      }
      break;
    }
    case Befehl::LERNEN:  // S19 (§4.7 /k/lernen): arm (an 1 a knob, 2 a pad or button; restarts the 20 s countdown, replaces the id) or disarm
      lern_an_ = c.an == 1 || c.an == 2;
      lern_tasten_ = c.an == 2;
      lern_id_ = c.id;
      lern_rest_ = LERN_FRIST;
      quittung(c.id, c.quelle, 1, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      break;
    case Befehl::TASTEN_ZIEL:  // Task N2 (§4.7 /k/live/tasten): the net thread checked the range; this is the backstop (the kern never leaves a wrong stream as target). Every source may (strand 11)
      if (q == sw::Quelle::cypher && sw_->ki_gestoppt()) {   // §4.7 stop key: Stop Cypher still stops this switch
        quittung(c.id, c.quelle, 6, sample_, beat0, "ki_gestoppt");
        break;
      }
      if (!(c.nr == 0 || instrument_stream(c.nr))) {
        quittung(c.id, c.quelle, 6, sample_, beat0, "ausserhalb_bereich");
        break;
      }
      erz_->tasten_ziel(c.nr);   // a changed target closes the keys held on the old stream
      quittung(c.id, c.quelle, 1, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      break;
    case Befehl::LIVE_KLICK:  // live capture K1 (§4.7 /k/live/klick): the live click, independent of the production transport. The net thread checked the ranges; this is the backstop
      if (q == sw::Quelle::cypher && sw_->ki_gestoppt()) {   // §4.7 stop key: Stop Cypher still stops this click
        quittung(c.id, c.quelle, 6, sample_, beat0, "ki_gestoppt");
        break;
      }
      if (c.an < 0 || c.an > 1 || !std::isfinite(c.ab_beat) || c.ab_beat < 0.0 || c.nr < 0 || c.nr > 16) {
        quittung(c.id, c.quelle, 6, sample_, beat0, "ausserhalb_bereich");
        break;
      }
      quittung(c.id, c.quelle, 1, sample_, beat0);
      if (arr_) arr_->live_klick(c.an == 1, c.ab_beat, c.nr, takt_beats_);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      break;
    case Befehl::LIVE_PADS: {  // live capture K2 (§4.7 /k/live/pads): replaces the pad map of one (port, channel); the net thread checked the same, this is the backstop
      if (q == sw::Quelle::cypher && sw_->ki_gestoppt()) {   // §4.7 stop key: Stop Cypher still stops this map
        quittung(c.id, c.quelle, 6, sample_, beat0, "ki_gestoppt");
        break;
      }
      if (!pad_karte_gueltig(c.deck, c.fassung, c.nr, c.liste)) {
        quittung(c.id, c.quelle, 6, sample_, beat0, "ausserhalb_bereich");   // the old map stays
        break;
      }
      quittung(c.id, c.quelle, 1, sample_, beat0);
      PadKarte& k = pad_karte_[c.deck - 1][c.fassung - 1];
      k = PadKarte{};
      k.n = static_cast<uint8_t>(c.nr);
      for (int i = 0; i < c.nr; ++i) {   // the note book keeps what is held: the offs of held pads go where their ons went
        k.ton[i] = static_cast<uint8_t>(c.liste[3 * i]);
        k.spur[i] = static_cast<uint8_t>(c.liste[3 * i + 1]);
        k.ton_ziel[i] = static_cast<uint8_t>(c.liste[3 * i + 2]);
      }
      quittung(c.id, c.quelle, 3, sample_, beat0);
      break;
    }
    case Befehl::HOERSCHEIN: {  // Ohr T14 (§4.5 /k/hoerschein): registriert im Register, sofort fertig
      sw::Schein s{};
      kopiere(s.hs_id, c.hoerschein, sizeof s.hs_id);
      kopiere(s.kanal, c.pfad, sizeof s.kanal);
      kopiere(s.inhalt.material_id, c.material_id, sizeof s.inhalt.material_id);
      s.inhalt.bpm_milli = c.bpm_milli;
      s.inhalt.fassung = c.fassung;
      s.inhalt.schuss_nr = c.nr;   // task 16: `/s<n>` of a pad shot, 0 for a deck
      s.bpm = c.bpm;
      s.gueltig_bis = c.ab_beat;
      s.quell_von = c.quell_von;
      s.quell_bis = c.quell_bis;
      hoerschein_reg_.setze(s, beat0);
      quittung(c.id, c.quelle, 1, sample_, beat0);
      quittung(c.id, c.quelle, 2, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      break;
    }
    case Befehl::HOERSCHEIN_WEG: {  // Ohr T14 (§4.5 /k/hoerschein/weg): zieht ihn zurück
      hoerschein_reg_.weg(c.hoerschein);
      quittung(c.id, c.quelle, 1, sample_, beat0);
      quittung(c.id, c.quelle, 2, sample_, beat0);
      quittung(c.id, c.quelle, 3, sample_, beat0);
      break;
    }
    case Befehl::HAND: {  // §19.0 /test/hand: bis zum Zyklus seines Samples in der Schlange
      int dn = 0;
      bool play = false;
      if (arr_taste_pfad(c.pfad)) {  // D1 K1: arr/start_stopp wie die Hand-Zielart, Druck ab 0,5
        if (c.wert >= 0.5f && arr_hand_start_stopp(c.sample < sample_ ? sample_ : c.sample)) ++hand_ereignisse_;
        else ++hand_ohne_wirkung_;
        break;
      }
      if (deck_taste_pfad(c.pfad, &dn, &play)) {  // Scheibe 35 E5 a: deck/<n>/play|cue wie die Deck-Taste des Controllers
        if (hand_deck_taste(dn, play, c.wert >= 0.5f ? 1 : 0, c.sample)) ++hand_ereignisse_;
        else ++hand_ohne_wirkung_;
        break;
      }
      hand::Taste tk;
      if (test_taste_pfad(c.pfad, &tk)) {  // Zusatz 35: taste/<name> wie die Taste des Controllers, am Zyklusanfang oder später
        if (c.wert >= 0.5f) hand_taste(tk, 1, c.sample < sample_ ? sample_ : c.sample);
        else ++hand_ohne_wirkung_;  // Loslassen
        break;
      }
      const int r = sw_->tabelle().suche(c.pfad);
      // the page's sample is the clock it last saw: a past one acts now anyway, and must not sort ahead of a position message of this cycle
      if (r >= 0) hand_.rein(HandGriff{std::max(c.sample, sample_), static_cast<int16_t>(r), c.wert, 0, nullptr, sw::HERKUNFT_SEITE});
      break;
    }
    case Befehl::SCHUSS:
      schuss_einsortieren(c);  // task 16: /k/schuss (schuss.cpp)
      break;
    case Befehl::KISTE:
      kiste_tausch(c);  // task 19: /k/kiste (core_box.cpp)
      break;
    default:
      einsortieren31(c);  // Scheibe 31: /k/deck/laden, entladen, start, stopp (core_deck.cpp)
      break;
  }
}

}  // namespace cdj

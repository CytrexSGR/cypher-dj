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

using stw_intern::kopiere;
using stw_intern::quelle_von;

void spur_pegel_name(int i, char* aus) {
  std::memcpy(aus, "spur/", 5);
  int n = i + 1, k = 5;
  char z[4];
  int m = 0;
  do { z[m++] = static_cast<char>('0' + n % 10); n /= 10; } while (n > 0 && m < 3);
  while (m > 0) aus[k++] = z[--m];
  aus[k] = '\0';
}

namespace {
// /pegel names of the input pairs, "ein/<k>" for k = 1..PULT_INPUT_PAIRS, built at compile time: the callback copies a name, it never formats one
constexpr int INPUT_PAIR_NAME_MAX = 16;
struct InputPairNames {
  char name[PULT_INPUT_PAIRS][INPUT_PAIR_NAME_MAX];
};
constexpr InputPairNames input_pair_names() {
  InputPairNames t{};
  for (int k = 1; k <= PULT_INPUT_PAIRS; ++k) {
    char* z = t.name[k - 1];
    z[0] = 'e'; z[1] = 'i'; z[2] = 'n'; z[3] = '/';
    char digits[INPUT_PAIR_NAME_MAX] = {};
    int nd = 0;
    for (int v = k; v > 0; v /= 10) digits[nd++] = static_cast<char>('0' + v % 10);
    for (int i = 0; i < nd; ++i) z[4 + i] = digits[nd - 1 - i];
    z[4 + nd] = '\0';
  }
  return t;
}
constexpr InputPairNames INPUT_PAIR_NAMES = input_pair_names();
static_assert(EIN_PAARE == PULT_INPUT_PAIRS, "the level names follow pult.json inputs.audio_pairs");
}  // namespace

// §5.6 /pegel, 20 Hz (im Zyklus, der ein Vielfaches von 2 400 Samples enthält): je geladenem Deck, master und cue die
// Abtast-Spitze seit der letzten Meldung in dB (−200 unter −200). Echtspitze, LUFS und Bänder misst erst 43: −200.
void Kern::pegel_melden(int64_t n0, int n) {
  constexpr int64_t ABSTAND = 2400;
  if ((n0 + ABSTAND - 1) / ABSTAND * ABSTAND >= n0 + n) return;
  auto melden = [&](const char* name, int k) {
    const float sp = mixer_->spitze_lesen(k);
    Ereignis e{};
    e.art = Ereignis::PEGEL;
    e.sample = n0;
    for (size_t i = 0; i + 1 < sizeof e.pfad && name[i]; ++i) e.pfad[i] = name[i];  // ohne snprintf: Kosten im Callback
    e.pegel[0] = sp > 1e-10f ? 20.0f * std::log10(sp) : -200.0f;
    for (int i = 1; i < 7; ++i) e.pegel[i] = -200.0f;
    melde(e);
  };
  // ADR 038: a deck channel reports while a track is loaded OR a group of the playback leads into it (a SEQ deck on an empty deck). deck_gereicht(d) is the answer of the last sub-block of this
  // cycle (dj_kanal_aktiv before block(), the held tail of a cleared group included); pegel_melden runs in the same callback right after audio(), so it is a plain member read of the audio thread.
  for (int d = 0; d < MIX_QUELLEN; ++d) {   // K9: the places; a pad place reports always, a deck place while its player is loaded or a DJ pair is handed (ADR 038)
    const int place = place_of_mix_index(d);
    const int player = player_of_place(place);
    const bool meldet = kind_of_place(place) == PultPlaceKind::pad || (player != PULT_NO_PLAYER && decks_->deck[player - 1].geladen()) || deck_gereicht(d) || input_auf_platz(place);
    if (meldet) melden(Mixer::kanal_name(d), d);
    else mixer_->spitze_lesen(d);
  }
  for (int s = 0; s < ERZ_STROEME; ++s) {   // §5.5h /e/graph_late: blocks a stream stayed silent since the last report because its graph was not computed in time
    const uint32_t total = erz_->bk_silent(s + 1);
    if (total == graph_late_reported_[s]) continue;
    Ereignis e{};
    e.art = Ereignis::GRAPH_LATE;
    e.sample = n0;
    e.deck = s + 1;
    e.status = static_cast<int32_t>(total - graph_late_reported_[s]);
    graph_late_reported_[s] = total;
    melde(e);
  }
  for (int s = 0; s < QP_STROEME; ++s) {   // K4 (F9): strom/<n> for every stream that is set, from its buffer (peak since the last report, -200 for none); no literal channel list
    const float sp = strom_spitze_[s];
    strom_spitze_[s] = 0.0f;
    if (!erz_->strom_gesetzt(s + 1)) continue;
    Ereignis e{};
    e.art = Ereignis::PEGEL;
    e.sample = n0;
    std::snprintf(e.pfad, sizeof e.pfad, "strom/%d", s + 1);
    e.pegel[0] = sp > 1e-10f ? 20.0f * std::log10(sp) : -200.0f;
    for (int i = 1; i < 7; ++i) e.pegel[i] = -200.0f;
    melde(e);
  }
  for (int k = MIX_QUELLEN; k < MIX_KANAELE; ++k) melden(Mixer::kanal_name(k), k);   // K9: bus/1..4
  for (int i = 0; i < ARR_SPUREN; ++i) {  // D1 K1 (§5.6): spur/<n> je Spur mit Inhalt, Spitze nach dem Spur-Fader
    const float sp = arr_->spitze_lesen(i);
    if (!arr_->spur_belegt(i)) continue;
    Ereignis e{};
    e.art = Ereignis::PEGEL;
    e.sample = n0;
    spur_pegel_name(i, e.pfad);
    e.pegel[0] = sp > 1e-10f ? 20.0f * std::log10(sp) : -200.0f;
    for (int j = 1; j < 7; ++j) e.pegel[j] = -200.0f;
    melde(e);
  }
  for (int g = 0; g < ARR_GRUPPEN; ++g) {  // 1.10: grp/<n> je Gruppe mit Mitgliedern, Spitze nach dem Gruppen-Fader
    const float sp = arr_->spitze_gruppe_lesen(g);
    if (!arr_->gruppe_belegt(g)) continue;
    Ereignis e{};
    e.art = Ereignis::PEGEL;
    e.sample = n0;
    std::snprintf(e.pfad, sizeof e.pfad, "grp/%d", g + 1);   // nested groups task 1: multi-digit group numbers (grp/10..grp/16)
    e.pegel[0] = sp > 1e-10f ? 20.0f * std::log10(sp) : -200.0f;
    for (int j = 1; j < 7; ++j) e.pegel[j] = -200.0f;
    melde(e);
  }
  for (int r = 0; r < ARR_RETURNS; ++r) {  // 1.10 slice 3: ret/<r> per return the playback knows, peak after the return fader
    const float sp = arr_->spitze_ret_lesen(r);
    if (!arr_->ret_belegt(r)) continue;
    Ereignis e{};
    e.art = Ereignis::PEGEL;
    e.sample = n0;
    std::memcpy(e.pfad, "ret/", 4);
    e.pfad[4] = static_cast<char>('1' + r);
    e.pfad[5] = '\0';
    e.pegel[0] = sp > 1e-10f ? 20.0f * std::log10(sp) : -200.0f;
    for (int j = 1; j < 7; ++j) e.pegel[j] = -200.0f;
    melde(e);
  }
  {  // 1.10: pm, die Spitze des Produktions-Masters nach dem PM-Fader (ohne Metronom), sobald eine Wiedergabe geladen ist
    const float sp = arr_->spitze_pm_lesen();
    if (arr_->snapshot()) {
      Ereignis e{};
      e.art = Ereignis::PEGEL;
      e.sample = n0;
      std::memcpy(e.pfad, "pm", 3);
      e.pegel[0] = sp > 1e-10f ? 20.0f * std::log10(sp) : -200.0f;
      for (int j = 1; j < 7; ++j) e.pegel[j] = -200.0f;
      melde(e);
    }
  }
  // 1.10 slice 4a: ins/komp/<n>, the gain reduction of every pooled insert stage that computed in the last block; T8 (device faces): the same for the limiter stages, ins/lim/<n>.
  // The path is written by hand: no snprintf in the callback (like the neighbours).
  auto ins_gr_melden = [&](ArrInsArt art, int k, const char* kopf, size_t kopf_n) {
    const int g = ins_global(art, k);
    if (g < 0) return;
    if (!arr_->inserts().lief(g)) {   // T9: a stage that did not run reports nothing, and its peaks are dropped so that no stale one waits for its return
      arr_->inserts_pegel().pegel_ein_db(g);
      arr_->inserts_pegel().pegel_aus_db(g);
      return;
    }
    Ereignis e{};
    e.art = Ereignis::INS_GR;
    e.sample = n0;
    // strand 1 slice 3b: 1 to 3 digits (pools up to 999, static_assert in arr_playback.h), right to left into d, then copied out in order
    static_assert(sizeof(Ereignis::pfad) >= sizeof "ins/komp/" + 3, "ins/komp/<n> with three digits and the terminator fits into Ereignis::pfad");
    if (kopf_n + 3 + 1 > sizeof e.pfad) return;
    std::memcpy(e.pfad, kopf, kopf_n);
    char* z = e.pfad + kopf_n;
    int n = k + 1;
    char d[3];
    int m = 0;
    do { d[m++] = static_cast<char>('0' + n % 10); n /= 10; } while (n > 0 && m < 3);
    while (m > 0) *z++ = d[--m];
    *z = '\0';
    e.wert = arr_->inserts().gr_db(g);
    melde(e);
    Ereignis p{};   // T9: the input and output peak of the stage since the last report, same path, same 20 Hz (a plain struct fill and one more ring slot: no allocation, no lock, no log)
    p.art = Ereignis::STUFE_PEGEL;
    p.sample = n0;
    std::memcpy(p.pfad, e.pfad, sizeof p.pfad);
    p.pegel[0] = arr_->inserts_pegel().pegel_ein_db(g);
    p.pegel[1] = arr_->inserts_pegel().pegel_aus_db(g);
    melde(p);
  };
  for (int k = 0; k < ARR_INS_KOMP; ++k) ins_gr_melden(ArrInsArt::komp, k, "ins/komp/", sizeof "ins/komp/" - 1);
  for (int k = 0; k < ARR_INS_LIM; ++k) ins_gr_melden(ArrInsArt::lim, k, "ins/lim/", sizeof "ins/lim/" - 1);
  for (int k = 0; k < ARR_INS_EQ; ++k) {   // strand 5 slice 2: ins/eq/<n>, the deepest dynamic change (a cut positive), only for a stage with a dynamic band: 160 static EQs report nothing
    const int g = ins_global(ArrInsArt::eq, k);
    bool dyn = false;
    for (int b = 0; b < 8 && !dyn; ++b) dyn = arr_->inserts().wirksam(g, INS_EQ_DYN0 + b * INS_EQ_DYN_PARAM) >= 0.5f;
    if (dyn) {
      ins_gr_melden(ArrInsArt::eq, k, "ins/eq/", sizeof "ins/eq/" - 1);
    } else if (g >= 0) {   // drop the peaks of a static stage, so that a band switched to dynamic later does not report a stale one first
      arr_->inserts_pegel().pegel_ein_db(g);
      arr_->inserts_pegel().pegel_aus_db(g);
    }
  }
  for (int k = 0; k < ARR_INS_SAETT; ++k) ins_gr_melden(ArrInsArt::saett, k, "ins/saett/", sizeof "ins/saett/" - 1);   // strand 5 slice 1: how far the stage clips over its ceiling, dB
  for (int k = 0; k < ARR_INS_GATE; ++k) ins_gr_melden(ArrInsArt::gate, k, "ins/gate/", sizeof "ins/gate/" - 1);   // strand 1 slice 4
  for (int k = 0; k < ARR_INS_MB; ++k) {
    ins_gr_melden(ArrInsArt::mb, k, "ins/mb/", sizeof "ins/mb/" - 1);
    // strand 13 slice 4: ins/mb/<n>/b<m>, the signed change of band m (positive = reduction, negative = lift), only for a stage that ran; the path by hand, no snprintf
    static_assert(ARR_INS_MB <= 9, "ins/mb/<n> has one digit");
    static_assert(sizeof(Ereignis::pfad) >= sizeof "ins/mb/9/b3", "ins/mb/<n>/b<m> and the terminator fit into Ereignis::pfad");
    const int g = ins_global(ArrInsArt::mb, k);
    if (g < 0 || !arr_->inserts().lief(g)) continue;
    for (int b = 0; b < 3; ++b) {
      Ereignis e{};
      e.art = Ereignis::INS_GR;
      e.sample = n0;
      std::memcpy(e.pfad, "ins/mb/", sizeof "ins/mb/" - 1);
      char* z = e.pfad + (sizeof "ins/mb/" - 1);
      *z++ = static_cast<char>('1' + k);
      *z++ = '/';
      *z++ = 'b';
      *z++ = static_cast<char>('1' + b);
      *z = '\0';
      e.wert = arr_->inserts().gr_band_db(k, b);
      melde(e);
    }
  }
  for (int k = 0; k < ARR_INS_TRANS; ++k) ins_gr_melden(ArrInsArt::trans, k, "ins/trans/", sizeof "ins/trans/" - 1);   // strand 5 slice 3: the largest gain change of the shaper, dB
  for (int k = 0; k < MIX_QUELLEN; ++k) {   // T9: komp/<channel>, the input and output peak of the channel compressor of every source channel that ran it in the last block
    if (!mixer_->komp_aktiv(k)) {           // not running: drop the peaks (the stage clears them itself when switched off)
      mixer_->komp_ein_db(k);
      mixer_->komp_aus_db(k);
      continue;
    }
    Ereignis p{};
    p.art = Ereignis::STUFE_PEGEL;
    p.sample = n0;
    std::memcpy(p.pfad, "komp/", 5);
    const char* name = Mixer::kanal_name(k);
    size_t i = 0;
    for (; i + 6 < sizeof p.pfad && name[i]; ++i) p.pfad[5 + i] = name[i];   // by hand, no snprintf in the callback
    p.pfad[5 + i] = '\0';
    p.pegel[0] = mixer_->komp_ein_db(k);
    p.pegel[1] = mixer_->komp_aus_db(k);
    melde(p);
  }
  for (int s = 0; s < StromKomp::STROEME; ++s) {   // the live stream compressors: komp/erz/<n>, input and output peak, like the channel compressors above
    if (!mixer_->strom_komp_lief(s)) {              // not running: drop the peaks (an off stage keeps none, the next start begins clear)
      mixer_->strom_komp_ein_db(s);
      mixer_->strom_komp_aus_db(s);
      continue;
    }
    Ereignis p{};
    p.art = Ereignis::STUFE_PEGEL;
    p.sample = n0;
    std::memcpy(p.pfad, "komp/erz/", 9);
    const int n = s + 1;
    size_t i = 9;
    if (n >= 10) p.pfad[i++] = static_cast<char>('0' + n / 10);   // by hand, no snprintf in the callback
    p.pfad[i++] = static_cast<char>('0' + n % 10);
    p.pfad[i] = '\0';
    p.pegel[0] = mixer_->strom_komp_ein_db(s);
    p.pegel[1] = mixer_->strom_komp_aus_db(s);
    melde(p);
  }
  melden("master", Mixer::PEGEL_MASTER);
  melden("cue", Mixer::PEGEL_CUE);
  for (int k = 1; k <= EIN_PAARE; ++k) {  // I08: ein/<k>, immer (ohne Verbindung −200)
    const float sp = ein_bank_.spitze_lesen(k);
    Ereignis e{};
    e.art = Ereignis::PEGEL;
    e.sample = n0;
    const char* name = INPUT_PAIR_NAMES.name[k - 1];
    for (size_t i = 0; i + 1 < sizeof e.pfad && name[i]; ++i) e.pfad[i] = name[i];   // copied, not formatted: cost in the callback
    e.pegel[0] = sp > 1e-10f ? 20.0f * std::log10(sp) : -200.0f;
    for (int i = 1; i < 7; ++i) e.pegel[i] = -200.0f;
    melde(e);
  }
  Ereignis z{};  // I08: /zustand/ein (§5.14), im Takt der Pegel
  z.art = Ereignis::EIN_ZUSTAND;
  z.sample = n0;
  z.status = static_cast<int32_t>(ein_verbunden_.load(std::memory_order_relaxed));
  z.ein_gesehen = static_cast<int64_t>(midi_ein_.gesehen());
  z.ein_verloren = static_cast<int64_t>(midi_ein_.verloren());
  z.ein_midi_sample = midi_ein_.letztes_sample();
  z.ein_flanke = ein_bank_.flanke(1);
  melde(z);
  rec_zustand_melden(n0, n);
}

// 1.12 S3 (D12, D13): the points of a hand gesture on an ARMED track, for /e/auto_punkt. Called once per sub-block after the grips are known. A grip (the same signal that
// overrides the lane: a hand step the Stellwerk applied, value or touch) while the transport PLAYS makes the point of that regulator pending: project beat at the grip sample
// (computed now, stored with the value: after a seam the origin has moved, so it can never be recomputed at send time), value of the regulator at the end of the sub-block.
// A newer grip replaces a pending point. The point is sent at once when the 50 Hz window of the regulator (REGLER_MELDUNG_ABSTAND from the last sent point) is free, else it
// waits for the window to end (trailing value: the last value of a gesture always arrives). A stopped transport takes no new point but sends the pending one. A full
// event ring keeps the point pending. Allocation-free.
void Kern::auto_punkte_melden(int64_t s0, int m) {
  if (auto_armiert_ == 0) return;
  const int64_t ende = s0 + m;
  const bool spielt = arr_->auto_spielt();
  const Karte& karte = plan_.karte();
  for (int i = 0; i < ARR_SPUREN; ++i) {
    if (!auto_arm_[i]) continue;
    for (int f = 0; f < Arrangement::AUTO_FELDER; ++f) {
      AutoPunkt& p = auto_punkt_[i][f];
      const int r = arr_->auto_regler(i, f);
      int64_t gs;
      if (spielt && r >= 0 && sw_->griff_letzter_im_zyklus(r, gs)) {
        {
          p.beat = arr_->projekt_beat_bei(karte, gs);
          // D12: beat and value of ONE sample, the last grip of the sub-block. After a grip the Stellwerk value stays where the hand put it until the next step (a plan part
          // cannot take a regulator the human holds, setze_direkt runs in the command phase), so the value after the sub-block IS the value at the last grip. A switch
          // (mute, solo) has the target of its ramp, which holds from the grip sample on (wert_fest).
          p.wert = sw_->wert_fest(r);
          p.aus = true;
        }
      }
      if (!p.aus) continue;
      const bool frei = ende - p.gemeldet >= sw::REGLER_MELDUNG_ABSTAND;
      if (!frei && spielt) continue;   // held until the window ends
      Ereignis x{};
      x.art = Ereignis::AUTO_PUNKT;
      x.sample = ende;
      x.beat = p.beat;
      x.wert = p.wert;
      {   // "spur/<n>/<field>": the one helper of the neighbours (no snprintf in the callback), then the field name of the contract
        spur_pegel_name(i, x.pfad);
        size_t o = std::strlen(x.pfad);
        x.pfad[o++] = '/';
        const auto ziel = cypherdj::osc::werte::auto_ziel[static_cast<size_t>(f)];
        for (size_t c = 0; c < ziel.size() && o + 1 < sizeof x.pfad; ++c) x.pfad[o++] = ziel[c];
        x.pfad[o] = '\0';
      }
      if (!ereignisse_->schiebe(x)) {   // the ring is full: the point stays pending and goes in the next sub-block that finds room (a newer grip replaces it, a disarm drops it: no other loss)
        continue;
      }
      p.aus = false;
      p.gemeldet = ende;
    }
  }
}

// S1b K6: see core.h. Runs after arr_->block of the sub-block, so huelle_wert is the value at the last sample s0 + m - 1.
void Kern::huellen_melden(int64_t s0, int m) {
  if (!arr_->huellen_da() && huelle_offen_ == 0) return;
  const sw::ReglerTabelle& tab = sw_->tabelle();
  const int64_t s = s0 + m - 1;
  for (int sp = 0; sp < ARR_SPUREN; ++sp)
    for (int f = 0; f < ARR_FELDER; ++f) {
      const int r = arr_->feld_regler(sp, f);
      if (r < 0) continue;
      HuelleMeldung& g = huelle_gemeldet_[sp][f];
      float w;
      const bool treibt = arr_->huelle_wert(sp, f, w);
      if (!treibt && !g.an) continue;
      if (treibt && g.an && s - g.sample < sw::REGLER_MELDUNG_ABSTAND) continue;   // 50 Hz at most, like every regulator
      Ereignis x{};
      x.art = Ereignis::REGLER;
      x.sample = s;
      x.beat = plan_.karte().beat_at(static_cast<double>(s));
      kopiere(x.pfad, tab.def(r).pfad, sizeof x.pfad);
      x.wert = treibt ? w : sw_->wert_fest(r);   // let go: the knob is the truth again
      kopiere(x.text, "huelle", sizeof x.text);   // S1b K2: state mirror, never a hand; the release event (knob value) is part of the mirror too (INTERFACES 5.7)
      if (!ereignisse_->schiebe(x)) continue;   // ring full: try again next sub-block (the state stays as it was)
      if (treibt && !g.an) ++huelle_offen_;
      if (!treibt && g.an) --huelle_offen_;
      g.an = treibt;
      g.sample = s;
    }
}

// Zweiter Zyklus einer fortgesetzten Generation (core_state.cpp setzt nachreichen_in_): das Stellwerk steht jetzt auf
// dem Anfang dieses Zyklus, verspätet heißt also dasselbe wie ohne Neustart. KI-Spur und KI-Stopp, Halter der Hand,
// dann die Teile: wartende wie eingereicht, laufende ab jetzt auf ihrer Kurve bis zum unveränderten Ende-Beat.
void Kern::teile_nachreichen() {
  const Karte& karte = plan_.karte();
  const int64_t s = sample_;
  const double b = karte.beat_at((double)s);
  if (ki_spur_[0]) sw_->ki_spur(0, sw::Quelle::leitstand, ki_spur_);
  if (ki_stopp_wieder_) sw_->ki_stopp(0, sw::Quelle::andreas);
  ki_stopp_wieder_ = false;
  for (int i = 0; i < n_mensch_wieder_; ++i)
    sw_->hand(sw::Griff{s, mensch_wieder_[i], sw::GriffArt::beruehrung, 0.0f, nullptr});
  nachreichen_sperre_ = n_mensch_wieder_ > 0;   // 1.12 S3: these touches restore a holder, they are no grips (no pickup, no override)
  n_mensch_wieder_ = 0;
  const sw::ReglerTabelle& tab = sw_->tabelle();
  for (int i = 0; i < TeilSchatten::MAX; ++i) {
    SchattenTeil* t = schatten_.teil(i);
    if (!t->belegt || !t->wieder) continue;
    const int r = tab.suche(t->pfad);
    if (r < 0) {
      schatten_.entferne(t);
      continue;
    }
    sw::TeilBefehl tb{t->id, quelle_von(t->quelle), t->plan, t->nr, t->pfad, t->ab_beat, t->dauer_beats, t->nach,
                      t->form, t->politik, t->gruppe, t->hoerschein};
    if (t->wieder == 2) {  // lief: ab jetzt auf der Kurve weiter, Politik 1 (nie verworfen, Ende-Beat bleibt)
      const double ende = t->ab_beat + t->dauer_beats;
      const bool db = tab.def(r).db;
      if (t->dauer_beats > 0.0 && b >= ende) {  // im Ausfall zu Ende gelaufen
        sw_->setze_direkt(r, static_cast<float>(fortsetzwert(*t, db, b)));
        quittung(t->id, t->quelle, 3, std::llround(karte.sample_at(ende)), ende);
        schatten_.entferne(t);
        continue;
      }
      if (t->dauer_beats > 0.0) {
        sw_->setze_direkt(r, static_cast<float>(fortsetzwert(*t, db, b)));
        t->dauer_beats = ende - b;
        t->ab_beat = b;
      } else {
        t->ab_beat = b;  // Setzen: die Schaltrampe beginnt neu vom Ist-Wert
      }
      tb.ab_beat = t->ab_beat;
      tb.dauer_beats = t->dauer_beats;
      tb.politik = 1;
    }
    sw_->teil(tb);
  }
}

}  // namespace cdj

// Stellwerk-RT: Regler-Tabelle nach INTERFACES §1.5, Standard-Kurven nach §7.2, Deck-Halter nach §7.3 Punkt 5.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include "cypherdj/signalbox/controls.h"
#include "cypherdj/signalbox/types.h"
#include "cypherdj/signalbox/tool_controls.h"
#include "cypherdj/pult_table.h"

namespace cypherdj::stellwerk {

// Ties of the table constants of controls.h to pult.json. The rows keep their index (the state file stores regler values by row), so the
// constants that size a family of rows stay tied: a changed count fails here first. The machine places (controls.h MASCHINE_PLAETZE) and the tool
// channels (tool_controls.h WERKZEUG_QUELLEN) are derived from the generated table; what is left to tie is that the machine places are the numbers
// 1 to MASCHINE_PLAETZE, so no fixed place (kind loops, D12) may sit among them.
namespace {
constexpr bool machine_places_are_a_prefix() noexcept {
  for (int i = 0; i < cdj::PULT_FIXED_PLACES_N; ++i)
    if (cdj::PULT_FIXED_PLACES[i] <= MASCHINE_PLAETZE) return false;
  return true;
}
}  // namespace
static_assert(machine_places_are_a_prefix(), "tripwire regler-table-machines: the rows maschine/<platz>/fill exist for the places 1 to MASCHINE_PLAETZE (pult.json machines.places); a fixed place (kind loops) must come after them");
static_assert(STROM_BK_STROEME == cdj::PULT_STREAMS, "tripwire regler-table-streams: controls.h STROM_BK_STROEME sizes the rows strom/<n>/bk/<k>; the rows keep their index (state file v7 stores regler values by row), so a change of pult.json streams needs a table layout step first");
static_assert(SPUR_REGLER_SPUREN == cdj::PULT_ARR_TRACKS, "tripwire regler-table-tracks: controls.h SPUR_REGLER_SPUREN sizes the rows spur/<n>/...; the rows keep their index (state file v7 stores regler values by row), so a change of pult.json arrangement tracks needs a table layout step first");
static_assert(RET_REGLER_RETURNS == cdj::PULT_ARR_RETURNS, "tripwire regler-table-returns: controls.h RET_REGLER_RETURNS sizes the rows ret/<r>/...; the rows keep their index (state file v7 stores regler values by row), so a change of pult.json arrangement returns needs a table layout step first");
namespace {
constexpr bool same_text(const char* a, const char* b) noexcept {
  while (*a && *a == *b) { ++a; ++b; }
  return *a == *b;
}
constexpr bool same_list(const char* const* a, int na, const char* const* b, int nb) noexcept {
  if (na != nb) return false;
  for (int i = 0; i < na; ++i)
    if (!same_text(a[i], b[i])) return false;
  return true;
}
}  // namespace

static_assert(same_list(WERKZEUG_BUSSE, WERKZEUG_N_BUSSE, cdj::PULT_BUS_PFAD, cdj::PULT_BUSSE), "tripwire werkzeug-busses: tool_controls.h WERKZEUG_BUSSE lists the bus strips of pult.json in order; the tool rows keep their index, a change needs a table layout step first");

namespace {
int nr_hinter(const char* pfad, const char* praefix) {
  const size_t n = std::strlen(praefix);
  if (std::strncmp(pfad, praefix, n) != 0) return 0;
  const char* p = pfad + n;
  if (*p < '1' || *p > '9') return 0;
  int zahl = 0, ziffern = 0;
  while (*p >= '0' && *p <= '9') { zahl = zahl * 10 + (*p - '0'); ++p; if (++ziffern > 3) return 0; }
  return *p == '/' && p[1] != '\0' ? zahl : 0;
}
}  // namespace

int spur_nr(const char* pfad) { return nr_hinter(pfad, "spur/"); }
int grp_nr(const char* pfad) { return nr_hinter(pfad, "grp/"); }
int ret_nr(const char* pfad) { return nr_hinter(pfad, "ret/"); }
int send_nr(const char* pfad) {
  const char* s = std::strstr(pfad, "/send/");
  if (!s) return 0;
  const char* p = s + 6;
  if (*p < '1' || *p > '9') return 0;
  int zahl = 0, ziffern = 0;
  while (*p >= '0' && *p <= '9') { zahl = zahl * 10 + (*p - '0'); ++p; if (++ziffern > 3) return 0; }
  return *p == '\0' ? zahl : 0;
}

namespace {
#include "insert_zeilen.inc"   // 1.10 slice 4a T1: struct InsertVorlage/InsertArt, INSERT_VORLAGEN (one row per parameter of a kind), INSERT_ARTEN

// Every path of the vocabulary (all kinds, tables or not), expanded once from the templates in table order.
const std::vector<std::string>& insert_vertrag_pfade() {
  static const std::vector<std::string> pfade = [] {
    std::vector<std::string> v;
    for (const InsertArt& a : INSERT_ARTEN)
      for (int n = 1; n <= a.instanzen; n++)
        for (int i = 0; i < a.zahl; i++) v.push_back(std::string(a.praefix) + "/" + std::to_string(n) + "/" + INSERT_VORLAGEN[a.erste + i].suffix);
    return v;
  }();
  return pfade;
}
}  // namespace

int insert_vertrag_anzahl() { return static_cast<int>(insert_vertrag_pfade().size()); }
const char* insert_vertrag_pfad(int i) {
  return insert_vertrag_pfade()[static_cast<size_t>(i)].c_str();
}

namespace {

constexpr int MS(double ms) { return static_cast<int>(ms * SR / 1000.0 + 0.5); }
constexpr Kurve K_FADER{KurvenTyp::fader_db, -200.0f, 0.0f, false};
// D1 Spec 6.16: Spur-Fader bis +6 dB. Gleiche Kurve wie K_FADER, nur oben +6: ganz oben +6 dB, 0 dB bei Stellung ≈ 0,501
constexpr Kurve K_SPUR_FADER{KurvenTyp::fader_db, -200.0f, 6.0f, false};
constexpr Kurve K_EQ{KurvenTyp::linear, -26.0f, 6.0f, true};      // §7.2 Beispiel: linear -26..+6, kill_unter_min
constexpr Kurve K_SCHALTER{KurvenTyp::schalter, 0.0f, 1.0f, false};

Kurve linear(float a, float b) { return Kurve{KurvenTyp::linear, a, b, false}; }
Kurve stufen(float a, float b) { return Kurve{KurvenTyp::stufen, a, b, false}; }

}  // namespace

ReglerTabelle::ReglerTabelle() {
  auto kanal = [&](const char* n) {
    if (n_kanal_ >= MAX_KANAELE) {   // one source: more table channels than kanal_ holds (more places or busses in pult.json) die loudly at start
      std::fprintf(stderr, "ReglerTabelle: more than %d channels, %s dropped\n", MAX_KANAELE, n);
      std::abort();
    }
    std::snprintf(kanal_[n_kanal_], sizeof kanal_[0], "%.11s", n);
    return n_kanal_++;
  };
  auto neu = [&](const char* pfad, int k, Rolle rolle, float mn, float mx, float vorgabe, int schalt, bool nur_hand,
                 bool db, bool keine_rampe, bool ganz, Kurve kurve, int deck = 0) {
    if (n_ >= MAX_REGLER) {   // K2 Task 0.2: vorher schrieb neu() ohne Prüfung über def_ hinaus
      std::fprintf(stderr, "ReglerTabelle: mehr als %d Regler, %s verworfen\n", MAX_REGLER, pfad);
      std::abort();           // Tabelle wird einmal beim Start gebaut: lieber laut sterben als still Speicher zerstören
    }
    ReglerDef& d = def_[n_++];
    std::snprintf(d.pfad, sizeof d.pfad, "%s", pfad);
    d.kanal = static_cast<int8_t>(k);
    d.deck = static_cast<int8_t>(deck);
    d.rolle = rolle;
    d.min = mn;
    d.max = mx;
    d.vorgabe = vorgabe;
    d.schalt_samples = schalt;
    d.nur_hand = nur_hand;
    d.db = db;
    d.keine_rampe = keine_rampe;
    d.ganzzahlig = ganz;
    d.transport = rolle == Rolle::transport;
    d.kurve = kurve;
  };
  // Container core K9 / one source: the channels with a strip are the places and the busses of djk/contract/pult.json in mixer order (places,
  // then busses; pult_table.h). The players (deck/<n>/stem/*, deck/<n>/transport) are rows of their own, below.
  constexpr int kStrips = cdj::PULT_PLACES + cdj::PULT_BUSSE;
  // The table channels are the strips plus master and cue; kanal() dies at start when kanal_ is too small, this fails the build first.
  static_assert(kStrips + 2 <= MAX_KANAELE, "tripwire regler-table-channels: the regler table needs one channel per place strip and bus strip of pult.json, plus master and cue; MAX_KANAELE (controls.h) is smaller, raise it together with the state file step");
  static_assert(cdj::PULT_MIX_PLACE_FIRST == 0 && cdj::PULT_MIX_BUS_FIRST == cdj::PULT_PLACES, "pult.json mix_index: the strips are the places, then the busses");
  const char* kanaele[kStrips] = {};
  for (int c = 0; c < cdj::PULT_PLACES; ++c) kanaele[c] = cdj::PULT_CONTAINER_PFAD[c];
  for (int b = 0; b < cdj::PULT_BUSSE; ++b) kanaele[cdj::PULT_PLACES + b] = cdj::PULT_BUS_PFAD[b];
  char p[32];
  char kn[16];
  int strip_kanal[kStrips] = {};   // table channel index of each strip in the order of kanaele[] (the colour type rows at the end of the table need them)
  int strip_n = 0;
  const char* kanaele_pfad[kStrips] = {};
  {
    for (int i = 0; i < kStrips; ++i) {   // the strip arrays are sized by the loop bound, so strip_n cannot pass them
      const char* kanal_pfad = kanaele[i];
      kanaele_pfad[strip_n] = kanal_pfad;
      std::snprintf(kn, sizeof kn, "%s", kanal_pfad);
      const int k = kanal(kn);
      strip_kanal[strip_n++] = k;
      const bool bus = i >= cdj::PULT_PLACES;
      auto pf = [&](const char* rest) { std::snprintf(p, sizeof p, "%s/%s", kn, rest); return p; };
      // The fader default follows the place kind (pult.json strip_fader_default_db, the loop player's strip starts open); busses start closed.
      const float fader_default = bus ? cdj::PULT_FADER_CLOSED_DB : cdj::PULT_KIND_FADER_DEFAULT_DB[static_cast<int>(cdj::PULT_PLACE_KIND[i])];
      neu(pf("fader"), k, Rolle::fader, -200, 0, fader_default, MS(10), false, true, false, false, K_FADER);
      neu(pf("trim"), k, Rolle::trim, -24, 24, 0, MS(10), false, false, false, false, linear(-24, 24));
      neu(pf("eq/tief"), k, Rolle::eq_tief, -200, 6, 0, MS(10), false, true, false, false, K_EQ);
      neu(pf("eq/mitte"), k, Rolle::eq_mitte, -200, 6, 0, MS(10), false, true, false, false, K_EQ);
      neu(pf("eq/hoch"), k, Rolle::eq_hoch, -200, 6, 0, MS(10), false, true, false, false, K_EQ);
      neu(pf("kill/tief"), k, Rolle::kill_tief, 0, 1, 0, MS(5), false, false, true, true, K_SCHALTER);
      neu(pf("kill/mitte"), k, Rolle::kill_mitte, 0, 1, 0, MS(5), false, false, true, true, K_SCHALTER);
      neu(pf("kill/hoch"), k, Rolle::kill_hoch, 0, 1, 0, MS(5), false, false, true, true, K_SCHALTER);
      neu(pf("filter"), k, Rolle::filter, -1, 1, 0, MS(20), false, false, false, false, linear(-1, 1));
      for (int s = 1; s <= cdj::PULT_SENDS; s++) {
        char rest[16];
        std::snprintf(rest, sizeof rest, "send/%d", s);
        neu(pf(rest), k, Rolle::send, -200, 0, -200, MS(10), false, true, false, false, K_FADER);
      }
      if (!bus) neu(pf("ziel"), k, Rolle::ziel, 0, cdj::PULT_BUSSE, 0, 0, false, false, true, true, stufen(0, cdj::PULT_BUSSE));
      neu(pf("xseite"), k, Rolle::xseite, 0, 2, 1, 0, false, false, true, true, stufen(0, 2));
      neu(pf("pfl"), k, Rolle::pfl, 0, 1, 0, 0, false, false, true, true, K_SCHALTER);
      if (!bus) {   // Kompressor je Quellkanal (Plan archiv/vor-aufraeumen-2026-12-07:docs/superpowers/plans/2026-10-11-effekt-sektion.md): nach EQ/Filter, vor dem Fader; alle dürfen
        neu(pf("komp/an"), k, Rolle::komp_an, 0, 1, 0, 0, false, false, true, true, K_SCHALTER);
        neu(pf("komp/schwelle"), k, Rolle::komp_schwelle, -60, 0, -18, MS(10), false, false, false, false, linear(-60, 0));
        neu(pf("komp/ratio"), k, Rolle::komp_ratio, 1, 20, 4, MS(10), false, false, false, false, linear(1, 20));
        neu(pf("komp/attack"), k, Rolle::komp_attack, 0.1f, 100, 10, MS(10), false, false, false, false, linear(0.1f, 100));
        neu(pf("komp/release"), k, Rolle::komp_release, 10, 1000, 120, MS(10), false, false, false, false, linear(10, 1000));
        neu(pf("komp/makeup"), k, Rolle::komp_makeup, 0, 24, 0, MS(10), false, false, false, false, linear(0, 24));
        neu(pf("komp/mix"), k, Rolle::komp_mix, 0, 1, 1, MS(10), false, false, false, false, linear(0, 1));
        // Sidechain: 0 = own signal, else place + 1 (the places of pult.json in order, F9 D-V3); the key is its input
        neu(pf("komp/sc"), k, Rolle::komp_sc, 0, cdj::PULT_PLACES, 0, 0, false, false, true, true, stufen(0, cdj::PULT_PLACES));
      }
    }
  }
  // The players: the stem levels and the transport of player n. No channel (-1): a player has no strip, its place has (F1). `deck` carries the player number.
  for (int i = 1; i <= cdj::PULT_PLAYERS; i++) {
    auto pf = [&](const char* rest) { std::snprintf(p, sizeof p, "%s/%d/%s", cdj::PULT_PLAYER_PRAEFIX, i, rest); return p; };
    neu(pf("stem/drums"), -1, Rolle::stem_drums, -200, 6, 0, MS(10), false, true, false, false, K_EQ, i);
    neu(pf("stem/bass"), -1, Rolle::stem_bass, -200, 6, 0, MS(10), false, true, false, false, K_EQ, i);
    neu(pf("stem/vocals"), -1, Rolle::stem_vocals, -200, 6, 0, MS(10), false, true, false, false, K_EQ, i);
    neu(pf("stem/other"), -1, Rolle::stem_other, -200, 6, 0, MS(10), false, true, false, false, K_EQ, i);
    neu(pf("transport"), -1, Rolle::transport, 0, 0, 0, 0, true, false, true, true, K_SCHALTER, i);
  }
  const int master = kanal("master");
  const int cue = kanal("cue");
  neu("xfader", -1, Rolle::xfader, -1, 1, 0, MS(10), false, false, false, false, linear(-1, 1));
  neu("master/pegel", master, Rolle::master_pegel, -200, 0, 0, MS(10), false, true, false, false, K_FADER);
  neu("master/kleber", master, Rolle::master_kleber, 0, 1, 0, MS(10), false, false, false, false, linear(0, 1));
  neu("cue/mix", cue, Rolle::cue_mix, -1, 1, -1, MS(10), false, false, false, false, linear(-1, 1));
  neu("cue/pegel", cue, Rolle::cue_pegel, -200, 0, -12, MS(10), true, true, false, false, K_FADER);
  neu("cue/split", cue, Rolle::cue_split, 0, 1, 0, 0, false, false, true, true, K_SCHALTER);
  for (int n = 1; n <= cdj::PULT_FENCED_BEAT_UNITS; n++) {
    std::snprintf(p, sizeof p, "fx/%d/notenwert", n);
    neu(p, -1, Rolle::fx_notenwert, 1.0f / 32, 4, 0.75f, 0, false, false, true, false, linear(1.0f / 32, 4));
  }
  for (int n = 1; n <= cdj::PULT_FENCED_BEAT_UNITS; n++) {
    std::snprintf(p, sizeof p, "fx/%d/rueckkopplung", n);
    neu(p, -1, Rolle::fx_rueckkopplung, 0, 0.95f, 0.5f, MS(10), false, false, false, false, linear(0, 0.95f));
  }
  for (int n = 1; n <= cdj::PULT_SENDS; n++) {
    std::snprintf(p, sizeof p, "%s/rueckweg", cdj::PULT_SEND_PFAD[n - 1]);
    neu(p, -1, Rolle::fx_rueckweg, -200, 0, 0, MS(10), false, true, false, false, K_FADER);
  }
  neu("duck/tiefe", -1, Rolle::duck_tiefe, -24, 0, 0, MS(10), false, true, false, false, linear(-24, 0));
  neu("duck/release", -1, Rolle::duck_release, 50, 600, 200, 0, false, false, true, false, linear(50, 600));
  // Keylock Task 3 (Plan 2026-10-06-keylock-echtzeit.md, Fassung 4; Andreas 06.10.: „an jeder dj software gibts nen knopf
  // der über alles die tonhöhe gleichhält“): EIN Schalter für Decks, Loop-Boxen und Loop auf dem Deck, Vorgabe 1, kein
  // Deck-Argument (sonst keine_stems, Prüfer B1), alle Quellen; Argumentfolge wie transport.
  neu("keylock", -1, Rolle::keylock, 0, 1, 1, 0, false, false, true, true, K_SCHALTER);
  // MASTER CUE (Andreas 2026-10-10: „master braucht auch pfl“): Master in die PFL-Summe des Kopfhörers, nur Hand
  neu("master/pfl", master, Rolle::master_pfl, 0, 1, 0, 0, false, false, true, true, K_SCHALTER);
  // SOUND COLOR FX (Andreas 2026-10-11: „lass erstmal wie am xz machen“): Art und PARAMETER global wie am Pult, der
  // COLOR-Regler ist <k>/filter. Art 0 FILTER, 1 SPACE, 2 DUB ECHO, 3 SWEEP, 4 NOISE, 5 CRUSH; alle dürfen.
  neu("color/art", -1, Rolle::color_art, 0, 5, 0, 0, false, false, true, true, stufen(0, 5));
  neu("color/param", -1, Rolle::color_param, 0, 1, 0.5f, MS(10), false, false, false, false, linear(0, 1));
  // D1 K1 (Spec 2.3): Spur-Regler des Arrangements, global (Kanal −1, keine neuen Kanäle), alle dürfen. Fader −200 bis
  // +6 dB (Spec 6.16), Vorgabe 0 dB (die Gruppe regelt erz/4), Mute und Solo schalten ohne Rampe: die 10-ms-Blende macht
  // das Modul Arrangement.
  // The row helpers of one track below are called for tracks 1..SPUR_REGLER_SPUREN_ALT at the places of the old loops and for tracks
  // SPUR_REGLER_SPUREN_ALT+1..SPUR_REGLER_SPUREN in one trailing block at the end of the table (strand 1 slice 6: no index moves).
  auto spur_vier = [&](int n) {
    std::snprintf(p, sizeof p, "spur/%d/fader", n);
    neu(p, -1, Rolle::spur_fader, -200, 6, 0, MS(10), false, true, false, false, K_SPUR_FADER);
    std::snprintf(p, sizeof p, "spur/%d/pan", n);
    neu(p, -1, Rolle::spur_pan, -1, 1, 0, MS(10), false, false, false, false, linear(-1, 1));
    std::snprintf(p, sizeof p, "spur/%d/mute", n);
    neu(p, -1, Rolle::spur_mute, 0, 1, 0, 0, false, false, true, true, K_SCHALTER);
    std::snprintf(p, sizeof p, "spur/%d/solo", n);
    neu(p, -1, Rolle::spur_solo, 0, 1, 0, 0, false, false, true, true, K_SCHALTER);
  };
  auto spur_send = [&](int n, int r) {
    std::snprintf(p, sizeof p, "spur/%d/send/%d", n, r);
    neu(p, -1, Rolle::snd_spur, -200, 6, -200, MS(10), false, true, false, false, K_SPUR_FADER);
  };
  for (int n = 1; n <= SPUR_REGLER_SPUREN_ALT; n++) spur_vier(n);
  // The four controls of one group; used for groups 1..8 here and for groups 9..16 at the end of the table (nested groups task 1).
  auto gruppen_regler = [&](int n) {
    std::snprintf(p, sizeof p, "grp/%d/fader", n);
    neu(p, -1, Rolle::grp_fader, -200, 6, 0, MS(10), false, true, false, false, K_SPUR_FADER);
    std::snprintf(p, sizeof p, "grp/%d/pan", n);
    neu(p, -1, Rolle::grp_pan, -1, 1, 0, MS(10), false, false, false, false, linear(-1, 1));
    std::snprintf(p, sizeof p, "grp/%d/mute", n);
    neu(p, -1, Rolle::grp_mute, 0, 1, 0, 0, false, false, true, true, K_SCHALTER);
    std::snprintf(p, sizeof p, "grp/%d/solo", n);
    neu(p, -1, Rolle::grp_solo, 0, 1, 0, 0, false, false, true, true, K_SCHALTER);
  };
  // 1.10 Slice 1 (Spec 5.3): Gruppen-Regler und Fader des Produktions-Masters, global (Kanal −1), alle dürfen. Werte und Rampen wie
  // spur/<n>/*; die Blende von Mute und Solo macht das Modul Arrangement (arr_output.cpp). Am Ende der Tabelle: kein Index wandert.
  for (int n = 1; n <= GRP_REGLER_GRUPPEN; n++) {
    gruppen_regler(n);
  }
  neu("pm/fader", -1, Rolle::pm_fader, -200, 6, 0, MS(10), false, true, false, false, K_SPUR_FADER);
  // S5r: eight graph knobs per container (K9: the channels that take an effect graph over /k/kanal/graph; the instrument graphs of the streams have their own rows strom/<n>/bk/<k>).
  // Schaltrampe 0: die FFI glättet selbst 20 ms (K15). Gegen das echte Verhalten gepinnt in test_net_erz.cpp.
  for (int bk_c = 0; bk_c < cdj::PULT_PLACES; ++bk_c) {
    const char* bk_kanal_1 = cdj::PULT_CONTAINER_PFAD[bk_c];
    const int k = kanal_suche(bk_kanal_1);
    for (int nr = 1; nr <= 8; nr++) {
      std::snprintf(p, sizeof p, "%s/bk/%d", bk_kanal_1, nr);
      neu(p, k, Rolle::bk_regler, 0, 1, 0.5f, 0, false, false, false, false, linear(0, 1));
    }
  }
  // 1.10 Slice 3 (Spec 5.3), 204 controls, global (channel -1), everybody may. Appended after the bk block: no index moves.
  // Sends and the return fader: -200..+6 dB, curve K_SPUR_FADER, ramp 10 ms; a send defaults to -200 (off), the return fader to 0 dB.
  // ret/<r>/pan is a balance like grp/<n>/pan. ret/<r>/hall/* are normalised 0..1 (mapping to units: arr_returns.cpp), defaults hit the
  // Cypher Hall defaults (decay 2 s, size 60 ms, pre 10 ms, low decay 1.2, high cut 12 kHz, tail 0 dB). hall/an is a switch without ramp.
  // NAME TRAP: ret/<r>/hall/pre is the pre-delay of the hall, NOT a pre/post fader switch (that comes as a structure in slice 4).
  for (int r = 1; r <= RET_REGLER_RETURNS_ALT; r++) {
    for (int n = 1; n <= SPUR_REGLER_SPUREN_ALT; n++) spur_send(n, r);
    for (int n = 1; n <= GRP_REGLER_GRUPPEN; n++) {
      std::snprintf(p, sizeof p, "grp/%d/send/%d", n, r);
      neu(p, -1, Rolle::snd_grp, -200, 6, -200, MS(10), false, true, false, false, K_SPUR_FADER);
    }
    std::snprintf(p, sizeof p, "ret/%d/fader", r);
    neu(p, -1, Rolle::ret_fader, -200, 6, 0, MS(10), false, true, false, false, K_SPUR_FADER);
    std::snprintf(p, sizeof p, "ret/%d/pan", r);
    neu(p, -1, Rolle::ret_pan, -1, 1, 0, MS(10), false, false, false, false, linear(-1, 1));
    std::snprintf(p, sizeof p, "ret/%d/mute", r);
    neu(p, -1, Rolle::ret_mute, 0, 1, 0, 0, false, false, true, true, K_SCHALTER);
    std::snprintf(p, sizeof p, "ret/%d/solo", r);
    neu(p, -1, Rolle::ret_solo, 0, 1, 0, 0, false, false, true, true, K_SCHALTER);
    std::snprintf(p, sizeof p, "ret/%d/hall/an", r);
    neu(p, -1, Rolle::ret_hall_an, 0, 1, 1, 0, false, false, true, true, K_SCHALTER);
    struct HallW { const char* feld; Rolle rolle; float vorgabe; };
    const HallW hall[] = {{"pre", Rolle::ret_hall_pre, 0.04f},         {"decay", Rolle::ret_hall_decay, 0.5252f},
                          {"groesse", Rolle::ret_hall_groesse, 0.282f}, {"tief", Rolle::ret_hall_tief, 0.5658f},
                          {"highcut", Rolle::ret_hall_highcut, 0.8039f}, {"fahne", Rolle::ret_hall_fahne, 0.66667f}};
    for (const HallW& h : hall) {
      std::snprintf(p, sizeof p, "ret/%d/hall/%s", r, h.feld);
      neu(p, -1, h.rolle, 0, 1, h.vorgabe, MS(10), false, false, false, false, linear(0, 1));
    }
  }
  // S14: eight graph knobs per send return fx/3, fx/4 (effect graph of section 4.10 on send bus 3, 4). Global (channel -1) like
  // fx/<n>/rueckweg: fx/3 is a send bus, not a mixer channel. The kern maps them to the rows MIX_BK_SEND_ZEILE + 0/1 of its
  // knob matrix (core.cpp). Appended after the ret block: no index moves (897..912). Same shape as the bk_kanal_1 loop above,
  // so djk/contract/check_name_lists.py reads the loop and takes the targets from pult.json. Ramp 0: the FFI smooths 20 ms.
  for (const char* bk_send_1 : cdj::PULT_STREAM_SEND_TARGET) {
    for (int nr = 1; nr <= 8; nr++) {
      std::snprintf(p, sizeof p, "%s/bk/%d", bk_send_1, nr);
      neu(p, -1, Rolle::bk_regler, 0, 1, 0.5f, 0, false, false, false, false, linear(0, 1));
    }
  }
  // 1.15 A1b (mix tools, INTERFACES section 1.5), 345 controls, everybody may. Appended after the fx/3|4 bk block: no index moves
  // (913..1257). Dedicated loops over the one flat table tool_controls.h, never inside the per-channel loop above: erz/8 and the
  // buses must not get rows of tools they do not carry. Ramp 10 ms for continuous rows, none for switches and steps (like komp/*).
  for (const WerkzeugZeile& z : WERKZEUG_ZEILEN) {
    const Kurve kv{z.kurve, z.min, z.max, false};
    const bool ganz = z.ganz;
    const Rolle rolle = z.kanalart == WzKanalart::global ? Rolle::spektrum_kanal : Rolle::werkzeug;
    auto zeile = [&](const char* kn_wz) {
      if (kn_wz) std::snprintf(p, sizeof p, "%s/%s", kn_wz, z.suffix);
      else std::snprintf(p, sizeof p, "%s", z.suffix);
      neu(p, kn_wz ? kanal_suche(kn_wz) : -1, rolle, z.min, z.max, z.vorgabe, ganz ? 0 : MS(z.ms), false, false, ganz, ganz, kv);
    };
    if (z.kanalart == WzKanalart::global) zeile(nullptr);
    if (z.kanalart == WzKanalart::quellen || z.kanalart == WzKanalart::quellen_busse)
      for (const char* kn_wz : WERKZEUG_QUELLEN) zeile(kn_wz);
    if (z.kanalart == WzKanalart::busse || z.kanalart == WzKanalart::quellen_busse)
      for (const char* kn_wz : WERKZEUG_BUSSE) zeile(kn_wz);
  }
  // 1.10 slice 4a T1: the compressor inserts ins/komp/<1..160>/<parameter>, 1600 controls (strand 1 slice 3b), everybody may. Appended after the tool block: no
  // index moves (1258..1377). Generated from docs/interfaces/insert_module.json; the ranges equal the DJ-side komp/* rows (checked by
  // test_insert_vertrag). Curves: switch, steps or linear, as the DJ side. Global rows (channel -1): an insert belongs to a strip of the
  // arrangement, not to a mixer channel.
  for (const InsertArt& a : INSERT_ARTEN) {
    if (!a.tabelle) continue;
    for (int n = 1; n <= a.instanzen; n++) {
      for (int i = 0; i < a.zahl; i++) {
        const InsertVorlage& z = INSERT_VORLAGEN[a.erste + i];
        std::snprintf(p, sizeof p, "%s/%d/%s", a.praefix, n, z.suffix);
        float mx = z.max;
        const Kurve kv{z.kurve, z.min, mx, false};
        neu(p, -1, z.rolle, z.min, mx, z.vorgabe, z.ganz ? 0 : MS(z.rampe_ms), false, false, z.ganz, z.ganz, kv);
      }
    }
  }
  // 32-knob widening (2026-11-11): the Baukasten knobs 9..32 of the channels and send returns. Appended after the insert block so that
  // no index of the rows above moves (the rows 1..8 stay at their old index; ins/bk/<n>/k9..k32 come with the generated block above).
  // Same channel lists as the two bk loops above (pinned against net_erz.cpp in test_net_erz.cpp), same role, range, default and ramp.
  for (int bk_c9 = 0; bk_c9 < cdj::PULT_PLACES; ++bk_c9) {
    const char* bk_kanal_9 = cdj::PULT_CONTAINER_PFAD[bk_c9];
    const int k = kanal_suche(bk_kanal_9);
    for (int nr = 9; nr <= 32; nr++) {
      std::snprintf(p, sizeof p, "%s/bk/%d", bk_kanal_9, nr);
      neu(p, k, Rolle::bk_regler, 0, 1, 0.5f, 0, false, false, false, false, linear(0, 1));
    }
  }
  for (const char* bk_send_9 : cdj::PULT_STREAM_SEND_TARGET) {
    for (int nr = 9; nr <= 32; nr++) {
      std::snprintf(p, sizeof p, "%s/bk/%d", bk_send_9, nr);
      neu(p, -1, Rolle::bk_regler, 0, 1, 0.5f, 0, false, false, false, false, linear(0, 1));
    }
  }
  // 64-knob widening (2026-11-11): the rows 33..64, appended behind the rows 9..32 (same two loops, same order), so that no index above moves.
  for (int bk_c33 = 0; bk_c33 < cdj::PULT_PLACES; ++bk_c33) {
    const char* bk_kanal_33 = cdj::PULT_CONTAINER_PFAD[bk_c33];
    const int k = kanal_suche(bk_kanal_33);
    for (int nr = 33; nr <= BK_REGLER_N; nr++) {
      std::snprintf(p, sizeof p, "%s/bk/%d", bk_kanal_33, nr);
      neu(p, k, Rolle::bk_regler, 0, 1, 0.5f, 0, false, false, false, false, linear(0, 1));
    }
  }
  for (const char* bk_send_33 : cdj::PULT_STREAM_SEND_TARGET) {
    for (int nr = 33; nr <= BK_REGLER_N; nr++) {
      std::snprintf(p, sizeof p, "%s/bk/%d", bk_send_33, nr);
      neu(p, -1, Rolle::bk_regler, 0, 1, 0.5f, 0, false, false, false, false, linear(0, 1));
    }
  }
  // Nested groups, task 1 (2026-11-12): groups 9..16, 64 controls, global (channel -1), everybody may. Appended behind the 64-knob block so that no
  // index moves (the loops of grp/1..8 above sit inside the first 1258 hashed rows). Same values and ramps as grp/1..8: fader/pan/mute/solo first, then
  // the sends in the order of the ret loop (return outer, group inner).
  for (int n = GRP_REGLER_GRUPPEN + 1; n <= GRP_REGLER_GRUPPEN_ALLE; n++) {
    gruppen_regler(n);
  }
  for (int r = 1; r <= RET_REGLER_RETURNS_ALT; r++) {
    for (int n = GRP_REGLER_GRUPPEN + 1; n <= GRP_REGLER_GRUPPEN_ALLE; n++) {
      std::snprintf(p, sizeof p, "grp/%d/send/%d", n, r);
      neu(p, -1, Rolle::snd_grp, -200, 6, -200, MS(10), false, true, false, false, K_SPUR_FADER);
    }
  }
  // Live modules task 6: headphone cue per group, grp/1..16/cue. A switch like <kanal>/pfl: everybody may set it (strand 11), no ramp. Appended at the very end so that no index
  // moves (the first 1258 rows are hashed). The group signal behind its chain and in front of its fader goes to the cue bus (arr_output.cpp).
  for (int n = 1; n <= GRP_REGLER_GRUPPEN_ALLE; n++) {
    std::snprintf(p, sizeof p, "grp/%d/cue", n);
    neu(p, -1, Rolle::grp_cue, 0, 1, 0, 0, false, false, true, true, K_SCHALTER);
  }
  // Master insert graph (effect graph on the DJ master sum): 64 knobs master/bk/1..64, global (channel -1), everybody may (not nur_hand,
  // Cypher drives them like the deck knobs; ki_gestoppt applies as everywhere). Appended at the very end: no index moves.
  // The kern maps them to the row MIX_BK_MASTER_ZEILE of its knob matrix (core.cpp). Ramp 0: the FFI smooths 20 ms.
  for (int nr = 1; nr <= BK_REGLER_N; nr++) {
    std::snprintf(p, sizeof p, "master/bk/%d", nr);
    neu(p, -1, Rolle::bk_regler, 0, 1, 0.5f, 0, false, false, false, false, linear(0, 1));
  }
  // Production plan task 8: spur/<slot>/bk/<k>, slot 1..SPUR_BK_SLOTS_VORN (16; slots 17..32 follow at the very end of the table, groove machines K5), k 1..64, a transient override of a Baukasten knob (the Arrangement holds the written flag and clears it with every playback build, D11).
  // Appended at the very end, slot-major: no index moves. Everybody may write (like the other graph knobs). Not stored in the state file (core_state.cpp).
  for (int slot = 1; slot <= SPUR_BK_SLOTS_VORN; slot++)
    for (int nr = 1; nr <= SPUR_BK_KNOEPFE; nr++) {
      std::snprintf(p, sizeof p, "spur/%d/bk/%d", slot, nr);
      neu(p, -1, Rolle::spur_bk, 0, 1, 0.5f, 0, false, false, false, false, linear(0, 1));
    }
  // Loop deck K7a: spur/1..32/filter, the DJ filter of an arrangement track (-1 low-pass .. +1 high-pass, 0 neutral). Appended at the very end, after spur/16/bk/64 (the filter, eq, strom and K7 rows moved by 512 indices when the slots went 8 -> 16: states are keyed by path).
  // Everybody may write it; ramp 10 ms like the track pan (the Arrangement smooths the field per sample).
  auto spur_filter = [&](int n) {
    std::snprintf(p, sizeof p, "spur/%d/filter", n);
    neu(p, -1, Rolle::spur_filter, -1, 1, 0, MS(10), false, false, false, false, linear(-1, 1));
  };
  for (int n = 1; n <= SPUR_FILTER_N; n++) spur_filter(n);
  // Loop deck channel strip KZ1: spur/1..32/eq/{tief,mitte,hoch}, the 3-band isolator of an arrangement track (-200 dB = kill .. +6 dB, 0 neutral). Appended at the very end, after spur/32/filter, n outer, band inner: no index moves.
  // Everybody may write; flags and curve K_EQ of the mixer eq rows (db: the kill ramps through -60 dB), ramp 5 ms (one row carries knob and kill).
  auto spur_eq = [&](int n) {
    std::snprintf(p, sizeof p, "spur/%d/eq/tief", n);
    neu(p, -1, Rolle::spur_eq_tief, -200, 6, 0, MS(5), false, true, false, false, K_EQ);
    std::snprintf(p, sizeof p, "spur/%d/eq/mitte", n);
    neu(p, -1, Rolle::spur_eq_mitte, -200, 6, 0, MS(5), false, true, false, false, K_EQ);
    std::snprintf(p, sizeof p, "spur/%d/eq/hoch", n);
    neu(p, -1, Rolle::spur_eq_hoch, -200, 6, 0, MS(5), false, true, false, false, K_EQ);
  };
  for (int n = 1; n <= SPUR_EQ_N; n++) spur_eq(n);
  // Container core K2: strom/<n>/bk/<k>, the knobs of the Baukasten graph on Erzeuger stream n (1..16), k = 1..64. Appended at the very end, after
  // spur/32/eq/hoch, n outer, k inner: no index moves. Global rows, everybody may write (like the other graph knobs). The old <kanal>/bk rows stay until K9.
  for (int strom = 1; strom <= STROM_BK_STROEME; strom++)
    for (int nr = 1; nr <= BK_REGLER_N; nr++) {
      std::snprintf(p, sizeof p, "strom/%d/bk/%d", strom, nr);
      neu(p, -1, Rolle::strom_bk, 0, 1, 0.5f, 0, false, false, false, false, linear(0, 1));
    }
  // Container core K6: the returns 5..8, 59 rows each (32 track sends, 16 group sends, the 11 rows of the return strip), same values, flags and ramps as ret/1..4 above.
  // Appended at the very end, return outer: no index moves (the first 1258 rows are hashed).
  for (int r = RET_REGLER_RETURNS_ALT + 1; r <= RET_REGLER_RETURNS; r++) {
    for (int n = 1; n <= SPUR_REGLER_SPUREN_ALT; n++) spur_send(n, r);
    for (int n = 1; n <= GRP_REGLER_GRUPPEN_ALLE; n++) {
      std::snprintf(p, sizeof p, "grp/%d/send/%d", n, r);
      neu(p, -1, Rolle::snd_grp, -200, 6, -200, MS(10), false, true, false, false, K_SPUR_FADER);
    }
    std::snprintf(p, sizeof p, "ret/%d/fader", r);
    neu(p, -1, Rolle::ret_fader, -200, 6, 0, MS(10), false, true, false, false, K_SPUR_FADER);
    std::snprintf(p, sizeof p, "ret/%d/pan", r);
    neu(p, -1, Rolle::ret_pan, -1, 1, 0, MS(10), false, false, false, false, linear(-1, 1));
    std::snprintf(p, sizeof p, "ret/%d/mute", r);
    neu(p, -1, Rolle::ret_mute, 0, 1, 0, 0, false, false, true, true, K_SCHALTER);
    std::snprintf(p, sizeof p, "ret/%d/solo", r);
    neu(p, -1, Rolle::ret_solo, 0, 1, 0, 0, false, false, true, true, K_SCHALTER);
    std::snprintf(p, sizeof p, "ret/%d/hall/an", r);
    neu(p, -1, Rolle::ret_hall_an, 0, 1, 1, 0, false, false, true, true, K_SCHALTER);
    struct HallW { const char* feld; Rolle rolle; float vorgabe; };
    const HallW hall[] = {{"pre", Rolle::ret_hall_pre, 0.04f},         {"decay", Rolle::ret_hall_decay, 0.5252f},
                          {"groesse", Rolle::ret_hall_groesse, 0.282f}, {"tief", Rolle::ret_hall_tief, 0.5658f},
                          {"highcut", Rolle::ret_hall_highcut, 0.8039f}, {"fahne", Rolle::ret_hall_fahne, 0.66667f}};
    for (const HallW& h : hall) {
      std::snprintf(p, sizeof p, "ret/%d/hall/%s", r, h.feld);
      neu(p, -1, h.rolle, 0, 1, h.vorgabe, MS(10), false, false, false, false, linear(0, 1));
    }
  }
  // Container core K7: the track rows of the container features, 5 per track (pfl, trim, kill/tief, kill/mitte, kill/hoch), n outer, appended behind ret/8/*: no index moves. Same flags and ramps as the
  // container strip rows (trim 10 ms, kill 5 ms, switches without ramp), everybody may write (nur_hand false) like the other spur/* rows.
  auto spur_pfl_trim_kill = [&](int n) {
    std::snprintf(p, sizeof p, "spur/%d/pfl", n);
    neu(p, -1, Rolle::spur_pfl, 0, 1, 0, 0, false, false, true, true, K_SCHALTER);
    std::snprintf(p, sizeof p, "spur/%d/trim", n);
    neu(p, -1, Rolle::spur_trim, -24, 24, 0, MS(10), false, false, false, false, linear(-24, 24));
    const struct { const char* name; Rolle rolle; } kill[] = {{"tief", Rolle::spur_kill_tief}, {"mitte", Rolle::spur_kill_mitte}, {"hoch", Rolle::spur_kill_hoch}};
    for (const auto& k : kill) {
      std::snprintf(p, sizeof p, "spur/%d/kill/%s", n, k.name);
      neu(p, -1, k.rolle, 0, 1, 0, MS(5), false, false, true, true, K_SCHALTER);
    }
  };
  for (int n = 1; n <= SPUR_REGLER_SPUREN_ALT; n++) spur_pfl_trim_kill(n);
  // Loop lane strip K1: spur/<n>/fx/{1,2,3} (0/1 switches, no ramp), 3 per track, n outer, appended behind the K7 rows: no index moves.
  auto spur_fx = [&](int n) {
    const Rolle fx[] = {Rolle::spur_fx_1, Rolle::spur_fx_2, Rolle::spur_fx_3};
    for (int u = 0; u < 3; u++) {
      std::snprintf(p, sizeof p, "spur/%d/fx/%d", n, u + 1);
      neu(p, -1, fx[u], 0, 1, 0, 0, false, false, true, true, K_SCHALTER);
    }
  };
  for (int n = 1; n <= SPUR_REGLER_SPUREN_ALT; n++) spur_fx(n);
  // Strand 1 slice 6.1: the rows of tracks 33..128, 24 per track (4 + 8 sends + filter + 3 eq + 5 + 3 fx),
  // appended behind the last in-place row: no index moves.
  for (int n = SPUR_REGLER_SPUREN_ALT + 1; n <= SPUR_REGLER_SPUREN; n++) {
    spur_vier(n);
    for (int r = 1; r <= RET_REGLER_RETURNS_ALT; r++) spur_send(n, r);
    for (int r = RET_REGLER_RETURNS_ALT + 1; r <= RET_REGLER_RETURNS; r++) spur_send(n, r);
    spur_filter(n);
    spur_eq(n);
    spur_pfl_trim_kill(n);
    spur_fx(n);
  }
  // Strand 2 slice 2: knob rows of the effect hosts, no consumer in the core; the page server forwards /e/hand moves to the plugin.
  // Appended: no index moves. h outer, m inner. Values as the ins/bk/<n>/k<m> knobs (linear 0..1, no ramp, everybody may), default 0.
  // Not project-only: the server writes them with /k/teil to pick up the plugin's current value.
  for (int h = 1; h <= REGLER_PLUG_HOSTS; h++)
    for (int m = 1; m <= REGLER_PLUG_KNOEPFE; m++) {
      std::snprintf(p, sizeof p, "plug/%d/k%d", h, m);
      neu(p, -1, Rolle::plug_regler, 0, 1, 0, 0, false, false, false, false, linear(0, 1));
    }
  // Live stream compressor: strom/<n>/komp/<field>, n = 1..16, the same eight fields, ranges, defaults and ramps as the container rows <container>/komp/*, but global rows (channel -1)
  // and sc = 0..16 (0 own signal, else the stream whose raw buffer is the key). Appended at the very end, n outer, field inner: no index moves. Everybody may write. Not stored in the state
  // file and not restored (core_state.cpp): a restart never brings a compressor back on.
  for (int strom = 1; strom <= STROM_BK_STROEME; strom++) {
    auto sk = [&](const char* feld, Rolle rolle, float mn, float mx, float vorgabe, int32_t ramp, bool schalt, const Kurve& kurve) {
      std::snprintf(p, sizeof p, "strom/%d/komp/%s", strom, feld);
      neu(p, -1, rolle, mn, mx, vorgabe, ramp, false, false, schalt, schalt, kurve);
    };
    sk("an", Rolle::strom_komp_an, 0, 1, 0, 0, true, K_SCHALTER);
    sk("schwelle", Rolle::strom_komp_schwelle, -60, 0, -18, MS(10), false, linear(-60, 0));
    sk("ratio", Rolle::strom_komp_ratio, 1, 20, 4, MS(10), false, linear(1, 20));
    sk("attack", Rolle::strom_komp_attack, 0.1f, 100, 10, MS(10), false, linear(0.1f, 100));
    sk("release", Rolle::strom_komp_release, 10, 1000, 120, MS(10), false, linear(10, 1000));
    sk("makeup", Rolle::strom_komp_makeup, 0, 24, 0, MS(10), false, linear(0, 24));
    sk("mix", Rolle::strom_komp_mix, 0, 1, 1, MS(10), false, linear(0, 1));
    sk("sc", Rolle::strom_komp_sc, 0, 16, 0, 0, true, stufen(0, 16));
  }
  // Groove machines K4: the fill switch of each DJ place, appended at the very end: no index moves. Global rows (channel -1), a switch like ret/<r>/mute, default off, everybody may write. Not stored in the
  // state file and not restored (core_state.cpp): a restart never starts in a fill.
  for (int platz = 1; platz <= MASCHINE_PLAETZE; platz++) {
    std::snprintf(p, sizeof p, "maschine/%d/fill", platz);
    neu(p, -1, Rolle::maschine_fill, 0, 1, 0, 0, false, false, true, true, K_SCHALTER);
  }
  // Groove machines K5: spur/17..32/bk/1..64, the live override rows of the bk slots 17..32 (ARR_BK_MAX 16 -> 32). Slot-major like slots 1..16 above, appended at the very end: no index moves.
  // Same flags as slots 1..16; not stored in the state file (core_state.cpp).
  for (int slot = SPUR_BK_SLOTS_VORN + 1; slot <= SPUR_BK_SLOTS; slot++)
    for (int nr = 1; nr <= SPUR_BK_KNOEPFE; nr++) {
      std::snprintf(p, sizeof p, "spur/%d/bk/%d", slot, nr);
      neu(p, -1, Rolle::spur_bk, 0, 1, 0.5f, 0, false, false, false, false, linear(0, 1));
    }
  // Link and clock task 6: CLOCK, the MIDI clock on the JACK port `clock`. One global switch (channel -1) like keylock, default off, everybody may write, immediate. Appended at the very end:
  // no index moves. Stored in the restart state by path (core_state.cpp), so a restart with CLOCK on writes a stop and arms a new start (core_clock.cpp).
  neu("clock", -1, Rolle::clock, 0, 1, 0, 0, false, false, true, true, K_SCHALTER);
  // Colour type per channel: <k>/color/art on the four containers and the four buses, -1 = follow the global color/art (default), 0..5 = own type. A switch like color/art (no ramp, whole
  // steps), everybody may write. Appended at the very end: no index moves.
  for (int i = 0; i < strip_n; i++) {
    std::snprintf(p, sizeof p, "%s/color/art", kanaele_pfad[i]);
    neu(p, strip_kanal[i], Rolle::color_art_kanal, -1, 5, -1, 0, false, false, true, true, stufen(-1, 5));
  }
  // The same per arrangement track: spur/<n>/color/art, n = 1..128 (the strudel streams play on such tracks, erz/<n>/color/art is its alias). Global rows (channel -1), same range, default and flags. Behind the strips' rows: no index moves.
  for (int n = 1; n <= SPUR_REGLER_SPUREN; n++) {
    std::snprintf(p, sizeof p, "spur/%d/color/art", n);
    neu(p, -1, Rolle::color_art_spur, -1, 5, -1, 0, false, false, true, true, stufen(-1, 5));
  }
  // ADR 052: knob rows of the plugin instrument hosts, plugi/<s>/k<m>, s = 1..REGLER_PLUGI_HOSTS (the production hosts arr<s>), m = 1..16. Like plug/<h>/k<m>: no consumer in the core,
  // the page server forwards /e/hand moves to the plugin parameter the controller page assigns to the row. Appended at the very end: no index moves.
  for (int s = 1; s <= REGLER_PLUGI_HOSTS; s++)
    for (int m = 1; m <= REGLER_PLUG_KNOEPFE; m++) {
      std::snprintf(p, sizeof p, "plugi/%d/k%d", s, m);
      neu(p, -1, Rolle::plug_regler, 0, 1, 0, 0, false, false, false, false, linear(0, 1));
    }
  // Effect chains: per place strip (in order) and the master, slot by slot: the graph knobs bk/1..64 of the further slots <strip>.<n> (slot 1 has its rows above), then on and mix of
  // every slot; then <strip>/order. Global rows (channel -1), everybody may (ki_gestoppt applies as everywhere). Appended at the very end: no index moves.
  int order_count = 1;   // the number of permutations of the slots: the range of <strip>/order
  for (int n = 2; n <= cdj::PULT_CHAIN_SLOTS; n++) order_count *= n;
  for (int c = 0; c <= cdj::PULT_PLACES; c++) {
    const char* strip = c < cdj::PULT_PLACES ? cdj::PULT_CONTAINER_PFAD[c] : "master";
    for (int slot = 1; slot <= cdj::PULT_CHAIN_SLOTS; slot++) {
      char name[24];
      if (slot == 1) std::snprintf(name, sizeof name, "%s", strip);
      else std::snprintf(name, sizeof name, "%s%c%d", strip, cdj::PULT_CHAIN_SEPARATOR, slot);
      if (slot > 1)
        for (int nr = 1; nr <= BK_REGLER_N; nr++) {
          std::snprintf(p, sizeof p, "%s/bk/%d", name, nr);
          neu(p, -1, Rolle::bk_regler, 0, 1, 0.5f, 0, false, false, false, false, linear(0, 1));
        }
      std::snprintf(p, sizeof p, "%s/on", name);
      neu(p, -1, Rolle::chain_on, 0, 1, 1, 0, false, false, true, true, K_SCHALTER);
      std::snprintf(p, sizeof p, "%s/mix", name);
      neu(p, -1, Rolle::chain_mix, 0, 1, 1, MS(10), false, false, false, false, linear(0, 1));
    }
    std::snprintf(p, sizeof p, "%s/order", strip);
    neu(p, -1, Rolle::chain_order, 0, static_cast<float>(order_count - 1), 0, 0, false, false, true, true, stufen(0, static_cast<float>(order_count - 1)));
  }
  for (int i = 0; i < n_; i++) sortiert_[i] = static_cast<int16_t>(i);
  std::sort(sortiert_, sortiert_ + n_, [&](int16_t a, int16_t b) { return std::strcmp(def_[a].pfad, def_[b].pfad) < 0; });
}

int ReglerTabelle::suche(const char* pfad) const {
  int lo = 0, hi = n_ - 1;
  while (lo <= hi) {
    const int mitte = (lo + hi) / 2;
    const int c = std::strcmp(def_[sortiert_[mitte]].pfad, pfad);
    if (c == 0) return sortiert_[mitte];
    if (c < 0) lo = mitte + 1; else hi = mitte - 1;
  }
  return -1;
}

int ReglerTabelle::kanal_suche(const char* name) const {
  for (int k = 0; k < n_kanal_; k++) if (std::strcmp(kanal_[k], name) == 0) return k;
  return -1;
}

int ReglerTabelle::regler_von(int kanal, Rolle rolle) const {
  for (int r = 0; r < n_; r++) if (def_[r].kanal == kanal && def_[r].rolle == rolle) return r;
  return -1;
}

float ReglerTabelle::zu_x(const Kurve& k, float w) {
  float x = 0;
  switch (k.typ) {
    case KurvenTyp::fader_db: x = w <= STUMM_GRENZE ? 0.0f : std::pow(10.0f, (w - k.max) / 20.0f); break;
    case KurvenTyp::linear:
      if (k.kill_unter_min && w < k.min) x = 0.0f; else x = (w - k.min) / (k.max - k.min);
      break;
    case KurvenTyp::schalter: x = w; break;
    case KurvenTyp::stufen: x = (w - k.min) / (k.max - k.min); break;
  }
  return std::min(1.0f, std::max(0.0f, x));
}

float ReglerTabelle::aus_x(const Kurve& k, float x) {
  x = std::min(1.0f, std::max(0.0f, x));
  switch (k.typ) {
    case KurvenTyp::fader_db: return x < 0.001f ? STUMM : k.max + 20.0f * std::log10(x);   // §7.2: unter -60 dB stumm
    case KurvenTyp::linear:
      if (k.kill_unter_min && x <= 0.0f) return STUMM;
      return k.min + x * (k.max - k.min);
    case KurvenTyp::schalter: return x >= 0.5f ? 1.0f : 0.0f;
    case KurvenTyp::stufen: return k.min + std::round(x * (k.max - k.min));
  }
  return 0.0f;
}

}  // namespace cypherdj::stellwerk

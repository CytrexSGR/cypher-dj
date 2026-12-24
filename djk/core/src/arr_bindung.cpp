// The controller binding of the arrangement mixer (moved out of arr_output.cpp, Z-plan W2-G1): regler_binden() maps every row of the controller table
// to a strip field, an insert parameter, a rack macro or a Baukasten override. The insert rows are bound through the generated table src/arr_ins_bindung.inc
// (djk/contract/generate_insert.py from docs/interfaces/insert_module.json): a new pool row is a line in the contract plus its Rolle entry, no line here.
// Runs in the constructor, outside the audio callback.
#include <cstdint>
#include <cstdio>
#include <cstring>

#include "cypherdj/arr_auto_slot.h"
#include "cypherdj/arr_inserts.h"
#include "cypherdj/arrangement.h"

namespace cdj {

namespace sw = cypherdj::stellwerk;

namespace {

// "ins/<art>/<n>/<rest>" -> n (1..max) and the rest after the third slash, else 0
inline int ins_nr(const char* pfad, const char* kopf, int max, const char** rest) {
  const size_t k = std::strlen(kopf);
  if (std::strncmp(pfad, kopf, k) != 0) return 0;
  const char* p = pfad + k;
  int n = 0;
  for (int z = 0; *p >= '0' && *p <= '9' && z < 3; ++p, ++z) n = n * 10 + (*p - '0');
  if (*p != '/' || n < 1 || n > max) return 0;
  *rest = p + 1;
  return n;
}

// One insert role: its kind, path prefix and pool size, and where its parameter sits in the stage (see the head of arr_ins_bindung.inc).
struct InsBindung {
  sw::Rolle rolle;
  ArrInsArt art;
  const char* praefix;   // "ins/<art>/"
  int instanzen;         // the pool constant ARR_INS_<X>
  int fest;              // parameter index of an ungrouped row, -1 for a grouped one
  char gruppe;           // group letter of "<gruppe><m>/<name>", 0 for an ungrouped row
  int anzahl;            // group members, m = 1..anzahl (at most 9: one digit)
  int basis;             // index of the group's first row
  int schritt;           // rows per group member
  int glied;             // position of the row inside a member
};

#include "arr_ins_bindung.inc"

constexpr int INS_BINDUNGEN = static_cast<int>(sizeof INS_BINDUNG / sizeof INS_BINDUNG[0]);

// role -> row of INS_BINDUNG, -1 for a role without an insert binding; built at compile time
struct InsIndex {
  int16_t zeile[256];
};
constexpr InsIndex ins_index() {
  InsIndex x{};
  for (int16_t& z : x.zeile) z = -1;
  for (int i = 0; i < INS_BINDUNGEN; ++i) x.zeile[static_cast<uint8_t>(INS_BINDUNG[i].rolle)] = static_cast<int16_t>(i);
  return x;
}
constexpr InsIndex INS_INDEX = ins_index();
constexpr bool ins_rollen_einmal() {
  for (int i = 0; i < INS_BINDUNGEN; ++i)
    if (INS_INDEX.zeile[static_cast<uint8_t>(INS_BINDUNG[i].rolle)] != i) return false;
  return true;
}
static_assert(ins_rollen_einmal(), "every insert role has exactly one row in arr_ins_bindung.inc");
static_assert(INS_INDEX.zeile[static_cast<uint8_t>(sw::Rolle::rack_m1)] < 0, "the rack macros keep their own branch in regler_binden");

inline const InsBindung* ins_bindung(sw::Rolle r) {
  const int i = INS_INDEX.zeile[static_cast<uint8_t>(r)];
  return i < 0 ? nullptr : &INS_BINDUNG[i];
}

}  // namespace

// The global slot and parameter index (arr_inserts.h) of an insert row, or false for a row that is no insert row. Not static: test_arr_ins_bindung checks it.
bool ins_zeile(const sw::ReglerDef& d, int* slot, int* param) {
  const InsBindung* b = ins_bindung(d.rolle);
  if (b == nullptr) return false;
  const char* rest = nullptr;
  const int n = ins_nr(d.pfad, b->praefix, b->instanzen, &rest);
  if (n < 1) return false;
  *slot = ins_global(b->art, n - 1);
  if (b->fest >= 0) {
    *param = b->fest;
    return true;
  }
  // "<gruppe><m>/<name>", m = 1..anzahl
  if (rest[0] != b->gruppe || rest[1] < '1' || rest[1] > '0' + b->anzahl || rest[2] != '/') return false;
  int m = rest[1] - '1';
  *param = b->basis + m * b->schritt + b->glied;
  return true;
}

void Arrangement::regler_binden(const sw::ReglerTabelle& tab) {
  for (auto& je_spur : feld_regler_)
    for (int16_t& r : je_spur) r = -1;
  for (int r = 0; r < sw::MAX_REGLER; ++r) {
    regler_spur_[r] = -1;   // strip index (track 0..127, group 128..143, PM 144, returns 145..152), name from D1 K1
    regler_feld_[r] = -1;
    regler_ins_[r] = -1;
    regler_rack_[r] = -1;
    regler_bkz_[r] = -1;
    regler_mfill_[r] = 0;
    regler_colspur_[r] = -1;
  }
  for (int i = 0; i < ARR_SPUREN; ++i) {   // the own colour type of every track starts at the table default again: follow the global type
    col_eigen_[i] = -1.0f;
    col_eigen_vl_[i] = nullptr;
  }
  for (int p = 0; p <= PULT_MACHINE_PLACES; ++p) {   // groove machines K4: the fill switches start at their table default again
    mfill_w_[p] = 0.0f;
    mfill_vl_[p] = nullptr;
  }
  for (auto& je_slot : bk_ueber_)
    for (BkUeber& u : je_slot) u = BkUeber{};
  for (int8_t& s : bk_slot_) s = -1;
  for (auto& je_spur : spur_regler_)
    for (int16_t& x : je_spur) x = -1;
  for (int r = 0; r < tab.anzahl(); ++r) {
    const sw::ReglerDef& d = tab.def(r);
    int feld = -1, streifen = -1;
    if (d.rolle >= sw::Rolle::rack_m1 && d.rolle <= sw::Rolle::rack_m4) {   // 1.10 slice 4c: the macro rows rack/<k>/m1..m4
      const char* rest = nullptr;
      const int k = ins_nr(d.pfad, "rack/", ARR_RACKS, &rest);
      if (k >= 1) {
        const int nr = static_cast<int>(d.rolle) - static_cast<int>(sw::Rolle::rack_m1);
        regler_rack_[r] = static_cast<int16_t>((k - 1) * ARR_MAKROS + nr);
        ins_.makro_binde(k - 1, nr, d.vorgabe);
      }
      continue;
    }
    if (d.rolle == sw::Rolle::color_art_spur) {   // spur/<n>/color/art: the own colour type of a track
      const int s = sw::spur_nr(d.pfad) - 1;
      if (s >= 0 && s < ARR_SPUREN) {
        regler_colspur_[r] = static_cast<int16_t>(s);
        col_eigen_[s] = d.vorgabe;
      }
      continue;
    }
    if (d.rolle == sw::Rolle::maschine_fill) {   // groove machines K4: maschine/<platz>/fill
      int platz = 0;
      if (std::sscanf(d.pfad, "maschine/%d/fill", &platz) == 1 && platz >= 1 && platz <= PULT_MACHINE_PLACES) {
        regler_mfill_[r] = static_cast<int8_t>(platz);
        mfill_w_[platz] = d.vorgabe;
      }
      continue;
    }
    if (d.rolle == sw::Rolle::spur_bk) {   // production plan task 8: spur/<slot>/bk/<k>
      int slot = 0, knopf = 0;
      if (std::sscanf(d.pfad, "spur/%d/bk/%d", &slot, &knopf) == 2 && slot >= 1 && slot <= BK_UEBER_SLOTS && knopf >= 1 && knopf <= BK_UEBER_KNOEPFE)
        regler_bkz_[r] = static_cast<int16_t>((slot - 1) * BK_UEBER_KNOEPFE + (knopf - 1));
      continue;
    }
    if (ins_bindung(d.rolle) != nullptr) {   // the pooled insert rows (every role of src/arr_ins_bindung.inc: the kinds of insert_module.json with table rows, rack excluded)
      int slot = 0, param = 0;
      if (ins_zeile(d, &slot, &param)) {
        regler_ins_[r] = static_cast<int32_t>(slot * INS_PARAM_MAX + param);
        ins_.binde(slot, param, d.vorgabe, d.min, d.max);   // 1.12 slice 6: the range clamps a lane value
      }
      continue;
    }
    switch (d.rolle) {
      case sw::Rolle::spur_fader: case sw::Rolle::grp_fader: case sw::Rolle::pm_fader: feld = 0; break;
      case sw::Rolle::spur_pan: case sw::Rolle::grp_pan: feld = 1; break;
      case sw::Rolle::spur_mute: case sw::Rolle::grp_mute: feld = 2; break;
      case sw::Rolle::spur_solo: case sw::Rolle::grp_solo: feld = 3; break;
      case sw::Rolle::grp_cue: feld = ARR_F_CUE; break;   // live modules task 6
      case sw::Rolle::spur_filter: feld = ARR_F_FILTER; break;   // loop deck K7a
      case sw::Rolle::spur_eq_tief: feld = ARR_F_EQ0 + 0; break;   // loop deck channel strip KZ1
      case sw::Rolle::spur_eq_mitte: feld = ARR_F_EQ0 + 1; break;
      case sw::Rolle::spur_eq_hoch: feld = ARR_F_EQ0 + 2; break;
      case sw::Rolle::spur_pfl: feld = ARR_F_CUE; break;   // container core K7: the track pfl rides on the cue field (groups use it as their cue switch)
      case sw::Rolle::spur_trim: feld = ARR_F_TRIM; break;
      case sw::Rolle::spur_kill_tief: feld = ARR_F_KILL0 + 0; break;
      case sw::Rolle::spur_kill_mitte: feld = ARR_F_KILL0 + 1; break;
      case sw::Rolle::spur_kill_hoch: feld = ARR_F_KILL0 + 2; break;
      case sw::Rolle::spur_fx_1: feld = ARR_F_FX0 + 0; break;   // loop lane strip K1
      case sw::Rolle::spur_fx_2: feld = ARR_F_FX0 + 1; break;
      case sw::Rolle::spur_fx_3: feld = ARR_F_FX0 + 2; break;
      case sw::Rolle::snd_spur: case sw::Rolle::snd_grp: {
        const int ri = sw::send_nr(d.pfad) - 1;   // "…/send/<r>"
        if (ri >= 0 && ri < ARR_RETURNS) feld = arr_f_send(ri);
        break;
      }
      case sw::Rolle::ret_fader: feld = 0; break;
      case sw::Rolle::ret_pan: feld = 1; break;
      case sw::Rolle::ret_mute: feld = 2; break;
      case sw::Rolle::ret_solo: feld = 3; break;
      case sw::Rolle::ret_hall_an: feld = 4; break;
      case sw::Rolle::ret_hall_pre: feld = 5; break;
      case sw::Rolle::ret_hall_decay: feld = 6; break;
      case sw::Rolle::ret_hall_groesse: feld = 7; break;
      case sw::Rolle::ret_hall_tief: feld = 8; break;
      case sw::Rolle::ret_hall_highcut: feld = 9; break;
      case sw::Rolle::ret_hall_fahne: feld = 10; break;
      default: break;
    }
    if (feld < 0) continue;
    if (d.rolle == sw::Rolle::pm_fader) {
      streifen = ARR_PM;
    } else if (d.rolle >= sw::Rolle::ret_fader && d.rolle <= sw::Rolle::ret_hall_fahne) {
      const int ri = sw::ret_nr(d.pfad) - 1;   // "ret/<r>/…"
      if (ri >= 0 && ri < ARR_RETURNS) streifen = ARR_RET0 + ri;
    } else if (d.rolle == sw::Rolle::snd_grp) {
      const int g = sw::grp_nr(d.pfad) - 1;   // "grp/<n>/send/<r>"
      if (g >= 0 && g < ARR_GRUPPEN) streifen = ARR_SPUREN + g;
    } else if (d.rolle == sw::Rolle::grp_fader || d.rolle == sw::Rolle::grp_pan || d.rolle == sw::Rolle::grp_mute ||
               d.rolle == sw::Rolle::grp_solo || d.rolle == sw::Rolle::grp_cue) {
      const int g = sw::grp_nr(d.pfad) - 1;   // "grp/<n>/…"
      if (g >= 0 && g < ARR_GRUPPEN) streifen = ARR_SPUREN + g;
    } else {
      const int s = sw::spur_nr(d.pfad) - 1;   // "spur/<n>/…", mehrstellig (E3)
      if (s >= 0 && s < ARR_SPUREN) streifen = s;
    }
    if (streifen < 0) continue;
    regler_spur_[r] = static_cast<int16_t>(streifen);
    regler_feld_[r] = static_cast<int8_t>(feld);
    if (streifen < ARR_SPUREN && feld >= 0 && feld < ARR_FELDER) feld_regler_[streifen][feld] = static_cast<int16_t>(r);
    if (streifen < ARR_SPUREN && feld < 4 &&
        (d.rolle == sw::Rolle::spur_fader || d.rolle == sw::Rolle::spur_pan || d.rolle == sw::Rolle::spur_mute || d.rolle == sw::Rolle::spur_solo))
      spur_regler_[streifen][feld] = static_cast<int16_t>(r);   // 1.12 S3: only spur/1..128/{fader,pan,mute,solo} can be grabbed (D1)
    if (d.rolle == sw::Rolle::ret_fader && streifen >= ARR_RET0 && streifen < ARR_RET0 + ARR_RETURNS && feld == ARR_AUTO_FADER)
      spur_regler_[streifen_auto_slot(streifen)][ARR_AUTO_FADER] = static_cast<int16_t>(r);   // the hand overrides a return fader lane like a track fader lane
    if (d.rolle == sw::Rolle::ret_pan && streifen >= ARR_RET0 && streifen < ARR_RET0 + ARR_RETURNS && feld == ARR_AUTO_PAN)
      spur_regler_[streifen_auto_slot(streifen)][ARR_AUTO_PAN] = static_cast<int16_t>(r);   // and a return pan lane (8E-6)
    if (d.rolle == sw::Rolle::grp_fader && streifen >= ARR_SPUREN && streifen < ARR_PM && feld == ARR_AUTO_FADER)
      spur_regler_[streifen_auto_slot(streifen)][ARR_AUTO_FADER] = static_cast<int16_t>(r);   // and a group fader lane (slot ARR_AUTO_GRP0 + g)
    w_[streifen][feld].w = d.vorgabe;
  }
  for (float& g : ms_gain_) g = 1.0f;
  for (float& w : ziel_w_) w = 1.0f;
  for (float& w : gziel_w_) w = 1.0f;
  hall_sofort();   // the Halls start on the default controls (constructor, outside the callback)
}

}  // namespace cdj

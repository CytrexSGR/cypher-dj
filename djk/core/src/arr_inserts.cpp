// 1.10 slice 4a T2 / 4b T12 (arr-fx: and utility, arr-bk: and Baukasten effect graphs): pooled compressor, EQ, saturator, limiter, utility and Baukasten inserts of the arrangement strips (see arr_inserts.h for the life of a stage).
#include "cypherdj/arr_inserts.h"

#include "cypherdj/arr_arbeit.h"
#include "cypherdj/arr_pdc.h"
#include "cypherdj/pult_table.h"
#include "cypherdj/cypher_bk_ffi.h"

#include <cypherdj/dsp/denormal.h>

#include <algorithm>
#include <cmath>
#include <cstring>

namespace cdj {

ArrInserts::ArrInserts() : arbeit0_(std::make_unique<ArrArbeit>()) {
  for (int s = 0; s < ARR_INS_KOMP; ++s) komp_[s] = std::make_unique<Komp>();   // throws if the Rust side cannot build one
  for (int s = 0; s < ARR_INS_EQ; ++s) eq_[s] = std::make_unique<EqNativ>();
  for (int s = 0; s < ARR_INS_SAETT; ++s) saett_[s] = std::make_unique<SaettNativ>();
  for (int s = 0; s < ARR_INS_LIM; ++s) lim_[s] = std::make_unique<cypherdj::dsp::KanalLimiter>(INS_LIM_FS, ins_lim_einstellung());
  for (int s = 0; s < ARR_INS_UTIL; ++s) util_[s] = std::make_unique<cypherdj::dsp::Utility>(INS_LIM_FS);
  for (int s = 0; s < ARR_INS_GATE; ++s) gate_[s] = std::make_unique<cypherdj::dsp::Gate>(INS_LIM_FS);   // strand 1 slice 4
  for (int s = 0; s < ARR_INS_MB; ++s)
    for (auto& o : mb_[s]) o = std::make_unique<cypherdj::dsp::MultibandKompressor>(INS_LIM_FS);
  for (int s = 0; s < ARR_INS_TRANS; ++s) trans_[s] = std::make_unique<cypherdj::dsp::Transient>(INS_LIM_FS);   // strand 5 slice 3
  for (int s = 0; s < ARR_INS_BILD; ++s) bild_[s] = std::make_unique<cypherdj::dsp::Imager>(INS_LIM_FS);
  for (int& b : besitzer_) b = -1;
  lin_ = std::make_unique<ArrLinPool>();   // strand 13 slice 5: builds the engines and starts the design thread (allocates, outside the callback)
  for (int& m : lin_motor_) m = -1;
  for (int& e : lin_eigner_) e = -1;
  for (int s = 0; s < INS_G_HOST0; ++s) {   // the native kinds; a host slot takes the latency of its stage at the swap (tausche)
    lat_[s] = ins_latenz(ins_art(s));
    if (lat_[s] < 0 || lat_[s] > INS_LAT_MAX) throw std::runtime_error("insert stage latency exceeds the dry ring");
  }
  schl_l_.assign(static_cast<size_t>(ARR_SPUREN) * INS_BLOCK, 0.0f);
  schl_r_.assign(static_cast<size_t>(ARR_SPUREN) * INS_BLOCK, 0.0f);
  key_l_.assign(static_cast<size_t>(ARR_INS_SCHL) * INS_BLOCK, 0.0f);   // slice 5 U1: one key buffer per komp slot (strand 2 task 3.3: and per host slot; strand 5 slice 4: and per eq slot)
  key_r_.assign(static_cast<size_t>(ARR_INS_SCHL) * INS_BLOCK, 0.0f);
  ring_l_.assign(static_cast<size_t>(ARR_INS_SCHL) * ARR_SCHL_VERZ_MAX, 0.0f);   // slice 5 U2b: the key delay rings and the delayed key
  ring_r_.assign(static_cast<size_t>(ARR_INS_SCHL) * ARR_SCHL_VERZ_MAX, 0.0f);
  verz_l_.assign(static_cast<size_t>(ARR_INS_SCHL) * INS_BLOCK, 0.0f);
  verz_r_.assign(static_cast<size_t>(ARR_INS_SCHL) * INS_BLOCK, 0.0f);
}
ArrInserts::~ArrInserts() = default;

void ArrInserts::binde(int slot, int param, float vorgabe, float mn, float mx) {
  if (slot >= 0 && slot < ARR_INS_ALLE && param >= 0 && param < n_param(slot)) {
    p_[slot][param].w = vorgabe;
    mn_[slot][param] = mn;
    mx_[slot][param] = mx;
  }
}

// ---- lanes (1.12 slice 6): one value per block from Arrangement::auto_kette(), before makros_planen()
void ArrInserts::lane_stufe(int strip, const ArrKette& k, int stufe, int param, float v) {
  if (stufe < 0 || stufe >= k.n || stufe >= ARR_KETTE) return;
  const int g = ins_global(k.st[stufe].art, k.st[stufe].slot);
  if (g < 0 || besitzer_[g] != strip || param < 1 || param >= n_param(g) || (ins_hat_sc_zeile(ins_schl_index(g)) && param == ins_sc_param(g)) || (g < ARR_INS_KOMP && param >= INS_KOMP_GLUE)) return;   // not the stage switch, not the key row of a komp, eq or mb stage, not the komp switches glue and auto
  if (!std::isfinite(v)) return;   // a lane never hands NaN to a module (the loader checks the points; this guards a hand-built snapshot)
  if (mn_[g][param] < mx_[g][param]) v = v < mn_[g][param] ? mn_[g][param] : (v > mx_[g][param] ? mx_[g][param] : v);
  lane_w_[g][param] = v;
  lane_[g][param] = true;
  lane_aktiv_ = true;
}
void ArrInserts::lane_makro(int rack, int nr, float v) {
  if (rack < 0 || rack >= ARR_RACKS || nr < 0 || nr >= ARR_MAKROS || !std::isfinite(v)) return;
  lane_mkw_[rack][nr] = v > 0.0f ? (v < 1.0f ? v : 1.0f) : 0.0f;
  lane_mk_[rack][nr] = true;
  lane_aktiv_ = true;
}
// ---- strand 6 task 4.1: the modulator offsets, one value per block from Arrangement::mod_ketten() (after auto_kette, before makros_planen)
void ArrInserts::mod_stufe(int strip, const ArrKette& k, int stufe, int param, float anteil) {
  if (stufe < 0 || stufe >= k.n || stufe >= ARR_KETTE) return;
  const int g = ins_global(k.st[stufe].art, k.st[stufe].slot);
  if (g < 0 || besitzer_[g] != strip || param < 1 || param >= n_param(g) || (g < ARR_INS_KOMP && param >= INS_KOMP_SC)) return;   // not the stage switch, not the compressor key, not the komp switches glue and auto
  if (!std::isfinite(anteil)) return;
  if (!mod_[g][param]) {   // the first offset on this parameter in this block
    if (mod_n_ >= MOD_LISTE) return;
    mod_liste_[mod_n_++] = static_cast<uint16_t>(g * INS_PARAM_MAX + param);
    mod_w_[g][param] = 0.0f;
    mod_[g][param] = true;
  }
  mod_w_[g][param] += anteil * (mx_[g][param] - mn_[g][param]);   // a row of unknown range (0, 0) takes no offset
  mod_aktiv_ = true;
}
void ArrInserts::mod_makro(int rack, int nr, float delta) {
  if (rack < 0 || rack >= ARR_RACKS || nr < 0 || nr >= ARR_MAKROS || !std::isfinite(delta)) return;
  mod_mkw_[rack][nr] += delta;
  mod_aktiv_ = true;
}
void ArrInserts::setze_sofort(int slot, int param, float w) {
  if (slot < 0 || slot >= ARR_INS_ALLE || param < 0 || param >= n_param(slot)) return;
  p_[slot][param].w = w;
  p_[slot][param].vl = nullptr;
}
void ArrInserts::verlauf(int slot, int param, const float* werte) {
  if (slot < 0 || slot >= ARR_INS_ALLE || param < 0 || param >= n_param(slot) || !werte) return;
  p_[slot][param].vl = werte;
  vl_maske_.setze(slot);
}
void ArrInserts::nachfuehren(int m) {
  for (int k = 0; k < ARR_RACKS; ++k)
    for (int n = 0; n < ARR_MAKROS; ++n) {
      Wert& w = mk_[k][n];
      if (w.vl) {
        w.w = w.vl[m - 1];
        w.vl = nullptr;
      }
    }
  // only the slots verlauf() gave a course since the last call (every other entry has vl == nullptr and would be left as it is): a few slots instead of about 11 600 entries
  vl_maske_.je_bit([&](int s) {
    for (int k = 0; k < n_param(s); ++k) {
      Wert& w = p_[s][k];
      if (w.vl) {
        w.w = w.vl[m - 1];
        w.vl = nullptr;
      }
    }
  });
  vl_maske_.leeren();
}

// ---- rack macros (slice 4c T15, spec D13)
void ArrInserts::makro_binde(int rack, int nr, float vorgabe) {
  if (rack >= 0 && rack < ARR_RACKS && nr >= 0 && nr < ARR_MAKROS) mk_[rack][nr].w = vorgabe;
}
void ArrInserts::makro_sofort(int rack, int nr, float w) {
  if (rack < 0 || rack >= ARR_RACKS || nr < 0 || nr >= ARR_MAKROS) return;
  mk_[rack][nr].w = w;
  mk_[rack][nr].vl = nullptr;
}
void ArrInserts::makro_verlauf(int rack, int nr, const float* werte) {
  if (rack < 0 || rack >= ARR_RACKS || nr < 0 || nr >= ARR_MAKROS || !werte) return;
  mk_[rack][nr].vl = werte;
}

float ArrInserts::makro_wert(int rack, int nr, int m) const noexcept {
  if (rack < 0 || rack >= ARR_RACKS || nr < 0 || nr >= ARR_MAKROS || m < 1) return 0.0f;
  const Wert& w = mk_[rack][nr];
  float mv = lane_mk_[rack][nr] ? lane_mkw_[rack][nr] : (w.vl ? w.vl[m - 1] : w.w);   // 1.12 slice 6: a lane drives the macro in this block (already clamped)
  if (mod_aktiv_) mv += mod_mkw_[rack][nr];   // strand 6 task 4.1: the modulator delta after lane or row (D3)
  return mv > 0.0f ? (mv < 1.0f ? mv : 1.0f) : 0.0f;   // a NaN reads as 0, as in makros_planen()
}

// Once per block, before any parameter is read: every mapping of every strip with a rack turns its macro (the value at the end of the block, like every parameter) into
// `von + m * (bis - von)` for the parameter of the stage. A strip without a rack costs nothing; entries of the block before are cleared once when nothing maps any more.
void ArrInserts::makros_planen(const ArrKette* ketten, const ArrRack* racks, int m) {
  if (ueber_aktiv_) {   // error case (mutation): the entries of a rack that has gone stay
    std::memset(ueber_, 0, sizeof ueber_);
    ueber_aktiv_ = false;
  }
  if (!ketten || !racks) return;
  for (int st = 0; st < ARR_KETTEN; ++st) {
    const ArrRack& r = racks[st];
    if (r.slot < 0 || r.slot >= ARR_RACKS || r.n == 0) continue;
    const ArrKette& k = ketten[st];
    for (int i = 0; i < r.n && i < ARR_MAKRO_ZIELE; ++i) {
      const ArrMakroZiel& z = r.z[i];
      if (z.makro >= ARR_MAKROS || z.stufe >= k.n || z.stufe >= ARR_KETTE) continue;
      const int g = ins_global(k.st[z.stufe].art, k.st[z.stufe].slot);
      if (g < 0 || besitzer_[g] != st || z.param >= n_param(g)) continue;
      const Wert& w = mk_[r.slot][z.makro];
      float mv = lane_mk_[r.slot][z.makro] ? lane_mkw_[r.slot][z.makro] : (w.vl ? w.vl[m - 1] : w.w);   // 1.12 slice 6: a lane on the macro replaces the macro row
      if (mod_aktiv_) mv += mod_mkw_[r.slot][z.makro];   // strand 6 task 4.1: the modulator delta after lane or row, clamped below (D3)
      mv = mv > 0.0f ? (mv < 1.0f ? mv : 1.0f) : 0.0f;   // a NaN reads as 0
      ueber_w_[g][z.param] = z.von + mv * (z.bis - z.von);
      ueber_[g][z.param] = true;
      ueber_aktiv_ = true;
    }
  }
}

// a key the stage can listen to (the loader has checked the table; a snapshot built by hand with something else simply has no structural key)
// T9: the larger of the running peak p and the peak of max(|l|, |r|) over m samples; a non-finite sample is ignored (the NaN guard of stufe() handles it afterwards)
static float spitze_stereo(float p, const float* l, const float* r, int m) {
  for (int t = 0; t < m; ++t) {
    const float a = std::fabs(l[t]), b = std::fabs(r[t]);
    const float v = a > b ? a : b;
    if (v > p && v < 1e9f) p = v;
  }
  return p;
}

static bool struktureller_schluessel(const ArrSchluessel& k) {
  switch (k.quelle) {
    case ARR_SCHL_SPUR: return k.punkt == ARR_SCHL_POST && k.nr >= 1 && k.nr <= ARR_SPUREN;
    case ARR_SCHL_GRP: return k.nr >= 1 && k.nr <= ARR_GRUPPEN;
    case ARR_SCHL_RET: return k.nr >= 1 && k.nr <= ARR_RETURNS;
    case ARR_SCHL_DECK: return is_place(k.nr);   // K4: the places of pult.json container (file name deck/1..4)
    case ARR_SCHL_ERZ: return is_stream(k.nr);   // the streams 1..strom_n
    default: return false;
  }
}

void ArrInserts::schluessel_planen(int m) {
  path_ran_ = true;   // AM-2: called once per block that mixes; a stage that enters from now on crosses over from the running path
  schl_maske_.leeren();
  strukt_n_ = 0;
  for (int k = 0; k < ARR_INS_SCHL; ++k) {   // strand 2 task 3.3: the komp slots, (strand 5 slice 4) the eq slots, then the host slots, (strand 13 slice 4) then the mb slots (key index k)
    const int s = ins_schl_slot(k);
    sc_[k] = 0;
    strukt_[k] = false;
    if (besitzer_[s] < 0) continue;
    if (struktureller_schluessel(skey_[k])) {
      strukt_[k] = true;   // a structural key wins over the row sc (plan E8: a stage carries at most one of the two; the server keeps the row at 0)
      ++strukt_n_;
      std::memset(&key_l_[static_cast<size_t>(k) * INS_BLOCK], 0, sizeof(float) * static_cast<size_t>(m));
      std::memset(&key_r_[static_cast<size_t>(k) * INS_BLOCK], 0, sizeof(float) * static_cast<size_t>(m));
      continue;
    }
    if (!ins_hat_sc_zeile(k)) continue;   // the row key (sc) is komp, eq (strand 5 slice 4) and mb (strand 13 slice 4), not host
    const long n = std::lround(eff(s, ins_sc_param(s), m));
    if (n >= 1 && n <= ARR_SPUREN) {
      sc_[k] = static_cast<int>(n);
      schl_maske_.setze(static_cast<int>(n - 1));
    }
  }
}
void ArrInserts::schluessel_sichern(int spur, const float* l, const float* r, int m) {
  if (spur < 0 || spur >= ARR_SPUREN || m > INS_BLOCK) return;
  std::memcpy(&schl_l_[static_cast<size_t>(spur) * INS_BLOCK], l, sizeof(float) * static_cast<size_t>(m));
  std::memcpy(&schl_r_[static_cast<size_t>(spur) * INS_BLOCK], r, sizeof(float) * static_cast<size_t>(m));
  // A non-finite key sample would poison the detector high-pass state (schp > 0) for good; the stage output guard does not see it.
  // The key is silenced at those samples and the block is counted like a NaN block of a stage output.
  bool unrein = false;
  float* kl = &schl_l_[static_cast<size_t>(spur) * INS_BLOCK];
  float* kr = &schl_r_[static_cast<size_t>(spur) * INS_BLOCK];
  for (int t = 0; t < m; ++t) {
    if (!std::isfinite(kl[t])) { kl[t] = 0.0f; unrein = true; }
    if (!std::isfinite(kr[t])) { kr[t] = 0.0f; unrein = true; }
  }
  if (unrein) ++nan_;
}

int ArrInserts::ziele(uint8_t quelle, uint8_t punkt, int nr, float** l, float** r) {
  int n = 0;
  if (strukt_n_ == 0) return 0;
  for (int s = 0; s < ARR_INS_SCHL; ++s)   // s: key index
    if (strukt_[s] && skey_[s].quelle == quelle && skey_[s].punkt == punkt && skey_[s].nr == nr) {
      l[n] = &key_l_[static_cast<size_t>(s) * INS_BLOCK];
      r[n] = &key_r_[static_cast<size_t>(s) * INS_BLOCK];
      ++n;
    }
  return n;
}
void ArrInserts::fertig(uint8_t quelle, uint8_t punkt, int nr, int m) {
  if (strukt_n_ == 0) return;
  bool unrein = false;
  for (int s = 0; s < ARR_INS_SCHL; ++s) {   // s: key index
    if (!strukt_[s] || skey_[s].quelle != quelle || skey_[s].punkt != punkt || skey_[s].nr != nr) continue;
    float* kl = &key_l_[static_cast<size_t>(s) * INS_BLOCK];
    float* kr = &key_r_[static_cast<size_t>(s) * INS_BLOCK];
    for (int t = 0; t < m; ++t) {   // a non-finite key sample would poison the detector for good (see schluessel_sichern)
      if (!std::isfinite(kl[t])) { kl[t] = 0.0f; unrein = true; }
      if (!std::isfinite(kr[t])) { kr[t] = 0.0f; unrein = true; }
    }
  }
  if (unrein) ++nan_;
}
void ArrInserts::kopiere(uint8_t quelle, uint8_t punkt, int nr, const float* l, const float* r, int m) {
  float* zl[ARR_INS_SCHL];
  float* zr[ARR_INS_SCHL];
  const int n = ziele(quelle, punkt, nr, zl, zr);
  if (n == 0) return;
  for (int q = 0; q < n; ++q) {
    std::memcpy(zl[q], l, sizeof(float) * static_cast<size_t>(m));
    std::memcpy(zr[q], r, sizeof(float) * static_cast<size_t>(m));
  }
  fertig(quelle, punkt, nr, m);
}

void ArrInserts::ring_leere(int s) {   // s: global slot
  const int k = ins_schl_index(s);
  if (k < 0 || !ring_voll_[k]) return;
  std::memset(&ring_l_[static_cast<size_t>(k) * ARR_SCHL_VERZ_MAX], 0, sizeof(float) * ARR_SCHL_VERZ_MAX);
  std::memset(&ring_r_[static_cast<size_t>(k) * ARR_SCHL_VERZ_MAX], 0, sizeof(float) * ARR_SCHL_VERZ_MAX);
  ring_p_[k] = 0;
  ring_voll_[k] = false;
}

void ArrInserts::schluessel_ausrichten(int k, int verz, const float* kl, const float* kr, int m, const float** l, const float** r) {
  *l = kl;
  *r = kr;
  if (verz <= 0) return;
  // slice 5 U2b (E9): the key is earlier than the stage input; it goes through the ring of the slot and comes out `verz` samples later
  const size_t ro = static_cast<size_t>(k) * ARR_SCHL_VERZ_MAX;
  float* rl = &ring_l_[ro];
  float* rr = &ring_r_[ro];
  float* dl = &verz_l_[static_cast<size_t>(k) * INS_BLOCK];
  float* dr = &verz_r_[static_cast<size_t>(k) * INS_BLOCK];
  constexpr int MASKE = ARR_SCHL_VERZ_MAX - 1;
  int p = ring_p_[k];
  for (int t = 0; t < m; ++t) {
    rl[p] = kl[t];
    rr[p] = kr[t];
    const int q = (p - verz) & MASKE;
    dl[t] = rl[q];
    dr[t] = rr[q];
    p = (p + 1) & MASKE;
  }
  ring_p_[k] = p;
  ring_voll_[k] = true;
  *l = dl;
  *r = dr;
}

void ArrInserts::leere(int s) {
  ring_leere(s);   // slice 5 U2b: a cleared stage starts with a clean key history
  if (s < ARR_INS_KOMP) komp_[s]->leeren();
  else if (s < INS_G_SAETT0) {
    eq_[s - ARR_INS_KOMP]->leeren();
    if (const int mo = lin_motor_[s - INS_G_EQ0]; mo >= 0) lin_->leeren(mo);   // strand 13 slice 5: a linear stage clears its engine (kernels kept)
  }
  else if (s < INS_G_LIM0) saett_[s - INS_G_SAETT0]->leeren();
  else if (s < INS_G_UTIL0) lim_[s - INS_G_LIM0]->leeren();
  else if (s < INS_G_BK0) util_[s - INS_G_UTIL0]->leeren();
  else if (s < INS_G_GATE0) {   // arr-bk slice 3: the instance starts from the beginning (phases, envelopes, delay lines); the knobs stay
    BkSlot& b = bk_[s - INS_G_BK0];
    if (b.h) cypher_bk_zuruecksetzen(b.h);
    b.schlaf = b.grenze > 0;   // a reset device answers zeros until sound comes in: a stage that may sleep sleeps at once
    b.stille = b.schlaf ? b.halte : 0;
    b.geschlafen = 0;          // the device is back at its start: time runs from here
  } else if (s < INS_G_MB0) {   // strand 1 slice 4: detector empty, the settings stay; the next block it runs starts OPEN (rechne), as the mixer's gate does
    gate_[s - INS_G_GATE0]->leeren();
    gate_lief_[s - INS_G_GATE0] = false;
  } else if (s < INS_G_TRANS0) mb_leere(s - INS_G_MB0);
  else if (s < INS_G_BILD0) trans_[s - INS_G_TRANS0]->leeren();   // strand 5 slice 3: envelopes and gain empty, the settings stay
  else if (s < INS_G_HOST0) bild_[s - INS_G_BILD0]->leeren();     // filters empty, ramps and crossfade at their ends, the settings stay
  else host_.leere(s - INS_G_HOST0 + 1);
  gr_[s] = 0.0f;
  lief_[s] = false;
}

// strand 1 slice 4: both objects of a multiband slot start empty (filters, detectors; the settings stay), a running crossover change is dropped, and the next block the slot runs gives the
// newest crossovers to the active object at once (mb_lief_ = false; the stage's own lief_ may be set again by the NaN guard right after this reset).
void ArrInserts::mb_leere(int i) {
  mb_[i][0]->leeren();
  mb_[i][1]->leeren();
  for (float& g : gr_band_[i]) g = 0.0f;   // strand 13 slice 4
  mb_lief_[i] = false;
  mb_gb_an_[i] = false;
  mb_gpos_[i] = 0;
  mb_gwarm_[i] = 0;
}

// The dry ring of a stage with latency holds the last lat_ input samples. Every block the stage is asked for pushes its input; the output of a bypassed stage, a
// stage that is fully off and a tail is this delayed signal, so the path keeps its length (D10).
void ArrInserts::trocken_speise(int s, const float* l, const float* r, int m, float* aus_l, float* aus_r) {
  const int n = lat_[s];
  float* rl = tl_[s];
  float* rr = tr_[s];
  if (const int mo = s >= INS_G_EQ0 && s < INS_G_SAETT0 ? lin_motor_[s - INS_G_EQ0] : -1; mo >= 0) {   // strand 13 slice 5: a linear stage has the ring of its engine (n = EQ_LIN_LATENZ = ARR_LIN_RING)
    rl = lin_->ring_l(mo);
    rr = lin_->ring_r(mo);
  }
  int p = tp_[s];
  for (int t = 0; t < m; ++t) {
    const float xl = l[t], xr = r[t];
    if (aus_l) {
      aus_l[t] = rl[p];
      aus_r[t] = rr[p];
    }
    rl[p] = xl;
    rr[p] = xr;
    if (++p == n) p = 0;
  }
  tp_[s] = p;
}
void ArrInserts::trocken_leere(int s) {
  if (s >= INS_G_HOST0) {   // plan 1.11: the dry ring of a host stage is the host module's
    host_.trocken_leere(s - INS_G_HOST0 + 1, lat_[s]);
    return;
  }
  if (const int mo = s >= INS_G_EQ0 && s < INS_G_SAETT0 ? lin_motor_[s - INS_G_EQ0] : -1; mo >= 0) lin_->ring_leere(mo);   // strand 13 slice 5
  std::memset(tl_[s], 0, sizeof tl_[s]);
  std::memset(tr_[s], 0, sizeof tr_[s]);
  tp_[s] = 0;
}

// strand 13 slice 5: the engines of the linear EQ stages (serial, in tausche and ruhe). A free engine, or -1.
int ArrInserts::lin_holen() {
  for (int i = 0; i < ARR_LIN_MOTOREN; ++i)
    if (lin_eigner_[i] < 0) return i;
  return -1;
}
// eq slot e (0-based) gives its engine back; as a normal EQ it has the latency of the module again (its own dry ring is the old one, cleared when the slot gets a new owner or the stage switches mode)
void ArrInserts::lin_freigeben(int e) {
  if (lin_motor_[e] < 0) return;
  lin_eigner_[lin_motor_[e]] = -1;
  lin_motor_[e] = -1;
  lat_[INS_G_EQ0 + e] = ins_latenz(ArrInsArt::eq);
}

// AM-2: see arr_inserts.h (at_). A stage that leaves, and a tail that still runs, goes right before the first stage that followed it and stays on its strip; without one, behind the chain.
// Tails that land in front of the same stage keep their order (the fraction grows with the old position).
void ArrInserts::place(const ArrKette* ketten, const int* anspruch) {
  for (int s = 0; s < ARR_INS_ALLE; ++s) {
    const int c = besitzer_[s];
    if (c < 0 || anspruch[s] >= 0) continue;   // nothing there, or the slot stays or is cut: no tail
    int j = 0;
    for (; ketten && j < ketten[c].n && j < ARR_KETTE; ++j) {
      const int g = ins_global(ketten[c].st[j].art, ketten[c].st[j].slot);
      if (g >= 0 && anspruch[g] == c && besitzer_[g] == c && in_kette_[g] && at_[g] > at_[s]) break;
    }
    at_[s] = static_cast<float>(j - 1) + (at_[s] + 2.0f) / static_cast<float>(ARR_KETTE + 3);
  }
  for (int c = 0; ketten && c < ARR_KETTEN; ++c)
    for (int j = 0; j < ketten[c].n && j < ARR_KETTE; ++j)
      if (const int g = ins_global(ketten[c].st[j].art, ketten[c].st[j].slot); g >= 0 && anspruch[g] == c) at_[g] = static_cast<float>(j);
}

void ArrInserts::tausche(const ArrKette* ketten) {
  ruhig_ = false;   // the swap gives owners, keys and latencies: the next quiet block resets again
  int anspruch[ARR_INS_ALLE];
  ArrSchluessel neu_key[ARR_INS_SCHL];   // by key index
  int neu_vs[ARR_INS_SCHL] = {}, neu_vz[ARR_INS_SCHL] = {}, neu_sp[ARR_INS_SCHL] = {};
  int neu_lat[ARR_INS_ALLE] = {};   // plan 1.11: the latency of the host stages of the new snapshot (arr-bk: and of the Baukasten stages)
  CypherBk* neu_bk[ARR_INS_BK] = {};   // arr-bk slice 3: the instance of each Baukasten stage of the new snapshot
  uint64_t neu_bk_gen[ARR_INS_BK] = {};
  bool neu_stat[ARR_INS_EQ] = {};
  bool neu_lin[ARR_INS_EQ] = {};   // strand 13 slice 5: the eq stages of the new snapshot that are linear-phase
  for (int& a : anspruch) a = -1;
  if (ketten)
    for (int st = 0; st < ARR_KETTEN; ++st)
      for (int j = 0; j < ketten[st].n && j < ARR_KETTE; ++j) {
        const ArrStufe& x = ketten[st].st[j];
        const int g = ins_global(x.art, x.slot);
        if (g >= 0) anspruch[g] = st;
        if (g >= INS_G_EQ0 && g < INS_G_SAETT0) {
          neu_lin[g - INS_G_EQ0] = x.linear;
          neu_stat[g - INS_G_EQ0] = x.statisch;
        }
        if (g >= INS_G_HOST0) neu_lat[g] = x.latenz;
        if (g >= INS_G_BK0 && g < INS_G_GATE0) {
          neu_lat[g] = x.latenz;
          neu_bk[g - INS_G_BK0] = x.bk;
          neu_bk_gen[g - INS_G_BK0] = x.bk_gen;
        }
        if (const int k = ins_schl_index(g); k >= 0) {   // strand 2 task 3.3: komp and host stages carry a structural key
          neu_key[k] = x.key;
          neu_vs[k] = x.schl_verz;
          neu_vz[k] = x.schl_verz_zeile;
          neu_sp[k] = x.schl_spaet;
        }
      }
  // plan 1.11 (fix round 3): ONE host process serves one strip at a time. A host slot whose owner strip is another one in the new snapshot, while the slot is still active or in its tail, is a removal
  // only: the old owner leaves with its normal exit tail, the new owner's stage is not taken over (it stays out, the strip plays its undelayed input) until a later load claims the slot again after the
  // tail has ended. A move must therefore be a removal in one load and an entry in a later load at least latenz + HOST_BLENDE samples apart (contract rule for the server, T7; INTERFACES 4.11).
  for (int s = INS_G_HOST0; s < ARR_INS_ALLE; ++s)
    if (anspruch[s] >= 0 && besitzer_[s] >= 0 && besitzer_[s] != anspruch[s]) anspruch[s] = -1;
  // strand 13 slice 5: the engines of the linear EQ stages. A stage that stays linear keeps its engine (and its state). A stage that is no longer linear gives it back at once and starts as a
  // normal EQ (state cleared, the first block gives it its rows). A stage that becomes linear takes a free engine, else the engine of a tail that has left the chain (the tail is cut); the loader
  // refuses more than ARR_LIN_MOTOREN linear stages, so a stage that finds none is a project this class was not given: it stays out like a host stage that cannot move.
  for (int e = 0; e < ARR_INS_EQ; ++e)
    if (anspruch[INS_G_EQ0 + e] >= 0 && stat_[e] != neu_stat[e]) {   // a changed static flag re-applies all rows (the dynamic bands are forced off or given back)
      stat_[e] = neu_stat[e];
      gesetzt_[INS_G_EQ0 + e] = false;
    }
  for (int e = 0; e < ARR_INS_EQ; ++e) {
    const int s = INS_G_EQ0 + e;
    if (anspruch[s] >= 0 && !neu_lin[e] && lin_motor_[e] >= 0) {
      leere(s);
      lin_freigeben(e);
      trocken_leere(s);
      gesetzt_[s] = false;
    }
  }
  for (int e = 0; e < ARR_INS_EQ; ++e) {
    const int s = INS_G_EQ0 + e;
    if (anspruch[s] < 0 || !neu_lin[e] || lin_motor_[e] >= 0) continue;
    int mo = lin_holen();
    for (int v = 0; mo < 0 && v < ARR_INS_EQ; ++v) {
      if (lin_motor_[v] < 0 || (anspruch[INS_G_EQ0 + v] >= 0 && neu_lin[v])) continue;   // not an engine of a stage that is out of the new chain
      pos_[INS_G_EQ0 + v] = 0;   // the tail is cut: the main loop below frees the slot
      lat_pos_[INS_G_EQ0 + v] = 0;
      leere(INS_G_EQ0 + v);
      lin_freigeben(v);
      mo = lin_holen();
    }
    if (mo < 0) {
      anspruch[s] = -1;
      continue;
    }
    lin_motor_[e] = mo;
    lin_eigner_[mo] = e;
    lat_[s] = EQ_LIN_LATENZ;
    lin_->beginnen(mo);   // state to zero, a pure delay until the first design arrives, the dry ring cleared
    tp_[s] = 0;
    leere(s);
    gesetzt_[s] = false;   // the first block gives the rows to the design
  }
  place(ketten, anspruch);
  maske_.leeren();
  for (int s = 0; s < ARR_INS_ALLE; ++s) {
    if (anspruch[s] >= 0) {
      if (const int k = ins_schl_index(s); k >= 0) {
        const bool gleich = skey_[k].quelle == neu_key[k].quelle && skey_[k].nr == neu_key[k].nr && skey_[k].punkt == neu_key[k].punkt && verz_s_[k] == neu_vs[k] && verz_z_[k] == neu_vz[k];
        if (!gleich) ring_leere(s);   // another key or another delay: the history of the old one does not belong to the new
        skey_[k] = neu_key[k];
        verz_s_[k] = neu_vs[k];
        verz_z_[k] = neu_vz[k];
        spaet_[k] = neu_sp[k];
      }
      if (s >= INS_G_HOST0) lat_[s] = std::min<int>(neu_lat[s], ARR_HOST_LAT_MAX - 1);   // a host stage's latency is structure: taken over with the snapshot (a tail keeps the one it had)
      if (s >= INS_G_BK0 && s < INS_G_GATE0) {   // arr-bk slice 3: the instance and its latency are structure of the snapshot (the loader measured it, at most INS_LAT_MAX)
        const int nl = std::min<int>(neu_lat[s], INS_LAT_MAX);
        const bool neuer = besitzer_[s] != anspruch[s];
        BkSlot& b = bk_[s - INS_G_BK0];
        if (!neuer && (neu_bk[s - INS_G_BK0] != b.h || neu_bk_gen[s - INS_G_BK0] != b.gen)) {   // the same owner, another instance: the old one fades out in the next block
          b.alt = b.h;
          b.blende.store(b.alt, std::memory_order_release);   // published before aktiv is overwritten: the loader never sees the old instance unprotected
          b.h = neu_bk[s - INS_G_BK0];
          b.gen = neu_bk_gen[s - INS_G_BK0];
          b.aktiv.store(b.h, std::memory_order_release);
          if (b.h) cypher_bk_zuruecksetzen(b.h);   // a shared instance may carry state of an earlier use
          bk_ruhe_neu(b);
          gesetzt_[s] = false;   // the knobs jump to their values on the new instance
          if (nl != lat_[s]) trocken_leere(s);
        } else if (neuer) {   // a new owner: a tail of the old one is cut (the stage starts cleared below)
          b.alt = nullptr;
          b.blende.store(nullptr, std::memory_order_release);
          b.h = neu_bk[s - INS_G_BK0];
          b.gen = neu_bk_gen[s - INS_G_BK0];
          b.aktiv.store(b.h, std::memory_order_release);
          bk_ruhe_neu(b);
          gesetzt_[s] = false;
        }
        lat_[s] = nl;
      }
      if (besitzer_[s] != anspruch[s]) {   // a new owner: a tail of the old one is cut, the new stage starts cleared and fades in
        leere(s);
        trocken_leere(s);
        pos_[s] = s >= INS_G_HOST0 ? INS_BLENDE : 0;   // a host stage has no outer blend: its own entry/exit blend (ArrHostStufe) keeps the strip playing; pos_ > 0 keeps it a tail when it leaves
        besitzer_[s] = anspruch[s];
        const bool crosses = path_ran_ && s < INS_G_HOST0 && lat_[s] > 0;   // AM-2: the path is running: from the undelayed input, once the ring and the module have filled
        lat_pos_[s] = crosses ? 0 : INS_BLENDE;
        lat_wait_[s] = crosses ? lat_[s] : 0;
        wet_wait_[s] = 0;
      }
      in_kette_[s] = true;
      maske_.setze(anspruch[s]);
    } else {
      in_kette_[s] = false;
      if (besitzer_[s] >= 0 && (pos_[s] > 0 || (path_ran_ && path_delayed(s)))) {   // leaves the chain: a tail on its former strip (AM-2: also an off stage that holds the path back)
        maske_.setze(besitzer_[s]);
      } else {
        if (lief_[s]) leere(s);
        besitzer_[s] = -1;
        pos_[s] = 0;
        bk_besitz_frei(s);
      }
    }
  }
  for (int e = 0; e < ARR_INS_EQ; ++e)   // an engine whose stage has no owner any more (tail over, stage removed) goes back to the pool
    if (lin_motor_[e] >= 0 && besitzer_[INS_G_EQ0 + e] < 0) lin_freigeben(e);
  spiegel_neu();
}

void ArrInserts::ruhe() {
  lanen_loeschen();   // 1.12 slice 6: nothing plays, no lane drives a parameter (outside the guard: lane_makro() needs no owner; O(1) when no lane is set)
  // Strand 1 (376 slots since slice 4): the reset below is about 350 KB of stores (the dry rings) and a walk over every slot. It is idempotent, and after it no slot has an owner, so nothing but
  // tausche() can write the state it resets (every other writer runs on an owned slot: stufe, kette_bahn, schweige_bahn through slot_eigen_; lane_stufe, makros_planen and
  // schluessel_planen through besitzer_). tausche() clears ruhig_, so the quiet path resets once per quiet stretch and costs nothing on the blocks after.
  if (ruhig_) return;
  for (ArrSchluessel& k : skey_) k = ArrSchluessel{};
  for (int k = 0; k < ARR_INS_SCHL; ++k) {
    ring_leere(ins_schl_slot(k));
    verz_s_[k] = verz_z_[k] = spaet_[k] = 0;
  }
  for (int s = 0; s < ARR_INS_ALLE; ++s) {
    if (lief_[s]) leere(s);
    trocken_leere(s);
    besitzer_[s] = -1;
    in_kette_[s] = false;
    pos_[s] = 0;
    lat_pos_[s] = lat_wait_[s] = wet_wait_[s] = 0;
    bk_besitz_frei(s);
  }
  path_ran_ = false;
  for (int e = 0; e < ARR_INS_EQ; ++e) lin_freigeben(e);   // strand 13 slice 5: nothing plays, every engine is free again (the stages were cleared above)
  maske_.leeren();
  spiegel_neu();
  ruhig_ = true;
}

void ArrInserts::rechne(int s, float* l, float* r, int m, bool ziel_an, float* tl, float* tr, ArrArbeit* a) {
  if (s >= INS_G_HOST0) {   // plan 1.11: the host stage (its own latency, its own dry ring)
    const int h = s - INS_G_HOST0 + 1;
    const int k = ins_schl_index(s);
    const float* kl = nullptr;
    const float* kr = nullptr;
    if (strukt_[k]) {   // strand 2 task 3.3: the structural key of the host slot, aligned to the stage input like a compressor's; ArrHostStufe copies it into the key port
      const size_t o = static_cast<size_t>(k) * INS_BLOCK;
      schluessel_ausrichten(k, verz_s_[k], &key_l_[o], &key_r_[o], m, &kl, &kr);
    } else {
      ring_leere(s);   // no key this block: no key history
    }
    host_.block(h, l, r, l, r, m, lat_[s], ziel_an, host_.gesund(h), tl, tr, in_kette_[s], kl, kr);
    return;
  }
  if (s < ARR_INS_KOMP) {
    const float* kl = nullptr;
    const float* kr = nullptr;
    int verz = 0;
    if (strukt_[s]) {   // slice 5 U1: the detector listens to the key buffer of the slot (filled at the capture point of the source before this stage ran)
      const size_t o = static_cast<size_t>(s) * INS_BLOCK;
      kl = &key_l_[o];
      kr = &key_r_[o];
      verz = verz_s_[s];
    }
    else if (sc_[s] > 0) {   // the detector listens to the key track's input (copied before the chains ran)
      const size_t o = static_cast<size_t>(sc_[s] - 1) * INS_BLOCK;
      kl = &schl_l_[o];
      kr = &schl_r_[o];
      verz = verz_z_[s];
    }
    if (!kl) {
      ring_leere(s);   // the stage runs on its own signal: no key history
      komp_[s]->block(l, r, m);
      return;
    }
    schluessel_ausrichten(s, verz, kl, kr, m, &kl, &kr);   // komp: key index = slot
    komp_[s]->block_sc(l, r, kl, kr, m);
  } else if (s < INS_G_SAETT0) {
    if (const int mo = lin_motor_[s - INS_G_EQ0]; mo >= 0) {   // strand 13 slice 5: a linear-phase stage ignores the key (and the dynamic bands): no key history, the engine's convolution in place
      ring_leere(s);
      lin_->block(mo, l, r, m);
      return;
    }
    // strand 5 slice 4: the key of the eq stage, as the compressor's (structural first, then the row sc); the bands in key mode detect on it. No key: the plain block (unchanged).
    const float* kl = nullptr;
    const float* kr = nullptr;
    int verz = 0;
    if (stat_[s - INS_G_EQ0]) {
      // a static EQ (live twin of a linear stage) has no key: the plain block, no key history
    } else if (strukt_[s]) {
      const size_t o = static_cast<size_t>(s) * INS_BLOCK;
      kl = &key_l_[o];
      kr = &key_r_[o];
      verz = verz_s_[s];
    }
    else if (sc_[s] > 0) {
      const size_t o = static_cast<size_t>(sc_[s] - 1) * INS_BLOCK;
      kl = &schl_l_[o];
      kr = &schl_r_[o];
      verz = verz_z_[s];
    }
    EqNativ& q = *eq_[s - ARR_INS_KOMP];
    if (!kl) {
      ring_leere(s);   // the stage runs on its own signal: no key history
      q.block(l, r, m);
      return;
    }
    schluessel_ausrichten(s, verz, kl, kr, m, &kl, &kr);   // eq: key index = slot
    q.block_schluessel(l, r, kl, kr, m);
  } else if (s < INS_G_LIM0) {
    saett_[s - INS_G_SAETT0]->block(l, r, m);
  } else if (s < INS_G_UTIL0) {
    static_assert(INS_BLOCK <= cypherdj::dsp::kMaxFrames, "the limiter takes a whole block in one call");
    lim_[s - INS_G_LIM0]->verarbeite(l, r, l, r, m);   // in place
  } else if (s < INS_G_BK0) {
    static_assert(INS_BLOCK <= cypherdj::dsp::kMaxFrames, "the utility takes a whole block in one call");
    util_[s - INS_G_UTIL0]->verarbeite(l, r, l, r, m);   // in place
  } else if (s < INS_G_GATE0) {
    if (a) rechne_bk(s, l, r, m, *a);
  } else if (s < INS_G_MB0) {
    static_assert(INS_BLOCK <= cypherdj::dsp::kMaxFrames, "the gate takes a whole block in one call");
    const int i = s - INS_G_GATE0;
    // switched on or reset: starts OPEN, so a running signal sees no step and the gate closes the regular way (Mixer::gate_block). After setze_dsp: leeren_offen() starts the hold with
    // the hold time the gate holds now.
    if (!gate_lief_[i]) gate_[i]->leeren_offen();
    gate_[i]->verarbeite(l, r, l, r, m);   // in place, detection on its own input (no sidechain)
    gate_lief_[i] = true;
  } else if (s < INS_G_TRANS0) {
    // strand 13 slice 4: the key of the mb stage, as the compressor's (structural first, then the row sc); all three bands detect their reduction on it. No key: the plain block (unchanged).
    const int k = ins_schl_index(s);
    const float* kl = nullptr;
    const float* kr = nullptr;
    int verz = 0;
    if (strukt_[k]) {
      const size_t o = static_cast<size_t>(k) * INS_BLOCK;
      kl = &key_l_[o];
      kr = &key_r_[o];
      verz = verz_s_[k];
    }
    else if (sc_[k] > 0) {
      const size_t o = static_cast<size_t>(sc_[k] - 1) * INS_BLOCK;
      kl = &schl_l_[o];
      kr = &schl_r_[o];
      verz = verz_z_[k];
    }
    if (!kl) ring_leere(s);   // the stage runs on its own signal: no key history
    else schluessel_ausrichten(k, verz, kl, kr, m, &kl, &kr);
    rechne_mb(s - INS_G_MB0, l, r, m, a, kl, kr);
  } else {
    // strand 5 slice 3: in place. A non-finite input sample passes untouched (the modules would count it as 0 and so hide a NaN that a stage before holds), so the guard in stufe() sees it
    for (int t = 0; t < m; ++t)
      if (!std::isfinite(l[t]) || !std::isfinite(r[t])) return;
    static_assert(INS_BLOCK <= cypherdj::dsp::kMaxFrames, "the transient shaper and the imager take a whole block in one call");
    if (s < INS_G_BILD0) trans_[s - INS_G_TRANS0]->verarbeite(l, r, l, r, m);
    else bild_[s - INS_G_BILD0]->verarbeite(l, r, l, r, m);
  }
}

void ArrInserts::spiegel_neu() {
  for (ArrSlotMaske& e : slot_eigen_) e.leeren();
  for (int s = 0; s < ARR_INS_ALLE; ++s)
    if (besitzer_[s] >= 0 && besitzer_[s] < ARR_KETTEN) slot_eigen_[besitzer_[s]].setze(s);
}

// One stage over m samples in place. ziel_an: the stage should run (project flag and row an). Scratch and NaN count come from the lane `a`.
void ArrInserts::stufe(int s, bool ziel_an, float* l, float* r, int m, ArrArbeit& a) {
  float* const dry_l = a.dry_l;
  float* const dry_r = a.dry_r;
  const int ziel = ziel_an ? INS_BLENDE : 0;
  const bool host = s >= INS_G_HOST0;   // plan 1.11: the host stage keeps its own dry ring (ArrHostStufe) and gives the delayed dry signal back; tl_/tr_ are for the native kinds
  const bool lat = lat_[s] > 0 && !host;
  if (host) {   // plan 1.11 (fix round 2): the host stage does everything itself in one pass: return against delayed dry (an, health), and the entry/exit blend against the undelayed input
    rechne(s, l, r, m, ziel_an, nullptr, nullptr);
    bool endlich = true;
    for (int t = 0; t < m; ++t) endlich = endlich && std::isfinite(l[t]) && std::isfinite(r[t]);
    if (!endlich) {   // NaN or Inf: this block of the strip is silent, the stage is cleared, counted
      std::memset(l, 0, sizeof(float) * static_cast<size_t>(m));
      std::memset(r, 0, sizeof(float) * static_cast<size_t>(m));
      leere(s);
      trocken_leere(s);
      lief_[s] = true;
      ++a.nan_zaehler;
      return;
    }
    lief_[s] = true;
    gr_[s] = 0.0f;
    if (!in_kette_[s] && host_.ruhig(s - INS_G_HOST0 + 1)) pos_[s] = 0;   // a tail ends when the blends have run out
    return;
  }
  if (pos_[s] == 0 && ziel == 0) {   // fully off: not computed, state cleared; the signal still passes the latency of the stage
    if (const int mo = s >= INS_G_EQ0 && s < INS_G_SAETT0 ? lin_motor_[s - INS_G_EQ0] : -1; mo >= 0) {
      // strand 13 slice 5: a linear-phase stage keeps convolving while it is off. Its history is 2048 samples long; a cold engine would answer a switch-on with silence and then a step at the
      // sine's phase. The result is dropped, the dry path (the ring of the engine) carries the delay, so the latency never moves (D10). The kernel follows the rows while off, too.
      setze_dsp(s, m);
      std::memcpy(dry_l, l, sizeof(float) * static_cast<size_t>(m));
      std::memcpy(dry_r, r, sizeof(float) * static_cast<size_t>(m));
      lin_->block(mo, dry_l, dry_r, m);
      trocken_speise(s, l, r, m, l, r);
      return;
    }
    if (lief_[s]) leere(s);
    if (s >= INS_G_BK0 && s < INS_G_GATE0) {   // audit U34: an instance swap while the stage is off has nothing to crossfade (rechne_bk, which clears `alt`, does not run): let the old one go now
      BkSlot& b = bk_[s - INS_G_BK0];
      if (b.alt) {
        cypher_bk_zuruecksetzen(b.alt);   // a later take-over of the same instance starts clean
        b.alt = nullptr;
        b.blende.store(nullptr, std::memory_order_release);
      }
    }
    if (lat) {
      trocken_speise(s, l, r, m, l, r);
      wet_wait_[s] = lat_[s];   // AM-2: the module is cleared and answers zeros for its latency; a switch-on waits that long before the bypass blend starts
    }
    return;
  }
  setze_dsp(s, m);
  const bool fest = pos_[s] == INS_BLENDE && ziel == INS_BLENDE;
  const bool pegelt = s < ARR_INS_KOMP || (s >= INS_G_LIM0 && s < INS_G_UTIL0) || (s >= INS_G_GATE0 && s < INS_G_TRANS0);   // T9: the kinds with a level reading, komp, lim, gate and mb
  if (pegelt) pk_ein_[s] = spitze_stereo(pk_ein_[s], l, r, m);   // the input of the stage, before it computes
  {
    if (lat) {
      // dry_ = the input delayed by the latency of the stage (the ring is fed with the input, also when the stage is fully on and the dry signal is not read)
      if (!fest) trocken_speise(s, l, r, m, dry_l, dry_r);
      else trocken_speise(s, l, r, m, nullptr, nullptr);
    } else if (!fest) {
      std::memcpy(dry_l, l, sizeof(float) * static_cast<size_t>(m));
      std::memcpy(dry_r, r, sizeof(float) * static_cast<size_t>(m));
    }
    rechne(s, l, r, m, true, nullptr, nullptr, &a);
  }
  if (!fest) {
    int pos = pos_[s];
    for (int t = 0; t < m; ++t) {
      if (wet_wait_[s] > 0 && pos < ziel) --wet_wait_[s];
      else if (pos < ziel) ++pos;
      else if (pos > ziel) --pos;
      const float w = pos == INS_BLENDE ? 1.0f : static_cast<float>(pos) * (1.0f / static_cast<float>(INS_BLENDE));
      l[t] = dry_l[t] + w * (l[t] - dry_l[t]);
      r[t] = dry_r[t] + w * (r[t] - dry_r[t]);
    }
    pos_[s] = pos;
  }
  bool endlich = true;
  for (int t = 0; t < m; ++t) endlich = endlich && std::isfinite(l[t]) && std::isfinite(r[t]);
  if (!endlich) {   // NaN or Inf: this block of the strip is silent, the stage is cleared, counted (pattern of ArrReturns)
    std::memset(l, 0, sizeof(float) * static_cast<size_t>(m));
    std::memset(r, 0, sizeof(float) * static_cast<size_t>(m));
    leere(s);
    trocken_leere(s);
    lief_[s] = true;
    ++a.nan_zaehler;
    return;
  }
  lief_[s] = true;
  if (pegelt) pk_aus_[s] = spitze_stereo(pk_aus_[s], l, r, m);   // the output after the bypass blend, as the next stage hears it
  if (s < ARR_INS_KOMP) {
    gr_[s] = angewandt_[s][7] <= 0.0f ? 0.0f : komp_[s]->gr_db();   // mix 0: the Komp does not compute (lib.rs Komp::block), nothing is applied, so nothing is shown
  } else if (s < INS_G_SAETT0) {
    // strand 5 slice 2: the deepest dynamic change of the block over the bands (read and reset), signed so that a cut reads positive like a compressor and a boost negative; 0 without a dynamic band
    const float d = eq_[s - ARR_INS_KOMP]->dyn_max_db();
    gr_[s] = d != 0.0f ? -d : 0.0f;
  } else if (s >= INS_G_SAETT0 && s < INS_G_LIM0) {
    gr_[s] = saett_[s - INS_G_SAETT0]->clip_db();   // strand 5 slice 1: how far the driven signal went over the ceiling in this block, >= 0 (read and reset)
  } else if (s >= INS_G_LIM0 && s < INS_G_UTIL0) {
    gr_[s] = std::max(0.0f, -lim_[s - INS_G_LIM0]->groesste_absenkung_db());   // the deepest reduction of the block, >= 0
  } else if (s >= INS_G_GATE0 && s < INS_G_MB0) {
    // strand 1 slice 4: the gate's attenuation at the end of the block, >= 0, at most the range (bereich -120 closes fully: gain 0 reads -200 dB, the reduction is the range)
    const float b = angewandt_[s][4];
    const float boden = std::isfinite(b) ? std::clamp(b, cypherdj::dsp::kGateBereichStummDb, 0.0f) : cypherdj::dsp::kGateBereichStummDb;
    gr_[s] = std::min(std::max(0.0f, -gate_[s - INS_G_GATE0]->gain_db()), -boden);
  } else if (s >= INS_G_MB0 && s < INS_G_TRANS0) {
    const int i = s - INS_G_MB0;
    cypherdj::dsp::MultibandKompressor& A = *mb_[i][mb_b_[i] ? 1 : 0];
    float g = 0.0f;
    for (int b = 0; b < cypherdj::dsp::MultibandKompressor::kBaender; ++b) {
      g = std::max(g, -A.aktuelle_absenkung_db(static_cast<cypherdj::dsp::Band>(b)));
      gr_band_[i][b] = A.groesste_aenderung_db(static_cast<cypherdj::dsp::Band>(b));   // strand 13 slice 4: signed, the larger of reduction (positive) and lift (negative), read and reset per block
      if (mb_gb_an_[i]) mb_[i][mb_b_[i] ? 0 : 1]->groesste_aenderung_db(static_cast<cypherdj::dsp::Band>(b));   // the resting object starts its readings fresh when it takes over
    }
    gr_[s] = g;   // the deepest band, >= 0
  } else if (s >= INS_G_TRANS0 && s < INS_G_BILD0) {
    gr_[s] = trans_[s - INS_G_TRANS0]->groesste_aenderung_db();   // strand 5 slice 3: the largest |gain change| of the block, dB >= 0 (read and reset)
  } else {
    gr_[s] = 0.0f;
  }
}

// AM-2: see arr_inserts.h. The crossing is a convex mix of the undelayed input and the output of stufe(); a stage that goes out ends on the input, so freeing it changes nothing.
void ArrInserts::stage_crossed(int s, bool ziel_an, float* l, float* r, int m, ArrArbeit& a) {
  const int to = in_kette_[s] ? INS_BLENDE : 0;
  if (s >= INS_G_HOST0 || lat_[s] <= 0 || (lat_pos_[s] == INS_BLENDE && to == INS_BLENDE)) {
    stufe(s, ziel_an, l, r, m, a);
    return;
  }
  for (int t = 0; t < m; ++t) {   // a non-finite input stays out of the mix (stufe() silences its block and counts it)
    a.direct_l[t] = std::isfinite(l[t]) ? l[t] : 0.0f;
    a.direct_r[t] = std::isfinite(r[t]) ? r[t] : 0.0f;
  }
  stufe(s, ziel_an, l, r, m, a);
  int pos = lat_pos_[s];
  int wait = to == INS_BLENDE ? lat_wait_[s] : 0;   // only the way in waits
  for (int t = 0; t < m; ++t) {
    if (wait > 0) --wait;
    else if (pos < to) ++pos;
    else if (pos > to) --pos;
    if (pos == INS_BLENDE) continue;
    const float w = static_cast<float>(pos) * (1.0f / static_cast<float>(INS_BLENDE));
    l[t] = a.direct_l[t] + w * (l[t] - a.direct_l[t]);
    r[t] = a.direct_r[t] + w * (r[t] - a.direct_r[t]);
  }
  lat_pos_[s] = pos;
  lat_wait_[s] = wait;
}

void ArrInserts::schweige(int streifen) {
  schweige_bahn(streifen, *arbeit0_);
  nach_join(arbeit0_.get(), 1);
}

void ArrInserts::schweige_bahn(int streifen, ArrArbeit& a) {
  bool noch = false;
  ArrSlotMaske eigen = slot_eigen_[streifen];
  const ArrSlotMaske eigen_kopie = eigen;   // the walk reads the bits as they were; the loop clears only the bit it is on, so this equals the old bit-by-bit walk
  eigen_kopie.je_bit([&](int s) {
    if (lief_[s]) leere(s);
    trocken_leere(s);
    pos_[s] = s >= INS_G_HOST0 && in_kette_[s] ? INS_BLENDE : 0;   // when the signal comes back the stage fades in again; a host stage has no outer blend (its entry blend is armed by trocken_leere), pos_ > 0 keeps its exit tail
    lat_pos_[s] = INS_BLENDE;   // AM-2: no signal, nothing to cross from
    lat_wait_[s] = wet_wait_[s] = 0;
    if (!in_kette_[s]) {   // a tail has nothing left to fade
      eigen.loesche(s);
      a.slot_frei.setze(s);
    } else {
      noch = true;
    }
  });
  slot_eigen_[streifen] = eigen;
  if (!noch) a.maske_loeschen.setze(streifen);
}

void ArrInserts::kette(int streifen, const ArrKette* k, float* l, float* r, int m) {
  kette_bahn(streifen, k, l, r, m, *arbeit0_);
  nach_join(arbeit0_.get(), 1);
}

void ArrInserts::kette_bahn(int streifen, const ArrKette* k, float* l, float* r, int m, ArrArbeit& a) {
  ArrSlotMaske eigen = slot_eigen_[streifen];
  const bool tapped = scope_ && scope_->stages();   // live tap: the block in front of and behind a tapped stage
  ArrSlotMaske tails;   // the stages that left the chain and still fade out on this strip, each where it stood (at_)
  eigen.je_bit([&](int s) {
    if (!in_kette_[s]) tails.setze(s);
  });
  const auto run_tails = [&](float below) {   // those standing in front of `below`, front to back
    while (!tails.leer()) {
      int s = -1;
      tails.je_bit([&](int i) {
        if (at_[i] < below && (s < 0 || at_[i] < at_[s])) s = i;
      });
      if (s < 0) return;
      tails.loesche(s);
      if (tapped) scope_->capture_stage(s, SCOPE_PRE, l, r, m);
      stage_crossed(s, false, l, r, m, a);
      if (tapped) scope_->capture_stage(s, SCOPE_POST, l, r, m);
      if (pos_[s] == 0 && !path_delayed(s)) {
        if (lief_[s]) leere(s);
        eigen.loesche(s);   // own mirror bit now; the shared owner entry is cleared by nach_join
        a.slot_frei.setze(s);
      }
    }
  };
  if (k)
    for (int j = 0; j < k->n && j < ARR_KETTE; ++j) {
      run_tails(static_cast<float>(j));
      const ArrStufe& x = k->st[j];
      const int g = ins_global(x.art, x.slot);
      if (g < 0 || !eigen.test(g)) continue;
      if (tapped) scope_->capture_stage(g, SCOPE_PRE, l, r, m);
      stage_crossed(g, x.an && eff(g, 0, m) >= 0.5f, l, r, m, a);
      if (tapped) scope_->capture_stage(g, SCOPE_POST, l, r, m);
    }
  run_tails(static_cast<float>(ARR_KETTE));   // behind the chain: the highest place is below ARR_KETTE
  slot_eigen_[streifen] = eigen;
  if (eigen.leer()) a.maske_loeschen.setze(streifen);
}

void ArrInserts::nach_join(ArrArbeit* lanes, int n) {
  for (int i = 0; i < n; ++i) {
    ArrArbeit& a = lanes[i];
    a.slot_frei.je_bit([&](int s) {
      besitzer_[s] = -1;
      bk_besitz_frei(s);
    });
    maske_.ohne(a.maske_loeschen);
    nan_ += a.nan_zaehler;
    a.slot_frei.leeren();
    a.maske_loeschen.leeren();
    a.nan_zaehler = 0;
  }
}

}  // namespace cdj

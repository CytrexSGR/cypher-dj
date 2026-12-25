// D1 K1 Slice 5 + 1.10 Slice 1: Mixer des Moduls Arrangement (Spec D1 2.3, 1.10 5.4). Je Spur Fader (dB), Pan (Gesetz −3 dB in der Mitte:
// links cos, rechts sin über (pan + 1)·π/4), Mute und Solo mit 10-ms-Blende (linear, 480 Samples), Spitze nach dem Fader. Seit 1.10 schickt jede Spur
// ihr Signal an ihr Ziel (master oder eine Gruppe, Tiefe 1, Wechsel mit linearer Blende über ARR_ZIEL_BLENDE); eine Gruppe hat Fader, Balance
// (Mitte 0 dB), Mute und Solo wie eine Spur; der Produktions-Master (PM) summiert alle Ziele master und die Gruppen, regelt sie mit pm/fader und
// reicht sie in den Eingang von erz/4. pm_l_/pm_r_ nach dem PM-Fader sind zugleich der Export-Abgriff (E2). Werte je Sample aus dem Stellwerk
// (Regler spur/<n>/*, grp/<n>/*, pm/fader, Rollen an Kanal −1).
// Solo (F2): ist irgendwo Solo, schweigt jede Spur und Gruppe, die nicht selbst Solo hat; eine Spur klingt außerdem, wenn ihre Gruppe Solo hat,
// eine Gruppe klingt, wenn eines ihrer Mitglieder Solo hat. Mute einer Gruppe nullt ihre Mitglieder.
// Z-plan W2-K2: mischen() decides the block state (MischLage, arr_mischen_intern.h) and runs its phases: the track strips (arr_mischen_track.cpp), the groups
// (arr_mischen_groups.cpp), the sends and returns (arr_mischen_returns.cpp); the PM fader and the end-of-block taps stay here.
#include <algorithm>
#include <cmath>
#include <cstring>
#include <cstdio>

#include "arr_gain_intern.h"
#include "arr_mischen_intern.h"
#include "cypherdj/arrangement.h"

namespace cdj {

namespace sw = cypherdj::stellwerk;

static_assert(ARR_SPUREN == sw::SPUR_REGLER_SPUREN, "track slots and track rows must be the same number (E3; strand 1 slice 6: 128)");
static_assert(ARR_GRUPPEN == sw::GRP_REGLER_GRUPPEN_ALLE, "Gruppen-Slots und Gruppen-Regler müssen gleich viele sein (1.10)");
static_assert(ARR_RETURNS == sw::RET_REGLER_RETURNS, "return slots and return controls must be the same number (1.10 slice 3)");
static_assert(ARR_RETURNS == sw::SND_REGLER, "send controls per source must match the return slots (1.10 slice 3)");

void Arrangement::setze_sofort(int regler, float wert) {
  if (regler >= 0 && regler < sw::MAX_REGLER && regler_colspur_[regler] >= 0) {   // the own colour type of a track (spur/<n>/color/art)
    col_eigen_[regler_colspur_[regler]] = wert;
    col_eigen_vl_[regler_colspur_[regler]] = nullptr;
    return;
  }
  if (regler >= 0 && regler < sw::MAX_REGLER && regler_mfill_[regler] > 0) {   // groove machines K4: the fill switch of a DJ place
    mfill_w_[regler_mfill_[regler]] = wert;
    mfill_vl_[regler_mfill_[regler]] = nullptr;
    return;
  }
  if (regler >= 0 && regler < sw::MAX_REGLER && regler_bkz_[regler] >= 0) {   // production plan task 8: before the track branch, like the rack and insert rows
    BkUeber& u = bk_ueber_[regler_bkz_[regler] / BK_UEBER_KNOEPFE][regler_bkz_[regler] % BK_UEBER_KNOEPFE];
    u.wert = wert;
    u.vl = nullptr;
    u.da = true;
    return;
  }
  if (regler >= 0 && regler < sw::MAX_REGLER && regler_rack_[regler] >= 0) {
    ins_.makro_sofort(regler_rack_[regler] / ARR_MAKROS, regler_rack_[regler] % ARR_MAKROS, wert);
    return;
  }
  if (regler >= 0 && regler < sw::MAX_REGLER && regler_ins_[regler] >= 0) {
    ins_.setze_sofort(regler_ins_[regler] / INS_PARAM_MAX, regler_ins_[regler] % INS_PARAM_MAX, wert);
    return;
  }
  if (regler < 0 || regler >= sw::MAX_REGLER || regler_spur_[regler] < 0) return;
  Wert& w = w_[regler_spur_[regler]][regler_feld_[regler]];
  w.w = wert;
  w.vl = nullptr;
  w.sw_vl = nullptr;
}

void Arrangement::verlauf(int regler, const float* werte) {
  if (regler >= 0 && regler < sw::MAX_REGLER && regler_colspur_[regler] >= 0) {   // the track takes the last sample of the course once per block (mischen_spur)
    if (werte) col_eigen_vl_[regler_colspur_[regler]] = werte;
    return;
  }
  if (regler >= 0 && regler < sw::MAX_REGLER && regler_mfill_[regler] > 0) {   // K4: mlaunch_block latches the last sample of the block's course
    if (werte) mfill_vl_[regler_mfill_[regler]] = werte;
    return;
  }
  if (regler >= 0 && regler < sw::MAX_REGLER && regler_bkz_[regler] >= 0) {   // production plan task 8: the block takes the last sample (bk_ueber_nehmen), as ArrInserts::nachfuehren does
    if (werte) bk_ueber_[regler_bkz_[regler] / BK_UEBER_KNOEPFE][regler_bkz_[regler] % BK_UEBER_KNOEPFE].vl = werte;
    return;
  }
  if (regler >= 0 && regler < sw::MAX_REGLER && regler_rack_[regler] >= 0) {
    ins_.makro_verlauf(regler_rack_[regler] / ARR_MAKROS, regler_rack_[regler] % ARR_MAKROS, werte);
    return;
  }
  if (regler >= 0 && regler < sw::MAX_REGLER && regler_ins_[regler] >= 0) {
    ins_.verlauf(regler_ins_[regler] / INS_PARAM_MAX, regler_ins_[regler] % INS_PARAM_MAX, werte);
    return;
  }
  if (regler < 0 || regler >= sw::MAX_REGLER || regler_spur_[regler] < 0 || !werte) return;
  Wert& w = w_[regler_spur_[regler]][regler_feld_[regler]];
  w.vl = werte;
  w.sw_vl = werte;   // Automation Slice 1: the stellwerk course, kept when a lane buffer takes the place of vl
}

// Am Blockanfang: weicht das Ziel einer Spur im Schnappschuss vom gültigen ab, beginnt die Blende (alt → neu).
// Nur eine Spur, die schon vorher gehalten wurde und weiter gehalten wird, blendet (Live-Module: ein Reload, der nur Modul B ändert, darf B nicht in den Master lecken):
//  - Platz leer im neuen Schnappschuss (Spur weg): das letzte Ziel bleibt, der Ausklang der Spur läuft durch ihre Gruppe, nicht an den Fadern vorbei in den Master.
//  - Platz vorher leer, jetzt gehalten (Spur neu): das Ziel gilt sofort, es gibt nichts auszublenden (die Blende ließ den neuen Klang 10 ms lang in den Master laufen).
void Arrangement::ziele_pruefen() {
  if (!snap_) return;
  for (int i = 0; i < ARR_SPUREN; ++i) {
    const int8_t soll = snap_->spur[i].ausgang;
    if (snap_->spur[i].art == ArrArt::leer) {
      ziel_ok_[i] = false;
      continue;
    }
    if (!ziel_ok_[i]) {
      ziel_ok_[i] = true;
      ziel_[i] = soll;
      ziel_w_[i] = 1.0f;
      continue;
    }
    if (soll == ziel_[i]) continue;
    ziel_alt_[i] = ziel_[i];
    ziel_[i] = soll;
    ziel_w_[i] = 0.0f;
  }
  // Nested groups, decision 4: a group changes its target like a track, but the blend needs the old target to be open when the group adds, i.e. its level in the NEW order is higher than the
  // group's (the master always is). An old target on the same or a lower level has run already in the new order, a blend into it would lose the tail: a hard switch at the block start (at most
  // one block of discontinuity, only in these moves; A in B becoming B in A needs no blend into a cycle). A blend that runs on into a block whose order closed the old target ends the same way.
  for (int g = 0; g < ARR_GRUPPEN; ++g) {
    const int8_t soll = snap_->gruppe_ausgang[g];
    if (!grp_belegt_[g]) {   // nobody feeds the group (but the tail of tracks that just left): its target follows the snapshot at once. It must, the order of the passes (parents first) comes from the snapshot
      gziel_ok_[g] = false;
      gziel_[g] = soll;
      gziel_alt_[g] = 0;
      gziel_w_[g] = 1.0f;
      continue;
    }
    if (!gziel_ok_[g]) {   // the group is fed from now on: its target holds at once, nothing to blend
      gziel_ok_[g] = true;
      gziel_[g] = soll;
      gziel_alt_[g] = 0;
      gziel_w_[g] = 1.0f;
      continue;
    }
    if (soll != gziel_[g]) {
      const int alt = gziel_[g];
      gziel_alt_[g] = static_cast<int8_t>(alt);
      gziel_[g] = soll;
      gziel_w_[g] = (alt == 0 || snap_->gruppen_ebene[alt - 1] > snap_->gruppen_ebene[g]) ? 0.0f : 1.0f;
    } else if (gziel_w_[g] < 1.0f && gziel_alt_[g] > 0 && snap_->gruppen_ebene[gziel_alt_[g] - 1] <= snap_->gruppen_ebene[g]) {
      gziel_w_[g] = 1.0f;
    }
  }
}

// Container core K7: the track trim over m samples, in place (strand 12 B2: one function for the unit and for mischen(); task 2.2: on a value the unit copied)
void Arrangement::trim_wert_anwenden(const Wert& tr, int m, float* l, float* r) {
  if (!tr.vl && (tr.w == 0.0f || tr.w != tr.w)) return;
  auto klemm = [](float v) { return v != v ? 0.0f : std::min(24.0f, std::max(-24.0f, v)); };
  float g = db_lin(klemm(tr.w));
  for (int t = 0; t < m; ++t) {
    if (tr.vl && (t == 0 || tr.vl[t] != tr.vl[t - 1])) g = db_lin(klemm(tr.vl[t]));
    l[t] *= g;
    r[t] *= g;
  }
}

void Arrangement::mischen(int m, float* aus_l, float* aus_r) {
  ziele_pruefen();
  rack_.neuer_block();   // Strudel machine W2-G: the stream send pairs are untouched until a strom track adds to them
  for (bool& b : dj_fx3_da_) b = false;   // loop lane strip K4: the pairs of the diverted FX 3 share are untouched until a track adds to them
  const bool dj_rest_gilt = dj_rest_n_ > 0;   // DJ view places: the held DJ channels of groups that just left (tausche); block() counts them down AFTER this pass, so the block that ends the hold still uses it
  MischLage L(*this, m);   // Z-plan W2-K2: the block state the phases share (arr_mischen_intern.h)
  // Solo irgendwo (Spuren, Gruppen und vorhandene Returns). E3 P5: ein Scan je Block statt je Spur und Sample, Ergebnis bitgleich.
  bool solo_vl = false, solo_fest = false;
  for (int i = 0; i < ARR_PM; ++i) {
    solo_vl = solo_vl || w_[i][3].vl;
    solo_fest = solo_fest || w_[i][3].w >= 0.5f;
  }
  // a return with solo counts like a track with solo (P7): everything without solo falls silent, the returns without solo too (rs_*)
  bool rs_vl = false, rs_fest = false;
  for (int r = 0; r < ARR_RETURNS; ++r) {
    if (!L.da(r)) continue;
    rs_vl = rs_vl || w_[ARR_RET0 + r][3].vl;
    rs_fest = rs_fest || w_[ARR_RET0 + r][3].w >= 0.5f;
  }
  solo_vl = solo_vl || rs_vl;
  solo_fest = solo_fest || rs_fest;
  bool benutzt[ARR_GRUPPEN] = {};   // schickt irgendeine Spur oder eine benutzte Untergruppe in diesem Block in die Gruppe (auch in der Blende)?
  for (int i = 0; i < ARR_SPUREN; ++i) {
    if (ziel_[i] > 0) benutzt[ziel_[i] - 1] = true;
    if (ziel_w_[i] < 1.0f && ziel_alt_[i] > 0) benutzt[ziel_alt_[i] - 1] = true;
  }
  for (int k = 0; k < ARR_GRUPPEN; ++k) {   // transitive: children come before their parents in the order, so one pass marks every ancestor of a used group
    const int g = L.g_ordnung(k);
    if (!benutzt[g]) continue;
    if (gziel_[g] > 0) benutzt[gziel_[g] - 1] = true;
    if (gziel_w_[g] < 1.0f && gziel_alt_[g] > 0) benutzt[gziel_alt_[g] - 1] = true;
  }
  const size_t bytes = sizeof(float) * static_cast<size_t>(m);
  std::memset(pm_l_, 0, bytes);
  std::memset(pm_r_, 0, bytes);
  for (int g = 0; g < ARR_GRUPPEN; ++g) {
    if (!benutzt[g]) continue;
    std::memset(grp_l_[g], 0, bytes);
    std::memset(grp_r_[g], 0, bytes);
  }
  for (int r = 0; r < ARR_RETURNS; ++r) ret_.benutzt(r) = false;
  bool msolo_fest[ARR_GRUPPEN] = {};   // hat ein Mitglied der Gruppe Solo (ohne Verlauf)
  if (solo_vl) {
    for (int t = 0; t < m; ++t) {
      bool s = false;
      for (int j = 0; j < ARR_PM && !s; ++j) s = L.solo_bei(j, t);
      solo_t_[t] = s || (rs_vl || rs_fest ? L.rs_bei(t) : false);
    }
    for (int g = 0; g < ARR_GRUPPEN; ++g) {
      if (!benutzt[g]) continue;
      for (int t = 0; t < m; ++t) {
        bool s = false;
        for (int i = 0; i < ARR_SPUREN; ++i) s = s || (ziel_[i] == g + 1 && L.solo_bei(i, t));
        msolo_t_[g][t] = s;
      }
    }
  } else {
    for (int i = 0; i < ARR_SPUREN; ++i)
      if (ziel_[i] > 0 && w_[i][3].w >= 0.5f) msolo_fest[ziel_[i] - 1] = true;
  }
  // Nested groups, solo (decision 1), once per block: msolo = a track or a group below has solo (the group must play, so that the soloed signal reaches the master),
  // vsolo = the group or an ancestor has solo (everything below plays). Children before parents for the first, parents before children for the second; flat: vsolo = the group's own solo.
  bool vsolo_fest[ARR_GRUPPEN] = {};
  if (solo_vl) {
    for (int k = 0; k < ARR_GRUPPEN; ++k) {
      const int g = L.g_ordnung(k);
      if (!benutzt[g] || gziel_[g] == 0) continue;
      const int p = gziel_[g] - 1;
      for (int t = 0; t < m; ++t) msolo_t_[p][t] = msolo_t_[p][t] || L.solo_bei(ARR_SPUREN + g, t) || msolo_t_[g][t];
    }
    for (int k = ARR_GRUPPEN - 1; k >= 0; --k) {
      const int g = L.g_ordnung(k);
      if (!benutzt[g]) continue;
      const int p = gziel_[g] - 1;
      for (int t = 0; t < m; ++t) vsolo_t_[g][t] = L.solo_bei(ARR_SPUREN + g, t) || (p >= 0 && vsolo_t_[p][t]);
    }
  } else {
    for (int k = 0; k < ARR_GRUPPEN; ++k) {
      const int g = L.g_ordnung(k);
      if (benutzt[g] && gziel_[g] > 0 && (w_[ARR_SPUREN + g][3].w >= 0.5f || msolo_fest[g])) msolo_fest[gziel_[g] - 1] = true;
    }
    for (int k = ARR_GRUPPEN - 1; k >= 0; --k) {
      const int g = L.g_ordnung(k);
      if (benutzt[g]) vsolo_fest[g] = w_[ARR_SPUREN + g][3].w >= 0.5f || (gziel_[g] > 0 && vsolo_fest[gziel_[g] - 1]);
    }
  }
  // 0. Gruppen-Blende im Vorlauf (P14): Mute/Solo-Blende jeder benutzten Gruppe je Sample. Sie hängt nur an Reglern, nicht am Audio; die Sends der Mitglieder
  // (Schritt 1) und die Gruppen-Schleife (Schritt 2) lesen sie. Dieselbe Arithmetik wie früher in der Gruppen-Schleife (bitgleich, AK1).
  for (int g = 0; g < ARR_GRUPPEN; ++g) {
    if (!benutzt[g]) continue;
    const int s = ARR_SPUREN + g;
    const Wert& mu = w_[s][2];
    const Wert& so = w_[s][3];
    float g_ms = ms_gain_[s];
    const int gp = gziel_[g];
    for (int t = 0; t < m; ++t) {
      const bool solo_irgendwo = solo_vl ? solo_t_[t] : solo_fest;
      const bool stumm = (mu.vl ? mu.vl[t] : mu.w) >= 0.5f;
      const bool solo = (so.vl ? so.vl[t] : so.w) >= 0.5f;
      const bool mitglied_solo = solo_vl ? msolo_t_[g][t] : msolo_fest[g];
      const bool oben_solo = gp > 0 && (solo_vl ? vsolo_t_[gp - 1][t] : vsolo_fest[gp - 1]);   // an ancestor has solo: everything below it plays
      const float ziel = (stumm || (solo_irgendwo && !solo && !mitglied_solo && !oben_solo)) ? 0.0f : 1.0f;
      if (g_ms < ziel) g_ms = std::min(ziel, g_ms + 1.0f / ARR_STUMM_BLENDE);
      else if (g_ms > ziel) g_ms = std::max(ziel, g_ms - 1.0f / ARR_STUMM_BLENDE);
      gblende_[g][t] = g_ms;
    }
    ms_gain_[s] = g_ms;
  }
  // Nested groups: what a send is scaled by is the product of the fades of the group and of all its ancestors (decision 2: the fader and pan of a parent do not act on the sends of its
  // children, only mute and solo do). A top-level group: its own fade is the product (gblende_ itself, no copy, no extra multiplication); parents come first.
  const float* gsend[ARR_GRUPPEN] = {};
  for (int k = ARR_GRUPPEN - 1; k >= 0; --k) {
    const int g = L.g_ordnung(k);
    if (!benutzt[g]) continue;
    const int p = gziel_[g] - 1;
    if (p < 0) {
      gsend[g] = gblende_[g];
      continue;
    }
    for (int t = 0; t < m; ++t) gblende_s_[g][t] = gblende_[g][t] * gsend[p][t];
    gsend[g] = gblende_s_[g];
  }
  L.bytes = bytes;
  L.dj_rest_gilt = dj_rest_gilt;
  L.solo_vl = solo_vl, L.solo_fest = solo_fest, L.rs_vl = rs_vl, L.rs_fest = rs_fest;
  L.benutzt = benutzt, L.vsolo_fest = vsolo_fest, L.gsend = gsend;
  // 1.10 slice 4a: a return set to pre takes its sends before the fader and pan of the source (after the insert chain and the mute/solo fade).
  // The flag is two different signals: a flip (swap) blends from one to the other over ARR_STUMM_BLENDE samples, 0 = post, 1 = pre (review echtzeit-1).
  for (int r = 0; r < ARR_RETURNS; ++r) {
    const float ziel = (snap_ && snap_->ret_pre[r]) ? 1.0f : 0.0f;
    float w = ret_pre_w_[r];
    for (int t = 0; t < m; ++t) {
      if (w < ziel) w = std::min(ziel, w + 1.0f / ARR_STUMM_BLENDE);
      else if (w > ziel) w = std::max(ziel, w - 1.0f / ARR_STUMM_BLENDE);
      ret_pre_t_[r][t] = w;
    }
    ret_pre_w_[r] = w;
  }
  // 1.10 slice 4a: the insert chains of the tracks, a block-wise pass in place over the track input, before the fader loop below. A track without a
  // chain (or tail) takes no pass and no copy: its output stays bit-equal to the build before this slice (AK1).
  // Sidechain keys (T4, spec 2.3): the input of a track that some stage names as its key is copied BEFORE any chain runs, so the key is never a
  // chain output and does not depend on the order of the strips. A track without signal has a silent bus (memset above): a silent key.
  // Strand 12 B2: makros_planen(), schluessel_planen() and the DJ key copies run in block() before phase Q (a track chain may run inside its unit); kette_einheit_ marks the tracks
  // whose trim and chain ran there. Their trim, key copy and chain are skipped below; PDC, filter, the fader loop, sends and the post capture are unchanged.
  // Container core K7: the track trim (spur/<n>/trim, dB, -24..+24) in front of everything the strip does, also in front of the key copy below: the strip, the sidechain keys and the sends all see the
  // trimmed signal, like the trim of a container strip. A base value of 0 and no course is skipped (bit-equal). The gain is computed again only where the value changes. No allocation.
  for (int i = 0; i < ARR_SPUREN; ++i)
    if (!kette_einheit_.test(i)) trim_anwenden(i, m);
  ins_.schluessel_maske().je_bit([&](int t) { ins_.schluessel_sichern(t, bus_l_[t], bus_r_[t], m); });   // ascending, as the loop before
  // 1.10 slice 5 U1: one pass per track in snap_->spur_ordnung: the chain, the delay compensation, then the fader loop of the track below. A track whose stage listens to the
  // post of another track runs after it (arr_key.h); the order is the identity without such keys, so the sums are formed in the order of the build before this slice.
  for (int ii = 0; ii < ARR_SPUREN; ++ii) {
    const int i = snap_ ? static_cast<int>(snap_->spur_ordnung[ii]) : ii;
    mischen_spur(L, i);   // arr_mischen_track.cpp
  }
  // 1.10 slice 4b T13: the sum of the tracks that went to the master is all that the PM sum holds now: it waits for the longest of the three arrivals (groups, returns).
  // The sends of the tracks wait for the groups' sends: the sum in each return input holds the track part only until the groups add theirs below.
  pdc_.verzoegere(PDC_PM_SPUR, L.pd(PDC_PM_SPUR), pm_l_, pm_r_, m);
  for (int r = 0; r < ARR_RETURNS; ++r) {
    const int d = L.pd(PDC_RETSPUR0 + r);
    if (ret_.benutzt(r)) {
      pdc_.verzoegere(PDC_RETSPUR0 + r, d, ret_.ein_l(r), ret_.ein_r(r), m);
    } else if (pdc_.schwanz(PDC_RETSPUR0 + r, d) && ret_.rechnet(r, L.da(r))) {   // the sends stopped: what the ring still holds comes out first
      ret_.leere_eingang(r, m);
      ret_.benutzt(r) = true;
      pdc_.verzoegere(PDC_RETSPUR0 + r, d, ret_.ein_l(r), ret_.ein_r(r), m, false);
    }
  }
  mischen_gruppen(L, aus_l, aus_r);   // arr_mischen_groups.cpp
  mischen_returns(L);   // arr_mischen_returns.cpp
  // 3. PM-Fader, dann in den Eingang von erz/4. Bei 0 dB ist die Multiplikation x · 1,0f (bitgleich zu vorher, AK1).
  // 1.10 slice 4a T3: the insert chain of the PM, a block-wise pass over the sum (tracks, groups, returns) before the PM fader, so the export tap carries it.
  if (abg_ziel(3, 0)
  )
    abg_ernte(pm_l_, pm_r_, m);   // 1.10 slice 7: tap, PM pre = the sum of tracks, groups and returns in front of the PM chain
  if (scope_on()) scope_->capture_point(CDJ_SCOPE_PM, 1, SCOPE_PRE, pm_l_, pm_r_, m);   // live tap, PM pre
  if (ins_.hat(ARR_KETTE_PM)) ins_.kette(ARR_KETTE_PM, snap_ ? &snap_->kette[ARR_KETTE_PM] : nullptr, pm_l_, pm_r_, m);
  {
    const Wert& pf = w_[ARR_PM][0];
    float plin = db_lin(pf.w);
    float sp = spitze_[ARR_PM];
    for (int t = 0; t < m; ++t) {
      if (pf.vl) plin = db_lin(pf.vl[t]);
      const float l = pm_l_[t] * plin;
      const float r = pm_r_[t] * plin;
      pm_l_[t] = l;
      pm_r_[t] = r;
      aus_l[t] += l;
      aus_r[t] += r;
      sp = std::max(sp, std::max(std::fabs(l), std::fabs(r)));
    }
    spitze_[ARR_PM] = sp;
  }
  if (abg_ziel(3, 1)) abg_ernte(pm_l_, pm_r_, m);   // 1.10 slice 7: tap, PM post = the export tap (after chain and PM fader)
  if (scope_on()) scope_->capture_point(CDJ_SCOPE_PM, 1, SCOPE_POST, pm_l_, pm_r_, m);   // live tap, PM post
  if (abg_) abg_blockende(m);
  if (exp_) export_blockende(m);   // plan 1.11 T12: the export run takes the PM post point (the same buffers the tap reads)
}

// Gain reduction of the `lim` stages on the PM chain in the last block (what the production master limiter did to the export tap). A stage that did not run in the
// block (switch off, tail) reports nothing.
float Arrangement::pm_limiter_absenkung_db(int* n_stufen) const {
  float summe = 0.0f;
  int n = 0;
  if (snap_) {
    const ArrKette& k = snap_->kette[ARR_KETTE_PM];
    for (int j = 0; j < k.n && j < ARR_KETTE; ++j) {
      const ArrStufe& x = k.st[j];
      if (x.art != ArrInsArt::lim || !x.an) continue;
      const int g = ins_global(x.art, x.slot);
      if (g < 0) continue;
      ++n;
      if (ins_.lief(g)) summe += ins_.gr_db(g);
    }
  }
  if (n_stufen) *n_stufen = n;
  return summe;
}

// Production plan task 8: a pointer course becomes the written value; the pointer is good for one block (bk_ueber_melden takes it first, this catches the quiet path and a block without a sink).
void Arrangement::bk_ueber_nehmen(int m) {
  for (auto& je_slot : bk_ueber_)
    for (BkUeber& u : je_slot)
      if (u.vl) {
        u.wert = u.vl[m - 1];
        u.da = true;
        u.vl = nullptr;
      }
}

// Every block, before auto_geraet(): the written override of a knob goes to the sink of the bk track in that slot. The sink clears its report flag per block, so one report would last one
// block. A lane reported later in the same block overwrites it (the later auto_parameter wins). A slot without a bk instance in the snapshot does nothing.
void Arrangement::bk_ueber_melden(int m) {
  bk_ueber_nehmen(m);
  if (!snap_) return;
  for (int i = 0; i < ARR_SPUREN; ++i) {
    const int slot = bk_slot_[i];
    if (slot < 0 || (!snap_->spur[i].bk && !snap_->spur[i].ext.an)) continue;
    ArrSenke* se = senke_fuer(snap_, i);
    if (!se) continue;
    for (int k = 0; k < BK_UEBER_KNOEPFE; ++k) {
      const BkUeber& u = bk_ueber_[slot][k];
      if (u.da) se->auto_parameter(i, k, u.wert);
    }
  }
}

// Groove machines (S4 controller): a machine track's base value (a live value of POST /maschine/live, the kit of a started cell) ends the written override of that one knob. Until then the override
// (reported every block, wins over the base) would hide both: a controller grip on spur/<slot>/bk/<k> would stay on top of the housing knob and of every later cell kit. Runs on the caller, as
// setze_sofort(), before bk_ueber_melden() of the same block. No bk slot (not a bk track, or beyond the rows) does nothing.
// Rollout: the controller write of the page server (a machine grip is geraet_wert and the live map, no project write any more) relies on this; an older core keeps the row over the housing knob
// until a project write. So restart the core together with the server that carries S4, never the server alone.
void Arrangement::bk_ueber_frei(int spur, int param) {
  if (spur < 0 || spur >= ARR_SPUREN || param < 0 || param >= BK_UEBER_KNOEPFE) return;
  const int slot = bk_slot_[spur];
  if (slot >= 0) bk_ueber_[slot][param] = BkUeber{};
}

// In tausche(): every playback build ends the override (the project value is authoritative again, D11) and numbers the bk tracks of the snapshot being installed (D10).
void Arrangement::bk_ueber_loeschen() {
  for (auto& je_slot : bk_ueber_)
    for (BkUeber& u : je_slot) u = BkUeber{};
}

float Arrangement::feld_ziel(int streifen, int feld) const {
  return wert_ueber(streifen, feld).w;
}

// The value the strip mixes with: the cell envelope while a launcher cell plays one for the field (end value in w, the ramp of this block in vl), else the knob.
Arrangement::Wert Arrangement::wert_ueber(int streifen, int feld) const {
  if (streifen >= 0 && streifen < ARR_SPUREN && feld >= 0 && feld < ARR_FELDER && zell_ueber_[streifen][feld].da && zell_ueber_[streifen][feld].zeile >= 0) {
    Wert w;
    w.w = zell_ueber_[streifen][feld].w;
    w.vl = zell_buf_[zell_ueber_[streifen][feld].zeile];
    return w;
  }
  return w_[streifen][feld];
}

bool Arrangement::huelle_wert(int streifen, int feld, float& w) const {
  if (streifen < 0 || streifen >= ARR_SPUREN || feld < 0 || feld >= ARR_FELDER) return false;
  const ZellUeber& u = zell_ueber_[streifen][feld];
  if (!u.da || u.frei || u.zeile < 0) return false;
  w = u.w;
  return true;
}

void Arrangement::verlaeufe_nachfuehren(int m) {
  bk_ueber_nehmen(m);
  ins_.nachfuehren(m);
  for (int s = 0; s < ARR_STREIFEN; ++s)
    for (int f = 0; f < ARR_FELDER; ++f) {
      Wert& w = w_[s][f];
      if (w.vl) {
        // Automation Slice 1 (D5a point 4): w.w stays the stellwerk or base value, never a lane value; a stellwerk course that ran this block ends in w.w
        // the lane buffer of the strip: a track is its own slot, a return is slot ARR_SPUREN + r (fields 0 and 1), a group slot ARR_AUTO_GRP0 + g (field 0 only: the other
        // fields have no lane); the PM none
        const int slot = streifen_auto_slot(s);
        if (slot >= 0 && f < AUTO_FELDER && w.vl == auto_buf_[slot][f]) {
          if (w.sw_vl) w.w = w.sw_vl[m - 1];
        } else {
          w.w = w.vl[m - 1];
        }
        w.vl = nullptr;
      }
      w.sw_vl = nullptr;
    }
}

}  // namespace cdj

namespace cdj {

// The hall controls of the return strips as the Halls should hold them now (base values). Main thread, kernel not running: the constructor, and the export
// before block 0, so export and playback start with the same Hall settings (P8 a).
void Arrangement::hall_sofort() {
  float hx[ARR_RETURNS][ARR_HALL_PARAM];
  for (int r = 0; r < ARR_RETURNS; ++r)
    for (int k = 0; k < ARR_HALL_PARAM; ++k) hx[r][k] = std::clamp(w_[ARR_RET0 + r][5 + k].w, 0.0f, 1.0f);
  ret_.hall_sofort(hx);
}

}  // namespace cdj

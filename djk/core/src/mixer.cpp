// Mixer als Zuweisungstabelle (mixer.h). Scheibe 25.
#include "cypherdj/mixer.h"
#include "cypherdj/cypher_bk_ffi.h"
#include <cypherdj/dsp/denormal.h>
#include "mixer_intern.h"

#include <cmath>
#include <cstdio>
#include <algorithm>
#include <cmath>
#include <cstring>

namespace cdj {

void Mixer::duck_quellen(float* const* l, float* const* r, const int* stroeme, int ns, int n) noexcept {
  duck_.setze(duck_tiefe_.w, duck_release_.w);   // K2: Werte je Block (Rampen der Tiefe kommen über .w am Blockende)
  if (duck_.ruhig()) return;   // läuft auch nach dem Zurückdrehen auf 0 dB zu Ende (Erholung, endet am Boden 1e-4 in duck.h)
  duck_.block(duck_gain_, n);
  for (int j = 0; j < ns; ++j) {
    const int s = stroeme[j] - 1;
    if (s < 0 || s >= 16 || !l[s] || !r[s]) continue;
    for (int i = 0; i < n; ++i) { l[s][i] *= duck_gain_[i]; r[s][i] *= duck_gain_[i]; }
  }
}

void Mixer::vorhoer_eingang(const float* l, const float* r, int n) noexcept {
  if (n > MIX_BLOCK) n = MIX_BLOCK;
  float* zl = pfl_ein_l_;
  float* zr = pfl_ein_r_;
  for (int i = 0; i < n; ++i) {
    if (!std::isfinite(l[i]) || !std::isfinite(r[i])) { ++nan_treffer_; continue; }   // Review-Kern m4: a NaN of the preview stays with the preview, it must not empty the PFL guard (verarbeite) for every strip
    zl[i] += l[i];
    zr[i] += r[i];
  }
}

void Mixer::produktion_eingang(const float* l, const float* r, int n) noexcept {
  if (n > MIX_BLOCK) n = MIX_BLOCK;
  float* zl = ein_l_[PRODUKTION_ZUG];
  float* zr = ein_r_[PRODUKTION_ZUG];
  for (int i = 0; i < n; ++i) { zl[i] += l[i]; zr[i] += r[i]; }
}

// 1.15 A5a: delay line of the latency account. Reads L samples back, then writes; in place. L >= 1 (the caller skips L = 0).
void Mixer::Leitung::leeren() noexcept {
  std::memset(l, 0, sizeof l);
  std::memset(r, 0, sizeof r);
  pos = 0;
}

void Mixer::Leitung::block(float* xl, float* xr, int n, int latenz) noexcept {
  constexpr int CAP = KANAL_LATENZ_MAX + 1;
  for (int i = 0; i < n; ++i) {
    int lese = pos - latenz;
    if (lese < 0) lese += CAP;
    const float a = l[lese], b = r[lese];
    l[pos] = xl[i];
    r[pos] = xr[i];
    xl[i] = a;
    xr[i] = b;
    if (++pos == CAP) pos = 0;
  }
}

// In front of a delay line: a block that is not finite is cleared (it must not enter the line, where it would come out L samples later
// and keep the master silent for another L). The caller flags the F01 guard of verarbeite() with it.
bool Mixer::vor_leitung_endlich(float* l, float* r, int n) noexcept {
  bool endlich = true;
  for (int i = 0; i < n; ++i) endlich = endlich && std::isfinite(l[i]) && std::isfinite(r[i]);
  if (!endlich) {
    std::memset(l, 0, sizeof(float) * static_cast<size_t>(n));
    std::memset(r, 0, sizeof(float) * static_cast<size_t>(n));
  }
  return endlich;
}

void Mixer::setze_kanal_latenz(int samples) {
  const int neu = std::min(std::max(samples, 0), KANAL_LATENZ_MAX);
  if (neu == kanal_latenz_) return;   // no-op: the lines hold audio in flight
  kanal_latenz_ = neu;
  for (auto& v : bus_verz_) v.leeren();
  summe_verz_.leeren();
  metro_verz_.leeren();
  std::memset(pfl_verz_, 0, sizeof pfl_verz_);
  pfl_verz_pos_ = 0;
}

// Addiert den Ausgang (nach dem Fader) von Kanal k auf sein Ziel: Master mit Crossfader-Gewicht oder Eingang eines
// Busses. Busse gehen immer auf den Master. Ein Zielwechsel blendet über MIX_ZIEL_BLENDE Samples.
void Mixer::route(int k, int n, const float* l, const float* r) {
  const bool bus = ist_bus(k);
  const float* zvl = bus ? nullptr : ziel_[k].vl;
  const float* xsvl = xseite_[k].vl;
  const float* xfvl = xfader_.vl;
  // 1.15 A5a: with the latency account a bus joins the master in bus_sum_ (already delayed by its own line); sources and the buses'
  // inputs keep their targets. bus_sum_ is only cleared and read while kanal_latenz_ > 0.
  const bool in_bus_sum = bus && kanal_latenz_ > 0;
  float* const bsl = in_bus_sum ? bus_sum_l_ : sum_l_;
  float* const bsr = in_bus_sum ? bus_sum_r_ : sum_r_;
  auto ziel_l = [&](int z) { return z == 0 ? bsl : ein_l_[MIX_QUELLEN + z - 1]; };
  auto ziel_r = [&](int z) { return z == 0 ? bsr : ein_r_[MIX_QUELLEN + z - 1]; };
  // FX3 (see mixer.h): a source channel that is assigned, blending or still carrying a weight splits its master share between the master
  // sum and the fx/3 bus input. Every other channel takes the code below bit for bit as before.
  const bool fx3 = !bus && k < MIX_QUELLEN && (fx3_zuw_[k] || fx3_gew_[k] > 0.0f || fx3_rest_[k] > 0);
  // audit U35: the wanted target. A retarget while a blend is open waits until that blend has ended (restarting it from a full swap stepped the weights);
  // the last value set (ziel_[k].w, carried on at the end of every block) is what the channel then moves to, also when the block that set it is over.
  const int ziel_wunsch = bus ? 0 : std::clamp(ganz(ziel_[k].w), 0, static_cast<int>(MIX_BUSSE));
  const bool ziel_offen = !bus && ziel_wunsch != ziel_ist_[k];
  if (!zvl && !xsvl && !xfvl && blende_rest_[k] == 0 && !fx3 && !ziel_offen) {   // ruhig: ein Ziel, ein Gewicht für den ganzen Block
    const int z = bus ? 0 : ziel_ist_[k];
    const float g = z == 0 ? seitengewicht(ganz(xseite_[k].w), xfader_.w) : 1.0f;
    addiere(ziel_l(z), l, n, g);
    addiere(ziel_r(z), r, n, g);
    return;
  }
  for (int i = 0; i < n; ++i) {
    if (!bus && blende_rest_[k] == 0) {
      int zi = zvl ? ganz(zvl[i]) : ziel_wunsch;
      zi = zi < 0 ? 0 : (zi > MIX_BUSSE ? MIX_BUSSE : zi);
      if (zi != ziel_ist_[k]) {
        blende_von_[k] = ziel_ist_[k];
        ziel_ist_[k] = zi;
        blende_rest_[k] = MIX_ZIEL_BLENDE;
      }
    }
    float w_neu = 1.0f, w_alt = 0.0f;
    if (blende_rest_[k] > 0) {
      w_neu = s_kurve(1.0f - static_cast<float>(blende_rest_[k]) / MIX_ZIEL_BLENDE);
      w_alt = 1.0f - w_neu;
      --blende_rest_[k];
    }
    const int xs = ganz(xsvl ? xsvl[i] : xseite_[k].w);
    const float gs = seitengewicht(xs, xfvl ? xfvl[i] : xfader_.w);
    const int z = bus ? 0 : ziel_ist_[k];
    const float gn = w_neu * (z == 0 ? gs : 1.0f);
    if (!fx3) {
      ziel_l(z)[i] += l[i] * gn;
      ziel_r(z)[i] += r[i] * gn;
      if (w_alt > 0.0f) {
        const int za = blende_von_[k];
        const float ga = w_alt * (za == 0 ? gs : 1.0f);
        ziel_l(za)[i] += l[i] * ga;
        ziel_r(za)[i] += r[i] * ga;
      }
      continue;
    }
    // FX3: fa = share of a master contribution that enters the fx/3 bus, fd = share that stays on the master sum. fa + fd = 1 whenever the
    // slot has no graph (never silent); with a graph, fd = 1 - a. While the slot blends (graph set or removed) the not-yet-heard part of the
    // assigned share also stays on the master, with the weight the slot's own blend gives the dry path, so the sum has no hole.
    float a = fx3_zuw_[k] ? 1.0f : 0.0f;
    if (fx3_rest_[k] > 0) {
      const float u = s_kurve(1.0f - static_cast<float>(fx3_rest_[k]) / MIX_ZIEL_BLENDE);
      a = fx3_von_[k] + (a - fx3_von_[k]) * u;
      --fx3_rest_[k];
    }
    fx3_gew_[k] = a;
    const bool slot = send_bk_[0] != nullptr || send_blende_[0] > 0;
    float wd = 1.0f;   // weight of the dry (master) path of the assigned share
    if (slot) {
      float wa = 0.0f;   // weight of the old path of the slot blend, as graph_platz_block computes it
      if (send_blende_[0] > 0) {
        const int rest = send_blende_[0] - i;
        wa = rest > 0 ? static_cast<float>(rest) / MIX_GRAPH_BLENDE : 0.0f;
      }
      wd = (send_bk_[0] ? 0.0f : 1.0f) * (1.0f - wa) + (send_bk_alt_[0] ? 0.0f : 1.0f) * wa;
    }
    const float fa = slot ? a : 0.0f;
    const float fd = (1.0f - a) + a * wd;
    auto an_summe = [&](int ziel, float g) {
      if (ziel != 0) {   // the input of a group bus: FX3 does not touch it
        ziel_l(ziel)[i] += l[i] * g;
        ziel_r(ziel)[i] += r[i] * g;
        return;
      }
      bsl[i] += l[i] * g * fd;
      bsr[i] += r[i] * g * fd;
      if (fa > 0.0f) {
        const float gb = g;
        fx_l_[2][i] += l[i] * gb * fa;
        fx_r_[2][i] += r[i] * gb * fa;
      }
    };
    an_summe(z, gn);
    if (w_alt > 0.0f) {
      const int za = blende_von_[k];
      an_summe(za, w_alt * (za == 0 ? gs : 1.0f));
    }
  }
}

void Mixer::fx3_zuweisung_setze(int kanal, bool an) noexcept {
  if (kanal < 0 || kanal >= MIX_QUELLEN || fx3_zuw_[kanal] == an) return;
  fx3_von_[kanal] = fx3_gew_[kanal];   // continue from the weight reached, also when a blend is interrupted
  fx3_zuw_[kanal] = an;
  fx3_rest_[kanal] = MIX_ZIEL_BLENDE;
}

// Sleep rule of a silent strip. Called in kanal() after the wiring switches of the block are known. NOT a pure query: it keeps the sleep
// state (on falling asleep it zeroes the whole tap buffer once and sets schlaeft_[k]; the caller clears schlaeft_[k] when it runs the
// strip). True = the strip skips its DSP,
// its route and its meters for this block, and the output is bit-equal to running it. All of these must hold at the start of the block:
//  - the input block of the strip is exact zeros;
//  - the strip's last awake block left its tap and its final output exact zeros (stumm_), so PFL, spectrum and the envelope readers of
//    core_signalbox.cpp (they read the tap) see silence; on falling asleep the whole tap buffer is zeroed once (a shorter earlier block
//    could have left stale samples behind the first n);
//  - Kanalzug::ruhig(): no Bahn runs (a knob move by a course, ramp or setze starts one, or flips a switch the wiring below checks, so a
//    moved strip is awake in that block and no smoother has to advance while asleep; setze_sofort starts no Bahn and needs none: it sets
//    the value at once, and with zero input and zero states every gain gives exact zeros), the colour fx makes nothing out of zero, and
//    the isolator / DJ filter states are exactly zero;
//  - the mixer-side holders are idle: compressor, gate, utility, multiband (also its crossfade position and object), graph generator
//    (also its blend), the bus limiter (also its crossfade and warm-up), the BeatFx units of the strip (klingt() is also the condition
//    under which fx_kette() calls them at all), the bus delay ring holds zeros, no target crossfade is open and no per-sample target
//    course (route() would start a crossfade from it);
//  - no meter that decays: the compressor gain reduction, the gate and the limiter are off and reset, which is their rest value; the
//    peak hold of /pegel takes max(peak, 0) so zero changes nothing.
// Kept awake on purpose: strips with a per-sample course on a knob (the Bahn runs).
bool Mixer::schlaf_schritt(int k, int n, bool komp_an, bool gate_an, bool util_an, bool mb_laeuft, bool bk_an, int fzi) {
  if (!schlaf_an_) return false;
  const float* el = ein_l_[k];
  const float* er = ein_r_[k];
  for (int i = 0; i < n; ++i)
    if (!(el[i] == 0.0f && er[i] == 0.0f)) return false;
  if (!schlaeft_[k] && !stumm_[k]) return false;
  if (!kz_[k]->ruhig()) return false;
  if (komp_an || gate_an || util_an || mb_laeuft || bk_an) return false;
  // komp_lief_, gate_lief_ and util_lief_ need no check of their own: komp_an and gate_an stay true until a switched-off stage has faded out and
  // reset itself (their *_lief_ is false then), and util_an already contains util_lief_.
  if (blende_rest_[k] != 0) return false;
  if (k < MIX_QUELLEN && fx3_rest_[k] != 0) return false;   // an FX3 blend only advances while route() runs
  if (k < MIX_QUELLEN && ziel_[k].vl) return false;
  if (fzi >= 0)
    for (int u = 0; u < FX_EINHEITEN; ++u)
      if (fx_kanal_[u][fzi].klingt()) return false;
  if (ist_bus(k)) {
    const int b = k - MIX_QUELLEN;
    if (mb_lief_[b] || mb_pos_[b] != 0) return false;
    if (lim_[b] && (ganz(wz_wert(k, V_LIM + LM_AN, n)) == 1 || lim_lief_[b] || lim_pos_[b] != 0 || lim_warm_[b] != 0)) return false;
    // The bus delay ring is a holder of its own, NOT covered by ruhig(): the ring is written after the whole strip (colour fx, fader, ...) and is up
    // to KANAL_LATENZ_MAX = 2062 samples long. NOISE colour makes sound from zero input behind the isolator, so on a bus that was never fed the
    // filter states stay exactly zero while the ring holds noise; the output stays zero for the whole latency, so stumm_ and ruhig() are both
    // true and without this check the bus would sleep and the noise in the ring would be lost (test_mixer_schlaf case 13 turns red, see
    // ~/messungen/2026-11-06-mehrkern-s1-s2/final-fix/halter-mutanten-3.txt; the first note there, "equivalent", was wrong).
    if (kanal_latenz_ > 0 && !schlaeft_[k]) {   // asleep already: the ring was zero then and nothing writes to it
      const Leitung& v = bus_verz_[b];
      for (int i = 0; i <= KANAL_LATENZ_MAX; ++i)
        if (!(v.l[i] == 0.0f && v.r[i] == 0.0f)) return false;
    }
  }
  if (!schlaeft_[k]) {   // falling asleep: the tap reads silence from now on
    for (int c = 0; c < 2; ++c) std::memset(kz_[k]->abgriff_schreibbar(c), 0, sizeof(float) * dsp::kMaxFrames);
    schlaeft_[k] = true;
  }
  return true;
}

// The part of a strip in front of its effect chain: the switches of this block, the sleep of a silent strip, and for a strip with anything in front of
// the fader the tools up to the chain, on the tap. It reads the inputs of the strips and the state of strip k only, never what another strip computed in
// this block, so the fronts of several strips may run before the first strip is finished (chains_start). extra: a share waits for the fader (a3, rk).
Mixer::Front Mixer::kanal_front(int k, int n, int fzi, bool extra) {
  // SOUND COLOR FX: Art (own type of the strip, or the global one while the own value is -1) und PARAMETER (global; Werte am Blockende wie duck/*), Echozeit aus dem Tempo der Uhr
  const int art_eigen = ganz(color_art_k_[k].w);
  kz_[k]->setze_color(art_eigen >= 0 ? art_eigen : ganz(color_art_.w), color_param_.w, fx_bps_ > 0.0 ? 1.0 / fx_bps_ : 0.0);
  const bool komp_an = k < MIX_QUELLEN && ganz(komp_w_[k][0].w) == 1;
  // Compressor and gate fade when they are switched (komp_block, gate_block): a stage switched off runs on until the tap is dry again.
  if (k < MIX_QUELLEN && !gelaufen_) komp_pos_[k] = komp_an ? STUFE_BLENDE_SAMPLES : 0;
  const bool komp_laeuft = komp_an || (k < MIX_QUELLEN && komp_pos_[k] > 0);
  const bool bk_an = k < MIX_GRAPH_KANAELE && chain_[k].occupied();   // any graph in the effect chain of this place
  const bool bk_wach = bk_an && chain_[k].awake();                    // ... and one of them has to be computed
  // 1.15 A3: gate (sources) and utility (sources and buses). Bypass = the object is not called, and it is reset on the way back (D6):
  // the gate on gate/an 0, the utility once its values are neutral and its ramps are over.
  const bool gate_hat = k < MIX_QUELLEN && gate_[k];   // kanal() also runs for the buses 14..17: gate_[] has MIX_QUELLEN elements
  const bool gate_an = gate_hat && ganz(wz_wert(k, V_GATE + G_AN, n)) == 1;
  if (gate_hat && !gelaufen_) gate_pos_[k] = gate_an ? STUFE_BLENDE_SAMPLES : 0;
  const bool gate_laeuft = gate_an || (gate_hat && gate_pos_[k] > 0);
  dsp::UtilityParameter up;
  const bool util_nicht_neutral = util_[k] && util_gefordert(k, n, up);
  const bool util_an = util_nicht_neutral || (util_[k] && util_lief_[k]);
  // 1.15 A4: multiband on the buses (k = 14..17); the guard keeps a source index away from mb_[] (k - MIX_QUELLEN would be negative)
  const bool mb_hat = ist_bus(k) && mb_[k - MIX_QUELLEN];
  const bool mb_an = mb_hat && ganz(wz_wert(k, V_MB + M_AN, n)) == 1;
  const bool mb_laeuft = mb_hat && (mb_an || mb_pos_[k - MIX_QUELLEN] > 0);
  if (!extra && schlaf_schritt(k, n, komp_laeuft, gate_laeuft, util_an, mb_laeuft, bk_wach, fzi)) {
    if (bk_an) chain_[k].idle(chain_block(k, n));   // the sleeping graphs of the chain count the time
    // Silent strip, every holder idle: tap, PFL, spectrum, sends, peak, route would all add exact zeros (schlaf_schritt).
    schlaf_bloecke_.store(schlaf_bloecke_.load(std::memory_order_relaxed) + 1, std::memory_order_relaxed);   // one writer
    if (k < MIX_QUELLEN) {   // recorder taps: aus_l_ still holds the strip that ran before, the recording of a silent strip is zeros (both points)
      if (mt_hinter_ >> k & 1u) {
        std::memset(mt_hinter_l_[k], 0, sizeof(float) * static_cast<size_t>(n));
        std::memset(mt_hinter_r_[k], 0, sizeof(float) * static_cast<size_t>(n));
      }
      if (mt_vor_ >> k & 1u) {
        std::memset(mt_vor_l_[k], 0, sizeof(float) * static_cast<size_t>(n));
        std::memset(mt_vor_r_[k], 0, sizeof(float) * static_cast<size_t>(n));
      }
    }
    return Front::asleep;
  }
  schlaeft_[k] = false;
  if (!(komp_laeuft || bk_an || gate_laeuft || util_an || mb_laeuft || (fzi >= 0 && routing_ == ROUTING_INSERT))) return Front::plain;
  // Utility, Gate (1.15 A3, D1), Kompressor (2026-10-11), Baukasten-Graph (S3c, D3) und Insert-FX (Ohr T17) sitzen vor dem Fader
  // auf dem Abgriff, in dieser Reihenfolge; die Teilung vor/nach ist bitgleich zu verarbeite (test_kanalzug_teilung)
  kz_[k]->verarbeite_vor(ein_l_[k], ein_r_[k], n);
  if (util_an) util_block(k, n, up, !util_nicht_neutral);
  if (gate_laeuft) gate_block(k, n, gate_an);
  if (komp_laeuft) komp_block(k, n, komp_an);
  if (mb_laeuft) mb_block(k, n, mb_an, kz_[k]->abgriff_schreibbar(0), kz_[k]->abgriff_schreibbar(1));
  return Front::tap;
}

void Mixer::kanal(int k, int n) {
  dsp::KanalzugAusgang aus;
  aus.haupt_l = aus_l_;
  aus.haupt_r = aus_r_;
  for (int s = 0; s < dsp::kAnzahlSends; ++s) {
    aus.send_l[s] = fx_l_[s];
    aus.send_r[s] = fx_r_[s];
  }
  const bool a3 = k < MIX_QUELLEN && arr3_da_[k];   // loop lane strip K4: a diverted FX 3 share waits for this strip's fader
  if (a3) {
    aus.zus_ein_l = arr3_l_[k];
    aus.zus_ein_r = arr3_r_[k];
    aus.zus_aus_l = arr3_aus_l_;
    aus.zus_aus_r = arr3_aus_r_;
  }
  const bool rk = k < MIX_QUELLEN && (rack_da_[k][0] || rack_da_[k][1]);   // W2-G: a stream send share waits for this strip's trim and fader
  if (rk) {
    for (int q = 0; q < 2; ++q) {
      if (!rack_da_[k][q]) continue;
      aus.zus2_ein_l[q] = rack_l_[k][q];
      aus.zus2_ein_r[q] = rack_r_[k][q];
      aus.zus2_aus_l[q] = rack_aus_l_[q];
      aus.zus2_aus_r[q] = rack_aus_r_[q];
    }
  }
  const int fzi = fx_ziel_index(k);
  const bool ahead = k < MIX_QUELLEN && chain_ahead_[k];   // chains_start() has run the front, the chain is on a worker or waits for one
  const Front front = ahead ? Front::tap : kanal_front(k, n, fzi, a3 || rk);
  if (front == Front::asleep) return;
  if (front == Front::tap) {
    if (ahead) chain_finish(k);
    else if (k < MIX_GRAPH_KANAELE && chain_[k].occupied()) chain_run(k, kz_[k]->abgriff_schreibbar(0), kz_[k]->abgriff_schreibbar(1), n);
    if (fzi >= 0 && routing_ == ROUTING_INSERT) fx_kette(fzi, kz_[k]->abgriff_schreibbar(0), kz_[k]->abgriff_schreibbar(1), n);
    kz_[k]->verarbeite_nach(n, aus);
    if (fzi >= 0 && routing_ != ROUTING_INSERT) fx_kette(fzi, aus_l_, aus_r_, n);   // Post Fader wie unten
  } else {
    kz_[k]->verarbeite(ein_l_[k], ein_r_[k], n, aus);
    if (fzi >= 0) fx_kette(fzi, aus_l_, aus_r_, n);   // AUFTRAG 2026-09-28: Post Fader, nach dem Fader
  }
  const float* al = kz_[k]->abgriff(0);
  const float* ar = kz_[k]->abgriff(1);
  if (const float* pvl = pfl_[k].vl) {
    for (int i = 0; i < n; ++i)
      if (pvl[i] >= 0.5f) {
        pfl_l_[i] += al[i];
        pfl_r_[i] += ar[i];
      }
  } else if (pfl_[k].w >= 0.5f) {
    addiere(pfl_l_, al, n, 1.0f);
    addiere(pfl_r_, ar, n, 1.0f);
  }
  if (k < MIX_QUELLEN) {  // /pegel: peak after the fader, the containers (K4: the streams report from their buffers, strom/<n>; K9: the hidden production strip reports nothing)
    float sp = spitze_[k];
    for (int i = 0; i < n; ++i) sp = std::max(sp, std::max(std::fabs(aus_l_[i]), std::fabs(aus_r_[i])));
    spitze_[k] = sp;
    if (mt_hinter_ >> k & 1u) {   // recorder tap (kanal-export): what /pegel reads, behind the fader and the inserts, in front of route() and so in front of the crossfader
      std::memcpy(mt_hinter_l_[k], aus_l_, sizeof(float) * static_cast<size_t>(n));
      std::memcpy(mt_hinter_r_[k], aus_r_, sizeof(float) * static_cast<size_t>(n));
    }
    if (mt_vor_ >> k & 1u) {   // R-P2: the strip signal complete except the fader (what PFL reads): behind trim, EQ, kill, filter and the inserts that sit in front of the fader
      std::memcpy(mt_vor_l_[k], al, sizeof(float) * static_cast<size_t>(n));
      std::memcpy(mt_vor_r_[k], ar, sizeof(float) * static_cast<size_t>(n));
    }
  }
  // 1.15 A5a (D8 a): a bus runs through a delay of L after its whole strip (after verarbeite_nach, its sends were taken before). A
  // non-finite sample is caught here, before it enters the line (it would come out L samples later and keep the master silent for
  // another L): the block is cleared and the F01 guard of verarbeite() does the rest. Only buses own a line: k - MIX_QUELLEN is
  // in range only behind the k >= MIX_QUELLEN test.
  if (kanal_latenz_ > 0 && ist_bus(k)) {
    if (!vor_leitung_endlich(aus_l_, aus_r_, n)) latenz_nan_ = true;
    const int b = k - MIX_QUELLEN;
    // 1.15 A5b (D1, D7): the channel limiter sits behind the fader and the sends (they were taken in verarbeite_nach), in front of route. The bus
    // always runs through its delay of L, so lim/an 0 is a pure delay and the limiter's crossfade is time-aligned (both sides have latency L).
    const bool lim_hat = lim_[b] != nullptr;
    const bool lim_an = lim_hat && ganz(wz_wert(k, V_LIM + LM_AN, n)) == 1;
    const bool lim_laeuft = lim_hat && (lim_an || lim_lief_[b]);
    if (lim_laeuft) {
      std::memcpy(lim_ein_l_, aus_l_, sizeof(float) * static_cast<size_t>(n));
      std::memcpy(lim_ein_r_, aus_r_, sizeof(float) * static_cast<size_t>(n));
    }
    bus_verz_[b].block(aus_l_, aus_r_, n, kanal_latenz_);
    if (lim_laeuft) lim_block(k, n, lim_an, lim_ein_l_, lim_ein_r_, aus_l_, aus_r_);
  }
  {   // sleep bookkeeping: did this awake block leave the tap and the final output exact zeros?
    bool still = true;
    const float* tl = kz_[k]->abgriff(0);
    const float* tr = kz_[k]->abgriff(1);
    for (int i = 0; i < n && still; ++i)
      still = tl[i] == 0.0f && tr[i] == 0.0f && aus_l_[i] == 0.0f && aus_r_[i] == 0.0f;
    stumm_[k] = still && !(a3 || rk);
  }
  route(k, n, aus_l_, aus_r_);
  if (a3) {
    arr3_route(k, n);
    arr3_da_[k] = false;
  }
  if (rk) {
    rack_route(k, n);
    rack_da_[k][0] = rack_da_[k][1] = false;
  }
}

// Strudel machine W2-G: the stream send shares of container strip k after the strip's trim and fader (rack_aus_*, done by the Kanalzug) times the crossfader weight of the strip, as route() weights a master
// share (a group bus target: weight 1). They land in the send bus input only while a graph sits on that bus; without one they are dropped (a send is not a master contribution).
void Mixer::rack_route(int k, int n) noexcept {
  const float* xsvl = xseite_[k].vl;
  const float* xfvl = xfader_.vl;
  const bool master = ziel_ist_[k] == 0;
  for (int q = 0; q < 2; ++q) {
    if (!rack_da_[k][q] || !send_graph_da(q)) continue;
    for (int i = 0; i < n; ++i) {
      const float gs = master ? seitengewicht(ganz(xsvl ? xsvl[i] : xseite_[k].w), xfvl ? xfvl[i] : xfader_.w) : 1.0f;
      fx_l_[2 + q][i] += rack_aus_l_[q][i] * gs;
      fx_r_[2 + q][i] += rack_aus_r_[q][i] * gs;
    }
  }
}

// Loop lane strip K4: the diverted share of an arrangement track after the strip's fader (arr3_aus_*, done by the Kanalzug) times the crossfader weight of the strip, as route() weights a master share.
void Mixer::arr3_route(int k, int n) noexcept {
  const float* xsvl = xseite_[k].vl;
  const float* xfvl = xfader_.vl;
  const int z = std::clamp(ziel_ist_[k], 0, static_cast<int>(MIX_BUSSE));
  const bool slot = fx3_graph_da();
  for (int i = 0; i < n; ++i) {
    const float gs = z == 0 ? seitengewicht(ganz(xsvl ? xsvl[i] : xseite_[k].w), xfvl ? xfvl[i] : xfader_.w) : 1.0f;
    const float l = arr3_aus_l_[i] * gs, r = arr3_aus_r_[i] * gs;
    if (z != 0) {   // a group bus target: FX 3 does not touch it, the share joins that bus input like the rest of the strip
      ein_l_[MIX_QUELLEN + z - 1][i] += l;
      ein_r_[MIX_QUELLEN + z - 1][i] += r;
    } else if (slot) {
      fx_l_[2][i] += l;
      fx_r_[2][i] += r;
    } else {   // no graph on fx/3: never silent, the share stays on the master sum
      sum_l_[i] += l;
      sum_r_[i] += r;
    }
  }
}

// FX1 (u = 0) vor FX2 (u = 1), seriell, auf dem Signal in place
void Mixer::fx_kette(int fzi, float* l, float* r, int n) noexcept {
  for (int u = 0; u < FX_EINHEITEN; ++u)
    if (fx_kanal_[u][fzi].klingt()) fx_kanal_[u][fzi].block(l, r, n, fx_beat0_, fx_bps_);
}

void Mixer::fx_routing_setze(int routing) noexcept {
  routing = routing == ROUTING_INSERT ? ROUTING_INSERT : ROUTING_POST_FADER;
  if (routing == routing_ziel_) return;
  routing_ziel_ = routing;
  if (routing_wechsel_) return;   // die Blende läuft schon, sie endet auf dem neuen Ziel
  routing_wechsel_ = true;
  for (int u = 0; u < FX_EINHEITEN; ++u)
    for (int i = 0; i < FX_ZIELE; ++i) fx_kanal_[u][i].pause();   // gleiten auf 0; jede Einheit klingt weiter, bis sie 0 hat
}

void Mixer::fx_routing_fortschritt() noexcept {
  if (!routing_wechsel_) return;
  for (int u = 0; u < FX_EINHEITEN; ++u)
    for (int i = 0; i < FX_ZIELE; ++i)
      if (!fx_kanal_[u][i].pausiert()) return;
  routing_ = routing_ziel_;   // alle bei 0 und geleert: hier ist der Weg neutral (g·x auf beiden Wegen)
  routing_wechsel_ = false;
  for (int u = 0; u < FX_EINHEITEN; ++u)
    for (int i = 0; i < FX_ZIELE; ++i) fx_kanal_[u][i].weiter();   // zurück auf ihr gesetztes Wet
}

int Mixer::fx_ziel_index(int kanal) noexcept { return kanal >= 0 && kanal < FX_ZIELE ? kanal : -1; }   // K9: the target index is the container index

void Mixer::fx_einheit_setze(int einheit, int art, double beats, float wet, float param1, double param2,
                             double param3, bool an) noexcept {
  fx_art_[einheit] = art;
  fx_beats_[einheit] = beats;
  fx_wet_[einheit] = wet;
  fx_param1_[einheit] = param1;
  fx_param2_[einheit] = param2;   // reserviert, nicht an BeatFx weitergereicht
  fx_param3_[einheit] = param3;   // reserviert, nicht an BeatFx weitergereicht
  fx_an_[einheit] = an;
  for (int i = 0; i < FX_ZIELE; ++i) fx_kanal_[einheit][i].setze(art, beats, wet, param1, an && fx_zuw_[einheit][i]);
  fx_master_[einheit].setze(art, beats, wet, param1, an && fx_master_zuw_[einheit]);
}

int Mixer::color_art_ganz() const noexcept { return ganz(color_art_.w); }

// Zuweisung ab schließt nur den Eingang der Instanz: die Fahne klingt aus (Andreas 2026-09-28).
void Mixer::fx_zuweisung_setze(int einheit, int kanal, bool an) noexcept {
  if (einheit == FX3_EINHEIT) {   // FX3 is the insert on fx/3, not a BeatFx unit
    fx3_zuweisung_setze(kanal, an);
    return;
  }
  if (einheit < 0 || einheit >= FX_EINHEITEN) return;
  if (kanal == FX_MASTER) {
    fx_master_zuw_[einheit] = an;
    fx_master_[einheit].setze(fx_art_[einheit], fx_beats_[einheit], fx_wet_[einheit], fx_param1_[einheit],
                              an && fx_an_[einheit]);
    return;
  }
  const int i = fx_ziel_index(kanal);
  if (i < 0) return;   // der Kern hat schon geprüft; ohne Wirkung statt eines ungültigen Zugriffs
  fx_zuw_[einheit][i] = an;
  fx_kanal_[einheit][i].setze(fx_art_[einheit], fx_beats_[einheit], fx_wet_[einheit], fx_param1_[einheit],
                              an && fx_an_[einheit]);
}

bool Mixer::fx_zugewiesen(int einheit, int kanal) const noexcept {
  if (einheit == FX3_EINHEIT) return fx3_zugewiesen(kanal);
  if (einheit < 0 || einheit >= FX_EINHEITEN) return false;
  if (kanal == FX_MASTER) return fx_master_zuw_[einheit];
  const int i = fx_ziel_index(kanal);
  return i >= 0 && fx_zuw_[einheit][i];
}

const BeatFx& Mixer::beatfx(int einheit, int kanal) const noexcept {
  if (kanal == FX_MASTER) return fx_master_[einheit];
  const int i = fx_ziel_index(kanal);
  return fx_kanal_[einheit][i < 0 ? 0 : i];
}

void Mixer::verarbeite(int n, float* ml, float* mr, float* cl, float* cr) {
  if (n < 1) return;
  if (n > MIX_BLOCK) n = MIX_BLOCK;
  const size_t b = sizeof(float) * static_cast<size_t>(n);
  spek_blockanfang(n);   // 1.15 A7b: spectrum selector, first thing in a block
  fx_routing_fortschritt();    // Ohr T17: eine fertige Blende vollenden, bevor der erste Kanal rechnet
  std::memset(sum_l_, 0, b);   // Scheibe 25: der Master-Eingang (Prüfklick Z1) kommt erst hinter dem Limiter dazu
  std::memset(sum_r_, 0, b);
  std::memset(pfl_l_, 0, b);
  std::memset(pfl_r_, 0, b);
  if (kanal_latenz_ > 0) {
    std::memset(bus_sum_l_, 0, b);
    std::memset(bus_sum_r_, 0, b);
  }
  for (int s = 0; s < dsp::kAnzahlSends; ++s) {
    std::memset(fx_l_[s], 0, b);
    std::memset(fx_r_[s], 0, b);
  }
  chains_start(n);
  for (int k = 0; k < MIX_QUELLEN; ++k) { kanal(k, n); spek_abgriff(k, n); }   // Quellen zuerst: sie füllen die Bus-Eingänge; 1.15 A7b: spectrum tap right after the channel
  chains_join();
  kanal(PRODUKTION_ZUG, n);   // K9: the hidden production strip runs behind the containers and in front of the buses (it routes to the master only)
  for (int k = MIX_QUELLEN; k < MIX_KANAELE; ++k) { kanal(k, n); spek_abgriff(k, n); }
  gelaufen_ = true;   // from here on a compressor or gate that is switched fades
  // K2 Slice 2: Rückweg fx/2 = Hall. Send 2 aller Kanäle (nach dem Fader) → Hall → mal fx/2/rueckweg → Summe.
  // Der Hall (bis 2026-10-11 Faust zita, rauschte bei Stille mit ~1e-20) darf erst rechnen und in die Summe, wenn
  // ein Send ihn gespeist hat (Vorgaben: Master bitgleich zu vorher), und läuft weiter, bis der Eingang länger still
  // war als seine längste Rückkopplungsleitung (32768 Samples, daher 65536 mit Reserve) UND der Nachhall unter 1e-9
  // (−180 dBFS) liegt (sonst bräche ein laufender Nachhall ab).
  {
    const Wert& rw = fx_rueck_[1];
    bool speist = false;
    for (int i = 0; i < n && !speist; ++i) speist = fx_l_[1][i] != 0.0f || fx_r_[1][i] != 0.0f;
    if (speist) {
      hall_wach_ = true;
      hall_ruhe_ = 0;
    }
    if (hall_wach_) {
      hall_->block(fx_l_[1], fx_r_[1], hall_l_, hall_r_, n);
      if (!speist && hall_ruhe_ < HALL_RUHE_MAX) hall_ruhe_ += n;   // nur im Wachen gezählt, dazu gesättigt (kein int-Überlauf)
      float spitze = 0.0f;
      for (int i = 0; i < n; ++i) {
        const float g = lin(rw.vl ? rw.vl[i] : rw.w);
        sum_l_[i] += hall_l_[i] * g;
        sum_r_[i] += hall_r_[i] * g;
        spitze = std::fmax(spitze, std::fmax(std::fabs(hall_l_[i]), std::fabs(hall_r_[i])));
      }
      if (hall_ruhe_ > 65536 && spitze < 1e-9f) {
        hall_wach_ = false;
        hall_ruhe_ = 0;
      }
    }
  }
  for (int s = 0; s < MIX_SENDS_GRAPH; ++s) send_rueckweg(s, n);   // S6: fx/3, fx/4 returns, after the hall, before the master FX
  // 1.15 A5a (D8 b): the merge. Everything in sum_ so far (direct sources, hall return, send-graph returns) is delayed by L and the
  // buses (already delayed) are added, just before the master FX; the ear tap master_summe_l() reads after it.
  if (kanal_latenz_ > 0) {
    if (!vor_leitung_endlich(sum_l_, sum_r_, n)) latenz_nan_ = true;
    summe_verz_.block(sum_l_, sum_r_, n, kanal_latenz_);
    addiere(sum_l_, bus_sum_l_, n, 1.0f);
    addiere(sum_r_, bus_sum_r_, n, 1.0f);
  }
  if (chain_[CHAIN_MASTER].occupied()) chain_run(CHAIN_MASTER, sum_l_, sum_r_, n);   // master chain: on the sum, after the latency merge, before the master FX
  for (int u = 0; u < FX_EINHEITEN; ++u)   // Master-Summe vor master/pegel, seriell FX1 vor FX2
    if (fx_master_[u].klingt()) fx_master_[u].block(sum_l_, sum_r_, n, fx_beat0_, fx_bps_);

  if (kanal_latenz_ > 0) {   // 1.15 A5a (D8 c): own delay of L
    if (!vor_leitung_endlich(summe_ein_l_, summe_ein_r_, n)) latenz_nan_ = true;
    metro_verz_.block(summe_ein_l_, summe_ein_r_, n, kanal_latenz_);
  }
  addiere(sum_l_, summe_ein_l_, n, 1.0f);   // D1 K1: Metronom, Ziel master, vor Kleber und Limiter
  addiere(sum_r_, summe_ein_r_, n, 1.0f);
  addiere(pfl_l_, pfl_ein_l_, n, 1.0f);     // D1 K1: Metronom, Ziel cue
  addiere(pfl_r_, pfl_ein_r_, n, 1.0f);

  // Audit F01 (zweite Linie): ein NaN/Inf aus irgendeiner Quelle oder aus einem Zustand (SVF, Rückkopplung, Faust)
  // bliebe in den Filterzuständen und machte Master und Cue bis zum Neustart still. Ist die Summe oder PFL nicht
  // endlich: dieser Block still, alle Zustände leer, gezählt. Selten; das Leeren der Beat-FX-Leitungen ist dann teuer
  // (F45), aber ein Block Aufwand schlägt einen stillen Abend.
  {
    bool endlich = true;
    for (int i = 0; i < n; ++i)
      endlich = endlich && std::isfinite(sum_l_[i]) && std::isfinite(sum_r_[i]) && std::isfinite(pfl_l_[i]) &&
                std::isfinite(pfl_r_[i]);
    endlich = endlich && !latenz_nan_;   // 1.15 A5a: a bus strip was not finite (caught in front of its delay line)
    latenz_nan_ = false;
    if (!endlich) {
      std::memset(sum_l_, 0, b);
      std::memset(sum_r_, 0, b);
      std::memset(pfl_l_, 0, b);
      std::memset(pfl_r_, 0, b);
      for (auto& v : bus_verz_) v.leeren();
      summe_verz_.leeren();
      metro_verz_.leeren();
      if (kanal_latenz_ > 0) {   // at L = 0 the PFL ring stays as it was (bit-identical to before the account)
        std::memset(pfl_verz_, 0, sizeof pfl_verz_);
        pfl_verz_pos_ = 0;
      }
      for (auto& kz : kz_) kz->zustaende_leeren();
      for (auto& kp : komp_) kp->leeren();
      for (int b = 0; b < MIX_BUSSE; ++b) lim_zuruecksetzen(b);   // 1.15 A5b
      for (auto& u : util_) if (u) u->leeren();    // 1.15 A3: a NaN may sit in an IIR state of the tools
      for (int k = 0; k < MIX_QUELLEN; ++k)
        if (gate_[k]) {
          gate_[k]->leeren();
          gate_lief_[k] = false;   // the next gate_block() restarts it OPEN, as after switching on
        }
      for (int b = 0; b < MIX_BUSSE; ++b)
        if (mb_[b]) {   // 1.15 A4: a NaN may sit in the filter states; fresh state, the crossfade starts again (D7, 480 samples)
          mb_[b]->leeren();
          mb2_[b]->leeren();
          mb_lief_[b] = false;
          mb_pos_[b] = 0;
          mb_gb_an_[b] = false;
          mb_gpos_[b] = 0;
          mb_gwarm_[b] = 0;
          mb_gwarm_ges_[b] = 0;
          mb_gbasis_[b] = 0;
        }
      hall_->leeren();
      hall_wach_ = false;
      hall_ruhe_ = 0;
      kleber_->leeren();
      kleber_lief_ = false;
      for (int u = 0; u < FX_EINHEITEN; ++u) {
        fx_master_[u].leeren();
        for (int i = 0; i < FX_ZIELE; ++i) fx_kanal_[u][i].leeren();
      }
      ++nan_treffer_;
    }
  }

  spek_master(n);   // 1.15 A7b: spectrum tap 19, the master sum (the level of the ear tap master_summe_l())

  // K2 Slice 3: Summen-Kompressor 2:1 ("Kleber") auf der Summe nach der Master-FX und dem Hall-Rückweg, vor master/pegel.
  // master/kleber a ist seine SCHWELLE: schwelle_db = 6 − 36·a auf dem Detektor |L|+|R| (a = 0: +60 dB, unerreichbar, auch bei heißer Summe: |L|+|R| reicht bis +12 dB; Faust
  // glättet die Schwelle mit si.smoo, ein Verlauf braucht keine Sample-Genauigkeit: es zählt sein Wert am Blockende).
  // Voll nass. sum_ selbst bleibt unangetastet: master_summe_l()/r() ist der Ohr-Abgriff (Kanal 14, „gleiche Stufe wie
  // ein Kanal bei Fader 0“) und sieht den Kleber nicht, sonst kippte das Hörschein-Urteil (±3 dB).
  // Nie eingeschaltet (a = 0, Kleber leer): übersprungen, master/pegel liest direkt sum_ (bitgleich, ohne Kopie;
  // test_mixer, test_limiter25). Ausschalten ohne Knack: bei a = 0 rechnet der Kleber mit Schwelle +60 weiter, bis über
  // einen ganzen Block |aus − ein| ≤ 1e-6·|ein| gilt (die Schwelle gleitet hoch, der Gain erholt sich über den Release);
  // erst dann wird er geleert und übersprungen. Auch bei Eingang exakt 0 wird er geleert (Subnormale: 6 statt 0,8 µs je
  // Block; der Ausgang ist dann exakt 0).
  const float a_kleber = master_kleber_.vl ? master_kleber_.vl[n - 1] : master_kleber_.w;
  const float* sl = sum_l_;
  const float* sr = sum_r_;
  const bool kleber_rechnet = a_kleber > 0.0f || kleber_lief_;
  if (kleber_rechnet) {
    kleber_->setze_schwelle(a_kleber > 0.0f ? 6.0f - 36.0f * a_kleber : KLEBER_AUS_DB);
    std::memcpy(nk_l_, sum_l_, b);
    std::memcpy(nk_r_, sum_r_, b);
    kleber_->block(nk_l_, nk_r_, n);
    float ein_max = 0.0f, diff = 0.0f;
    for (int i = 0; i < n; ++i) {
      ein_max = std::fmax(ein_max, std::fmax(std::fabs(sum_l_[i]), std::fabs(sum_r_[i])));
      diff = std::fmax(diff, std::fmax(std::fabs(nk_l_[i] - sum_l_[i]), std::fabs(nk_r_[i] - sum_r_[i])));
    }
    sl = nk_l_;
    sr = nk_r_;
    kleber_lief_ = true;
    if (ein_max == 0.0f || (a_kleber <= 0.0f && diff <= 1e-6f * ein_max)) {
      kleber_->leeren();
      kleber_lief_ = false;
    }
  }
  nk_pl_ = sl;
  nk_pr_ = sr;

  // Master: Summe nach Kleber · master/pegel
  if (const float* v = master_pegel_.vl) {
    for (int i = 0; i < n; ++i) {
      const float g = lin(v[i]);
      ml[i] = sl[i] * g;
      mr[i] = sr[i] * g;
    }
  } else {
    const float g = lin(master_pegel_.w);
    for (int i = 0; i < n; ++i) {
      ml[i] = sl[i] * g;
      mr[i] = sr[i] * g;
    }
  }
  // Voice channel (voice.h): music ducked, voice added, both in front of the master limiter, so the limiter ceiling holds
  // for the sum. Off (stimme_eingang 0, the default): skipped, the master stays bit-identical.
  if (stimme_.an()) {
    for (int i = 0; i < n; ++i) stimme_mg_[i] = lin(master_pegel_.vl ? master_pegel_.vl[i] : master_pegel_.w);
    stimme_.block(stimme_ein_l_, stimme_ein_r_, ml, mr, stimme_mg_, n);
  }
  // Master-Limiter (Scheibe 14) am Ende des Masters; dahinter der Prüfklick master mit master/pegel, wie vorher in der
  // Summe (bitgleich, solange nur er klingt: (0 + k)·g = k·g), aber ohne Vorhalt (F19)
#ifndef CYPHERDJ_MUTATION_OHNE_LIMITER
  limiter_->verarbeite(ml, mr, n);
  const int vh = limiter_->vorhalt_samples();
#else
  const int vh = 0;  // Fehlerfall der Abnahme: Master ohne Limiter
#endif
  for (int i = 0; i < n; ++i) {
    const float g = lin(master_pegel_.vl ? master_pegel_.vl[i] : master_pegel_.w);
    ml[i] += master_ein_l_[i] * g;
    mr[i] += master_ein_r_[i] * g;
  }
  // PFL um denselben Vorhalt verzögern (ADR 008 Punkt 3: der Cue hört den Master so, wie der Saal ihn hört)
  const int pfl_verz = vh + kanal_latenz_;   // 1.15 A5a (D8 d): the PFL delay is the master's, look-ahead plus latency account
  if (pfl_verz > 0) {
    const int cap = PFL_RING;
    for (int i = 0; i < n; ++i) {
      int lese = pfl_verz_pos_ - pfl_verz;
      if (lese < 0) lese += cap;
      const float l = pfl_verz_[0][lese], r = pfl_verz_[1][lese];
      pfl_verz_[0][pfl_verz_pos_] = pfl_l_[i];
      pfl_verz_[1][pfl_verz_pos_] = pfl_r_[i];
      pfl_l_[i] = l;
      pfl_r_[i] = r;
      if (++pfl_verz_pos_ == cap) pfl_verz_pos_ = 0;
    }
  }
  // Cue: PFL gegen Master (cue/mix), Split, cue/pegel
  for (int i = 0; i < n; ++i) {
    const float mix = cue_mix_.vl ? cue_mix_.vl[i] : cue_mix_.w;
    const float g_pfl = 0.5f * (1.0f - mix), g_main = 0.5f * (1.0f + mix);
    const float mc = (master_pfl_.vl ? master_pfl_.vl[i] : master_pfl_.w) >= 0.5f ? 1.0f : 0.0f;   // MASTER CUE
    float hl = (pfl_l_[i] + mc * ml[i]) * g_pfl + ml[i] * g_main;
    float hr = (pfl_r_[i] + mc * mr[i]) * g_pfl + mr[i] * g_main;
    if ((cue_split_.vl ? cue_split_.vl[i] : cue_split_.w) >= 0.5f) {
      const float kopf = 0.5f * (hl + hr);
      hr = 0.5f * (ml[i] + mr[i]);
      hl = kopf;
    }
    const float g = lin(cue_pegel_.vl ? cue_pegel_.vl[i] : cue_pegel_.w);
    cl[i] = hl * g;
    cr[i] = hr * g;
  }

  {  // /pegel: Spitzen von Master (wie im Ring) und Cue
    float sm = spitze_[PEGEL_MASTER], sc = spitze_[PEGEL_CUE];
    for (int i = 0; i < n; ++i) {
      sm = std::max(sm, std::max(std::fabs(ml[i]), std::fabs(mr[i])));
      sc = std::max(sc, std::max(std::fabs(cl[i]), std::fabs(cr[i])));
    }
    spitze_[PEGEL_MASTER] = sm;
    spitze_[PEGEL_CUE] = sc;
  }
  // Eingänge leeren, Werte mit Verlauf auf ihren letzten Wert setzen
  for (int k = 0; k < MIX_ZUEGE; ++k) {
    std::memset(ein_l_[k], 0, b);
    std::memset(ein_r_[k], 0, b);
  }
  std::memset(master_ein_l_, 0, b);
  std::memset(summe_ein_l_, 0, b);   // D1 K1
  std::memset(summe_ein_r_, 0, b);
  std::memset(pfl_ein_l_, 0, b);
  std::memset(pfl_ein_r_, 0, b);
  std::memset(master_ein_r_, 0, b);
  std::memset(stimme_ein_l_, 0, b);
  std::memset(stimme_ein_r_, 0, b);
  auto nachfuehren = [n](Wert& w) {
    if (w.vl) {
      w.w = w.vl[n - 1];
      w.vl = nullptr;
    }
  };
  for (int k = 0; k < MIX_ZUEGE; ++k) {
    nachfuehren(ziel_[k]);
    nachfuehren(xseite_[k]);
    nachfuehren(pfl_[k]);
  }
  for (int c = 0; c < MIX_CHAINS; ++c) {
    for (int s = 0; s < CHAIN_SLOTS; ++s) {
      nachfuehren(chain_on_[c][s]);
      nachfuehren(chain_mix_[c][s]);
    }
    nachfuehren(chain_order_[c]);
  }
  nachfuehren(xfader_);
  nachfuehren(master_pegel_);
  nachfuehren(cue_mix_);
  nachfuehren(cue_pegel_);
  nachfuehren(cue_split_);
  nachfuehren(duck_tiefe_);
  nachfuehren(duck_release_);
  nachfuehren(master_kleber_);
  nachfuehren(master_pfl_);
  nachfuehren(color_art_);
  nachfuehren(color_param_);
  for (Wert& w : color_art_k_) nachfuehren(w);
  for (auto& kw : komp_w_)
    for (Wert& w : kw) nachfuehren(w);
  for (auto& kw : wz_w_)    // 1.15 A3 (review obligation A1b): the mix-tool slots are carried on like the compressor's
    for (Wert& w : kw) nachfuehren(w);
  nachfuehren(wz_spektrum_kanal_);
  for (Wert& w : fx_rueck_) nachfuehren(w);
}

}  // namespace cdj

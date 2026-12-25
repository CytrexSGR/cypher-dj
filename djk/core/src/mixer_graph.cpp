// Mixer (mixer.h): graph places (the effect chains of strips and master, chain.h, and the two send slots) and the send return path.
#include "mixer_intern.h"
#include "cypherdj/cypher_bk_ffi.h"
#include <cypherdj/dsp/denormal.h>

#include <algorithm>
#include <cmath>
#include <cstring>

namespace cdj {

void Mixer::bk_zur_freigabe(CypherBk* g) noexcept {
  if (!g) return;
  if (n_bk_frei_ < MIX_BK_FREI) bk_frei_[n_bk_frei_++] = g;
  else ++bk_verloren_;   // je Block geleert; lieber verlieren als im Callback freigeben
}

void Mixer::setze_kanal_graph(int k, CypherBk* g) noexcept {
  if (k < 0 || k >= MIX_GRAPH_KANAELE) { bk_zur_freigabe(g); return; }
  setze_chain_graph(k, 0, g);
}

void Mixer::setze_chain_graph(int strip, int slot, CypherBk* g, int wait) noexcept {
  if (strip < 0 || strip >= MIX_CHAINS || slot < 0 || slot >= CHAIN_SLOTS) { bk_zur_freigabe(g); return; }
  chain_[strip].set(slot, g, wait);
}

bool Mixer::chain_release(void* mixer, CypherBk* g) noexcept {
  Mixer& m = *static_cast<Mixer*>(mixer);
  if (!g) return true;
  if (m.n_bk_frei_ >= MIX_BK_FREI) return false;   // the chain keeps the graph and tries again next block
  m.bk_frei_[m.n_bk_frei_++] = g;
  return true;
}

void Mixer::chain_drop(void* mixer, CypherBk* g) noexcept { static_cast<Mixer*>(mixer)->bk_zur_freigabe(g); }

ChainBlock Mixer::chain_block(int strip, int n) noexcept {
  ChainBlock b;
  b.n = n;
  b.beat0 = fx_beat0_;
  b.bps = fx_bps_;
  auto value = [n](const Wert& w) { return w.vl ? w.vl[n - 1] : w.w; };   // a row with a course: its value at the end of the block
  b.order = static_cast<int>(value(chain_order_[strip]) + 0.5f);
  for (int s = 0; s < CHAIN_SLOTS; ++s) {
    b.slot[s].on = value(chain_on_[strip][s]);
    b.slot[s].mix = value(chain_mix_[strip][s]);
    b.slot[s].knobs = bk_wert_ ? bk_wert_[chain_knob_row(strip, s)] : nullptr;
  }
  b.sleep = schlaf_an_;
  b.clock = chain_clock_;
  b.spent = &chain_ns_;
  b.scratch = &chain_scratch_[0];
  return b;
}

// The chain of a strip or of the master on the signal l/r (in place). Nothing runs while the chain is empty: the signal stays untouched bit for bit.
void Mixer::chain_run(int strip, float* l, float* r, int n) noexcept {
  cypherdj::dsp::DenormalSchutz ds;
  const ChainBlock b = chain_block(strip, n);
  chain_[strip].process(l, r, b);
}

void Mixer::setze_send_graph(int s, CypherBk* g) noexcept {
  static_assert(MIX_SENDS_GRAPH == PULT_STREAM_SENDS, "tripwire stream-send-graph: the send graph slots are one per stream send of pult.json; a change of streams.send_targets must resize MIX_SENDS_GRAPH and the arrays that use it");
  const int i = stream_send_of_mix_send(s);
  if (i < 0 || i >= MIX_SENDS_GRAPH) { bk_zur_freigabe(g); return; }
  graph_platz_setze({send_bk_[i], send_bk_alt_[i], send_blende_[i]}, g);
}

// Switch logic of one send slot.
void Mixer::graph_platz_setze(GraphPlatz p, CypherBk* g) noexcept {
  if (g == p.g) return;
  if (p.blende == MIX_GRAPH_BLENDE) {
    // Der neue Weg hat noch kein Sample gerechnet (zweiter Wechsel vor demselben Block): er geht, der gehörte alte
    // Weg blendet weiter aus. Sonst würde der ungehörte Graph zum alten Weg und der gehörte bräche ohne Blende ab.
    bk_zur_freigabe(p.g);
    p.g = g;
    if (g == p.alt) { p.alt = nullptr; p.blende = 0; }   // zurück auf den gehörten Weg
    return;
  }
  bk_zur_freigabe(p.alt);   // D4: ein Wechsel in der Blende gibt den ältesten sofort frei
  p.alt = p.g;              // null heißt: der alte Weg war trocken
  p.g = g;
  p.blende = MIX_GRAPH_BLENDE;
}

int Mixer::bk_frei(CypherBk** aus, int max) noexcept {
  const int n = std::min(n_bk_frei_, max);
  for (int i = 0; i < n; ++i) aus[i] = bk_frei_[i];
  for (int i = n; i < n_bk_frei_; ++i) bk_frei_[i - n] = bk_frei_[i];
  n_bk_frei_ -= n;
  return n;
}

// S5r: die Regler <kanal>/bk/1..32 an den Graphen des Kanals k melden (die FFI glättet). Nur der gehörte Graph bk_[k], nie bk_alt_.
// Ohne Werte-Zeiger (Tests ohne Kern) keine Meldung (K10).
void Mixer::bk_regler_melden(CypherBk* g, int k) noexcept {
  if (!bk_wert_ || !g || k < 0 || k >= MIX_BK_ZEILEN) return;   // S14: rows 18, 19 are the send returns
  for (int nr = 1; nr <= cypherdj::stellwerk::BK_REGLER_N; ++nr) {
    cypher_bk_regler(g, static_cast<uint32_t>(nr), bk_wert_[k][nr - 1]);
  }
}

// Block logic of one send slot. See mixer.h.
void Mixer::graph_platz_block(GraphPlatz p, const float* in_l, const float* in_r, float* out_l, float* out_r,
                              const float* fb_l, const float* fb_r, int regler_zeile, int n, GraphOptionen opt) noexcept {
  const size_t nn = static_cast<size_t>(n);
  if (p.g) {
    if (regler_zeile >= 0) bk_regler_melden(p.g, regler_zeile);
    if (opt.takt) cypher_bk_takt(p.g, fx_beat0_, fx_bps_);
    cypher_bk_effekt(p.g, in_l, in_r, out_l, out_r, nn);
  } else if (out_l != fb_l) {   // no graph (removed, blending out): the new path is the fallback
    std::memcpy(out_l, fb_l, sizeof(float) * nn);
    std::memcpy(out_r, fb_r, sizeof(float) * nn);
  }
  if (p.blende > 0) {
    const float* al = fb_l;
    const float* ar = fb_r;
    if (p.alt) {
      if (opt.takt) cypher_bk_takt(p.alt, fx_beat0_, fx_bps_);
      cypher_bk_effekt(p.alt, in_l, in_r, bk_alt_l_, bk_alt_r_, nn);
      al = bk_alt_l_;
      ar = bk_alt_r_;
    }
    for (int i = 0; i < n; ++i) {
      const int rest = p.blende - i;
      const float w = rest > 0 ? static_cast<float>(rest) / MIX_GRAPH_BLENDE : 0.0f;   // Gewicht des alten Wegs
      out_l[i] = out_l[i] * (1.0f - w) + al[i] * w;
      out_r[i] = out_r[i] * (1.0f - w) + ar[i] * w;
    }
    p.blende = std::max(0, p.blende - n);
    if (p.blende == 0) {
      bk_zur_freigabe(p.alt);
      p.alt = nullptr;
    }
  }
  if (opt.klemme) {
    for (int i = 0; i < n; ++i) {
      out_l[i] = std::isfinite(out_l[i]) ? std::clamp(out_l[i], -8.0f, 8.0f) : 0.0f;
      out_r[i] = std::isfinite(out_r[i]) ? std::clamp(out_r[i], -8.0f, 8.0f) : 0.0f;
    }
  }
}

// S6: return of the effect graph on send bus 2 + s (fx/3, fx/4). S14: it reports its own knob row (fx/<n>/bk/1..32). The graph processes the summed send bus, runs every
// block while a graph is set or blending (no wake gate: an echo tail must survive a silent send, D5), and its output is
// added to the master sum scaled by fx/<n>/rueckweg (same gain expression as the hall). The bus itself is never written.
// Idle gate (mixer.h MIX_RUECK_*): a return that has had no input and no knob move for MIX_RUECK_RUHE samples fades out, resets its graph and sleeps, so
// a graph that holds its own sound (Remix roll) cannot play on for ever without a feed. Anything on the bus, a knob move or a graph change wakes it.
bool Mixer::send_belegt(int s) const noexcept {
  if (s == 0) {   // fx/3: the FX3 insert group (assigned, blending in or out)
    for (int k = 0; k < MIX_QUELLEN; ++k)
      if (fx3_zuw_[k] || fx3_gew_[k] > 0.0f || fx3_rest_[k] > 0) return true;
  }
  for (int k = 0; k < MIX_ZUEGE; ++k)   // the post-fader send 3 / 4 of any strip
    if (kz_[k] && kz_[k]->send_offen(MIX_SEND_OF_STREAM_SEND[s])) return true;
  return false;
}

void Mixer::send_rueckweg(int s, int n) noexcept {
  if (!send_bk_[s] && send_blende_[s] == 0) {   // nothing set: the next graph starts open and fresh
    rueck_graph_[s] = nullptr;
    rueck_still_[s] = 0;
    rueck_g_[s] = 1.0f;
    rueck_zu_[s] = false;
    return;
  }
  int bus = MIX_SEND_OF_STREAM_SEND[s];
  const int in_bus = bus;
  const int zeile = MIX_BK_SEND_ZEILE + s;         // S14: fx/3 -> row 18 (fx/3/bk/*), fx/4 -> row 19 (fx/4/bk/*)
  // activity of this block: a graph change or open blend, a sample on the bus, a knob that moved
  bool aktiv = send_blende_[s] > 0 || send_bk_[s] != rueck_graph_[s] || send_belegt(s);   // an assigned channel keeps it awake
  rueck_graph_[s] = send_bk_[s];
  for (int i = 0; i < n && !aktiv; ++i)
    aktiv = !(std::fabs(fx_l_[in_bus][i]) <= MIX_RUECK_SCHWELLE) || !(std::fabs(fx_r_[in_bus][i]) <= MIX_RUECK_SCHWELLE);   // NaN counts as activity
  if (bk_wert_) {
    for (int k = 0; k < cypherdj::stellwerk::BK_REGLER_N; ++k) {
      if (bk_wert_[zeile][k] != rueck_knopf_[s][k]) { aktiv = true; rueck_knopf_[s][k] = bk_wert_[zeile][k]; }
    }
  }
  if (aktiv) {
    rueck_still_[s] = 0;
    if (rueck_zu_[s]) { rueck_zu_[s] = false; rueck_g_[s] = 1.0f; }   // wakes from a reset graph: the feed starts it from empty
  } else if (rueck_still_[s] < MIX_RUECK_RUHE + MIX_RUECK_FADE + n) {
    rueck_still_[s] += n;
  }
  if (rueck_zu_[s]) return;   // asleep: no graph runs, nothing is added
  const bool aus = rueck_still_[s] >= MIX_RUECK_RUHE;
  cypherdj::dsp::DenormalSchutz ds;
  GraphOptionen opt;
  graph_platz_block({send_bk_[s], send_bk_alt_[s], send_blende_[s]}, fx_l_[in_bus], fx_r_[in_bus], send_aus_l_[s],
                    send_aus_r_[s], send_null_, send_null_, zeile, n, opt);
  const Wert& rw = fx_rueck_[bus];
  const float ab = 1.0f / static_cast<float>(MIX_RUECK_FADE), auf = 1.0f / static_cast<float>(MIX_RUECK_AUF);
  float g_tor = rueck_g_[s];
  for (int i = 0; i < n; ++i) {
    g_tor = aus ? std::fmax(0.0f, g_tor - ab) : std::fmin(1.0f, g_tor + auf);
    const float g = lin(rw.vl ? rw.vl[i] : rw.w) * g_tor;
    sum_l_[i] += send_aus_l_[s][i] * g;
    sum_r_[i] += send_aus_r_[s][i] * g;
  }
  rueck_g_[s] = g_tor;
  if (aus && g_tor <= 0.0f && send_bk_[s] && send_blende_[s] == 0) {   // faded out: empty the graph and sleep
    cypher_bk_zuruecksetzen(send_bk_[s]);
    rueck_zu_[s] = true;
  }
}

}  // namespace cdj

// Effect chains in the kern (INTERFACES section 1.5 "Effect chains", 5.5i, 5.5j): the state report and the overload protection. Audio callback,
// except chain_init(). The chains themselves run in the Mixer (chain.h).
#include <ctime>
#include <string>

#include "cypherdj/core.h"
#include "core_signalbox_intern.h"

namespace cdj {

namespace sw = cypherdj::stellwerk;
using stw_intern::kopiere;

namespace {

int64_t mono_uhr() noexcept {   // the clock of the callback load
  timespec t{};
  clock_gettime(CLOCK_MONOTONIC, &t);
  return static_cast<int64_t>(t.tv_sec) * 1000000000 + t.tv_nsec;
}

}  // namespace

void Kern::chain_init() noexcept {
  chain_uhr_ = &mono_uhr;
  for (int c = 0; c < CHAIN_STRIPS; ++c)
    for (int s = 0; s < CHAIN_SLOTS; ++s) {
      std::string path = chain_strip_path(c);
      if (s > 0) path += PULT_CHAIN_SEPARATOR + std::to_string(s + 1);
      chain_on_zeile_[c][s] = sw_->tabelle().suche((path + "/on").c_str());
    }
}

void Kern::chain_zustand(int64_t n0, int n) {
  constexpr int64_t ABSTAND = 24000;
  const int64_t naechstes = (n0 + ABSTAND - 1) / ABSTAND * ABSTAND;
  if (naechstes >= n0 + n) return;
  for (int c = 0; c < CHAIN_STRIPS; ++c) {
    const bool belegt = mixer_->chain_occupied(c);
    if (!belegt && !(chain_gemeldet_ >> c & 1u)) continue;
    chain_gemeldet_ = belegt ? chain_gemeldet_ | 1u << c : chain_gemeldet_ & ~(1u << c);
    for (int s = 0; s < CHAIN_SLOTS; ++s) {
      Ereignis e{};
      e.art = Ereignis::CHAIN_STATE;
      e.sample = n0;
      kopiere(e.pfad, chain_strip_path(c), sizeof e.pfad);
      e.status = mixer_->chain_order(c);
      e.deck = s + 1;
      e.pegel[0] = mixer_->chain_on(c, s) ? 1.0f : 0.0f;
      e.pegel[1] = mixer_->chain_mix(c, s);
      e.pegel[2] = mixer_->chain_asleep(c, s) ? 1.0f : 0.0f;
      e.pegel[3] = mixer_->chain_leaving(c, s) ? 1.0f : 0.0f;
      e.pegel[4] = 100.0f * mixer_->chain_cost(c, s);
      melde(e);
    }
  }
}

// The dearest slot that is on and holds a graph. Slot 1 goes last, unless it costs more than twice the dearest other one: switching off a light
// effect while a heavy one keeps running takes something away and helps nothing.
void Kern::chain_wache(int64_t t0, int n, double beat0) noexcept {
  const int64_t ketten = mixer_->chain_zeit_nehmen();
  if (!chain_schutz_ || n <= 0) return;
  const double periode = n * (1e9 / 48000.0);
  const double last = static_cast<double>(chain_uhr_() - t0) / periode;
  if (!chain_guard_.block(last, static_cast<double>(ketten) / periode, n)) return;
  int strip = -1, slot = -1;
  float teuer = -1.0f;
  for (int c = 0; c < CHAIN_STRIPS; ++c)
    for (int s = 0; s < CHAIN_SLOTS; ++s) {
      if (!mixer_->chain_graph(c, s) || !mixer_->chain_on(c, s) || chain_on_zeile_[c][s] < 0) continue;
      const float wert = mixer_->chain_cost(c, s) * (s == 0 ? 0.5f : 1.0f);
      if (wert <= teuer) continue;
      strip = c;
      slot = s;
      teuer = wert;
    }
  if (strip < 0) return;
  const int r = chain_on_zeile_[strip][slot];
  sw_->cypher_fahrt_beenden(r);
  sw_->setze_direkt(r, 0.0f);   // the row reaches the mixer with the next block; anybody may switch the slot on again
  mixer_->chain_shed(strip, slot);   // and it is not computed any more: a tail that rings on would keep the load up
  Ereignis x{};
  x.art = Ereignis::REGLER;
  x.sample = sample_;
  x.beat = beat0;
  kopiere(x.pfad, sw_->tabelle().def(r).pfad, sizeof x.pfad);
  x.wert = sw_->wert(r);
  sw::halter_text(sw_->halter(r), x.text, sizeof x.text);
  melde(x);
  Ereignis e{};
  e.art = Ereignis::CHAIN_OVERLOAD;
  e.sample = sample_;
  e.beat = beat0;
  kopiere(e.pfad, chain_strip_path(strip), sizeof e.pfad);
  e.deck = slot + 1;
  e.pegel[0] = 100.0f * mixer_->chain_cost(strip, slot);
  e.pegel[1] = static_cast<float>(100.0 * last);
  melde(e);
}

}  // namespace cdj

// Mixer (mixer.h): construction, teardown and the control-side setters (moved verbatim from mixer.cpp).
#include "mixer_intern.h"
#include "cypherdj/cypher_bk_ffi.h"
#include <cypherdj/dsp/denormal.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>

#include "cypherdj/pult_table.h"

#include <ctime>

namespace cdj {

static_assert(cypherdj::dsp::kAnzahlSends == PULT_SENDS, "pult.json sends: dsp channel_strip.h kAnzahlSends and the Regler enum send_1..send_N follow by hand");

namespace {

int64_t thread_ns() noexcept {   // the cost reading of the chain slots, as graph_factory.cpp does it
  timespec t{};
  clock_gettime(CLOCK_THREAD_CPUTIME_ID, &t);
  return static_cast<int64_t>(t.tv_sec) * 1000000000 + t.tv_nsec;
}

// "<slot>/on", "<slot>/mix", "<strip>/order" -> role, chain strip (kanal) and slot (feld)
MixZuweisung chain_zuweisung(const char* pfad, sw::Rolle rolle) noexcept {
  const std::string_view p(pfad);
  const size_t at = p.rfind('/');
  int strip = -1, slot = 0;
  if (at == std::string_view::npos || !chain_slot_of(p.substr(0, at), strip, slot)) {
    std::fprintf(stderr, "mixer: %s names no chain slot of pult.json\n", pfad);
    std::abort();
  }
  MixZuweisung z;
  z.rolle = rolle == sw::Rolle::chain_on ? MixRolle::chain_on : rolle == sw::Rolle::chain_mix ? MixRolle::chain_mix : MixRolle::chain_order;
  z.kanal = static_cast<int8_t>(strip);
  z.feld = static_cast<int8_t>(slot);
  return z;
}

}  // namespace

// K9: the channel names are the paths of pult.json: containers first, then the buses.
int Mixer::kanal_index(const char* name) {
  if (!name) return -1;
  for (int c = 0; c < PULT_CONTAINER; ++c)
    if (!std::strcmp(name, PULT_CONTAINER_PFAD[c])) return c;
  for (int b = 0; b < PULT_BUSSE; ++b)
    if (!std::strcmp(name, PULT_BUS_PFAD[b])) return MIX_QUELLEN + b;
  return -1;
}

const char* Mixer::kanal_name(int k) {
  if (k >= 0 && k < MIX_QUELLEN) return PULT_CONTAINER_PFAD[k];
  if (k >= MIX_QUELLEN && k < MIX_KANAELE) return PULT_BUS_PFAD[k - MIX_QUELLEN];
  return "";
}

Mixer::Mixer(const sw::ReglerTabelle& tab) : tab_(tab), n_regler_(tab.anzahl()) {
  hall_ = std::make_unique<Hall>();
  for (auto& kp : komp_) kp = std::make_unique<Komp>();
  kleber_ = std::make_unique<Kleber>();
  limiter_ = std::make_unique<dsp::MasterLimiter>();  // Vorgabe: Decke −1 dBTP (limiter_dbtp)
  for (int k = 0; k < MIX_ZUEGE; ++k) {
    kz_[k] = std::make_unique<dsp::Kanalzug>();
    kz_[k]->zuruecksetzen();
  }
  for (int c = 0; c < MIX_CHAINS; ++c) {
    chain_[c].bind({this, &Mixer::chain_release, &Mixer::chain_drop});
    for (int s = 0; s < CHAIN_SLOTS; ++s) chain_on_[c][s].w = chain_mix_[c][s].w = 1.0f;
  }
  chain_clock_ = &thread_ns;
  for (int r = 0; r < n_regler_; ++r) {
    const sw::ReglerDef& d = tab.def(r);
    MixZuweisung& z = zuw_[r];
    if (d.rolle == sw::Rolle::chain_on || d.rolle == sw::Rolle::chain_mix || d.rolle == sw::Rolle::chain_order) {   // <slot>/on, <slot>/mix, <strip>/order
      z = chain_zuweisung(d.pfad, d.rolle);
      setze_sofort(r, d.vorgabe);
      continue;
    }
    int k = -1;
    const char* rest = d.pfad;
    if (d.kanal >= 0) {
      k = kanal_index(tab.kanal_name(d.kanal));
      rest = d.pfad + std::strlen(tab.kanal_name(d.kanal)) + 1;   // "deck/2/eq/tief" -> "eq/tief"
    }
    z.kanal = static_cast<int8_t>(k);
    if (d.transport) {
      z.rolle = MixRolle::ohne;
      continue;
    }
    if (k >= 0) {
      if (const auto dr = dsp::regler_aus_pfad(rest)) {
        z.rolle = MixRolle::kanalzug;
        z.regler = *dr;
      } else if (d.rolle == sw::Rolle::ziel) {
        z.rolle = MixRolle::ziel;
      } else if (d.rolle == sw::Rolle::xseite) {
        z.rolle = MixRolle::xseite;
      } else if (d.rolle == sw::Rolle::pfl) {
        z.rolle = MixRolle::pfl;
      } else if (d.rolle == sw::Rolle::werkzeug) {   // 1.15 A1b: matched on the path after the channel, like the pattern above
        MixWerkzeug t = MixWerkzeug::gate;
        int f = 0;
        if (wz_suffix(rest, t, f)) {
          z.rolle = MixRolle::werkzeug;
          z.werkzeug = t;
          z.feld = static_cast<int8_t>(f);
          // 1.15 A3: the tool objects exist where the table has rows for them (gate: 13 sources, utility: those and the 4 buses)
          if (t == MixWerkzeug::gate && k < MIX_QUELLEN && !gate_[k]) gate_[k] = std::make_unique<dsp::Gate>();
          if (t == MixWerkzeug::utility && !util_[k]) util_[k] = std::make_unique<dsp::Utility>();
          // 1.15 A4: the multiband exists on the buses only (the table has its rows nowhere else); built here, in the constructor
          if (t == MixWerkzeug::multiband && k >= MIX_QUELLEN && !mb_[k - MIX_QUELLEN]) {
            mb_[k - MIX_QUELLEN] = std::make_unique<dsp::MultibandKompressor>();
            mb2_[k - MIX_QUELLEN] = std::make_unique<dsp::MultibandKompressor>();   // the second object for the crossover crossfade
          }
        } else {
          z.rolle = MixRolle::spaeter;   // a row the suffix table does not know: the mapping test turns red on it
        }
      } else if (d.rolle == sw::Rolle::color_art_kanal) {
        z.rolle = MixRolle::color_art_kanal;
      } else if (d.rolle >= sw::Rolle::komp_an && d.rolle <= sw::Rolle::komp_sc && k < MIX_QUELLEN) {
        z.rolle = MixRolle::komp;
        z.feld = static_cast<int8_t>(static_cast<int>(d.rolle) - static_cast<int>(sw::Rolle::komp_an));
      } else {
        z.rolle = MixRolle::spaeter;   // stem/* (Scheibe 31)
      }
    } else {
      switch (d.rolle) {
        case sw::Rolle::xfader: z.rolle = MixRolle::xfader; break;
        case sw::Rolle::master_pegel: z.rolle = MixRolle::master_pegel; break;
        case sw::Rolle::cue_mix: z.rolle = MixRolle::cue_mix; break;
        case sw::Rolle::cue_pegel: z.rolle = MixRolle::cue_pegel; break;
        case sw::Rolle::cue_split: z.rolle = MixRolle::cue_split; break;
        case sw::Rolle::duck_tiefe: z.rolle = MixRolle::duck_tiefe; break;
        case sw::Rolle::duck_release: z.rolle = MixRolle::duck_release; break;
        case sw::Rolle::master_kleber: z.rolle = MixRolle::master_kleber; break;
        case sw::Rolle::master_pfl: z.rolle = MixRolle::master_pfl; break;
        case sw::Rolle::color_art: z.rolle = MixRolle::color_art; break;
        case sw::Rolle::color_param: z.rolle = MixRolle::color_param; break;
        case sw::Rolle::spektrum_kanal:   // 1.15 A1b: the one global spectrum source, a slot only
          z.rolle = MixRolle::werkzeug;
          z.werkzeug = MixWerkzeug::spektrum;
          z.feld = 0;
          break;
        case sw::Rolle::fx_rueckweg:   // "fx/<n>/rueckweg"
          z.rolle = MixRolle::fx_rueckweg;
          {   // fx/<n>/rueckweg: n is a send of pult.json sends; a row that names no send is an inconsistent table (no silent clamp)
            const int s = member_of_path(PultEntity::send, d.pfad);
            if (s == 0) {
              std::fprintf(stderr, "mixer: %s names no send of pult.json sends\n", d.pfad);
              std::abort();
            }
            z.fx = static_cast<int8_t>(s - 1);
          }
          break;
        default: z = (d.rolle >= sw::Rolle::strom_komp_an && d.rolle <= sw::Rolle::strom_komp_sc) ? strom_komp_zuweisung(d.pfad, static_cast<int>(d.rolle) - static_cast<int>(sw::Rolle::strom_komp_an)) : MixZuweisung{MixRolle::spaeter}; break;   // strom/<n>/komp/*; fx/notenwert, fx/rueckkopplung (Scheibe 47) stay later
      }
    }
    setze_sofort(r, d.vorgabe);   // Vorgaben aus §1.5 über die Tabelle des Stellwerks
  }
  // K3 (D-K5), K9: the production strip is hidden and neutral: every knob of a container strip at the default of the table (the same values the former erz/4 rows held), fader 0 dB. The
  // table has no row for it, so nothing (a live write, a stored state, a Bahn) reaches it.
  for (int r = 0; r < n_regler_; ++r) {
    const MixZuweisung& z = zuw_[r];
    if (z.kanal != 0) continue;   // container A's rows are the template of a strip
    if (z.rolle == MixRolle::kanalzug) kz_[PRODUKTION_ZUG]->setze_sofort(z.regler, tab.def(r).vorgabe);
    else if (z.rolle == MixRolle::ziel) ziel_[PRODUKTION_ZUG].w = tab.def(r).vorgabe;
    else if (z.rolle == MixRolle::xseite) xseite_[PRODUKTION_ZUG].w = tab.def(r).vorgabe;
    else if (z.rolle == MixRolle::pfl) pfl_[PRODUKTION_ZUG].w = tab.def(r).vorgabe;
  }
  color_art_k_[PRODUKTION_ZUG].w = -1.0f;   // the hidden strip has no row: it follows the global type like before
  if (const auto fd = dsp::regler_aus_pfad("fader")) kz_[PRODUKTION_ZUG]->setze_sofort(*fd, 0.0f);
  for (int k = 0; k < MIX_ZUEGE; ++k) ziel_ist_[k] = ganz(ziel_[k].w);
}

Mixer::Wert* Mixer::wert_von(int regler) {
  const MixZuweisung& z = zuw_[regler];
  switch (z.rolle) {
    case MixRolle::ziel: return &ziel_[z.kanal];
    case MixRolle::xseite: return &xseite_[z.kanal];
    case MixRolle::pfl: return &pfl_[z.kanal];
    case MixRolle::xfader: return &xfader_;
    case MixRolle::master_pegel: return &master_pegel_;
    case MixRolle::cue_mix: return &cue_mix_;
    case MixRolle::cue_pegel: return &cue_pegel_;
    case MixRolle::cue_split: return &cue_split_;
    case MixRolle::duck_tiefe: return &duck_tiefe_;
    case MixRolle::duck_release: return &duck_release_;
    case MixRolle::master_kleber: return &master_kleber_;
    case MixRolle::master_pfl: return &master_pfl_;
    case MixRolle::color_art: return &color_art_;
    case MixRolle::color_param: return &color_param_;
    case MixRolle::color_art_kanal: return &color_art_k_[z.kanal];
    case MixRolle::komp: return &komp_w_[z.kanal][z.feld];
    case MixRolle::werkzeug:
      return z.werkzeug == MixWerkzeug::spektrum ? &wz_spektrum_kanal_ : &wz_w_[z.kanal][wz_versatz(z.werkzeug) + z.feld];
    case MixRolle::fx_rueckweg: return &fx_rueck_[z.fx];
    case MixRolle::chain_on: return &chain_on_[z.kanal][z.feld];
    case MixRolle::chain_mix: return &chain_mix_[z.kanal][z.feld];
    case MixRolle::chain_order: return &chain_order_[z.kanal];
    default: return nullptr;
  }
}

float Mixer::wert(int regler) const {
  const Wert* w = const_cast<Mixer*>(this)->wert_von(regler);
  return w ? w->w : NAN;
}

void Mixer::setze_limiter_dbtp(double decke) {
  dsp::LimiterEinstellung e;
  e.decke_dbtp = static_cast<float>(decke);
  limiter_ = std::make_unique<dsp::MasterLimiter>(e);
  std::memset(pfl_verz_, 0, sizeof pfl_verz_);
  pfl_verz_pos_ = 0;
}

void Mixer::setze_filter_guete(double q) {
  for (auto& kz : kz_) kz->setze_filter_guete(q);
}

void Mixer::setze_sofort(int regler, float wert) {
  if (regler < 0 || regler >= n_regler_) return;
  const MixZuweisung& z = zuw_[regler];
  if (z.rolle == MixRolle::kanalzug) {
    kz_[z.kanal]->setze_sofort(z.regler, wert);
    return;
  }
  Wert* w = wert_von(regler);
  if (!w) return;
  w->w = wert;
  w->vl = nullptr;
  if (z.rolle == MixRolle::ziel) {
    ziel_ist_[z.kanal] = ganz(wert);
    blende_rest_[z.kanal] = 0;
  }
}

void Mixer::verlauf(int regler, const float* werte) {
  if (regler < 0 || regler >= n_regler_ || !werte) return;
  const MixZuweisung& z = zuw_[regler];
  if (z.rolle == MixRolle::kanalzug) {
    kz_[z.kanal]->verlauf(z.regler, werte);
    return;
  }
  if (Wert* w = wert_von(regler)) w->vl = werte;
}

Mixer::~Mixer() {
  for (EffectChain& c : chain_) c.free_all();
  for (int s = 0; s < MIX_SENDS_GRAPH; ++s) {
    cypher_bk_frei(send_bk_[s]);
    cypher_bk_frei(send_bk_alt_[s]);
  }
  for (int i = 0; i < n_bk_frei_; ++i) cypher_bk_frei(bk_frei_[i]);
}

}  // namespace cdj

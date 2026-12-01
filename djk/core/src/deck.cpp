// Ein Deck im Direktweg (deck.h). Scheibe 31. Keylock: Task 2 des Plans 2026-10-06-keylock-echtzeit.md.
#include "cypherdj/deck.h"

#include <algorithm>
#include <cmath>
#include <cstdio>

#include <cypherdj/dsp/values.h>

#include "deck_read.h"

namespace cdj {

namespace {

// Welle 3: wie TEMPO_GLEICH in core_deck.cpp (§4.4): direkt, solange |bpm/basis − 1| < 10⁻⁶
constexpr double TEMPO_GLEICH_DECK = 1e-6;

}  // namespace

// Task 5: mit Loop wickelt das Band selbst, zustandslos über die UNGEWICKELTE Quellposition p (der Dehner rechnet Kopf und
// Regler ungewickelt, stretcher.cpp kopf() und P_; ein Regler-Modulo braucht es darum nicht). Der Strom ist genau der des
// Direktwegs (Deck::block, Naht): bis zum Beginn der Naht-Blende E = a + L − 128 das Material, danach periodisch mit
// Periode L, q = a − 128 + (p − E) mod L; in [a − 128, a) die 128-Frame-Blende des neuen Kopfs q gegen den alten q + L
// mit denselben Gewichten und derselben Rechnung wie Deck::block (bitgleich, test_deck_keylock Test 28).
#ifdef CYPHERDJ_PRUEF_GEN
namespace {
std::atomic<uint64_t> g_gen_verletzt{0};
}
uint64_t deck_band_gen_verletzt() noexcept { return g_gen_verletzt.load(std::memory_order_relaxed); }
#endif

void DeckBand::band(int64_t ab, int n, float* l, float* r) const noexcept {
#ifdef CYPHERDJ_PRUEF_GEN
  {  // Plan 3.6: Lesung auf einem freien Platz der Leihe (Generation gerade, > 0)
    const uint32_t gn = pruef_gen.load(std::memory_order_acquire);
    if (gn != 0 && (gn & 1u) == 0) g_gen_verletzt.fetch_add(1, std::memory_order_relaxed);
  }
#endif
  float gw[STEM_ANZAHL];
  for (int k = 0; k < STEM_ANZAHL; ++k) gw[k] = g ? g[k].load(std::memory_order_relaxed) : 1.0f;
  if (p_sw == INT64_MAX) {
    deck_lies(m, gw, off, loop_a, loop_l, loop_lx, ab, n, l, r);  // gewöhnliches Band (off 0: Stand vor 6b, bitgleich)
  } else {
    // Keylock 6b (3.3): [ab, e) in drei Stücke: alt bis p_sw − x, Blende bis p_sw, neu ab p_sw. Jedes Stück zustandslos über die
    // ungewickelte Position (deck_lies), damit zwei Fäden mit verschiedenen Stücken dasselbe lesen.
    const int64_t e = ab + n, b0 = p_sw - x;
    const int64_t a_bis = std::clamp<int64_t>(b0, ab, e), n_ab = std::clamp<int64_t>(p_sw, ab, e);
    if (a_bis > ab) deck_lies(m, gw, off, loop_a, loop_l, loop_lx, ab, static_cast<int>(a_bis - ab), l, r);
    if (n_ab > a_bis) {  // Blende: höchstens x <= DECK_PLAN_BLENDE_MAX Frames in diesem Stück
      const int i0 = static_cast<int>(a_bis - ab), k = static_cast<int>(n_ab - a_bis);
      float nl[DECK_PLAN_BLENDE_MAX], nr[DECK_PLAN_BLENDE_MAX];
      deck_lies(m, gw, off, loop_a, loop_l, loop_lx, a_bis, k, l + i0, r + i0);
      deck_lies(m, gw, off_neu, loop2_a, loop2_l, loop2_lx, a_bis, k, nl, nr);
      for (int i = 0; i < k; ++i) {
        const float w = static_cast<float>(a_bis + i - b0 + 1) / static_cast<float>(x);
        l[i0 + i] = nl[i] * w + l[i0 + i] * (1.0f - w);
        r[i0 + i] = nr[i] * w + r[i0 + i] * (1.0f - w);
      }
    }
    if (e > n_ab) {
      const int i0 = static_cast<int>(n_ab - ab);
      deck_lies(m, gw, off_neu, loop2_a, loop2_l, loop2_lx, n_ab, static_cast<int>(e - n_ab), l + i0, r + i0);
    }
  }
  const int64_t sb = still_bis.load(std::memory_order_relaxed);
  if (ab < sb) {  // Keylock 6a: vor dem Startframe Stille (Start aus dem Stand, geplant)
    const int64_t k = std::min<int64_t>(n, sb - ab);
    std::fill(l, l + k, 0.0f);
    std::fill(r, r + k, 0.0f);
  }
}

void deck_lies(const Material* m, const float* gw, int64_t off, int64_t loop_a, int64_t loop_l, double lx_exakt, int64_t ab,
               int n, float* l, float* r) noexcept {
  ab += off;
#ifdef CYPHERDJ_MUTATION_KEYLOCK_LOOP_OHNE_WICKELN
  for (int i = 0; i < n; ++i) lies(m, ab + i, gw, l[i], r[i]);  // Fehlerfall: das Band läuft am Loop-Ende weiter (Test 23, 24, 28)
#else
  if (loop_l <= 0) {
    for (int i = 0; i < n; ++i) lies(m, ab + i, gw, l[i], r[i]);
    return;
  }
  // Loop-Drift: Naht j beginnt bei der ungewickelten Position a0 + R(j) (a0 = loop_a − 128, R = loop_naht_r); bis zur ersten
  // (R(1)) das Material, danach im Durchlauf j das Frame q = p − R(j), in [a0, loop_a) geblendet gegen den alten Kopf
  // q + (R(j) − R(j − 1)). Bei ganzzahliger Länge ist das die Rechnung vor dem Fix (R(j) = j · L, bitgleich).
  const double lx = lx_exakt > 0.0 ? lx_exakt : static_cast<double>(loop_l);  // wie DeckBand::loop_lx_wirk
  const int64_t a0 = loop_a - DECK_BLENDE, r1 = loop_naht_r(lx, 1);
  int64_t j = 0, rv = 0, rj = 0, rn = 0;  // Durchlauf j des laufenden Frames, R(j − 1), R(j), R(j + 1)
  for (int i = 0; i < n; ++i) {
    const int64_t p = ab + i;
#ifdef CYPHERDJ_MUTATION_KEYLOCK_LOOP_NAHT_HART
    // Fehlerfall: hart gewickelt, ohne die 128-Frame-Blende des Direktwegs (Test 28)
    (void)a0;
    (void)r1;
    (void)j;
    (void)rv;
    (void)rj;
    (void)rn;
    lies(m, p < loop_a + loop_l ? p : loop_a + (p - loop_a - loop_l) % loop_l, gw, l[i], r[i]);
#else
    const int64_t x = p - a0;
    if (x < r1) {
      lies(m, p, gw, l[i], r[i]);
      continue;
    }
    if (j == 0) {  // erstes Frame hinter der ersten Naht in diesem Aufruf: Durchlauf aus der Lage, danach schrittweise
      j = std::max<int64_t>(1, static_cast<int64_t>(std::floor(static_cast<double>(x) / lx)));
      while (j > 1 && loop_naht_r(lx, j) > x) --j;
      while (loop_naht_r(lx, j + 1) <= x) ++j;
      rv = loop_naht_r(lx, j - 1);
      rj = loop_naht_r(lx, j);
      rn = loop_naht_r(lx, j + 1);
    }
    while (rn <= x) {
      ++j;
      rv = rj;
      rj = rn;
      rn = loop_naht_r(lx, j + 1);
    }
    const int64_t q = p - rj;
    if (q >= loop_a) {
      lies(m, q, gw, l[i], r[i]);
      continue;
    }
    const float w = static_cast<float>(q - a0 + 1) / static_cast<float>(DECK_BLENDE);
    float a, b, c, d;
    lies(m, q, gw, a, b);
    lies(m, q + (rj - rv), gw, c, d);
    l[i] = a * w + c * (1.0f - w);
    r[i] = b * w + d * (1.0f - w);
#endif
  }
#endif
}

void Deck::zurueck(const Material* m) noexcept {
  if (!m) return;
  for (int i = 0; i < n_rueck_; ++i)
    if (rueck_[i] == m) return;
  // mehr als RUECK Wechsel, bevor der Dehner quittiert (rund 85 ms), kommen nicht vor; voll: das Material bleibt liegen
  // (Leck statt Zugriff auf freigegebenen Speicher)
  if (n_rueck_ < RUECK) rueck_[n_rueck_++] = m;
  else ++rueck_verloren_;  // darf nicht vorkommen: der Kern fragt vor jedem Wechsel rueck_frei() (Vertrag 4)
}

// Vertrag 4: zurück nur, was der Dehner nicht mehr lesen kann (Leihe frei); ohne Keylock die Reihenfolge wie bisher.
const Material* Deck::rueckgabe() noexcept {
  if (kl_ && kl_post_) kl_leihe_.pflege(kl_post_->antwort(), kl_->quittiert_e(), kl_wechsel_frei_nr());
  for (int i = 0; i < n_rueck_; ++i) {
    const Material* m = rueck_[i];
    if (kl_leihe_.verliehen([m](const DeckBand& b) { return b.m == m; })) continue;
    for (int j = i + 1; j < n_rueck_; ++j) rueck_[j - 1] = rueck_[j];
    --n_rueck_;
    return m;
  }
  return nullptr;
}

void Deck::blende_von(const Material* alt, int64_t alt_f, float gain) noexcept {
  if (blende_rest_ > 0 && alt_m_ && alt_m_ != alt && alt_m_ != m_) zurueck(alt_m_);  // ältere Blende bricht ab
  alt_m_ = alt;
  alt_f_ = alt_f;
  alt_gain_ = gain;
  blende_rest_ = blende_len_ = DECK_BLENDE;
  alt_schritt_ = 1.0;  // Welle 3: Blenden außerhalb des Tauschs lesen den alten Kopf ganzzahlig wie bis Welle 2
}

void Deck::tausche(int64_t s, const Material* neu) noexcept {
  if (!m_ || !neu || neu == m_) return;
  scrub_ab();  // das Material unter der Hand wechselt
  const Material* alt = m_;
  const double fpb_alt = FRAMES_JE_MINUTE / alt->basis_bpm, fpb_neu = FRAMES_JE_MINUTE / neu->basis_bpm;
  const double kopf_alt = kopf_bei(s);
  const double q = (kopf_alt - static_cast<double>(schlag0())) / fpb_alt;  // Quell-Beat unter dem Kopf
  if (loop_l_ > 0) {  // Loop in die neue Fassung umrechnen (Quell-Beats bleiben)
    const double qa = (static_cast<double>(loop_a_) - static_cast<double>(schlag0())) / fpb_alt;
    loop_a_ = std::llround(static_cast<double>(neu->erster_schlag_frame) + qa * fpb_neu);
    // Loop-Drift: die exakte Länge rechnet um (Quell-Beats bleiben), die Nähte zählen ab dem neuen Loop-Anfang neu
#ifndef CYPHERDJ_MUTATION_TAUSCH_OHNE_LX
    loop_lx_ = loop_lx_ * fpb_neu / fpb_alt;  // Fehlerfall der Prüfung (F3): Zeile weg, Test 36 loop_tausch rot
#endif
    loop_l_ = std::llround(loop_lx_);
    loop_durchlauf_setzen(0);
  }
  if (laeuft_) {
    float g = stopp_rest_ > 0 ? static_cast<float>(stopp_rest_) / DECK_STOPP_RAMPE : 1.0f;
    if (!ein_.offen()) g *= ein_.wert();
    if (kl_einfrieren(s)) {  // Keylock: was klang, blendet aus (Vertrag 8)
      zurueck(alt);
    } else {
      blende_von(alt, std::llround(kopf_alt), g);
      blende_rest_ = blende_len_ = DECK_TAUSCH_BLENDE;
      alt_pos_ = kopf_alt;
      alt_schritt_ = (k_ && !direkt_) ? k_->bpm_at(static_cast<double>(s)) / alt->basis_bpm : 1.0;
    }
  } else {
    zurueck(alt);
  }
  m_ = neu;
  raster_f_ = 0;  // das Raster der alten Fassung (Versatz von Hand) gilt nicht für die neue
  const double f_neu = static_cast<double>(neu->erster_schlag_frame) + q * fpb_neu;
  if (laeuft_) {
    anker_s_ = s;
    anker_f_ = std::llround(f_neu);
    anker_b_ = k_ ? k_->beat_at(static_cast<double>(s)) : 0.0;
    direkt_ = direkt_ueber(s, 1);  // der nächste Block wechselt den Pfad nicht noch einmal
  } else {
    pos_f_ = std::clamp<int64_t>(std::llround(f_neu), 0, neu->frames);
  }
  kl_ereignis(s);
}

void Deck::lade(const Material* m, int64_t s) noexcept {
  const Material* alt = m_;
  scrub_ab();
  if (laeuft_ && alt) {
    float g = stopp_rest_ > 0 ? static_cast<float>(stopp_rest_) / DECK_STOPP_RAMPE : 1.0f;
    if (!ein_.offen()) g *= ein_.wert();  // F10: das alte Material steht noch in der Einblende
    if (kl_einfrieren(s)) zurueck(alt);  // Keylock: was klang, blendet aus (Vertrag 8)
    else blende_von(alt, frame_bei(s), g);
  } else {
    if (blende_rest_ > 0 && alt_m_ && alt_m_ != m) {  // eine laufende Blende des alten Materials endet hier
      zurueck(alt_m_);
      alt_m_ = nullptr;
      blende_rest_ = 0;
    }
    zurueck(alt);
  }
  m_ = m;
  laeuft_ = false;
  loop_l_ = 0;
  stopp_rest_ = 0;
  ein_ = Blende();
  anker_s_ = anker_f_ = 0;
  raster_f_ = 0;
  pos_f_ = schlag0();
  kl_ereignis(s);  // Leer-Epoche (steht); das Band des alten Materials wird abgegeben
}

void Deck::entlade(int64_t s) noexcept { lade(nullptr, s); }

// Neuer Lesekopf ab s, vom alten 128 Frames geblendet; Stopp-Rampe und Loop bleiben (Naht, Sprung, Hotcue: Plan E9).
// ereignis = false: kein Ereignis für den Keylock (Naht, Pfadwechsel); klingt der Ring, gibt es dann keine eigene Blende.
void Deck::neu_anker(int64_t s, int64_t f, bool ereignis) noexcept {
  if (laeuft_ && m_) {
    float g = stopp_rest_ > 0 ? static_cast<float>(stopp_rest_) / DECK_STOPP_RAMPE : 1.0f;
    if (!ein_.offen()) g *= ein_.wert();  // F10: der alte Kopf steht noch in der Einblende, er blendet vom Ist-Gain aus
    if (ereignis ? !kl_einfrieren(s) : !kl_les_.ring_hoerbar()) blende_von(m_, frame_bei(s), g);
  }
  anker_s_ = s;
  anker_f_ = f;
  anker_b_ = k_ ? k_->beat_at(static_cast<double>(s)) : 0.0;
}

// Naht im Loop bei s: der alte Kopf blendet 128 Frames aus (wie neu_anker ohne Ereignis), der neue liegt genau d Frames
// davor. Im Direktweg ist das dasselbe Frame wie bisher (bitgleich), im Varispeed bleibt der Bruchteil des Kopfs.
void Deck::naht(int64_t s, int64_t d) noexcept {
  float g = stopp_rest_ > 0 ? static_cast<float>(stopp_rest_) / DECK_STOPP_RAMPE : 1.0f;
  if (!ein_.offen()) g *= ein_.wert();
  if (!kl_les_.ring_hoerbar()) blende_von(m_, frame_bei(s), g);
  anker_f_ -= d;
}

void Deck::start(int64_t s, int64_t f, bool loop_halten, uint64_t plan, double plan_b) noexcept {
  scrub_ab();  // Start (Play, Cue) beendet das Ziehen
  if (laeuft_ && m_ && stopp_rest_ == 0 && loop_l_ == 0 && kl_wplan_traegt(plan, plan_b, f, 0, 0, 0.0)) {
    kl_wplan_zuende(s, f, true);  // Keylock 6b: Start auf laufendem Deck (Cue-Sprung), geplant
    loop_kopf_gesetzt(f);
    return;
  }
  if (kl_plan_.aktiv) {
    if (kl_plan_traegt(f, plan)) {
      // Keylock 6a: geplanter Start aus dem Stand. Der Ring ist mit Vorlauf angesetzt (Anker {b_t, f}, Band still bis f) und
      // klingt meist schon seit s − DECK_VORLAGE: Zustand setzen wie neu_anker ohne Ereignis, KEIN neuer Ansatz (keine Brücke).
      neu_anker(s, f, false);  // steht: keine Blende
      laeuft_ = m_ != nullptr;
      stopp_rest_ = 0;
      const bool hoer = kl_les_.ring_hoerbar();
#ifdef CYPHERDJ_MUTATION_PLAN_START_MIT_EIN
      (void)hoer;  // Fehlerfall (Entwurf 6a, F10 behalten): Einblende auch über den schon klingenden Ring (Kerbe)
      ein_ = Blende(0.0f);
      ein_.ziel(1.0f, DECK_START_EIN);
#else
      // 3.8 Punkt 1 (as the former loop box, 7b.2): klingt der Ring schon vor dem Einsatz, kommt der Einsatz aus Stille (Band) und
      // braucht keine Einblende; sie multiplizierte den Ring bei s mit 1/48 (mische, ge). Sonst F10 wie jeder Start.
      if (!hoer) {
        ein_ = Blende(0.0f);
        ein_.ziel(1.0f, DECK_START_EIN);
      }
#endif
#ifndef CYPHERDJ_MUTATION_PLAN_START_STILL_NACH_UMZIEL
      // 3.8 Punkt 2 (7c.1): rückt der Einsatz vor s_h + STRECK_EINSCHWING (Rampe in der Wartezeit), setzt das Deck im
      // Varispeed ein; der Ring kommt danach über die Brücke, nicht als Start aus Stille (der spränge ohne Blende ein).
      if (!hoer && kl_les_.s_h() + STRECK_EINSCHWING > s) kl_les_.aus_stille(false);
#endif
      if (!hoer && direkt_ueber(s, 1)) kl_les_.aus_stille(false);  // Basis: Direktweg, ein späterer Ring braucht die Blende
      if (!loop_halten) loop_l_ = 0;
      loop_kopf_gesetzt(f);
      if (!kl_plan_.still) ++kl_geplant_frueh_;
      kl_plan_.aktiv = false;
      kl_vor_ = false;
      ++kl_geplant_ok_;
      return;
    }
    kl_plan_fallen(s);  // trägt nicht (anderer Zustand, Ring nicht bereit): der heutige Weg, die Vorlage blendet vorher aus
  }
  // F10 (Audit 2026-10-01): steht das Deck, gibt es keinen alten Kopf, aus dem die 128-Frame-Blende käme (neu_anker
  // blendet nur bei laeuft_): der Einsatz mitten in der Wellenform bekommt eine eigene Einblende.
  const bool aus_dem_stand = !(laeuft_ && m_);
  neu_anker(s, f);
  laeuft_ = m_ != nullptr;
  stopp_rest_ = 0;
#ifndef CYPHERDJ_MUTATION_DECK_OHNE_EIN
  if (aus_dem_stand && laeuft_) {
    ein_ = Blende(0.0f);
    ein_.ziel(1.0f, DECK_START_EIN);
  }
#else
  (void)aus_dem_stand;  // Fehlerfall der Abnahme: harter Einsatz wie vor Welle 2
#endif
  if (!loop_halten) loop_l_ = 0;  // Plan E9: Start beendet einen Loop (Attrappe decks.mjs starteDeck), Play der Hand nicht
  loop_kopf_gesetzt(f);  // Prüfung F1: vor dem Loop-Anfang Durchlauf 0 (vor dem Ansatz, der ihn in den Anker nimmt)
  kl_ereignis(s);
}

void Deck::setze_kopf(int64_t s, int64_t f, uint64_t plan, double plan_b) noexcept {
  scrub_ab();  // Sprung, Hotcue, Raster setzen den Kopf selbst
  if (laeuft_ && kl_wplan_traegt(plan, plan_b, f, 0, 0, 0.0)) {  // Keylock 6b: geplanter Sprung bzw. Hotcue, der Wechsel trägt
    kl_wplan_zuende(s, f, true);
    loop_kopf_gesetzt(f);
    return;
  }
  if (laeuft_) {
    neu_anker(s, f);
    loop_kopf_gesetzt(f);  // Prüfung F1 (Sprung mit dem Loop: f und Loop-Anfang wandern gleich, im Loop bleibt der Durchlauf)
    kl_ereignis(s);
  } else {
    pos_f_ = std::clamp<int64_t>(f, 0, m_ ? m_->frames : 0);
  }
}

int64_t Deck::stopp(int64_t s, bool loop_halten) noexcept {
  if (!laeuft_) return s;
  if (kl_wplan_.aktiv) kl_wplan_verwerfen(s);  // 6b: der Stopp nimmt das geplante Ereignis zurück (Gegenwechsel, 3.7)
  if (!loop_halten) loop_l_ = 0;  // Plan E9: Stopp beendet einen Loop (Attrappe decks.mjs stoppeDeck), Pause der Hand nicht
  if (stopp_rest_ == 0) stopp_rest_ = DECK_STOPP_RAMPE;
  return s + stopp_rest_;
}

void Deck::setze_lauf(int64_t anker_s, int64_t anker_f) noexcept {
  scrub_ab();
  laeuft_ = m_ != nullptr;
  stopp_rest_ = 0;
  ein_ = Blende();
  anker_s_ = anker_s;
  anker_f_ = anker_f;
  anker_b_ = k_ ? k_->beat_at(static_cast<double>(anker_s)) : 0.0;
  kl_offen_ = laeuft_ ? KlOffen::ANSATZ : KlOffen::LEER;  // Neustart: der Anker kann zurückliegen, angesetzt wird am Block
}

void Deck::setze_lauf_beat(int64_t anker_s, double anker_b, int64_t anker_f) noexcept {
  scrub_ab();
  laeuft_ = m_ != nullptr;
  stopp_rest_ = 0;
  ein_ = Blende();
  anker_s_ = anker_s;
  anker_f_ = anker_f;
  anker_b_ = anker_b;
  direkt_ = false;  // der nächste Block entscheidet den Pfad; im Varispeed gilt der Beat-Anker
#ifndef CYPHERDJ_MUTATION_KEYLOCK_NEUSTART_OHNE_ANSATZ
  kl_offen_ = laeuft_ ? KlOffen::ANSATZ : KlOffen::LEER;  // Keylock: Ansatz am nächsten Blockanfang (Task 2 Test 8)
#endif
}

bool Deck::direkt_ueber(int64_t s, int n) const noexcept {
  if (!k_ || !m_) return true;
#ifdef CYPHERDJ_MUTATION_DECK_VARISPEED_STARR
  (void)s;
  (void)n;
  return true;  // Fehlerfall der Abnahme: ein Frame je Sample wie bis Welle 2, das Tempo zählt nicht
#else
  const double b = m_->basis_bpm;
  return std::fabs(k_->bpm_at(static_cast<double>(s)) / b - 1.0) < TEMPO_GLEICH_DECK &&
         std::fabs(k_->bpm_at(static_cast<double>(s + n)) / b - 1.0) < TEMPO_GLEICH_DECK &&
         k_->k_at(static_cast<double>(s)) == 0.0 && k_->k_at(static_cast<double>(s + n)) == 0.0;
#endif
}

double Deck::kopf_bei(int64_t s) const noexcept {
  if (!laeuft_) return static_cast<double>(pos_f_);
  if (direkt_ || !k_ || !m_) return static_cast<double>(frame_bei(s));
  return static_cast<double>(anker_f_) + (k_->beat_at(static_cast<double>(s)) - anker_b_) * (FRAMES_JE_MINUTE / m_->basis_bpm);
}

void Deck::setze_position(int64_t f) noexcept {
  scrub_ab();
  if (laeuft_) kl_offen_ = KlOffen::LEER;
  laeuft_ = false;
  stopp_rest_ = 0;
  ein_ = Blende();
  pos_f_ = f;
}

void Deck::springe(int64_t s, int64_t d, uint64_t plan, double plan_b) noexcept {
  if (loop_l_ > 0) loop_a_ += d;
  setze_kopf(s, (laeuft_ ? frame_bei(s) : pos_f_) + d, plan, plan_b);
}

void Deck::setze_raster(int64_t s, int64_t v) noexcept {
  if (!m_) return;
  const int64_t d = v - raster_f_;
  raster_f_ = v;
#ifndef CYPHERDJ_MUTATION_RASTER_OHNE_KOPF
#ifdef CYPHERDJ_MUTATION_KEYLOCK_RASTER_LOOP_NACH_ANSATZ
  // Fehlerfall (Stand Task 5): der Ansatz in springe trägt den verschobenen Loop, danach endet er ohne Ereignis (Test 29)
  if (d != 0) springe(s, d);
  if (loop_l_ > 0 && (loop_a_ < 0 || loop_a_ + loop_l_ > m_->frames)) loop_l_ = 0;
#else
  // Audit F09: das Raster ist schon quittiert; schiebt es den Loop aus dem Material, endet der Loop statt still zu laufen.
  // Task 5b (Prüfung MAJOR): entschieden VOR dem Sprung, damit dessen Ansatz (Keylock) schon ohne Loop ansetzt; sonst wickelte
  // der Ring einen Loop, den das Deck nicht mehr hat.
  if (loop_l_ > 0 && (loop_a_ + d < 0 || loop_a_ + d + loop_laenge_max() > m_->frames)) loop_l_ = 0;
  if (d != 0) springe(s, d);  // Fehlerfall der Abnahme: nur die Linien wandern, der Ton bleibt, Quell-Beat springt
#endif
#else
  (void)s;
  (void)d;
#endif
}

void Deck::stem_db(int stem, float db) noexcept {
  if (stem < 0 || stem >= STEM_ANZAHL) return;
  stem_db_[stem] = db;
  stem_lin_[stem] = lin(db);
  stem_vl_[stem] = nullptr;
}

void Deck::stem_verlauf(int stem, const float* db) noexcept {
  if (stem >= 0 && stem < STEM_ANZAHL) stem_vl_[stem] = db;
}

void Deck::verlauf_ende(int m) noexcept {
  for (int k = 0; k < STEM_ANZAHL; ++k)
    if (stem_vl_[k] && m > 0) stem_db(k, stem_vl_[k][m - 1]);
}

int64_t Deck::frame_bei(int64_t s) const noexcept {
  if (!laeuft_) return pos_f_;
  if (!direkt_ && k_ && m_) return std::llround(kopf_bei(s));  // Welle 3: Varispeed, nächstes ganzes Frame
#ifdef CYPHERDJ_MUTATION_DECK_DRIFT
  // Positiv-Kontrolle des Drift-Messers (wie 03 Probe 4a --drift 1e-5): Lesekopf 1e-5 zu schnell
  return anker_f_ + std::llround(static_cast<double>(s - anker_s_) * (1.0 + 1e-5));
#else
  return anker_f_ + (s - anker_s_);
#endif
}

double Deck::quell_beat_bei(int64_t s) const noexcept {
  if (!m_) return 0.0;
  return quell_beat_von(static_cast<double>(frame_bei(s)), schlag0(), m_->basis_bpm);
}

double Deck::beats_bis_ende_bei(int64_t s) const noexcept {
  if (!m_) return 0.0;
  if (loop_l_ > 0) return INFINITY;  // Plan E9: im Loop kein Ende (Attrappe: d.loop ? Infinity)
  const double rest = static_cast<double>(m_->frames - frame_bei(s)) * m_->basis_bpm / FRAMES_JE_MINUTE;
  return rest > 0.0 ? rest : 0.0;
}

// Keylock (Task 5, Vertrag 6): Loop an und aus sind Ereignisse wie jedes andere: was klingt, blendet gegen die Varispeed-
// Brücke aus, der Ansatz trägt das Band mit dem neuen Loop (bzw. ohne).
void Deck::loop_an(int64_t s, int64_t a_f, int64_t laenge_f, double laenge_exakt, uint64_t plan, double plan_b) noexcept {
  scrub_ab();  // der Loop übernimmt den Kopf
  const double lx = laenge_exakt > 0.0 ? laenge_exakt : static_cast<double>(laenge_f > 0 ? laenge_f : 0);
  if (laenge_f > 0 && kl_wplan_traegt(plan, plan_b, -1, a_f, laenge_f, lx)) {  // Keylock 6b: Loop an geplant, das Band wickelt schon
    loop_a_ = a_f;
    loop_l_ = laenge_f;
    loop_lx_ = lx;
    loop_durchlauf_setzen(0);
    kl_wplan_zuende(s, 0, false);
    return;
  }
  if (kl_bereit()) kl_einfrieren(s);
  loop_a_ = a_f;
  loop_l_ = laenge_f > 0 ? laenge_f : 0;
  loop_lx_ = laenge_exakt > 0.0 ? laenge_exakt : static_cast<double>(loop_l_);
  loop_durchlauf_setzen(0);
  kl_ereignis(s);
}

// loop_aus braucht kein eigenes Einfrieren: der Kopf bleibt, und der Ansatz legt s_h in die Zukunft, der Leser friert darum
// beim ersten Sample selbst ein (StreckLeser::mische, Ring hörbar und nicht mehr gewollt). Gemessen 08.10.: ein zusätzliches
// kl_einfrieren(s) hier ändert Test 27 um kein Bit (task-05/mut_deck_loop_aus.txt).
void Deck::loop_aus(int64_t s) noexcept {
  const bool war = loop_l_ > 0;
  loop_l_ = 0;
  if (war) kl_ereignis(s);
}


void Deck::block(int64_t s, int n, float* l, float* r, int vl_off) noexcept {
  // Welle 3: Pfad je Block. Direkt → Varispeed an derselben Stelle ohne Blende (die Lage ist exakt dieselbe);
  // Varispeed → Direkt auf das nächste ganze Frame mit der 128er Blende (der Kopf rückt um höchstens 0,5 Frame).
  // Keylock: klingt der Ring, liefert der Pfadwechsel keine eigene Blende (der zweite Blendenplatz blendet Ring <-> Direkt).
  if (n > DECK_MAX_BLOCK) {
    block(s, DECK_MAX_BLOCK, l, r, vl_off);
    block(s + DECK_MAX_BLOCK, n - DECK_MAX_BLOCK, l + DECK_MAX_BLOCK, r + DECK_MAX_BLOCK, vl_off + DECK_MAX_BLOCK);
    return;
  }
  const bool d_neu = direkt_ueber(s, n);
  if (laeuft_ && m_ && d_neu != direkt_) {
    if (d_neu) {
      neu_anker(s, std::llround(kopf_bei(s)), false);  // blendet vom gebrochenen Kopf (frame_bei rundet)
    } else {
      const int64_t f = frame_bei(s);
      anker_s_ = s;
      anker_f_ = f;
      anker_b_ = k_->beat_at(static_cast<double>(s));
    }
  }
  direkt_ = d_neu;
  const bool verlauf = stem_vl_[0] || stem_vl_[1] || stem_vl_[2] || stem_vl_[3];
  float g[STEM_ANZAHL] = {stem_lin_[0], stem_lin_[1], stem_lin_[2], stem_lin_[3]};
  if (verlauf)
    for (int k = 0; k < STEM_ANZAHL; ++k)
      if (stem_vl_[k]) g[k] = lin(stem_vl_[k][vl_off]);
  const bool kl = kl_bereit();
  if (kl) {  // Keylock am Blockanfang: offene Aufträge, Stem-Gewichte, Leihe, dann der Leser (Antwort, Stand, Ring)
    if (kl_offen_ != KlOffen::NICHTS) {
      const bool band = kl_offen_ == KlOffen::ANSATZ && kl_an_ && laeuft_ && m_ && kl_loop_ok();
      kl_offen_ = KlOffen::NICHTS;
      kl_anfordern(s, band);
    }
    for (int k = 0; k < STEM_ANZAHL; ++k) kl_g_[k].store(g[k], std::memory_order_relaxed);
    kl_leihe_.pflege(kl_post_->antwort(), kl_->quittiert_e(), kl_wechsel_frei_nr());
    kl_les_.basis(direkt_);  // 7c.4 (b): auf der Basis blendet das Einfrieren gleich laut
    if (kl_halten_ && !kl_les_.ring_beteiligt()) kl_ereignis(s);  // 7c.4 (a): der gehaltene Ring ist aus, Leer-Epoche
    if (kl_les_.block_anfang(s, n)) {  // Prüfung m2: Unterlauf droht, was klingt blendet über die vorhandenen Frames aus
      kl_einfrieren(s);
      kl_les_.unterlauf(s);
    }
    if (kl_wplan_.aktiv || kl_gegen_.aktiv || kl_n_frei_ > 0) kl_wplan_pflege(s);  // Keylock 6b
#ifdef CYPHERDJ_PRUEF_GEN
    // Plan 3.6 (L): der Leser hält ein Band, dessen Platz seit der Übergabe freigegeben oder neu verliehen wurde
    if (!kl_les_.ist_leer() && kl_les_.quelle() && kl_les_.quelle() == kl_les_band_ &&
        kl_les_band_->pruef_gen.load(std::memory_order_relaxed) != kl_les_gen_)
      ++kl_les_gen_verletzt_;
#endif
  }
  // Keylock 6a: geplanter Start aus dem Stand mit bereitem Ring: das stehende Deck hört ihn schon ab s_t − DECK_VORLAGE (das
  // Band liefert vor dem Startframe Stille, der Leser bleibt vor s_h + STRECK_EINSCHWING still), wie die Box (7b.2).
#ifndef CYPHERDJ_MUTATION_PLAN_OHNE_SELBSTFALL
  // Fix-Runde 1 Q3: erreicht ein Block das Ziel und das Deck steht noch, wurde die Aktion nicht ausgeführt (KI-Stopp mitten im
  // Zyklus, abgewiesen, zu spät): der Plan fällt hier, die Vorlage blendet am Ziel aus statt ungemischt liegen zu bleiben
  if (kl && kl_plan_.aktiv && !laeuft_ && s >= kl_plan_.s_t) kl_plan_verwerfen(s);
#endif
  int64_t vor_ab = INT64_MAX, vor_bis = INT64_MIN;
#ifndef CYPHERDJ_MUTATION_PLAN_START_OHNE_VORLAGE
  if (kl && kl_plan_.aktiv && !laeuft_ && kl_an_ && (kl_vor_ || kl_les_.still_bereit())) {
    vor_ab = std::max<int64_t>(s, kl_plan_.s_t - DECK_VORLAGE);
    vor_bis = std::min<int64_t>(s + n, kl_plan_.s_t);
  }
#endif
  for (int i = 0; i < n; ++i) {
    const bool vor = s + i >= vor_ab && s + i < vor_bis;
    if (!laeuft_ && blende_rest_ == 0 && !kl_les_.blendet() && !vor) {  // steht und nichts klingt aus: Stille (nichts zu addieren)
      if (s + i < vor_ab && vor_ab < vor_bis) {  // 6a: bis zur Vorlage weiter Stille
        i = static_cast<int>(vor_ab - s) - 1;
        continue;
      }
      break;
    }
    if (verlauf)
      for (int k = 0; k < STEM_ANZAHL; ++k)
        if (stem_vl_[k]) g[k] = lin(stem_vl_[k][vl_off + i]);
    float a = 0.0f, b = 0.0f;
    float ge = 1.0f, gs = 1.0f;  // Keylock: dieselben Gains für den Ring (Stopp-Rampe und Einblende des gewählten Wegs)
    bool ge_an = false, gs_an = false;
    if (laeuft_) {
      // Plan E9: Naht. Die 128-Frame-Blende liegt VOR der Naht (der neue Kopf beginnt 128 Frames vor dem Loop-Anfang),
      // damit der Loop-Anfang voll klingt: ab der Naht eingeblendet verlor die Takt-Eins am Loop-Anfang ihren Transienten
      // (gemessen: Takt-Eins im 2-Beat-Loop nicht mehr von einem Viertel-Klick zu unterscheiden).
      // Task 5b (Prüfung MAJOR): der Kopf wickelt um genau k · L Frames (der Anker rückt, Master-Beat und Bruchteil bleiben);
      // vorher setzte die Naht den Anker auf das gerundete Frame, im Varispeed ging der Bruchteil je Durchlauf verloren
      // (132 BPM, 4 Beats: −0,266 Frames je Durchlauf) und der Ring, der exakt wickelt, lief davon weg (Test 30).
#ifdef CYPHERDJ_MUTATION_DECK_NAHT_RUNDET
      if (loop_l_ > 0 && frame_bei(s + i) >= loop_a_ + loop_l_ - DECK_BLENDE)
        neu_anker(s + i, loop_a_ - DECK_BLENDE + (frame_bei(s + i) - (loop_a_ + loop_l_ - DECK_BLENDE)) % loop_l_, false);
#else
      // Loop-Drift: der laufende Durchlauf j ist loop_lj_ = R(j + 1) − R(j) Frames lang (loop_naht_r), nicht fest round(lx)
      if (loop_l_ > 0 && frame_bei(s + i) >= loop_a_ + loop_lj_ - DECK_BLENDE) {
        const int64_t f = frame_bei(s + i);
        int64_t d = 0;
        do {
          d += loop_lj_;
          loop_durchlauf_setzen(loop_j_ + 1);
        } while (f - d >= loop_a_ + loop_lj_ - DECK_BLENDE);
        naht(s + i, d);
      }
#endif
      const int64_t f = frame_bei(s + i);
      if (direkt_) lies(m_, f, g, a, b);
      else lies_frei(m_, kopf_bei(s + i), g, a, b);
      if (!ein_.offen()) {  // F10: Einblende aus dem Stand; ruhend keine Rechnung (bitgleich)
        ge = ein_.schritt();
        ge_an = true;
        a *= ge;
        b *= ge;
      }
      if (stopp_rest_ > 0) {
        gs = static_cast<float>(stopp_rest_ - 1) / DECK_STOPP_RAMPE;
        gs_an = true;
        a *= gs;
        b *= gs;
        if (--stopp_rest_ == 0) {
          laeuft_ = false;
          pos_f_ = f + 1;
          if (kl) {  // Vertrag 18: steht, der R3 ruht (Leer-Epoche am nächsten Block); der Ring ist mit der Rampe aus
            kl_offen_ = KlOffen::LEER;
            kl_les_.stumm();
          }
        }
      } else if (loop_l_ == 0 && f + 1 >= m_->frames) {  // letztes Frame gespielt: zu Ende gelaufen (§1.6: nicht mehr hörbar)
        laeuft_ = false;
        pos_f_ = m_->frames;
        if (kl) {
          kl_offen_ = KlOffen::LEER;
          kl_les_.stumm();
        }
      }
    }
    if (blende_rest_ > 0) {
      const float w = static_cast<float>(blende_len_ - blende_rest_ + 1) / static_cast<float>(blende_len_);
      float c = 0.0f, d = 0.0f;
      if (alt_schritt_ == 1.0) {
        lies(alt_m_, alt_f_++, g, c, d);
      } else {  // Welle 3: alter Kopf im Varispeed (Tausch), mit seinem Schritt
        lies_frei(alt_m_, alt_pos_, g, c, d);
        alt_pos_ += alt_schritt_;
      }
      a = a * w + c * (1.0f - w) * alt_gain_;
      b = b * w + d * (1.0f - w) * alt_gain_;
      if (--blende_rest_ == 0) {
        if (alt_m_ != m_) zurueck(alt_m_);
        alt_m_ = nullptr;
      }
    }
    // Keylock 7b.1: auf der Basis (direkt_) bleibt ein klingender Ring hörbar bis zum nächsten Ereignis (basis_halten)
    if (kl) {
      kl_les_.mische(i, s + i,
                     vor || (laeuft_ && m_ && kl_loop_ok() &&
                             (kl_an_ ? (!direkt_ || kl_les_.basis_halten())
                                     : (kl_halten_ && direkt_ && kl_les_.basis_halten()))),
                     ge, ge_an, gs, gs_an, a, b);
      if (vor) kl_vor_ = kl_les_.ring_hoerbar();  // 6a: der Ring klingt in der Vorlage
    }
    if (scrub_an_) {  // Hörbares Ziehen: der Deck-Weg weicht dem Ziehen (Überblendung SCRUB_BLENDE Samples)
      const float wd = 1.0f - scrub_gewicht(i);
      a *= wd;
      b *= wd;
    }
    l[i] += a;
    r[i] += b;
  }
  if (scrub_an_) scrub_block(s, n, l, r, vl_off);
}

}  // namespace cdj

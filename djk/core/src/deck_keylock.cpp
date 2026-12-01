// Deck: keylock planning and the window plan (kl_*, kl_wplan_*, vari_vorab, kl_einfrieren). Split out of deck.cpp (W1-K5), moved unchanged.
#include <algorithm>
#include <cmath>
#include <cstdio>

#include <cypherdj/deck.h>

#include "deck_read.h"

namespace cdj {

// ------------------------------------------------------------------------------------------------ Keylock (Task 2)

void Deck::setze_keylock(DehnerBasis* d, StreckPost* post) noexcept {
  kl_ = d;
  kl_post_ = post;
  kl_les_.verbinde(d, post, k_, gen_);
  // Task 2.5b: der Kern hängt den Dehner im Betrieb erst an, wenn er gebaut ist (Kern::keylock_bauen); läuft das Deck da
  // schon (Varispeed seit dem Start oder dem Neustart), setzt es am nächsten Blockanfang an
  // Beim Neustart hängen die Dehner immer erst nach decks_nachladen an: diese Zeile trägt den Ansatz nach dem Neustart
  // darum mit (neben setze_anker oben); die Mutation NEUSTART_OHNE_ANSATZ nimmt beide Träger weg.
#if !defined(CYPHERDJ_MUTATION_KEYLOCK_SPAET_OHNE_ANSATZ) && !defined(CYPHERDJ_MUTATION_KEYLOCK_NEUSTART_OHNE_ANSATZ)
  if (d && laeuft_ && kl_offen_ == KlOffen::NICHTS) kl_offen_ = KlOffen::ANSATZ;
#endif
}

void Deck::keylock(int64_t s, bool an) noexcept {
  if (an == kl_an_) return;
  // Keylock 7c.4 (a, Entscheidung der Hauptinstanz 08.10.): Knopf aus auf der Basis bei hörbarem Ring: der Ring bleibt
  // hörbar bis zum nächsten Ereignis bzw. bis das Tempo die Basis verlässt (dann normal in den Varispeed-Weg)
#ifndef CYPHERDJ_MUTATION_KEYLOCK_AUS_BASIS_EINFRIEREN
  if (!an && kl_bereit() && direkt_ && kl_les_.ring_hoerbar() && !kl_les_.blendet()) {
    kl_an_ = false;
    kl_halten_ = true;
    return;
  }
#endif
  if (an && kl_halten_) {  // wieder an: der gehaltene Ring läuft weiter
    kl_an_ = true;
    kl_halten_ = false;
    return;
  }
#ifdef CYPHERDJ_MUTATION_PLAN_KNOPF_VOLL
  if (!an) kl_einfrieren(s);  // Fehlerfall (Stand e0968ef9): auch in der Vorlage 960 Frames, der Keylock-Einsatz klingt neben dem Varispeed
#else
  // Fix-Runde 2 Doppel-1: in der Vorlage eines geplanten Starts nur die kurze Ausblende; der Einsatz kommt danach im Varispeed, der
  // eingefrorene Keylock-Einsatz klänge sonst rund 20 ms daneben (60 BPM 416 Hz 0,271 neben 195 Hz 0,179)
  if (!an) kl_einfrieren(s, kl_vor_ ? DECK_VORLAGE_AUS : STRECK_BLENDE);
#endif
  kl_an_ = an;
  kl_ereignis(s);
}

// Nach einem Ereignis bei s: läuft das Deck (Keylock an; mit oder ohne Loop, Task 5), ein Ansatz auf s + ANSATZ_FRIST, sonst
// die Leer-Epoche.
void Deck::kl_ereignis(int64_t s) noexcept {
  if (!kl_bereit()) return;
  kl_halten_ = false;  // 7c.4: ein Ereignis beendet den gehaltenen Ring (es friert vorher ein)
  const bool band = kl_an_ && laeuft_ && m_ && kl_loop_ok();
  if (!band && kl_les_.ist_leer() && kl_les_.anfrage() != 0 && (!kl_band_ || kl_band_->m == m_)) return;  // schon leer
  kl_anfordern(s, band);
}

// Auftrag an den Leser: mit_band Ansatz mit dem Band des geladenen Materials, Anker = Kopf bei s; sonst Leer-Epoche.
// Wechselte das Material oder der Loop, wird das alte Band mit diesem Auftrag abgegeben (StreckLeihe, Vertrag 4). Ein Band
// ändert sich nie, solange es verliehen ist (der Dehner liest es aus zwei Fäden, stretcher.h): ein neuer Loop nimmt einen
// neuen Platz (Task 5).
bool Deck::kl_band_passt(const DeckBand* b) const noexcept {
  // 6b (3.5): ein PlanBand passt nie (Versatz, Wechsel); das nächste Ereignis nimmt ein gewöhnliches Band mit Anker in Material
  return !b->plan() && b->m == m_ && b->loop_l == loop_l_ && (loop_l_ == 0 || (b->loop_a == loop_a_ && b->loop_lx == loop_lx_));
}

void Deck::kl_anfordern(int64_t s, bool mit_band) noexcept {
  if (!kl_bereit()) return;
  if (kl_plan_.aktiv || kl_vor_) kl_plan_fallen(s);  // Keylock 6a: jedes Ereignis nimmt einen geplanten Start zurück
  // Keylock 6b (3.6 Punkt 3, 3.7): ein Ereignis mit neuem Auftrag nimmt den Wechselplan und einen offenen Gegenwechsel zurück; ihre
  // PlanBänder gehen über den Epochenweg (abgeben mit diesem Auftrag), der neue Ansatz liest sie nicht
  const DeckBand* plan_ab[2] = {nullptr, nullptr};
  if (kl_wplan_.aktiv) {
    plan_ab[0] = kl_wplan_.neu;
    if (!kl_wplan_.selbst) kl_verw6b();  // „gespielt“ ist schon gezählt (S3)
    kl_wplan_.aktiv = false;
  }
  if (kl_gegen_.aktiv) {
    plan_ab[1] = kl_gegen_.plan.neu;
    kl_gegen_.aktiv = false;
    kl_verw6b();  // Gegenwechsel offen: der Abbruch endet hier (Zone 3 mit Brücke oder Ereignis)
  }
  DeckBand* alt = nullptr;
  if (kl_band_ && !kl_band_passt(kl_band_)) {
    alt = kl_band_;
    kl_band_ = nullptr;
  }
  if (mit_band && !kl_band_) {
    kl_band_ = kl_nimm();
    if (kl_band_) {
      kl_band_->m = m_;
      kl_band_->g = kl_g_;
      kl_band_->loop_a = loop_l_ > 0 ? loop_a_ : 0;
      kl_band_->loop_l = loop_l_;
      kl_band_->loop_lx = loop_l_ > 0 ? loop_lx_ : 0.0;
    } else {
      ++kl_kein_platz_;  // alle Plätze verliehen: diesmal ohne Ring (Varispeed), kein Zugriff auf fremdes Material
      mit_band = false;
    }
  }
  uint32_t nr;
  if (mit_band) {
#ifdef CYPHERDJ_MUTATION_KEYLOCK_ANKER_DANEBEN
    const double fehl = 1920.0;  // Fehlerfall der Prüfung: Anker 40 ms daneben (ganze Perioden eines 1-kHz-Sinus)
#else
    const double fehl = 0.0;
#endif
    // Loop-Drift: der Anker ist die UNGEWICKELTE Quellposition (Kopf + R(j), j Nähte seit loop_an), in der das Band seine
    // Nähte zählt (DeckBand::band); so wickelt der Ring auch nach einem Ansatz im Durchlauf j dieselben Längen wie das Deck
#ifdef CYPHERDJ_MUTATION_KEYLOCK_ANKER_OHNE_WICKEL
    const double wickel = 0.0;  // Fehlerfall der Prüfung (F4): gewickelter Anker, Test 35 loop_ansatz_band rot
#else
    const double wickel = loop_l_ > 0 ? static_cast<double>(loop_naht_r(loop_lx_, loop_j_)) : 0.0;
#endif
    kl_band_->still_bis.store(INT64_MIN, std::memory_order_relaxed);  // 6a: ein gewöhnlicher Ansatz ist nie still
    nr = kl_les_.ansetzen(s, kl_band_, DehnerAnker{k_->beat_at(static_cast<double>(s)), kopf_bei(s) + wickel + fehl});
    kl_les_merke(kl_band_);
  } else {
    nr = kl_les_.leer(s);
  }
  if (alt) kl_leihe_.abgeben(alt, nr);
  for (const DeckBand* b : plan_ab)
    if (b) kl_leihe_.abgeben(b, nr);
}

// ------------------------------------------------------------------------------------------------ Keylock 6a
// Start aus dem Stand, geplant (Plan Task 6, Detailschnitt 3.8; Muster der früheren LoopBoxen::kl_ansetzen mit Vorlauf, 7b.2, 7c.1 bis 7c.3).
bool Deck::kl_plane_start(int64_t n0, int64_t s_t, double b_t, int64_t f, uint64_t schluessel) noexcept {
#ifdef CYPHERDJ_MUTATION_PLAN_START_AUS
  (void)n0, (void)s_t, (void)b_t, (void)f, (void)schluessel;
  return false;  // Fehlerfall: Stand vor 6a (kein Plan, jeder Start über die Brücke)
#else
  // 2.3: nur ein stehendes Deck ohne Loop im Keylock, Ziel außerhalb der Basis (dort klingt der Direktweg), Ziel nicht vorbei
#ifdef CYPHERDJ_MUTATION_PLAN_BASIS_PLANEN
  const bool basis = false;  // Fehlerfall: der Planer ignoriert die Basis (geplant_negativ a rot)
#else
  const bool basis = direkt_ueber(s_t, 1);
#endif
#ifdef CYPHERDJ_MUTATION_PLAN_OHNE_F_MIN
  const bool langsam = false;  // Fehlerfall (Stand 9f78da53): jeder Faktor wird geplant
#else
  // Fix-Runde 1 F4: unter DECK_START_F_MIN ist die Vorlage nicht gemessen (rohes R3 liegt dort schon vor E − 768)
  const bool langsam = k_ && m_ && k_->bpm_at(static_cast<double>(s_t)) / m_->basis_bpm < DECK_START_F_MIN - 1e-9;
#endif
  const bool moeglich =
      kl_bereit() && kl_an_ && m_ && !laeuft_ && loop_l_ == 0 && schluessel != 0 && s_t >= n0 && !basis && !langsam;
  if (!moeglich) {
    if (kl_plan_.aktiv) kl_plan_verwerfen(n0);
    return false;
  }
  if (kl_plan_.aktiv && kl_plan_.schluessel == schluessel && kl_plan_.f == f && kl_plan_.b == b_t &&
      kl_les_.anfrage() == kl_plan_.nr) {
    kl_plan_.s_t = s_t;  // derselbe Plan; eine Rampe verschiebt nur das Einsatz-Sample (der Anker hängt am Beat)
    return true;
  }
#ifdef CYPHERDJ_MUTATION_PLAN_OHNE_FRUEHANSATZ
  const int64_t v_min = DECK_START_VORLAUF;  // Fehlerfall (Stand 9f78da53): unter dem vollen Vorlauf kein Plan, volle Brücke
#else
  const int64_t v_min = ANSATZ_FRIST + 1;  // F3: der frühe Ansatz muss vor s_t liegen (s_h = n0 + ANSATZ_FRIST < s_t)
#endif
  if (s_t - n0 < v_min) {  // zu kurz: kein Plan (ein Neuanker so spät nimmt den alten zurück)
    if (kl_plan_.aktiv) kl_plan_verwerfen(n0);
    if (kl_kurz_schluessel_ != schluessel) {
      kl_kurz_schluessel_ = schluessel;
      ++kl_geplant_kurz_;
    }
    return false;
  }
  if (kl_vor_) kl_vorlage_aus(n0);  // 7c.2: Neuanker, während der Ring der Vorlage klingt: er blendet erst aus
  DeckBand* alt = nullptr;
#ifdef CYPHERDJ_MUTATION_PLAN_RASTER_NEUER_PLATZ
  if (kl_band_ && kl_plan_.aktiv) {  // Fehlerfall (Box Stand 7b): ein Neuanker im wartenden Deck nimmt einen neuen Platz
    alt = kl_band_;
    kl_band_ = nullptr;
  }
#endif
  if (kl_band_ && !kl_band_passt(kl_band_)) {
    alt = kl_band_;
    kl_band_ = nullptr;
  }
  if (!kl_band_) {
    kl_band_ = kl_nimm();
    if (!kl_band_) {  // alle Plätze verliehen: kein Plan (am Ziel der heutige Weg)
      ++kl_kein_platz_;
      if (alt) kl_leihe_.abgeben(alt, kl_les_.leer(n0));
      kl_plan_.aktiv = false;
      return false;
    }
    kl_band_->m = m_;
    kl_band_->g = kl_g_;
    kl_band_->loop_a = 0;
    kl_band_->loop_l = 0;
    kl_band_->loop_lx = 0.0;
  }
#ifdef CYPHERDJ_MUTATION_PLAN_START_OHNE_VORLAGE
  // Fehlerfall: Ansatz wie bei jedem Ereignis (s_h = n0 + ANSATZ_FRIST), kein Start aus Stille, keine Vorlage
  const int64_t s_h = n0 + ANSATZ_FRIST;
  const bool still = false;
#else
  const int64_t s_h = std::max<int64_t>(n0 + ANSATZ_FRIST, s_t - STRECK_EINSCHWING - DECK_VORLAGE);
#ifdef CYPHERDJ_MUTATION_PLAN_STILL_KURZE_VORLAGE
  const bool still = s_h + STRECK_EINSCHWING <= s_t;  // Fehlerfall (Stand e0968ef9, wie die Box): still auch mit verkürzter Vorlage
#else
  // Fix-Runde 2 F3-R1 (Entscheid der Hauptinstanz): Start aus Stille nur mit voller Vorlage (V ≥ DECK_START_VORLAUF). Mit verkürzter
  // Vorlage (V 5504 bis 6271) setzte der Ring nach dem Beginn des R3-Vorlaufs hart ein (80 BPM Klick bis 0,4889).
  const bool still = s_h == s_t - STRECK_EINSCHWING - DECK_VORLAGE;
#endif
#endif
  // Quellframe des Einsatzes (kopf(s_t) im Dehner, ohne Loop ungewickelt = f); davor liefert das Band Stille. Gleiches Band
  // bei einem Neuanker: der Wert wird atomar nachgezogen (7c.3), eine alte, noch rechnende Epoche ist im Stand nicht hörbar.
  kl_band_->still_bis.store(still ? f : INT64_MIN, std::memory_order_relaxed);
#ifndef CYPHERDJ_MUTATION_PLAN_LEER_NIMMT_PLAN
  // Fix-Runde 1 F1/Q1: ein offener Auftrag des stehenden Decks (Leer-Epoche nach dem Ende der Stopp-Rampe, setze_position) ist mit
  // diesem Ansatz erledigt; Deck::block nähme sonst am selben Blockanfang den eben gebauten Plan zurück (Brücke trotz Vorlauf).
  kl_offen_ = KlOffen::NICHTS;
#endif
  const uint32_t nr = kl_les_.ansetzen_ab(n0, s_h, kl_band_, DehnerAnker{b_t, static_cast<double>(f)});
  kl_les_merke(kl_band_);
  if (still) kl_les_.aus_stille();
  if (alt) kl_leihe_.abgeben(alt, nr);
  kl_plan_.aktiv = true;
  kl_plan_.schluessel = schluessel;
  kl_plan_.f = f;
  kl_plan_.b = b_t;
  kl_plan_.s_t = s_t;
  kl_plan_.nr = nr;
  kl_plan_.still = still;
  return true;
#endif
}

// Trägt der Plan den Start bei Frame f mit diesem Schlüssel? Dieselbe Aktion (Schlüssel), derselbe Startframe, kein Ereignis
// seit dem Planen (Anfrage des Lesers), das Deck steht noch ohne Loop, und der Ring ist da oder als Start aus Stille bereit.
bool Deck::kl_plan_traegt(int64_t f, uint64_t schluessel) const noexcept {
#ifdef CYPHERDJ_MUTATION_PLAN_AUSFUEHRUNG_FRIERT
  (void)f, (void)schluessel;
  return false;  // Fehlerfall: am Ziel trotz Plan der heutige Weg (neuer Ansatz, Brücke)
#else
  return kl_plan_.aktiv && schluessel != 0 && schluessel == kl_plan_.schluessel && f == kl_plan_.f && !laeuft_ && m_ &&
         loop_l_ == 0 && kl_bereit() && kl_an_ && kl_les_.anfrage() == kl_plan_.nr && !kl_les_.ist_leer() &&
         // Start aus Stille: Ring da oder bereit (3.8 Punkt 5). Früher Ansatz ohne still (F3): der Ring darf noch nicht klingen,
         // das Deck setzt im Varispeed ein und der Leser blendet bei s_h + STRECK_EINSCHWING über die Brücke ein.
         (kl_plan_.still ? (kl_les_.ring_hoerbar() || kl_les_.still_bereit()) : !kl_les_.ring_beteiligt());
#endif
}

void Deck::kl_plan_fallen(int64_t s) noexcept {
  if (kl_plan_.aktiv) ++kl_geplant_verw_;
  kl_plan_.aktiv = false;
  if (kl_vor_) kl_vorlage_aus(s);
}

void Deck::kl_plan_verwerfen(int64_t s) noexcept {
  if (kl_wplan_.aktiv) kl_wplan_verwerfen(s);  // 6b: Zonen, Gegenwechsel (3.7)
  if (!kl_plan_.aktiv) return;
  kl_plan_fallen(s);
  kl_ereignis(s);  // das Deck steht: Leer-Epoche, der R3 ruht (Vertrag 18)
}

// 7c.2 (Box: frühere LoopBoxen::kl_vorlage_aus): ein Ereignis in der Vorlage schaltete den schon hörbaren Ring sonst hart ab. Der Leser
// friert ein, was klingt (ist es schon eingefroren, etwa vom Knopf, bleibt diese Blende), und block() spielt die Ausblende
// gegen Stille (das Deck steht: der Varispeed-Weg ist 0); setzt das Deck derweil ein, blendet sie in dessen Weg.
void Deck::kl_vorlage_aus(int64_t s) noexcept {
  kl_vor_ = false;
#ifdef CYPHERDJ_MUTATION_PLAN_VORLAGE_STUMM
  (void)s;
  kl_les_.stumm();  // Fehlerfall (Box Stand 7b): hart aus
#else
  // Fix-Runde 1 Q2: der Start fällt, sein Einsatz darf nicht mehr klingen: kurze Ausblende (DECK_VORLAGE_AUS) statt bis zu 960
  // Frames, in denen der Einsatz läge
#if defined(CYPHERDJ_MUTATION_PLAN_VORLAGE_VOLL)
  const int lang = STRECK_BLENDE;  // Fehlerfall (Stand 9f78da53): volle Ausblende, der Einsatz klingt darin
#elif defined(CYPHERDJ_PROBE_VORLAGE_BIS_EINSATZ)
  // Probe (Vorschlag der Prüfung): nur Frames vor dem Einsatz, min(960, s_t − s); unter 128 lehnt der Leser ab (hart stumm)
  const int lang = static_cast<int>(std::clamp<int64_t>(kl_plan_.s_t - s, 0, STRECK_BLENDE));
#else
  const int lang = DECK_VORLAGE_AUS;
#endif
  if (!kl_les_.blendet() && !kl_einfrieren(s, lang)) kl_les_.stumm();  // weniger als STRECK_ALT_MIN Frames: nichts zum Ausblenden
#endif
}

// ------------------------------------------------------------------------------------------------ Keylock 6b
// Geplantes Ereignis auf laufendem Deck, Wechsel in der Quelle (Plan Task 6, Detailschnitt 3.3 bis 3.7, Bauart Q).
bool Deck::kl_plane(int64_t n0, const KlAktion& a) noexcept {
  KlWPlan& P = kl_wplan_;
  if (P.aktiv) {  // ein Plan je Deck: derselbe bleibt (s_t folgt der Karte, kl_wplan_s_t), ein anderer wartet
    return !P.selbst && a.id == P.id && a.ab_beat == P.ab_beat;
  }
  auto nein = [this](int grund) {
    ++kl_plan_abgelehnt_;
    ++kl_plan_grund_[grund];
    return false;
  };
  // Hat der Thread diese Aktion schon verfehlt (zu spät), wäre jeder weitere Versuch noch später: einmal, nicht je Block
  if (a.id == kl_wplan_fehl_id_ && a.ab_beat == kl_wplan_fehl_b_) return nein(0);
  // 2.3 und 3.4: laufend im Ring, ohne Loop (6b-1), kein anderer Plan, kein Gegenwechsel offen (ein Wechsel je Deck zugleich)
  if (!kl_bereit() || !kl_an_ || !m_ || !laeuft_ || stopp_rest_ > 0 || kl_halten_ || loop_l_ != 0 || a.id == 0) return nein(1);
  if (kl_plan_.aktiv || kl_vor_ || kl_gegen_.aktiv || !kl_band_ || !ein_.offen()) return nein(2);
  const bool loop_an = a.art == KL_LOOP_AN;
  if (!loop_an && a.art != KL_SPRUNG && a.art != KL_HOTCUE && a.art != KL_START) return nein(3);
#ifdef CYPHERDJ_MUTATION_PLAN_LOOP_LEER
  if (loop_an) return nein(4);  // Fehlerfall: kein Plan für Loop an (P5 rot)
#endif
  if (loop_an ? a.loop_l <= 0 : a.loop_l != 0) return nein(5);
  if (a.s_t <= n0 || direkt_ || direkt_ueber(a.s_t, 1)) return nein(6);  // 2.3 Punkt 2: Ziel auf der Basis
  if (!kl_les_.ring_hoerbar() || kl_les_.blendet() || kl_les_.ist_leer()) return nein(7);  // 2.3 Punkt 4
  const uint32_t e = kl_les_.epoche();
  if (e == EPOCHE_KEINE || kl_->quittiert_e() != e || kl_->epoche() != e) return nein(8);  // Epoche bestätigt und aktiv
  // Zustand der Epoche vor dem Wechsel: bei einem PlanBand der Zustand nach dessen Wechsel (das Deck spielt ihn schon). Gilt nur für
  // Bandpositionen hinter dem alten p_sw; vorher liest niemand mehr (Thread und Ansätze liegen dahinter, Ansätze lesen ab kopf(s_h)).
  const DeckBand& alt = *kl_band_;
  const bool alt_plan = alt.p_sw != INT64_MAX;
  const int64_t off_c = alt_plan ? alt.off_neu : alt.off;
  const int64_t la = alt_plan ? alt.loop2_a : alt.loop_a, ll = alt_plan ? alt.loop2_l : alt.loop_l;
  const double llx = alt_plan ? alt.loop2_lx : alt.loop_lx;
  if (ll != 0) return nein(9);  // das Band wickelt (Loop): 6b-2, nicht hier
  const DehnerAnker an = kl_les_.anker();
  const double fpb = FRAMES_JE_MINUTE / m_->basis_bpm;
  // Kopf des Decks = Kopf des Dehners + Versatz (sonst stimmt das PlanBand nicht zum Zustand des Decks)
  const double kopf_d = an.f + (k_->beat_at(static_cast<double>(n0)) - an.b) * fpb + static_cast<double>(off_c);
  if (std::fabs(kopf_bei(n0) - kopf_d) > 2.0) {
    return nein(10);
  }
#ifdef CYPHERDJ_MUTATION_PLAN_P_SW_AUS_SAMPLE
  // Fehlerfall: p_sw aus dem Ziel-Sample, linear mit dem Tempo beim Planen (eine Rampe dazwischen verschiebt den Sprung, P9 rot)
  const int64_t p_sw = std::llround(kopf_d - static_cast<double>(off_c) +
                                    static_cast<double>(a.s_t - n0) * k_->bpm_at(static_cast<double>(n0)) / m_->basis_bpm);
#else
  const int64_t p_sw = std::llround(an.f + (a.ab_beat - an.b) * fpb);  // 3.1: am Beat
#endif
  int64_t p_gleich;
  int x;
  int64_t off_neu;
  if (loop_an) {
    // Q ohne Sprung (2.2): das Band mit Loop liefert bis zur ersten Naht dasselbe; sie beginnt bei Material a − 128 + R(1)
    const double lx = a.loop_lx > 0.0 ? a.loop_lx : static_cast<double>(a.loop_l);
    p_gleich = a.loop_a - DECK_BLENDE + loop_naht_r(lx, 1) - off_c;
    if (p_gleich <= p_sw) return nein(11);  // der Kopf läge am Ziel schon hinter der ersten Naht
    x = 0;
    off_neu = off_c;
  } else {
#ifdef CYPHERDJ_MUTATION_PLAN_OHNE_BLENDE
    x = 0;  // Fehlerfall: harter Schnitt (P2 rot über den Rest-RMS)
#else
    x = PLAN_BLENDE_VOR;
#endif
    p_gleich = p_sw - x;
#ifdef CYPHERDJ_MUTATION_PLAN_OHNE_SPRUNG
    off_neu = off_c;  // Fehlerfall: kein Sprung im Band (P1m, P3 rot; P1 bleibt grün)
#else
    off_neu = a.f_neu - p_sw;
#endif
  }
  DeckBand* nb = kl_nimm();
  if (!nb) {
    ++kl_kein_platz_;
    return nein(12);
  }
  nb->m = m_;
  nb->g = kl_g_;
  nb->off = off_c;
  nb->loop_a = la;
  nb->loop_l = ll;
  nb->loop_lx = llx;
  nb->still_bis.store(alt.still_bis.load(std::memory_order_relaxed), std::memory_order_relaxed);
  nb->p_sw = p_sw;
  nb->off_neu = off_neu;
  nb->x = x;
  nb->loop2_a = loop_an ? a.loop_a : 0;
  nb->loop2_l = loop_an ? a.loop_l : 0;
  nb->loop2_lx = loop_an ? (a.loop_lx > 0.0 ? a.loop_lx : static_cast<double>(a.loop_l)) : 0.0;
  WechselAuftrag w;
  w.epoche = e;
  w.neu = nb;
  w.p_gleich_bis = p_gleich;
  P = KlWPlan{};
  P.aktiv = true;
  P.id = a.id;
  P.ab_beat = a.ab_beat;
  P.art = a.art;
  P.f_neu = a.f_neu;
  P.loop_a = nb->loop2_a;
  P.loop_l = nb->loop2_l;
  P.loop_lx = nb->loop2_lx;
  P.wnr = kl_->wechsel(w);
  P.epoche = e;
  P.anfrage = kl_les_.anfrage();
  P.neu = nb;
  P.p_sw = p_sw;
  P.p_gleich = p_gleich;
#ifdef CYPHERDJ_MUTATION_PLAN_LEIHE_FRUEH_FREI
  kl_leihe_.abgeben_wechsel(kl_band_, P.wnr);  // Fehlerfall (Entwurf): Altband frei mit der Annahme (pflege mit wechsel_gelesen)
#endif
  return true;
}

// Einen Platz der Leihe nehmen. Ein Eintrag in kl_frei_, der auf diesen Platz zeigt, ist veraltet (der Platz war frei, sonst hätte nimm
// ihn nicht gegeben) und fällt hier, bevor er den neu verliehenen Platz über den Epochenweg freigibt (Fund aus P20: rueckgabe() pflegt
// die Leihe zwischen zwei Blöcken, das nächste Ereignis nahm den Platz, kl_wplan_pflege gab ihn als „Altband“ frei; test frei_veraltet).
// Der genommene Platz beginnt als gewöhnliches Band (kein Wechsel, nicht still): kl_anfordern und kl_plane_start setzen nur Material und
// Loop; ein Platz, der ein PlanBand war, trüge sonst dessen Sprung in den neuen Ansatz (Fund aus P20, test platz_wieder: 6 von 6 Runden
// verborgener Sprung). Die Generation des Prüfbaus bleibt (die Zuweisung kopiert sie nicht).
DeckBand* Deck::kl_nimm() noexcept {
  DeckBand* b = kl_leihe_.nimm();
#ifndef CYPHERDJ_MUTATION_PLAN_PLATZ_ALT  // Fehlerfall (Stand vor dem Fund): die Felder des alten PlanBands bleiben
  if (b) *b = DeckBand{};
#endif
#ifndef CYPHERDJ_MUTATION_PLAN_FREI_VERALTET  // Fehlerfall (Stand vor dem Fund): der veraltete Eintrag bleibt
  for (int i = 0; b && i < kl_n_frei_;)
    if (kl_frei_[i].b == b) kl_frei_[i] = kl_frei_[--kl_n_frei_];
    else ++i;
#endif
  return b;
}

int64_t Deck::kl_wplan_s_t(const KlWPlan& p) const noexcept {
  return k_ ? std::llround(k_->sample_at(p.ab_beat)) : 0;
}

// So viele Ring-Frames ab s sind sicher ohne den geplanten Sprung: liegt ein Wechsel möglicherweise im R3 (angenommen oder noch
// offen, Gegenwechsel nicht angenommen), bis zum Ausgabe-Sample von p_gleich (Blende vor dem Ziel bzw. erste Naht). Ein Einfrieren
// (Ereignis, Unterlauf, Zone 3) nimmt höchstens so viel, damit der verworfene Sprung nicht im Eingefrorenen klingt.
// Ungeprüft [H]: R3 lässt eine Abweichung schon rund 2,8k Samples vor p_gleich_bis wirken (W2, W1b); diese Vorwirkung bleibt.
int Deck::kl_rein_bis(int64_t s) const noexcept {
  const KlWPlan* p = nullptr;
  if (kl_wplan_.aktiv && kl_ && kl_->wechsel_verfehlt() != kl_wplan_.wnr) p = &kl_wplan_;
  else if (kl_gegen_.aktiv && kl_ && kl_->wechsel_gelesen() != kl_gegen_.wnr2) p = &kl_gegen_.plan;
  if (!p || !k_ || !m_) return STRECK_BLENDE;
  const double fpb = FRAMES_JE_MINUTE / m_->basis_bpm;
  const int64_t s_g = std::llround(k_->sample_at(p->ab_beat + static_cast<double>(p->p_gleich - p->p_sw) / fpb));
  return static_cast<int>(std::clamp<int64_t>(s_g - s, 0, STRECK_BLENDE));
}

// Trägt der Plan das Ereignis am Ziel? Dieselbe Aktion (Schlüssel und Ziel-Beat, nicht s == s_t: eine Rampe verschiebt das
// Ziel-Sample, 3.4), dasselbe Ziel (f_neu bis DECK_PLAN_TOL_F, Loop gleich), kein Ereignis seit dem Planen (Anfrage des Lesers),
// dieselbe Epoche, der Wechsel angenommen (wechsel_gelesen() == wnr: ein Wechsel je Deck zugleich, stretcher.h; nicht von einer
// Erneuerung zurückgenommen), der Ring hörbar und nicht in einer Blende.
bool Deck::kl_wplan_traegt(uint64_t id, double b, int64_t f, int64_t la, int64_t ll, double llx) const noexcept {
#ifdef CYPHERDJ_MUTATION_PLAN_AUSFUEHRUNG_FRIERT
  (void)id, (void)b, (void)f, (void)la, (void)ll, (void)llx;
  return false;  // Fehlerfall: am Ziel trotz Plan der heutige Weg (Einfrieren, Brücke)
#else
  const KlWPlan& P = kl_wplan_;
  if (!P.aktiv || P.selbst || id == 0 || id != P.id || !(b == P.ab_beat)) return false;
#ifndef CYPHERDJ_MUTATION_PLAN_OHNE_PRUEFUNG  // Fehlerfall: f_neu, Loop und Anfrage ungeprüft (P17 rot)
  if (P.art != KL_LOOP_AN && std::llabs(f - P.f_neu) > DECK_PLAN_TOL_F) return false;
  if (ll != P.loop_l || (ll > 0 && (la != P.loop_a || llx != P.loop_lx))) return false;
  if (kl_les_.anfrage() != P.anfrage) return false;
#else
  (void)f, (void)la, (void)ll, (void)llx;
#endif
  return kl_bereit() && kl_an_ && laeuft_ && m_ && stopp_rest_ == 0 && loop_l_ == 0 && kl_les_.epoche() == P.epoche &&
         kl_->wechsel_gelesen() == P.wnr && kl_->wechsel_zurueckgenommen() != P.wnr && kl_les_.ring_hoerbar() &&
         !kl_les_.blendet();
#endif
}

// Ausführung: Zustand wie neu_anker ohne Ereignis (der Ring klingt: keine Blende, kein Einfrieren, kein Ansatz), der Leser nimmt das
// PlanBand, es wird Band der Epoche; das Altband geht auf den zweiten Freigabeweg (3.6: (L) jetzt erfüllt, (A) die Anfrage ist die
// des Planens, (T) mit der Bestätigung). kopf = false: der Kopf bleibt (Loop an).
void Deck::kl_wplan_zuende(int64_t s, int64_t f, bool kopf) noexcept {
  KlWPlan& P = kl_wplan_;
#ifdef CYPHERDJ_MUTATION_PLAN_KOPF_NEGATIV
  kopf = kopf && f >= 0;  // Fehlerfall (Stand vor dem Fund): f < 0 hieß „Kopf bleibt“ (sprung_vor_anfang rot)
#endif
  if (kopf) {  // (nicht f >= 0: ein Sprung vor den Materialanfang ist ein gültiger Kopf, Fund P20 bei s 5890909)
    neu_anker(s, f, false);
    // Der Kopf des Decks = Materialposition des PlanBands (Kopf des Dehners + off_neu), nicht nur bis auf die Rundung des Ziel-Samples
    // (s_t = round(sample_at(ab_beat)), bis 0,5 Frames): sonst trüge der nächste geplante Sprung ein Frame Phasensprung
    // (gemessen P13: 4 von 20 Hotcues, ±5 ct). Der Master-Beat des Ankers ist der, an dem das Band Frame f liefert.
    const DehnerAnker an = kl_les_.anker();
    anker_b_ = an.b + (static_cast<double>(f - P.neu->off_neu) - an.f) / (FRAMES_JE_MINUTE / m_->basis_bpm);
  }
  DeckBand* alt = kl_band_;
  const bool gespielt = P.selbst;  // Fix-Runde W3 S3: ein gespielter Abbruch zählt nur in kl_abbr_gespielt_
  kl_les_.plan_uebernehmen(P.neu, !gespielt);
  kl_les_merke(P.neu);
  kl_band_ = P.neu;
  if (alt && alt != P.neu) {
    kl_leihe_.abgeben_wechsel(alt, P.wnr);
    if (kl_n_frei_ < DECK_KEYLOCK_BAENDER) kl_frei_[kl_n_frei_++] = KlFrei{alt, kl_les_.anfrage()};
  }
  P.aktiv = false;
  P.selbst = false;
  if (!gespielt) ++kl_geplant_ok_;
}

// 3.7, Abbruch nach der Planung. Zone 1/2 (Auftrag ungelesen oder angenommen, Einspeisung vor p_gleich): Gegenwechsel aufs Altband,
// der Thread entscheidet (kl_wplan_pflege wertet aus). Nie angenommen (verfehlt): nichts rückgängig zu machen. Angenommen und so nah
// am Ziel, dass der Ring den Sprung schon trägt (weniger als STRECK_ALT_MIN sauberer Frames): der Sprung wird gespielt, das Deck führt
// ihn am Ziel selbst aus (Zustand gleich dem, was klingt).
void Deck::kl_wplan_verwerfen(int64_t s) noexcept {
  KlWPlan& P = kl_wplan_;
  if (!P.aktiv || P.selbst) return;
#ifdef CYPHERDJ_MUTATION_PLAN_ABBRUCH_IGNORIERT
  (void)s;
  return;  // Fehlerfall: der Abbruch verwirft den Plan nicht (P8 Zone 1/2 rot)
#else
  if (kl_->wechsel_verfehlt() == P.wnr) {  // nie im R3
    kl_leihe_.abgeben(P.neu, kl_les_.anfrage());
    P.aktiv = false;
    kl_verw6b();
    ++kl_abbr_frei_;
    return;
  }
#ifdef CYPHERDJ_MUTATION_PLAN_RUECKWECHSEL_AUS
  // Fehlerfall: Abbruch friert immer ein und setzt neu an (Brücke auch in Zone 2, P8 rot)
  if (!kl_einfrieren(s)) blende_von(m_, frame_bei(s), 1.0f);
  ++kl_abbr_bruecke_;
  kl_anfordern(s, true);
  return;
#endif
  if (kl_->wechsel_gelesen() == P.wnr && kl_rein_bis(s) < STRECK_ALT_MIN) {
    P.selbst = true;
    ++kl_abbr_gespielt_;
    return;
  }
  WechselAuftrag w;
  w.epoche = P.epoche;
  w.neu = kl_band_;  // Altband
  w.p_gleich_bis = P.p_gleich;
  kl_gegen_.aktiv = true;
  kl_gegen_.wnr1 = P.wnr;
  kl_gegen_.wnr2 = kl_->wechsel(w);
  kl_gegen_.anfrage = kl_les_.anfrage();
  kl_gegen_.plan = P;
  P.aktiv = false;  // gezählt wird, wenn der Thread entschieden hat (kl_wplan_pflege, S3)
#endif
}

// Je Block nach block_anfang (und einem Unterlauf): was der Leser und der Thread inzwischen entschieden haben.
void Deck::kl_wplan_pflege(int64_t s) noexcept {
  const uint32_t anf = kl_les_.anfrage();
  // 3.6 Punkt 3: Altbänder auf dem zweiten Weg, deren Anfrage sich änderte (Neuansatz vor der Bestätigung): der Epochenweg
  for (int i = 0; i < kl_n_frei_;) {
    const DeckBand* b = kl_frei_[i].b;
    const bool noch = kl_leihe_.verliehen([b](const DeckBand& x) { return &x == b; });
    if (noch && kl_frei_[i].anfrage != anf) kl_leihe_.abgeben(b, anf);
    if (!noch || kl_frei_[i].anfrage != anf) {
      kl_frei_[i] = kl_frei_[--kl_n_frei_];
      continue;
    }
    ++i;
  }
  KlWPlan& P = kl_wplan_;
  if (P.aktiv) {
    if (anf != P.anfrage || kl_les_.epoche() != P.epoche) {
      // Neuansatz des Lesers (Unterlauf, Wandern) oder neue Epoche: der Plan trägt nie mehr; das PlanBand frei mit dem Epochenweg
      kl_leihe_.abgeben(P.neu, anf);
      if (!P.selbst) kl_verw6b();
      P.aktiv = false;
    } else if (kl_->wechsel_verfehlt() == P.wnr) {  // der Thread nahm nicht an (zu spät): nie gelesen, gleich frei
      kl_wplan_fehl_id_ = P.id;
      kl_wplan_fehl_b_ = P.ab_beat;
      kl_leihe_.abgeben(P.neu, anf);
      P.aktiv = false;
      kl_verw6b();
    } else if (s >= kl_wplan_s_t(P)) {
      // Ziel erreicht, das Ereignis kam nicht (Abbruch ohne kl_plan_verwerfen, abgewiesen): wie ein Abbruch am Ziel
      if (!P.selbst) kl_wplan_verwerfen(s);
      if (P.aktiv && P.selbst) {
        const int64_t st = kl_wplan_s_t(P);
        if (P.art == KL_LOOP_AN) {
          loop_a_ = P.loop_a;
          loop_l_ = P.loop_l;
          loop_lx_ = P.loop_lx;
          loop_durchlauf_setzen(0);
          kl_wplan_zuende(st, 0, false);
        } else {
          kl_wplan_zuende(st, P.f_neu, true);
          loop_kopf_gesetzt(P.f_neu);
        }
      }
    }
  }
  KlGegen& G = kl_gegen_;
  if (!G.aktiv) return;
  if (anf != G.anfrage) {  // Neuansatz: das PlanBand mit dem Epochenweg
    kl_leihe_.abgeben(G.plan.neu, anf);
    G.aktiv = false;
    kl_verw6b();
  } else if (kl_->wechsel_gelesen() == G.wnr2) {  // Zone 1/2: Gegenwechsel angenommen, der R3 liest das Altband, keine Brücke
    kl_leihe_.abgeben_wechsel(G.plan.neu, G.wnr2);
    if (kl_n_frei_ < DECK_KEYLOCK_BAENDER) kl_frei_[kl_n_frei_++] = KlFrei{G.plan.neu, anf};
    G.aktiv = false;
    ++kl_abbr_zurueck_;
    kl_verw6b();
  } else if (kl_->wechsel_verfehlt() == G.wnr2) {
    if (kl_->wechsel_gelesen() == G.wnr1) {  // Zone 3: der Sprung liegt im R3
      if (kl_rein_bis(s) >= STRECK_ALT_MIN) {
        // Preis von Q: einfrieren (höchstens bis vor den Sprung), neuer Ansatz ohne Wechsel, Brücke
        if (!kl_einfrieren(s, STRECK_BLENDE, true)) blende_von(m_, frame_bei(s), 1.0f);
        ++kl_abbr_bruecke_;
        kl_anfordern(s, true);  // gibt das PlanBand mit dem neuen Auftrag ab
      } else {  // der Ring trägt den Sprung schon: gespielt
        kl_wplan_ = G.plan;
        kl_wplan_.aktiv = true;
        kl_wplan_.selbst = true;
        G.aktiv = false;
        ++kl_abbr_gespielt_;
      }
    } else {  // der erste Wechsel war nie angenommen (überschrieben oder verfehlt): nichts im R3
      kl_leihe_.abgeben(G.plan.neu, anf);
      G.aktiv = false;
      ++kl_abbr_frei_;
      kl_verw6b();
    }
  }
}

// Der Varispeed-Weg des jetzigen Kopfs für die nächsten n Samples, ohne Gain und ohne Blenden (für das Einfrieren).
void Deck::vari_vorab(int64_t s, int n, float* l, float* r) const noexcept {
  const float g[STEM_ANZAHL] = {stem_lin_[0], stem_lin_[1], stem_lin_[2], stem_lin_[3]};
  for (int j = 0; j < n; ++j) {
    if (!laeuft_ || !m_) {
      l[j] = r[j] = 0.0f;
    } else if (direkt_) {
      lies(m_, frame_bei(s + j), g, l[j], r[j]);
    } else {
      lies_frei(m_, kopf_bei(s + j), g, l[j], r[j]);
    }
  }
}

// Vertrag 8, Prüfung M1: ist der Ring am Hörbaren beteiligt (Ring hörbar oder Keylock-Blende läuft), friert der Leser ein,
// was gerade klingt, und blendet es vom aktuellen Gewicht weiter aus. Vor der Änderung des Kopfs aufrufen.
bool Deck::kl_einfrieren(int64_t s, int max_n, bool sprung_grenze) noexcept {
  if (!kl_bereit() || !kl_les_.ring_beteiligt()) return false;
  // Keylock 6b (3.7): liegt ein geplanter Sprung womöglich im R3, enthält das Eingefrorene ab kl_rein_bis(s) schon ein Stück davon.
  // Zone 3 (Abbruch ohne neues Ereignis, sprung_grenze): nur bis davor einfrieren; unter STRECK_ALT_MIN entscheidet der Aufrufer
  // („gespielt“). Ein Ereignis, das den Plan nicht trägt (Fix-Runde W3 S1, Entscheid der Hauptinstanz 09.10.): einfrieren wie ohne Plan
  // (max_n wie HEAD), das Stück Sprung in der Ausblende ist der Preis; gezählt in keylock_abbruch_ausblende. Vorher schaltete das Deck den
  // Ring dort hart stumm (Nachbarsprung bis 11 × des Ablaufs ohne Plan, w3-fix/s1).
  const int rein = kl_rein_bis(s);
#ifdef CYPHERDJ_MUTATION_PLAN_EREIGNIS_STUMM
  sprung_grenze = true;  // Fehlerfall (Stand 37fc3db4): auch ein Ereignis friert nur bis vor den Sprung ein bzw. schaltet stumm
#endif
  if (rein < max_n) {
    if (!sprung_grenze) {
      ++kl_abbr_ausblende_;
    } else {
      if (rein < STRECK_ALT_MIN) {
        kl_les_.stumm();
        return false;
      }
      max_n = rein;
    }
  }
  // Nachprüfung N1: Gain wie blende_von (Stopp-Rampe × Einblende); gs0 = Stopp-Gain, damit eine weiterlaufende Rampe
  // vom Stand beim Ereignis weiter wirkt
#ifdef CYPHERDJ_MUTATION_KEYLOCK_EINFRIEREN_OHNE_STOPP
  const float gs0 = 1.0f;  // Fehlerfall (Stand 2b/2c): Einfrieren nur mit der Einblende, ohne den Stand der Stopp-Rampe
#else
  const float gs0 = stopp_rest_ > 0 ? static_cast<float>(stopp_rest_) / DECK_STOPP_RAMPE : 1.0f;
#endif
  const float e = gs0 * (ein_.offen() ? 1.0f : ein_.wert());
  if (kl_les_.braucht_vari()) {
    float vl[STRECK_BLENDE], vr[STRECK_BLENDE];
    vari_vorab(s, STRECK_BLENDE, vl, vr);
    return kl_les_.einfrieren(s, e, gs0, vl, vr, STRECK_BLENDE, false, max_n);
  }
  return kl_les_.einfrieren(s, e, gs0, nullptr, nullptr, 0, false, max_n);
}

}  // namespace cdj

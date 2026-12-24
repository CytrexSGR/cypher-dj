// Scheibe 31: die Decks im Kern (INTERFACES.md §4.4, §5.5, §5.9, §6.3, §6.4, §13.1, §13.2, §16.1, §16.2).
// Befehle /k/deck/laden, entladen, start, stopp werden am Blockanfang einsortiert; Laden geht über einen Ring an den
// Lade-Faden (loader.h) und kommt als eingeblendetes, geprüftes Material zurück; start und stopp wirken am Sample ihres
// Ziel-Beats, auch mitten im Block (der Kern teilt den Block dort). Das Deck liest im Direktweg ohne Stretcher (ADR 020);
// eine Tempo-Änderung bei laufendem Deck wird abgelehnt (kein_stretcher), bis Scheibe 50 den Stretcher-Weg baut.
// Keine Allokation, keine Sperre, kein I/O im Callback. Die Decks im Neustart-Zustand: core_deck_state.cpp.
#include <errno.h>
#include <pthread.h>
#include <sys/mman.h>
#include <unistd.h>
#include <sched.h>
#include <semaphore.h>
#include <time.h>

#include <algorithm>
#include <vector>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <limits>

#include <cypherdj/dsp/values.h>

#include "cypherdj/core.h"
#include "cypherdj/pult_table.h"

namespace cdj {

namespace sw = cypherdj::stellwerk;
namespace dsp = cypherdj::dsp;

namespace {

constexpr double FRIST_BEATS[4] = {128.0, 64.0, 32.0, 16.0};  // §5.9 /e/frist

void kopiere(char* ziel, const char* quelle, size_t n) {
  size_t i = 0;
  if (quelle)
    for (; i + 1 < n && quelle[i]; ++i) ziel[i] = quelle[i];
  ziel[i] = '\0';
}

bool ist_cypher(const char* q) { return !std::strcmp(q, "cypher"); }

}  // namespace

static_assert(DECKS == PULT_MASK_PLAYER_KEYLOCK_PLAYERS_WIDTH && PULT_MASK_PLAYER_KEYLOCK_BITS <= std::numeric_limits<uint8_t>::digits, "pult.json masks.player_keylock: knopf_offen (deck_factory.h, uint8_t) holds one bit per player");

// §5.9: nach jedem neuen Lesekopf (start, Plan E9: sprung, hotcue) gelten nur die Schwellen als vorbei, die der Rest
// schon unterschreitet; die übrigen werden gemeldet, wenn sie fallen (Plan-Review E9 Befund 3).
static void frist_neu(DeckWerk& w, int d, int64_t s) {
  const double rest = w.deck[d].beats_bis_ende_bei(s);
  w.frist_gemeldet[d] = 0;
  for (int i = 0; i < 4; ++i)
    if (rest <= FRIST_BEATS[i]) w.frist_gemeldet[d] |= static_cast<uint8_t>(1u << i);
}

void Kern::decks_anlegen() {
  decks_ = std::make_unique<DeckWerk>();
  DeckWerk& w = *decks_;
  // Welle 3: Lesekopf am Beat der Kern-Uhr (Adresse fest, tempo_plan.h); Keylock: mit dem Zähler der Karte (Vertrag 10)
  for (Deck& dk : w.deck) dk.setze_karte(&plan_.karte(), plan_.generation_zeiger());
  const sw::ReglerTabelle& tab = sw_->tabelle();
  char p[64];
  auto such = [&](const char* fmt, int n, const char* rest) {
    std::snprintf(p, sizeof p, fmt, n, rest);
    return static_cast<int16_t>(tab.suche(p));
  };
  for (int d = 0; d < DECKS; ++d) {
    DeckRegler& r = w.reg[d];
    // K8: the strip rows of player d + 1 are those of the container whose PULT_CONTAINER_PLAYER is d + 1 (player 3 -> pad/1/*); the stem and transport rows stay deck/<n>/*
    const char* streifen = nullptr;
    for (int c = 0; c < PULT_CONTAINER; ++c)
      if (PULT_CONTAINER_PLAYER[c] == d + 1) streifen = PULT_CONTAINER_PFAD[c];
    auto streifen_such = [&](const char* rest) {
      if (!streifen) return static_cast<int16_t>(-1);
      std::snprintf(p, sizeof p, "%s/%s", streifen, rest);
      return static_cast<int16_t>(tab.suche(p));
    };
    r.trim = streifen_such("trim");
    r.fader = streifen_such("fader");
    r.pfl = streifen_such("pfl");
    r.ziel = streifen_such("ziel");
    r.xseite = streifen_such("xseite");
    for (int k = 0; k < STEM_ANZAHL; ++k) {
      char rest[16];
      std::snprintf(rest, sizeof rest, "stem/%s", STEM_NAMEN[k]);
      r.stem[k] = such("deck/%d/%s", d + 1, rest);
      if (r.stem[k] >= 0 && r.stem[k] < cypherdj::stellwerk::MAX_REGLER) {
        w.stem_deck[r.stem[k]] = static_cast<int8_t>(d);
        w.stem_nr[r.stem[k]] = static_cast<int8_t>(k);
      }
    }
  }
  for (int b = 0; b < PULT_BUSSE; ++b) {
    w.bus_fader[b] = such("bus/%d/%s", b + 1, "fader");
    w.bus_xseite[b] = such("bus/%d/%s", b + 1, "xseite");
  }
  w.xfader = static_cast<int16_t>(tab.suche("xfader"));
  w.master_pegel = static_cast<int16_t>(tab.suche("master/pegel"));
  w.knopf_regler = static_cast<int16_t>(tab.suche("keylock"));  // Keylock Task 3
}

void Kern::container_player_schliessen(int c, double beat0, bool hand) noexcept {
  if (c < 0 || c >= PULT_CONTAINER) return;
  const int d = PULT_CONTAINER_PLAYER[c] - 1;
  DeckWerk& w = *decks_;
  if (d < 0 || d >= DECKS || !w.deck[d].geladen()) return;   // nothing in the player: nothing the license guards (an empty player strip is free, see PrueferI3)
  const int16_t f = w.reg[d].fader;
  if (f < 0) return;
  if (hand && deck_laeuft_offen(d + 1)) return;   // a running open deck is already audible; the hand does not silence it (the load refuses the same deck, deck_hoerbar)
  sw_->cypher_fahrt_beenden(f);   // like the load: a running ramp of cypher must not reopen the fader afterwards
  sw_->setze_direkt(f, dsp::kStummDb);
  Ereignis x{};
  x.art = Ereignis::REGLER;
  x.sample = sample_;
  x.beat = beat0;
  kopiere(x.pfad, sw_->tabelle().def(f).pfad, sizeof x.pfad);
  x.wert = sw_->wert(f);
  sw::halter_text(sw_->halter(f), x.text, sizeof x.text);
  melde(x);
}

// The loudness trim a track load derives (trim_aus_lufs) calibrates the PLAYER, so it is a gain on the player branch of the container in front of the blend
// (container_fuellen), not on the strip: a module or a loop that fades in behind the same strip would pass it too, a +18.5 dB burst with a step when it ended.
// The strip trim is the hand's part and starts at 0 dB; the two ADD (the knob shows only the hand part, so turning it by 1 dB changes the deck by 1 dB).
// A load derives the auto part again and leaves the hand's trim alone.
void Kern::trim_auto_setzen(int d, const Material* m) noexcept {
  DeckWerk& w = *decks_;
  if (d < 0 || d >= DECKS) return;
  const float db = m ? dsp::trim_aus_lufs(ziel_lufs_, static_cast<float>(m->lufs_integriert)) : 0.0f;
  w.trim_auto_db[d] = db;
  w.auto_g[d] = std::pow(10.0f, db / 20.0f);   // a load or a restore: the player is closed or not running yet, no ramp
  trim_auto_melden(d);
}

float Kern::trim_auto_db(int d) const noexcept {
  if (d < 0 || d >= DECKS) return 0.0f;
  return decks_->trim_auto_db[d];
}

void Kern::trim_auto_melden(int d) noexcept {
  if (d < 0 || d >= DECKS) return;
  const DeckWerk& w = *decks_;
  if (w.reg[d].trim < 0) return;
  Ereignis x{};
  x.art = Ereignis::REGLER;
  x.sample = sample_;
  x.beat = plan_.karte().beat_at(static_cast<double>(sample_));
  kopiere(x.pfad, sw_->tabelle().def(w.reg[d].trim).pfad, sizeof x.pfad);
  const size_t n = std::strlen(x.pfad);   // "<strip>/trim" -> "<strip>/trim_auto"
  if (n + 6 >= sizeof x.pfad) return;
  std::memcpy(x.pfad + n, "_auto", 6);
  x.wert = player_gehoert(d) ? w.trim_auto_db[d] : 0.0f;
  kopiere(x.text, "frei", sizeof x.text);
  melde(x);
}


bool Kern::ein_deck_laeuft() const noexcept {
  for (int d = 0; d < DECKS; ++d)
    if (decks_->deck[d].laeuft()) return true;
  return false;
}

// §1.6: Kanalpegel = Trim + Fader; effektiv mit Bus oder Crossfader-Seite und master/pegel.
float Kern::effektiv_db(int d) const noexcept {
  if (!player_gehoert(d)) return dsp::kStummDb;   // K8: nobody hears a player whose container takes a module or nothing
  const DeckWerk& w = *decks_;
  const DeckRegler& r = w.reg[d];
  auto wert = [&](int16_t i, float vorgabe) { return i >= 0 ? sw_->wert(i) : vorgabe; };
  float p = dsp::kanalpegel_db(wert(r.trim, 0.0f) + w.trim_auto_db[d], wert(r.fader, -200.0f));
  if (dsp::ist_stumm(p)) return dsp::kStummDb;
  const int ziel = static_cast<int>(std::lround(wert(r.ziel, 0.0f)));
  int seite;
  if (is_bus(ziel)) {
    p += wert(w.bus_fader[ziel - 1], 0.0f);
    seite = static_cast<int>(std::lround(wert(w.bus_xseite[ziel - 1], 1.0f)));
  } else {
    seite = static_cast<int>(std::lround(wert(r.xseite, 1.0f)));
  }
  const float g = seitengewicht(seite, wert(w.xfader, 0.0f));
  if (!(g > 0.0f)) return dsp::kStummDb;
  return p + 20.0f * std::log10(g) + wert(w.master_pegel, 0.0f);
}

bool Kern::deck_offen(int n) const noexcept {
  if (!player_gehoert(n - 1)) return false;   // K8
  const DeckRegler& r = decks_->reg[n - 1];
  const float trim = (r.trim >= 0 ? sw_->wert(r.trim) : 0.0f) + decks_->trim_auto_db[n - 1];
  const float fader = r.fader >= 0 ? sw_->wert(r.fader) : -200.0f;
  return dsp::kanalpegel_db(trim, fader) > hoerbar_db_;
}

// §4.4 (2026-09-27): Laden und Entladen sind gesperrt, solange das Deck läuft UND sein Kanal offen ist. Ein stehendes
// Deck ist stumm und lädt auch bei offenem Fader; das Laden setzt den Fader ohnehin auf −200.
bool Kern::deck_laeuft_offen(int n) const noexcept { return decks_->deck[n - 1].laeuft() && deck_offen(n); }

bool Kern::deck_hoerbar(int n) const noexcept {
  return decks_->deck[n - 1].laeuft() && effektiv_db(n - 1) > hoerbar_db_;
}

void Kern::einsortieren31(const Befehl& c) {
  const double beat0 = plan_.karte().beat_at(static_cast<double>(sample_));
  DeckWerk& w = *decks_;
  const int d = c.deck - 1;
  auto ab = [&](const char* grund) { quittung(c.id, c.quelle, 6, sample_, beat0, grund); };
  if (d < 0 || d >= DECKS) return ab("unbekanntes_deck");  // prüft schon das Netz
  if (ist_cypher(c.quelle)) {  // §4.4, §4.7: Stopp-Taste und Deck-Halter
    if (sw_->ki_gestoppt()) return ab("ki_gestoppt");
    if (sw_->deck_beruehrt(c.deck)) return ab("deck_beruehrt");
  }
  Deck& dk = w.deck[d];
  if (c.art == Befehl::DECK_LADEN) {
    if (deck_laeuft_offen(c.deck)) return ab("deck_hoerbar");
    if (!lader_) return ab("material_fehlt");
    LadeAuftrag a{};
    a.id = c.id;
    kopiere(a.quelle, c.quelle, sizeof a.quelle);
    a.deck = c.deck;
    a.fassung = c.fassung;
    a.mit_stems = c.mit_stems;
    a.basis_bpm = c.bpm;
    kopiere(a.material_id, c.material_id, sizeof a.material_id);
    a.seq = ++w.seq;
    if (!lader_->auftraege.schiebe(a)) {  // Lader hängt: genau oder gemeldet (§16.1)
      quittung(c.id, c.quelle, 4, sample_, beat0, "zu_spaet");
      return;
    }
    w.laden_seq[d] = a.seq;
    ++w.laden_offen[d];
    quittung(c.id, c.quelle, 1, sample_, beat0);
    return;
  }
  if (c.art == Befehl::DECK_TAUSCH) {  // Welle 3 (ADR 028, §4.4): Fassung derselben Musik laden, Tausch bei ab_beat
    if (!dk.geladen()) return ab("nicht_geladen");
    if (!lader_) return ab("material_fehlt");
    if (!std::isfinite(c.ab_beat)) return ab("ausserhalb_bereich");
    LadeAuftrag a{};
    a.id = c.id;
    kopiere(a.quelle, c.quelle, sizeof a.quelle);
    a.deck = c.deck;
    a.fassung = c.fassung;
    a.mit_stems = dk.material()->mit_stems;  // §4.4: gleiche mit_stems wie geladen
    a.basis_bpm = c.bpm;
    kopiere(a.material_id, dk.material()->material_id, sizeof a.material_id);
    a.seq = ++w.seq;
    a.tausch = true;
    a.ab_beat = c.ab_beat;
    if (!lader_->auftraege.schiebe(a)) {
      quittung(c.id, c.quelle, 4, sample_, beat0, "zu_spaet");
      return;
    }
    quittung(c.id, c.quelle, 1, sample_, beat0);
    return;
  }
  if (c.art == Befehl::DECK_ENTLADEN) {
    if (deck_laeuft_offen(c.deck)) return ab("deck_hoerbar");
    if (!dk.geladen()) return ab("nicht_geladen");
    quittung(c.id, c.quelle, 1, sample_, beat0);
    if (w.lade_wartet[d]) {  // ein wartendes Laden davor fällt: es würde gleich wieder entladen (nie im Deck: zurück)
      w.lade_wartet[d] = false;
      if (w.laden_offen[d] > 0) --w.laden_offen[d];
      quittung(w.lade_warte[d].auftrag.id, w.lade_warte[d].auftrag.quelle, 7, sample_, beat0, "abbruch");
      if (w.n_rueck_warte < 8) w.rueck_warte[w.n_rueck_warte++] = w.lade_warte[d].material;
    }
    // Vertrag 4 (Prüfung m4): hat das Deck keinen Platz für die Rückgabe, wartet das Entladen auf die Quittung des Dehners
    if (!dk.rueck_frei() || w.entladen_wartet[d]) {
      if (w.entladen_wartet[d])  // Nachprüfung N2: ein noch wartendes Entladen davor fällt, dieses tritt an seine Stelle
        quittung(w.entladen_warte_id[d], w.entladen_warte_quelle[d], 7, sample_, beat0, "abbruch");
      w.entladen_wartet[d] = true;
      w.entladen_warte_id[d] = c.id;
      kopiere(w.entladen_warte_quelle[d], c.quelle, sizeof w.entladen_warte_quelle[d]);
      return;
    }
    entladen_ausfuehren(d, c.id, c.quelle);
    return;
  }
  if (c.art == Befehl::DECK_SCRUB) {  // Hörbares Ziehen (§4.4): sofort am Blockanfang, ohne Quittung (Strom bis ~60 Hz)
    const Material* m = dk.material();
    if (!m) return;  // nichts geladen: nichts zu ziehen
    const double delta_f = c.wert_beats * (FRAMES_JE_MINUTE / m->basis_bpm);
    if (c.nr == 1) roll_beenden(d, sample_);  // rollslip: grabbing the jog ends a roll
    if (c.nr == 1) dk.scrub_an(sample_, delta_f);
    else if (c.nr == 2) dk.scrub_ziel(sample_, delta_f);  // ohne Griff (Paket verloren) ohne Wirkung; der Wachhund im Deck löst auch ein hängendes Ziehen
    else dk.scrub_los(sample_, delta_f);
    return;
  }
  if (c.art == Befehl::DECK_RASTER) {  // Plan Grid (§4.4): sofort, absolut; andere Fassung geladen → nicht_geladen
    const Material* m = dk.material();
    if (!m || std::strcmp(m->material_id, c.material_id) != 0 || m->fassung != c.fassung || m->basis_bpm != c.bpm)
      return ab("nicht_geladen");
    const int64_t alt = dk.raster_versatz();
    quittung(c.id, c.quelle, 1, sample_, beat0);
    roll_beenden(d, sample_);  // rollslip: the grid moves the head, the roll ends first
    dk.setze_raster(sample_, c.versatz_f);
    if (w.cue_gesetzt[d]) w.cue_f[d] += c.versatz_f - alt;  // D1: der gesetzte Cue-Punkt wandert mit
    frist_neu(w, d, sample_);  // Review F11: das Materialende rückt mit dem Ton
    Ereignis x{};
    x.art = Ereignis::RASTER;
    x.deck = c.deck;
    kopiere(x.material_id, m->material_id, sizeof x.material_id);
    x.quell_beat = dk.quell_beat_bei(sample_);
    x.wert = static_cast<float>(static_cast<double>(c.versatz_f - alt) / 48.0);
    x.sample = sample_;
    x.beat = beat0;
    melde(x);
    quittung(c.id, c.quelle, 2, sample_, beat0);
    quittung(c.id, c.quelle, 3, sample_, beat0);
    return;
  }
  if (c.art == Befehl::DECK_SLIP) {  // rollslip (spec 3.2): immediate, valid on an empty deck too
    quittung(c.id, c.quelle, 1, sample_, beat0);
    slip_setzen(d, c.an == 1, sample_);
    for (int st : {2, 3}) quittung(c.id, c.quelle, st, sample_, beat0);
    return;
  }
  if (c.art == Befehl::DECK_HOTCUE_SETZEN) {  // Plan E9 (§4.4): sofort, ohne Ziel-Beat; /e/hotcue
    if (!dk.geladen()) return ab("nicht_geladen");
    if (c.nr < 1 || c.nr > 8) return ab("ausserhalb_bereich");
    w.hotcue[d][c.nr - 1] = c.quell_beat;  // NaN löscht
    quittung(c.id, c.quelle, 1, sample_, beat0);
    Ereignis h{};
    h.art = Ereignis::HOTCUE;
    h.deck = c.deck;
    kopiere(h.material_id, dk.material()->material_id, sizeof h.material_id);
    h.status = c.nr;
    h.quell_beat = c.quell_beat;
    h.sample = sample_;
    h.beat = beat0;
    melde(h);
    quittung(c.id, c.quelle, 2, sample_, beat0);
    quittung(c.id, c.quelle, 3, sample_, beat0);
    return;
  }
  // start, stopp (§4.4 Deck-Teile; Politik §16.1: start 0, stopp 1); Plan E9: loop, sprung, hotcue (Politik 0, 1, 2)
  if (!dk.geladen() && w.laden_offen[d] == 0) return ab("nicht_geladen");
  double ab_beat = c.ab_beat;
  int64_t s = std::llround(plan_.karte().sample_at(ab_beat));
  if (c.art == Befehl::DECK_START && c.takt == 1) {  // bar start (SYNC): bar phase of the playing deck, never earlier than asked
    double aus = 0.0;
    if (sync_takt_aus(d, c.quell_beat, s, &aus) && aus > 0.0) {
      ab_beat += aus;
      s = std::llround(plan_.karte().sample_at(ab_beat));
    }
  }
  if (s < sample_ && c.politik == 2 && c.raster_beats > 0.0) {  // raster > 0 prüft schon das Netz; hier gegen Endlosschleife  // §16.1 raster (Plan E9): nächster erreichbarer Rasterpunkt der Größe raster_beats
    ab_beat = c.raster_beats * std::ceil(beat0 / c.raster_beats - 1e-9);
    while ((s = std::llround(plan_.karte().sample_at(ab_beat))) < sample_) ab_beat += c.raster_beats;
  }
  const bool spaet = s < sample_;
  if (spaet && c.politik == 0) {
    quittung(c.id, c.quelle, 4, sample_, beat0, "zu_spaet");
    return;
  }
  DeckAktion* a = nullptr;
  for (DeckAktion& x : w.aktion)
    if (!x.belegt) {
      a = &x;
      break;
    }
  if (!a) return ab("ausserhalb_bereich");  // mehr als 64 wartende Deck-Befehle
  *a = DeckAktion{};
  a->belegt = true;
  a->art = c.art == Befehl::DECK_START ? 1 : c.art == Befehl::DECK_STOPP ? 2 : (c.art == Befehl::DECK_LOOP || c.art == Befehl::DECK_LOOP_LAENGE) ? 5
         : c.art == Befehl::DECK_SPRUNG ? 6 : c.art == Befehl::DECK_ROLL ? 9 : 7;
  a->verschoben = ab_beat != c.ab_beat;
  a->wert_beats = c.wert_beats;
  a->nr = c.nr;
  a->politik = static_cast<uint8_t>(c.politik);
  a->verspaetet = spaet;
  a->spaet_sample = sample_;
  a->deck = c.deck;
  a->seq = ++w.seq;
  a->id = c.id;
  a->ab_beat = ab_beat;
  a->quell_beat = c.art == Befehl::DECK_LOOP ? NAN : c.quell_beat;  // art 5: endlich = fester Loop-Start (DECK_LOOP_LAENGE), NaN = ab dem Kopf
  kopiere(a->quelle, c.quelle, sizeof a->quelle);
  kopiere(a->plan, c.plan, sizeof a->plan);
  kopiere(a->gruppe, c.gruppe, sizeof a->gruppe);
  kopiere(a->hoerschein, c.hoerschein, sizeof a->hoerschein);
  if (!spaet) quittung(c.id, c.quelle, 1, sample_, beat0);  // zu spät mit Politik 1: nur Quittung 5 am Start
}

// Entladen ausführen: sofort aus einsortieren31 oder wartend aus decks_uebernehmen (Vertrag 4, Prüfung m4)
void Kern::entladen_ausfuehren(int d, int64_t id, const char* quelle) {
  DeckWerk& w = *decks_;
  Deck& dk = w.deck[d];
  const double beat0 = plan_.karte().beat_at(static_cast<double>(sample_));
  for (DeckAktion& a : w.aktion)
    if (a.belegt && a.deck == d + 1) {
      if (!a.hand) quittung(a.id, a.quelle, 7, sample_, beat0, "abbruch");
      a.belegt = false;
    }
  if (w.stopp_offen[d]) quittung(w.stopp_id[d], w.stopp_quelle[d], 3, sample_, beat0);
  w.stopp_offen[d] = false;
  tausch_frei(d);  // Welle 3: ein wartender Tausch fällt mit
  w.entladen_m[d] = dk.material();
  w.entladen_id[d] = id;
  kopiere(w.entladen_quelle[d], quelle, sizeof w.entladen_quelle[d]);
  roll_slip_loeschen(d, true);
  dk.entlade(sample_);
  trim_auto_setzen(d, nullptr);  // no material, no auto gain: the deck reads 0, the event hides the page label (command path, not the callback)
  sw_->stems_geladen(d + 1, false);
  w.leer_melden[d] = true;
  quittung(id, quelle, 2, sample_, beat0);  // fertig, sobald das Material zurück ist (decks_uebernehmen)
}

void Kern::decks_uebernehmen() {
  DeckWerk& w = *decks_;
  const double beat0 = plan_.karte().beat_at(static_cast<double>(sample_));
  auto zurueck = [&](const Material* m) {  // Freigabe erst nach Rückgabe (ADR 015)
    if (!m) return;
    if (lader_ && lader_->rueckgabe.schiebe(const_cast<Material*>(m))) return;
    if (w.n_rueck_warte < 8) w.rueck_warte[w.n_rueck_warte++] = m;
  };
  // 1) Rückgaben: zuerst die wartenden, dann was die Decks abgelöst haben
  int n = w.n_rueck_warte;
  w.n_rueck_warte = 0;
  for (int i = 0; i < n; ++i) zurueck(w.rueck_warte[i]);
  for (int d = 0; d < DECKS; ++d)
    while (const Material* m = w.deck[d].rueckgabe()) {
      zurueck(m);
      if (m == w.entladen_m[d]) {
        quittung(w.entladen_id[d], w.entladen_quelle[d], 3, sample_, beat0);
        w.entladen_m[d] = nullptr;
      }
    }
  // 1b) Vertrag 4 (Prüfung m4): wartendes Entladen, sobald das Deck Platz für die Rückgabe hat
  for (int d = 0; d < DECKS; ++d)
    if (w.entladen_wartet[d] && w.deck[d].rueck_frei()) {
      w.entladen_wartet[d] = false;
      if (w.deck[d].geladen()) entladen_ausfuehren(d, w.entladen_warte_id[d], w.entladen_warte_quelle[d]);
    }
  // 2) Lade-Ergebnisse (§4.4): Tausch am Blockanfang, Fader −200, PFL 0, Trim aus der Lautheit, Stems 0 dB. Ein Laden, für
  // dessen Rückgabe das Deck keinen Platz hat, wartet (Vertrag 4: Quittung 1 sofort, Ausführung nach der Quittung des
  // Dehners) und kommt zuerst dran, sobald Platz ist.
  LadeErgebnis e;
  int geparkt = 0;
  for (;;) {
    bool aus_park = false;
    for (; geparkt < DECKS && !aus_park; ++geparkt)
      if (w.lade_wartet[geparkt] && w.deck[geparkt].rueck_frei() && !w.entladen_wartet[geparkt]) {
        e = w.lade_warte[geparkt];
        w.lade_wartet[geparkt] = false;
        aus_park = true;
      }
    if (!aus_park && !(lader_ && lader_->ergebnisse.hole(e))) break;
    const LadeAuftrag& a = e.auftrag;
    const int d = a.deck - 1;
    if (e.grund != LadeGrund::ok || !e.material) {
      if (!a.tausch && w.laden_offen[d] > 0) --w.laden_offen[d];
      quittung(a.id, a.quelle, 6, sample_, beat0, grund_text(e.grund));
      continue;
    }
    if (!a.tausch && (!w.deck[d].rueck_frei() || w.entladen_wartet[d] || (w.lade_wartet[d] && !aus_park))) {
      if (w.lade_wartet[d]) {  // ein noch älteres wartendes Laden fällt (es war nie im Deck: sofort zurück)
        const LadeErgebnis& alt = w.lade_warte[d];
        if (w.laden_offen[d] > 0) --w.laden_offen[d];
        quittung(alt.auftrag.id, alt.auftrag.quelle, 7, sample_, beat0, "abbruch");
        zurueck(alt.material);
      }
      w.lade_warte[d] = e;
      w.lade_wartet[d] = true;
      continue;
    }
    if (!a.tausch && w.laden_offen[d] > 0) --w.laden_offen[d];
    if (a.tausch) {  // Welle 3: Fassung für basis_tausch ist da; das Deck muss noch dieselbe Musik tragen
      const Material* jetzt = w.deck[d].material();
      if (!jetzt || std::strcmp(jetzt->material_id, a.material_id) != 0 || a.seq < w.laden_seq[d]) {
        quittung(a.id, a.quelle, 7, sample_, beat0, "abbruch");
        zurueck(e.material);
        continue;
      }
      DeckAktion* x = nullptr;
      for (DeckAktion& y : w.aktion) {
        if (y.belegt && y.deck == a.deck && y.art == 8) {  // ein neuerer Tausch ersetzt den wartenden
          quittung(y.id, y.quelle, 7, sample_, beat0, "abbruch");
          y.belegt = false;
        }
        if (!y.belegt && !x) x = &y;
      }
      if (w.tausch_m[d]) zurueck(w.tausch_m[d]);
      w.tausch_m[d] = nullptr;
      if (!x) {
        quittung(a.id, a.quelle, 6, sample_, beat0, "ausserhalb_bereich");
        zurueck(e.material);
        continue;
      }
      w.tausch_m[d] = e.material;
      *x = DeckAktion{};
      x->belegt = true;
      x->art = 8;
      x->politik = 1;  // liegt der Ziel-Beat schon zurück: am nächsten Blockanfang (Status 5)
      x->deck = a.deck;
      x->seq = ++w.seq;
      x->id = a.id;
      x->ab_beat = a.ab_beat;
      kopiere(x->quelle, a.quelle, sizeof x->quelle);
      const int64_t ziel = std::llround(plan_.karte().sample_at(a.ab_beat));
      x->verspaetet = ziel < sample_;
      x->spaet_sample = sample_;
      continue;
    }
    if (w.tausch_m[d]) {  // Welle 3: neues Material verwirft einen wartenden Tausch (seine Aktion fällt unten über seq)
      zurueck(w.tausch_m[d]);
      w.tausch_m[d] = nullptr;
    }
    if (deck_laeuft_offen(a.deck)) {  // inzwischen laufend und offen: nie ungefragt tauschen (§4.4 deck_hoerbar)
      quittung(a.id, a.quelle, 6, sample_, beat0, "deck_hoerbar");
      zurueck(e.material);
      continue;
    }
    for (DeckAktion& x : w.aktion)  // Befehle an dieses Deck aus der Zeit vor diesem Laden fallen (Festlegung F6)
      if (x.belegt && x.deck == a.deck && x.seq < a.seq) {
        if (!x.hand) quittung(x.id, x.quelle, 7, sample_, beat0, "abbruch");
        x.belegt = false;
      }
    if (w.stopp_offen[d]) quittung(w.stopp_id[d], w.stopp_quelle[d], 3, sample_, beat0);
    w.stopp_offen[d] = false;
    Deck& dk = w.deck[d];
    dk.lade(e.material, sample_);
    roll_slip_loeschen(d, true);  // rollslip: nothing carries over to a new track
    for (double& hc : w.hotcue[d]) hc = NAN;  // Plan E9: Hotcues gehören zum geladenen Material
    w.cue_gesetzt[d] = false;  // Scheibe 35: Cue-Punkt = erste Takt-Eins, das Deck steht dort (Plan 35 Task 5)
    w.vorschau[d] = false;
    dk.setze_position(cue_frame(d));
    const DeckRegler& r = w.reg[d];
    for (int k = 0; k < STEM_ANZAHL; ++k) {
      if (r.stem[k] >= 0) sw_->setze_direkt(r.stem[k], 0.0f);
      dk.stem_db(k, 0.0f);
    }
    // K8: the strip is closed and trimmed only while its container hears the player; with art modul or leer the load leaves the strip alone
    const bool streifen_frei = player_gehoert(d);
    if (streifen_frei && r.fader >= 0) sw_->cypher_fahrt_beenden(r.fader);   // seq-fader-frei: a running ramp of cypher must not reopen the fader after the load
    if (streifen_frei && r.fader >= 0) sw_->setze_direkt(r.fader, dsp::kStummDb);
    if (streifen_frei && r.pfl >= 0) sw_->setze_direkt(r.pfl, 0.0f);
    trim_auto_setzen(d, e.material);   // the auto part of the new track (player branch); the strip trim is the hand's and stays
    // §5.7: die drei Werte nach dem Laden immer melden, auch wenn einer schon so stand (das Stellwerk meldet nur
    // Änderungen); so sieht jeder Abonnent Fader −200, PFL 0 und den Trim der neuen Fassung (Golden-Folge laden)
    for (int16_t rr : {r.fader, r.pfl, r.trim}) {
      if (rr < 0 || !streifen_frei) continue;
      Ereignis x{};
      x.art = Ereignis::REGLER;
      x.sample = sample_;
      x.beat = beat0;
      kopiere(x.pfad, sw_->tabelle().def(rr).pfad, sizeof x.pfad);
      x.wert = sw_->wert(rr);
      sw::halter_text(sw_->halter(rr), x.text, sizeof x.text);
      melde(x);
    }
    sw_->stems_geladen(a.deck, e.material->mit_stems != 0);
    w.frist_gemeldet[d] = 0;
    w.leer_melden[d] = false;
    quittung(a.id, a.quelle, 2, sample_, beat0);  // §4.4: gestartet beim Tausch, fertig
    quittung(a.id, a.quelle, 3, sample_, beat0);
    Ereignis g{};
    g.art = Ereignis::GELADEN;
    g.deck = a.deck;
    kopiere(g.material_id, e.material->material_id, sizeof g.material_id);
    g.basis_bpm = e.material->basis_bpm;
    g.fassung = e.material->fassung;
    g.mit_stems = e.material->mit_stems;
    g.sample = sample_;
    g.beat = beat0;
    melde(g);
  }
  // 3) Stopp-Taste (§4.7, auch ohne Leitstand über das Stellwerk): wartende Deck-Befehle von Cypher fallen
  if (sw_->ki_gestoppt())
    for (DeckAktion& x : w.aktion)
      if (x.belegt && ist_cypher(x.quelle)) {
        quittung(x.id, x.quelle, 7, sample_, beat0, "ki_stopp");
        if (x.art == 8) tausch_frei(x.deck - 1);  // Welle 3: Fassung des Tauschs zurück
        x.belegt = false;
      }
}

// §5.5: je geladenem Deck 50-mal je Sekunde (in dem Zyklus, der ein Vielfaches von 960 Samples enthält), Zustand am
// Blockanfang n0, direkt nach /uhr desselben Zyklus. Nach dem Entladen einmal Status 0.
void Kern::decks_zustand(int64_t n0, int n) {
  const int64_t naechstes = (n0 + DECK_ZUSTAND_ABSTAND - 1) / DECK_ZUSTAND_ABSTAND * DECK_ZUSTAND_ABSTAND;
  if (naechstes >= n0 + n) return;
  DeckWerk& w = *decks_;
  const Karte& k = plan_.karte();
  for (int d = 0; d < DECKS; ++d) {
    const Deck& dk = w.deck[d];
    const Material* m = dk.material();
    if (!m && !w.leer_melden[d]) continue;
    Ereignis e{};
    e.art = Ereignis::DECK;
    e.deck = d + 1;
    e.sample = n0;
    e.beat = k.beat_at(static_cast<double>(n0));
    e.status = !m ? 0 : dk.laeuft() ? (w.roll[d].an ? 4 : dk.loop_aktiv() ? 3 : 2) : 1;  // Plan E9: 3 Loop (§5.5); rollslip: 4 roll
    if (m) {
      kopiere(e.material_id, m->material_id, sizeof e.material_id);
      e.basis_bpm = m->basis_bpm;
      e.fassung = m->fassung;
      e.mit_stems = m->mit_stems;
      e.quell_beat = dk.quell_beat_bei(n0);
      e.beats_bis_ende = dk.beats_bis_ende_bei(n0);
      e.faktor = k.bpm_at(static_cast<double>(n0)) / m->basis_bpm;
    }
    e.vorlauf_ms = 2.0f * static_cast<float>(n) / 48.0f;  // §3: Deck-Befehl im Direktweg 2 Zyklen
    e.hoerweg = dk.keylock_hoerweg();  // Keylock Task 2b: Felder, die §5.5 schon vorsieht
    e.stretcher_fuell = dk.keylock_vorlauf_bloecke();
    // Keylock Task 3 (Fassung 4.1 Punkt 3): Zähler des Decks (Vertrag 2 und 5), auf int32 begrenzt
    e.keylock_unterlauf = static_cast<int32_t>(std::min<uint64_t>(dk.keylock_unterlauf(), INT32_MAX));
    e.keylock_aufgegeben = static_cast<int32_t>(std::min<uint64_t>(dk.keylock_aufgegeben(), INT32_MAX));
    melde(e);
    w.leer_melden[d] = false;
  }
}

// Effekt-Sektion (Plan archiv/vor-aufraeumen-2026-12-07:docs/superpowers/plans/2026-10-11-effekt-sektion.md): je Quellkanal mit laufendem Kompressor die Absenkung, 10 Hz
void Kern::komp_zustand(int64_t n0, int n) {
  constexpr int64_t ABSTAND = 4800;
  const int64_t naechstes = (n0 + ABSTAND - 1) / ABSTAND * ABSTAND;
  if (naechstes >= n0 + n || !mixer_) return;
  for (int k = 0; k < MIX_QUELLEN; ++k) {
    if (!mixer_->komp_aktiv(k)) continue;
    Ereignis e{};
    e.art = Ereignis::KOMP;
    e.sample = n0;
    std::snprintf(e.pfad, sizeof e.pfad, "%s", Mixer::kanal_name(k));
    e.wert = mixer_->komp_gr_db(k);
    melde(e);
  }
  // The live stream compressors (strom/<n>/komp/*, stream_comp.h): reported under the stream's channel name erz/<n>, the key the page reads for the stream's strip.
  for (int s = 0; s < StromKomp::STROEME; ++s) {
    if (!mixer_->strom_komp_lief(s)) continue;
    Ereignis e{};
    e.art = Ereignis::KOMP;
    e.sample = n0;
    std::snprintf(e.pfad, sizeof e.pfad, "erz/%d", s + 1);
    e.wert = mixer_->strom_komp_gr_db(s);
    melde(e);
  }
}

// Keylock 6a (Plan Task 6, Detailschnitt 3.8): eine Rechnung für Plan und Ausführung des Starts. Frame, das bei der Aktion
// erklingt (hand: ziel_frame; sonst quell_beat in Frames der Fassung auf dem Deck, wie deck_ausfuehren), und der Master-Beat des
// Einsatzes (Anker des Plans: ab_beat, bei der Hand der Beat ihres Ziel-Samples).
static int64_t start_frame(const DeckAktion& a, const Deck& dk) noexcept {
  if (a.hand) return a.ziel_frame;
  const Material* m = dk.material();
  return m ? std::llround(frame_von(a.quell_beat, dk.schlag0(), m->basis_bpm)) : 0;
}

// Keylock 6a: am Blockanfang s0 je Deck die früheste fällige Aktion (Auswahl wie decks_block). Ist sie ein Start (art 1, nicht
// verspätet) auf einem stehenden Deck, plant das Deck ihn (Deck::kl_plane_start entscheidet Vorlauf, Basis, Loop, Keylock);
// sonst fällt ein alter Plan (die Aktion wurde gestrichen, ein anderes Ereignis kommt vorher). Nur Vorplanung: ausgeführt wird
// weiter in decks_block am Sample.
static void deck_planen(DeckWerk& w, const Karte& k, int d, int64_t s0, bool ki_gestoppt) noexcept {
  Deck& dk = w.deck[d];
  if (!dk.keylock_plan_aktiv() && (dk.laeuft() || !dk.geladen() || !dk.keylock_an())) return;
  const DeckAktion* nx = nullptr;
  int64_t sn = 0;
  for (const DeckAktion& a : w.aktion) {
    if (!a.belegt || a.deck != d + 1) continue;
    const int64_t s = a.hand ? a.ziel_sample : a.verspaetet ? a.spaet_sample : std::llround(k.sample_at(a.ab_beat));
    if (!nx || s < sn || (s == sn && a.seq < nx->seq)) {
      nx = &a;
      sn = s;
    }
  }
  // Fix-Runde 2 Q2-1: die Stopp-Taste der Hand wirkt im selben Zyklus (hand_zyklus nach decks_uebernehmen streicht die Aktion erst im
  // nächsten); deck_ausfuehren wiese den Start von "cypher" am Ziel ab. Der Plan fällt darum schon hier, am Blockanfang, vor dem Mischen.
  if (nx && ki_gestoppt && ist_cypher(nx->quelle)) nx = nullptr;
  if (nx && nx->art == 1 && !nx->verspaetet) {
    const double b = nx->hand ? k.beat_at(static_cast<double>(nx->ziel_sample)) : nx->ab_beat;
    dk.kl_plane_start(s0, sn, b, start_frame(*nx, dk), nx->seq);
    return;
  }
  if (dk.keylock_plan_aktiv()) dk.kl_plan_verwerfen(s0);  // die Aktion fiel (/k/abbruch, KI-Stopp, Laden, Transport-Taste)
  // Fällt der Start erst am Ziel (KI-Stopp mitten im Zyklus, Abweisung in deck_ausfuehren, zu spät), verwirft Deck::block den
  // Plan am Ziel selbst (Fix-Runde 1 Q3; vorher zwei eigene Zeilen in decks_block).
}

void Kern::deck_ausfuehren(DeckAktion& a, int64_t s) {
  DeckWerk& w = *decks_;
  const Karte& k = plan_.karte();
  const double b = k.beat_at(static_cast<double>(s));
  const int d = a.deck - 1;
  Deck& dk = w.deck[d];
  if (a.hand) return hand_ausfuehren(a, s);  // Scheibe 35: Deck-Taste der Hand, ohne Quittung
  const int ok = (a.verspaetet || a.verschoben) ? 5 : 2;
  if (ist_cypher(a.quelle) && sw_->ki_gestoppt()) return quittung(a.id, a.quelle, 7, s, b, "ki_stopp");
  if (!dk.geladen()) return quittung(a.id, a.quelle, 6, s, b, "nicht_geladen");
  if (a.art == 8) {  // Welle 3 (§4.4 basis_tausch): dieselbe Musik, andere Fassung, am selben Quell-Beat
    const Material* neu = w.tausch_m[d];
    w.tausch_m[d] = nullptr;
    if (!neu) return quittung(a.id, a.quelle, 7, s, b, "abbruch");
    roll_beenden(d, s);  // rollslip: the roll ends with its return, in the version it was rolled in
    const Material* alt = dk.material();
    if (w.cue_gesetzt[d]) {  // Cue-Punkt in Frames der alten Fassung: auf die neue umrechnen
      const double q = quell_beat_von(static_cast<double>(w.cue_f[d]), dk.schlag0(), alt->basis_bpm);
      w.cue_f[d] = std::llround(frame_von(q, neu->erster_schlag_frame, neu->basis_bpm));
    }
    dk.tausche(s, neu);
    sw_->stems_geladen(a.deck, neu->mit_stems != 0);
    frist_neu(w, d, s);
    quittung(a.id, a.quelle, ok, s, b);
    quittung(a.id, a.quelle, 3, s, b);
    return;
  }
  if (a.art == 9) {  // rollslip: roll on / release
    roll_ausfuehren(a, s);
    frist_neu(w, d, s);
    return;
  }
  const Material* m = dk.material();
  const double fpb = FRAMES_JE_MINUTE / m->basis_bpm;  // Frames je Quell-Beat
  if (a.art == 6) {  // Plan E9 sprung (§4.4; Attrappe decks.mjs 'sprung': im Loop wandert der Loop mit)
    roll_beenden(d, s);  // rollslip: a jump during a roll starts from the shadow
    const int64_t d_f = std::llround(a.wert_beats * fpb);
    // Audit F09: der mitwandernde Loop muss im Material bleiben, sonst läuft das Deck mit Status 3 endlos still
    // Loop-Drift: mit dem längsten Durchlauf (ceil der exakten Länge), der kann ein Frame länger sein als loop_laenge()
    if (dk.loop_aktiv() && (dk.loop_anfang() + d_f < 0 || dk.loop_anfang() + d_f + dk.loop_laenge_max() > m->frames))
      return quittung(a.id, a.quelle, 6, s, b, "ausserhalb_bereich");
    // Track end / start: a jump whose target lies outside the material (running) or cannot move a stopped deck at all
    // (position already clamped at the edge) is refused, not acknowledged as executed. A stopped deck still clamps partly.
    if (!dk.loop_aktiv() && d_f != 0) {
      const int64_t kopf = dk.frame_bei(s), ziel = kopf + d_f;
      if (dk.laeuft() ? (ziel < 0 || ziel >= m->frames) : (std::clamp<int64_t>(ziel, 0, m->frames) == kopf))
        return quittung(a.id, a.quelle, 6, s, b, "ausserhalb_bereich");
    }
    slip_schatten_merken(d, s);
    dk.springe(s, d_f);
    frist_neu(w, d, s);
    return quittung(a.id, a.quelle, ok, s, b);
  }
  if (a.art == 7) {  // Plan E9 hotcue, phasentreu (§4.4: ziel = hc + wrap(phase(p) − phase(hc))); beendet einen Loop
    const double hc = w.hotcue[d][a.nr - 1];
    if (std::isnan(hc)) return quittung(a.id, a.quelle, 6, s, b, "ausserhalb_bereich");
    roll_beenden(d, s);  // rollslip: phase from the shadow
    // stehend genau auf den Hotcue (Traktor; Review E9 F7: 13,3 wurde zu 40,3), laufend phasentreu zum Master
    const double p = dk.quell_beat_bei(s);
    const double x = (p - std::floor(p)) - (hc - std::floor(hc));
    const double ziel = dk.laeuft() ? hc + (x - std::floor(x + 0.5)) : hc;
    slip_schatten_merken(d, s);
    dk.loop_aus(s);
    dk.setze_kopf(s, std::llround(frame_von(ziel, dk.schlag0(), m->basis_bpm)));
    frist_neu(w, d, s);
    return quittung(a.id, a.quelle, ok, s, b);
  }
  if (a.art == 5) {  // Plan E9 loop (§4.4): ab der Quellposition bei ab_beat, Länge in Quell-Beats; 0 = aus
    roll_beenden(d, s);  // rollslip: a loop during a roll starts at the shadow
    if (a.wert_beats > 0.0) {
      // Loop-Drift: die exakte Länge L_beats · fpb geht mit, die Nähte liegen bei round(j · l_x) statt j · round(l_x) (bei
      // krummem fpb lief der Loop sonst gegen das Beat-Raster weg); im Material muss der längste Durchlauf ceil(l_x) liegen
      const double l_x = a.wert_beats * fpb;
      // /k/deck/loop_laenge: der Start bleibt (Quell-Beat → Frame wie beim Hotcue), der Kopf läuft weiter; liegt er hinter dem neuen
      // Ende, wickelt ihn die Naht um k · Länge zurück (deck.cpp Naht), davor läuft er bis zum Ende
      const bool fest = std::isfinite(a.quell_beat);
      const int64_t a_f = fest ? std::llround(frame_von(a.quell_beat, dk.schlag0(), m->basis_bpm)) : dk.frame_bei(s), l_f = std::llround(l_x);
      if (a_f < 0 || a_f + static_cast<int64_t>(std::ceil(l_x)) > m->frames)
        return quittung(a.id, a.quelle, 6, s, b, "ausserhalb_bereich");  // Audit F09
      slip_schatten_merken(d, s);
      dk.loop_an(s, a_f, l_f, l_x);
    }
    else {
      if (!(dk.loop_aktiv() && slip_zurueck(d, s))) dk.loop_aus(s);  // rollslip: with a shadow the head goes back onto it
      frist_neu(w, d, s);
    }
    return quittung(a.id, a.quelle, ok, s, b);
  }
  if (a.art == 1) {  // start: bei ab_beat erklingt quell_beat (§4.4)
    // Welle 3 (ADR 028): Start bei jedem Tempo, das Deck folgt im Varispeed (bis Welle 2 hier kein_stretcher)
    int64_t f = start_frame(a, dk);  // Keylock 6a: dieselbe Rechnung wie der Plan (deck_planen)
    if (a.verspaetet) f += s - std::llround(k.sample_at(a.ab_beat));  // phasentreu (Festlegung F5)
    roll_slip_loeschen(d, false);  // rollslip: a start ends a roll without return
    dk.start(s, f, false, a.seq);
    if (w.stopp_offen[d]) quittung(w.stopp_id[d], w.stopp_quelle[d], 3, s, b);  // Start beendet die Stopp-Rampe
    w.stopp_offen[d] = false;
    frist_neu(w, d, s);  // nur Übergänge melden
    quittung(a.id, a.quelle, ok, s, b);
    return;
  }
  roll_slip_loeschen(d, false);  // rollslip: a stop ends a roll without return
  const int64_t ende = dk.stopp(s);  // stopp: 10-ms-Rampe, fertig an ihrem Ende
  quittung(a.id, a.quelle, ok, s, b);
  if (ende > s) {
    w.stopp_offen[d] = true;
    w.stopp_id[d] = a.id;
    kopiere(w.stopp_quelle[d], a.quelle, sizeof w.stopp_quelle[d]);
    w.stopp_ende[d] = ende;
  } else {
    quittung(a.id, a.quelle, 3, s, b);  // stand schon
  }
}

// Ein Teilblock [s0, s0 + m): je Deck bis zum nächsten fälligen Befehl lesen, ihn am Sample ausführen, weiterlesen.
void Kern::decks_block(int64_t s0, int m) {
  DeckWerk& w = *decks_;
  const Karte& k = plan_.karte();
  for (DeckAktion& a : w.aktion)  // a hand start waiting for its master beat: a storno or a new ramp moves its sample, not its beat
    if (a.belegt && a.am_beat) a.ziel_sample = std::llround(k.sample_at(a.ab_beat));
  for (int d = 0; d < DECKS; ++d) {
    Deck& dk = w.deck[d];
    float* l = quell_.player_l[d];   // K8: the player buffer (stage 1); container_fuellen hands it to the container whose player this is
    float* r = quell_.player_r[d];
    deck_planen(w, k, d, s0, sw_->ki_gestoppt());  // Keylock 6a: geplanter Start aus dem Stand
    int off = 0;
    for (;;) {
      DeckAktion* nx = nullptr;
      int64_t sn = 0;
      for (DeckAktion& a : w.aktion) {
        if (!a.belegt || a.deck != d + 1) continue;
        const int64_t s = a.hand ? a.ziel_sample
                                 : a.verspaetet ? a.spaet_sample : std::llround(k.sample_at(a.ab_beat));
        if (s >= s0 + m) continue;
        if (!nx || s < sn || (s == sn && a.seq < nx->seq)) {
          nx = &a;
          sn = s;
        }
      }
      if (w.knopf_offen & (1u << (PULT_MASK_PLAYER_KEYLOCK_PLAYERS_FROM + d))) {  // Keylock Task 3: der Regler keylock am Sample, vor einem späteren Befehl
        const int64_t ks = std::max(w.knopf_s, s0 + off);
        if (ks < s0 + m && (!nx || ks <= sn)) {
          const int bis = static_cast<int>(ks - s0);
          if (bis > off) {
            dk.block(s0 + off, bis - off, l + off, r + off, off);
            off = bis;
          }
          dk.keylock(ks, w.knopf);
          w.knopf_offen = static_cast<uint8_t>(w.knopf_offen & ~(1u << (PULT_MASK_PLAYER_KEYLOCK_PLAYERS_FROM + d)));
          continue;
        }
      }
      if (!nx) break;
      if (sn < s0 + off) {  // Ziel schon vorbei, ohne dass es beim Einsortieren so war (Neustart): §16.1
        if (nx->politik == 0) {
          quittung(nx->id, nx->quelle, 4, s0 + off, k.beat_at(static_cast<double>(s0 + off)), "zu_spaet");
          nx->belegt = false;
          continue;
        }
        nx->verspaetet = true;
        sn = s0 + off;
      }
      const int bis = static_cast<int>(sn - s0);
      if (bis > off) {
        dk.block(s0 + off, bis - off, l + off, r + off, off);
        off = bis;
      }
      if (nx->art == 8 && !nx->hand && !dk.rueck_frei()) {  // Vertrag 4 (Prüfung m4): der Tausch wartet auf Platz
        nx->verspaetet = true;
        nx->spaet_sample = s0 + m;
        continue;
      }
      deck_ausfuehren(*nx, sn);
      nx->belegt = false;
    }
    if (off < m) dk.block(s0 + off, m - off, l + off, r + off, off);
    if (w.stopp_offen[d] && !dk.laeuft()) {
      const int64_t e = w.stopp_ende[d];
      quittung(w.stopp_id[d], w.stopp_quelle[d], 3, e, k.beat_at(static_cast<double>(e)));
      w.stopp_offen[d] = false;
    }
  }
}

// Keylock Task 3 (Fassung 4: EIN Knopf für alle Quellen). Der Verlauf des Reglers keylock (Schalter, nur Setzen) über
// [s0, s0 + m): wechselt der Stand, gilt der neue ab dem ersten Sample mit dem neuen Wert. Die Decks bekommen ihn in
// decks_block am Sample (Deck::keylock: aus -> was klang, blendet in den Varispeed; an -> Ansatz, Ring ab s_h), die
// Ein Hin und Zurück im selben Block ändert nichts.
void Kern::keylock_verlauf(int regler, const float* verlauf, int64_t s0, int m) {
  DeckWerk& w = *decks_;
  if (regler != w.knopf_regler || regler < 0 || !verlauf || m <= 0) return;
  const bool ende = verlauf[m - 1] >= 0.5f;
  if (ende == w.knopf) return;
  int j = 0;
  while (j < m - 1 && (verlauf[j] >= 0.5f) != ende) ++j;
  w.knopf = ende;
  w.knopf_s = s0 + j;
  w.knopf_offen = static_cast<uint8_t>(((1u << PULT_MASK_PLAYER_KEYLOCK_PLAYERS_WIDTH) - 1u) << PULT_MASK_PLAYER_KEYLOCK_PLAYERS_FROM);
}

bool Kern::keylock_knopf() const noexcept { return decks_->knopf; }

void Kern::decks_verlauf(int regler, const float* verlauf) {
  DeckWerk& w = *decks_;
  if (regler < 0 || regler >= cypherdj::stellwerk::MAX_REGLER || w.stem_deck[regler] < 0) return;
  w.deck[w.stem_deck[regler]].stem_verlauf(w.stem_nr[regler], verlauf);
}

void Kern::decks_verlauf_ende(int m) {
  for (int d = 0; d < DECKS; ++d) decks_->deck[d].verlauf_ende(m);
}

// §5.9 /e/frist: bei 128, 64, 32, 16 Beats vor dem Ende eines hörbaren Decks, am Sample des Übergangs.
void Kern::decks_frist(int64_t n0, int n) {
  DeckWerk& w = *decks_;
  const Karte& k = plan_.karte();
  for (int d = 0; d < DECKS; ++d) {
    const Deck& dk = w.deck[d];
    const Material* m = dk.material();
    if (!m || !dk.laeuft() || dk.loop_aktiv() || w.frist_gemeldet[d] == 0x0f) continue;  // im Loop kein Ende (Plan E9)
    const bool hoerbar = deck_hoerbar(d + 1);
    for (int i = 0; i < 4; ++i) {
      if (w.frist_gemeldet[d] & (1u << i)) continue;
      const double f_schwelle = static_cast<double>(m->frames) - FRIST_BEATS[i] * FRAMES_JE_MINUTE / m->basis_bpm;
      // Welle 3: über den Beat-Anker (Quell-Beat = Master-Beat, auch im Varispeed); bei Faktor 1 gleich dem Sample-Weg
      const int64_t s = dk.direkt() ? dk.anker_s() + std::llround(f_schwelle - static_cast<double>(dk.anker_f()))
                                    : std::llround(k.sample_at(dk.anker_b() + (f_schwelle - static_cast<double>(dk.anker_f())) *
                                                                                 m->basis_bpm / FRAMES_JE_MINUTE));
      if (s >= n0 + n) continue;
      w.frist_gemeldet[d] |= static_cast<uint8_t>(1u << i);
      if (!hoerbar || s < n0) continue;  // Übergang lag vor diesem Block (Neustart): nicht nachmelden  // nur hörbare Decks melden (§5.9); die Schwelle gilt trotzdem als vorbei
      Ereignis e{};
      e.art = Ereignis::FRIST;
      e.deck = d + 1;
      e.beats_bis_ende = FRIST_BEATS[i];
      e.sample = s;
      e.beat = k.beat_at(static_cast<double>(s));
      melde(e);
    }
  }
}

void Kern::decks_abbruch(const char* quelle, const char* plan) {
  if (!plan || !plan[0]) return;
  const double beat0 = plan_.karte().beat_at(static_cast<double>(sample_));
  for (DeckAktion& a : decks_->aktion)
    if (a.belegt && !std::strcmp(a.plan, plan) && !std::strcmp(a.quelle, quelle)) {
      quittung(a.id, a.quelle, 7, sample_, beat0, "abbruch");
      a.belegt = false;
    }
}

// Welle 3: Fassung eines wartenden Tauschs zurück an den Lader (über die Warteliste der Rückgaben, im nächsten Zyklus)
void Kern::tausch_frei(int d) {
  DeckWerk& w = *decks_;
  if (!w.tausch_m[d]) return;
  if (w.n_rueck_warte < 8) w.rueck_warte[w.n_rueck_warte++] = w.tausch_m[d];
  w.tausch_m[d] = nullptr;
}

void Kern::decks_set_neu() {
  const double beat0 = plan_.karte().beat_at(static_cast<double>(sample_));
  for (DeckAktion& a : decks_->aktion)
    if (a.belegt) {
      if (!a.hand) quittung(a.id, a.quelle, 7, sample_, beat0, "abbruch");
      a.belegt = false;
    }
  for (int d = 0; d < DECKS; ++d) tausch_frei(d);
  for (int d = 0; d < DECKS; ++d) {
    decks_->frist_gemeldet[d] = 0;
    decks_->vorschau[d] = false;
  }
}

// Ohr T14 (§17 I3a): DeckModell-Adapter für PrueferI3 (signalbox/i3.h). `kanal` ist der Kanal-Index der
// ReglerTabelle (d.kanal in i3.cpp), nicht die Deck-Nummer; tab_ ist eine eigene, aber baugleiche Tabelle (§1.5 fest
// verdrahtet), damit dieses Objekt schon vor dem Stellwerk selbst existieren kann (core.cpp: erst Prüfer, dann
// Stellwerk). Kein I/O, keine Allokation: nur Feldzugriffe auf das schon geladene Material.
bool Kern::DeckModellImpl::deck_nr_von_kanal(int kanal, int& deck_nr) const {
  // K8: `kanal` is a container strip (deck/1, deck/2, pad/1, pad/2) whose art is player; the answer is the player number of that container (PULT_CONTAINER_PLAYER)
  if (kanal < 0 || kanal >= tab_.kanaele()) return false;
  const char* name = tab_.kanal_name(kanal);
  if (!name) return false;
  for (int c = 0; c < PULT_CONTAINER; ++c) {
    if (std::strcmp(name, PULT_CONTAINER_PFAD[c]) != 0) continue;
    if (art_[c] != CONTAINER_ART_PLAYER) return false;
    deck_nr = PULT_CONTAINER_PLAYER[c];
    return true;
  }
  return false;
}

int Kern::DeckModellImpl::player(int kanal) const {
  int n = 0;
  return deck_nr_von_kanal(kanal, n) ? n : 0;
}

bool Kern::DeckModellImpl::inhalt(int kanal, cypherdj::stellwerk::Inhalt& aus) const {
  int deck_nr = 0;
  if (!deck_nr_von_kanal(kanal, deck_nr) || !decks_) return false;
  const Deck& dk = decks_->deck[deck_nr - 1];
  const Material* m = dk.material();
  if (!m) return false;
  kopiere(aus.material_id, m->material_id, sizeof aus.material_id);
  aus.bpm_milli = static_cast<int32_t>(std::llround(m->basis_bpm * 1000.0));
  aus.fassung = m->fassung;
  return true;
}

double Kern::DeckModellImpl::quell_beat_bei(int kanal, int64_t sample) const {
  int deck_nr = 0;
  if (!deck_nr_von_kanal(kanal, deck_nr) || !decks_) return std::nan("");
  const Deck& dk = decks_->deck[deck_nr - 1];
  if (!dk.geladen()) return std::nan("");
  return dk.quell_beat_bei(sample);
}

}  // namespace cdj


// Scheibe 25: der Kern und die zwei Bibliotheken im Callback. Befehle aus §4.3, §4.7 und §19.0 gehen ans Stellwerk
// (djk/core/signalbox, Scheibe 11), seine Verläufe je Sample in den Mixer (mixer.h, Kanalzüge aus djk/core/dsp,
// Scheibe 04), seine Ausgaben als /q, /e/regler, /e/hand, /e/halter, /e/ki, /e/invariante hinaus (§5.1, §5.7 bis §5.9).
// Reihenfolge je Teilblock: Griffe der Hand mit ihrem Sample ins Stellwerk, Stellwerk-Zyklus, Verläufe in den Mixer,
// Prüfklicks in die Eingänge, Mixer, Ausgaben. Innerhalb eines Samples ordnet das Stellwerk: Hand zuerst, dann Starts
// in Startfolge (Sample, Plan, Nummer), dann Rückgabe an frei (signalbox.h). Keine Allokation, keine Sperre, kein I/O.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <limits>

#include "cypherdj/core.h"
#include "core_signalbox_intern.h"
#include "osc_addresses.h"  // Plan 3: Kanalliste der Beat-FX (fx_kanal) aus dem Vertrag

namespace cdj {

namespace sw = cypherdj::stellwerk;

using stw_intern::kopiere;
using stw_intern::quelle_von;

void Kern::klick_befehl(const Befehl& c, double beat0) {
  const int k = Mixer::kanal_index(c.pfad);
  if (k < 0) {  // das Netz prüft den Kanal schon; hier nur, falls ein Test den Ring direkt füllt
    quittung(c.id, c.quelle, 6, sample_, beat0, "unbekannter_regler");
    return;
  }
  KlickZiel& q = kanal_klick_q_[k];
  quittung(c.id, c.quelle, 1, sample_, beat0);
  if (c.an) {
    kanal_klick_[k].an();
    q.quittung_offen = true;  // Z1: Status 2 beim ersten Klick
    q.id = c.id;
    std::memcpy(q.quelle, c.quelle, sizeof q.quelle);
    q.seit_sample = sample_;
    q.seit_beat = beat0;
  } else {
    kanal_klick_[k].aus();
    q.quittung_offen = false;
    q.id = 0;
    quittung(c.id, c.quelle, 2, sample_, beat0);
  }
}

void Kern::bk_zurueck(CypherBk* g, int64_t s) {
  if (!g) return;
  Ereignis x{};
  x.art = Ereignis::ERZ_BK_ALT;
  x.sample = s;
  x.zeiger = g;
  melde(x);
}

// /k/set/neu: offene Planteile der alten Zeitachse enden (Quittung 7 abbruch), wie ihre Tempo-Rampen (Scheibe 08);
// die Regler behalten ihre Werte, wartende Griffe der Hand verfallen.
void Kern::set_neu_teile_ab() {
  for (int i = 0; i < TeilSchatten::MAX; ++i) {
    const SchattenTeil* t = schatten_.teil(i);
    if (t->belegt) sw_->abbruch(0, quelle_von(t->quelle), t->plan, nullptr, -1);
  }
  hand_.leeren();
}

// 1.12 slice 3, D1: a grip is every hand step the Stellwerk applied to a track regulator in the sub-block just processed (value or touch; the holder does not matter).
// It overrides the lane of that track and field from the grip sample on. Order in audio(): hand, prozess, aenderungen, arr_->verlauf, HERE, arr_->block.
// Only spur/1..128/{fader,pan,mute,solo}, ret/1..8/{fader,pan} and grp/1..16/fader count; the reverse table of the Arrangement (ARR_AUTO_SLOTS x 4 = 608 entries) holds these 544.
// Not a grip: the touches teile_nachreichen replays
// after a restart (nachreichen_sperre_, cleared after the first sub-block of that cycle). Allocation-free.
void Kern::arr_griffe_pruefen(int64_t s0, int m) {
  if (nachreichen_sperre_) {
    nachreichen_sperre_ = false;
    return;
  }
  auto_punkte_melden(s0, m);   // D12: before the override loop, which only reads the same grip signal
  if (!arr_->auto_spielt()) return;   // D5: a stopped transport takes no override
  for (int i = 0; i < ARR_AUTO_SLOTS; ++i)   // tracks, then the return fader lanes (slot ARR_SPUREN + r)
    for (int f = 0; f < 4; ++f) {
      const int r = arr_->auto_regler(i, f);
      int64_t sample;
      if (r >= 0 && sw_->griff_im_zyklus(r, sample)) arr_->auto_uebersteuern(i, f, true, sample);
    }
}

// D4 (the core side of "/k/arr/auto an 0|1"): the pickup of D2 for the page path. uebersteuern = true: the Stellwerk value is first set to the value the lane played
// last, then the override starts, so the value stays there until the next /k/teil. The value is only taken when the lane has really played (auto_gespielt, the
// condition of the Stellwerk pickup as well): a lane just swapped in or never played has no value, then nothing is set and the override just starts. An override
// never starts without a lane or while the transport stands (D5). uebersteuern = false (re-enable) also works while stopped (D6): the state is cleared.
bool Kern::auto_uebersteuern(int spur, int feld, bool uebersteuern) {
  const int r = arr_->auto_regler(spur, feld);
  if (r < 0) return false;
#ifdef CYPHERDJ_MUTATION_ARR_AUTO_SETZE_OHNE_WAR
  if (uebersteuern && arr_->auto_kann_uebersteuern(spur, feld)) sw_->setze_direkt(r, arr_->auto_letzter_wert(spur, feld));   // error case: no check that the lane has played
#else
  if (uebersteuern && arr_->auto_kann_uebersteuern(spur, feld) && arr_->auto_gespielt(spur, feld)) sw_->setze_direkt(r, arr_->auto_letzter_wert(spur, feld));
#endif
  return arr_->auto_uebersteuern(spur, feld, uebersteuern, sample_);
}

void Kern::audio(int64_t n0, int n) {
  const Karte& karte = plan_.karte();
  for (int off = 0; off < n;) {
    const int m = arr_ab_teil(n0 + off, std::min(n - off, MIX_BLOCK));  // studio jam: cut at the sample of a pending swap, which runs before this sub-block
    const int64_t s0 = n0 + off;
    ein_bank_.messe(s0, off, m);  // I08: Spitzen und Flanke der Eingänge ein_1..4
    // Hand am Versatz (§7.3 Punkt 1, ADR 023 Punkt 2): jeder Griff wirkt an seinem Sample, nicht am Blockanfang
    HandGriff g;
    while (hand_.raus_vor(s0 + m, g)) {
      sw::Griff gr{g.sample, g.regler, static_cast<sw::GriffArt>(g.art), g.x, g.kurve};  // 35: Art und Kurve
#ifdef CYPHERDJ_MUTATION_HAND_BLOCKANFANG
      gr.sample = s0;  // Fehlerfall der Abnahme: Griff am Blockanfang statt am Versatz (09 Probe b naiv_block)
#endif
      sw_->hand(gr);
    }
    sw_->prozess(s0, m);
    const sw::Aenderung* a;
    const int na = sw_->aenderungen(&a);
    for (int i = 0; i < na; ++i) {
      mixer_->verlauf(a[i].regler, a[i].verlauf);
      decks_verlauf(a[i].regler, a[i].verlauf);  // Scheibe 31: stem/* ins Deck
      keylock_verlauf(a[i].regler, a[i].verlauf, s0, m);  // Keylock Task 3: Regler keylock an den Decks
      arr_->verlauf(a[i].regler, a[i].verlauf);  // D1 K1: spur/<n>/* ins Modul Arrangement (Verlauf je Sample)
      if (const int o = bk_ort_[a[i].regler]; o >= 0) {
#ifdef CYPHERDJ_MUTATION_BK_RAMPE_TOTZONE   // failure case S23: a change smaller than 0.005 inside one block is dropped, so every slow ramp stands still and only jumps get through
        if (std::fabs(a[i].verlauf[m - 1] - a[i].verlauf[0]) < 0.005f) continue;
#endif
        bk_wert_[o / cypherdj::stellwerk::BK_REGLER_N][o % cypherdj::stellwerk::BK_REGLER_N] = a[i].verlauf[m - 1];  // S5r K6: Endwert des Blocks (m wie keylock_verlauf), die FFI glättet
      }
    }
    arr_griffe_pruefen(s0, m);  // 1.12 S3 (D1): grips on spur/n/{fader,pan,mute,solo} override the lanes from their sample, before arr_->block
    ErzAusloeser ausl;
#ifndef CYPHERDJ_MUTATION_QUELLEN_NACH_ARR   // mutation (test_kern_stufen_reihenfolge): stage 1 runs behind stage 2
    quellen_block(s0, m, off, ausl);   // container core K3: stage 1, the source buffers (decks, streams, host returns, previewer, inputs, duck), see core_sources.cpp
#endif
    // D1 K1 (Spec 2.2): Arrangement nach dem Erzeuger, vor Rückwegen, Prüfklicks und Mixer. Summe in den Eingang von
    // erz/4, Metronom in die Master-Summe vor dem Limiter oder in die PFL-Summe. Ein KI-Stopp beendet Cyphers wartenden Start und ihren Freeze, einen laufenden Transport nicht (E-a).
    if (sw_->ki_gestoppt()) {
      arr_->ki_stopp(s0, karte);
      arr_->launch_ki_stopp();   // loop deck K6: the pending launches of cypher go (7 abbruch); every way into the AI stop ends here, like the line above
    }
    // 1.8 S3 (R10): the external input of every armed track goes to the arrangement for THIS block (the pointers of the JACK buffers of the cycle plus the sub-block offset;
    // the arrangement clears them after the block, so a track that is not fed here is not monitored). Internal sources sound on their own mixer channel (D11).
    // A take that is collecting its tail (status 4) still records, so auto keeps monitoring.
    {
      const int rst = aufnahme_.status();
      const bool nimmt = rst == 3 || rst == 4;
      for (int nr = 1; nr <= ARR_SPUREN; ++nr) {
        const RecSpur* rs = aufnahme_.spur(nr);
        if (!rs || !rec_extern(rs->eingang)) continue;
        const int ke = rs->eingang - 1;   // rec_extern: 1..EIN_PAARE
        arr_->monitor_quelle(nr - 1, ein_da_[ke][0] ? quell_.ein_l[ke] : nullptr, ein_da_[ke][1] ? quell_.ein_r[ke] : nullptr, rs->modus, rs->monitor.load(std::memory_order_relaxed), nimmt);
      }
    }
    arr_bk_->takt(karte.beat_at((double)s0), karte.bpm_at((double)s0) / 60.0 / 48000.0);   // S20: beat and tempo for the graphs of the bk tracks
    arr_->fx_takt(karte.beat_at((double)s0), karte.bpm_at((double)s0) / 60.0 / 48000.0);   // loop lane strip K3: the beat and tempo of the track instances, as mixer_->fx_takt below
    arr_->setze_fx3_graph(mixer_->fx3_graph_da());   // loop lane strip K4: no graph on fx/3, no share diverted
    {   // DJ view places (decision 7): the pairs of the DJ channels that a group of the snapshot leads into, zeroed here and added into the channel input after the block (below). A channel nobody feeds is not touched.
      float* dl[Arrangement::DJ_KANAELE] = {};
      float* dr[Arrangement::DJ_KANAELE] = {};
      float* fl[Arrangement::DJ_KANAELE] = {};   // loop lane strip K4: the pairs of the diverted FX 3 share, handed with the DJ pair of the same channel
      float* fr[Arrangement::DJ_KANAELE] = {};
      for (int c = 0; c < Arrangement::DJ_KANAELE; ++c) {
        dj_gereicht_[c] = arr_->dj_kanal_aktiv(c + 1);   // asked once per sub-block, BEFORE block(): block() counts the held tail of a cleared module down and would answer false afterwards
        if (!dj_gereicht_[c]) continue;
        std::memset(dj_aus_l_[c], 0, sizeof(float) * static_cast<size_t>(m));
        std::memset(dj_aus_r_[c], 0, sizeof(float) * static_cast<size_t>(m));
        dl[c] = dj_aus_l_[c];
        dr[c] = dj_aus_r_[c];
        std::memset(dj_fx3_l_[c], 0, sizeof(float) * static_cast<size_t>(m));
        std::memset(dj_fx3_r_[c], 0, sizeof(float) * static_cast<size_t>(m));
        fl[c] = dj_fx3_l_[c];
        fr[c] = dj_fx3_r_[c];
      }
      arr_->dj_ausgang(dl, dr);
      arr_->dj_fx3_ausgang(fl, fr);
    }
    container_schluessel(m);   // P3 T1: the container keys follow the art (the art and the weights were applied at the block start, as for container_fuellen below)
    arr_->dj_schluessel(schl_l_, schl_r_);   // 1.10 slice 5 U2b (E6, E7), K4: containers A..D and the streams 1..16 for the sidechain keys; always handed, live and in a render (a render's inputs are silent)
    for (int h = 1; h <= ARR_INS_HOST; ++h)   // plan 1.11 T4: the effect-host ports of this cycle, offset to this sub-block (pointer stores; a port that is not there stays nullptr: the stage plays dry)
      arr_->host_stufe().setze_zeiger(h, ins_aus_[h - 1][0] ? ins_aus_[h - 1][0] + off : nullptr, ins_aus_[h - 1][1] ? ins_aus_[h - 1][1] + off : nullptr,
                                      ins_rueck_[h - 1][0] ? ins_rueck_[h - 1][0] + off : nullptr, ins_rueck_[h - 1][1] ? ins_rueck_[h - 1][1] + off : nullptr,
                                      ins_key_[h - 1][0] ? ins_key_[h - 1][0] + off : nullptr, ins_key_[h - 1][1] ? ins_key_[h - 1][1] + off : nullptr);   // strand 2 task 3.3: the key ports
    arr_->setze_zyklus_start(zyklus_ns_ != 0 ? zyklus_ns_ + static_cast<int64_t>(off) * 1000000000LL / 48000 : 0);   // mehrkern 3.2: the nominal start of this sub-block, for the time gates of phase Q
    std::memset(prod_l_, 0, sizeof(float) * static_cast<size_t>(m));   // Arrangement::block ADDS into its output: a zeroed scratch, then the production service of the mixer
    std::memset(prod_r_, 0, sizeof(float) * static_cast<size_t>(m));
    arr_->setze_color(mixer_->color_art_ganz(), mixer_->color_param_wert(), mixer_->color_samples_pro_beat());   // loop lane strip K2: the colour art of the mixer's channel strips for the track filter stage
    arr_->block(karte, s0, m, prod_l_, prod_r_, mixer_->summe_eingang_l(),
                mixer_->summe_eingang_r(), mixer_->pfl_eingang_l(), mixer_->pfl_eingang_r());
#ifdef CYPHERDJ_MUTATION_QUELLEN_NACH_ARR
    quellen_block(s0, m, off, ausl);
#endif
    mixer_->produktion_eingang(prod_l_, prod_r_, m);   // K3 (D-K5): into the hidden neutral production strip
    container_fuellen(m);   // K8: the container inputs (player, DJ pair or nothing, blended) into the strip inputs, before the test clicks and the recorder taps
    ins_mess_block(off, m);   // plan 1.11 T5: a running round-trip measurement owns the send buffers of its host (after the stage wrote its copy of the input)
    std::memcpy(pm_abgriff_l_ + off, arr_->pm_l(), sizeof(float) * static_cast<size_t>(m));   // 1.10: Export-Abgriff (Spec 5.4)
    std::memcpy(pm_abgriff_r_ + off, arr_->pm_r(), sizeof(float) * static_cast<size_t>(m));
    arr_quittungen(karte);
    arr_freeze_quittungen(karte);  // Paket K3: Freeze 2, 3, 7 und Rückgabe des Auftrags
    // Prüfklicks (Z1): Kanäle in ihren Eingang vor Trim, master in die Summe vor master/pegel
    KlickEinsatz e[8];
    for (int k = 0; k < MIX_KANAELE; ++k) {
      const int ne = kanal_klick_[k].block(karte, s0, m, mixer_->eingang_l(k), mixer_->eingang_r(k), e, 8);
      KlickZiel& q = kanal_klick_q_[k];
      if (ne > 0 && q.quittung_offen) {
        quittung(q.id, q.quelle, 2, e[0].sample, e[0].beat);
        q.quittung_offen = false;
        q.seit_sample = e[0].sample;
        q.seit_beat = e[0].beat;
      }
    }
    const int ne = klick_.block(karte, s0, m, mixer_->master_eingang_l(), mixer_->master_eingang_r(), e, 8);
    if (ne > 0 && klick_quittung_offen_) {
      quittung(klick_id_, klick_quelle_, 2, e[0].sample, e[0].beat);
      klick_quittung_offen_ = false;
      klick_seit_sample_ = e[0].sample;
      klick_seit_beat_ = e[0].beat;
    }
    Mitschnitt* mt_fertig = nullptr;  // MVP 2 Scheibe 2: this call copies erz/1 into a running recording (container core K1: the recorder is what is left of the loop boxes)
    mitschnitt_aufnahme_.block(karte, s0, m, quell_.strom_l, quell_.strom_r, &mt_fertig);   // K3 (D-V4): streams 1..3 from the stream buffers
    if (mt_fertig) mitschnitt_melden(mt_fertig, mt_fertig->abgebrochen ? 1 : 0);  // voll: das Netz schreibt und gibt frei; abgebrochen (Scheibe 3 E4): nur frei
    // 1.8: Abgriff erz/1..3 (rec_tap) nach den Strömen, vor dem Mixer; Einsatz und Ende kommen aus dem Arrangement
    // S2a: the external pairs ein_1..4 of this sub-block (the JACK buffers of the cycle plus the sub-block offset); nullptr = the pair has no port
    const float* el[EIN_PAARE];
    const float* er[EIN_PAARE];
    for (int k = 0; k < EIN_PAARE; ++k) {
      el[k] = ein_da_[k][0] ? quell_.ein_l[k] : nullptr;
      er[k] = ein_da_[k][1] ? quell_.ein_r[k] : nullptr;
    }
    auto rec_abgriff = [&](const float* const* tl, const float* const* tr) {
      const int rst0 = aufnahme_.status();
      if (sw_->ki_gestoppt()) aufnahme_.ki_stopp(s0);
      aufnahme_.block(s0, m, rec_arr_lage(), tl, tr, el, er);
      if (rst0 != 0 && aufnahme_.status() == 0) arr_->live_alle_aus(s0 + m);   // 1.8 T7b: the run is over (end, abort): held live keys end with it
      rec_meldungen(karte);
    };
#ifndef CYPHERDJ_MUTATION_REC_TAP_NACH_MIXER
    {
      const float* tl[REC_ABGRIFFE];   // K3: one entry per code of REC_CODES (streams 1..3, 5..7, container inputs C, D, A, B), before the fader
      const float* tr[REC_ABGRIFFE];
      for (int i = 0; i < REC_ABGRIFFE; ++i) {
        const RecQuelle& q = REC_QUELLEN[i];
        if (q.strom) {
#ifdef CYPHERDJ_MUTATION_REC_STROM_VERSETZT
          tl[i] = quell_.strom_l[q.n];   // error case: every stream tap reads the next stream
          tr[i] = quell_.strom_r[q.n];
#else
          tl[i] = quell_.strom_l[q.n - 1];
          tr[i] = quell_.strom_r[q.n - 1];
#endif
        } else {
#ifdef CYPHERDJ_MUTATION_REC_CONTAINER_VERTAUSCHT
          tl[i] = mixer_->eingang_l(q.n ^ 1);   // error case: A and B, C and D swapped
          tr[i] = mixer_->eingang_r(q.n ^ 1);
#else
          tl[i] = mixer_->eingang_l(q.n);   // the container inputs C, D, A, B (mixer indices 2, 3, 0, 1)
          tr[i] = mixer_->eingang_r(q.n);
#endif
        }
      }
      rec_abgriff(tl, tr);
    }
#endif
    mixer_->fx_takt(karte.beat_at((double)s0), karte.bpm_at((double)s0) / 60.0 / 48000.0);  // Plan 3: LFO aus dem Beat
    {   // voice channel (voice.h): the input pair ein_<k> of this sub-block into the mixer, which sums it in front of the limiter
#ifdef CYPHERDJ_MUTATION_STIMME_IMMER_AN
      const int k = mixer_->stimme().an() ? mixer_->stimme().eingang() : 4;   // error case: pair 4 always reaches the mixer
#else
      const int k = mixer_->stimme().an() ? mixer_->stimme().eingang() : 0;
#endif
      if (k >= 1 && k <= EIN_PAARE && ein_da_[k - 1][0] && ein_da_[k - 1][1]) {
        std::memcpy(mixer_->stimme_eingang_l(), quell_.ein_l[k - 1], sizeof(float) * static_cast<size_t>(m));
        std::memcpy(mixer_->stimme_eingang_r(), quell_.ein_r[k - 1], sizeof(float) * static_cast<size_t>(m));
      }
    }
    mixer_->verarbeite(m, links_ + off, rechts_ + off, cue_l_ + off, cue_r_ + off);
    {  // Baukasten S3c: abgelöste Kanal-Graphen zur Freigabe in den Netz-Faden (dasselbe Ereignis wie beim Erzeuger)
#ifndef CYPHERDJ_MUTATION_KANAL_GRAPH_NICHT_ABHOLEN
      CypherBk* frei[Mixer::MIX_BK_FREI];
      for (int nf; (nf = mixer_->bk_frei(frei, Mixer::MIX_BK_FREI)) > 0;)
        for (int i = 0; i < nf; ++i) {
          bk_zurueck(frei[i], s0);
#ifdef CYPHERDJ_MUTATION_KANAL_GRAPH_DOPPELT
          bk_zurueck(frei[i], s0);  // Fehlerfall: derselbe Zeiger zweimal gemeldet, der Netz-Faden gäbe ihn zweimal frei
#endif
        }
#endif
    }
    limiter_beobachten(s0, m);
#ifdef CYPHERDJ_MUTATION_REC_TAP_NACH_MIXER
    {  // Fehlerfall (AK4): der Abgriff hinter dem Mixer, mit Fader und Limiter
      const float* tl[REC_ABGRIFFE];
      const float* tr[REC_ABGRIFFE];
      for (int i = 0; i < REC_ABGRIFFE; ++i) { tl[i] = links_ + off; tr[i] = rechts_ + off; }
      rec_abgriff(tl, tr);
    }
#endif
    huellen_block(s0, m, cue_l_ + off, cue_r_ + off);  // Ohr (§6.2): Mess-Abgriff vor dem Fader
    decks_verlauf_ende(m);  // Scheibe 31
    ereignisse_uebernehmen();
    huellen_melden(s0, m);
    off += m;
  }
}

// Ohr (§6.2): je Block ein Datensatz je vollendetem 48-Sample-Fenster, für alle 16 Kanäle. Belegt heißt: Slot 0, 1 Deck geladen oder gereicht, Slot 2, 3 Deck
// geladen; Streams, Produktions-Dienst, Container C, D, master, cue immer (K9, Belegung siehe unten). Der Master-Analysator
// (immer belegt) bestimmt die Fenster; leere Kanäle schreiben Nullen, damit ihre Fenster bündig liegen, sobald sie
// belegt werden. Echtzeit: keine Allokation, kein I/O.
void Kern::huellen_block(int64_t s0, int m, const float* cue_l, const float* cue_r) {
  if (!huellen_) return;
  constexpr int HK = HUELLEN_ALLE;  // Ring hat 16 Kanäle + den Zusatz-Kanal (stream 10), der Mixer 9 Züge (Busse gehören nicht in den Ring)
  const bool zusatz_an = cdj_huellen_zusatz_n(huellen_) >= CDJ_HUELLEN_ZUSATZ;   // a ring from before has no extension block: not one byte of it is written
  if (huellen_naechstes_s0_ != s0) {  // M1: Sample-Sprung (SET_NEU, Neustart) — alle 16 neu ausrichten
    for (int c = 0; c < HK; ++c) huellen_an_[c]->zuruecksetzen(s0);
  }
  huellen_naechstes_s0_ = s0 + m;

  constexpr int kMaxFenster = HUELLEN_MAX_FENSTER;
  using cypherdj::dsp::HuellenWerte;
  HuellenWerte(&hw)[HK][kMaxFenster] = huellen_werte_;
  int n[HK];
  bool belegt[HK];
  const float* l[HK];
  const float* r[HK];
  // K9 (D-K9): the 16 slots keep their place by today's name. 0, 1 = containers A, B (strip tap); 2, 3 = the raw buffers of players 3, 4 (deck/3, deck/4); 4..6 = streams 1..3;
  // 7 = the production service (hidden strip); 8..10 = streams 5..7; 11 = stream 9; 12, 13 = containers C, D (pad/1, pad/2); 14 = master; 15 = cue.
  // Stream n reads strom_l[n - 1]. Until 2026-12-01 slots 8..10 read strom_l[c - 3], i.e. streams 6..8 (measured: slot 8 carried erz/6, erz/5 was in no slot);
  // stream 10 sits in the extension channel 16 (behind the 16-channel block, see hulls.h). The table is published as huellen_slots in kern-faehigkeiten.json, the page server reads it from there.
  for (int c = 0; c < HK; ++c) {
    // ADR 038: a container channel is also occupied while a group of the playback leads into it (a SEQ deck on an empty deck): the ear reads it behind /hoeren
    if (c < 2) belegt[c] = decks_->deck[c].geladen() || deck_gereicht(c);
    else if (c < 4) belegt[c] = decks_->deck[c].geladen();
    else if (c >= HUELLEN_KANAELE) belegt[c] = zusatz_an;   // the extension channel (stream 10): analysed only when the ring has room for it
    else belegt[c] = true;                // streams, the production service, containers C, D, master, cue: always
  }
  for (int c = 0; c < HK; ++c) {
    const float* ql = nullptr;
    const float* qr = nullptr;
    int bk_strom = -1;   // stream buffer index of a Baukasten stream slot (CDJ_HUELLEN_STROM_SLOTS), else -1
#define CDJ_X_SLOT(strom, slot) if (c == (slot)) bk_strom = (strom) - 1;
    CDJ_HUELLEN_STROM_SLOTS(CDJ_X_SLOT)
#undef CDJ_X_SLOT
    if (c < 2) { ql = mixer_->kanalzug(c).abgriff(0); qr = mixer_->kanalzug(c).abgriff(1); }
    else if (c < 4) { ql = quell_.player_l[c]; qr = quell_.player_r[c]; }
    else if (c <= 6) { ql = quell_.strom_l[c - 4]; qr = quell_.strom_r[c - 4]; }
    else if (c == 7) { ql = mixer_->kanalzug(Mixer::PRODUKTION_ZUG).abgriff(0); qr = mixer_->kanalzug(Mixer::PRODUKTION_ZUG).abgriff(1); }
    else if (bk_strom >= 0) { ql = quell_.strom_l[bk_strom]; qr = quell_.strom_r[bk_strom]; }   // 8..11 = streams 5, 6, 7, 9
#ifdef CYPHERDJ_MUTATION_HUELLE_SLOT_C_VERTAUSCHT
    else if (c <= 13) { ql = mixer_->kanalzug(15 - c).abgriff(0); qr = mixer_->kanalzug(15 - c).abgriff(1); }   // C and D swapped
#else
    else if (c <= 13) { ql = mixer_->kanalzug(c - 10).abgriff(0); qr = mixer_->kanalzug(c - 10).abgriff(1); }
#endif
    if (ql) { l[c] = ql; r[c] = qr; }
  }
  l[14] = mixer_->master_summe_l();
  r[14] = mixer_->master_summe_r();
  l[15] = cue_l;
  r[15] = cue_r;
  for (int c = 0; c < HK; ++c) {
    if (belegt[c]) n[c] = huellen_an_[c]->verarbeite(l[c], r[c], m, hw[c], kMaxFenster);
    else {
      huellen_an_[c]->zuruecksetzen(s0 + m);
      n[c] = 0;
    }
  }
  const Karte& karte = plan_.karte();
  const int fenster = n[14];  // master ist immer belegt, bestimmt die Fenster
  for (int i = 0; i < fenster; ++i) {
    const uint64_t r_idx = cdj_lade(&huellen_->w);
    const int64_t sample = s0 + hw[14][i].ende_offset;
    const double beat = karte.beat_at((double)sample);
    for (int c = 0; c < HK; ++c) {
      if (c >= HUELLEN_KANAELE && !zusatz_an) continue;
      cdj_huellen_satz* satz = c < HUELLEN_KANAELE ? cdj_huellen_ort(huellen_, r_idx, static_cast<unsigned>(c))
                                                   : cdj_huellen_zusatz_ort(huellen_, r_idx, static_cast<unsigned>(c - HUELLEN_KANAELE));
      satz->sample = sample;
      satz->beat = beat;
      satz->reserve[0] = satz->reserve[1] = 0.0f;
      if (belegt[c] && i < n[c]) {
        satz->quell_beat = (c < 4 && decks_->deck[c].geladen()) ? decks_->deck[c].quell_beat_bei(sample) : std::numeric_limits<double>::quiet_NaN();
        std::memcpy(satz->band, hw[c][i].band, sizeof(satz->band));
        satz->k_leistung = hw[c][i].k_leistung;
        satz->spitze = hw[c][i].spitze;
      } else {
        satz->quell_beat = std::numeric_limits<double>::quiet_NaN();
        std::memset(satz->band, 0, sizeof(satz->band));
        satz->k_leistung = 0.0f;
        satz->spitze = 0.0f;
      }
    }
    cdj_setze(&huellen_->w, r_idx + 1);
  }
}

void Kern::ereignisse_uebernehmen() {
  const sw::Ereignis* ev;
  const int ne = sw_->ereignisse(&ev);
  const sw::ReglerTabelle& tab = sw_->tabelle();
  const Karte& karte = plan_.karte();
  for (int i = 0; i < ne; ++i) {
    const sw::Ereignis& s = ev[i];
    const double beat = karte.beat_at((double)s.sample);
    if (s.art == sw::EreignisArt::quittung) {
      const char* qn = sw::name(s.quelle);
      const int st = static_cast<int>(s.status);
      if (schatten_.quittung(s.id, qn, st, s.sample, beat)) continue;  // Neustart: schon gemeldet
      if (s.id == ki_spur_id_ && st == 3) {   // E3 P1: die Kanal-Liste in Normalform, nicht der letzte Text
        sw_->ki_spur_text(ki_spur_, sizeof ki_spur_);
        ki_spur_id_ = 0;
      }
      quittung(s.id, qn, st, s.sample, beat, sw::name(s.grund));
      continue;
    }
    Ereignis x{};
    x.sample = s.sample;
    x.beat = beat;
    switch (s.art) {
      case sw::EreignisArt::regler:
        x.art = Ereignis::REGLER;
        kopiere(x.pfad, tab.def(s.regler).pfad, sizeof x.pfad);
        x.wert = s.wert;   // S1b K2: always the knob's real value and holder (a grip during an envelope is Andreas' knob); the envelope value goes out as halter `huelle` (huellen_melden)
        kopiere(x.text, s.halter, sizeof x.text);
        break;
      case sw::EreignisArt::hand:
        x.art = Ereignis::HAND;
        kopiere(x.pfad, tab.def(s.regler).pfad, sizeof x.pfad);
        x.wert = s.wert;
        break;
      case sw::EreignisArt::halter:
        x.art = Ereignis::HALTER;
        kopiere(x.pfad, tab.def(s.regler).pfad, sizeof x.pfad);
        kopiere(x.text, s.halter, sizeof x.text);
        break;
      case sw::EreignisArt::ki:
        x.art = Ereignis::KI;
        x.status = s.gestoppt ? 1 : 0;
        kopiere(x.grund, sw::name(s.grund), sizeof x.grund);
        break;
      case sw::EreignisArt::invariante:
        x.art = Ereignis::INVARIANTE;
        kopiere(x.grund, sw::name(s.inv), sizeof x.grund);
        kopiere(x.text, s.plan, sizeof x.text);
        x.teil = s.teil;
        break;
      default:
        continue;
    }
    melde(x);
  }
  sw_->ereignisse_leeren();
}


}  // namespace cdj

// D1 K1 (Spec D1 2.1, 3.1; INTERFACES §4.11, §5.13): Arrangement im Netz-Faden. /k/arr/laden prüft nur die Anfrage
// und reiht einen Auftrag zum Arrangement-Lade-Faden (arr_loader.h); dessen Ergebnis geht als Befehl ARR_LADEN mit dem
// Schnappschuss in den Callback oder als /q Status 6 mit Grund zurück. start, stopp, loop und metronom gehen nach der
// Bereichsprüfung als Befehl durch. Im KI-Stopp lehnt cypher (außer stopp) vor der Bereichsprüfung ab (§4.7). Abgelöste Schnappschüsse (ARR_ALT) gehen an den Lade-Faden zur Freigabe zurück.
// /k/arr/freeze: Paket K3 (net_arr_freeze.cpp).
#include <unistd.h>

#include <cmath>
#include <cstdio>
#include <cstring>
#include <string>

#include "cypherdj/net.h"
#include "cypherdj/net_help.h"

namespace cdj {

namespace v = cypherdj::osc;

using netz_hilfe::kopiere;
using netz_hilfe::quelle_ok;

namespace {

// 1.12 S3: the field names are the generated list v::werte::auto_ziel, the index is the field (Arrangement::AUTO_FELDER)
static_assert(v::werte::auto_ziel.size() == Arrangement::AUTO_FELDER, "one name per overridable field");

int auto_feld(const char* n) {
  for (size_t i = 0; i < v::werte::auto_ziel.size(); ++i)
    if (v::werte::auto_ziel[i] == n) return static_cast<int>(i);
  return -1;
}

}  // namespace

bool Netz::arr_paket(const v::Adresse* a, const osc::Nachricht& m) {
  const bool laden_ab = a->pfad == v::k_arr_laden_ab.pfad, laden = a->pfad == v::k_arr_laden.pfad || laden_ab, start = a->pfad == v::k_arr_start.pfad;
  const bool stopp = a->pfad == v::k_arr_stopp.pfad, loop = a->pfad == v::k_arr_loop.pfad;
  const bool metronom = a->pfad == v::k_arr_metronom.pfad, auto_ = a->pfad == v::k_arr_auto.pfad, arm = a->pfad == v::k_arr_arm.pfad;
  if (a->pfad == v::k_arr_freeze.pfad) return arr_freeze_paket(m);    // Paket K3
  if (a->pfad == v::k_arr_abgriff.pfad) return arr_abgriff_paket(m);  // 1.10 slice 7
  if (a->pfad == v::k_arr_export_lauf.pfad) return arr_export_paket(m);   // plan 1.11 T12
  if (a->pfad == v::k_arr_ins_host.pfad) return arr_host_paket(m, false);   // plan 1.11 T5
  if (a->pfad == v::k_arr_ins_mess.pfad) return arr_host_paket(m, true);
  const bool note = a->pfad == v::k_arr_note.pfad;   // sampler plan A1 task 7
  const bool roll = a->pfad == v::k_arr_roll.pfad;   // note repeat
  const bool stift = a->pfad == v::k_arr_stift.pfad;   // kraken patch field
  const bool zstart = a->pfad == v::k_arr_zelle_start.pfad, zstopp = a->pfad == v::k_arr_zelle_stopp.pfad;   // loop deck K6
  const bool gstart = a->pfad == v::k_arr_geraet_wert_start.pfad;
  const bool gwert = gstart || a->pfad == v::k_arr_geraet_wert.pfad;   // groove machines K4; the two share their first five fields
  const bool tkarte = a->pfad == v::k_arr_tempo_karte.pfad;   // tempo map task 3
  const bool zweg = a->pfad == v::k_arr_zelle_verwerfen.pfad;
  if (!laden && !start && !stopp && !loop && !metronom && !auto_ && !arm && !note && !roll && !stift && !zstart && !zstopp && !zweg && !gwert && !tkarte) return false;
  Befehl b{};
  b.id = m.werte[0].h;
  kopiere(b.quelle, m.werte[1].s, sizeof b.quelle);
  auto ab = [&](const char* grund) {
    quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, grund);
    return true;
  };
  if (!quelle_ok(b.quelle)) return ab("ausserhalb_bereich");
  // §4.7, D1 Spec 2.12/6.27 (K1-Fix-2 Punkt 2): im KI-Stopp lehnt jeder arr-Befehl von cypher außer /k/arr/stopp zuerst
  // ab, vor jeder Bereichsprüfung, wie die Attrappe. Stand des Netzes ist das letzte /e/ki; der Kern prüft noch einmal.
  if (!stopp && !std::strcmp(b.quelle, "cypher") && ki_gestoppt_) return ab("ki_gestoppt");
  if (laden) {
    const int32_t nr = m.werte[v::feld::k_arr_laden::nr].i;
    const double ab_beat = laden_ab ? m.werte[v::feld::k_arr_laden_ab::ab_beat].d : 0.0;
    if (nr < 0 || !(ab_beat >= 0.0) || !std::isfinite(ab_beat)) return ab("ausserhalb_bereich");
    if (!arr_ringe_) {
      std::fprintf(stderr, "/k/arr/laden: kein Arrangement-Lader verbunden\n");
      return ab("datei_fehlt");
    }
    ArrAuftrag au{};
    au.id = b.id;
    std::memcpy(au.quelle, b.quelle, sizeof au.quelle);
    au.nr = nr;
    au.ab = laden_ab ? 1 : 0;
    au.ab_beat = ab_beat;
    if (!arr_ringe_->auftraege.schiebe(au)) {
      quittung(b.id, b.quelle, 4, stand_sample_, stand_beat_, "zu_spaet");   // 16 Aufträge offen: der Lader hängt
      return true;
    }
    return true;
  }
  if (start) {
    b.art = Befehl::ARR_START;
    b.ab_beat = m.werte[v::feld::k_arr_start::start_beat].d;
    b.politik = m.werte[v::feld::k_arr_start::quant].i;
    if (!(b.ab_beat >= 0.0) || !std::isfinite(b.ab_beat) || b.politik < 0 || b.politik > 2) return ab("ausserhalb_bereich");
  } else if (stopp) {
    b.art = Befehl::ARR_STOPP;
    b.politik = m.werte[v::feld::k_arr_stopp::quant].i;
    if (b.politik < 0 || b.politik > 2) return ab("ausserhalb_bereich");
  } else if (loop) {
    namespace f = v::feld::k_arr_loop;
    b.art = Befehl::ARR_LOOP;
    b.an = m.werte[f::an].i;
    b.arr_von = m.werte[f::von_beat].d;
    b.arr_bis = m.werte[f::bis_beat].d;
    if ((b.an != 0 && b.an != 1) || !std::isfinite(b.arr_von) || !std::isfinite(b.arr_bis) || b.arr_von < 0.0 ||
        b.arr_bis - b.arr_von < 1.0)
      return ab("ausserhalb_bereich");
  } else if (auto_) {   // 1.12 S3 (§4.11): the lane override. Order of the refusals: format, auto_ziel_unbekannt, format (spur 0 with an 0), nur_andreas
    namespace f = v::feld::k_arr_auto;
    b.art = Befehl::ARR_AUTO;
    b.nr = m.werte[f::spur].i;
    b.an = m.werte[f::an].i;
    b.politik = auto_feld(m.werte[f::ziel].s);
    if (b.nr < 0 || b.nr > ARR_SPUREN || (b.an != 0 && b.an != 1)) return ab("format");
    if (b.politik < 0) return ab("auto_ziel_unbekannt");
    if (b.nr == 0 && b.an == 0) return ab("format");
    if (b.an == 0 && !std::strcmp(b.quelle, "cypher")) return ab("nur_andreas");   // D9
  } else if (arm) {   // 1.12 S3 (§4.11 /k/arr/arm). Order of the refusals: format, nur_andreas (cypher in the AI stop is refused above, before any range check)
    namespace f = v::feld::k_arr_arm;
    b.art = Befehl::ARR_ARM;
    b.nr = m.werte[f::spur].i;
    b.an = m.werte[f::an].i;
    b.politik = m.werte[f::modus].i;
    if (b.nr < 0 || b.nr > ARR_SPUREN || (b.an != 0 && b.an != 1) || b.politik < 0 || b.politik > 2) return ab("format");
    if (b.nr == 0 && b.an == 1) return ab("format");   // spur 0 only disarms
    if (std::strcmp(b.quelle, "andreas")) return ab("nur_andreas");   // D11
  } else if (note) {   // sampler plan A1 task 7 (§4.11 /k/arr/note). Order of the refusals: ki_gestoppt (above), spur_bereich, ausserhalb_bereich. Plain integers in the command, no pointer, nothing allocated
    namespace f = v::feld::k_arr_note;
    b.art = Befehl::ARR_NOTE;
    b.nr = m.werte[f::spur].i;
    b.politik = m.werte[f::ton].i;
    b.fassung = m.werte[f::vel].i;
    if (b.nr < 1 || b.nr > ARR_SPUREN) return ab("spur_bereich");
    if (b.politik < 0 || b.politik > 127 || b.fassung < 0 || b.fassung > 127) return ab("ausserhalb_bereich");
  } else if (roll) {   // note repeat (§4.11 /k/arr/roll). Order of the refusals as /k/arr/note; the core checks the spacing, the grid beat and the swing. Plain numbers in the command
    namespace f = v::feld::k_arr_roll;
    b.art = Befehl::ARR_ROLL;
    b.nr = m.werte[f::spur].i;
    b.politik = m.werte[f::ton].i;
    b.fassung = m.werte[f::vel].i;
    b.wert_beats = m.werte[f::laenge_beats].d;
    b.ab_beat = m.werte[f::ab_beat].d;
    b.wert = m.werte[f::swing].f;
    if (b.nr < 1 || b.nr > ARR_SPUREN) return ab("spur_bereich");
    if (b.politik < 0 || b.politik > 127 || b.fassung < 0 || b.fassung > 127) return ab("ausserhalb_bereich");
  } else if (stift) {   // kraken patch field (§4.11 /k/arr/stift). Order of the refusals: ki_gestoppt (above), spur_bereich, ausserhalb_bereich (also NaN and inf). Plain values in the command, no pointer, nothing allocated
    namespace f = v::feld::k_arr_stift;
    b.art = Befehl::ARR_STIFT;
    b.nr = m.werte[f::spur].i;
    b.form = m.werte[f::satz].i;
    b.politik = m.werte[f::zeile].i;
    b.fassung = m.werte[f::spalte].i;
    b.wert = m.werte[f::wert].f;
    if (b.nr < 1 || b.nr > ARR_SPUREN) return ab("spur_bereich");
    if (b.form < 0 || b.form > 1 || b.politik < 0 || b.politik > 15 || b.fassung < 0 || b.fassung > 15 || !(b.wert >= -1.0f && b.wert <= 1.0f))
      return ab("ausserhalb_bereich");   // the comparison is false for NaN; inf is outside
  } else if (gwert) {   // groove machines K4 (§4.11). Refusals here: ki_gestoppt (above), spur_bereich (empty id or over 32 chars); the kern checks the track, then param and value
    namespace f = v::feld::k_arr_geraet_wert;
    const char* spur = m.werte[f::spur].s;
    if (spur[0] == 0 || std::strlen(spur) > 32) return ab("spur_bereich");
    kopiere(b.pfad, spur, sizeof b.pfad);
    b.art = Befehl::ARR_GERAET_WERT;
    b.nr = m.werte[f::param].i;
    b.wert = m.werte[f::wert].f;
    if (gstart) {
      b.art = Befehl::ARR_GERAET_WERT_START;
      b.ab_beat = m.werte[v::feld::k_arr_geraet_wert_start::ab_beat].d;
    }
  } else if (zweg) {
    namespace f = v::feld::k_arr_zelle_verwerfen;
    const char* spur = m.werte[f::spur].s;
    if (spur[0] == 0 || std::strlen(spur) > 32) return ab("spur_bereich");
    kopiere(b.pfad, spur, sizeof b.pfad);
    b.art = Befehl::ARR_ZELLE_VERWERFEN;
    b.ab_beat = m.werte[f::ab_beat].d;
  } else if (zstart || zstopp) {   // loop deck K6 (§4.11). Order of the refusals: ki_gestoppt (above, also for the stop), spur_bereich (track id over 32 chars). The kern checks cell, range and the track
    const char* spur = m.werte[zstart ? static_cast<size_t>(v::feld::k_arr_zelle_start::spur) : static_cast<size_t>(v::feld::k_arr_zelle_stopp::spur)].s;
    if (std::strlen(spur) > 32) return ab("spur_bereich");
    kopiere(b.pfad, spur, sizeof b.pfad);
    if (zstart) {
      namespace f = v::feld::k_arr_zelle_start;
      b.art = Befehl::ARR_ZELLE_START;
      b.nr = m.werte[f::zelle].i;
      b.ab_beat = m.werte[f::ab_beat].d;
      b.wert_beats = m.werte[f::versatz_beats].d;
    } else {
      b.art = Befehl::ARR_ZELLE_STOPP;
      b.ab_beat = m.werte[v::feld::k_arr_zelle_stopp::ab_beat].d;
    }
  } else if (tkarte) {   // tempo map task 3 (D7): the map plays again (1) or is off (0)
    b.art = Befehl::TEMPO_KARTE;
    b.an = m.werte[v::feld::k_arr_tempo_karte::an].i;
    if (b.an != 0 && b.an != 1) return ab("ausserhalb_bereich");
  } else {
    namespace f = v::feld::k_arr_metronom;
    b.art = Befehl::ARR_METRONOM;
    b.an = m.werte[f::an].i;
    b.wert = m.werte[f::pegel_db].f;
    b.nr = m.werte[f::ziel].i;
    if ((b.an != 0 && b.an != 1) || !(b.wert >= -60.0f && b.wert <= 0.0f) || b.nr < 0 || b.nr > 1)
      return ab("ausserhalb_bereich");
  }
  einreihen(b);
  return true;
}

void Netz::arr_zurueck(ArrSnapshot* s) {
  if (!s || !arr_ringe_) return;
  for (int i = 0; i < 1000; ++i) {   // der Lade-Faden leert je Durchgang; steht er, nach 1 s melden (Leck statt Absturz)
    if (arr_ringe_->rueckgabe.schiebe(s)) return;
    usleep(1000);
  }
  std::fprintf(stderr, "Arrangement: Rückgabe-Ring voll, Wiedergabe %lld nicht freigegeben\n", (long long)s->nr);
}

void Netz::arr_zyklus() {
  if (!arr_ringe_) return;
  ArrErgebnis e;
  ArrFreezeMeldung fm;
  while (arr_ringe_->freeze_meldungen.hole(fm)) arr_freeze_melden(fm);   // Paket K3: /e/freeze
  ArrAbgriffMeldung am;
  while (arr_ringe_->abgriff_meldungen.hole(am)) arr_abgriff_melden(am);   // 1.10 slice 7: /e/abgriff
  while (arr_ringe_->ergebnisse.hole(e)) {
    if (e.auftrag.art == ArrAuftrag::FREEZE) {   // Paket K3: angelegter Freeze-Auftrag oder Ablehnung
      arr_freeze_ergebnis(e);
      continue;
    }
    if (e.auftrag.art == ArrAuftrag::ABGRIFF) {   // 1.10 slice 7
      arr_abgriff_ergebnis(e);
      continue;
    }
    if (!e.snap) {   // K1-Fix 9: zu_spaet (der Ergebnisring war voll) ist Status 4 wie ein voller Auftragsring
      quittung(e.auftrag.id, e.auftrag.quelle, std::strcmp(e.grund, "zu_spaet") ? 6 : 4, stand_sample_, stand_beat_, e.grund);
      continue;
    }
    Befehl b{};
    b.art = Befehl::ARR_LADEN;
    b.id = e.auftrag.id;
    std::memcpy(b.quelle, e.auftrag.quelle, sizeof b.quelle);
    b.arr_nr = e.auftrag.nr;
    b.an = e.auftrag.ab;
    b.ab_beat = e.auftrag.ab_beat;
    b.zeiger = e.snap;
    if (!einreihen(b)) arr_zurueck(e.snap);   // einreihen hat zu_spaet gemeldet
  }
}

bool Netz::arr_ereignis(const Ereignis& e) {
  if (e.art == Ereignis::ARR_ALT) {
    arr_zurueck(static_cast<ArrSnapshot*>(const_cast<void*>(e.zeiger)));
    return true;
  }
  if (e.art == Ereignis::ARR_FREEZE) {   // Paket K3: an den Lade-Faden (Datei, Freigabe), /e/freeze folgt von dort
    arr_freeze_ereignis(e);
    return true;
  }
  if (e.art == Ereignis::ARR_ABGRIFF) {   // 1.10 slice 7: to the load thread (file, free), /e/abgriff follows from there
    arr_abgriff_ereignis(e);
    return true;
  }
  if (arr_host_ereignis(e)) return true;   // plan 1.11 T5: /e/ins_host, /e/ins_mess, /zustand/ins_host
  if (e.art == Ereignis::AUTO_ZUSTAND) {   // 1.12 S3, §5.13 /e/auto: spur, ziel, zustand
    if (e.deck < 1 || e.deck > ARR_SPUREN || e.fassung < 0 || e.fassung >= Arrangement::AUTO_FELDER) return true;   // not a field of the contract: dropped, never mapped to another
    osc::Schreiber s(v::e_auto);
    s.i(e.deck).s(std::string(v::werte::auto_ziel[static_cast<size_t>(e.fassung)]).c_str()).i(e.status);   // deck is the OSC track already
    an_alle(s);
    return true;
  }
  if (e.art == Ereignis::AUTO_PUNKT) {   // 1.12 S3, §5.13 /e/auto_punkt: pfad, projekt_beat, wert
    osc::Schreiber s(v::e_auto_punkt);
    s.s(e.pfad).d(e.beat).f(e.wert);
    an_alle(s);
    return true;
  }
  if (e.art == Ereignis::ZELLE_ZUSTAND) {   // loop deck K6, §5.13 /zustand/zelle
    if (e.verloren > zelle_verloren_gesehen_) {   // one line per rise of the launcher's lost receipts (the event carries the running count; not the callback that logs)
      std::fprintf(stderr, "launcher: %lld receipts dropped (buffer full), %lld before\n", static_cast<long long>(e.verloren), static_cast<long long>(zelle_verloren_gesehen_));
      zelle_verloren_gesehen_ = e.verloren;
    }
    osc::Schreiber s(v::zustand_zelle);
    s.s(e.pfad).i(e.zelle_zelle).i(e.zelle_verwaist).d(e.zelle_ab_beat).d(e.zelle_versatz).i(e.zelle_wartend).d(e.zelle_wartend_ab);
    an_alle(s);
    return true;
  }
  if (e.art == Ereignis::WARP_ZUSTAND) {   // 1.13 Slice 2, §5.13b
    osc::Schreiber s(v::zustand_warp);
    s.i(e.warp_stimmen).i(e.warp_unterlauf).i(e.warp_kein_platz).i(e.warp_spaet).i(e.warp_faeden);
    an_alle(s);
    return true;
  }
  if (e.art == Ereignis::MOD_ZUSTAND) {   // strand 6 task 1.5, §5.13 /zustand/mod ,if: nr, wert
    osc::Schreiber s(v::zustand_mod);
    s.i(e.deck).f(e.wert);
    an_alle(s);
    return true;
  }
  if (e.art == Ereignis::MIDI_ZUSTAND) {   // strand 7 task 3.3, §5.13 /zustand/arr/midi ,iiiii: spur, gehalten, ein, aus, verloren
    osc::Schreiber s(v::zustand_arr_midi);
    s.i(e.deck).i(e.midi_zahl[0]).i(e.midi_zahl[1]).i(e.midi_zahl[2]).i(e.midi_zahl[3]);
    an_alle(s);
    return true;
  }
  if (e.art == Ereignis::TEMPO_KARTE_ZUSTAND) {   // tempo map task 3, §5.13 /zustand/arr/tempo_karte ,i: zustand
    osc::Schreiber s(v::zustand_arr_tempo_karte);
    s.i(e.tempo_karte_zustand);
    an_alle(s);
    return true;
  }
  if (e.art == Ereignis::SPUR_ZUSTAND) {   // mehrkern slice 3.2 task 7, §5.13
    osc::Schreiber s(v::zustand_spur_pool);
    s.i(e.spur_an).i(e.spur_modus).i(e.spur_blocks_parallel).i(e.spur_einheiten_worker).i(e.spur_einheiten_caller).i(e.spur_seriell).i(e.spur_haengt).i(e.spur_spaet).i(e.spur_zurueck).i(e.spur_abgekoppelt).i(e.spur_ausgesetzt).i(e.spur_tausch_verschoben)
        .i(e.spur_bk_schlafend).i(e.spur_bk_geschlafen_bloecke);   // task 3.2
    an_alle(s);
    return true;
  }
  if (e.art == Ereignis::GRAPH_LATE) {   // §5.5h
    osc::Schreiber s(v::e_graph_late);
    s.i(e.deck).i(e.status);
    an_alle(s);
    return true;
  }
  if (e.art == Ereignis::HALL_ZUSTAND) {   // mehrkern Task 5, §5.13
    osc::Schreiber s(v::zustand_hall_pool);
    s.i(e.hall_an).i(e.hall_faeden).i(e.hall_spaet).i(e.hall_zurueck);
    an_alle(s);
    return true;
  }
  if (e.art != Ereignis::ARR_ZUSTAND) return false;
  osc::Schreiber s(v::zustand_arr);
  s.i(static_cast<int32_t>(e.arr_nr)).i(e.arr_status).i(e.arr_loop_an).d(e.arr_beat).h(e.arr_ursprung)
      .d(e.arr_start_beat).i(e.arr_metronom_an).f(e.arr_limiter_db);
  an_alle(s);
  return true;
}

}  // namespace cdj

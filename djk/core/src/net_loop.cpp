// MVP 2 (Spec docs/specs/2026-09-27-djk-mvp2-loops-design.md, ADR 025, INTERFACES §4.9, §5.11): Loop-Boxen im
// Netz-Faden. /k/loop/laden liest den Loop aus <loop_ordner>/<name>/ und reicht ihn als Zeiger an den Kern; start und
// stopp gehen als Befehl durch. Freigaben (abgelöster Loop) kommen als Ereignis zurück und passieren nur hier.
// Scheibe 2 (ADR 025 Folgeplan): /k/loop/rec legt einen Mitschnitt-Puffer an (das Netz prüft nur Form, nicht Tempo
// oder Überlappung: das entscheidet der Kern am Sample) und reicht ihn ebenso als Zeiger. Ist er voll, kommt er als
// Ereignis::MITSCHNITT zurück (status 0 fertig, 1 abgelehnt oder abgebrochen); nur bei 0 schreibt schreibe_loop ihn.
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <memory>
#include <string>

#include "cypherdj/loop.h"
#include "cypherdj/capture.h"
#include "cypherdj/net.h"
#include "cypherdj/net_help.h"

namespace cdj {

namespace v = cypherdj::osc;

using netz_hilfe::kopiere;
using netz_hilfe::quelle_ok;

bool Netz::loop_paket(const v::Adresse* a, const osc::Nachricht& m) {
  const bool rec = a->pfad == v::k_loop_rec.pfad;
  if (a->pfad == v::k_fx.pfad) {  // AUFTRAG 2026-09-28 (§4.10): /k/fx ,hsiidddddi, Einheits-Parameter
    namespace f = v::feld::k_fx;
    Befehl b{};
    b.art = Befehl::FX;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    b.deck = m.werte[f::einheit].i;
    b.nr = m.werte[f::art].i;
    b.dauer_beats = m.werte[f::beats].d;
    b.wert = static_cast<float>(m.werte[f::wet].d);
    b.wert_beats = m.werte[f::param1].d;
    b.raster_beats = m.werte[f::param2].d;
    b.quell_beat = m.werte[f::param3].d;
    b.an = m.werte[f::an].i;
    bool beats_ok = false;
    for (double x : v::werte::fx_beats) beats_ok = beats_ok || x == b.dauer_beats;
    const double wet = m.werte[f::wet].d;
    const auto anteil = [](double x) { return x >= 0.0 && x <= 1.0; };
    if (!quelle_ok(b.quelle) || b.deck < 1 || b.deck > 2 || !beats_ok || b.nr < v::bereich::k_fx::art_min || b.nr > v::bereich::k_fx::art_max || !anteil(wet) ||
        !anteil(b.wert_beats) || !anteil(b.raster_beats) || !anteil(b.quell_beat) || (b.an != 0 && b.an != 1)) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return true;
    }
    einreihen(b);
    return true;
  }
  if (a->pfad == v::k_fx_zuweisung.pfad) {  // /k/fx/zuweisung ,hsisi
    namespace f = v::feld::k_fx_zuweisung;
    Befehl b{};
    b.art = Befehl::FX_ZUWEISUNG;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    b.deck = m.werte[f::einheit].i;
    kopiere(b.pfad, m.werte[f::kanal].s, sizeof b.pfad);
    b.an = m.werte[f::an].i;
    bool kanal_ok = false;   // units 1 and 2: fx_kanal_12 (with master); unit 3 (FX3, insert on fx/3): fx_kanal_3 (every source, no master)
    if (b.deck == 3) {
      for (const auto& k : v::werte::fx_kanal_3) kanal_ok = kanal_ok || k == m.werte[f::kanal].s;
    } else {
      for (const auto& k : v::werte::fx_kanal_12) kanal_ok = kanal_ok || k == m.werte[f::kanal].s;
    }
    if (!quelle_ok(b.quelle) || b.deck < 1 || b.deck > 3 || !kanal_ok || (b.an != 0 && b.an != 1)) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return true;
    }
    einreihen(b);
    return true;
  }
  if (a->pfad == v::k_fx_routing.pfad) {  // Ohr T17: /k/fx/routing ,hsi
    namespace f = v::feld::k_fx_routing;
    Befehl b{};
    b.art = Befehl::FX_ROUTING;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    b.an = m.werte[f::routing].i;
    if (!quelle_ok(b.quelle) || (b.an != 0 && b.an != 1)) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return true;
    }
    einreihen(b);   // whether the source may switch (cypher: not while Stop Cypher is set, ki_gestoppt) is decided by the kern
    return true;
  }
  if (a->pfad == v::k_container_quelle.pfad) {  // container core K8: /k/container/quelle ,hsii (container 1..4, art 0 leer, 1 player, 2 modul)
    namespace f = v::feld::k_container_quelle;
    namespace g = v::bereich::k_container_quelle;
    Befehl b{};
    b.art = Befehl::CONTAINER_QUELLE;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    b.nr = m.werte[f::container].i;
    b.an = m.werte[f::art].i;
    if (!quelle_ok(b.quelle)) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return true;
    }
    if (!std::strcmp(b.quelle, "cypher") && ki_gestoppt_) {   // §4.7 stop key, before the range; the core checks again
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ki_gestoppt");
      return true;
    }
    if (b.nr < g::container_min || b.nr > g::container_max || b.an < g::art_min || b.an > g::art_max) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return true;
    }
    einreihen(b);
    return true;
  }
  if (!rec) return false;
  if (rec) {  // /k/loop/rec: id, quelle, beats, name, abgriff (§4.9) — kein Box-Feld, eigener Zweig
    Befehl b{};
    b.id = m.werte[v::feld::k_loop_rec::id].h;
    kopiere(b.quelle, m.werte[v::feld::k_loop_rec::quelle].s, sizeof b.quelle);
    const int beats = m.werte[v::feld::k_loop_rec::beats].i;
    const char* name = m.werte[v::feld::k_loop_rec::name].s;
    const char* abgriff = m.werte[v::feld::k_loop_rec::abgriff].s;
    // the tap name is parsed here; the core treats an out-of-range tap as master, so an unknown string must never reach the ring
    int8_t tap = -1;
    {
      static const struct { const char* name; int8_t wert; } TAPS[] = {
        {"strom1", MITSCHNITT_STROM1}, {"strom_summe", MITSCHNITT_STROM_SUMME},
        {"container/1", MITSCHNITT_CONTAINER1}, {"container/2", MITSCHNITT_CONTAINER1 + 1},
        {"container/3", MITSCHNITT_CONTAINER1 + 2}, {"container/4", MITSCHNITT_CONTAINER1 + 3},
        {"master", MITSCHNITT_MASTER}};
      for (const auto& t : TAPS) if (!std::strcmp(abgriff, t.name)) tap = t.wert;
    }
    if (!quelle_ok(b.quelle) || !loop_beats_ok(beats) || !loop_name_ok(name) || tap < 0) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return true;
    }
    auto mt = std::make_unique<Mitschnitt>();
    kopiere(mt->name, name, sizeof mt->name);
    mt->beats = beats;
    mt->abgriff = tap;
    mt->frames = (int64_t)beats * LOOP_SPB;
    mt->daten.resize((size_t)mitschnitt_max_frames(beats) * 2);  // Plan Tempo-Folge: reicht bis 60 BPM
    b.art = Befehl::MITSCHNITT;
    b.nr = beats;
    kopiere(b.pfad, name, sizeof b.pfad);
    b.zeiger = mt.get();
    if (einreihen(b)) mt.release();  // der Kern besitzt ihn jetzt; zurück kommt er als Ereignis::MITSCHNITT
    return true;
  }
}

void Netz::keylock_beenden() {
  kl_beendet_ = true;
  if (kl_) kl_->abbrechen();
}

// Der Render-Faden entsteht beim ersten Gebrauch. Scheitert das (bad_alloc, Thread-Mangel), bleibt Keylock aus: eine stderr-Zeile
// (vom Konstruktor des Fadens oder hier), die Boxen bleiben im Varispeed, nichts wird erneut versucht (Slice 3b, F5).
bool Netz::keylock_bereit() {
  if (kl_beendet_ || kl_aus_) return false;
  if (!kl_) {
    try {
      kl_ = std::make_unique<KeylockRender>(kl_opt_);
    } catch (const std::exception& x) {
      std::fprintf(stderr, "keylock: Render-Faden nicht anlegbar (%s), REC bei T != 128 wird nicht umgerechnet\n", x.what());
      kl_aus_ = true;
      return false;
    } catch (...) {
      std::fprintf(stderr, "keylock: Render-Faden nicht anlegbar, REC bei T != 128 wird nicht umgerechnet\n");
      kl_aus_ = true;
      return false;
    }
  }
  if (!kl_->bereit()) {  // die Zeile dazu kam aus dem Konstruktor
    kl_aus_ = true;
    return false;
  }
  return true;
}

// Keylock Slice 4: umgerechnete REC-Mitschnitte (Task 7: der einzige Auftrag des Render-Fadens) abholen, Datei schreiben, dann
// /e/mitschnitt (Status 1 bei Fehler der Umrechnung oder des Schreibens; die Kern-Quittung kam schon beim Start des Mitschnitts).
void Netz::keylock_zyklus() {
  if (kl_beendet_ || !kl_) return;  // Slice 3b (F6): Shutdown, nichts mehr abholen
  KeylockRender::RecErgebnis r;
  while (kl_->rec_hole(r)) {
    int32_t status = r.fehler ? 1 : 0;
    if (status == 0) {
      std::string fehler;
      if (!schreibe_loop(loop_ordner_, *r.mt, &fehler)) {
        std::fprintf(stderr, "/k/loop/rec: %s\n", fehler.c_str());
        status = 1;
      }
    }
    osc::Schreiber s(v::e_mitschnitt);
    s.s(r.meldung.pfad).i(r.meldung.fassung).i(status).d(r.meldung.beat);
    an_alle(s);
    r = KeylockRender::RecErgebnis{};  // Mitschnitt freigeben
  }
}

bool Netz::loop_ereignis(const Ereignis& e) {
  if (e.art == Ereignis::KOMP) {  // Effekt-Sektion, §5.5c /zustand/komp ,sf
    osc::Schreiber s(v::zustand_komp);
    s.s(e.pfad).f(e.wert);
    an_alle(s);
    return true;
  }
  if (e.art == Ereignis::MIX_ZUSTAND) {  // 1.15 A6, §5.5d /zustand/mix ,sfffff: gate, multiband low/mid/high, limiter reduction (>= 0)
    osc::Schreiber s(v::zustand_mix);
    s.s(e.pfad).f(e.pegel[0]).f(e.pegel[1]).f(e.pegel[2]).f(e.pegel[3]).f(e.pegel[4]);
    an_alle(s);
    return true;
  }
  if (e.art == Ereignis::INS_GR) {  // 1.10 slice 4a, §5.5f /e/ins_gr ,sf: pfad = ins/komp/<n>, gain reduction of the pooled compressor stage (>= 0)
    osc::Schreiber s(v::e_ins_gr);
    s.s(e.pfad).f(e.wert);
    an_alle(s);
    return true;
  }
  if (e.art == Ereignis::STUFE_PEGEL) {  // device faces T9, §5.5g /e/stufe_pegel ,sff: pfad = ins/komp/<n>, ins/lim/<n> or komp/<channel>, input and output peak in dBFS (-200 for none)
    osc::Schreiber s(v::e_stufe_pegel);
    s.s(e.pfad).f(e.pegel[0]).f(e.pegel[1]);
    an_alle(s);
    return true;
  }
  if (e.art == Ereignis::MITSCHNITT) {  // Scheibe 2: fertig geschrieben, abgelehnt oder abgebrochen
    const auto* mt = static_cast<const Mitschnitt*>(e.zeiger);
    int32_t status = e.status;
    if (status == 0 && mt->roh_frames > 0 && mt->roh_frames != mt->frames) {
      // Keylock Slice 4: Tempo der Aufnahme ≠ 128: R3 im Render-Faden (Tonhöhe erhalten), die Datei entsteht erst nach dem
      // Ergebnis (keylock_zyklus: rec_hole), /e/mitschnitt kommt danach. Der Mitschnitt gehört jetzt dem Faden.
      if (keylock_bereit()) {
        RecMeldung meldung;
        kopiere(meldung.pfad, e.pfad, sizeof meldung.pfad);
        meldung.fassung = e.fassung;
        meldung.beat = e.beat;
        kl_->rec_auftrag(std::unique_ptr<Mitschnitt>(const_cast<Mitschnitt*>(mt)), meldung);
        return true;
      }
      // Slice 3b (F5): kein Render-Faden (nicht zu bauen oder Shutdown): der Mitschnitt lässt sich nicht auf das 128er-Raster
      // bringen und wird nicht roh geschrieben (falsche Länge und Tonhöhe): Status 1, keine Datei, eine Zeile
      std::fprintf(stderr, "keylock: REC %s: kein Render-Faden, Mitschnitt nicht umgerechnet, keine Datei\n", mt->name);
      status = 1;
    }
    if (status == 0) {
      std::string fehler;
      if (!schreibe_loop(loop_ordner_, *mt, &fehler)) {
        std::fprintf(stderr, "/k/loop/rec: %s\n", fehler.c_str());
        status = 1;
      }
    }
    osc::Schreiber s(v::e_mitschnitt);
    s.s(e.pfad).i(e.fassung).i(status).d(e.beat);
    an_alle(s);
    delete mt;
    return true;
  }
  if (e.art == Ereignis::FX) {  // AUFTRAG 2026-09-28, §5.12 /e/fx ,iidddddi, Einheits-Parameter
    osc::Schreiber s(v::e_fx);
    s.i(e.deck).i(e.fx_art).d(e.fx_beats).d(e.fx_wet).d(e.fx_param).d(e.beats_bis_ende).d(e.faktor).i(e.status);
    an_alle(s);
    return true;
  }
  if (e.art == Ereignis::FX_ZUWEISUNG) {  // §5.12 /e/fx/zuweisung ,isi
    osc::Schreiber s(v::e_fx_zuweisung);
    s.i(e.deck).s(e.pfad).i(e.status);
    an_alle(s);
    return true;
  }
  if (e.art == Ereignis::CONTAINER_QUELLE) {  // container core K8, §5.12 /e/container/quelle ,ii
    if (e.deck >= 1 && e.deck <= 4) container_stand_[e.deck - 1] = e.status;
    osc::Schreiber s(v::e_container_quelle);
    s.i(e.deck).i(e.status);
    an_alle(s);
    return true;
  }
  if (e.art == Ereignis::FX_ROUTING) {  // Ohr T17, §5.12 /e/fx/routing ,i
    fx_routing_stand_ = e.status;
    osc::Schreiber s(v::e_fx_routing);
    s.i(e.status);
    an_alle(s);
    return true;
  }
  return false;
}

}  // namespace cdj

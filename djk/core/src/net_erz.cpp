// Plan 2026-09-27 (Strudel im Kern, Stufe 1; INTERFACES §4.8, ADR 024): Erzeuger-OSC im Netz-Faden. /erz/strom mit
// Ziel kit:<name> lädt das Kit aus <kit_ordner>/<name>/ und reicht es als Zeiger an den Kern; Fenster-Bundles
// (/erz/fenster + n × /erz/ev and /erz/cc) werden hier vollständig geprüft und als ein ErzFenster übergeben. Freigaben (abgelöstes
// Kit, verbrauchtes Fenster) kommen als Ereignis zurück und passieren nur hier, nie im Callback.
#include <arpa/inet.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <memory>
#include <sstream>
#include <string>

#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/generator.h"
#include "cypherdj/kit.h"
#include "cypherdj/kit_param_ev.h"
#include "cypherdj/mixer.h"
#include "cypherdj/net.h"
#include "cypherdj/net_help.h"

namespace cdj {

namespace v = cypherdj::osc;

using netz_hilfe::kopiere;
using netz_hilfe::quelle_ok;

static_assert(v::bereich::erz_ev::note_max + 1 == KIT_KLAENGE, "Vertrag (osc.json erz/ev note) und Kit (kit.h) laufen auseinander");

namespace {

bool kit_name_ok(const char* s) {  // [a-z0-9_-]{1,32}
  const size_t n = std::strlen(s);
  if (n == 0 || n > 32) return false;
  for (size_t i = 0; i < n; ++i) {
    const char c = s[i];
    if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-')) return false;
  }
  return true;
}

// Graph <ordner>/<name>.json lesen und übersetzen (Netz-Faden, allokiert). null mit Grund in fehler. Sampler-Knoten lesen
// ihre Dateien aus <ordner>/samples (S10, D13).
CypherBk* lade_bk(const std::string& ordner, const char* name, char* fehler, size_t n) {
  std::ifstream f(ordner + "/" + name + ".json");
  if (!f) {
    std::snprintf(fehler, n, "Datei fehlt");
    return nullptr;
  }
  std::stringstream text;
  text << f.rdbuf();
  const std::string wurzel = ordner + "/samples";
  return cypher_bk_neu_wurzel(text.str().c_str(), 48000.0, wurzel.c_str(), fehler, n);
}

int32_t be32(const char* p) {
  uint32_t x;
  std::memcpy(&x, p, 4);
  return static_cast<int32_t>(ntohl(x));
}

}  // namespace

bool Netz::erz_paket(const v::Adresse* a, const osc::Nachricht& m) {
  if (graph_paket(a, m)) return true;  // S16: /k/graph/frage
  if (a->pfad == v::erz_fenster.pfad || a->pfad == v::erz_ev.pfad || a->pfad == v::erz_cc.pfad) {  // §4.8: nur im Bundle
    protokollfehler(m.adresse, "protokoll", 0);
    return true;
  }
  if (a->pfad == v::erz_pad.pfad) {  // Rack W2-C §4.8 /erz/pad ,iif: one pad hit, no bundle member, no receipt; a protocol error when a field is out of range
    namespace f = v::feld::erz_pad;
    const int32_t strom = m.werte[f::strom].i, note = m.werte[f::note].i;
    const float vel = m.werte[f::velocity].f;
    // NaN fails the velocity comparison
    if (strom < 1 || strom > ERZ_STROEME || note < 0 || note > v::bereich::erz_pad::note_max || !(vel >= 0.0f && vel <= 1.0f)) {
      protokollfehler(m.adresse, "protokoll", 0);
      return true;
    }
    Befehl b{};
    b.art = Befehl::ERZ_PAD;
    b.nr = strom;
    b.politik = note;
    b.wert = vel;
    einreihen(b, false);
    return true;
  }
  if (a->pfad == v::k_kanal_graph.pfad) {  // Baukasten S3c: /k/kanal/graph ,hsss
    namespace f = v::feld::k_kanal_graph;
    Befehl b{};
    b.art = Befehl::KANAL_GRAPH;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    kopiere(b.pfad, m.werte[f::kanal].s, sizeof b.pfad);
    const char* name = m.werte[f::name].s;
    bool kanal_ok = false;
    for (const auto& k : v::werte::graph_kanal) kanal_ok = kanal_ok || k == m.werte[f::kanal].s;
    if (!quelle_ok(b.quelle) || !kanal_ok || (name[0] && !kit_name_ok(name))) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return true;
    }
    CypherBk* g = nullptr;  // leerer Name: entfernen (D10)
    uint32_t latenz = 0;
    if (name[0]) {
      char fehler[256] = {};
      g = lade_bk(bk_ordner_, name, fehler, sizeof fehler);
      const char* grund = nullptr;
      if (!g) {
        grund = "pruefung";
      } else if (!cypher_bk_hat_eingang(g)) {  // D5: ein Instrument als Insert ersetzte das Deck durch einen Synth
        grund = "kein_eingang";
        std::snprintf(fehler, sizeof fehler, "kein eingang");
      } else {
        // D6, relaxed 2026-12-05: still no latency account across the channels, but a strip or send insert takes a small fixed
        // latency; master stays at 0 so the sum stays sample exact. Effect chains: the latencies of the slots of one chain add up.
        latenz = cypher_bk_latenz(g);
        int strip = -1, slot = 0;
        const uint32_t andere = chain_slot_of(b.pfad, strip, slot) ? graph_kette_latenz(strip, slot) : 0;
        const uint32_t erlaubt = strip == CHAIN_MASTER ? 0u : LATENZ_KANAL_INSERT_MAX;
        if (latenz + andere > erlaubt) {
          grund = "latenz";
          std::snprintf(fehler, sizeof fehler, "latency %u samples, %u with the other slots of the chain (allowed: %u)", latenz, latenz + andere, erlaubt);
        }
      }
      if (grund) {
        std::fprintf(stderr, "/k/kanal/graph: %s: %s\n", name, fehler);
        cypher_bk_frei(g);  // null erlaubt
        quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, grund);
        return true;
      }
      std::fprintf(stderr, "Kanal-Graph: %s <- %s\n", b.pfad, name);  // Positivprobe für den Kostenlauf (Task 6)
    }
    b.zeiger = g;
    if (!einreihen(b)) cypher_bk_frei(g);  // nicht angenommen: wir besitzen ihn noch
    else graph_vormerken(b.id, b.quelle, b.pfad, name, 0, latenz);  // S16: the mirror follows the callback's quittung
    return true;
  }
  if (a->pfad != v::erz_strom.pfad) return false;
  namespace f = v::feld::erz_strom;
  Befehl b{};
  b.art = Befehl::ERZ_STROM;
  b.id = m.werte[f::id].h;
  kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
  b.nr = m.werte[f::strom].i;
  b.pfad[0] = '\0';  // container core K1: a stream carries no channel
  std::string ziel_eff(m.werte[f::ziel].s);  // S12: `bk:` (empty name) is rewritten to the stored target below
  const bool bk_leer = ziel_eff == "bk:";
  [[maybe_unused]] bool wiederholt = false;
  if (bk_leer && quelle_ok(b.quelle) && b.nr >= 1 && b.nr <= ERZ_STROEME && !erz_vorher_ziel_[b.nr - 1].empty()) {
    ziel_eff = erz_vorher_ziel_[b.nr - 1];  // replay through the normal kit/midi path with the incoming id and quelle
    wiederholt = true;
  }
  const char* ziel = ziel_eff.c_str();
  // remember an accepted kit/midi target (not a graph) for `bk:` (S12); called only after the command is in the ring
  auto merke = [&]() {
    erz_vorher_ziel_[b.nr - 1] = ziel_eff;
  };
  // The alias streams of pult.json are free (F9 D-U5). The production stream (the former erz/4) belongs to the production, 8 was the
  // cue-only listen input, 11..16 have no consumer yet. The check replaces the former channel range.
  const bool kanal_ok = is_alias_stream(b.nr);
  const std::string strom_slot = "strom/" + std::to_string(b.nr);  // mirror slot of /e/graph
  if (is_stream(b.nr) && PULT_STREAM_KIND[b.nr - 1] == PultStreamKind::production) {  // D1 K1 (Spec 2.3): stream 4 (the former erz/4) belongs to the production
    quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "reserviert");
    return true;
  }
  if (std::strncmp(ziel, "bk:", 3) == 0) {  // Baukasten S3a: bk:<name>, Graph <bk_ordner>/<name>.json, hier übersetzt
    const char* name = ziel + 3;
    if (!quelle_ok(b.quelle) || b.nr < 1 || b.nr > ERZ_STROEME || !kanal_ok || !kit_name_ok(name)) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return true;
    }
    char fehler[256] = {};
    CypherBk* g = lade_bk(bk_ordner_, name, fehler, sizeof fehler);
    if (!g) {
      std::fprintf(stderr, "/erz/strom: bk:%s: %s\n", name, fehler);
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "pruefung");
      return true;
    }
    b.form = -1;
    b.politik = 1;
    b.zeiger = g;
    if (!einreihen(b)) {
      cypher_bk_frei(g);  // nicht angenommen: wir besitzen ihn noch
    } else {
      graph_vormerken(b.id, b.quelle, strom_slot.c_str(), name, b.nr);  // S16
    }
    return true;
  }
  if (std::strncmp(ziel, "midi:", 5) == 0) {  // Studio S5: midi:<port 1..4>:<kanal 1..16>, kein Kit
    int port = 0, mk = 0;
    char rest = 0;
    const bool form_ok = std::sscanf(ziel + 5, "%d:%d%c", &port, &mk, &rest) == 2 && port >= 1 &&
                         port <= ERZ_MIDI_PORTS && mk >= 1 && mk <= 16;
    // a device port (the cable to an external instrument) takes no stream: its notes would miss the lead of the device and its release for the agent
    const bool device_port = std::find(std::begin(PULT_DEVICE_PORT), std::end(PULT_DEVICE_PORT), port) != std::end(PULT_DEVICE_PORT);
    if (!quelle_ok(b.quelle) || b.nr < 1 || b.nr > ERZ_STROEME || !kanal_ok || !form_ok || device_port) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return true;
    }
    b.form = port;
    b.politik = mk;
    b.zeiger = nullptr;
    if (einreihen(b)) {
      merke();
      graph_vormerken(b.id, b.quelle, strom_slot.c_str(), "", b.nr);  // S16: this stream carries no graph
    }
    return true;
  }
  // kit:<a> oder kit:<a>+<b> (MVP 2 Scheibe 3, E2: ein Muster spielt battery und die Mitschnitte zusammen)
  std::string kit_a, kit_b;
  bool kit = std::strncmp(ziel, "kit:", 4) == 0;
  if (kit) {
    const std::string rest(ziel + 4);
    const size_t plus = rest.find('+');
    kit_a = rest.substr(0, plus);
    if (plus != std::string::npos) kit_b = rest.substr(plus + 1);
    kit = kit_name_ok(kit_a.c_str()) && (plus == std::string::npos || kit_name_ok(kit_b.c_str()));
  }
  if (!quelle_ok(b.quelle) || b.nr < 1 || b.nr > ERZ_STROEME || !kanal_ok || !kit) {
    if (std::strncmp(ziel, "pad:", 4) == 0)
      std::fprintf(stderr, "/erz/strom: Ziel %s ist noch nicht gebaut (Scheibe 54); gebaut ist kit:<name>\n", ziel);
    quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
    return true;
  }
  std::string fehler;
  // Rack W1-A: the sound data come through the net thread's f32 cache (an unchanged kit is a JSON parse, not a disk read) and are shared with the kit it replaces
  std::unique_ptr<Kit> geladen = kit_b.empty() ? lade_kit_strom(kit_ordner_ + "/" + kit_a, &fehler, &kit_cache_)
                                               : lade_kits_strom(kit_ordner_ + "/" + kit_a, kit_ordner_ + "/" + kit_b, &fehler, &kit_cache_);
  if (!geladen) {
    std::fprintf(stderr, "/erz/strom: %s\n", fehler.c_str());
    quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "pruefung");
    return true;
  }
  b.zeiger = geladen.get();
  if (einreihen(b)) {
    geladen.release();  // der Kern besitzt es jetzt; zurück kommt es als ERZ_ALT
    merke();
    graph_vormerken(b.id, b.quelle, strom_slot.c_str(), "", b.nr);  // S16: this stream carries no graph
  }
  return true;
}

// Feste Typen gleich; bei /erz/ev danach 0 bis n Wiederholungen des Schwanzes (§4.8, Scheibe 3).
static bool typen_passen(const char* t, const v::Adresse& a, bool mit_schwanz) {
  const std::string_view fest = a.typen.substr(1);
  if (std::strncmp(t, fest.data(), fest.size()) != 0) return false;
  const char* rest = t + fest.size();
  if (!mit_schwanz) return *rest == '\0';
  const std::string_view sw = v::schwanz::erz_ev;
  while (*rest) {
    if (std::strncmp(rest, sw.data(), sw.size()) != 0) return false;
    rest += sw.size();
  }
  return true;
}

void Netz::erz_bundle(const char* p, size_t n) {
  // "#bundle\0", Zeitmarke (8 Bytes), dann Elemente: Länge (int32, Netzreihenfolge) und eine Nachricht (OSC 1.0)
  if (n < 16 || n % 4 != 0) {
    protokollfehler("#bundle", "protokoll", 0);
    return;
  }
  auto fe = std::make_unique<ErzFenster>();
  size_t o = 16;
  int i = 0;
  while (o < n) {
    if (o + 4 > n) { protokollfehler("#bundle", "protokoll", 0); return; }
    const int32_t len = be32(p + o);
    o += 4;
    if (len <= 0 || len % 4 != 0 || o + (size_t)len > n) { protokollfehler("#bundle", "protokoll", 0); return; }
    osc::Nachricht m;
    if (!osc::lesen(p + o, (size_t)len, m)) { protokollfehler("#bundle", "falsche_typen", 0); return; }
    o += (size_t)len;
    const v::Adresse* a = v::finde(m.adresse);
    const bool ist_fenster = i == 0 && a && a->pfad == v::erz_fenster.pfad;
    const bool ist_ev = i > 0 && a && a->pfad == v::erz_ev.pfad;
    const bool ist_cc = i > 0 && a && a->pfad == v::erz_cc.pfad;  // Rollslip Task 9: a CC of the window, in any order next to the events
    if (!ist_fenster && !ist_ev && !ist_cc) { protokollfehler(m.adresse, "unbekannte_adresse", 0); return; }
    if (!typen_passen(m.typen, *a, ist_ev)) { protokollfehler(m.adresse, "falsche_typen", 0); return; }
    if (ist_fenster) {
      namespace f = v::feld::erz_fenster;
      fe->strom = m.werte[f::strom].i;
      fe->sendung = m.werte[f::sendung].i;
      fe->ab_beat = m.werte[f::ab_beat].d;
      fe->bis_beat = m.werte[f::bis_beat].d;
      fe->kappe = m.werte[f::kappe].i != 0 ? 1 : 0;   // Bug t_bffc3708: war reserve (immer 0); ein alter Erzeuger schickt weiter 0
      if (fe->strom < 1 || fe->strom > ERZ_STROEME || m.werte[f::modus].i != 66 || !std::isfinite(fe->ab_beat) ||
          !std::isfinite(fe->bis_beat) || !(fe->ab_beat < fe->bis_beat)) {
        protokollfehler(m.adresse, "protokoll", 0);
        return;
      }
    } else if (ist_cc) {
      namespace f = v::feld::erz_cc;
      if (fe->n_cc >= ERZ_FENSTER_CC) { protokollfehler(m.adresse, "protokoll", 0); return; }
      ErzCc& c = fe->cc[fe->n_cc];
      c.beat = m.werte[f::beat].d;
      c.cc = (uint8_t)std::clamp(m.werte[f::cc].i, 0, 127);   // the range is checked below; the clamp only keeps the narrowing defined
      c.wert = m.werte[f::wert].f;
      // NaN fails every comparison below: cc outside 0..127, wert outside 0..1 or not finite, a beat outside the window, another stream
      const bool ok = m.werte[f::cc].i >= 0 && m.werte[f::cc].i <= 127 && c.wert >= 0.0f && c.wert <= 1.0f && m.werte[f::strom].i == fe->strom &&
                      c.beat >= fe->ab_beat && c.beat < fe->bis_beat;
      if (!ok) { protokollfehler(m.adresse, "protokoll", 0); return; }
      ++fe->n_cc;
    } else {
      namespace f = v::feld::erz_ev;
      if (fe->n >= ERZ_FENSTER_EV) { protokollfehler(m.adresse, "protokoll", 0); return; }
      ErzEv& e = fe->ev[fe->n];
      e.beat = m.werte[f::beat].d;
      e.note = m.werte[f::note].i;
      e.muster = m.werte[f::muster].i;
      e.velocity = m.werte[f::velocity].f;
      e.dauer = m.werte[f::dauer_beats].d;
      e.begin = 0.0f;
      e.end = 1.0f;
      e.speed = 1.0f;
      e.halbton = 0.0f;
      e.cut = -1;
      e.halten = -1;
      e.attack = e.release = -1.0f;
      e.laenge_beats = 0.0f;
      e.n_ctl = 0;
      e.kp = KitKlangParam{};   // Rack W2-C: tail codes 80..107, reset per event like the fields above
      e.variante = false;
      e.pad = false;
      bool param_ok = true;
      for (int k = (int)v::erz_ev.felder; k + 1 < m.anzahl; k += 2) {  // Scheibe 3: Schwanz (nr, wert), §4.8
        const float w = m.werte[k + 1].f;
        // NaN nur bei einem bekannten Parameter ist ein Formfehler; ±Inf klemmt die Wiedergabe auf [0, 1]; eine
        // unbekannte nr wird samt Wert überlesen (Abschluss-Review Scheibe 3 Fund 7).
        switch (m.werte[k].i) {
          case (int32_t)v::werte::ErzParameter::begin: e.begin = w; param_ok = param_ok && !std::isnan(w); break;
          case (int32_t)v::werte::ErzParameter::end: e.end = w; param_ok = param_ok && !std::isnan(w); break;
          // 8E-4d: kit parameters (codes 2 to 8). NaN is a format error like above; ±Inf is clamped to the range of the field.
          case (int32_t)v::werte::ErzParameter::speed: e.speed = std::clamp(w, -1000.0f, 1000.0f); param_ok = param_ok && !std::isnan(w); break;
          case (int32_t)v::werte::ErzParameter::halbton: e.halbton = std::clamp(w, -96.0f, 96.0f); param_ok = param_ok && !std::isnan(w); break;
          case (int32_t)v::werte::ErzParameter::cut: e.cut = (int16_t)std::lround(std::clamp(w, 0.0f, 255.0f)); param_ok = param_ok && !std::isnan(w); break;
          case (int32_t)v::werte::ErzParameter::attack: e.attack = std::clamp(w, 0.0f, 2.0f); param_ok = param_ok && !std::isnan(w); break;
          case (int32_t)v::werte::ErzParameter::release: e.release = std::clamp(w, 0.0f, 10.0f); param_ok = param_ok && !std::isnan(w); break;
          case (int32_t)v::werte::ErzParameter::halten: e.halten = (int8_t)(w != 0.0f ? 1 : 0); param_ok = param_ok && !std::isnan(w); break;
          case (int32_t)v::werte::ErzParameter::laenge_beats: e.laenge_beats = std::clamp(w, 0.0f, 10000.0f); param_ok = param_ok && !std::isnan(w); break;
          default: {
            // Instrument controls: 16..79 knob 1..64, 128..255 CC 0..127; value clamped to 0..1, NaN a format error; a fifth is ignored.
            const int32_t code = m.werte[k].i;
            if (code >= KIT_CODE_ERSTER && code < KIT_CODE_ERSTER + KP_ANZAHL) {   // Rack W2-C: the sound path parameters, clamped to their limits (+-Inf lands on one)
              param_ok = param_ok && !std::isnan(w);
              if (!std::isnan(w)) kit_param_setze(e.kp, code - KIT_CODE_ERSTER, w);
              break;
            }
            if (code == KIT_CODE_VARIANTE) {   // the pattern named the variant itself
              param_ok = param_ok && !std::isnan(w);
              e.variante = w != 0.0f;
              break;
            }
            const int32_t kn = (int32_t)v::werte::ErzParameter::regler, cc = (int32_t)v::werte::ErzParameter::cc;
            const bool ist_kn = code >= kn && code < kn + 64, ist_cc = code >= cc && code < cc + 128;
            if (!ist_kn && !ist_cc) break;
            param_ok = param_ok && !std::isnan(w);
            if (e.n_ctl < ERZ_CTL_MAX) {
              ErzCtl& c = e.ctl[e.n_ctl++];
              c.art = ist_kn ? ERZ_CTL_REGLER : ERZ_CTL_CC;
              c.nr = (uint8_t)(ist_kn ? code - kn + 1 : code - cc);
              c.wert = std::isnan(w) ? 0.0f : std::clamp(w, 0.0f, 1.0f);
            }
            break;
          }
          // an unknown code is skipped with its value (a newer generator stays playable)
        }
      }
      const bool ok = param_ok && std::isfinite(e.dauer) && e.dauer >= 0.0 && m.werte[f::strom].i == fe->strom && e.note >= 0 && e.note <= v::bereich::erz_ev::note_max && e.velocity >= 0.0f &&
                      e.velocity <= 1.0f && e.beat >= fe->ab_beat && e.beat < fe->bis_beat &&
                      (fe->n == 0 || e.beat >= fe->ev[fe->n - 1].beat);
      if (!ok) { protokollfehler(m.adresse, "protokoll", 0); return; }
      ++fe->n;
    }
    ++i;
  }
  if (i == 0) {
    protokollfehler("#bundle", "protokoll", 0);
    return;
  }
  Befehl b{};
  b.art = Befehl::ERZ_FENSTER;
  kopiere(b.quelle, "erzeuger", sizeof b.quelle);
  b.nr = fe->strom;
  b.zeiger = fe.get();
  if (einreihen(b)) fe.release();  // zurück kommt es mit ERZ_QUITTUNG
}

bool Netz::erz_ereignis(const Ereignis& e) {
  if (e.art == Ereignis::ERZ_BK_ALT) {  // Baukasten S3a: der Erzeuger hat den Graphen ausklingen lassen
    cypher_bk_frei(static_cast<CypherBk*>(const_cast<void*>(e.zeiger)));
    return true;
  }
  if (e.art == Ereignis::ERZ_ALT) {
    delete static_cast<const Kit*>(e.zeiger);
    return true;
  }
  if (e.art != Ereignis::ERZ_QUITTUNG) return false;
  osc::Schreiber s(v::erz_quittung);
  s.i(e.deck).i(e.fassung);
  for (int k = 0; k < 5; ++k) s.i(e.erz_zahl[k]);
  an_alle(s);
  delete static_cast<const ErzFenster*>(e.zeiger);
  return true;
}

}  // namespace cdj

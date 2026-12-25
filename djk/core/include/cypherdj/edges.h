// Kanten-Abgleich (Audit F05, Paket 2 Slice 1): reine Logik ohne JACK. Soll-Liste von (quelle, ziel)-Portnamen gegen
// die Ist-Abfrage (existiert / verbunden); geliefert werden die fehlenden Kanten, deren beide Ports existieren.
// Fehlt ein Port, wartet die Kante (Senke noch nicht wieder da): sie erscheint erst, wenn beide da sind.
#pragma once

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <map>
#include <set>
#include <string>
#include <vector>

namespace cdj {

struct Kante {
  std::string quelle, ziel;
  bool operator==(const Kante& o) const { return quelle == o.quelle && ziel == o.ziel; }
};

struct KantenIst {
  bool (*existiert)(void* ctx, const char* port);
  bool (*verbunden)(void* ctx, const char* quelle, const char* ziel);
  void* ctx;
};

std::vector<Kante> fehlende_kanten(const std::vector<Kante>& soll, const KantenIst& ist);

// Slice 2 (F03): Kanten-Datei von djk-start, je Zeile QUELLE<TAB>ZIEL. Zeilen ohne TAB, leere Zeilen und Zeilen mit leerer
// Hälfte werden verworfen.
std::vector<Kante> lies_kanten(const std::string& text);
// B9: from the file only `<kern>midi_aus_N -> *` and `* -> <kern>rueck_erz_N_{L,R}` (kern_praefix = client name plus ":").
// The core's master and cue outputs can never be wired by the file (bolt); edges whose other end is not a core port are dropped.
// D1 K1 (Spec 2.3): edges onto `<kern>rueck_erz_4_*` are dropped (erz/4 belongs to the production); their count goes to *reserviert.
// D1 K2b (Spec 2.4): plus the host slots of the arrangement, `<kern>arr_midi_S -> *` and `* -> <kern>arr_rueck_S_{L,R}`.
// Plan 1.11 T3/T4: plus the effect hosts, `<kern>arr_ins_H_{L,R} -> *` (audio send, an output) and `* -> <kern>arr_insret_H_{L,R}`, H = 1..ARR_INS_HOST (8).
// Strand 2 task 3.3: plus the sidechain key of a host, `<kern>arr_inskey_H_{L,R} -> *` (an output, the plugin's third and fourth input).
// These three families only connect to foreign clients: a port of any core instance (cypherdj-kern, cypherdj-kern-<i>) as the far end is dropped.
std::vector<Kante> filtere_kanten(const std::vector<Kante>& kanten, const std::string& kern_praefix,
                                  size_t* reserviert = nullptr);

// I08: Eingangs-Kanten-Datei <shm>/eingaenge-kanten (vom Seiten-Server atomar geschrieben). Zeile QUELLE<TAB>PORT, PORT = ein_<k>_L|R (k 1..4)
// oder midi_ein_1, OHNE Kern-Präfix; der Kern setzt sein Präfix davor. Quellen mit Kern-Präfix fallen weg (Kern nie mit sich selbst), ebenso die Ports jedes
// Kern-Clients, auch einer anderen Instanz (cypherdj-kern, cypherdj-kern-<i>; instance.h cdj_name): sonst liefe eine Kern-zu-Kern-Schleife über die Instanzen.
// External instruments (spec 2026-12-23 I5): the other way round, `midi_aus_<p>` TAB DESTINATION for a device port p of pult.json wires the core's output to a MIDI
// destination; no other output of the core, and never a core port as destination.
std::vector<Kante> lies_eingangs_kanten(const std::string& text, const std::string& kern_praefix);

// I08 Review-Nachzug (MAJOR 2): Kanten, die in `alt` standen und im Soll nicht mehr vorkommen (andere Quelle gewählt, Zuordnung gelöscht,
// Datei weg). Der Kern trennt nur diese, nie eine Kante, die er nicht selbst aus der Eingangs-Datei verbunden hatte.
std::vector<Kante> wegfallende_kanten(const std::vector<Kante>& alt, const std::vector<Kante>& soll);

// MINOR-5: Obergrenzen der Kanten-Datei; Duplikate (Quelle und Ziel gleich) entfallen, der Überschuss wird verworfen und
// gezählt (verworfen darf nullptr sein). Fix B2: *ueber (may be nullptr) counts only the edges dropped for the limit, so the caller can name them in
// their own stderr line. KANTEN_MAX 64 -> 128: the worst case with one edge per port is 72 at 8 hosts with key (static_assert in edges.cpp).
constexpr size_t KANTEN_DATEI_MAX = 64 * 1024;
constexpr size_t KANTEN_MAX = 128;
std::vector<Kante> entdoppeln_begrenzen(const std::vector<Kante>& kanten, size_t max, size_t* verworfen, size_t* ueber = nullptr);

// MINOR-2/6: Buchführung der Journal-Zeilen je Kante. "Verlust" wird einmal je Verlust gemeldet, ein Scheitern höchstens alle
// 10 s; ist die Kante verbunden (auch von jemand anderem geheilt), beginnt beides von vorn.
class VerlustBuch {
 public:
  bool verlust_melden(const Kante& k) { return offen_.insert(schluessel(k)).second; }
  bool scheitern_melden(const Kante& k, int64_t jetzt_ns);
  void verbunden(const Kante& k);
  void geheilte_abgleichen(const std::vector<Kante>& soll, const KantenIst& ist);

 private:
  static std::string schluessel(const Kante& k) { return k.quelle + ">" + k.ziel; }
  std::set<std::string> offen_;
  std::map<std::string, int64_t> fehl_;
};

// Plan 1.11 T5 (D7): the edge check of the effect hosts, the core's own source of host health. Bit h - 1 of the result is set when host h (1..8) is wired completely and the wiring holds right now:
// the edge list has at least one edge on each of the four ports arr_ins_<h>_L/R (send) and arr_insret_<h>_L/R (return) of this instance (kern_praefix = client name plus ":"), and every edge that
// touches one of them has both its ports in JACK and is connected. Strand 2 task 3.3: the key arr_inskey_<h>_L/R is optional (a plugin with two inputs has none); when the list has a key edge
// of host h it must have one on both sides and each must hold the same way, or the host is not healthy (a lost key would silence a ducking compressor or close a keyed gate). A host client that vanished, a port that is gone, an edge that cannot be held and a half wired host all clear the bit; a host
// without edges has none. Pure logic (ist answers the questions), run by main.cpp every 500 ms after the connect pass, so a vanished host is seen within one supervision period.
uint32_t host_kanten_gesund(const std::vector<Kante>& soll, const std::string& kern_praefix, const KantenIst& ist);

// Übergänge der Zielports (Fixup m2): je Ziel einmal "weg" beim Übergang da -> fehlt, einmal "wieder" beim Rückweg.
// Ein Ziel gilt anfangs als da (der Start hat es verbunden); wer von Anfang an fehlt, meldet "weg" beim ersten Blick.
struct ZielEreignis {
  std::string ziel;
  bool wieder;  // false = verschwunden, true = wieder da
};
class ZielUebergaenge {
 public:
  std::vector<ZielEreignis> pruefe(const std::vector<Kante>& soll, const KantenIst& ist);

 private:
  std::map<std::string, bool> da_;
};

// Karenz des Selbst-Wächters (Paket 2 Slice 1, B1 und Fixups m1/M1): *ab ist WaechterSeite::scharf_ab (mono_ns).
struct KarenzMarke {
  int64_t alt, gesetzt;
};
// Vor einem eigenen jack_connect: Karenz bis `bis`; die Marke merkt den Wert davor.
inline KarenzMarke karenz_beginnen(int64_t* ab, int64_t bis) {
  return {__atomic_exchange_n(ab, bis, __ATOMIC_ACQ_REL), bis};
}
// Scheitert der Connect: Wert vor der Karenz zurück, aber nur, wenn niemand inzwischen eine neuere gesetzt hat.
// Sonst verlängerte jeder gescheiterte Versuch alle 500 ms die Karenz und der Wächter tötete nie mehr.
inline void karenz_zuruecknehmen(int64_t* ab, KarenzMarke m) {
  int64_t erwartet = m.gesetzt;
  __atomic_compare_exchange_n(ab, &erwartet, m.alt, false, __ATOMIC_ACQ_REL, __ATOMIC_ACQUIRE);
}
// Aus dem JACK-Benachrichtigungsfaden (kein RT, aber kein I/O): Karenz nur verlängern, nie verkürzen, und nur nach dem
// ersten Setzen durch main (0 = Ausgänge noch nicht verbunden).
// Rückgabe: true nur, wenn wirklich verlängert wurde (MINOR-3).
inline bool karenz_verlaengern(int64_t* ab, int64_t bis) {
  int64_t alt = __atomic_load_n(ab, __ATOMIC_ACQUIRE);
  while (alt > 0 && alt < bis) {
    if (__atomic_compare_exchange_n(ab, &alt, bis, false, __ATOMIC_ACQ_REL, __ATOMIC_ACQUIRE)) return true;
  }
  return false;
}

// Slice 3 (F06): All-Off nach Neuverbindung eines MIDI-Ausgangs. Je Kanal 0..15 {0xB0|ch, 123, 0} (All Notes Off) und
// {0xB0|ch, 120, 0} (All Sound Off): 32 Ereignisse. Zu kleiner Puffer (max < 32): 0 und nichts geschrieben.
constexpr int ALLE_AUS_N = 32;
int alle_aus_ereignisse(uint8_t out[][3], int max);

// Plan der All-Offs eines Ports (Slice 3, B10, Review Q1/Q2). setze() kommt aus dem Hauptfaden (Neuverbindung: 150 ms und
// 500 ms später), zyklus() nur aus dem JACK-Callback (keine Allokation, keine Sperre). Je Aufruf wird höchstens ein Slot
// bedient, und zwar der früheste fällige: sind beide im selben Zyklus fällig, folgen zwei All-Offs in zwei Zyklen (Q2).
// schreibe(i) schreibt das i-te der 32 Ereignisse und liefert true, wenn es im Puffer Platz fand; bei false geht es im
// nächsten Zyklus beim selben Ereignis weiter.
class AllAusPlan {
 public:
  static constexpr int64_t VERZUG1_NS = 150'000'000LL, VERZUG2_NS = 500'000'000LL;
  void setze(int64_t jetzt_ns) {
    f_[0].store(jetzt_ns + VERZUG1_NS, std::memory_order_release);
    f_[1].store(jetzt_ns + VERZUG2_NS, std::memory_order_release);
  }
  void sofort(int64_t jetzt_ns) { f_[0].store(jetzt_ns, std::memory_order_release); }   // due at once: the orderly end of the core
  enum Ergebnis { NICHTS = 0, GESENDET = 1, PUFFER_VOLL = -1 };
  template <class Schreibe>
  Ergebnis zyklus(int64_t jetzt_ns, Schreibe&& schreibe) {
    if (slot_ < 0) {
      int64_t frueh = 0;
      for (int s = 0; s < 2; ++s) {
        const int64_t f = f_[s].load(std::memory_order_acquire);
        if (f != 0 && jetzt_ns >= f && (frueh == 0 || f < frueh)) { frueh = f; slot_ = s; }
      }
      if (slot_ < 0) return NICHTS;
    }
    while (pos_ < ALLE_AUS_N) {
      if (!schreibe(pos_)) return PUFFER_VOLL;
      ++pos_;
    }
    // nur löschen, was nicht inzwischen neu gesetzt wurde (neue Werte liegen in der Zukunft, also > jetzt)
    int64_t erw = f_[slot_].load(std::memory_order_acquire);
    if (erw != 0 && jetzt_ns >= erw) f_[slot_].compare_exchange_strong(erw, 0, std::memory_order_acq_rel);
    slot_ = -1;
    pos_ = 0;
    return GESENDET;
  }

 private:
  std::atomic<int64_t> f_[2] = {};
  int slot_ = -1, pos_ = 0;  // nur im Callback
};

}  // namespace cdj

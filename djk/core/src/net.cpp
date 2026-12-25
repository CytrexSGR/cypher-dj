#include "cypherdj/net.h"
#include "cypherdj/net_help.h"
#include "cypherdj/hand_in.h"
#include "hand/led.h"
#include "hand/mapping.h"

#include <arpa/inet.h>
#include <netinet/in.h>
#include <poll.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

#include <cctype>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <thread>

#include "cypherdj/rendition.h"
#include "cypherdj/member_number.h"
#include "cypherdj/mixer.h"
#include "cypherdj/pult_table.h"

namespace cdj {

namespace v = cypherdj::osc;  // der Vertrag als Code (djk/contract/osc_addresses.h)

using netz_hilfe::kopiere;
using netz_hilfe::quelle_ok;

namespace {
// the instrument streams of pult.json (0 = no target is checked by the caller); the same rule as the kern backstop in core_commands25.cpp
constexpr bool instrument_stream(int n) noexcept {
  for (int i = 0; i < PULT_INSTRUMENT_STREAMS_N; ++i)
    if (PULT_INSTRUMENT_STREAMS[i] == n) return true;
  return false;
}
}  // namespace

// Ohr T12, §4.5: inhalt bindet den Hörschein an das, was klingt: "<material_id 16 Hex>/<bpm_milli>_r<fassung>"
// (z. B. "3fa1c09b2e7d4410/128000_r1"). Netz-Faden, nicht Echtzeit: unlesbar -> false, Befehl wird verworfen.
static bool inhalt_zerlegen(const char* inhalt, char* material_id, size_t material_id_n, int32_t& bpm_milli,
                             int32_t& fassung, int32_t& schuss_nr) {
  const char* trenner = std::strchr(inhalt, '/');
  if (!trenner) return false;
  const size_t mat_n = (size_t)(trenner - inhalt);
  if (mat_n != 16 || mat_n >= material_id_n) return false;
  std::memcpy(material_id, inhalt, mat_n);
  material_id[mat_n] = '\0';
  if (!material_id_gueltig(material_id)) return false;
  const char* rest = trenner + 1;  // "128000_r1"
  const char* r = std::strchr(rest, '_');
  if (!r || r[1] != 'r') return false;
  const size_t bpm_n = (size_t)(r - rest);
  if (bpm_n == 0 || bpm_n > 9) return false;
  char bpm_text[10];
  for (size_t i = 0; i < bpm_n; ++i) {
    if (!std::isdigit((unsigned char)rest[i])) return false;
    bpm_text[i] = rest[i];
  }
  bpm_text[bpm_n] = '\0';
  char fassung_puffer[16];   // rollslip task 16: an optional "/s<n>" names a pad shot of that version (n >= 1), 0 = no shot
  const char* fassung_text = r + 2;
  const char* schuss = std::strchr(fassung_text, '/');
  schuss_nr = 0;
  if (schuss) {
    const size_t fn = (size_t)(schuss - fassung_text);
    if (fn == 0 || fn >= sizeof fassung_puffer || schuss[1] != 's' || !schuss[2] || std::strlen(schuss + 2) > 6) return false;
    for (const char* p = schuss + 2; *p; ++p) {
      if (!std::isdigit((unsigned char)*p)) return false;
      schuss_nr = schuss_nr * 10 + (*p - '0');
    }
    if (schuss_nr < 1) return false;
    std::memcpy(fassung_puffer, fassung_text, fn);
    fassung_puffer[fn] = '\0';
    fassung_text = fassung_puffer;
  }
  if (!fassung_text[0]) return false;
  for (const char* p = fassung_text; *p; ++p)
    if (!std::isdigit((unsigned char)*p)) return false;
  char* ende = nullptr;
  const long bpm_val = std::strtol(bpm_text, &ende, 10);
  if (ende == bpm_text || *ende != '\0') return false;
  ende = nullptr;
  const long fassung_val = std::strtol(fassung_text, &ende, 10);
  if (ende == fassung_text || *ende != '\0' || fassung_val < 1) return false;
  bpm_milli = (int32_t)bpm_val;
  fassung = (int32_t)fassung_val;
  return true;
}

// S19: mapping slot of a device name in /k/mapping. "lernen" = 1 (learn table of midi_ein_1), "lernen-2".."lernen-8" = 2..8
// (midi_ein_2..8; the range is MIDI_EIN_PORTS), every other name (also lernen-1, lernen-9, lernen-02) = 0, the base mapping on hand_in.
// A resolved copy written by the page server (strudel streams erz/<n> resolved onto spur/<slot>, pult_map.ts) carries the suffix
// ".aufgeloest" after the table name ("lernen.aufgeloest", "lernen-3.aufgeloest") and keeps the slot of its table.
static int lern_slot(const char* g) {
  static const char AUFGELOEST[] = ".aufgeloest";
  char name[32];
  const size_t l = std::strlen(g), sl = sizeof AUFGELOEST - 1;
  if (l > sl && l - sl < sizeof name && std::strcmp(g + l - sl, AUFGELOEST) == 0) {
    std::memcpy(name, g, l - sl);
    name[l - sl] = '\0';
    g = name;
  }
  if (std::strcmp(g, "lernen") == 0) return 1;
  if (std::strncmp(g, "lernen-", 7) == 0) {   // lernen-<k>, k = 2..PULT_MIDI_IN_PORTS (slot 1 has no number)
    const char* nach = nullptr;
    const int k = read_member_number(g + 7, PULT_MIDI_IN_PORTS, &nach);
    if (k >= 2 && *nach == '\0') return k;
  }
  return 0;
}

static int64_t jetzt_mono_ns() {
  timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return (int64_t)ts.tv_sec * 1000000000LL + ts.tv_nsec;
}

Netz::Netz(int udp_port, bool pruefmodus, Befehlsring* befehle, Ereignisring* ereignisse, int64_t frist_ns)
    : pruefmodus_(pruefmodus), frist_ns_(frist_ns), befehle_(befehle), ereignisse_(ereignisse),
      tabelle_(std::make_unique<cypherdj::stellwerk::ReglerTabelle>()) {
  int s = socket(AF_INET, SOCK_DGRAM, 0);
  if (s < 0) return;
  sockaddr_in a{};
  a.sin_family = AF_INET;
  a.sin_port = htons((uint16_t)udp_port);
  a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);  // nur Loopback (§2)
  if (bind(s, (sockaddr*)&a, sizeof a) != 0) { std::perror("bind"); close(s); return; }
  socklen_t l = sizeof a;
  getsockname(s, (sockaddr*)&a, &l);
  port_ = ntohs(a.sin_port);
  sock_ = s;
}

Netz::~Netz() { if (sock_ >= 0) close(sock_); }

void Netz::an_port(int port, const osc::Schreiber& s) {
  if (sock_ < 0 || !s.ok()) return;
  sockaddr_in a{};
  a.sin_family = AF_INET;
  a.sin_port = htons((uint16_t)port);
  a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  sendto(sock_, s.daten(), s.groesse(), 0, (sockaddr*)&a, sizeof a);
}

void Netz::an_alle(const osc::Schreiber& s) {
  for (auto& a : abo_) if (a.aktiv) an_port(a.port, s);
}

int Netz::abonnenten() const {
  int n = 0;
  for (const auto& a : abo_) n += a.aktiv ? 1 : 0;
  return n;
}

void Netz::protokollfehler(const char* adresse, const char* grund, int nur_port) {
  char adr[48];
  kopiere(adr, adresse, sizeof adr);  // OSC-Zeichenketten höchstens 47 Bytes (§1.4)
  osc::Schreiber s(v::e_protokollfehler);
  s.s(adr).s(grund);
  if (nur_port) an_port(nur_port, s); else an_alle(s);
}

void Netz::quittung(int64_t id, const char* quelle, int32_t status, int64_t smp, double b, const char* grund) {
  osc::Schreiber s(v::q);
  s.h(id).s(quelle).i(status).h(smp).d(b).s(grund);
  an_alle(s);
}

bool Netz::einreihen(const Befehl& b, bool melden) {
  for (int versuch = 0; versuch < 100; ++versuch) {  // höchstens 100 ms warten, der Callback leert je Zyklus
    if (befehle_->schiebe(b)) return true;
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
  // Befehlsring voll: der Callback liest nicht mehr. Genau oder gemeldet (§16.1): verworfen und gemeldet.
  if (!melden) return false;
  std::fprintf(stderr, "Befehlsring voll, Befehl %lld verworfen\n", (long long)b.id);
  quittung(b.id, b.quelle, 4, stand_sample_, stand_beat_, "zu_spaet");
  return false;
}

void Netz::hallo(const osc::Nachricht& m, int64_t jetzt_ns) {
  const char* name = m.werte[0].s;
  const int port = m.werte[1].i, protokoll = m.werte[2].i;
  if (protokoll != v::vertrag) { protokollfehler(m.adresse, "protokoll", port); return; }
  // audit U36: OSC strings are at most 47 bytes (§1.4); the stored name is cut to that, so a longer one would never match its own entry again (a new slot, a welcome and a state dump on every heartbeat)
  if (std::strlen(name) >= sizeof(Abonnent::name)) { protokollfehler(m.adresse, "ausserhalb_bereich", 0); return; }
  // Audit F17: der eigene Port machte den Kern zu seinem Abonnenten (Selbst-Flut, Netz-Faden im Livelock); htons brach
  // Ports über 65535 still auf einen anderen um
  // gemeldet an alle: an den genannten Port ginge die Meldung an den Kern selbst oder an einen umgebrochenen Port
  if (port < 1 || port > 65535 || port == port_) { protokollfehler(m.adresse, "ausserhalb_bereich", 0); return; }
  Abonnent* platz = nullptr;
  for (auto& a : abo_) if (a.aktiv && !std::strcmp(a.name, name)) platz = &a;  // Herzschlag eines Bekannten
  const bool bekannt = platz != nullptr;
  for (auto& a : abo_) if (!platz && !a.aktiv) platz = &a;
  if (!platz) {  // §4.1: höchstens 8 Abonnenten; §16.2 kennt keinen Grund dafür (Befund B6 g im Plan)
    std::fprintf(stderr, "mehr als %d Abonnenten, %s abgewiesen\n", MAX_ABONNENTEN, name);
    return;
  }
  // Scheibe 18, §4.1: wer sich in einer fortgesetzten Generation zum ersten Mal meldet, bekommt nach /k/willkommen
  // /e/neustart und je offenem Befehl /q/stand
  const bool erstes_in_generation = !bekannt || platz->hallo_generation != stand_generation_;
  kopiere(platz->name, name, sizeof platz->name);
  platz->port = port;
  platz->aktiv = true;
  platz->zuletzt_ns = jetzt_ns;
  platz->protokoll = protokoll;
  platz->hallo_generation = stand_generation_;
  osc::Schreiber w(v::k_willkommen);  // auf jedes /k/hallo, auch den Herzschlag (wie Scheibe 01)
  w.i(v::vertrag).i(stand_generation_).h(stand_sample_).d(stand_beat_).d(stand_bpm_).s(KERN_VERSION);
  an_port(port, w);
  if (stand_generation_ >= 1 && erstes_in_generation) {
    sende_neustart(port);
    sende_stand(port);
  } else if (erstes_in_generation) {
    sende_container_stand(port);   // container core K8: also in generation 0 the first hallo of a subscriber learns the container inputs
  }
  // Keylock 3b (Prüfung MINOR 4): der Kern meldet Regler nur bei Änderung (§5.7); ein neuer Abonnent (die Seite nach
  // ihrem Neustart) wüsste sonst nicht, ob der Knopf aus steht. Stand aus der letzten /uhr, Halter frei (nur Setzen);
  // zuletzt, nach /e/neustart, /e/fx/routing und /q/stand (deren Reihenfolge bleibt).
  if (erstes_in_generation && kl_knopf_bekannt_) {  // auch nach einem Kern-Neustart (Stand aus dem Zustand)
    osc::Schreiber r(v::e_regler);
    r.s("keylock").f(kl_knopf_aus_ ? 0.0f : 1.0f).s("frei").h(stand_sample_).d(stand_beat_);
    an_port(port, r);
  }
  // 1.15 A5c: the channel limiter state (built, latency account L), the kern's real runtime state, fixed after start. ALWAYS on the first hallo of
  // a generation, also when nothing is built (0, 0), so a subscriber can tell "not built" from "the kern never said".
  if (erstes_in_generation) {
    osc::Schreiber k(v::e_kanal_limiter);
    k.i(kl_lim_gebaut_ ? 1 : 0).i(kl_lim_gebaut_ ? kl_lim_latenz_ : 0);
    an_port(port, k);
  }
  // Effekt-Sektion (2026-10-11): danach der gemerkte Stand aller gemeldeten Regler (Halter frei) und der Boxen
  // The first portion goes now, the rest from the net loop (net_nachreichen.cpp): all at once overflowed the receiver. /e/replay frames it, so the
  // subscriber knows that a row it has not seen yet may still be on its way
  if (erstes_in_generation) {
    const int nr = static_cast<int>(platz - abo_);
    sende_replay(port, true);
    nach_[nr] = {0, {}};
    sende_regler_runde(nr);
    nachgereicht_ns_ = jetzt_ns;
  }
  schreibe_abonnenten();
}

void Netz::verbinde_zustand(cdj_z_datei* d, uint64_t letzter_abo_stand) {
  zustand_ = d;
  if (d) {
    abo_schreiber_.verbinde(d->abos, letzter_abo_stand);
    stand_puffer_ = std::make_unique<cdj_z_befehl[]>(CDJ_Z_BEFEHLE);
  }
}

void Netz::setze_abonnenten(const cdj_z_abonnent* a, int n, int64_t jetzt_ns) {
  int k = 0;
  for (int i = 0; i < n && k < MAX_ABONNENTEN; ++i) {
    if (a[i].port < 1 || a[i].port > 65535 || a[i].port == port_ || a[i].name[0] == '\0') continue;  // Audit F17
    Abonnent& z = abo_[k++];
    std::memcpy(z.name, a[i].name, sizeof z.name - 1);
    z.name[sizeof z.name - 1] = '\0';
    z.port = a[i].port;
    z.aktiv = true;
    z.zuletzt_ns = jetzt_ns;  // §4.1: die 5-s-Frist beginnt mit dem Neustart neu
    z.protokoll = a[i].protokoll;
    z.hallo_generation = -1;
  }
  for (; k < MAX_ABONNENTEN; ++k) abo_[k].aktiv = false;
  schreibe_abonnenten();
}

void Netz::sende_neustart(int nur_port) {
  osc::Schreiber s(v::e_neustart);
  s.i(stand_generation_).h(neustart_sample_);
  if (nur_port) an_port(nur_port, s); else an_alle(s);
  // Ohr T17 (§5.12): gleich danach einmal das FX-Routing des Kerns; nach einem Kern-Neustart die Vorgabe 0, der Seiten-Server
  // sendet Andreas' Wahl daraufhin erneut. Der Kern selbst behält sie nicht.
  osc::Schreiber r(v::e_fx_routing);
  r.i(fx_routing_stand_);
  if (nur_port) an_port(nur_port, r); else an_alle(r);
  sende_container_stand(nur_port);   // container core K8: the input art of the four containers; the core keeps no state across a restart, the page server replays its choice
}

void Netz::sende_container_stand(int nur_port) {
  static_assert(std::tuple_size_v<decltype(container_stand_)> == PULT_PLACES, "net.h container_stand_: one input art per place of pult.json container");
  for (int c = 0; c < PULT_PLACES; ++c) {
    osc::Schreiber s(v::e_container_quelle);
    s.i(c + 1).i(container_stand_[c]);
    if (nur_port) an_port(nur_port, s); else an_alle(s);
  }
  sende_ext_stand(nur_port);   // the device ports travel with the containers
}

void Netz::sende_stand(int port) {
  if (!zustand_ || !stand_puffer_) return;
  int n = 0;
  if (!z_lies_befehle(zustand_, stand_puffer_.get(), n)) return;
  for (int i = 0; i < n; ++i) {
    const cdj_z_befehl& b = stand_puffer_[i];
    if (b.stand != 1 && b.stand != 2) continue;  // §5.1: nur wartende und laufende
    char quelle[48];
    std::memcpy(quelle, b.quelle, sizeof quelle - 1);
    quelle[sizeof quelle - 1] = '\0';
    osc::Schreiber s(v::q_stand);
    s.h(b.id).s(quelle).i(b.stand).h(b.ist_sample).d(b.ist_beat).s("");
    an_port(port, s);
  }
}

void Netz::schreibe_abonnenten() {
  if (!abo_schreiber_.verbunden()) return;
  cdj_z_abos* f = abo_schreiber_.beginne();
  int n = 0;
  for (const auto& a : abo_) {
    if (!a.aktiv) continue;
    cdj_z_abonnent& z = f->a[n++];
    std::memset(&z, 0, sizeof z);
    std::memcpy(z.name, a.name, sizeof z.name - 1);
    z.port = a.port;
    z.protokoll = a.protokoll;
    z.letzte_ns = a.zuletzt_ns;
  }
  f->n = n;
  abo_schreiber_.beende();
}

void Netz::abonnenten_pruefen(int64_t jetzt_ns) {
  bool geaendert = false;
  for (auto& a : abo_)
    if (a.aktiv && jetzt_ns - a.zuletzt_ns > frist_ns_) {
      a.aktiv = false;
      geaendert = true;
      std::fprintf(stderr, "Abonnent %s (Port %d) nach %.1f s ohne /k/hallo gestrichen\n", a.name, a.port,
                   (double)frist_ns_ / 1e9);
    }
  if (geaendert) schreibe_abonnenten();  // Scheibe 18
}

void Netz::paket(const char* p, size_t n) { paket(p, n, jetzt_mono_ns()); }

void Netz::paket(const char* p, size_t n, int64_t jetzt_ns) {
  if (n >= 8 && std::memcmp(p, "#bundle", 8) == 0) {  // §4.8: Bundles gibt es nur als Erzeuger-Fenster
    erz_bundle(p, n);
    return;
  }
  osc::Nachricht m;
  if (!osc::lesen(p, n, m)) { protokollfehler("", "falsche_typen", 0); return; }
  const char* adr = m.adresse;
  const v::Adresse* a = v::finde(adr);
  // §4: unbekannte Adresse (auch: Ausgabe-Adresse, /test/* ohne Prüfmodus §19.0) oder falsche Typen -> verworfen
  const bool nur_pruef = a && a->nur_pruefmodus && !pruefmodus_ && !(hand_osc_ && a->pfad == v::test_hand.pfad);
  if (!a || a->richtung != v::Richtung::an_kern || nur_pruef) {
    protokollfehler(adr, "unbekannte_adresse", 0);
    return;
  }
  if (std::strcmp(m.typen, a->typen.data() + 1) != 0) {
    // live capture K2: /k/live/pads carries 0 to n triples after its fixed fields (the contract's "schwanz"); the count is checked below, here only the shape
    bool schwanz_ok = false;
    if (a->pfad == v::k_live_pads.pfad) {
      const std::string_view fest = a->typen.substr(1), rest = m.typen;
      schwanz_ok = rest.size() >= fest.size() && rest.substr(0, fest.size()) == fest && (rest.size() - fest.size()) % v::schwanz::k_live_pads.size() == 0;
      for (size_t i = fest.size(); schwanz_ok && i < rest.size(); ++i) schwanz_ok = rest[i] == v::schwanz::k_live_pads[(i - fest.size()) % v::schwanz::k_live_pads.size()];
    }
    if (!schwanz_ok) { protokollfehler(adr, "falsche_typen", 0); return; }
  }

  if (a->pfad == v::k_hallo.pfad) {
    hallo(m, jetzt_ns);
  } else if (a->pfad == v::k_tschuess.pfad) {
    if (std::strlen(m.werte[0].s) >= sizeof(Abonnent::name)) { protokollfehler(adr, "ausserhalb_bereich", 0); return; }   // audit U36: the same limit as /k/hallo
    for (auto& x : abo_) if (x.aktiv && !std::strcmp(x.name, m.werte[0].s)) x.aktiv = false;
    schreibe_abonnenten();  // Scheibe 18
  } else if (a->pfad == v::k_set_neu.pfad) {
    Befehl b{};
    b.art = Befehl::SET_NEU;
    b.id = m.werte[v::feld::k_set_neu::id].h;
    kopiere(b.quelle, m.werte[v::feld::k_set_neu::quelle].s, sizeof b.quelle);
    b.bpm = m.werte[v::feld::k_set_neu::start_bpm].d;
    if (!(b.bpm >= 60.0 && b.bpm <= 200.0)) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return;
    }
    if (einreihen(b)) set_neu_merken(b.id, b.quelle, b.bpm);   // task 19: the crate follows the new base once the callback accepts it
  } else if (a->pfad == v::k_taktart.pfad) {  // time signature phase 2: the range is checked here and again in the callback
    namespace f = v::feld::k_taktart;
    namespace g = v::bereich::k_taktart;
    Befehl b{};
    b.art = Befehl::TAKTART;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    const int64_t beats = m.werte[f::beats].i;
    if (!(beats >= g::beats_min && beats <= g::beats_max)) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return;
    }
    b.nr = (int32_t)beats;
    einreihen(b);
  } else if (a->pfad == v::k_tempo_rampe.pfad) {
    namespace f = v::feld::k_tempo_rampe;
    namespace g = v::bereich::k_tempo_rampe;
    Befehl b{};
    b.art = Befehl::TEMPO_RAMPE;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    b.ab_beat = m.werte[f::ab_beat].d;
    b.ziel_bpm = m.werte[f::ziel_bpm].d;
    b.dauer_beats = m.werte[f::dauer_beats].d;
    if (!std::isfinite(b.ab_beat) || !(b.ziel_bpm >= g::ziel_bpm_min && b.ziel_bpm <= g::ziel_bpm_max) ||
        !(b.dauer_beats >= g::dauer_beats_min) || !std::isfinite(b.dauer_beats)) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return;
    }
    einreihen(b);
  } else if (a->pfad == v::k_storno.pfad) {
    Befehl b{};
    b.art = Befehl::STORNO;
    b.id = m.werte[v::feld::k_storno::id].h;
    kopiere(b.quelle, m.werte[v::feld::k_storno::quelle].s, sizeof b.quelle);
    b.ziel_id = m.werte[v::feld::k_storno::ziel_id].h;
    einreihen(b);
  } else if (a->pfad == v::test_klick.pfad) {
    namespace f = v::feld::test_klick;
    Befehl b{};
    b.art = Befehl::KLICK;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    b.an = m.werte[f::an].i;
    // Z1: master oder ein Kanal aus §1.5 mit Kanalzug (Scheibe 25; bis dahin nur master)
    if (std::strcmp(m.werte[f::kanal].s, "master") && Mixer::kanal_index(m.werte[f::kanal].s) < 0) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "unbekannter_regler");
      return;
    }
    kopiere(b.pfad, m.werte[f::kanal].s, sizeof b.pfad);
    if (b.an != 0 && b.an != 1) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return;
    }
    einreihen(b);
  } else if (a->pfad == v::k_teil.pfad) {  // Scheibe 25, §4.3: Bereiche prüft das Stellwerk (ausserhalb_bereich)
    namespace f = v::feld::k_teil;
    Befehl b{};
    b.art = Befehl::TEIL;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    kopiere(b.plan, m.werte[f::plan].s, sizeof b.plan);
    b.nr = m.werte[f::teil].i;
    kopiere(b.pfad, m.werte[f::pfad].s, sizeof b.pfad);
    b.ab_beat = m.werte[f::ab_beat].d;
    b.dauer_beats = m.werte[f::dauer_beats].d;
    b.wert = m.werte[f::nach].f;
    b.form = m.werte[f::form].i;
    b.politik = m.werte[f::politik].i;
    kopiere(b.gruppe, m.werte[f::gruppe].s, sizeof b.gruppe);
    kopiere(b.hoerschein, m.werte[f::hoerschein].s, sizeof b.hoerschein);
    if (!quelle_ok(b.quelle) || b.nr < 0) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return;
    }
    einreihen(b);
  } else if (a->pfad == v::k_hoerschein.pfad) {  // Ohr T12, §4.5: Annahme; die Prüfung (I3a) kommt in T13/T14
    namespace f = v::feld::k_hoerschein;
    Befehl b{};
    b.art = Befehl::HOERSCHEIN;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    kopiere(b.hoerschein, m.werte[f::hs_id].s, sizeof b.hoerschein);
    kopiere(b.pfad, m.werte[f::kanal].s, sizeof b.pfad);
    kopiere(b.urteil, m.werte[f::urteil].s, sizeof b.urteil);
    b.bpm = m.werte[f::bpm_messung].d;
    b.ab_beat = m.werte[f::gueltig_bis_beat].d;
    b.quell_von = m.werte[f::quell_von].d;
    b.quell_bis = m.werte[f::quell_bis].d;
    b.sync_ms = m.werte[f::sync_ms].f;
    b.pegel_diff_db = m.werte[f::pegel_diff_db].f;
    b.lufs_kurz = m.werte[f::lufs_kurz].f;
    if (!quelle_ok(b.quelle)) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return;
    }
    if (!inhalt_zerlegen(m.werte[f::inhalt].s, b.material_id, sizeof b.material_id, b.bpm_milli, b.fassung, b.nr)) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "form");  // §16.2: Eingabe verletzt das Schema
      return;
    }
    einreihen(b);
  } else if (a->pfad == v::k_hoerschein_weg.pfad) {  // Ohr T12, §4.5: zieht ihn zurück; nur hs_id
    namespace f = v::feld::k_hoerschein_weg;
    Befehl b{};
    b.art = Befehl::HOERSCHEIN_WEG;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    kopiere(b.hoerschein, m.werte[f::hs_id].s, sizeof b.hoerschein);
    if (!quelle_ok(b.quelle)) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return;
    }
    einreihen(b);
  } else if (a->pfad == v::k_hand_frei.pfad) {  // §4.3 /k/hand/frei; the core checks andreas
    namespace f = v::feld::k_hand_frei;
    Befehl b{};
    b.art = Befehl::HAND_FREI;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    kopiere(b.liste, m.werte[f::pfade].s, sizeof b.liste);
    if (!quelle_ok(b.quelle)) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return;
    }
    einreihen(b);
  } else if (a->pfad == v::k_hand_stellung.pfad || a->pfad == v::k_hand_shown.pfad) {
    // §4.3 /k/hand/stellung: the position a bridge gave a device control (value feedback). /k/hand/shown (same fields): a screen's handle
    namespace f = v::feld::k_hand_stellung;
    Befehl b{};
    b.art = Befehl::HAND_STELLUNG;
    b.an = a->pfad == v::k_hand_shown.pfad ? 1 : 0;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    kopiere(b.pfad, m.werte[f::pfad].s, sizeof b.pfad);
    b.wert = m.werte[f::wert].f;
    if (!quelle_ok(b.quelle) || !(b.wert >= 0.0f && b.wert <= 1.0f)) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return;
    }
    einreihen(b);
  } else if (a->pfad == v::k_abbruch.pfad) {  // §4.3 /k/abbruch; die Liste der Teile liest der Callback
    namespace f = v::feld::k_abbruch;
    Befehl b{};
    b.art = Befehl::ABBRUCH;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    kopiere(b.plan, m.werte[f::plan].s, sizeof b.plan);
    kopiere(b.liste, m.werte[f::teile].s, sizeof b.liste);
    if (!quelle_ok(b.quelle)) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return;
    }
    einreihen(b);
  } else if (a->pfad == v::k_ki_stopp.pfad || a->pfad == v::k_ki_frei.pfad || a->pfad == v::k_ki_spur.pfad ||
             a->pfad == v::k_ki_stufe.pfad) {  // §4.7
    Befehl b{};
    b.art = a->pfad == v::k_ki_stopp.pfad  ? Befehl::KI_STOPP
            : a->pfad == v::k_ki_frei.pfad ? Befehl::KI_FREI
            : a->pfad == v::k_ki_spur.pfad ? Befehl::KI_SPUR
                                           : Befehl::KI_STUFE;
    b.id = m.werte[0].h;
    kopiere(b.quelle, m.werte[1].s, sizeof b.quelle);
    if (b.art == Befehl::KI_SPUR) kopiere(b.liste, m.werte[v::feld::k_ki_spur::kanaele].s, sizeof b.liste);
    if (b.art == Befehl::KI_STUFE) b.an = m.werte[v::feld::k_ki_stufe::stufe].i;
    const bool stufe_ok = b.art != Befehl::KI_STUFE || (b.an >= v::bereich::k_ki_stufe::stufe_min &&
                                                        b.an <= v::bereich::k_ki_stufe::stufe_max);
    if (!quelle_ok(b.quelle) || !stufe_ok) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return;
    }
    einreihen(b);
  } else if (a->pfad == v::k_led.pfad) {  // slice 35 B3, §4.7: LED of the Leitstand (proposal, plan, listening certificate, autonomy, ...)
    namespace f = v::feld::k_led;
    Befehl b{};
    b.art = Befehl::LED;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    kopiere(b.pfad, m.werte[f::name].s, sizeof b.pfad);
    b.an = m.werte[f::zustand].i;
    // the kern derives deck<n>_loop and ki_gestoppt itself (§7.4): a foreign value would fight its own
    if (!quelle_ok(b.quelle) || !hand::led_name_gueltig(b.pfad) || cdj::led_kern_eigen(b.pfad) >= 0 || b.an < 0 || b.an > 3) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return;
    }
    einreihen(b);
  } else if (a->pfad == v::k_mapping.pfad) {  // Scheibe 35, §4.7: Datei im Nicht-Echtzeit-Faden lesen und prüfen
    namespace f = v::feld::k_mapping;
    Befehl b{};
    b.art = Befehl::MAPPING;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    const char* geraet = m.werte[f::geraet].s;
    if (!quelle_ok(b.quelle)) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return;
    }
    auto neu = std::make_unique<hand::Mapping>();
    hand::Fehler fe{};
    const std::string pfad = controller_ordner_ + "/" + geraet + ".json";
    if (controller_ordner_.empty() || !geraet[0] || std::strchr(geraet, '/') || geraet[0] == '.') {
      std::fprintf(stderr, "Mapping: Gerät '%s' ist kein Gerätename im Controller-Ordner (bleibt beim alten)\n", geraet);
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "pruefung");
      return;
    }
    if (!hand::lade_datei(pfad.c_str(), *tabelle_, neu.get(), &fe)) {
      std::fprintf(stderr, "Mapping %s: %s (bleibt beim alten)\n", pfad.c_str(), fe.text);  // fe.text trägt Zeile und Art
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "pruefung");
      return;
    }
    b.nr = lern_slot(geraet);  // S19: "lernen" is slot 1 (midi_ein_1), "lernen-2".."lernen-8" are slots 2..8, every other name slot 0
    b.zeiger = neu.get();
    if (einreihen(b)) neu.release();  // der Kern besitzt es jetzt; sonst hat einreihen() `zu_spaet` gemeldet
  } else if (a->pfad == v::k_lernen.pfad) {  // S19, §4.7: arm or disarm the MIDI learn capture; learning is hand work
    namespace f = v::feld::k_lernen;
    Befehl b{};
    b.art = Befehl::LERNEN;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    b.an = m.werte[f::an].i;
    if (!quelle_ok(b.quelle) || b.an < v::bereich::k_lernen::an_min || b.an > v::bereich::k_lernen::an_max) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return;
    }
    if (std::strcmp(b.quelle, "cypher") == 0) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "nur_hand");
      return;
    }
    einreihen(b);
  } else if (a->pfad == v::k_live_tasten.pfad) {  // Task N2, §4.7: the stream that plays the keys of all midi_ein places; every source may (strand 11)
    namespace f = v::feld::k_live_tasten;
    Befehl b{};
    b.art = Befehl::TASTEN_ZIEL;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    b.nr = m.werte[f::strom].i;
    // The one refusal: unknown source or a stream that is none of 0 and the instrument streams of pult.json (ausserhalb_bereich)
    if (!quelle_ok(b.quelle) || !(b.nr == 0 || instrument_stream(b.nr))) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return;
    }
    einreihen(b);
  } else if (a->pfad == v::k_live_klick.pfad) {  // live capture K1, §4.7: a click that does not depend on the production transport; every source may, Stop Cypher stops the source cypher in the kern
    namespace f = v::feld::k_live_klick;
    namespace g = v::bereich::k_live_klick;
    Befehl b{};
    b.art = Befehl::LIVE_KLICK;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    b.an = m.werte[f::an].i;
    b.ab_beat = m.werte[f::ab_beat].d;
    b.nr = m.werte[f::takte].i;
    if (!quelle_ok(b.quelle) || b.an < g::an_min || b.an > g::an_max || !std::isfinite(b.ab_beat) || b.ab_beat < g::ab_beat_min ||
        b.nr < g::takte_min || b.nr > g::takte_max) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return;
    }
    einreihen(b);
  } else if (a->pfad == v::k_live_pads.pfad) {  // live capture K2, §4.7: the pad map of one input; every source may, Stop Cypher stops the source cypher in the kern
    namespace f = v::feld::k_live_pads;
    Befehl b{};
    b.art = Befehl::LIVE_PADS;
    b.id = m.werte[f::id].h;
    kopiere(b.quelle, m.werte[f::quelle].s, sizeof b.quelle);
    b.deck = m.werte[f::port].i;
    b.fassung = m.werte[f::kanal].i;
    const int dreier = static_cast<int>(v::schwanz::k_live_pads.size());
    const int n = (m.anzahl - 4) / dreier;
    bool ok = quelle_ok(b.quelle) && n <= PAD_KARTE_MAX;
    for (int i = 0; ok && i < n; ++i)
      for (int j = 0; j < 3; ++j) {
        const int32_t x = m.werte[4 + 3 * i + j].i;
        if (x < 0 || x > 255) ok = false;   // the real range is checked by pad_karte_gueltig; this keeps the byte cast honest
        else b.liste[3 * i + j] = static_cast<char>(x);
      }
    b.nr = n;
    if (!ok || !pad_karte_gueltig(b.deck, b.fassung, b.nr, b.liste)) {
      quittung(b.id, b.quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
      return;
    }
    einreihen(b);
  } else if (a->pfad == v::test_hand.pfad) {  // §19.0 Prüf-Handeingang (nur im Prüfmodus, oben geprüft)
    namespace f = v::feld::test_hand;
    Befehl b{};
    b.art = Befehl::HAND;
    kopiere(b.pfad, m.werte[f::pfad].s, sizeof b.pfad);
    b.wert = m.werte[f::midi_roh].f;
    b.sample = m.werte[f::sample].h;
    const int r = tabelle_->suche(b.pfad);
    int dn = 0;
    bool play = false;
    hand::Taste tk;
    if (arr_taste_pfad(b.pfad)) {  // D1 K1: arr/start_stopp (§7.2), Bereichsprüfung wie bei den Tasten
      if (!(b.wert >= v::bereich::test_hand::midi_roh_min && b.wert <= v::bereich::test_hand::midi_roh_max) ||
          b.sample < 0) {
        protokollfehler(adr, "ausserhalb_bereich", 0);
        return;
      }
      einreihen(b);
      return;
    }
    if (test_taste_pfad(b.pfad, &tk)) {  // Zusatz 35: taste/<name>, Bereichsprüfung wie bei den Deck-Tasten
      if (!(b.wert >= v::bereich::test_hand::midi_roh_min && b.wert <= v::bereich::test_hand::midi_roh_max) ||
          b.sample < 0) {
        protokollfehler(adr, "ausserhalb_bereich", 0);
        return;
      }
      einreihen(b);
      return;
    }
    if (deck_taste_pfad(b.pfad, &dn, &play)) {  // Scheibe 35 E5 a: deck/<n>/play|cue, midi_roh >= 0,5 Druck, sonst Loslassen
      if (!(b.wert >= v::bereich::test_hand::midi_roh_min && b.wert <= v::bereich::test_hand::midi_roh_max) ||
          b.sample < 0) {
        protokollfehler(adr, "ausserhalb_bereich", 0);
        return;
      }
      einreihen(b);
      return;
    }
    if (r < 0 || tabelle_->def(r).transport) {  // kein Befehl mit Kennung: gemeldet als Protokollfehler (Befund B5)
      protokollfehler(adr, "unbekannter_regler", 0);
      return;
    }
    if (!(b.wert >= v::bereich::test_hand::midi_roh_min && b.wert <= v::bereich::test_hand::midi_roh_max) ||
        b.sample < 0) {
      protokollfehler(adr, "ausserhalb_bereich", 0);
      return;
    }
    einreihen(b);
  } else if (!erz_paket(a, m) && !loop_paket(a, m) && !arr_paket(a, m) && !rec_paket(a, m) && !ki_paket(a, m) &&
             !scope_paket(a, m) && !schuss_paket(a, m) && !ext_paket(a, m) && !deck_paket(a, m)) {  // erz, loop, arr zuerst: deck_paket liest werte[1] als s
    // Not in the contract, or the wrong form: unknown. Nothing of the seven addresses that rollslip found unbuilt is left (/k/deck/roll,
    // /k/deck/slip, /k/schuss, /k/vorschlag_kanal, /k/kiste, /k/latenz, /erz/cc): they act in their packet hooks above.
    protokollfehler(adr, "unbekannte_adresse", 0);
  }
}

void Netz::ereignisse_senden() {
  Ereignis e;
  while (ereignisse_->hole(e)) {
    if (e.art == Ereignis::UHR) {
      stand_sample_ = e.sample;
      stand_beat_ = e.beat;
      stand_bpm_ = e.bpm;
      kl_knopf_aus_ = e.keylock_aus != 0;  // Keylock Task 3b: Stand des Reglers keylock für neue Abonnenten
      kl_knopf_bekannt_ = true;
      stand_generation_ = e.generation;
      ereignisse_verloren_ = e.verloren;  // D1 K1 Fix 10: für /zustand/kern
      osc::Schreiber s(v::uhr);
      s.h(e.sample).h(e.mono_ns).d(e.beat).d(e.bpm).d(e.k);
      an_alle(s);
    } else if (e.art == Ereignis::TAKT) {
      osc::Schreiber s(v::takt);
      s.i((int32_t)e.takt).i((int32_t)e.phrase).h(e.sample).d(e.beat).d(e.bpm);
      an_alle(s);
    } else if (e.art == Ereignis::QUITTUNG) {
      graph_quittung(e);  // S16: the mirror and its /e/graph go out before the quittung, so whoever sees the quittung knows the state
      set_neu_quittung(e);
      quittung(e.id, e.quelle, e.status, e.sample, e.beat, e.grund);
    } else if (e.art == Ereignis::ZYKLUS) {
      fenster_.zyklus(e);
      verteilung_.zaehle(e.dauer_us);  // Scheibe 25
    } else if (e.art == Ereignis::REGLER) {  // Scheibe 25, §5.7
      regler_stand_[e.pfad] = e.wert;   // Stand für neue Abonnenten
      osc::Schreiber s(v::e_regler);
      s.s(e.pfad).f(e.wert).s(e.text).h(e.sample).d(e.beat);
      an_alle(s);
    } else if (e.art == Ereignis::PEGEL) {  // §5.6
      osc::Schreiber s(v::pegel);
      s.s(e.pfad);
      for (int i = 0; i < 7; ++i) s.f(e.pegel[i]);
      an_alle(s);
    } else if (e.art == Ereignis::EIN_ZUSTAND) {  // I08, §5.14
      osc::Schreiber s(v::zustand_ein);
      s.i(e.status).h(e.ein_gesehen).h(e.ein_verloren).h(e.ein_midi_sample).h(e.ein_flanke);
      an_alle(s);
    } else if (e.art == Ereignis::REC_ALT) {  // 1.8: abgelöster RecSpur (nur hier freigeben, nie im Callback)
      if (e.fassung == 1) rec_midi_alt_frei(static_cast<RecMidi*>(const_cast<void*>(e.zeiger)));   // 1.8 T7a: the tag for a RecMidi (no new event number)
      else rec_alt_frei(static_cast<RecSpur*>(const_cast<void*>(e.zeiger)));
    } else if (e.art == Ereignis::REC_ZUSTAND) {  // 1.8, §5.14 /zustand/rec
      osc::Schreiber s(v::zustand_rec);
      s.i(e.status).i(static_cast<int32_t>(e.id)).i(e.rec_scharf).h(e.rec_luecken).d(e.arr_beat).i(e.fassung).i(e.nframes).i(e.rec_midi_scharf);   // 1.8 S0: ausgang_vorhalt, quantum; 1.8 T7a: rec_midi_scharf
      an_alle(s);
    } else if (e.art == Ereignis::MAPPING_ALT) {  // Scheibe 35: abgelöstes Mapping freigeben (nur hier, nie im Callback)
      delete static_cast<const hand::Mapping*>(e.zeiger);
    } else if (e.art == Ereignis::GELERNT) {  // S19 §5.8 /e/gelernt: id, quelle, kanal, nr, wert, belegt
      osc::Schreiber s(v::e_gelernt);
      s.h(e.id).i(e.deck).i(e.fassung).i(e.teil).i(e.neu).i(e.status);
      an_alle(s);
    } else if (e.art == Ereignis::TASTE) {  // §5.8 /e/taste: name, wert, sample, beat (Scheibe 35)
      osc::Schreiber s(v::e_taste);
      s.s(e.pfad).i(e.status).h(e.sample).d(e.beat);
      an_alle(s);
    } else if (e.art == Ereignis::NOTE) {  // §5.8 /e/note: quelle, ton, vel, sample, beat (plan 2 task 5)
      osc::Schreiber s(v::e_note);
      s.i(e.deck).i(e.teil).i(e.status).h(e.sample).d(e.beat);
      an_alle(s);
    } else if (e.art == Ereignis::PAD) {  // §5.8 /e/pad: quelle, kanal, ton, vel, spur, ton_ziel, sample, beat (live capture K2)
      osc::Schreiber s(v::e_pad);
      s.i(e.deck).i(e.fassung).i(e.teil).i(e.status).i(e.alt).i(e.neu).h(e.sample).d(e.beat);
      an_alle(s);
    } else if (e.art == Ereignis::SEITENZIEL) {  // §5.8 /e/seitenziel: ziel, wert, quelle, sample, beat (learn page targets task 1)
      osc::Schreiber s(v::e_seitenziel);
      s.s(e.pfad).i(e.status).i(e.deck).h(e.sample).d(e.beat);
      an_alle(s);
    } else if (e.art == Ereignis::HAND) {  // §5.8
      osc::Schreiber s(v::e_hand);
      s.s(e.pfad).f(e.wert).h(e.sample).d(e.beat);
      an_alle(s);
    } else if (e.art == Ereignis::HALTER) {  // §5.9
      osc::Schreiber s(v::e_halter);
      s.s(e.pfad).s(e.text).h(e.sample).d(e.beat);
      an_alle(s);
    } else if (e.art == Ereignis::KI) {  // §5.9
      ki_gestoppt_ = e.status;
      osc::Schreiber s(v::e_ki);
      s.i(e.status).s(e.grund).h(e.sample);
      an_alle(s);
    } else if (e.art == Ereignis::INVARIANTE) {  // §5.9 (Prüfer ab Scheibe 43)
      osc::Schreiber s(v::e_invariante);
      s.s(e.grund).s(e.text).i(e.teil).h(e.sample).d(e.beat);
      an_alle(s);
    } else if (e.art == Ereignis::LUECKE) {
      osc::Schreiber s(v::e_luecke);
      s.h(e.sample).i(e.frames).i(e.zyklen);
      an_alle(s);
    } else if (e.art == Ereignis::NEUSTART) {
      // Scheibe 18, §4.1: erste Nachricht der neuen Generation an alle gespeicherten Abonnenten
      stand_generation_ = e.generation;
      stand_sample_ = e.sample;
      neustart_sample_ = e.sample;
      sende_neustart(0);
    } else if (e.art == Ereignis::QUANTUM) {
      osc::Schreiber s(v::e_quantum);
      s.i(e.alt).i(e.neu).h(e.sample);
      an_alle(s);
    } else {
      if (!deck_ereignis(e) && !erz_ereignis(e) && !arr_ereignis(e) && !schuss_ereignis(e) && !ext_ereignis(e)) loop_ereignis(e);  // Scheibe 31, Plan 2026-09-27, D1 K1, MVP 2
    }
  }
  keylock_zyklus();  // Keylock Slice 4: umgerechnete REC-Mitschnitte schreiben
  arr_zyklus();      // D1 K1: Ergebnisse des Arrangement-Lade-Fadens
  rec_zyklus();      // 1.8: Take-Meldungen des Aufnahme-Fadens
  export_zyklus();   // plan 1.11 T12: the export writer is done: /e/export_lauf
}

void Netz::zustand_senden(int64_t jetzt_ns) {
  KernZustand w = fenster_.werte(jetzt_ns);
  w.ki_gestoppt = ki_gestoppt_;  // Scheibe 25
  osc::Schreiber s(v::zustand_kern);
  s.i(w.generation).i(w.quantum).h(w.sample).i(w.frame_luecken).i(w.ausgelassene_perioden).i(w.cb_max_us)
      .i(w.cb_p99_us).i(w.aufwach_max_us).i(w.stretcher_aktiv).i(w.befehle_wartend).i(w.ki_gestoppt)
      .h(ereignisse_verloren_);   // D1 K1 Fix 10
  an_alle(s);
}

// ---- 1.15 A7b: spectrum sender (D11, D12) ----
const char* SpektrumSender::quelle_name(int sel) {
  if (sel >= 1 && sel <= MIX_KANAELE) return Mixer::kanal_name(sel - 1);
  return sel == Mixer::SPEK_MASTER ? "master" : "";
}

std::string SpektrumSender::kodiere(const float* db, int n) {
  std::string aus;
  aus.reserve(static_cast<size_t>(n) * 7);
  char z[16];
  for (int b = 0; b < n; ++b) {
    float w = db[b];
    if (!(w > -200.0f)) w = -200.0f;   // silence and NaN
    if (w > 200.0f) w = 200.0f;
    std::snprintf(z, sizeof z, "%s%ld", b ? "," : "", std::lround(w * 10.0f));
    aus += z;
  }
  return aus;
}

std::vector<SpektrumRahmen> SpektrumSender::tick(int64_t jetzt_ns) {
  std::vector<SpektrumRahmen> aus;
  if (hat_ticks_ && jetzt_ns - letzter_ns_ < SPEKTRUM_ABSTAND_NS) return aus;
  hat_ticks_ = true;
  letzter_ns_ = jetzt_ns;
  auto& a = mixer_.spektrum();
  const uint32_t g0 = mixer_.spek_generation();   // acquire
  if (haken_) haken_(haken_ctx_, 0);
  if (g0 & 1u) return aus;   // seqlock: odd = the audio thread is inside a change, source and cut are not whole yet; next tick
  if (g0 != bedient_) {
    const int quelle = mixer_.spek_quelle();
    const std::size_t schnitt = mixer_.spek_schnitt();
    if (mixer_.spek_generation() != g0) return aus;   // the pair was written under another generation: do not serve now, the next tick starts over
    a.verwerfe_bis(schnitt);   // everything written before the cut is dropped, then leeren(): rahmen() restarts
    bedient_ = g0;
    quelle_ = quelle;
  }
  if (haken_) haken_(haken_ctx_, 1);
  if (quelle_ == 0) return aus;   // off: nothing is written, nothing to analyse
  const int n = a.analysiere();
  const uint32_t g1 = mixer_.spek_generation();
  if (haken_) haken_(haken_ctx_, 2);
  if (g1 != g0) return aus;   // the source changed while this tick ran: its frames are discarded, the next tick cuts
  if (n < 1) return aus;
  SpektrumRahmen r;
  r.kanal = quelle_name(quelle_);   // the source of the generation the frames were computed in
  r.rahmen = static_cast<int32_t>(a.rahmen());
  r.pegel = kodiere(a.pegel_db(), a.anzahl_baender());
  aus.push_back(std::move(r));
  return aus;
}

void Netz::spektrum_senden(int64_t jetzt_ns) {
  if (!spektrum_) return;
  for (const SpektrumRahmen& r : spektrum_->tick(jetzt_ns)) {
    osc::Schreiber s(v::zustand_spektrum);
    s.s(r.kanal.c_str()).i(r.rahmen).s(r.pegel.c_str());
    an_alle(s);
  }
}

void Netz::laufen(const std::atomic<bool>& stop) {
  char buf[osc::MAX_PAKET + 4];
  pollfd pf{sock_, POLLIN, 0};
  int64_t naechster_zustand = jetzt_mono_ns();
  while (!stop.load()) {
    if (poll(&pf, 1, 2) > 0 && (pf.revents & POLLIN)) {
      // Audit F17: höchstens 64 Pakete je Runde, dann Ereignisse senden und Frist prüfen; ein schneller Strom hielt den
      // Faden sonst für immer in dieser Schleife (kein /uhr, keine Quittung, kein Stopp)
      for (int k = 0; k < 64; ++k) {
        ssize_t r = recv(sock_, buf, sizeof buf, MSG_DONTWAIT);
        if (r <= 0) break;
        paket(buf, (size_t)r);
      }
    }
    ereignisse_senden();
    const int64_t jetzt = jetzt_mono_ns();
    abonnenten_pruefen(jetzt);
    regler_nachreichen(jetzt);   // after the events: what goes out next carries their values
    if (jetzt >= naechster_zustand) {
      zustand_senden(jetzt);
      naechster_zustand = jetzt + ZUSTAND_ABSTAND_NS;
    }
    spektrum_senden(jetzt);   // 1.15 A7b: the sender holds the 40 ms cadence itself
  }
  keylock_beenden();  // Slice 3b (F6): ein laufender Render bricht ab, kein weiterer startet (auch nicht aus main nach dem join)
}

}  // namespace cdj

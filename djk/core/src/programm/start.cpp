// cypherdj-kern: start-up helpers of main() (moved out of main.cpp, behaviour unchanged): the command line, the audio ring and
// the envelope ring, the page-fault count of the callback thread, and the registration of the JACK ports. Program code, not
// library (see process.h).
#include "start.h"

#include <fcntl.h>
#include <jack/jack.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

#include <cerrno>
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

#include "cypherdj/hulls.h"
#include "cypherdj/instance.h"
#include "cypherdj/ring.h"
#include "process.h"

namespace programm {


// Graph folder of the Baukasten: CYPHERDJ_BK_ORDNER when set and non-empty (a test instance gets its own folder from djk-start), else the owner's
// $HOME/.config/cypherdj/baukasten, byte for byte what was hardcoded here. Read once at start-up, never in the callback.
std::string bk_ordner_vorgabe() {
  const char* e = std::getenv("CYPHERDJ_BK_ORDNER");
  if (e != nullptr && e[0] != '\0') return std::string(e);
  return std::string(std::getenv("HOME") ? std::getenv("HOME") : "") + "/.config/cypherdj/baukasten";
}

// Legt den Ring an (Größe, Kopf) oder öffnet einen vorhandenen gültigen; nullptr mit Meldung sonst.
cdj_ring_kopf* oeffne_ring(const char* inst) {
  char ordner[128], pfad[160];
  cdj_shm_ordner(ordner, sizeof ordner, inst);
  if (mkdir(ordner, 0700) != 0 && errno != EEXIST) { std::perror(ordner); return nullptr; }
  std::snprintf(pfad, sizeof pfad, "%s/bus", ordner);
  int fd = open(pfad, O_RDWR | O_CREAT, 0600);
  if (fd < 0) { std::perror(pfad); return nullptr; }
  struct stat st;
  fstat(fd, &st);
  const bool neu = st.st_size == 0;
  if (neu && ftruncate(fd, (off_t)CDJ_RING_BYTES) != 0) { std::perror("ftruncate"); close(fd); return nullptr; }
  if (!neu && st.st_size != (off_t)CDJ_RING_BYTES) {
    std::fprintf(stderr, "%s hat %lld Bytes statt %zu: kein Ring der Version 1\n", pfad, (long long)st.st_size,
                 CDJ_RING_BYTES);
    close(fd);
    return nullptr;
  }
  void* p = mmap(nullptr, CDJ_RING_BYTES, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
  close(fd);
  if (p == MAP_FAILED) { std::perror("mmap"); return nullptr; }
  auto* r = (cdj_ring_kopf*)p;
  if (neu) {
    r->version = CDJ_RING_VERSION;
    r->rate = CDJ_RING_RATE;
    r->kanaele = CDJ_RING_KANAELE;
    r->cap = CDJ_RING_CAP;
    cdj_setze(&r->w, 0);
    std::memcpy(r->magic, "CDJB", 4);  // zuletzt: erst dann gilt der Kopf
  } else if (!cdj_ring_gueltig(r)) {
    std::fprintf(stderr, "%s: Kopf ungültig (Magic, Version, Rate, Kanäle oder Kapazität)\n", pfad);
    munmap(p, CDJ_RING_BYTES);
    return nullptr;
  }
  if (mlock(p, CDJ_RING_BYTES) != 0) std::perror("mlock Ring");
  std::fprintf(stderr, "Ring %s %s, w=%llu\n", pfad, neu ? "angelegt" : "fortgesetzt", (unsigned long long)r->w);
  return r;
}

// Legt den Hüllkurven-Ring an (§6.2) oder öffnet einen vorhandenen gültigen; nullptr mit Meldung sonst. Ohr ist nicht
// lebenswichtig: ein Fehlschlag ist kein Abbruch des Kerns, der Kern läuft dann ohne Hüllkurven-Ring weiter.
// The file holds the main block plus the extension block of CDJ_HUELLEN_ZUSATZ channels. A shorter file of the main block plus k whole extension
// channels (k = 0: the ring from before the extension) with a valid header is grown in place: the main block is not changed, so a reader of the 16
// channels keeps reading the same bytes; when the extension count of the header differs, the whole extension block is cleared (the stride changed); the header field n_zusatz (reserve[0]) is set last, after the new bytes exist (zero). The same field is set
// on a full-size file that does not carry it yet (a grow that stopped half way). Any other size is refused and the file is left as it is.
cdj_huellen_kopf* oeffne_huellen_pfad(const char* pfad) {
  int fd = open(pfad, O_RDWR | O_CREAT, 0600);
  if (fd < 0) { std::perror(pfad); return nullptr; }
  struct stat st;
  fstat(fd, &st);
  const bool neu = st.st_size == 0;
  constexpr off_t haupt = (off_t)CDJ_HUELLEN_BYTES_HAUPT, voll = (off_t)CDJ_HUELLEN_BYTES, kanal = (off_t)CDJ_HUELLEN_CAP * 64;
  const bool kurz = st.st_size >= haupt && st.st_size < voll && (st.st_size - haupt) % kanal == 0;
  if (!neu && !kurz && st.st_size != voll) {
    std::fprintf(stderr, "%s hat %lld Bytes statt %zu: kein Hüllkurven-Ring der Version 1\n", pfad,
                 (long long)st.st_size, CDJ_HUELLEN_BYTES);
    close(fd);
    return nullptr;
  }
  if (!neu) {   // the header is checked before the file is touched: a foreign file of a fitting size stays as it is
    cdj_huellen_kopf kopf;
    if (pread(fd, &kopf, sizeof kopf, 0) != (ssize_t)sizeof kopf || !cdj_huellen_gueltig(&kopf)) {
      std::fprintf(stderr, "%s: Kopf ungültig (Magic, Version, Rate, Kanäle oder Kapazität)\n", pfad);
      close(fd);
      return nullptr;
    }
  }
  if ((neu || kurz) && ftruncate(fd, voll) != 0) { std::perror("ftruncate"); close(fd); return nullptr; }
  void* p = mmap(nullptr, CDJ_HUELLEN_BYTES, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
  close(fd);
  if (p == MAP_FAILED) { std::perror("mmap"); return nullptr; }
  auto* h = (cdj_huellen_kopf*)p;
  if (neu) {
    cdj_huellen_init(h);
  } else if (h->reserve[0] != CDJ_HUELLEN_ZUSATZ) {
    std::fprintf(stderr, "envelope ring %s grown from %u to %u extension channels\n", pfad, h->reserve[0], CDJ_HUELLEN_ZUSATZ);
    // the stride of the extension block changes: its old records would read as other channels, so the whole block is cleared. The main block stays.
    std::memset((char*)p + CDJ_HUELLEN_BYTES_HAUPT, 0, CDJ_HUELLEN_BYTES - CDJ_HUELLEN_BYTES_HAUPT);
    std::atomic_thread_fence(std::memory_order_release);   // the new length and the cleared block exist before the header names the count
    h->reserve[0] = CDJ_HUELLEN_ZUSATZ;
  }
  if (mlock(p, CDJ_HUELLEN_BYTES) != 0) std::perror("mlock Hüllkurven-Ring");
  std::fprintf(stderr, "Hüllkurven-Ring %s %s, w=%llu\n", pfad, neu ? "angelegt" : "fortgesetzt",
               (unsigned long long)cdj_lade(&h->w));
  return h;
}

cdj_huellen_kopf* oeffne_huellen(const char* inst) {
  char ordner[128], pfad[160];
  cdj_shm_ordner(ordner, sizeof ordner, inst);
  if (mkdir(ordner, 0700) != 0 && errno != EEXIST) { std::perror(ordner); return nullptr; }
  std::snprintf(pfad, sizeof pfad, "%s/huellen", ordner);
  return oeffne_huellen_pfad(pfad);
}

// Live tap ring (INTERFACES 6.6). It holds no history worth keeping: a file of another size or header is made anew; a valid one is reused (its
// write counters go on, so a reader sees no jump back). The pages are faulted in and locked here, never in the callback.
cdj_scope_head* open_scope_ring(const char* inst) {
  char ordner[128], pfad[160];
  cdj_shm_ordner(ordner, sizeof ordner, inst);
  if (mkdir(ordner, 0700) != 0 && errno != EEXIST) { std::perror(ordner); return nullptr; }
  std::snprintf(pfad, sizeof pfad, "%s/scope", ordner);
  int fd = open(pfad, O_RDWR | O_CREAT, 0600);
  if (fd < 0) { std::perror(pfad); return nullptr; }
  struct stat st;
  fstat(fd, &st);
  const bool fits = st.st_size == (off_t)CDJ_SCOPE_BYTES;
  if (!fits && ftruncate(fd, (off_t)CDJ_SCOPE_BYTES) != 0) { std::perror("ftruncate"); close(fd); return nullptr; }
  void* p = mmap(nullptr, CDJ_SCOPE_BYTES, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
  close(fd);
  if (p == MAP_FAILED) { std::perror("mmap"); return nullptr; }
  auto* h = (cdj_scope_head*)p;
  if (!fits || !cdj_scope_valid(h)) cdj_scope_init(h);
  if (mlock(p, CDJ_SCOPE_BYTES) != 0) std::perror("mlock scope ring");
  std::fprintf(stderr, "Scope ring %s\n", pfad);
  return h;
}

// Scheibe 31: Seitenfehler eines Fadens dieses Prozesses (Felder 10 und 12 von /proc/self/task/<tid>/stat).
bool seitenfehler(int tid, long long& minflt, long long& majflt) {
  char pfad[64], buf[1024];
  std::snprintf(pfad, sizeof pfad, "/proc/self/task/%d/stat", tid);
  FILE* f = std::fopen(pfad, "r");
  if (!f) return false;
  const size_t n = std::fread(buf, 1, sizeof buf - 1, f);
  std::fclose(f);
  buf[n] = '\0';
  const char* p = std::strrchr(buf, ')');  // nach dem Namen (comm) zählen, er darf Leerzeichen enthalten
  if (!p) return false;
  long long feld[12] = {0};
  int k = 0;
  for (const char* q = p + 2; *q && k < 12; ++k) {  // Feld 3 (Zustand) bis Feld 14
    feld[k] = std::atoll(q);
    while (*q && *q != ' ') ++q;
    while (*q == ' ') ++q;
  }
  minflt = feld[7];  // Feld 10
  majflt = feld[9];  // Feld 12
  return k == 12;
}

void hilfe() {
  std::fprintf(stderr, "Aufruf: cypherdj-kern [--konfig kern.toml] [--konfig-pruefen kern.toml] [--pruefmodus] [--start-bpm 60..200] [--udp-port N]"
                       " [--test-last-alle N --test-last-perioden F] [--master <präfix> [--cue <präfix>] [--ton-frei]]"
                       " [--pruef-cue] [--ohne-zustand] [--waechter-ms 0..1000] [--test-lader-ohne-sperre]\n");
}

bool lies_aufruf(int argc, char** argv, Aufruf& a) {
  for (int i = 1; i < argc; ++i) {
    if (!std::strcmp(argv[i], "--konfig") && i + 1 < argc) a.konfig_pfad = argv[++i];
    else if (!std::strcmp(argv[i], "--konfig-pruefen") && i + 1 < argc) a.konfig_pruefen_pfad = argv[++i];
    else if (!std::strcmp(argv[i], "--pruefmodus")) a.pruefmodus_arg = true;
    else if (!std::strcmp(argv[i], "--start-bpm") && i + 1 < argc) a.start_bpm_arg = std::atof(argv[++i]);
    else if (!std::strcmp(argv[i], "--udp-port") && i + 1 < argc) a.udp_port_arg = std::atoi(argv[++i]);
    else if (!std::strcmp(argv[i], "--test-last-alle") && i + 1 < argc) a.last_alle = std::atoi(argv[++i]);
    else if (!std::strcmp(argv[i], "--test-last-perioden") && i + 1 < argc) a.last_perioden = std::atof(argv[++i]);
    else if (!std::strcmp(argv[i], "--master") && i + 1 < argc) a.master = argv[++i];
    else if (!std::strcmp(argv[i], "--cue") && i + 1 < argc) a.cue = argv[++i];
    else if (!std::strcmp(argv[i], "--ton-frei")) a.ton_frei = true;
    else if (!std::strcmp(argv[i], "--pruef-cue")) a.pruef_cue = true;
    else if (!std::strcmp(argv[i], "--ohne-zustand")) a.ohne_zustand = true;
    else if (!std::strcmp(argv[i], "--test-lader-ohne-sperre")) a.ohne_sperre = true;
    else if (!std::strcmp(argv[i], "--waechter-ms") && i + 1 < argc) a.waechter_ms = std::atoi(argv[++i]);
    else return false;
  }
  return true;
}

void registriere_ports(cdj::ArrLader& arr_lader) {
  static const char* NAMEN[4] = {"master_L", "master_R", "cue_L", "cue_R"};
  for (int k = 0; k < 4; ++k) g_aus[k] = jack_port_register(g_client, NAMEN[k], JACK_DEFAULT_AUDIO_TYPE, JackPortIsOutput, 0);
  // Nie gelesen: die Notbahn verbindet ihren stummen Ausgang hierher (--vor) und rechnet so immer vor dem Kern
  g_notbahn_vor = jack_port_register(g_client, "notbahn_vor", JACK_DEFAULT_AUDIO_TYPE, JackPortIsInput, 0);
  if (!g_notbahn_vor)
    std::fprintf(stderr, "Port notbahn_vor nicht angelegt: die Notbahn braucht zwei stehende Zyklen\n");
  // Scheibe 35: Eingang der Hand (§7.1); Teil B3: hand_led, Ausgang der LEDs
  g_hand_led = jack_port_register(g_client, "hand_led", JACK_DEFAULT_MIDI_TYPE, JackPortIsOutput, 0);
  if (!g_hand_led) std::fprintf(stderr, "Port hand_led not created: kern without LED feedback\n");
  g_hand_in = jack_port_register(g_client, "hand_in", JACK_DEFAULT_MIDI_TYPE, JackPortIsInput, 0);
  if (!g_hand_in) std::fprintf(stderr, "Port hand_in nicht angelegt: Kern ohne Controller\n");
  for (int k = 0; k < cdj::EIN_PAARE; ++k)  // I08: Audio-Eingänge; unverbunden liefert JACK Nullen
    for (int s = 0; s < 2; ++s) {
      char name[32];
      std::snprintf(name, sizeof name, "ein_%d_%c", k + 1, s ? 'R' : 'L');
      g_ein[k][s] = jack_port_register(g_client, name, JACK_DEFAULT_AUDIO_TYPE, JackPortIsInput, 0);
    }
  for (int p = 0; p < cdj::MIDI_EIN_PORTS; ++p) {
    char name[32];
    std::snprintf(name, sizeof name, "midi_ein_%d", p + 1);
    g_midi_ein[p] = jack_port_register(g_client, name, JACK_DEFAULT_MIDI_TYPE, JackPortIsInput, 0);
    if (!g_midi_ein[p]) std::fprintf(stderr, "Port %s nicht angelegt: Kern ohne diesen rohen MIDI-Eingang\n", name);
  }
  for (int p = 0; p < cdj::ERZ_MIDI_PORTS; ++p) {
    char name[32];
    std::snprintf(name, sizeof name, "midi_aus_%d", p + 1);
    g_midi_aus[p] = jack_port_register(g_client, name, JACK_DEFAULT_MIDI_TYPE, JackPortIsOutput, 0);
  }
  g_clock = jack_port_register(g_client, "clock", JACK_DEFAULT_MIDI_TYPE, JackPortIsOutput, 0);   // Link and clock task 6: MIDI clock out
  if (!g_clock) std::fprintf(stderr, "Port clock not created: kern without MIDI clock output\n");
  for (int e = 0; e < cdj::PULT_STREAM_RETURNS; ++e)
    for (int s = 0; s < 2; ++s) {
      char name[32];
      std::snprintf(name, sizeof name, "rueck_erz_%d_%c", e + 1, s ? 'R' : 'L');
      g_rueck[e][s] = jack_port_register(g_client, name, JACK_DEFAULT_AUDIO_TYPE, JackPortIsInput, 0);
    }
  for (int a = 0; a < cdj::ARR_WIRT_SLOTS; ++a) {  // D1 K2b (Spec 2.4): Wirt-Slots des Arrangements
    char name[32];
    std::snprintf(name, sizeof name, "arr_midi_%d", a + 1);
    g_arr_midi[a] = jack_port_register(g_client, name, JACK_DEFAULT_MIDI_TYPE, JackPortIsOutput, 0);
    for (int s = 0; s < 2; ++s) {
      std::snprintf(name, sizeof name, "arr_rueck_%d_%c", a + 1, s ? 'R' : 'L');
      g_arr_rueck[a][s] = jack_port_register(g_client, name, JACK_DEFAULT_AUDIO_TYPE, JackPortIsInput, 0);
    }
    if (!g_arr_midi[a] || !g_arr_rueck[a][0] || !g_arr_rueck[a][1])
      std::fprintf(stderr, "Wirt-Slot %d des Arrangements: Ports nicht vollständig angelegt\n", a + 1);
  }
  {  // plan 1.11 T3/T4: effect-host ports; one source of truth: either all 32 (8 hosts x 4) are registered (host_ports_da true) or none is (every pointer null, flag false)
    bool alle = true;
    for (int h = 0; h < cdj::ARR_INS_HOST && alle; ++h)
      for (int s = 0; s < 2 && alle; ++s) {
        char name[32];
        std::snprintf(name, sizeof name, "arr_ins_%d_%c", h + 1, s ? 'R' : 'L');
        g_ins_aus[h][s] = jack_port_register(g_client, name, JACK_DEFAULT_AUDIO_TYPE, JackPortIsOutput, 0);
        if (!g_ins_aus[h][s]) { std::fprintf(stderr, "Effect-host port %s: JACK refused the registration\n", name); alle = false; break; }
        std::snprintf(name, sizeof name, "arr_insret_%d_%c", h + 1, s ? 'R' : 'L');
        g_ins_rueck[h][s] = jack_port_register(g_client, name, JACK_DEFAULT_AUDIO_TYPE, JackPortIsInput, 0);
        if (!g_ins_rueck[h][s]) { std::fprintf(stderr, "Effect-host port %s: JACK refused the registration\n", name); alle = false; }
      }
    if (!alle) {   // a partial set is worth nothing: take back what was registered, so that no pointer is non-null while the flag says "unavailable"
      for (int h = 0; h < cdj::ARR_INS_HOST; ++h)
        for (int s = 0; s < 2; ++s) {
          if (g_ins_aus[h][s]) jack_port_unregister(g_client, g_ins_aus[h][s]);
          if (g_ins_rueck[h][s]) jack_port_unregister(g_client, g_ins_rueck[h][s]);
          g_ins_aus[h][s] = nullptr;
          g_ins_rueck[h][s] = nullptr;
        }
      std::fprintf(stderr, "Effect-host ports (arr_ins_*, arr_insret_*) not fully registered: none kept, no effect hosts in this run\n");
    }
    g_kern->setze_host_ports_da(alle);
    arr_lader.setze_host_da(alle);   // the loader refuses a playback with a host stage as host_fehlt when the ports are not there
    // strand 2 task 3.3: the 16 key ports arr_inskey_<h>_L/R, their own all-or-none set beside the host ports: if JACK refuses any of them none is kept and the host stages run without key
    bool keys = alle;
    for (int h = 0; h < cdj::ARR_INS_HOST && keys; ++h)
      for (int s = 0; s < 2 && keys; ++s) {
        char name[32];
        std::snprintf(name, sizeof name, "arr_inskey_%d_%c", h + 1, s ? 'R' : 'L');
        g_ins_key[h][s] = jack_port_register(g_client, name, JACK_DEFAULT_AUDIO_TYPE, JackPortIsOutput, 0);
        if (!g_ins_key[h][s]) keys = false;
      }
    if (!keys) {
      for (int h = 0; h < cdj::ARR_INS_HOST; ++h)
        for (int s = 0; s < 2; ++s) {
          if (g_ins_key[h][s]) jack_port_unregister(g_client, g_ins_key[h][s]);
          g_ins_key[h][s] = nullptr;
        }
      if (alle) std::fprintf(stderr, "Effect-host key ports (arr_inskey_*) not fully registered: none kept, host stages run without sidechain key\n");
    }
    g_kern->setze_schluessel_ports_da(keys);   // fix B1: /zustand/ins_host schluessel_da
  }
}

}  // namespace programm

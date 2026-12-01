// Keylock threads and their setup, split out of core_deck.cpp (pure move): the keylock preparation, locking and
// scheduling of the worker threads (keylock_*, kl_* helpers) and the keylock status JSON. The deck commands and the
// deck model stay in core_deck.cpp.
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

#include <cypherdj/dsp/values.h>

#include "cypherdj/core.h"

namespace cdj {

namespace sw = cypherdj::stellwerk;
namespace dsp = cypherdj::dsp;

namespace {
DehnerOptionen dehner_optionen(const DeckWerk& w) {
  DehnerOptionen o;
  o.maschine = w.maschine;
  o.bungee_fein = w.bungee_fein;
  return o;
}
}  // namespace

void Kern::setze_keylock_maschine(DehnerMaschine m, bool fein) noexcept {
  decks_->maschine = m;
  decks_->bungee_fein = fein;
}

// Prüfung m5 (Nachprüfung): legt die Dehner an (Allokation, nicht im Callback) und STELLT sie nur bereit; an die Decks
// hängt sie der nächste zyklus() selbst (keylock_uebernehmen), so fasst kein anderer Faden die Decks an. Gilt nur vor dem
// ersten zyklus(): danach, oder während ein anderer Aufruf baut, false und nichts geändert (zur Laufzeit: Deck::keylock,
// Task 3). Läuft der erste Zyklus, während hier gebaut wird, übernimmt ihn der darauf folgende.
bool Kern::setze_keylock_vorgabe(bool an) {
  DeckWerk& w = *decks_;
  int frei = 0;
  if (!w.keylock_stand.compare_exchange_strong(frei, 3, std::memory_order_acq_rel)) {
    std::fprintf(stderr, "Kern: setze_keylock_vorgabe abgelehnt (nur einmal und vor dem Start)\n");
    return false;
  }
  w.keylock_soll = an;
  if (an)
    for (int d = 0; d < KEYLOCK_QUELLEN; ++d)
      if (!w.dehner[d]) w.dehner[d] = dehner_neu(d + 1, dehner_optionen(w));
  w.antrieb_sync = w.maschine == DehnerMaschine::Bungee;
  w.keylock_stand.store(1, std::memory_order_release);
  return true;
}

// Im Callback, am Anfang von zyklus(): eine gestellte Vorgabe an die Decks hängen; sonst ab jetzt sperren. Stand 4
// (keylock_ankuendigen, Betrieb): bleibt offen, bis keylock_bauen 1 (Dehner und Fäden fertig) oder 2 (aus) stellt.
void Kern::keylock_uebernehmen() noexcept {
  DeckWerk& w = *decks_;
  int st = w.keylock_stand.load(std::memory_order_acquire);
  if (st == 0 && w.keylock_stand.compare_exchange_strong(st, 2, std::memory_order_acq_rel)) return;  // nie gestellt: sperren
  if (st != 1) return;  // 2 schon übernommen; 3 setze baut gerade, 4 keylock_bauen baut: in einem späteren Zyklus
  const bool an = w.keylock_soll;
  for (int d = 0; d < DECKS; ++d) {
    if (an && w.dehner[d]) w.deck[d].setze_keylock(w.dehner[d].get(), &w.post[d]);
#ifdef CYPHERDJ_MUTATION_KEYLOCK_UEBERNEHMEN_OHNE_KNOPF
    w.deck[d].keylock(sample_, an);  // Fehlerfall: das späte Anhängen übersieht einen Knopf, der schon aus steht
#else
    w.deck[d].keylock(sample_, an && w.knopf);  // Keylock Task 3: der Regler keylock gilt auch für das späte Anhängen
#endif
  }
  w.keylock_vorgabe = an;
  if (an) w.keylock_ab = sample_;
  w.keylock_stand.store(2, std::memory_order_release);
}

// Task 2.5b (Prüfung F2): im Betrieb entstehen die Dehner NICHT im Startpfad (4 Dehner kosten 263 bis 273 ms, gemessen,
// task-025-pruefung/qualitaet/p_zeit.txt; das wäre Stille nach jedem Start und Neustart). keylock_ankuendigen() vor dem
// ersten Zyklus hält den Platz offen (Stand 4), die Decks spielen bis dahin Varispeed; keylock_bauen() baut danach in
// einem Nicht-Echtzeit-Faden. Prüfung F1: erst Dehner und Fäden, dann die Vorgabe; ist ein Faden nicht anlegbar, gibt es
// KEINEN Dehner an den Decks (Keylock wirklich aus, Laden und Entladen quittieren wie ohne Keylock).
bool Kern::keylock_ankuendigen() {
  int frei = 0;
  if (decks_->keylock_stand.compare_exchange_strong(frei, 4, std::memory_order_acq_rel)) return true;
  std::fprintf(stderr, "Kern: keylock_ankuendigen abgelehnt (nur einmal und vor dem Start)\n");
  return false;
}

// Task 2.5c (Nachprüfung 2.5b): nur den Speicher sperren, den der Bau anlegt, statt mlockall(MCL_CURRENT) (das sperrte
// Stapel fremder Fäden und Arena-Reserven, +74 828 KiB VmLck, und nahm dem mlock des Laders das Budget). Rubber Band legt
// seine Puffer selbst an (malloc, posix_memalign), ihre Adressen kennt nur es; darum: anonyme rw-Bereiche, die der Bau
// neu angelegt oder vergrößert hat (Vergleich von /proc/self/maps vorher und nachher), davon nur die residenten Seiten
// (mincore: was der Bau samt warm() berührt hat), dazu die Stapel der Keylock-Fäden ganz (KEYLOCK_STAPEL je Faden).
namespace {
struct KlBereich {
  uintptr_t a, e;
};
std::vector<KlBereich> kl_anon_rw() {  // rw, ohne Datei (inode 0), ohne Pfad oder [heap]; PROT_NONE-Reserven nicht
  std::vector<KlBereich> v;
  FILE* f = std::fopen("/proc/self/maps", "r");
  if (!f) return v;
  char z[512];
  while (std::fgets(z, sizeof z, f)) {
    unsigned long a = 0, e = 0, off = 0, ino = 0;
    char perm[8] = "", dev[16] = "", pfad[256] = "";
    if (std::sscanf(z, "%lx-%lx %7s %lx %15s %lu %255s", &a, &e, perm, &off, dev, &ino, pfad) < 6) continue;
    if (perm[0] != 'r' || perm[1] != 'w' || ino != 0) continue;
    if (pfad[0] && std::strcmp(pfad, "[heap]") != 0) continue;
    v.push_back({static_cast<uintptr_t>(a), static_cast<uintptr_t>(e)});
  }
  std::fclose(f);
  return v;
}
// residente Seiten in [a, e) sperren; Rückgabe gesperrte Bytes, der erste Fehler in fehler (errno)
uint64_t kl_sperre_resident(uintptr_t a, uintptr_t e, int& fehler) {
  const uintptr_t seite = static_cast<uintptr_t>(sysconf(_SC_PAGESIZE));
  const size_t n = (e - a) / seite;
  std::vector<unsigned char> res(n);
  if (n == 0 || mincore(reinterpret_cast<void*>(a), e - a, res.data()) != 0) return 0;
  uint64_t summe = 0;
  for (size_t i = 0; i < n;) {
    if (!(res[i] & 1)) {
      ++i;
      continue;
    }
    size_t j = i;
    while (j < n && (res[j] & 1)) ++j;
    if (mlock(reinterpret_cast<void*>(a + i * seite), (j - i) * seite) == 0) summe += (j - i) * seite;
    else if (!fehler) fehler = errno;
    i = j;
  }
  return summe;
}
}  // namespace

void Kern::keylock_sperren(const std::vector<KlBereichRoh>& vorher) {
  DeckWerk& w = *decks_;
  int fehler = 0;
  uint64_t summe = 0;
  for (const KlBereich& b : kl_anon_rw()) {
    uintptr_t a = b.a;  // die Teile von b, die vorher kein Bereich deckte (vorher ist nach a sortiert)
    for (const KlBereichRoh& v : vorher) {
      if (v.e <= a || v.a >= b.e) continue;
      if (v.a > a) summe += kl_sperre_resident(a, v.a, fehler);
      a = std::max(a, v.e);
      if (a >= b.e) break;
    }
    if (a < b.e) summe += kl_sperre_resident(a, b.e, fehler);
  }
  KeylockFaeden& f = w.faeden;
  for (int i = 0; i < KEYLOCK_FAEDEN; ++i) {  // Stapel der Keylock-Fäden ganz: Echtzeit-Fäden ohne Seitenfehler
    if (!f.an[i]) continue;
    pthread_attr_t at;
    void* p = nullptr;
    size_t g = 0;
    if (pthread_getattr_np(f.t[i], &at) != 0) continue;
    if (pthread_attr_getstack(&at, &p, &g) == 0) {
      if (mlock(p, g) == 0) summe += g;
      else if (!fehler) fehler = errno;
    }
    pthread_attr_destroy(&at);
  }
  w.keylock_gesperrt = summe;
  w.keylock_sperr_fehler = fehler;
  if (fehler)
    std::fprintf(stderr, "Keylock: Dehner-Speicher nicht ganz sperrbar (%s), %llu KiB gesperrt; der Keylock läuft, ungesperrte "
                         "Seiten können im Arbeits-Thread Seitenfehler kosten (RLIMIT_MEMLOCK prüfen)\n",
                 std::strerror(fehler), static_cast<unsigned long long>(summe >> 10));
  else
    std::fprintf(stderr, "Keylock: %llu KiB gesperrt (Dehner und Stapel der Keylock-Fäden)\n",
                 static_cast<unsigned long long>(summe >> 10));
}

uint64_t Kern::keylock_gesperrt() const noexcept { return decks_->keylock_gesperrt; }
int Kern::keylock_sperr_fehler() const noexcept { return decks_->keylock_sperr_fehler; }

bool Kern::keylock_bauen(int jack_prio, bool sperren) {
  DeckWerk& w = *decks_;
  if (w.keylock_stand.load(std::memory_order_acquire) != 4) {
    std::fprintf(stderr, "Kern: keylock_bauen ohne keylock_ankuendigen, Keylock bleibt aus\n");
    return false;
  }
  std::vector<KlBereichRoh> vorher;
  if (sperren) {
    for (const KlBereich& b : kl_anon_rw()) vorher.push_back({b.a, b.e});
    std::sort(vorher.begin(), vorher.end(), [](const KlBereichRoh& x, const KlBereichRoh& y) { return x.a < y.a; });
  }
  for (int d = 0; d < KEYLOCK_QUELLEN; ++d) w.dehner[d] = dehner_neu(d + 1, dehner_optionen(w));  // liest bis Stand 1 niemand (Fäden noch nicht da)
  bool ein_dehner = false;
  for (const auto& dh : w.dehner) ein_dehner = ein_dehner || dh != nullptr;
  const bool synchron = w.maschine == DehnerMaschine::Bungee;  // Bungee: der Callback fährt alles selbst, kein Faden
#ifdef CYPHERDJ_MUTATION_KEYLOCK_VORGABE_VOR_FAEDEN
  const bool faeden = (keylock_faeden_starten(), true);  // Fehlerfall (Stand 2.5): Vorgabe auch ohne Fäden
#else
  const bool faeden = ein_dehner && (synchron || keylock_faeden_starten());
#endif
  if (!faeden) {
    decks_->faeden.stoppe();
    for (auto& dh : w.dehner) dh.reset();  // kein Faden liest mehr, kein Deck hält sie
    w.keylock_soll = false;
    w.keylock_stand.store(2, std::memory_order_release);
    std::fprintf(stderr, ein_dehner ? "Keylock aus: Fäden nicht anlegbar, Dehner abgebaut, die Decks spielen Varispeed\n"
                                    : "Keylock aus: kein Dehner (ohne Rubber Band gebaut), die Decks spielen Varispeed\n");
    return false;
  }
  if (jack_prio > 0) keylock_prioritaet(jack_prio);
  if (sperren) keylock_sperren(vorher);  // vor dem Anhängen: der Callback liest den Ring erst danach
  w.keylock_soll = true;
  w.antrieb_sync = synchron;
  w.keylock_stand.store(1, std::memory_order_release);  // der nächste Zyklus hängt die Dehner an (keylock_uebernehmen)
  return true;
}

int64_t Kern::keylock_ab() const noexcept { return decks_->keylock_ab; }

bool Kern::keylock_vorgabe() const noexcept { return decks_->keylock_vorgabe; }

void Kern::keylock_vorbereiten() {
  DeckWerk& w = *decks_;
  if (w.faeden.laeuft.load(std::memory_order_acquire)) return;  // Task 2.5: dann tut es der Vorbereiter-Faden
  for (int d = 0; d < KEYLOCK_QUELLEN; ++d)
    if (w.dehner[d]) w.post[d].takt(*w.dehner[d]);
}

void Kern::keylock_fuellen(int deck) {
  DeckWerk& w = *decks_;
  if (w.faeden.laeuft.load(std::memory_order_acquire)) return;  // Task 2.5: dann tut es der Arbeits-Thread
  if (deck >= 1 && deck <= KEYLOCK_QUELLEN && w.dehner[deck - 1]) w.dehner[deck - 1]->fuelle_synchron();
}

// ------------------------------------------------------------------------------------------------ Keylock Task 2.5
// Die Fäden (deck_factory.h KeylockFaeden; Vorlage M3 m3deck.cpp arbeiter und lade_faden): jeder wartet auf seinen Wecker
// (der Callback weckt je Zyklus, keylock_wecken) höchstens KEYLOCK_TAKT_MS und arbeitet dann. Kein Faden fasst ein Deck
// an: der Vorbereiter nur Post und Dehner (StreckPost::takt), der Arbeits-Thread nur seinen Dehner (fuelle_synchron), der
// Wächter nur die Atome des Dehners und die Herzschläge.
namespace {

int64_t kl_jetzt_ns() {
  timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return static_cast<int64_t>(t.tv_sec) * 1000000000LL + t.tv_nsec;
}

// Warten auf den Wecker, höchstens ms; danach den Wecker leeren (mehrfach geweckt = einmal arbeiten).
void kl_warte(sem_t* s, int ms) {
#ifdef CYPHERDJ_MUTATION_KEYLOCK_STOPP_OHNE_WECKEN
  (void)ms;  // Fehlerfall: ohne Frist, und stoppe() weckt nicht: ohne Callback wartet der Faden für immer
  while (sem_wait(s) != 0 && errno == EINTR) {
  }
#else
  timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);  // Prüfung F3: monoton, ein Sprung der Wanduhr verlängert das Warten nicht
  t.tv_nsec += static_cast<long>(ms) * 1000000L;
  while (t.tv_nsec >= 1000000000L) {
    t.tv_nsec -= 1000000000L;
    ++t.tv_sec;
  }
  while (sem_clockwait(s, CLOCK_MONOTONIC, &t) != 0 && errno == EINTR) {
  }
#endif
  while (sem_trywait(s) == 0) {
  }
}

// Wecken aus dem Callback: wartefrei (sem_getvalue liest nur, sem_post blockiert nie); höchstens ein Wecker steht an.
inline void kl_wecke(sem_t* s) noexcept {
  int v = 0;
  if (sem_getvalue(s, &v) == 0 && v > 0) return;
  sem_post(s);
}

void kl_vorbereiter(DeckWerk& w) {
  KeylockFaeden& f = w.faeden;
  while (!f.stop.load(std::memory_order_acquire)) {
    kl_warte(&f.sem[0], KEYLOCK_TAKT_MS);
    if (f.stop.load(std::memory_order_acquire)) break;
    for (int d = 0; d < KEYLOCK_QUELLEN; ++d) {
      if (!w.dehner[d]) continue;
      const uint64_t vor = w.post[d].antwort();
      w.post[d].takt(*w.dehner[d]);
      if (w.post[d].antwort() != vor) kl_wecke(&f.sem[1 + d]);  // neuer Ansatz: der Arbeits-Thread übernimmt sofort
    }
    f.herz[0].fetch_add(1, std::memory_order_relaxed);
  }
}

// Fassung 4.1 Punkt 2 (Pflicht, Nachprüfung N3): fuelle_synchron in JEDEM Takt, auch wenn das Deck steht, leer ist oder
// der Keylock aus ist. Nur so übernimmt und quittiert der Thread die Leer-Epoche (Vertrag 4, 18); der R3 ruht dabei
// trotzdem (die Leer-Epoche hat kein Band, fuelle kehrt nach dem Übernehmen zurück).
void kl_arbeiter(DeckWerk& w, int d) {
  KeylockFaeden& f = w.faeden;
  DehnerBasis& dh = *w.dehner[d];
  while (!f.stop.load(std::memory_order_acquire)) {
    kl_warte(&f.sem[1 + d], KEYLOCK_TAKT_MS);
    if (f.stop.load(std::memory_order_acquire)) break;
    if (f.halte[d].load(std::memory_order_acquire)) continue;  // nur Tests (keylock_test_halte)
#ifdef CYPHERDJ_MUTATION_KEYLOCK_FADEN_HAELT
    if (d == 0 && f.herz[1].load(std::memory_order_relaxed) >= 200) continue;  // Fehlerfall: Deck 1 hält nach rund 1 s an
#endif
#ifdef CYPHERDJ_MUTATION_KEYLOCK_FUELLE_NUR_LAUFEND
    if (!f.spielt[d].load(std::memory_order_relaxed)) continue;  // Fehlerfall: Pflicht verletzt, im Stand kein fuelle
#endif
    dh.fuelle_synchron();
    dh.fuelle_synchron();  // bricht die erste bei wartendem Ansatz ab (stretcher.cpp), übernimmt ihn die zweite gleich
    f.herz[1 + d].fetch_add(1, std::memory_order_relaxed);
  }
}

// Wächter (Fassung 4.1 Punkt 2): ein Arbeits-Thread, der eine vergebene Epoche nicht binnen der Frist quittiert (die Uhr
// läuft ab der letzten Änderung von quittiert_e, nicht ab der letzten Vergabe: neue Ereignisse verlängern sie nicht), und
// ein Vorbereiter ohne Durchgang binnen der Frist. Je Fall eine stderr-Zeile und ein Zähler, eine Entwarnung, wenn er
// wieder läuft. Der Wächter selbst bleibt SCHED_OTHER und ist der einzige Faden des Keylocks, der schreibt (stderr).
void kl_waechter(DeckWerk& w) {
  KeylockFaeden& f = w.faeden;
  constexpr int64_t FRIST = static_cast<int64_t>(KEYLOCK_WAECHTER_FRIST_MS) * 1000000LL;
  struct Offen {
    bool offen = false, gemeldet = false;
    uint32_t q = EPOCHE_KEINE;
    int64_t seit = 0;
  } o[KEYLOCK_QUELLEN];
  uint64_t herz_vor = f.herz[0].load(std::memory_order_relaxed);
  int64_t herz_seit = kl_jetzt_ns();
  bool vor_gemeldet = false;
  while (!f.stop.load(std::memory_order_acquire)) {
    kl_warte(&f.sem[KEYLOCK_FAEDEN - 1], KEYLOCK_WAECHTER_TAKT_MS);
    if (f.stop.load(std::memory_order_acquire)) break;
    f.herz[KEYLOCK_FAEDEN - 1].fetch_add(1, std::memory_order_relaxed);
#ifndef CYPHERDJ_MUTATION_KEYLOCK_OHNE_WAECHTER
    const int64_t jetzt = kl_jetzt_ns();
    for (int d = 0; d < KEYLOCK_QUELLEN; ++d) {
      const DehnerBasis* dh = w.dehner[d].get();
      if (!dh) continue;
      const uint32_t e = dh->epoche(), q = dh->quittiert_e();
      Offen& x = o[d];
      if (e != q) {
        if (!x.offen || x.q != q) {
          x.offen = true;
          x.gemeldet = false;
          x.q = q;
          x.seit = jetzt;
        } else if (!x.gemeldet && jetzt - x.seit > FRIST) {
          x.gemeldet = true;
          f.waechter_meldungen.fetch_add(1, std::memory_order_relaxed);
          std::fprintf(stderr,
                       "Keylock-Wächter: Arbeits-Thread %s %d quittiert seit %lld ms nicht (Epoche %u vergeben, %u "
                       "quittiert); %s\n",
                       "Deck", d + 1, static_cast<long long>((jetzt - x.seit) / 1000000LL), e, q,
                       "Laden und Entladen dieser Quelle warten");
        }
      } else {
        if (x.gemeldet)
          std::fprintf(stderr, "Keylock-Wächter: Arbeits-Thread %s %d quittiert wieder (Epoche %u) nach %lld ms\n",
                       "Deck", d + 1, q, static_cast<long long>((jetzt - x.seit) / 1000000LL));
        x.offen = x.gemeldet = false;
      }
    }
    const uint64_t h = f.herz[0].load(std::memory_order_relaxed);
    if (h != herz_vor) {
      if (vor_gemeldet) std::fprintf(stderr, "Keylock-Wächter: Vorbereiter läuft wieder\n");
      herz_vor = h;
      herz_seit = jetzt;
      vor_gemeldet = false;
    } else if (!vor_gemeldet && jetzt - herz_seit > FRIST) {
      vor_gemeldet = true;
      f.waechter_meldungen.fetch_add(1, std::memory_order_relaxed);
      std::fprintf(stderr, "Keylock-Wächter: Vorbereiter seit %lld ms ohne Durchgang; Ansätze aller Decks warten\n",
                   static_cast<long long>((jetzt - herz_seit) / 1000000LL));
    }
#endif
  }
}

void* kl_faden(void* p) {
  const KeylockFaeden::Start& s = *static_cast<const KeylockFaeden::Start*>(p);
  DeckWerk& w = *static_cast<DeckWerk*>(s.werk);
  char name[32];  // Namen bis 15 Zeichen (pthread_setname_np)
  if (s.platz == 0) {
    std::snprintf(name, sizeof name, "kl-vorbereiter");
    pthread_setname_np(pthread_self(), name);
    kl_vorbereiter(w);
  } else if (s.platz <= KEYLOCK_QUELLEN) {
    std::snprintf(name, sizeof name, "kl-arbeit-%d", s.platz);
    pthread_setname_np(pthread_self(), name);
    kl_arbeiter(w, s.platz - 1);
  } else {
    std::snprintf(name, sizeof name, "kl-waechter");
    pthread_setname_np(pthread_self(), name);
    kl_waechter(w);
  }
  return nullptr;
}

const char* kl_name(int platz, char* b, size_t n) {
  if (platz == 0) std::snprintf(b, n, "Vorbereiter");
  else if (platz <= DECKS) std::snprintf(b, n, "Arbeits-Thread Deck %d", platz);
  else std::snprintf(b, n, "Wächter");
  return b;
}

}  // namespace

bool Kern::keylock_faeden_starten() {
  DeckWerk& w = *decks_;
  KeylockFaeden& f = w.faeden;
  if (f.laeuft.load(std::memory_order_acquire)) return true;
  bool ein_dehner = false;
  for (const auto& dh : w.dehner) ein_dehner = ein_dehner || dh != nullptr;
  if (!ein_dehner) return false;  // Keylock aus oder Stub: nichts zu fahren
  f.stop.store(false, std::memory_order_release);
  pthread_attr_t at;
  pthread_attr_init(&at);
  pthread_attr_setstacksize(&at, KEYLOCK_STAPEL);
  bool ok = true;
  for (int i = 0; i < KEYLOCK_FAEDEN && ok; ++i) {
    if (i >= 1 && i <= KEYLOCK_QUELLEN && !w.dehner[i - 1]) continue;
    f.start[i] = {&w, i};
    const int r = pthread_create(&f.t[i], &at, kl_faden, &f.start[i]);
    if (r != 0) {
      char b[48];
      std::fprintf(stderr, "Keylock: %s nicht anlegbar (%s), keine Keylock-Fäden\n", kl_name(i, b, sizeof b), std::strerror(r));
      ok = false;
    } else {
      f.an[i] = true;
    }
  }
  pthread_attr_destroy(&at);
  if (!ok) {
    f.stoppe();
    return false;
  }
  f.laeuft.store(true, std::memory_order_release);
  return true;
}

// Vertrag 12: SCHED_FIFO mit JACK-Priorität − 5 für Vorbereiter und Arbeits-Threads (der Wächter bleibt SCHED_OTHER).
int Kern::keylock_prioritaet(int jack_prio) {
  KeylockFaeden& f = decks_->faeden;
  if (!f.laeuft.load(std::memory_order_acquire) || jack_prio <= 0) return 0;
  sched_param sp{};
  sp.sched_priority = std::max(1, jack_prio - 5);
  int fehl = 0, gesetzt = 0;
  for (int i = 0; i <= KEYLOCK_QUELLEN; ++i) {
    if (!f.an[i]) continue;
    const int r = pthread_setschedparam(f.t[i], SCHED_FIFO, &sp);
#ifdef CYPHERDJ_MUTATION_KEYLOCK_PRIO_STILL
    (void)r;  // Fehlerfall: das Scheitern wird verschluckt
    continue;
#endif
    if (r != 0) {
      ++fehl;
      char b[48];
      std::fprintf(stderr, "Keylock: %s ohne SCHED_FIFO %d (JACK %d): %s; läuft mit SCHED_OTHER weiter\n",
                   kl_name(i, b, sizeof b), sp.sched_priority, jack_prio, std::strerror(r));
    } else {
      ++gesetzt;
    }
  }
  f.prio_fehler.fetch_add(static_cast<uint64_t>(fehl), std::memory_order_relaxed);
  if (gesetzt)
    std::fprintf(stderr, "Keylock: %d Fäden (Vorbereiter, Arbeits-Threads) SCHED_FIFO %d (JACK %d)\n", gesetzt,
                 sp.sched_priority, jack_prio);
  return fehl;
}

void Kern::keylock_faeden_stoppen() {
  if (decks_) decks_->faeden.stoppe();
}

bool Kern::keylock_faeden_laufen() const noexcept { return decks_->faeden.laeuft.load(std::memory_order_acquire); }
uint64_t Kern::keylock_prio_fehler() const noexcept {
  return decks_->faeden.prio_fehler.load(std::memory_order_relaxed);
}
uint64_t Kern::keylock_waechter_meldungen() const noexcept {
  return decks_->faeden.waechter_meldungen.load(std::memory_order_relaxed);
}

bool Kern::keylock_faden_sched(int platz, int& politik, int& prio) const noexcept {
  const KeylockFaeden& f = decks_->faeden;
  if (platz < 0 || platz >= KEYLOCK_FAEDEN || !f.an[platz]) return false;
  sched_param sp{};
  if (pthread_getschedparam(f.t[platz], &politik, &sp) != 0) return false;
  prio = sp.sched_priority;
  return true;
}

void Kern::keylock_test_halte(int deck, bool an) noexcept {
  if (deck >= 1 && deck <= KEYLOCK_QUELLEN) decks_->faeden.halte[deck - 1].store(an, std::memory_order_release);
}

// Im Callback am Ende jedes Zyklus (core.cpp): Vorbereiter und Arbeits-Threads wecken (wartefrei, keine Allokation).
void Kern::keylock_wecken() noexcept {
  KeylockFaeden& f = decks_->faeden;
  if (!f.laeuft.load(std::memory_order_acquire)) return;
#ifdef CYPHERDJ_MUTATION_KEYLOCK_FUELLE_NUR_LAUFEND
  for (int d = 0; d < DECKS; ++d)
    f.spielt[d].store(decks_->deck[d].laeuft() && decks_->deck[d].keylock_an(), std::memory_order_relaxed);
#endif
  for (int i = 0; i <= KEYLOCK_QUELLEN; ++i) kl_wecke(&f.sem[i]);  // ohne Blick auf an[] (schreibt nur der startende Faden)
}

// Bungee S2: statt der Fäden fährt der Callback Post (ansetzen, Erneuerung) und Dehner (fuelle_synchron) aller Quellen am Ende
// jedes Zyklus selbst, in derselben Reihenfolge wie Vorbereiter und Arbeits-Thread (takt, dann füllen). Gelesen wird nur, was der
// Callback selbst gesetzt hat (keylock_vorgabe, nach dem Acquire von keylock_stand in keylock_uebernehmen).
static int64_t antrieb_ns() noexcept {
  timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return static_cast<int64_t>(t.tv_sec) * 1000000000 + t.tv_nsec;
}

void Kern::keylock_antrieb() noexcept {
  DeckWerk& w = *decks_;
  if (!w.keylock_vorgabe || !w.antrieb_sync) return;
#ifdef CYPHERDJ_MUTATION_KEIN_ANTRIEB
  return;  // Fehlerfall: niemand treibt die Dehner, der Ring wird nie hörbar
#endif
  const int64_t t0 = antrieb_ns();
  int ansaetze = 0, angeboten = 0;  // übernommen / wartend angeboten (Kontrolle des Sturms: 6 im selben Zyklus)
  // Bungee S3: ein Ansatz kostet den ganzen Vorlauf auf einmal (reset, Preroll, Ring leer). Der Knopf keylock setzt alle sechs
  // Quellen im selben Zyklus an (gemessen 4674 µs, s3b-sturm-bungee-20261009-165216). Darum höchstens ANSATZ_JE_ZYKLUS Ansätze
  // je Zyklus; die übrigen bleiben wartend und kommen im nächsten Zyklus (ANSATZ_FRIST deckt 16 Zyklen).
  constexpr int ANSATZ_JE_ZYKLUS = 2;
  for (int d = 0; d < KEYLOCK_QUELLEN; ++d) {
    if (!w.dehner[d]) continue;
    w.post[d].takt(*w.dehner[d]);
    if (w.dehner[d]->ansatz_wartet()) {
      ++angeboten;
#ifndef CYPHERDJ_MUTATION_KEIN_ANSATZ_LIMIT
      if (ansaetze >= ANSATZ_JE_ZYKLUS) continue;
#endif
      ++ansaetze;
    }
    w.dehner[d]->fuelle_synchron();
  }
  if (ansaetze) {
    ++w.antrieb_zyklen_mit_ansatz;
    w.antrieb_ansaetze_n += static_cast<uint64_t>(ansaetze);
  }
  if (angeboten > w.antrieb_ansaetze_max) w.antrieb_ansaetze_max = angeboten;
  w.antrieb_kosten.rein(antrieb_ns() - t0);
}

std::string Kern::keylock_schluss_json() const {
  const DeckWerk& w = *decks_;
  std::string o = "{\"keylock\":{\"quellen\":[";
  char b[512];
  for (int q = 0; q < KEYLOCK_QUELLEN; ++q) {
    const DehnerBasis* d = w.dehner[q].get();
    if (!d) {
      std::snprintf(b, sizeof b, "%snull", q ? "," : "");
    } else {
      const DehnerKosten& k = d->kosten_render();
      std::snprintf(b, sizeof b,
                    "%s{\"q\":%d,\"render_n\":%llu,\"render_p50_us\":%.0f,\"render_p99_us\":%.0f,\"render_p999_us\":%.0f,\"render_max_us\":%.1f,"
                    "\"ring_voll\":%llu,\"epoche\":%u,\"quittiert\":%u,\"herz\":%llu}",
                    q ? "," : "", q + 1, (unsigned long long)k.n, k.quantil_us(0.5), k.quantil_us(0.99), k.quantil_us(0.999), k.max_ns / 1e3,
                    (unsigned long long)d->ring_voll(), d->epoche(), d->quittiert_e(),
                    (unsigned long long)w.faeden.herz[1 + q].load(std::memory_order_relaxed));
    }
    o += b;
  }
  o += "],\"leser\":[";
  for (int q = 0; q < KEYLOCK_QUELLEN; ++q) {
    const StreckLeser* l = &w.deck[q].keylock_leser();
    std::snprintf(b, sizeof b,
                  "%s{\"q\":%d,\"unterlauf\":%llu,\"hart\":%llu,\"verpasst\":%llu,\"aufgegeben\":%llu,\"gelesen\":%llu,"
                  "\"kurz\":%llu}",
                  q ? "," : "", q + 1, (unsigned long long)l->unterlauf_n(), (unsigned long long)l->hart_n(),
                  (unsigned long long)l->verpasst_n(), (unsigned long long)l->aufgegeben_n(),
                  (unsigned long long)l->gelesen(), (unsigned long long)l->kurz_n());
    o += b;
  }
  // Bungee S3: der Antrieb je Zyklus (alle Quellen zusammen) und die Ansätze je Zyklus
  const DehnerKosten& ak = w.antrieb_kosten;
  std::snprintf(b, sizeof b,
                "],\"antrieb\":{\"n\":%llu,\"p50_us\":%.0f,\"p99_us\":%.0f,\"p999_us\":%.0f,\"max_us\":%.1f,"
                "\"ansaetze_n\":%llu,\"zyklen_mit_ansatz\":%llu,\"ansaetze_max_zyklus\":%d}",
                (unsigned long long)ak.n, ak.quantil_us(0.5), ak.quantil_us(0.99), ak.quantil_us(0.999), ak.max_ns / 1e3,
                (unsigned long long)w.antrieb_ansaetze_n, (unsigned long long)w.antrieb_zyklen_mit_ansatz,
                w.antrieb_ansaetze_max);
  o += b;
  std::snprintf(b, sizeof b, ",\"waechter\":%llu,\"prio_fehler\":%llu}}",
                (unsigned long long)w.faeden.waechter_meldungen.load(std::memory_order_relaxed),
                (unsigned long long)w.faeden.prio_fehler.load(std::memory_order_relaxed));
  o += b;
  return o;
}

DehnerBasis* Kern::keylock_dehner(int deck) const noexcept {
  return deck >= 1 && deck <= KEYLOCK_QUELLEN ? decks_->dehner[deck - 1].get() : nullptr;
}

}  // namespace cdj

// Plan MVP 2 Scheibe 2 Task 4: Mitschnitt (REC auf C) im Kern. Prüfklick Z1 auf erz/1 (Befehl::KLICK, an 1, pfad
// "erz/1") ab Beat 0; REC 1 Takt (Befehl::MITSCHNITT) bei Beat ≈ 2 setzt ab_beat auf 4 (nächstes Vielfaches von
// 4 · 1 Beats), ab_sample 90 000. Der Puffer muss bitgleich sein mit einem frischen cdj::Klick, der über
// [90 000, 180 000) in Blöcken zu 256 gerendert wird (wie kern35::N; erz/1 trägt in diesem Test nur den Klick, kein
// Strudel-Strom). Fehlerfall test_kern_mitschnitt_mutation (Einsatz am Blockanfang statt ab_sample) scheitert:
// Versatz 90 000 mod 256 = 144 Samples. Dazu Stop Cypher, Tempo ≠ 128 und Überlappung (§16.2 Gründe).
// Kanal-Export Task 1 (K1..K7): the recorder takes its signal from a source (Mitschnitt::abgriff): the four container strips behind the
// fader and the inserts (before the crossfader), or the master behind the limiter, aligned by Mitschnitt::versatz. See the cases at the end.
#include <cstdlib>
#include <new>

#include "arr_run.h"
#include "cypherdj/eq.h"
#include "cypherdj/click.h"
#include "cypherdj/loop.h"
#include "cypherdj/capture.h"
#include "core35.h"

bool g_waechter = false;
static long g_allokationen = 0;   // K7: allocations inside Kern::zyklus() while the watch is on
void* operator new(std::size_t n) {
  if (g_waechter) ++g_allokationen;
  void* p = std::malloc(n ? n : 1);
  if (!p) throw std::bad_alloc();
  return p;
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, std::size_t) noexcept { std::free(p); }

using namespace k35;

static cdj::Mitschnitt* neuer_mitschnitt(int takte) {  // Scheibe 3: Länge in Beats = 4 · takte
  auto* mt = new cdj::Mitschnitt();
  std::snprintf(mt->name, sizeof mt->name, "rec1");
  mt->beats = 4 * takte;
  mt->frames = (int64_t)mt->beats * SPB;
  mt->daten.assign((size_t)mt->frames * 2, -999.0f);
  return mt;
}

// ---- Kanal-Export Task 1: the source of the recorder ---------------------------------------------------------------------------------------------------------------------------
namespace {
struct Auf {                       // one finished recording of the harness
  std::vector<float> daten;        // L R interleaved, `frames` frames
  int status = -1;                 // /e/mitschnitt status
  bool abgebrochen = false;
  int32_t versatz = -1;
  int64_t ab_sample = -1;
  long allokationen = 0;
};
int64_t erster_ungleich_null(const std::vector<float>& d) {   // frame index of the first left value that is not 0, else -1
  for (size_t i = 0; i < d.size(); i += 2)
    if (d[i] != 0.0f) return static_cast<int64_t>(i / 2);
  return -1;
}
float spitze_links(const std::vector<float>& d) {
  float m = 0.0f;
  for (size_t i = 0; i < d.size(); i += 2) m = std::max(m, std::fabs(d[i]));
  return m;
}
void klick_an(Lauf& x, const char* pfad) {
  auto b = x.neu(cdj::Befehl::KLICK, "andreas");
  std::snprintf(b.pfad, sizeof b.pfad, "%s", pfad);
  b.an = 1;
  x.sende(b);
}
// 4 beats from `abgriff`, requested at beat ~2 (so the window is beats 4..8, sample 90000..180000); the click of `pfad` runs from the start. watch: K7
Auf nimm(Lauf& x, int8_t abgriff, bool wache = false, int64_t anfrage = 2 * SPB, int64_t bis = 12 * SPB) {
  x.zyklen(anfrage);
  const size_t vorher = x.alle(cdj::Ereignis::MITSCHNITT).size();
  cdj::Mitschnitt* mt = neuer_mitschnitt(1);
  mt->abgriff = abgriff;
  auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
  r.nr = 1;
  r.zeiger = mt;
  x.sende(r);
  x.bewachen = wache;
  g_allokationen = 0;
  x.zyklen(bis);
  x.bewachen = false;
  Auf a;
  std::vector<cdj::Ereignis> mev;   // the events of this recording: those after the ones the run held before (a freed buffer's address is reused, so the pointer alone does not tell)
  const auto alle_mev = x.alle(cdj::Ereignis::MITSCHNITT);
  for (size_t i = vorher; i < alle_mev.size(); ++i) mev.push_back(alle_mev[i]);
  PRUEF(mev.size() == 1 && mev[0].zeiger == mt);
  a.status = mev.empty() ? -1 : mev[0].status;
  a.abgebrochen = mt->abgebrochen;
  a.versatz = mt->versatz;
  a.ab_sample = mt->ab_sample;
  a.allokationen = g_allokationen;
  a.daten = mt->daten;
  if (mt->gefuellt != mt->frames) std::printf("nimm: abgriff %d gefuellt %lld of %lld, status %d\n", (int)abgriff, (long long)mt->gefuellt, (long long)mt->frames, a.status);
  PRUEF(mt->gefuellt == mt->frames);
  delete mt;
  return a;
}
float pegel_db(const Lauf& x, const char* kanal, int64_t von, int64_t bis) {   // the largest /pegel report with a sample in [von, bis]
  float w = -1000.0f;
  for (const auto& e : x.alle(cdj::Ereignis::PEGEL, kanal))
    if (e.sample >= von && e.sample <= bis) w = std::max(w, e.pegel[0]);
  return w;
}
}  // namespace

// K6 fixture: a playback (live head flag) whose group 1 leads into DJ channel `dj`; track 1 carries an EQ insert (silent audio, so the playback has a delay compensation), track 2 holds
// an impulse on its first frame at clip start beat `von`. Loaded like test_arr_dj_kanal does it.
static void lade_modul(arr35::Lauf& x, int dj, double von) {
  const int64_t FR = 400000;
  const std::string stumm = x.ordner.audio('a', FR, 0.0f), imp = x.ordner.impuls('b', FR);
  const std::string spur1 = "{\"nr\":1,\"art\":\"audio\",\"ausgang\":{\"art\":\"gruppe\",\"nr\":1},\"clips\":[" + x.ordner.clip("c1", 0.0, 16.0, stumm, FR) +
                            "],\"chain\":[{\"art\":\"eq\",\"slot\":1}]}";
  const std::string spur2 = "{\"nr\":2,\"art\":\"audio\",\"ausgang\":{\"art\":\"gruppe\",\"nr\":1},\"clips\":[" + x.ordner.clip("c2", von, 4.0, imp, FR) + "]}";
  x.ordner.roh(1, "{\"format\":\"cypherdj-arr/4\",\"nr\":1,\"spuren\":[" + spur1 + "," + spur2 + "],\"live\":true,\"gruppen\":[{\"nr\":1,\"ausgang\":{\"art\":\"dj\",\"nr\":" + std::to_string(dj) + "}}]}");
  cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(x.ordner.pfad, 1, x.cache);
  if (!e.snap) std::fprintf(stderr, "K6 load: %s %s\n", e.grund.c_str(), e.meldung.c_str());
  PRUEF(e.snap != nullptr);
  if (!e.snap) return;
  cdj::Befehl b = x.neu(cdj::Befehl::ARR_LADEN, "andreas");
  b.zeiger = e.snap.release();
  b.arr_nr = 1;
  x.sende(b);
}

static void kanal_export_faelle(const std::string& ab_pfad) {
  using cdj::MITSCHNITT_CONTAINER1;
  const auto tap_von_platz = [](int n) { return static_cast<int8_t>(MITSCHNITT_CONTAINER1 + n - 1); };   // place n (1 based) to its tap code
  using cdj::MITSCHNITT_MASTER;
  {  // K7 positive control: the counter sees an allocation made while the watch is on
    g_allokationen = 0;
    g_waechter = true;
    auto* probe = new int(7);
    g_waechter = false;
    PRUEF(g_allokationen == 1);
    delete probe;
  }
  int64_t index_container = -2;
  {  // K1 container/1 behind the fader: fader at the minimum -> exact zeros
    Lauf x(ab_pfad, nullptr);
    PRUEF(x.kern->regler_setzen("pad/1/fader", -200.0f));   // the default of a strip is down, too; set so the case does not lean on it
    klick_an(x, "pad/1");
    const Auf a = nimm(x, tap_von_platz(3));
    int nicht_null = 0;
    for (float v : a.daten) nicht_null += v != 0.0f;
    std::printf("K1 fader down: %d values != 0 of %zu, status %d\n", nicht_null, a.daten.size(), a.status);
    PRUEF(a.status == 0 && !a.abgebrochen && a.daten.size() == static_cast<size_t>(4 * SPB) * 2);
    PRUEF(nicht_null == 0);
  }
  {  // K1 and K7: fader at unity. The first value != 0 sits exactly on the click, the peak equals the /pegel peak of deck/1 within 0.01 dB; 0 allocations over the whole recording
    Lauf x(ab_pfad, nullptr);
    PRUEF(x.kern->regler_setzen("pad/1/fader", 0.0f));
    klick_an(x, "pad/1");
    const Auf a = nimm(x, tap_von_platz(3), true);
    index_container = erster_ungleich_null(a.daten);
    const float sp = spitze_links(a.daten);
    const float pegel = pegel_db(x, "pad/1", a.ab_sample, a.ab_sample + 4 * SPB);
    std::printf("K1 unity: first frame != 0 at %lld (click on the first frame of the window), peak %.4f = %.3f dB, /pegel %.3f dB, allocations %ld\n",
                (long long)index_container, sp, 20.0 * std::log10(sp), pegel, a.allokationen);
    PRUEF(a.status == 0 && !a.abgebrochen && a.ab_sample == 4 * SPB && a.versatz == 0);
    PRUEF(index_container == 0);   // the click of beat 4 is on the grid at sample 90000 = ab_sample
    PRUEF(sp > 0.1f && std::fabs(20.0 * std::log10(sp) - pegel) <= 0.01);
    PRUEF(a.allokationen == 0);   // K7
  }
  {  // K2 behind the insert: a compressor with make-up on deck/1 changes the recording against the same run without it
    Auf ohne, mit;
    for (int lauf = 0; lauf < 2; ++lauf) {
      Lauf x(ab_pfad, nullptr);
      PRUEF(x.kern->regler_setzen("deck/1/fader", 0.0f));
      if (lauf == 1) {
        PRUEF(x.kern->regler_setzen("deck/1/komp/an", 1.0f));
        PRUEF(x.kern->regler_setzen("deck/1/komp/schwelle", -30.0f));
        PRUEF(x.kern->regler_setzen("deck/1/komp/ratio", 4.0f));
        PRUEF(x.kern->regler_setzen("deck/1/komp/makeup", 6.0f));
      }
      klick_an(x, "deck/1");
      (lauf ? mit : ohne) = nimm(x, MITSCHNITT_CONTAINER1);
    }
    float groesste = 0.0f;
    PRUEF(ohne.daten.size() == mit.daten.size());
    for (size_t i = 0; i < ohne.daten.size() && i < mit.daten.size(); ++i) groesste = std::max(groesste, std::fabs(ohne.daten[i] - mit.daten[i]));
    std::printf("K2 insert: largest difference with / without the compressor %.6f\n", groesste);
    PRUEF(groesste > 1e-6f);
  }
  {  // K3 sleeping strip: deck/2 is loud (click), deck/1 has no input. First container/2 is recorded (its last block, with the click of beat 8, stays in the tap buffer), then container/1:
     // exact zeros, not the neighbour (a sleeping strip writes nothing into the shared strip output, so the tap has to be cleared).
    Lauf x(ab_pfad, nullptr);
    PRUEF(x.kern->regler_setzen("deck/2/fader", 0.0f));
    klick_an(x, "deck/2");
    const Auf nachbar = nimm(x, MITSCHNITT_CONTAINER1 + 1);                                  // beats 4..8
    const Auf a = nimm(x, MITSCHNITT_CONTAINER1, false, 12 * SPB + N, 22 * SPB);            // beats 16..20 (ab_beat is the next multiple of 4 after beat 12)
    int nicht_null = 0;
    for (float v : a.daten) nicht_null += v != 0.0f;
    std::printf("K3 sleeping strip: %d values != 0 of %zu (neighbour container/2 peak %.3f, container/1 window from %lld)\n", nicht_null, a.daten.size(), spitze_links(nachbar.daten),
                (long long)a.ab_sample);
    PRUEF(spitze_links(nachbar.daten) > 0.1f);   // positive control: the neighbour was recorded loud in the same run
    PRUEF(a.status == 0 && a.ab_sample == 16 * SPB && nicht_null == 0);
  }
  {  // K4 master behind the limiter, on the beat as it is heard: versatz = limiter look-ahead + channel latency, the click of beat 4 lands on the first frame
    Lauf x(ab_pfad, nullptr);
    const int soll_versatz = x.kern->mixer().limiter_vorhalt() + x.kern->mixer().kanal_latenz();
    PRUEF(x.kern->mixer().limiter_vorhalt() > 0);
    PRUEF(x.kern->regler_setzen("pad/1/fader", 0.0f));
    klick_an(x, "pad/1");
    const Auf a = nimm(x, MITSCHNITT_MASTER, true);
    const int64_t i0 = erster_ungleich_null(a.daten);
    std::printf("K4 master: versatz %d (limiter %d + channel %d), first frame != 0 at %lld, abgebrochen %d, allocations %ld\n", a.versatz, x.kern->mixer().limiter_vorhalt(),
                x.kern->mixer().kanal_latenz(), (long long)i0, (int)a.abgebrochen, a.allokationen);
    PRUEF(a.versatz == soll_versatz);
    PRUEF(a.status == 0 && !a.abgebrochen);
    PRUEF(i0 == 0 && i0 == index_container);
    PRUEF(a.allokationen == 0);   // K7
  }
  {  // K5 (R-P1) recorders of different sources run at once: container/2 and the master. Both are accepted and come back done, each with its own buffer
    Lauf x(ab_pfad, nullptr);
    x.zyklen(2 * N);
    cdj::Mitschnitt* m1 = neuer_mitschnitt(1);
    m1->abgriff = MITSCHNITT_CONTAINER1 + 1;
    auto r1 = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
    r1.zeiger = m1;
    const int64_t id1 = x.sende(r1);
    cdj::Mitschnitt* m2 = neuer_mitschnitt(1);
    m2->abgriff = MITSCHNITT_MASTER;
    auto r2 = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
    r2.zeiger = m2;
    const int64_t id2 = x.sende(r2);
    x.zyklen(400000);
    std::printf("K5 two sources at once: receipts %d %d\n", x.quittung(id1, 1) != nullptr, x.quittung(id2, 1) != nullptr);
    PRUEF(x.quittung(id1, 1) != nullptr && x.quittung(id2, 1) != nullptr && x.quittung(id2, 6) == nullptr);
    auto mev = x.alle(cdj::Ereignis::MITSCHNITT);
    PRUEF(mev.size() == 2 && mev[0].status == 0 && mev[1].status == 0);
    PRUEF(m1->gefuellt == m1->frames && m2->gefuellt == m2->frames);
    delete m1;
    delete m2;
  }
  {  // R1 (R-P1) as many strips as the recorder pool holds (record-every-place R2: eight), recorded at once, are each bit-equal to the same strip recorded alone
    constexpr int N = std::min(static_cast<int>(cdj::PULT_PLACES), static_cast<int>(cdj::MITSCHNITT_SLOTS));
    int8_t taps[N];
    const char* strips[N];
    float fader[N];
    for (int i = 0; i < N; ++i) {
      taps[i] = tap_von_platz(i + 1);
      strips[i] = cdj::strip_of_place(i + 1);
      fader[i] = -2.0f * static_cast<float>(i);
    }   // different gains: a mix-up of two buffers cannot stay unseen
    auto lauf_mit = [&](const bool zusammen, const int nur, Auf* aus) {
      Lauf x(ab_pfad, nullptr);
      for (int i = 0; i < N; ++i) {
        char p[32];
        std::snprintf(p, sizeof p, "%s/fader", strips[i]);
        PRUEF(x.kern->regler_setzen(p, fader[i]));
        klick_an(x, strips[i]);
      }
      x.zyklen(2 * SPB);
      cdj::Mitschnitt* mt[N] = {};
      for (int i = 0; i < N; ++i) {
        if (!zusammen && i != nur) continue;
        mt[i] = neuer_mitschnitt(1);
        mt[i]->abgriff = taps[i];
        auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
        r.nr = 1;
        r.zeiger = mt[i];
        x.sende(r);
      }
      x.zyklen(12 * SPB);
      const auto mev = x.alle(cdj::Ereignis::MITSCHNITT);
      PRUEF(mev.size() == (zusammen ? static_cast<size_t>(N) : 1u));
      for (const auto& e : mev) PRUEF(e.status == 0);
      for (int i = 0; i < N; ++i)
        if (mt[i]) {
          PRUEF(mt[i]->gefuellt == mt[i]->frames);
          aus[i].daten = mt[i]->daten;
          delete mt[i];
        }
    };
    Auf zusammen[N], allein[N];
    lauf_mit(true, -1, zusammen);
    for (int i = 0; i < N; ++i) lauf_mit(false, i, allein);   // each pass fills only its own slot of `allein`: aus[i]
    int falsch = 0;
    for (int i = 0; i < N; ++i) {
      PRUEF(zusammen[i].daten.size() == allein[i].daten.size() && !zusammen[i].daten.empty());
      for (size_t j = 0; j < zusammen[i].daten.size() && j < allein[i].daten.size(); ++j) falsch += zusammen[i].daten[j] != allein[i].daten[j];
      PRUEF(spitze_links(zusammen[i].daten) > 0.05f);
      if (i > 0) PRUEF(spitze_links(zusammen[i].daten) < spitze_links(zusammen[i - 1].daten));   // positive control: the buffers differ with the faders
    }
    std::printf("R1 all places at once: %d values differ from the recordings made alone\n", falsch);
    PRUEF(falsch == 0);
  }
  {  // R2 (R-P2) the tap in front of the fader: a strip with its fader at minus infinity recorded vor_fader holds the signal, bit-equal to the same strip at 0 dB recorded behind the fader; recorded behind the fader it holds zeros
    auto nimm_pfad = [&](const float fader_db, const bool vor) {
      Lauf x(ab_pfad, nullptr);
      PRUEF(x.kern->regler_setzen("pad/1/fader", fader_db));
      klick_an(x, "pad/1");
      x.zyklen(2 * SPB);
      cdj::Mitschnitt* mt = neuer_mitschnitt(1);
      mt->abgriff = MITSCHNITT_CONTAINER1 + 2;
      mt->vor_fader = vor;
      auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
      r.nr = 1;
      r.zeiger = mt;
      x.sende(r);
      x.zyklen(12 * SPB);
      PRUEF(mt->gefuellt == mt->frames);
      Auf a;
      a.daten = mt->daten;
      delete mt;
      return a;
    };
    const Auf zu_vor = nimm_pfad(-200.0f, true), zu_hinter = nimm_pfad(-200.0f, false), auf_hinter = nimm_pfad(0.0f, false), auf_vor = nimm_pfad(0.0f, true);
    int ungleich = 0, nicht_null = 0;
    PRUEF(zu_vor.daten.size() == auf_hinter.daten.size() && !zu_vor.daten.empty());
    for (size_t i = 0; i < zu_vor.daten.size() && i < auf_hinter.daten.size(); ++i) {
      ungleich += zu_vor.daten[i] != auf_hinter.daten[i];
      nicht_null += zu_hinter.daten[i] != 0.0f;
    }
    std::printf("R2 before the fader: %d values differ from the strip at 0 dB behind the fader; behind the closed fader %d values != 0; peak %.4f\n", ungleich, nicht_null, spitze_links(zu_vor.daten));
    PRUEF(spitze_links(zu_vor.daten) > 0.1f);   // positive control: the signal is there
    PRUEF(ungleich == 0 && nicht_null == 0);
    PRUEF(auf_vor.daten == auf_hinter.daten);   // fader at unity: both points read the same thing
  }
  {  // R2b a sleeping strip recorded before its fader holds zeros as well, not the signal of the neighbour that ran in the block before
    Lauf x(ab_pfad, nullptr);
    PRUEF(x.kern->regler_setzen("deck/2/fader", 0.0f));
    klick_an(x, "deck/2");
    const Auf nachbar = nimm(x, MITSCHNITT_CONTAINER1 + 1);
    x.zyklen(12 * SPB + N);
    cdj::Mitschnitt* mt = neuer_mitschnitt(1);
    mt->abgriff = MITSCHNITT_CONTAINER1;
    mt->vor_fader = true;
    auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
    r.nr = 1;
    r.zeiger = mt;
    x.sende(r);
    x.zyklen(22 * SPB);
    PRUEF(spitze_links(nachbar.daten) > 0.1f && mt->gefuellt == mt->frames && spitze_links(mt->daten) == 0.0f);
    delete mt;
  }
  {  // R3 (R-P3) 64 beats at 40 BPM are longer than 60 s: refused zu_lang by the core (receipt 6, the buffer comes back), nothing is cut
    Lauf x(ab_pfad, nullptr);
    auto sn = x.neu(cdj::Befehl::SET_NEU);
    sn.bpm = 40.0;
    x.sende(sn);
    x.zyklen(4 * N);
    cdj::Mitschnitt* mt = new cdj::Mitschnitt();
    std::snprintf(mt->name, sizeof mt->name, "lang");
    mt->beats = 64;
    mt->frames = 64 * SPB;
    mt->daten.assign(static_cast<size_t>(cdj::mitschnitt_max_frames(64)) * 2, 0.0f);   // a buffer that would hold it: the 60 s rule decides
    auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
    r.nr = 64;
    r.zeiger = mt;
    const int64_t rid = x.sende(r);
    x.zyklen(8 * N);
    const Q* q = x.quittung(rid, 6);
    std::printf("R3 64 beats at 40 BPM: receipt 6 %s\n", q ? q->grund.c_str() : "(none)");
    PRUEF(q && q->grund == "zu_lang" && x.quittung(rid, 1) == nullptr);
    const auto mev = x.alle(cdj::Ereignis::MITSCHNITT);
    PRUEF(mev.size() == 1 && mev[0].status == 1 && mev[0].zeiger == mt);
    delete mt;
    // a buffer that is too small for the tempo of the command (the net sized it at another tempo) is refused as well, not cut
    Lauf y(ab_pfad, nullptr);
    y.zyklen(4 * N);
    cdj::Mitschnitt* kl = neuer_mitschnitt(4);
    kl->daten.assign(static_cast<size_t>(SPB) * 2 * 3, 0.0f);   // 3 beats worth for 16 beats
    auto r2 = y.neu(cdj::Befehl::MITSCHNITT, "andreas");
    r2.nr = 16;
    r2.zeiger = kl;
    const int64_t rid2 = y.sende(r2);
    y.zyklen(8 * N);
    const Q* q2 = y.quittung(rid2, 6);
    PRUEF(q2 && q2->grund == "zu_lang");
    delete kl;
  }
  {  // R4 (R-P3) open length: started on the next bar, ended by rec_ende on a bar line after the command (2.5 bars -> 3 bars); one never ended runs 64 beats
    for (int ende = 0; ende < 2; ++ende) {
      Lauf x(ab_pfad, nullptr);
      x.zyklen(2 * SPB);   // beat 2: the recording starts on the next bar line, beat 4
      cdj::Mitschnitt* mt = new cdj::Mitschnitt();
      std::snprintf(mt->name, sizeof mt->name, "offen");
      mt->offen = true;
      mt->daten.assign(static_cast<size_t>(cdj::mitschnitt_frames_bei(64, 128.0)) * 2, -999.0f);
      auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
      r.nr = 0;
      std::snprintf(r.pfad, sizeof r.pfad, "offen");
      r.zeiger = mt;
      const int64_t rid = x.sende(r);
      int64_t eid = 0;
      if (ende) {
        x.zyklen(14 * SPB);   // beat 14 = 2.5 bars after the start at beat 4
        auto e = x.neu(cdj::Befehl::MITSCHNITT_ENDE, "andreas");
        std::snprintf(e.pfad, sizeof e.pfad, "offen");
        eid = x.sende(e);
        x.zyklen(30 * SPB);
      } else {
        x.zyklen(75 * SPB);
      }
      PRUEF(x.quittung(rid, 1) != nullptr);
      if (ende) PRUEF(x.quittung(eid, 1) != nullptr);
      const auto mev = x.alle(cdj::Ereignis::MITSCHNITT);
      std::printf("R4 open %s: beats %d frames %lld gefuellt %lld ab_beat %.1f events %zu status %d fassung %d\n", ende ? "ended" : "never ended", mt->beats, (long long)mt->frames,
                  (long long)mt->gefuellt, mt->ab_beat, mev.size(), mev.empty() ? -1 : mev[0].status, mev.empty() ? -1 : mev[0].fassung);
      PRUEF(mev.size() == 1 && mev[0].status == 0 && mev[0].zeiger == mt && mt->ab_beat == 4.0);
      const int soll = ende ? 12 : 64;   // 2.5 bars -> 3 bars; never ended -> 64 beats
      PRUEF(mt->beats == soll && mev[0].fassung == soll && mt->frames == soll * SPB && mt->gefuellt == soll * SPB && mt->roh_frames == soll * SPB);
      delete mt;
    }
    // rec_ende of a name that does not run: receipt 6 ausserhalb_bereich
    Lauf z(ab_pfad, nullptr);
    z.zyklen(2 * N);
    auto e = z.neu(cdj::Befehl::MITSCHNITT_ENDE, "andreas");
    std::snprintf(e.pfad, sizeof e.pfad, "keiner");
    const int64_t eid = z.sende(e);
    z.zyklen(4 * N);
    const Q* q = z.quittung(eid, 6);
    PRUEF(q && q->grund == "ausserhalb_bereich");
  }
  {  // R5 the tap in front of the fader sits behind EQ, kill and filter: with them active and the fader closed, the recording equals the strip behind an open fader; it is not the raw strip
    auto nimm_stufen = [&](const float fader_db, const bool vor, const bool stufen) {
      Lauf x(ab_pfad, nullptr);
      PRUEF(x.kern->regler_setzen("pad/1/fader", fader_db));
      if (stufen) {
        PRUEF(x.kern->regler_setzen("pad/1/eq/tief", -30.0f));
        PRUEF(x.kern->regler_setzen("pad/1/eq/mitte", -30.0f));
        PRUEF(x.kern->regler_setzen("pad/1/kill/hoch", 1.0f));
        PRUEF(x.kern->regler_setzen("pad/1/filter", 0.15f));
      }
      klick_an(x, "pad/1");
      x.zyklen(2 * SPB);
      cdj::Mitschnitt* mt = neuer_mitschnitt(1);
      mt->abgriff = tap_von_platz(3);
      mt->vor_fader = vor;
      auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
      r.nr = 1;
      r.zeiger = mt;
      x.sende(r);
      x.zyklen(12 * SPB);
      PRUEF(mt->gefuellt == mt->frames);
      Auf a;
      a.daten = mt->daten;
      delete mt;
      return a;
    };
    const Auf vor_zu = nimm_stufen(-200.0f, true, true), hinter_offen = nimm_stufen(0.0f, false, true), roh = nimm_stufen(0.0f, false, false);
    PRUEF(vor_zu.daten.size() == hinter_offen.daten.size() && !vor_zu.daten.empty());
    PRUEF(vor_zu.daten == hinter_offen.daten);   // after the stages, before the fader
    PRUEF(spitze_links(vor_zu.daten) > 0.001f);   // the stages (EQ -30 dB, kill, filter) leave a peak of about 0.0056 of the 0.5 click; silence would be 0
    PRUEF(vor_zu.daten != roh.daten);   // positive control: the stages change the signal, so a tap in front of them would be seen
    std::printf("R5 stages: before-fader == behind-open-fader %d, differs from the raw strip %d\n", (int)(vor_zu.daten == hinter_offen.daten), (int)(vor_zu.daten != roh.daten));
  }
  {  // R6 two recordings of one strip in one run: the same tap twice, and in front of / behind the fader; each equals the same recording made alone
    auto starte = [&](Lauf& x, const bool vor, const int anfrage_beats) {
      x.zyklen(static_cast<int64_t>(anfrage_beats) * SPB);
      cdj::Mitschnitt* mt = neuer_mitschnitt(1);
      mt->abgriff = tap_von_platz(3);
      mt->vor_fader = vor;
      auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
      r.nr = 1;
      r.zeiger = mt;
      x.sende(r);
      return mt;
    };
    auto aufbau = [&](Lauf& x) {
      PRUEF(x.kern->regler_setzen("pad/1/fader", -6.0f));
      klick_an(x, "pad/1");
    };
    Lauf a1(ab_pfad, nullptr);
    aufbau(a1);
    cdj::Mitschnitt* nur_vor = starte(a1, true, 2);
    a1.zyklen(12 * SPB);
    Lauf a2(ab_pfad, nullptr);
    aufbau(a2);
    cdj::Mitschnitt* nur_hinter = starte(a2, false, 2);
    a2.zyklen(12 * SPB);
    Lauf x(ab_pfad, nullptr);
    aufbau(x);
    cdj::Mitschnitt* h1 = starte(x, false, 2);
    cdj::Mitschnitt* h2 = starte(x, false, 2);
    cdj::Mitschnitt* v1 = starte(x, true, 2);
    x.zyklen(12 * SPB);
    PRUEF(h1->gefuellt == h1->frames && h2->gefuellt == h2->frames && v1->gefuellt == v1->frames);
    PRUEF(h1->daten == h2->daten && h1->daten == nur_hinter->daten);   // the same tap twice: identical, and identical to alone
    PRUEF(v1->daten == nur_vor->daten);
    PRUEF(h1->daten != v1->daten && spitze_links(v1->daten) > spitze_links(h1->daten) + 0.001f);   // in front of a fader at -6 dB is louder than behind it
    delete nur_vor;
    delete nur_hinter;
    delete h1;
    delete h2;
    delete v1;
  }
  {  // R7 one recording ends at the bar line where the next one starts: both complete, and the second equals the same recording made alone
    auto lauf = [&](const bool beide, cdj::Mitschnitt** a_aus, cdj::Mitschnitt** b_aus) {
      Lauf x(ab_pfad, nullptr);
      PRUEF(x.kern->regler_setzen("pad/1/fader", 0.0f));
      klick_an(x, "pad/1");
      auto senden = [&](cdj::Mitschnitt* mt) {
        mt->abgriff = tap_von_platz(3);
        auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
        r.nr = 1;
        r.zeiger = mt;
        x.sende(r);
      };
      x.zyklen(2 * SPB);
      cdj::Mitschnitt* a = neuer_mitschnitt(1);   // beats 4..8
      if (beide) senden(a);
      x.zyklen(6 * SPB);   // beat 6: the next multiple of 4 is 8, where the first one ends
      cdj::Mitschnitt* b = neuer_mitschnitt(1);
      senden(b);
      x.zyklen(12 * SPB);
      *a_aus = a;
      *b_aus = b;
      if (beide) PRUEF(x.alle(cdj::Ereignis::MITSCHNITT).size() == 2);
    };
    cdj::Mitschnitt *a2, *b2, *a0, *b0;
    lauf(true, &a2, &b2);
    lauf(false, &a0, &b0);
    PRUEF(a2->gefuellt == a2->frames && b2->gefuellt == b2->frames && a2->ab_beat == 4.0 && b2->ab_beat == 8.0);
    PRUEF(b2->ab_sample == a2->ab_sample + a2->roh_frames);   // the end of one is the start of the other, to the sample
    PRUEF(b2->daten == b0->daten && spitze_links(b2->daten) > 0.05f);
    delete a2;
    delete b2;
    delete a0;
    delete b0;
  }
  {  // R8 rec_ende before the recording has begun: cancelled (status 1, no loop, slot free), never a silent one-bar loop
    Lauf x(ab_pfad, nullptr);
    x.zyklen(SPB);   // beat 1, the recording starts at beat 4
    cdj::Mitschnitt* mt = new cdj::Mitschnitt();
    std::snprintf(mt->name, sizeof mt->name, "frueh");
    mt->offen = true;
    mt->daten.assign(static_cast<size_t>(cdj::mitschnitt_frames_bei(64, 128.0)) * 2, 0.0f);
    auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
    r.nr = 0;
    std::snprintf(r.pfad, sizeof r.pfad, "frueh");
    r.zeiger = mt;
    const int64_t rid = x.sende(r);
    x.zyklen(2 * SPB);   // beat 2
    auto e = x.neu(cdj::Befehl::MITSCHNITT_ENDE, "andreas");
    std::snprintf(e.pfad, sizeof e.pfad, "frueh");
    const int64_t eid = x.sende(e);
    x.zyklen(12 * SPB);
    const auto mev = x.alle(cdj::Ereignis::MITSCHNITT);
    std::printf("R8 rec_ende before the start: events %zu status %d\n", mev.size(), mev.empty() ? -1 : mev[0].status);
    PRUEF(x.quittung(rid, 1) != nullptr && x.quittung(eid, 1) != nullptr);
    PRUEF(mev.size() == 1 && mev[0].status == 1 && mev[0].zeiger == mt && mt->abgebrochen && mt->gefuellt == 0);
    delete mt;
  }
  {  // X1 (O2): the container tap sits before the crossfader. Strip on side A, crossfader fully to B: the master is silent, the container tap is not
    Lauf x(ab_pfad, nullptr);
    PRUEF(x.kern->regler_setzen("pad/1/fader", 0.0f));
    PRUEF(x.kern->regler_setzen("pad/1/xseite", 0.0f));
    PRUEF(x.kern->regler_setzen("xfader", 1.0f));
    klick_an(x, "pad/1");
    const Auf c = nimm(x, tap_von_platz(3));
    Lauf y(ab_pfad, nullptr);
    PRUEF(y.kern->regler_setzen("pad/1/fader", 0.0f));
    PRUEF(y.kern->regler_setzen("pad/1/xseite", 0.0f));
    PRUEF(y.kern->regler_setzen("xfader", 1.0f));
    klick_an(y, "pad/1");
    const Auf m = nimm(y, MITSCHNITT_MASTER);
    const float sp_c = spitze_links(c.daten), sp_m = spitze_links(m.daten);
    std::printf("X1 crossfader: container peak %.4f, master peak %.6f\n", sp_c, sp_m);
    PRUEF(c.status == 0 && m.status == 0);
    PRUEF(sp_c > 0.1f);
    PRUEF(sp_m < 1e-4f);
  }
  for (int master = 0; master < 2; ++master) {  // K6 measurement O1 (master = 1: the same playback recorded at the master): a loop deck cell (playback with an EQ insert, so pdc_latenz > 0) plays an impulse on beat 4 into container C; container/3 is recorded from beat 4
    arr35::Lauf x(ab_pfad, master ? "test_kern_mitschnitt_k6m" : "test_kern_mitschnitt_k6");
    const int l_eq = cdj::EqNativ().latenz();
    PRUEF(l_eq > 0);
    PRUEF(x.kern->regler_setzen("pad/1/fader", 0.0f));
    auto modul = x.neu(cdj::Befehl::CONTAINER_QUELLE, "andreas");
    modul.nr = 3;
    modul.an = cdj::Kern::CONTAINER_ART_MODUL;
    x.sende(modul);
    lade_modul(x, 3, 4.0);
    x.start(0.0, 2);   // on the next bar line: the playback's beat 0 is kern beat 4, its impulse (clip start beat 4) is on kern beat 8
    x.lauf(6 * SPB);
    PRUEF(x.kern->arrangement().pdc_latenz() == l_eq);   // positive control: the playback in force has a delay compensation
    cdj::Mitschnitt* mt = neuer_mitschnitt(1);
    mt->abgriff = master ? MITSCHNITT_MASTER : MITSCHNITT_CONTAINER1 + 2;
    auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
    r.zeiger = mt;
    x.sende(r);
    x.lauf(16 * SPB);
    auto mev = x.alle(cdj::Ereignis::MITSCHNITT);
    PRUEF(mev.size() == 1 && mev[0].status == 0 && mt->gefuellt == mt->frames && mt->ab_beat == 8.0);
    const int64_t i0 = erster_ungleich_null(mt->daten);
    std::printf("K6 O1 %s: first frame != 0 at %lld (pdc_latenz %d, ab_sample %lld, versatz %d)\n", master ? "master" : "container/3", (long long)i0, l_eq, (long long)mt->ab_sample, mt->versatz);
    const int soll = master ? x.kern->mixer().limiter_vorhalt() + x.kern->mixer().kanal_latenz() + l_eq : l_eq;
    PRUEF(mt->versatz == soll);   // O1: the container (and the master, behind limiter and channel latency) carries the delay compensation of the playback in its offset
    PRUEF(i0 == 0);               // pinned: without that offset the first frame sat at l_eq (measured 69 before the offset was added)
    delete mt;
  }
}

// R-P3 open length outside 4/4 at 128 BPM and at slow tempos. start_beat: where REC is pressed; ende_beat < 0: no rec_ende, the recording runs to its full length.
static void offene_aufnahme(const std::string& ab_pfad, int takt, double bpm, double start_beat, double ende_beat, double soll_ab, int soll_beats) {
  Lauf x(ab_pfad, nullptr);
  auto neu_bpm = x.neu(cdj::Befehl::SET_NEU, "andreas");
  neu_bpm.bpm = bpm;
  x.sende(neu_bpm);
  auto t = x.neu(cdj::Befehl::TAKTART, "andreas");
  t.nr = takt;
  x.sende(t);
  x.zyklen(N);
  const auto bis_beat = [&](double b) {
    while (x.kern->karte().beat_at(static_cast<double>(x.kern->sample())) < b) x.ein_zyklus();
  };
  bis_beat(start_beat);
  auto* mt = new cdj::Mitschnitt();
  std::snprintf(mt->name, sizeof mt->name, "offen");
  mt->offen = true;
  mt->daten.assign(static_cast<size_t>(cdj::mitschnitt_max_frames(cdj::LOOP_MAX_BEATS)) * 2, -999.0f);
  auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
  r.zeiger = mt;
  const int64_t rid = x.sende(r);
  if (ende_beat >= 0.0) {
    bis_beat(ende_beat);
    auto e = x.neu(cdj::Befehl::MITSCHNITT_ENDE, "andreas");
    std::snprintf(e.pfad, sizeof e.pfad, "offen");
    x.sende(e);
  }
  bis_beat(soll_ab + soll_beats + 2.0);
  const auto mev = x.alle(cdj::Ereignis::MITSCHNITT);
  std::printf("open recording, %d beats per bar at %.0f BPM: taken %d, start beat %.3f (want %.0f), %d beats (want %d)\n", takt, bpm, x.quittung(rid, 1) ? 1 : 0, mt->ab_beat,
              soll_ab, mt->beats, soll_beats);
  PRUEF(x.quittung(rid, 1) != nullptr && !x.quittung(rid, 6));
  PRUEF(mev.size() == 1 && mev[0].status == 0 && mev[0].zeiger == mt);
  PRUEF(mt->ab_beat == soll_ab && mt->beats == soll_beats && mt->frames == static_cast<int64_t>(soll_beats) * cdj::LOOP_SPB);
  delete mt;
}

int main() {
  Arbeitsbestand ab("test_kern_mitschnitt");
  offene_aufnahme(ab.pfad, 3, 128.0, 2.3, 7.5, 3.0, 6);     // 3/4: from the next bar line, two bars
  offene_aufnahme(ab.pfad, 3, 128.0, 2.3, -1.0, 3.0, 48);   // 3/4 at full length: the longest whole number of bars that is a loop length
  offene_aufnahme(ab.pfad, 4, 62.0, 2.3, 9.0, 4.0, 8);      // 62 BPM: 64 beats would be 61.9 s, the open recording is taken all the same
  offene_aufnahme(ab.pfad, 4, 62.0, 2.3, -1.0, 4.0, 56);    // its full length is the longest that fits 60 s
  {  // 1. bitgleich gegen einen frischen Klick
    Lauf x(ab.pfad, nullptr);
    // Container core K3 (D-V4): the recorder reads the stream buffers of stage 1, not a mixer input, so the test click of erz/1 (Befehl::KLICK, a mixer input
    // that no longer feeds the recorder) is replaced by the same click delivered as the host return of stream 1 (the harness's erz_quelle, the return adds bit-exactly).
    // The right channel of that source is the negative of the left one.
    cdj::Karte karte(128.0, 0);
    cdj::Klick klick;
    klick.an();
    const int64_t QUELLE_N = 4 * 200000;
    std::vector<float> klick_l((size_t)QUELLE_N, 0.0f), klick_r((size_t)QUELLE_N, 0.0f);
    {
      std::vector<float> rl(N), rr(N);
      cdj::KlickEinsatz e[8];
      for (int64_t s = 0; s < QUELLE_N; s += N) {
        std::fill(rl.begin(), rl.end(), 0.0f);
        std::fill(rr.begin(), rr.end(), 0.0f);
        klick.block(karte, s, N, rl.data(), rr.data(), e, 8);
        for (int i = 0; i < N; ++i) { klick_l[(size_t)(s + i)] = rl[(size_t)i]; klick_r[(size_t)(s + i)] = rr[(size_t)i]; }
      }
    }
    x.erz_quelle[0] = [&](int64_t sm) { return sm < QUELLE_N ? klick_l[(size_t)sm] : 0.0f; };
    x.zyklen(2 * SPB);  // Beat ~2
    cdj::Mitschnitt* mt = neuer_mitschnitt(1);
    auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
    r.nr = 1;
    std::snprintf(r.pfad, sizeof r.pfad, "rec1");
    r.zeiger = mt;
    const int64_t rid = x.sende(r);
    x.zyklen(200000);
    PRUEF(x.quittung(rid, 1) != nullptr);
    auto mev = x.alle(cdj::Ereignis::MITSCHNITT);
    PRUEF(mev.size() == 1 && mev[0].status == 0 && mev[0].sample == 90000 && mev[0].beat == 4.0 &&
          mev[0].fassung == 4 && !std::strcmp(mev[0].pfad, "rec1") && mev[0].zeiger == mt);
    PRUEF(mt->gefuellt == mt->frames && mt->ab_sample == 90000 && mt->ab_beat == 4.0);

    // Reference: the click source itself over [90000, 180000), left as it is, right as the harness delivers it (the negative of the left one)
    std::vector<float> soll((size_t)mt->frames * 2, 0.0f);
    for (int64_t t = 90000; t < 180000; ++t) {
      soll[(size_t)(2 * (t - 90000))] = klick_l[(size_t)t];
      soll[(size_t)(2 * (t - 90000) + 1)] = -klick_l[(size_t)t];
    }
    int falsch = 0;
    for (size_t i = 0; i < soll.size(); ++i)
      if (soll[i] != mt->daten[i]) ++falsch;
    std::printf("mitschnitt: gefuellt %lld (Soll %lld), ab_sample %lld, falsche Werte %d von %zu\n",
                (long long)mt->gefuellt, (long long)mt->frames, (long long)mt->ab_sample, falsch, soll.size());
    PRUEF(falsch == 0);
    delete mt;
  }
  {  // 2. (Plan Tempo-Folge) festes Tempo 130: angenommen. Kopiert werden 4 Beats bei 130 BPM: von llround(88 615,38)
     // bis llround(177 230,77) = 88 616 Frames (roh_frames); frames bleibt 90 000, das Ziel der Umrechnung (R3, Keylock Slice 4)
     // vor dem Schreiben. In einer laufenden Rampe: ausserhalb_bereich, der Puffer kommt als Ereignis zurück.
    Lauf x(ab.pfad, nullptr);
    auto sn = x.neu(cdj::Befehl::SET_NEU);
    sn.bpm = 130.0;
    x.sende(sn);
    x.zyklen(4 * N);
    cdj::Mitschnitt* mt = neuer_mitschnitt(1);
    mt->daten.assign((size_t)cdj::mitschnitt_max_frames(mt->beats) * 2, -999.0f);
    auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
    r.nr = 1;
    r.zeiger = mt;
    const int64_t rid = x.sende(r);
    x.zyklen(10 * 22154);
    PRUEF(x.quittung(rid, 1) != nullptr && x.quittung(rid, 6) == nullptr);
    auto mev = x.alle(cdj::Ereignis::MITSCHNITT);
    std::printf("mitschnitt 130: Ereignisse %zu, roh_frames %lld (Soll 88616), gefuellt %lld, frames %lld, bpm %.2f\n",
                mev.size(), (long long)mt->roh_frames, (long long)mt->gefuellt, (long long)mt->frames, mt->bpm);
    PRUEF(mev.size() == 1 && mev[0].status == 0 && mev[0].zeiger == mt);
    PRUEF(mt->roh_frames == 88616 && mt->gefuellt == 88616 && mt->frames == 4 * SPB && mt->bpm == 130.0);
    delete mt;
    Lauf y(ab.pfad, nullptr);  // Rampe 128 → 140 über 64 Beats läuft: REC abgelehnt
    auto rp = y.neu(cdj::Befehl::TEMPO_RAMPE, "andreas");
    rp.ab_beat = 1.0;
    rp.ziel_bpm = 140.0;
    rp.dauer_beats = 64.0;
    y.sende(rp);
    y.zyklen(2 * SPB);
    cdj::Mitschnitt* m2 = neuer_mitschnitt(1);
    m2->daten.assign((size_t)cdj::mitschnitt_max_frames(m2->beats) * 2, -999.0f);
    auto r2 = y.neu(cdj::Befehl::MITSCHNITT, "andreas");
    r2.nr = 1;
    r2.zeiger = m2;
    const int64_t rid2 = y.sende(r2);
    y.zyklen(2 * SPB + 8 * N);
    const Q* q2 = y.quittung(rid2, 6);
    std::printf("mitschnitt in der Rampe: Quittung 6 %s\n", q2 ? q2->grund.c_str() : "(keine)");
    PRUEF(q2 && q2->grund == "ausserhalb_bereich");
    auto mev2 = y.alle(cdj::Ereignis::MITSCHNITT);
    PRUEF(mev2.size() == 1 && mev2[0].status == 1 && mev2[0].zeiger == m2);
    delete m2;
  }
  {  // 2b. (Keylock Slice 4, F3) eine WARTENDE Rampe, die erst nach dem Mitschnitt beginnt, verhindert REC nicht mehr. REC
     // 4 Beats bei Beat ≈ 2 nimmt Beat 4 bis 8 auf; abgelehnt wird nur, wenn eine Rampe vor Beat 8 beginnt (oder läuft).
     // Fälle: Rampe ab Beat 40 (Mitschnitt gilt), ab Beat 8,0 (auf dem End-Beat, gilt), ab Beat 7,5 (beginnt vor dem Ende:
     // abgelehnt), ab Beat 3 (beginnt vor dem Einsatz: abgelehnt). Jedes Mal die Quittung und das Ereignis des Kerns.
    struct Fall { double rampe_ab; bool gilt; const char* titel; };
    const Fall faelle[] = {{40.0, true, "Rampe ab Beat 40 wartet"}, {8.0, true, "Rampe ab End-Beat 8"},
                           {7.5, false, "Rampe ab Beat 7,5 (vor dem Ende)"}, {3.0, false, "Rampe ab Beat 3 (vor dem Einsatz)"}};
    for (const Fall& fl : faelle) {
      Lauf x(ab.pfad, nullptr);
      auto rp = x.neu(cdj::Befehl::TEMPO_RAMPE, "andreas");
      rp.ab_beat = fl.rampe_ab;
      rp.ziel_bpm = 140.0;
      rp.dauer_beats = 16.0;
      x.sende(rp);
      x.zyklen(2 * SPB);  // Beat 2: die Rampe wartet
      cdj::Mitschnitt* mt = neuer_mitschnitt(1);
      auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
      r.nr = 1;
      r.zeiger = mt;
      const int64_t rid = x.sende(r);
      x.zyklen(9 * SPB);  // bis Beat 9: der Mitschnitt (Beat 4 bis 8) ist vorbei, falls er gilt
      const Q* q1 = x.quittung(rid, 1);
      const Q* q6 = x.quittung(rid, 6);
      auto mev = x.alle(cdj::Ereignis::MITSCHNITT);
      std::printf("2b %s: Quittung 1 %s, Quittung 6 %s, Ereignisse %zu Status %d, gefuellt %lld roh %lld bpm %.1f (Soll %s)\n", fl.titel,
                  q1 ? "ja" : "nein", q6 ? q6->grund.c_str() : "nein", mev.size(), mev.empty() ? -1 : mev[0].status,
                  (long long)mt->gefuellt, (long long)mt->roh_frames, mt->bpm, fl.gilt ? "gilt" : "abgelehnt");
      PRUEF(mev.size() == 1 && mev[0].zeiger == mt);
      if (fl.gilt) {
        PRUEF(q1 != nullptr && q6 == nullptr && mev[0].status == 0);
        PRUEF(!mt->abgebrochen && mt->roh_frames == 4 * SPB && mt->gefuellt == mt->roh_frames && mt->bpm == 128.0);
      } else {
        PRUEF(q1 == nullptr && q6 != nullptr && q6->grund == "ausserhalb_bereich" && mev[0].status == 1);
        PRUEF(mt->gefuellt == 0);
      }
      delete mt;
    }
  }
  {  // 3. Stop Cypher refuses the source cypher, andreas may. R-P1: eight recordings run at once (MITSCHNITT_SLOTS), the ninth is refused: ueberlappung
    Lauf x(ab.pfad, nullptr);
    x.sende(x.neu(cdj::Befehl::KI_STOPP, "andreas"));
    x.zyklen(2 * N);
    cdj::Mitschnitt* mtc = neuer_mitschnitt(1);
    auto c = x.neu(cdj::Befehl::MITSCHNITT, "cypher");
    c.zeiger = mtc;
    const int64_t cid = x.sende(c);
    std::vector<cdj::Mitschnitt*> gut;
    std::vector<int64_t> gut_id;
    for (int i = 0; i < cdj::MITSCHNITT_SLOTS; ++i) {
      gut.push_back(neuer_mitschnitt(1));
      auto a = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
      a.zeiger = gut.back();
      gut_id.push_back(x.sende(a));
    }
    cdj::Mitschnitt* mtb = neuer_mitschnitt(1);
    auto b = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
    b.zeiger = mtb;
    const int64_t bid = x.sende(b);
    x.zyklen(4 * N);
    const Q* qc = x.quittung(cid, 6);
    const Q* qb = x.quittung(bid, 6);
    PRUEF(qc && qc->grund == "ki_gestoppt");
    for (int64_t id : gut_id) PRUEF(x.quittung(id, 1) != nullptr);
    PRUEF(qb && qb->grund == "ueberlappung");
    auto mev = x.alle(cdj::Ereignis::MITSCHNITT);
    PRUEF(mev.size() == 2 && mev[0].zeiger == mtc && mev[0].status == 1 && mev[1].zeiger == mtb && mev[1].status == 1);
    delete mtc;
    delete mtb;
    x.zyklen(400000);  // the eight run free to the end; the net frees them (here: the test)
    auto mev2 = x.alle(cdj::Ereignis::MITSCHNITT);
    PRUEF(mev2.size() == 2 + static_cast<size_t>(cdj::MITSCHNITT_SLOTS));
    for (size_t i = 0; i < gut.size(); ++i) PRUEF(mev2[2 + i].zeiger == gut[i] && mev2[2 + i].status == 0);
    for (auto* g : gut) delete g;
  }
  {  // 3b. (R-P1) a new time axis aborts every running slot: eight events, status 1, every buffer comes back
    Lauf x(ab.pfad, nullptr);
    x.zyklen(2 * SPB);
    std::vector<cdj::Mitschnitt*> alle;
    for (int i = 0; i < cdj::MITSCHNITT_SLOTS; ++i) {
      alle.push_back(neuer_mitschnitt(1));
      auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
      r.zeiger = alle.back();
      x.sende(r);
    }
    x.zyklen(5 * SPB);
    for (auto* m : alle) PRUEF(m->gefuellt > 0 && m->gefuellt < m->frames);
    auto sn = x.neu(cdj::Befehl::SET_NEU);
    sn.bpm = 128.0;
    x.sende(sn);
    x.zyklen(5 * SPB + 2 * N);
    auto mev = x.alle(cdj::Ereignis::MITSCHNITT);
    PRUEF(mev.size() == static_cast<size_t>(cdj::MITSCHNITT_SLOTS));
    for (const auto& e : mev) PRUEF(e.status == 1);
    for (auto* m : alle) delete m;
  }
  {  // 4. (Plan-Review) 2 Takte, REC bei Beat ≈ 9: Einsatz auf dem nächsten Vielfachen von 4 · 2 = 8 Beats, also
     // Beat 16 (nicht die Takt-Eins 12), damit der Loop in der Box an derselben Stelle weiterläuft (Entscheidung 3)
    Lauf x(ab.pfad, nullptr);
    x.zyklen(9 * SPB);
    cdj::Mitschnitt* mt = neuer_mitschnitt(2);
    auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
    r.nr = 2;
    r.zeiger = mt;
    x.sende(r);
    x.zyklen(25 * SPB);  // zyklen() läuft bis zu einem absoluten Sample: Einsatz 360 000 + 180 000 < 562 500
    auto mev = x.alle(cdj::Ereignis::MITSCHNITT);
    std::printf("zwei takte: ab_beat %.1f (Soll 16.0) ab_sample %lld gefuellt %lld (Soll 180000)\n", mt->ab_beat,
                (long long)mt->ab_sample, (long long)mt->gefuellt);
    PRUEF(mt->ab_beat == 16.0 && mt->ab_sample == 16 * SPB);
    PRUEF(mev.size() == 1 && mev[0].status == 0 && mev[0].zeiger == mt && mt->gefuellt == 180000);
    delete mt;
  }
  {  // 5. (Plan-Review) /k/set/neu während eines laufenden Mitschnitts: abgebrochen, der Puffer kommt zurück
    Lauf x(ab.pfad, nullptr);
    x.zyklen(2 * SPB);
    cdj::Mitschnitt* mt = neuer_mitschnitt(1);
    auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
    r.nr = 1;
    r.zeiger = mt;
    x.sende(r);
    x.zyklen(5 * SPB);  // bis Beat 5 (absolut): der Mitschnitt läuft seit Beat 4
    PRUEF(mt->gefuellt > 0 && mt->gefuellt < mt->frames);
    auto sn = x.neu(cdj::Befehl::SET_NEU);
    sn.bpm = 128.0;
    x.sende(sn);
    x.zyklen(5 * SPB + 2 * N);  // der erste Zyklus verarbeitet SET_NEU (Zeitachse ab 0), danach weiter
    auto mev = x.alle(cdj::Ereignis::MITSCHNITT);
    std::printf("set_neu: Ereignisse %zu, status %d, gefuellt %lld\n", mev.size(), mev.empty() ? -1 : mev[0].status,
                (long long)mt->gefuellt);
    PRUEF(mev.size() == 1 && mev[0].status == 1 && mev[0].zeiger == mt);
    delete mt;
  }
  {  // MVP 2 Scheibe 3 (E4, Review Scheibe 2 Fund 1): endet ein Mitschnitt, während der Ereignisring voll ist, darf
     // /e/mitschnitt nicht verloren gehen (sonst Aufnahme weg und Puffer ohne Besitzer). Nach dem Leeren kommt es an.
    Lauf x(ab.pfad, nullptr);
    x.zyklen(2 * SPB);
    cdj::Mitschnitt* mt = neuer_mitschnitt(1);
    auto r = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
    r.nr = mt->beats;
    std::snprintf(r.pfad, sizeof r.pfad, "rec1");
    r.zeiger = mt;
    const int64_t rid = x.sende(r);
    x.zyklen(3 * SPB);  // zyklen() läuft BIS zum Sample: angenommen, wartet auf Beat 4
    PRUEF(x.quittung(rid, 1) != nullptr);
    x.abholen = false;
    cdj::Ereignis leer{};
    leer.art = cdj::Ereignis::QUITTUNG;
    int voll = 0;
    while (x.ere->schiebe(leer)) ++voll;  // Ring randvoll
    const uint64_t verloren_vorher = x.kern->ereignisse_verloren();
    x.zyklen(200000);  // der Mitschnitt endet bei Sample 180 000, der Ring ist die ganze Zeit voll
    cdj::Ereignis e;
    int weg = 0;
    while (x.ere->hole(e)) ++weg;  // Platz schaffen (die Füller und was sonst kam)
    x.abholen = true;
    x.zyklen(200000 + 4 * N);
    auto mev = x.alle(cdj::Ereignis::MITSCHNITT);
    std::printf("ring_voll: gefuellt %d, danach geleert %d, verloren %llu -> %llu, MITSCHNITT danach %zu\n", voll, weg,
                (unsigned long long)verloren_vorher, (unsigned long long)x.kern->ereignisse_verloren(), mev.size());
    PRUEF(mev.size() == 1 && mev[0].status == 0 && mev[0].zeiger == mt && mt->gefuellt == mt->frames);
    delete mt;  // der Test ist hier das Netz und gibt frei
  }
  kanal_export_faelle(ab.pfad);
  PRUEF_ENDE();
}

// Cost lane of the core cycle for strips, stretching players and the target picture, without JACK (Kern::zyklus, like kern_kosten31).
// Usage: kern_cost_stretch <cycles> <lane>      one JSON line per run on stdout, starting with {"lage" (djk/tools/cost_lane.py parses it)
//   strips4    no deck running, the Kern alone with its four console strips (the baseline)
//   strips8    as strips4, plus a second Mixer with the same settings that processes four strip inputs each cycle (cost of four more
//              strips and one more master stage; six strips are not measured, mixer.h pins four channels per container block)
//   stretch<N> N = 1..8: min(N,4) real decks load and run in the Kern with keylock on (Bungee, synchronous as in production) at a tempo
//              6 % away from the material bpm, plus max(0, N-4) emulated Bungee stretchers (StretchLoad) driven right after Kern::zyklus
//   onset8     as stretch8; all eight stretchers restart in the same cycle every 2000 cycles (the core caps two onsets per cycle,
//              core_keylock.cpp ANSATZ_JE_ZYKLUS; the emulated four are not capped, reported apart in stretchers_emulated)
//   target     the target picture: four real decks stretching, the eight launch tracks of the two loop decks playing loops at once, five
//              input pairs, eight strips. The core has four input pairs and no input deck: pairs 1..4 are set every cycle with Kern::ein,
//              and all five pairs are routed as strip inputs of the second Mixer (pairs 1..4 to its strips 1..4, pair 5 added into
//              strip 4). The JSON says so with input_pairs_emulated 5. The loops play by re-pitch (the bench has no warp works).
// Environment: KOSTEN_BLOCK=<128|256> (default 256, else exit 4), KOSTEN_PACE_US=<us> (sleep to the next period after each cycle, outside
// the timed part), KOSTEN_ARR_PRIO=<n> (lane thread SCHED_FIFO n, refused: exit 4), COST_STRETCH_KEYLOCK_OFF=1 (negative control: the Kern
// is built without keylock, the self-check must fail with exit 2). The timed part of a cycle is Kern::zyklus, the emulated stretchers and
// the second Mixer; the synthetic inputs, the loader and the event drain stay outside it.
// Self-check (exit 2, one line on stderr): every real deck runs with keylock active and audible; the emulated rings are not empty after the
// warm-up; in `target` all eight launch tracks play. Not a timing test: no assertion on the numbers.
#include <errno.h>
#include <sched.h>
#include <time.h>
#include <unistd.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <memory>
#include <string>
#include <vector>

#include "cypherdj/arr_playback.h"
#include "cypherdj/core.h"
#include "cypherdj/loader.h"
#include "cypherdj/mixer.h"
#include "cypherdj/store_account.h"
#include "stretch_load.h"

namespace {

namespace fs = std::filesystem;
namespace sw = cypherdj::stellwerk;

constexpr int WARM_LOAD = 2000;       // cycles that load and start the decks and the loops
constexpr int WARM_STRETCH = 500;     // cycles with the emulated stretchers running before the self-check
constexpr int ONSET_PERIOD = 2000;    // onset8: cycles between two restarts
constexpr double TEMPO_OFF = 1.06;    // core tempo against the material bpm
constexpr double MATERIAL_BPM = 128.0;
constexpr int64_t SPB128 = 22500;     // samples per beat at 128 bpm
constexpr int LOOP_TRACKS = 8;
constexpr int64_t CELL_FRAMES = 4 * SPB128;

int64_t now_ns() {
  timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return static_cast<int64_t>(t.tv_sec) * 1000000000LL + t.tv_nsec;
}

struct LaneSpec {
  std::string name;
  int decks_real = 0;
  int emulated = 0;
  int strips = 4;
  int loop_tracks = 0;
  int input_pairs = 0;
  bool onset = false;
};

bool parse_lane(const std::string& n, LaneSpec& s) {
  s = LaneSpec{};
  s.name = n;
  if (n == "strips4") return true;
  if (n == "strips8") {
    s.strips = 8;
    return true;
  }
  if (n == "onset8") {
    s.decks_real = 4;
    s.emulated = 4;
    s.onset = true;
    return true;
  }
  if (n == "target") {
    s.decks_real = 4;
    s.strips = 8;
    s.loop_tracks = LOOP_TRACKS;
    s.input_pairs = 5;
    return true;
  }
  if (n.size() == 8 && n.compare(0, 7, "stretch") == 0 && n[7] >= '1' && n[7] <= '8') {
    const int c = n[7] - '0';
    s.decks_real = std::min(c, 4);
    s.emulated = std::max(0, c - 4);
    return true;
  }
  return false;
}

bool block_valid() {
  const char* e = std::getenv("KOSTEN_BLOCK");
  return !e || std::string(e) == "128" || std::string(e) == "256";
}
int block_size() {
  const char* e = std::getenv("KOSTEN_BLOCK");
  return e && std::string(e) == "128" ? 128 : 256;
}

std::string python3() {
  const char* p = std::getenv("CYPHERDJ_PYTHON3");
  return std::string(p && *p ? p : "python3") + " ";
}

// A second console for strips 5..8: four strip inputs per cycle, the defaults of the Stellwerk table (the same settings as the Kern's own).
struct ExtraStrips {
  sw::ReglerTabelle tab;
  std::unique_ptr<cdj::Mixer> mixer;
  std::vector<float> ml, mr, cl, cr;
  ExtraStrips() : mixer(std::make_unique<cdj::Mixer>(tab)), ml(cdj::MIX_BLOCK), mr(cdj::MIX_BLOCK), cl(cdj::MIX_BLOCK), cr(cdj::MIX_BLOCK) {}
};

struct Bench {
  LaneSpec lane;
  int block = 256;
  int64_t pace_ns = 0;
  int64_t pace_start = 0, pace_nr = 0;
  std::string ab, arr_dir;
  cdj::SpeicherKonto konto{3800LL << 20};
  cdj::ArrAudioCache cache{&konto, 1024LL << 20, true};
  std::unique_ptr<unsigned char[]> mem{new unsigned char[CDJ_RING_BYTES]()};
  cdj_ring_kopf* ring = reinterpret_cast<cdj_ring_kopf*>(mem.get());
  std::unique_ptr<cdj::Befehlsring> bef{new cdj::Befehlsring()};
  std::unique_ptr<cdj::Ereignisring> ere{new cdj::Ereignisring()};
  std::unique_ptr<cdj::LaderRinge> lr{new cdj::LaderRinge()};
  std::unique_ptr<cdj::Lader> lader;
  std::unique_ptr<cdj::Kern> kern;
  std::unique_ptr<cdj_cost::StretchLoad> emu;
  std::unique_ptr<ExtraStrips> extra;
  std::vector<float> table;                       // one second of a 220 Hz tone (220 whole periods)
  std::vector<std::vector<float>> pair;           // synthetic input pairs, one block each, refreshed outside the timed part
  int64_t id = 100;
  uint32_t gen = 1;
  int64_t pos = 0;                                // sample counter of the synthetic inputs
  int64_t onset_at = -1;                          // sample of the pending onset, -1 none
  uint64_t emu_empty_cycles = 0;

  ~Bench() {
    if (kern)
      if (const cdj::ArrSnapshot* s = kern->arrangement().snapshot()) cdj::gib_wiedergabe(const_cast<cdj::ArrSnapshot*>(s), cache);
    std::error_code ec;
    if (!ab.empty()) fs::remove_all(ab, ec);
    if (!arr_dir.empty()) fs::remove_all(arr_dir, ec);
  }

  cdj::Befehl neu(int art, const char* quelle) {
    cdj::Befehl b{};
    b.art = art;
    b.id = ++id;
    std::snprintf(b.quelle, sizeof b.quelle, "%s", quelle);
    return b;
  }
  void send(const cdj::Befehl& b) { bef->schiebe(b); }

  void pace() {
    if (pace_ns <= 0) return;
    const int64_t t = now_ns();
    if (pace_nr == 0) pace_start = t;
    pace_nr = std::max(pace_nr + 1, (t - pace_start) / pace_ns + 1);
    const int64_t goal = pace_start + pace_nr * pace_ns;
    timespec ts;
    ts.tv_sec = goal / 1000000000LL;
    ts.tv_nsec = goal % 1000000000LL;
    clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &ts, nullptr);
  }

  void fill_inputs() {
    const int n_pairs = std::max(lane.input_pairs, lane.strips == 8 ? 4 : 0);
    for (int p = 0; p < n_pairs; ++p)
      for (int i = 0; i < block; ++i) pair[static_cast<size_t>(p)][static_cast<size_t>(i)] = table[static_cast<size_t>((pos + i + 997 * p) % 48000)];
    pos += block;
  }

  // the work of the timed part that is not Kern::zyklus: the emulated stretchers and the second console
  void extra_work() {
    if (emu) {
      if (!emu->cycle()) ++emu_empty_cycles;
    }
    if (extra) {
      cdj::Mixer& m = *extra->mixer;
      const size_t bytes = sizeof(float) * static_cast<size_t>(block);
      for (int k = 0; k < 4; ++k) {
        std::memcpy(m.eingang_l(k), pair[static_cast<size_t>(k)].data(), bytes);
        std::memcpy(m.eingang_r(k), pair[static_cast<size_t>(k)].data(), bytes);
      }
      if (lane.input_pairs == 5) {   // pair 5 is added into strip 4
        float* l = m.eingang_l(3);
        float* r = m.eingang_r(3);
        const std::vector<float>& p5 = pair[4];
        for (int i = 0; i < block; ++i) {
          l[i] += p5[static_cast<size_t>(i)];
          r[i] += p5[static_cast<size_t>(i)];
        }
      }
      m.verarbeite(block, extra->ml.data(), extra->mr.data(), extra->cl.data(), extra->cr.data());
    }
  }

  void restart_emulated(int64_t s_h) {
    const cdj::Karte& k = kern->karte();
    ++gen;
    for (size_t i = 0; i < emu->d.size(); ++i) {
      cdj::AnsatzAuftrag a;
      a.quelle = &emu->q[i];
      a.s_h = s_h;
      a.anker = {k.beat_at(static_cast<double>(s_h)), 0.0};
      a.karte = k;
      a.generation = gen;
      emu->d[i]->ansetzen(a);
      cdj::KartenStand ks;
      ks.karte = k;
      ks.anker = a.anker;
      ks.generation = gen;
      emu->d[i]->karte_veroeffentlichen(ks);
      emu->d[i]->ring().setze_epoche(emu->d[i]->epoche());
    }
    emu->s = s_h;
  }

  // One cycle. Returns the timed part in ns (Kern::zyklus, the emulated stretchers, the second console, an onset restart).
  int64_t cycle() {
    if (lane.input_pairs > 0 || lane.strips == 8) fill_inputs();
    if (lane.input_pairs > 0)
      for (int p = 1; p <= 4; ++p) kern->ein(p, pair[static_cast<size_t>(p - 1)].data(), pair[static_cast<size_t>(p - 1)].data());
    const bool onset_now = onset_at >= 0 && onset_at < kern->sample() + block;
    const int64_t t0 = now_ns();
    kern->zyklus(block, t0);
    if (onset_now && emu) restart_emulated(kern->sample() + 8192);
    extra_work();
    const int64_t t1 = now_ns();
    if (onset_now) onset_at = -1;
    lader->einmal(*lr);
    cdj::Ereignis e;
    while (ere->hole(e))
      if (e.art == cdj::Ereignis::ARR_ALT) cdj::gib_wiedergabe(static_cast<cdj::ArrSnapshot*>(const_cast<void*>(e.zeiger)), cache);
    pace();
    return t1 - t0;
  }

  void write_cells() {
    fs::create_directories(arr_dir + "/audio");
    std::string tracks;
    for (int t = 1; t <= LOOP_TRACKS; ++t) {
      const std::string sha = std::string(63, 'a') + "0123456789abcdef"[t];
      std::vector<float> d(static_cast<size_t>(CELL_FRAMES) * 2);
      for (int64_t f = 0; f < CELL_FRAMES; ++f)
        d[static_cast<size_t>(2 * f)] = d[static_cast<size_t>(2 * f + 1)] =
            0.1f * std::sin(6.2831853f * (110.0f * static_cast<float>(t)) * static_cast<float>(f % 48000) / 48000.0f);
      std::ofstream(arr_dir + "/audio/" + sha + ".f32", std::ios::binary)
          .write(reinterpret_cast<const char*>(d.data()), static_cast<std::streamsize>(d.size() * sizeof(float)));
      char z[900];
      std::snprintf(z, sizeof z,
                    "%s{\"nr\":%d,\"art\":\"audio\",\"id\":\"s%d\",\"zellen\":[{\"index\":1,\"sha256\":\"%s\",\"datei\":\"%s/audio/%s.f32\",\"frames\":%lld,"
                    "\"beats\":4,\"art\":\"loop\",\"gain_db\":0,\"modus\":2}],\"clips\":[]}",
                    t > 1 ? "," : "", t, t, sha.c_str(), arr_dir.c_str(), sha.c_str(), static_cast<long long>(CELL_FRAMES));
      tracks += z;
    }
    std::ofstream(arr_dir + "/wiedergabe-1.json") << "{\"format\":\"cypherdj-arr/2\",\"nr\":1,\"spuren\":[" << tracks << "]}";
  }
};

double quantile(const std::vector<double>& v, double p) { return v[std::min(v.size() - 1, static_cast<size_t>(p * static_cast<double>(v.size())))]; }

}  // namespace

int main(int argc, char** argv) {
  if (!block_valid()) {
    std::fprintf(stderr, "kern_cost_stretch: KOSTEN_BLOCK must be 128 or 256\n");
    return 4;
  }
  if (argc < 3) {
    std::fprintf(stderr, "usage: kern_cost_stretch <cycles> <strips4|strips8|stretch1..stretch8|onset8|target>\n");
    return 4;
  }
  const int n = std::atoi(argv[1]);
  Bench b;
  if (n < 1 || !parse_lane(argv[2], b.lane)) {
    std::fprintf(stderr, "kern_cost_stretch: bad cycles or lane \"%s\"\n", argv[2]);
    return 4;
  }
  b.block = block_size();
  if (const char* ap = std::getenv("KOSTEN_ARR_PRIO")) {
    sched_param sp{};
    sp.sched_priority = std::atoi(ap);
    if (sched_setscheduler(0, SCHED_FIFO, &sp) != 0 || sched_getscheduler(0) != SCHED_FIFO) {
      std::fprintf(stderr, "kern_cost_stretch: KOSTEN_ARR_PRIO %d: SCHED_FIFO refused: %s\n", sp.sched_priority, std::strerror(errno));
      return 4;
    }
  }
  if (const char* pu = std::getenv("KOSTEN_PACE_US")) {
    char* end = nullptr;
    const long long us = std::strtoll(pu, &end, 10);
    if (end == pu || *end != '\0' || us <= 0) {
      std::fprintf(stderr, "kern_cost_stretch: KOSTEN_PACE_US \"%s\" is not a positive number of microseconds\n", pu);
      return 4;
    }
    b.pace_ns = us * 1000;
  }
  const bool keylock_off = std::getenv("COST_STRETCH_KEYLOCK_OFF") != nullptr;
  const LaneSpec& L = b.lane;
  const int blk = b.block;

  // synthetic signals: one second of 220 Hz, five input pair blocks
  b.table.resize(48000);
  for (int i = 0; i < 48000; ++i) b.table[static_cast<size_t>(i)] = 0.25f * std::sin(6.2831853f * 220.0f * static_cast<float>(i) / 48000.0f);
  b.pair.assign(5, std::vector<float>(static_cast<size_t>(blk), 0.0f));
  if (L.strips == 8) b.extra = std::make_unique<ExtraStrips>();

  b.ab = "/dev/shm/kern_cost_stretch_" + std::to_string(::getpid());
  b.arr_dir = b.ab + "_arr";
  fs::create_directories(b.ab);
  b.lader = std::make_unique<cdj::Lader>(b.ab, 3800LL << 20);
  b.lader->verbinde_konto(&b.konto);

  // material for the real decks: clicks, long enough for the warm-up, the measurement and the 6 % faster tempo
  if (L.decks_real > 0) {
    const long long beats = static_cast<long long>((WARM_LOAD + WARM_STRETCH + n + 200) * static_cast<double>(blk) / SPB128 * TEMPO_OFF) + 24;
    const std::string cmd = python3() + std::string(CYPHERDJ_DJK) + "/core/tests/deck/click_rendition.py --ziel " + b.ab + " --beats " + std::to_string(beats);
    int rc = 0;
    for (int d = 1; d <= L.decks_real; ++d)
      rc |= std::system((cmd + " --material-id c1c00000000000c" + std::to_string(d) + " > /dev/null").c_str());
    if (rc != 0) {
      std::fprintf(stderr, "kern_cost_stretch: material not created\n");
      return 2;
    }
  }
  if (L.loop_tracks > 0) b.write_cells();

  b.kern.reset(new cdj::Kern(L.decks_real > 0 ? MATERIAL_BPM * TEMPO_OFF : MATERIAL_BPM, b.ring, b.bef.get(), b.ere.get()));
  b.kern->verbinde_lader(b.lr.get());
  b.kern->setze_keylock_maschine(cdj::DehnerMaschine::Bungee, false);
  if (L.decks_real > 0 && !keylock_off) {
    if (!b.kern->keylock_ankuendigen() || !b.kern->keylock_bauen(0)) {   // the way of main.cpp, without JACK priority and without locking
      std::fprintf(stderr, "kern_cost_stretch: no keylock stretchers in the core (built without Bungee)\n");
      return 2;
    }
  }
  for (int d = 1; d <= L.decks_real; ++d) {
    char mid[24];
    std::snprintf(mid, sizeof mid, "c1c00000000000c%d", d);
    cdj::Befehl ld = b.neu(cdj::Befehl::DECK_LADEN, "leitstand");
    ld.deck = d;
    std::snprintf(ld.material_id, sizeof ld.material_id, "%s", mid);
    ld.bpm = MATERIAL_BPM;
    ld.fassung = 1;
    b.send(ld);
    cdj::Befehl f = b.neu(cdj::Befehl::TEIL, "pruefstand");
    std::snprintf(f.pfad, sizeof f.pfad, "deck/%d/fader", d);
    f.ab_beat = 4.0;
    f.wert = -6.0f;
    f.politik = 1;
    b.send(f);
    cdj::Befehl s = b.neu(cdj::Befehl::DECK_START, "andreas");
    s.deck = d;
    s.ab_beat = 8.0;
    s.quell_beat = 0.0;
    b.send(s);
  }
  if (L.loop_tracks > 0) {
    cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(b.arr_dir, 1, b.cache);
    if (!e.snap) {
      std::fprintf(stderr, "kern_cost_stretch: loops not loaded: %s\n", e.meldung.c_str());
      return 2;
    }
    cdj::Befehl al = b.neu(cdj::Befehl::ARR_LADEN, "andreas");
    al.zeiger = e.snap.release();
    al.arr_nr = 1;
    b.send(al);
  }
  for (int i = 0; i < 8; ++i) b.cycle();   // the snapshot and the first loads arrive
  if (L.loop_tracks > 0) {
    const double ab = std::floor(b.kern->karte().beat_at(static_cast<double>(b.kern->sample()))) + 4.0;
    for (int t = 1; t <= L.loop_tracks; ++t) {
      cdj::Befehl z = b.neu(cdj::Befehl::ARR_ZELLE_START, "andreas");
      std::snprintf(z.pfad, sizeof z.pfad, "s%d", t);
      z.nr = 1;
      z.ab_beat = ab;
      z.wert_beats = 0.0;
      b.send(z);
    }
  }
  for (int i = 0; i < WARM_LOAD; ++i) b.cycle();
  if (L.emulated > 0) {
    b.emu = std::make_unique<cdj_cost::StretchLoad>(L.emulated, blk);
    if (!b.emu->setup(b.kern->karte(), b.kern->sample() + 8192)) {
      std::fprintf(stderr, "kern_cost_stretch: no Bungee stretchers\n");
      return 2;
    }
  }
  for (int i = 0; i < WARM_STRETCH; ++i) b.cycle();

  // self-check
  for (int d = 1; d <= L.decks_real; ++d) {
    const cdj::Deck& dk = b.kern->deck(d);
    if (!dk.laeuft()) {
      std::fprintf(stderr, "kern_cost_stretch: self-check failed: deck %d does not run\n", d);
      return 2;
    }
    if (!dk.keylock_an() || dk.keylock_hoerweg() != 1) {
      std::fprintf(stderr, "kern_cost_stretch: self-check failed: deck %d runs without keylock (keylock_an %d, ring audible %d)\n", d, dk.keylock_an() ? 1 : 0,
                   dk.keylock_hoerweg());
      return 2;
    }
  }
  if (b.emu && b.emu->empty_rings() != 0) {
    std::fprintf(stderr, "kern_cost_stretch: self-check failed: %d emulated rings empty after the warm-up\n", b.emu->empty_rings());
    return 2;
  }
  if (L.loop_tracks > 0) {
    cdj::LaunchStand st[cdj::ARR_LAUNCH_SPUREN];
    const int cnt = b.kern->arrangement().launch_stand(st, cdj::ARR_LAUNCH_SPUREN);
    int playing = 0;
    for (int i = 0; i < cnt; ++i) playing += st[i].zelle == 1 ? 1 : 0;
    if (playing != L.loop_tracks) {
      std::fprintf(stderr, "kern_cost_stretch: self-check failed: %d of %d launch tracks play\n", playing, L.loop_tracks);
      return 2;
    }
  }
  const int64_t locked = b.konto.gesperrt();
  b.emu_empty_cycles = 0;

  // measurement
  std::vector<double> t;
  t.reserve(static_cast<size_t>(n));
  uint64_t over = 0;
  const double period_us = static_cast<double>(blk) * 1e6 / 48000.0;
  for (int z = 0; z < n; ++z) {
    if (L.onset && z > 0 && z % ONSET_PERIOD == 0) {
      const double ab = b.kern->karte().beat_at(static_cast<double>(b.kern->sample() + 3 * blk));
      for (int d = 1; d <= L.decks_real; ++d) {
        cdj::Befehl s = b.neu(cdj::Befehl::DECK_START, "andreas");
        s.deck = d;
        s.ab_beat = ab;
        s.quell_beat = 0.0;
        b.send(s);
      }
      b.onset_at = static_cast<int64_t>(b.kern->karte().sample_at(ab));
    }
    const double us = static_cast<double>(b.cycle()) / 1000.0;
    t.push_back(us);
    if (us > period_us) ++over;
  }
  uint64_t underruns = 0;
  for (int d = 1; d <= L.decks_real; ++d) underruns += b.kern->deck(d).keylock_unterlauf();
  std::sort(t.begin(), t.end());
  std::printf("%-8s cycles %d: median %.1f us, p99 %.1f us, p99.9 %.1f us, max %.1f us, over budget %llu, keylock underruns %llu\n", L.name.c_str(), n,
              quantile(t, 0.5), quantile(t, 0.99), quantile(t, 0.999), t.back(), static_cast<unsigned long long>(over), static_cast<unsigned long long>(underruns));
  std::printf(
      "{\"lage\":\"%s\",\"zyklen\":%d,\"median_us\":%.1f,\"p99_us\":%.1f,\"p999_us\":%.1f,\"max_us\":%.1f,\"over_budget\":%llu,\"keylock_underruns\":%llu,"
      "\"locked_bytes\":%lld,\"decks_real\":%d,\"stretchers_emulated\":%d,\"loop_tracks\":%d,\"strips\":%d,\"input_pairs_emulated\":%d}\n",
      L.name.c_str(), n, quantile(t, 0.5), quantile(t, 0.99), quantile(t, 0.999), t.back(), static_cast<unsigned long long>(over),
      static_cast<unsigned long long>(underruns), static_cast<long long>(locked), L.decks_real, L.emulated, L.loop_tracks, L.strips, L.input_pairs);
  return 0;
}

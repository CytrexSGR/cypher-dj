// DJ view places task 5 (decisions 7 and 8): the DJ-channel output of a group. A top group of a live snapshot with gruppe_dj = 1 or 2 adds into the stereo pair of that channel
// (Arrangement::dj_ausgang, handed by the kernel before block()) instead of the production master; the kernel adds the pair into the channel input of pad/1 or pad/2 before the strip.
// Offline (setze_dj_als_master, the render's switch) the group sums into the master and the production master tap like any group, and the pairs stay silent.
// Cases (Arrangement, Treiber with the pairs): 1 group on dj 1 (silent on the master pair, present on pair 1, bit-equal to the same group on the master), 2 group on dj 2 only on pair 2,
// 3 two groups on two channels do not leak into each other (exact zeros on the other pair), 4 offline switch (master equals the reference, pairs silent), 6 live: the PM tap carries no
// DJ group, 7 a group cleared while the other keeps playing (the other pair is bit-identical), 8 a tempo ramp keeps both on the grid, 9 a snapshot without DJ outputs equals the old output
// bit for bit (the flat golden of test_arr_ohne_inserts, with the pairs handed), and a caller without pairs hears a DJ group on the master, 10 offline: the production master tap carries the
// DJ group (level.ts hangs on it).
// (Case 11, the render program sets the offline switch, is test_render_dj_channel.cpp.)
// Container core K5: the DJ outputs are the four containers (nr 1..4 = A..D = deck/1, deck/2, pad/1, pad/2; nr 5 and 6 are gone, the loader refuses them, test_arr_lader). Interim until K8 the pair is
// added into the old mixer input of the container. Case 13 a group on nr 4 adds into pair index 3 and into nothing else (not the master sum, not the production master tap), groups on 1, 2 and 4 each give
// their own pair; case 14 (kernel): a group on nr 1 is measured behind the strip of deck/1 and follows its fader, and a playing deck on deck/1 plus the group give the sum of both; case 15 (kernel): a group on
// every container plays together, each on its own strip. case 16 (kernel): /pegel carries deck/N while a group leads into it on an empty deck, and nothing otherwise. case 17 (kernel): the envelope ring (the ear
// behind /hoeren) carries the channel deck/N while a group leads into it on an empty deck, at the measuring tap before the fader, and nothing otherwise. Case 18 (kernel, `cypherdj-arr/4` files): dj 1 sounds in
// container A (deck/1), dj 4 in container D (pad/2), each behind its own fader only. Case 19: a group on the DJ output of each place without a player (E to H,
// the loop player place L) shows its level in that place's slot of the envelope ring (the extension block) and in no other. Case 20: a recording of place E with the
// code the table gives it carries the module of E, the code of its neighbour F carries silence.
// Case 5 (kernel, real mixer): the channel input sums the module with a source that is already there (a test click on pad/1), and the strip acts on the module (fader).
// Mutations (CMakeLists.txt): ARR_DJ_INS_MASTER (1, 3: the DJ group is also in the master), ARR_DJ_OFFLINE_AUS (4, 10: the switch is ignored), ARR_DJ_NACH_STRIP (5: added behind the strip).
#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iterator>
#include <memory>
#include <string>
#include <vector>

#include "arr_build.h"
#include "arr_run.h"
#include "cypherdj/arr_playback.h"
#include "cypherdj/recording_thread.h"
#include "cypherdj/hulls.h"
#include "check.h"

bool g_waechter = false;

using namespace arrtest;
using cdj::ArrArt;

static constexpr int64_t V = 537;
#define TR(n) auto n##_p = std::make_unique<Treiber>(); Treiber& n = *n##_p;

static constexpr int KAN = cdj::PULT_PLACES;   // the DJ outputs, one per place of pult.json
struct Paare {   // what the DJ pairs held in each block, one sample after the other
  std::vector<float> l[KAN], r[KAN];
};
// like Treiber::lauf, plus the DJ pairs: zeroed and handed before every block (handed = false: a caller that does not know them)
static void lauf(Treiber& t, Paare& p, int64_t bis, bool handed = true) {
  float b[6][cdj::ARR_BLOCK];
  float dl[KAN][cdj::ARR_BLOCK], dr[KAN][cdj::ARR_BLOCK];
  while (t.s < bis) {
    const int n = t.n;
    for (auto& x : b) std::fill(x, x + n, 0.0f);
    for (int c = 0; c < KAN; ++c) {
      std::fill(dl[c], dl[c] + n, 0.0f);
      std::fill(dr[c], dr[c] + n, 0.0f);
    }
    if (handed) {
      float* pl[KAN];
      float* pr[KAN];
      for (int c = 0; c < KAN; ++c) {
        pl[c] = dl[c];
        pr[c] = dr[c];
      }
      t.arr.dj_ausgang(pl, pr);
    }
    t.arr.block(t.k, t.s, n, b[0], b[1], b[2], b[3], b[4], b[5]);
    t.l.insert(t.l.end(), b[0], b[0] + n);
    t.r.insert(t.r.end(), b[1], b[1] + n);
    t.ml.insert(t.ml.end(), b[2], b[2] + n);
    t.mr.insert(t.mr.end(), b[3], b[3] + n);
    t.cl.insert(t.cl.end(), b[4], b[4] + n);
    t.cr.insert(t.cr.end(), b[5], b[5] + n);
    t.pml.insert(t.pml.end(), t.arr.pm_l(), t.arr.pm_l() + n);
    t.pmr.insert(t.pmr.end(), t.arr.pm_r(), t.arr.pm_r() + n);
    for (int c = 0; c < KAN; ++c) {
      p.l[c].insert(p.l[c].end(), dl[c], dl[c] + n);
      p.r[c].insert(p.r[c].end(), dr[c], dr[c] + n);
    }
    t.s += n;
  }
}
// track 1 into group 1 (audio a1), track 2 into group 2 (audio a2), each group optional; dj1, dj2: the DJ channel of the group (0 = master). live: the head flag
static cdj::ArrSnapshot* snap(const cdj::ArrAudio* a1, const cdj::ArrAudio* a2, int dj1, int dj2, bool g1 = true, bool g2 = true, bool live = true, double von2 = 0.0, double laenge2 = 8.0) {
  Bau b(1);
  if (g1) b.spur(1, ArrArt::audio).clip(1, "c1", 0.0, 8.0, a1).ausgang(1, 1);
  if (g2) b.spur(2, ArrArt::audio).clip(2, "c2", von2, laenge2, a2).ausgang(2, 2);
  cdj::ArrSnapshot* s = b.fertig();
  s->live = live;
  if (g1) s->gruppe_dj[0] = static_cast<uint8_t>(dj1);
  if (g2) s->gruppe_dj[1] = static_cast<uint8_t>(dj2);
  return s;
}
static void spiele(Treiber& t, Paare& p, cdj::ArrSnapshot* s, int64_t bis = 99840, bool handed = true, int quant = 0) {
  t.laden(s);
  t.arr.start(0.0, quant, false, 0, V, 256, t.k);
  lauf(t, p, bis, handed);
}
static bool gleich(const std::vector<float>& a, const std::vector<float>& b) { return a.size() == b.size() && std::memcmp(a.data(), b.data(), a.size() * sizeof(float)) == 0; }
static bool nullen(const std::vector<float>& x, size_t von = 0, size_t bis = SIZE_MAX) {   // exactly 0.0f everywhere (and -0.0f too: the sign of zero is not asked)
  for (size_t i = von; i < x.size() && i < bis; ++i)
    if (x[i] != 0.0f) return false;
  return true;
}
static double spitze(const std::vector<float>& x, size_t von = 0, size_t bis = SIZE_MAX) {
  double m = 0.0;
  for (size_t i = von; i < x.size() && i < bis; ++i) m = std::max(m, static_cast<double>(std::fabs(x[i])));
  return m;
}
static int64_t einsatz(const std::vector<float>& x, int64_t ab = 0) {
  for (size_t i = static_cast<size_t>(ab); i < x.size(); ++i)
    if (std::fabs(x[i]) > 1e-4f) return static_cast<int64_t>(i);
  return -1;
}
static uint64_t fnv(uint64_t h, const std::vector<float>& v) {
  const unsigned char* q = reinterpret_cast<const unsigned char*>(v.data());
  for (size_t i = 0; i < v.size() * sizeof(float); ++i) h = (h ^ q[i]) * 1099511628211ULL;
  return h;
}

// ---- case 5: the kernel -------------------------------------------------------------------------------------------------------------------------------------------------------
static int64_t lade_roh(arr35::Lauf& x, int64_t nr, const std::string& text) {   // a playback file with the `live` head flag, loaded like the loader thread, handed to the core as ARR_LADEN
  x.ordner.roh(nr, text);
  cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(x.ordner.pfad, nr, x.cache);
  PRUEF(e.snap != nullptr);
  if (!e.snap) return -1;
  cdj::Befehl b = x.neu(cdj::Befehl::ARR_LADEN, "andreas");
  b.zeiger = e.snap.release();
  b.arr_nr = nr;
  return x.sende(b);
}
static std::string live_datei(arr35::Lauf& x, int64_t nr, const std::string& audio, int64_t frames, bool dj) {
  const std::string spur = "{\"nr\":1,\"art\":\"audio\",\"ausgang\":{\"art\":\"gruppe\",\"nr\":1},\"clips\":[" + x.ordner.clip("c1", 0.0, 8.0, audio, frames) + "]}";
  return "{\"format\":\"cypherdj-arr/2\",\"nr\":" + std::to_string(nr) + ",\"spuren\":[" + spur + "],\"live\":true,\"gruppen\":[{\"nr\":1,\"ausgang\":{\"art\":\"" + (dj ? "dj\",\"nr\":3" : "master\"") + "}}]}";
}
// K8: a container plays its DJ output only when its input is the module (art 2); the default is the player
static void modul_quelle(arr35::Lauf& x, int container) {
  cdj::Befehl b = x.neu(cdj::Befehl::CONTAINER_QUELLE, "andreas");
  b.nr = container;
  b.an = cdj::Kern::CONTAINER_ART_MODUL;
  x.sende(b);
}
// one kernel run of 3 s: pad/1 fader (dB), the module playing (module), the test click on pad/1 (klick); returns the master left
static std::vector<float> kern_lauf(const std::string& ab, double fader_db, bool modul, bool klick, bool dj = true) {
  arr35::Lauf x(ab, "test_arr_dj_kanal_kern");
  const int64_t FR = 400000;
  const std::string a = x.ordner.audio('a', FR, 0.25f);
  x.teil("pad/1/fader", static_cast<float>(fader_db), 0.0, 0.0);
  if (modul && dj) modul_quelle(x, 3);   // dj 3 is container C (pad/1)
  if (modul) {
    lade_roh(x, 1, live_datei(x, 1, a, FR, dj));
    x.start(0.0, 0);
  }
  if (klick) {
    cdj::Befehl b = x.neu(cdj::Befehl::KLICK);
    std::snprintf(b.pfad, sizeof b.pfad, "pad/1");
    b.an = 1;
    x.sende(b);
  }
  x.lauf(3 * 48000);
  return x.l;
}

// case 12: the swap that clears a module, at the audio quantum Q (256, 512, 1024), real kernel, mixer and strip, pad/1 at -12 dB. The fading tail of the removed group must stay in the DJ pair
// (behind the channel fader): no step and no peak above the steady level on the master. Own run loop, because k35::N is fixed at 256.
static std::vector<float> kern_swap(const std::string& ab, int Q, size_t* swap_out) {
  arr35::Lauf x(ab, "test_arr_dj_kanal_swap");
  const int64_t FR = 400000;
  const std::string a = x.ordner.audio('a', FR, 0.25f);
  x.teil("pad/1/fader", -12.0f, 0.0, 0.0);
  modul_quelle(x, 3);
  lade_roh(x, 1, live_datei(x, 1, a, FR, true));
  x.start(0.0, 0);
  std::vector<float> l;
  auto lauf = [&](int64_t bis) {
    while (x.kern->sample() < bis) {
      const int64_t n0 = x.kern->sample();
      const uint64_t w0 = cdj_lade(&x.ring->w);
      x.kern->zyklus(Q, n0 * 20833);
      const float* d = cdj_ring_daten_c(x.ring);
      if (static_cast<int64_t>(l.size()) < n0 + Q) l.resize(static_cast<size_t>(n0 + Q));
      for (int i = 0; i < Q; ++i) l[n0 + i] = d[((w0 + static_cast<uint64_t>(i)) % CDJ_RING_CAP) * 4 + 0];
      cdj::Ereignis e;
      while (x.ere->hole(e))
        if (e.art == cdj::Ereignis::ARR_ALT) cdj::gib_wiedergabe(static_cast<cdj::ArrSnapshot*>(const_cast<void*>(e.zeiger)), x.cache);
    }
  };
  lauf(48000 / Q * Q);
  *swap_out = static_cast<size_t>(x.kern->sample());
  lade_roh(x, 2, "{\"format\":\"cypherdj-arr/2\",\"nr\":2,\"spuren\":[],\"live\":true,\"gruppen\":[]}");   // the module is cleared
  lauf(static_cast<int64_t>(*swap_out) + 24000);
  return l;
}


// ---- K5: the containers A..D = deck/1, deck/2, pad/1, pad/2 ---------------------------------------------------------------------------------------------------------------------------
static constexpr const char* const (&KANAL_PFAD)[KAN] = cdj::PULT_CONTAINER_PFAD;   // the mixer channel behind DJ output nr = index + 1
static constexpr double ZU = -200.0;   // a closed fader
static std::vector<int> alle_plaetze() {
  std::vector<int> v;
  for (int c = 1; c <= KAN; ++c) v.push_back(c);
  return v;
}
// a live playback with one track and one group per entry: group i + 1 leads into DJ channel kan[i] (0 = master), every clip plays the audio sha
static std::string live_datei_n(arr35::Lauf& x, int64_t nr, const std::string& audio, int64_t frames, const std::vector<int>& kan) {
  std::string spuren, gruppen;
  for (size_t i = 0; i < kan.size(); ++i) {
    const std::string n = std::to_string(i + 1), id = "c" + n;
    spuren += std::string(i ? "," : "") + "{\"nr\":" + n + ",\"art\":\"audio\",\"ausgang\":{\"art\":\"gruppe\",\"nr\":" + n + "},\"clips\":[" + x.ordner.clip(id.c_str(), 0.0, 8.0, audio, frames) + "]}";
    gruppen += std::string(i ? "," : "") + "{\"nr\":" + n + ",\"ausgang\":{\"art\":\"" + (kan[i] ? "dj\",\"nr\":" + std::to_string(kan[i]) : std::string("master\"")) + "}}";
  }
  return "{\"format\":\"cypherdj-arr/4\",\"nr\":" + std::to_string(nr) + ",\"spuren\":[" + spuren + "],\"live\":true,\"gruppen\":[" + gruppen + "]}";
}
// one kernel run of 3 s: the faders of the containers (dB, indexed like KANAL_PFAD; a container beyond the list is closed), the groups kan (see live_datei_n), a deck playing on deck/1 (deck: its material id is in the working set); returns the master
struct Lauf6 {
  std::vector<float> l, r;
  int pegel_n[KAN] = {};                   // /pegel events of the channel KANAL_PFAD[c] over the run
  float pegel_max[KAN] = {};               // the largest value (dB) of those events (-1000 until one came)
};
static Lauf6 kern_lauf6(const std::string& ab, const std::vector<double>& fader, const std::vector<int>& kan, bool deck = false, cdj_huellen_kopf* huellen = nullptr) {
  arr35::Lauf x(ab, "test_arr_dj_kanal_kern6");
  if (huellen) x.kern->verbinde_huellen(huellen);   // case 17: the envelope ring of the ear
  const int64_t FR = 400000;
  const std::string a = x.ordner.audio('a', FR, 0.25f);
  for (int c = 0; c < KAN; ++c) x.teil((std::string(KANAL_PFAD[c]) + "/fader").c_str(), static_cast<float>(c < static_cast<int>(fader.size()) ? fader[c] : ZU), 0.0, 0.0, "andreas");   // a hand fader: the deck load ends running parts of every other source on deck/N/fader (Review 2026-11-19)
  if (deck) x.k35::Lauf::laden(1, "a2a0000000000e01");   // the deck is loaded first (the loader answers within a few cycles) and starts at kern beat 2 (sample 45000)
  for (int nr : kan) modul_quelle(x, nr);
  x.lauf(4 * k35::N);   // in every run, so the group starts at the same sample with and without the deck
  if (!kan.empty()) {
    lade_roh(x, 1, live_datei_n(x, 1, a, FR, kan));
    x.start(0.0, 0);
  }
  if (deck) x.k35::Lauf::start(1, 2.0);
  x.lauf(135000);
  Lauf6 e{x.l, x.r};
  for (float& m : e.pegel_max) m = -1000.0f;
  for (const cdj::Ereignis& v : x.ev) {
    if (v.art != cdj::Ereignis::PEGEL) continue;
    for (int c = 0; c < KAN; ++c)
      if (std::strcmp(v.pfad, KANAL_PFAD[c]) == 0) {
        ++e.pegel_n[c];
        e.pegel_max[c] = std::max(e.pegel_max[c], v.pegel[0]);
      }
  }
  return e;
}

int main() {
  auto a = Audio::gleich(400000, 0.25f);
  auto c = Audio::gleich(400000, 0.5f);
  {  // 1 a group on dj 1: silent on the master pair and the PM tap, present on pair 1, bit-equal to the same group on the master in a reference run
    TR(ref) TR(t) Paare pr, pt;
    spiele(ref, pr, snap(&a->a, &c->a, 0, 0, true, false));
    spiele(t, pt, snap(&a->a, &c->a, 1, 0, true, false));
    PRUEF(spitze(ref.l) > 0.1);   // negative control: on the master the group sounds
    PRUEF(nullen(t.l) && nullen(t.r) && nullen(t.pml) && nullen(t.pmr));
    PRUEF(gleich(pt.l[0], ref.l) && gleich(pt.r[0], ref.r));
    PRUEF(nullen(pt.l[1]) && nullen(pt.r[1]));
  }
  {  // 2 a group on dj 2 only on pair 2 (the channel number is the channel's, not the group's)
    TR(ref) TR(t) Paare pr, pt;
    spiele(ref, pr, snap(&a->a, &c->a, 0, 0, false, true));
    spiele(t, pt, snap(&a->a, &c->a, 0, 2, false, true));
    PRUEF(spitze(ref.l) > 0.1);
    PRUEF(nullen(t.l) && nullen(t.r));
    PRUEF(gleich(pt.l[1], ref.l) && gleich(pt.r[1], ref.r));
    PRUEF(nullen(pt.l[0]) && nullen(pt.r[0]));
  }
  {  // 3 two groups on two channels do not leak into each other: each pair equals its group alone, the other pair holds exact zeros when its group is not there
    TR(r1) TR(r2) TR(t) TR(s1) TR(s2) Paare p1, p2, pt, q1, q2;
    spiele(r1, p1, snap(&a->a, &c->a, 0, 0, true, false));
    spiele(r2, p2, snap(&a->a, &c->a, 0, 0, false, true));
    spiele(t, pt, snap(&a->a, &c->a, 1, 2));
    PRUEF(gleich(pt.l[0], r1.l) && gleich(pt.r[0], r1.r));
    PRUEF(gleich(pt.l[1], r2.l) && gleich(pt.r[1], r2.r));
    PRUEF(nullen(t.l) && nullen(t.r) && nullen(t.pml));
    PRUEF(spitze(pt.l[0]) > 0.1 && spitze(pt.l[1]) > 0.2);   // the two channels carry different levels (0.25 and 0.5 sources)
    spiele(s1, q1, snap(&a->a, &c->a, 1, 2, true, false));   // only group 1 there: pair 2 exactly silent
    spiele(s2, q2, snap(&a->a, &c->a, 1, 2, false, true));   // only group 2 there: pair 1 exactly silent
    PRUEF(nullen(q1.l[1]) && nullen(q1.r[1]) && spitze(q1.l[0]) > 0.1);
    PRUEF(nullen(q2.l[0]) && nullen(q2.r[0]) && spitze(q2.l[1]) > 0.2);
  }
  {  // 4 the offline switch: both DJ groups sum into the master (equal to the run with both on the master), the pairs stay silent (also when handed)
    TR(ref) TR(t) Paare pr, pt;
    spiele(ref, pr, snap(&a->a, &c->a, 0, 0));
    t.arr.setze_dj_als_master();
    spiele(t, pt, snap(&a->a, &c->a, 1, 2));
    PRUEF(spitze(ref.l) > 0.3);
    PRUEF(gleich(t.l, ref.l) && gleich(t.r, ref.r));
    PRUEF(nullen(pt.l[0]) && nullen(pt.r[0]) && nullen(pt.l[1]) && nullen(pt.r[1]));
    PRUEF(t.arr.dj_nr(1) == 1 && t.arr.dj_nr(2) == 2 && t.arr.dj_nr(3) == 0);   // the snapshot still names the channels; the switch only routes
  }
  // case 5: below, with the kernel
  {  // 6 live (switch off): the PM tap carries no DJ group; a project with the group on the master does
    TR(ref) TR(t) Paare pr, pt;
    spiele(ref, pr, snap(&a->a, &c->a, 0, 0));
    spiele(t, pt, snap(&a->a, &c->a, 1, 2));
    PRUEF(spitze(ref.pml) > 0.3);
    PRUEF(nullen(t.pml) && nullen(t.pmr));
  }
  {  // 7 a group cleared while the other keeps playing: group 2 goes at block 200; pair 1 is bit-identical to group 1 alone for the whole run, pair 2 plays and then falls silent
    TR(ref) TR(t) Paare pr, pt;
    spiele(ref, pr, snap(&a->a, &c->a, 0, 0, true, false), 120000);
    t.laden(snap(&a->a, &c->a, 1, 2));
    t.arr.start(0.0, 0, false, 0, V, 256, t.k);
    lauf(t, pt, 51200);
    t.laden(snap(&a->a, &c->a, 1, 2, true, false));   // group 2 (track 2) removed
    lauf(t, pt, 120000);
    PRUEF(gleich(pt.l[0], ref.l) && gleich(pt.r[0], ref.r));
    PRUEF(spitze(pt.l[1], 40000, 51200) > 0.2);                       // group 2 played before the swap
    PRUEF(spitze(pt.l[1], 51200, 51200 + 200) > 0.0);                 // the 96-sample tail of the removed group's track ends in the DJ pair (held channel), not on the master
    PRUEF(nullen(pt.l[1], 51200 + 4096, 120000) && nullen(pt.r[1], 51200 + 4096, 120000));   // and is silent after its fade
    { size_t n0 = 0, z0 = 0, z1 = 0; for (size_t i = 0; i < t.l.size(); ++i) if (t.l[i] != 0.0f) { if (!n0) z0 = i; z1 = i; ++n0; }
      std::printf("7: master nonzero %zu samples, first %zu last %zu\n", n0, z0, z1); }
    PRUEF(nullen(t.l) && nullen(t.r));
  }
  {  // 8 a tempo ramp 128 to 140 over 4 beats from beat 4 keeps both groups on the grid: impulses at beat 8 (channel 1) and beat 12 (channel 2) land where they land on the master
    auto imp = Audio::impuls(40000);
    auto mk = [&](int dj1, int dj2, bool g1, bool g2) {
      Bau b(1);
      if (g1) b.spur(1, ArrArt::audio).clip(1, "c1", 8.0, 2.0, &imp->a).ausgang(1, 1);
      if (g2) b.spur(2, ArrArt::audio).clip(2, "c2", 12.0, 2.0, &imp->a).ausgang(2, 2);
      cdj::ArrSnapshot* s = b.fertig();
      s->live = true;
      if (g1) s->gruppe_dj[0] = static_cast<uint8_t>(dj1);
      if (g2) s->gruppe_dj[1] = static_cast<uint8_t>(dj2);
      return s;
    };
    TR(r1) TR(r2) TR(t) Paare p1, p2, pt;
    for (Treiber* x : {&r1, &r2, &t}) x->k.rampe(4.0, 140.0, 4.0);
    spiele(r1, p1, mk(0, 0, true, false), 270000);
    spiele(r2, p2, mk(0, 0, false, true), 270000);
    spiele(t, pt, mk(1, 2, true, true), 270000);
    const int64_t e1 = einsatz(pt.l[0]), e2 = einsatz(pt.l[1]);
    std::printf("8: impulse onsets: channel 1 %lld (master reference %lld, grid %lld), channel 2 %lld (master reference %lld, grid %lld)\n", static_cast<long long>(e1),
                static_cast<long long>(einsatz(r1.l)), static_cast<long long>(std::llround(t.k.sample_at(8.0))), static_cast<long long>(e2), static_cast<long long>(einsatz(r2.l)),
                static_cast<long long>(std::llround(t.k.sample_at(12.0))));
    PRUEF(e1 > 0 && e2 > e1);
    PRUEF(e1 == einsatz(r1.l) && e2 == einsatz(r2.l));
    PRUEF(std::llabs((e2 - e1) - (std::llround(t.k.sample_at(12.0)) - std::llround(t.k.sample_at(8.0)))) <= 2);   // the same distance as the tempo map's grid (a fixed start offset aside)
    PRUEF(gleich(pt.l[0], r1.l) && gleich(pt.l[1], r2.l) && gleich(pt.r[0], r1.r) && gleich(pt.r[1], r2.r));
    PRUEF(nullen(t.l) && nullen(t.r));
  }
  {  // 9 a snapshot without DJ outputs: the old output bit for bit. The flat golden of test_arr_ohne_inserts (32 tracks, 2 groups, 2 returns, no insert) with the pairs handed: the same hash,
     // the pairs exactly silent. And a caller that hands no pairs hears a DJ group on the master (nothing lost), equal to the group on the master.
    std::vector<std::unique_ptr<Audio>> au;
    for (int i = 0; i < 32; ++i) au.push_back(Audio::sinus(400000, 220.0 * (1.0 + i / 10.0), 0.02f));
    TR(t) Paare pt;
    Bau b(1);
    for (int i = 1; i <= 32; ++i) {
      const std::string id = "c" + std::to_string(i);
      b.spur(i, ArrArt::audio).clip(i, id.c_str(), 0.0, 8.0, &au[i - 1]->a);
      if (i <= 8) b.ausgang(i, 1);
      else if (i <= 12) b.ausgang(i, 2);
    }
    cdj::ArrSnapshot* s = b.fertig();
    s->ret_da[0] = s->ret_da[1] = true;
    for (int i = 1; i <= 32; ++i) {
      const std::string p = "spur/" + std::to_string(i) + "/";
      t.arr.setze_sofort(t.tab.suche((p + "fader").c_str()), -static_cast<float>(i % 7));
      t.arr.setze_sofort(t.tab.suche((p + "pan").c_str()), static_cast<float>((i % 5) - 2) * 0.4f);
      if (i <= 4) t.arr.setze_sofort(t.tab.suche((p + "send/1").c_str()), -6.0f);
      if (i >= 20 && i <= 22) t.arr.setze_sofort(t.tab.suche((p + "send/2").c_str()), -3.0f);
    }
    t.arr.setze_sofort(t.tab.suche("grp/1/send/2"), -9.0f);
    spiele(t, pt, s, 130000, true, 2);   // quantised start as in the original test
    uint64_t h = 1469598103934665603ULL;
    h = fnv(h, t.l);
    h = fnv(h, t.r);
    h = fnv(h, t.pml);
    h = fnv(h, t.pmr);
    std::printf("9: flat golden hash 0x%016llxULL\n", static_cast<unsigned long long>(h));
    PRUEF(h == 0x33712f9fc6623bd3ULL);   // kGolden of test_arr_without_inserts.cpp
    PRUEF(nullen(pt.l[0]) && nullen(pt.r[0]) && nullen(pt.l[1]) && nullen(pt.r[1]));
    TR(ref) TR(u) Paare pr, pu;
    spiele(ref, pr, snap(&a->a, &c->a, 0, 0, true, false));
    spiele(u, pu, snap(&a->a, &c->a, 1, 0, true, false), 99840, false);   // the pairs are not handed
    PRUEF(gleich(u.l, ref.l) && gleich(u.r, ref.r) && gleich(u.pml, ref.pml));
    PRUEF(nullen(pu.l[0]));
  }
  {  // 10 offline: the production master tap (pm_abgriff, the render's abgriff 'produktion') carries the DJ group, equal to the run with the group on the master
    TR(ref) TR(t) Paare pr, pt;
    spiele(ref, pr, snap(&a->a, &c->a, 0, 0));
    t.arr.setze_dj_als_master();
    spiele(t, pt, snap(&a->a, &c->a, 1, 2));
    PRUEF(spitze(ref.pml) > 0.3);
    PRUEF(gleich(t.pml, ref.pml) && gleich(t.pmr, ref.pmr));
  }
  {  // 13 K5: a group on nr 4 (container D) adds into the pair of index 3 and into nothing else: not the master sum, not the production master tap; with groups on 1, 2 and 4 each pair carries only its own
    auto e = Audio::gleich(400000, 0.125f);
    TR(ref) TR(t) Paare pr, pt;
    spiele(ref, pr, snap(&a->a, &c->a, 0, 0, true, false));
    spiele(t, pt, snap(&a->a, &c->a, 4, 0, true, false));
    PRUEF(spitze(ref.l) > 0.1);   // negative control: on the master the group sounds
    PRUEF(nullen(t.l) && nullen(t.r) && nullen(t.pml) && nullen(t.pmr));
    PRUEF(gleich(pt.l[3], ref.l) && gleich(pt.r[3], ref.r));
    for (int k = 0; k < KAN; ++k)
      if (k != 3) PRUEF(nullen(pt.l[k]) && nullen(pt.r[k]));
    // nr 3..4 each reach their own pair (index nr - 1) and no other
    for (int nr = 3; nr <= 4; ++nr) {
      TR(u) Paare pu;
      spiele(u, pu, snap(&a->a, &c->a, 0, nr, false, true));
      PRUEF(nullen(u.l) && nullen(u.r) && nullen(u.pml));
      for (int k = 0; k < KAN; ++k) {
        if (k == nr - 1) PRUEF(spitze(pu.l[k]) > 0.2 && spitze(pu.r[k]) > 0.2);
        else PRUEF(nullen(pu.l[k]) && nullen(pu.r[k]));
      }
    }
    // three groups on 1, 2 and 4: each pair equals its group alone, the others are exact zeros
    Bau b(1);
    b.spur(1, ArrArt::audio).clip(1, "c1", 0.0, 8.0, &a->a).ausgang(1, 1);
    b.spur(2, ArrArt::audio).clip(2, "c2", 0.0, 8.0, &c->a).ausgang(2, 2);
    b.spur(3, ArrArt::audio).clip(3, "c3", 0.0, 8.0, &e->a).ausgang(3, 3);
    cdj::ArrSnapshot* s = b.fertig();
    s->live = true;
    s->gruppe_dj[0] = 1;
    s->gruppe_dj[1] = 2;
    s->gruppe_dj[2] = 4;
    TR(r1) TR(r2) TR(r3) TR(d) Paare p1, p2, p3, pd;
    spiele(r1, p1, snap(&a->a, &c->a, 0, 0, true, false));
    spiele(r2, p2, snap(&a->a, &c->a, 0, 0, false, true));
    {
      Bau b3(1);
      b3.spur(3, ArrArt::audio).clip(3, "c3", 0.0, 8.0, &e->a).ausgang(3, 3);
      spiele(r3, p3, b3.fertig());
    }
    spiele(d, pd, s);
    PRUEF(spitze(r3.l) > 0.05);
    PRUEF(gleich(pd.l[0], r1.l) && gleich(pd.l[1], r2.l) && gleich(pd.l[3], r3.l) && gleich(pd.r[3], r3.r));
    PRUEF(nullen(pd.l[2]) && nullen(pd.r[2]));
    PRUEF(nullen(d.l) && nullen(d.r) && nullen(d.pml) && nullen(d.pmr));
    PRUEF(d.arr.dj_nr(3) == 4 && d.arr.dj_kanal_aktiv(4) && d.arr.dj_kanal_aktiv(1) && !d.arr.dj_kanal_aktiv(3) && !d.arr.dj_kanal_aktiv(5) && !d.arr.dj_kanal_aktiv(6) && !d.arr.dj_kanal_aktiv(0));
    // the offline switch routes nr 3..4 into the master like nr 1 and 2
    TR(o) TR(om) Paare po, pom;
    spiele(om, pom, snap(&a->a, &c->a, 0, 0, true, false));
    o.arr.setze_dj_als_master();
    spiele(o, po, snap(&a->a, &c->a, 4, 0, true, false));
    PRUEF(gleich(o.l, om.l) && gleich(o.pml, om.pml));
    for (int k = 0; k < KAN; ++k) PRUEF(nullen(po.l[k]) && nullen(po.r[k]));
  }
  {  // 5 the kernel (real mixer, real strip): the module on dj 1 reaches pad/1; the channel input sums it with a source already there (the test click on pad/1); the strip acts on the module
    k35::Arbeitsbestand ab("test_arr_dj_kanal_ab");
    const std::vector<float> m0 = kern_lauf(ab.pfad, 0.0, true, false);                // module alone, fader 0 dB
    const std::vector<float> m6 = kern_lauf(ab.pfad, -6.0, true, false);               // module alone, fader -6 dB
    const std::vector<float> k6 = kern_lauf(ab.pfad, -6.0, false, true);               // click alone, fader -6 dB
    const std::vector<float> b6 = kern_lauf(ab.pfad, -6.0, true, true);                // both, fader -6 dB
    const std::vector<float> g0 = kern_lauf(ab.pfad, 0.0, true, false, false);         // the same module on the master (no DJ output): what the master carries without the new routing
    const size_t w0 = 100000, w1 = 130000;                                              // a window after the click and the module settled
    std::printf("5: module alone at 0 dB peak %.6f, at -6 dB %.6f, click alone at -6 dB %.6f, both %.6f, module on the master %.6f\n", spitze(m0, w0, w1), spitze(m6, w0, w1),
                spitze(k6, 0), spitze(b6, 0), spitze(g0, w0, w1));
    PRUEF(spitze(m0, w0, w1) > 0.05);
    PRUEF_NAH(spitze(m6, w0, w1) / spitze(m0, w0, w1), std::pow(10.0, -6.0 / 20.0), 2e-3);   // the channel fader acts on the module
    PRUEF(spitze(k6, 0) > 0.01);
    // the click sample: both together equal the sum of the two alone, sample for sample (the strip is linear at these levels)
    const int64_t ek = einsatz(k6);
    PRUEF(ek > 0);
    double fehler = 0.0;
    for (size_t i = 0; i < b6.size() && i < m6.size() && i < k6.size(); ++i) fehler = std::max(fehler, std::fabs(static_cast<double>(b6[i]) - m6[i] - k6[i]));
    std::printf("5: largest difference between both and the sum of the two alone: %.3g (first click sample %lld)\n", fehler, static_cast<long long>(ek));
    PRUEF(fehler < 1e-5);
    PRUEF(spitze(b6, 0) > spitze(m6, 0) + 0.001);   // the click really is in the sum
  }
  {  // 14 K5, the kernel: a group on nr 1 (container A) is measured behind the strip of deck/1 and follows its fader; a playing deck on deck/1 and the group give the sum of both
    k35::Arbeitsbestand ab("test_arr_dj_kanal_ab14");
    k35::traeger(ab.pfad, "a2a0000000000e01", "--ohne-klick --traeger 0.1");   // the deck: a 12 kHz carrier on the right, silence on the left
    const double zu = -200.0;
    const std::vector<double> f0 = {0.0}, f6 = {-6.0}, fz = {zu};
    const size_t w0 = 100000, w1 = 130000;
    const Lauf6 g0 = kern_lauf6(ab.pfad, f0, {1});    // the group alone, deck/1 at 0 dB
    const Lauf6 g6 = kern_lauf6(ab.pfad, f6, {1});    // the same at -6 dB
    const Lauf6 gz = kern_lauf6(ab.pfad, fz, {1});    // the same with deck/1 closed: nothing may reach the master by another way
    const Lauf6 d0 = kern_lauf6(ab.pfad, f0, {}, true);   // the deck alone
    const Lauf6 b0 = kern_lauf6(ab.pfad, f0, {1}, true);  // both
    std::printf("14: group alone at 0 dB peak %.6f, at -6 dB %.6f, closed %.3g; deck alone (right) %.6f; both (right) %.6f\n", spitze(g0.l, w0, w1), spitze(g6.l, w0, w1), spitze(gz.l, 0),
                spitze(d0.r, w0, w1), spitze(b0.r, w0, w1));
    PRUEF(spitze(g0.l, w0, w1) > 0.05);
    PRUEF_NAH(spitze(g6.l, w0, w1) / spitze(g0.l, w0, w1), std::pow(10.0, -6.0 / 20.0), 2e-3);   // the fader of deck/1 acts on the group
    PRUEF(spitze(gz.l, 0) < 1e-6 && spitze(gz.r, 0) < 1e-6);                                     // closed: silent, so nothing went into the production sum
    PRUEF(spitze(d0.r, w0, w1) > 0.01);
    // K8: container A takes the module or the player, not both: with the module chosen the playing deck is displaced and the run equals the group alone
    double fehler = 0.0;
    for (size_t i = 0; i < b0.r.size() && i < g0.r.size(); ++i) fehler = std::max(fehler, std::fabs(static_cast<double>(b0.r[i]) - g0.r[i]));
    for (size_t i = 0; i < b0.l.size() && i < g0.l.size(); ++i) fehler = std::max(fehler, std::fabs(static_cast<double>(b0.l[i]) - g0.l[i]));
    std::printf("14: largest difference between group plus deck and the group alone: %.3g\n", fehler);
    PRUEF(fehler < 1e-5);
  }
  {  // 15 K5, the review focus: groups on all containers in one playback. With only the fader of channel c open the master carries exactly what the group of c
     // alone gives through its strip, and with all faders closed it is silent: every group plays on its own channel and nothing reaches the production sum
    k35::Arbeitsbestand ab("test_arr_dj_kanal_ab15");
    const double zu = -200.0;
    const std::vector<double> fz(KAN, zu);
    const Lauf6 alle_zu = kern_lauf6(ab.pfad, fz, alle_plaetze());
    PRUEF(spitze(alle_zu.l, 0) < 1e-6 && spitze(alle_zu.r, 0) < 1e-6);
    for (int k = 0; k < KAN; ++k) {
      std::vector<double> fk(KAN, zu);
      fk[k] = 0.0;
      const Lauf6 alle = kern_lauf6(ab.pfad, fk, alle_plaetze());
      const Lauf6 allein = kern_lauf6(ab.pfad, fk, {k + 1});
      std::printf("15: channel %s open: all groups peak %.6f, its group alone %.6f\n", KANAL_PFAD[k], spitze(alle.l, 100000, 130000), spitze(allein.l, 100000, 130000));
      PRUEF(spitze(allein.l, 100000, 130000) > 0.05);
      double d = 0.0;
      for (size_t i = 0; i < alle.l.size() && i < allein.l.size(); ++i) d = std::max(d, std::fabs(static_cast<double>(alle.l[i]) - allein.l[i]));
      PRUEF(d < 1e-4);   // the other groups are closed behind their faders (-200 dB), not on this channel and not on the master
    }
  }
  {  // 16 K5, level reporting: a group on nr 1 plays on deck/1 while no track is loaded; /pegel carries deck/1 with the level of the strip. Without such a group an unloaded deck reports nothing
     // (as before), a group on nr 1 does not make deck/2 report, and a loaded deck still reports
    k35::Arbeitsbestand ab("test_arr_dj_kanal_ab16");
    k35::traeger(ab.pfad, "a2a0000000000e01", "--ohne-klick --traeger 0.1");
    const double zu = -200.0;
    const std::vector<double> f0 = {0.0, 0.0};   // deck/1 and deck/2 open
    const Lauf6 mit = kern_lauf6(ab.pfad, f0, {1});                  // group on deck/1, no deck loaded
    const Lauf6 ohne = kern_lauf6(ab.pfad, f0, {});                  // nothing at all
    const Lauf6 geladen = kern_lauf6(ab.pfad, f0, {}, true);         // a loaded, playing deck 1 and no group
    std::printf("16: group on deck/1: %d events, peak %.2f dB; deck/2 %d events; nothing: deck/1 %d events; loaded deck 1: %d events, peak %.2f dB\n", mit.pegel_n[0], mit.pegel_max[0], mit.pegel_n[1],
                ohne.pegel_n[0], geladen.pegel_n[0], geladen.pegel_max[0]);
    PRUEF(mit.pegel_n[0] > 10);                                       // 20 Hz over 2.8 s
    PRUEF(mit.pegel_max[0] > -30.0f && mit.pegel_max[0] < 0.0f);      // the group's peak through the strip (0.18 is -15 dB), not silence
    PRUEF(mit.pegel_n[1] == 0);                                       // the other deck channel is still silent without a deck
    PRUEF(ohne.pegel_n[0] == 0 && ohne.pegel_n[1] == 0);              // an unloaded deck without a group reports nothing, as before
    PRUEF(geladen.pegel_n[0] > 10);                                   // a loaded deck reports as before
  }
  {  // 17 the ear (envelope ring, /hoeren): a group on nr 2 (container B) plays on deck/2 while no track is loaded. The ring channel 1 (deck/2) carries it, behind a closed fader too (the tap sits before the fader);
     // deck/1 stays silent, an unloaded deck without a group stays silent, and a loaded deck still fills its channel
    k35::Arbeitsbestand ab("test_arr_dj_kanal_ab17");
    k35::traeger(ab.pfad, "a2a0000000000e01", "--ohne-klick --traeger 0.1");
    const double zu = -200.0;
    const std::vector<double> f0(KAN, zu);   // every channel closed
    auto ring = [&](const std::vector<int>& kan, bool deck, double (&spitze_kanal)[2]) {
      auto* h = static_cast<cdj_huellen_kopf*>(std::aligned_alloc(64, CDJ_HUELLEN_BYTES));
      cdj_huellen_init(h);
      kern_lauf6(ab.pfad, f0, kan, deck, h);
      const uint64_t w = cdj_lade(&h->w);
      spitze_kanal[0] = spitze_kanal[1] = 0.0;
      for (uint64_t r = (w > 2000 ? w - 2000 : 0); r < w; ++r)
        for (int c = 0; c < 2; ++c) spitze_kanal[c] = std::max(spitze_kanal[c], static_cast<double>(cdj_huellen_ort(h, r, static_cast<unsigned>(c))->spitze));
      std::free(h);
      return w;
    };
    double mit[2], ohne[2], geladen[2];
    const uint64_t wm = ring({2}, false, mit);     // group on deck/2, no deck loaded
    ring({}, false, ohne);                         // nothing at all
    ring({}, true, geladen);                       // a loaded, playing deck 1, no group
    std::printf("17: ring over %llu records; group on deck/2: deck/1 %.4f deck/2 %.4f; nothing: %.4f %.4f; loaded deck 1: %.4f %.4f\n", static_cast<unsigned long long>(wm), mit[0], mit[1], ohne[0], ohne[1],
                geladen[0], geladen[1]);
    PRUEF(wm > 1000);
    PRUEF(mit[1] > 0.05);                           // the group's 0.18 peak at the tap, fader closed
    PRUEF(mit[0] == 0.0);                           // deck/1 has neither a track nor a group
    PRUEF(ohne[0] == 0.0 && ohne[1] == 0.0);        // as before: an unbelegt deck channel stays at zero
    PRUEF(geladen[0] > 0.01 && geladen[1] == 0.0);  // a loaded deck still fills its channel, as before
  }
  {  // 18 K5: `cypherdj-arr/4` files, the kernel. dj 1 sounds in container A (deck/1), dj 4 in container D (pad/2), each only behind its own fader; a DJ output beyond the last place is refused by the loader (test_arr_lader)
    k35::Arbeitsbestand ab("test_arr_dj_kanal_ab18");
    const double zu = -200.0;
    const size_t w0 = 100000, w1 = 130000;
    for (int nr = 1; nr <= KAN; ++nr) {
      std::vector<double> f(KAN, zu), g(KAN, zu);
      f[nr - 1] = 0.0;   // only the fader of the container of this DJ output open
      const Lauf6 offen = kern_lauf6(ab.pfad, f, {nr});
      const Lauf6 zu_ = kern_lauf6(ab.pfad, g, {nr});
      const Lauf6 fremd = kern_lauf6(ab.pfad, f, {nr % KAN + 1});   // the module sits in another container: the open fader does not hear it
      std::printf("18: dj %d: container %s open peak %.6f, all faders closed %.3g, the module in another container %.3g\n", nr, KANAL_PFAD[nr - 1], spitze(offen.l, w0, w1), spitze(zu_.l, 0), spitze(fremd.l, 0));
      PRUEF(spitze(offen.l, w0, w1) > 0.05);
      PRUEF(spitze(zu_.l, 0) < 1e-6 && spitze(zu_.r, 0) < 1e-6);
      PRUEF(spitze(fremd.l, 0) < 1e-6 && spitze(fremd.r, 0) < 1e-6);
    }
  }
  {  // 19 the ear on the places without a player: their level sits in the extension block of the envelope ring, one slot each
    k35::Arbeitsbestand ab("test_arr_dj_kanal_ab19");
    const std::vector<double> fz(KAN, ZU);   // closed: the tap sits before the fader
    int ohne_player = 0;
    for (int nr = 1; nr <= KAN; ++nr) {
      if (cdj::player_of_place(nr) != cdj::PULT_NO_PLAYER) continue;
      ++ohne_player;
      auto* h = static_cast<cdj_huellen_kopf*>(std::aligned_alloc(64, CDJ_HUELLEN_BYTES));
      cdj_huellen_init(h);
      kern_lauf6(ab.pfad, fz, {nr}, false, h);
      const uint64_t w = cdj_lade(&h->w);
      PRUEF(w > 2000);
      for (int andere = 1; andere <= KAN; ++andere) {
        if (cdj::player_of_place(andere) != cdj::PULT_NO_PLAYER) continue;
        const int slot = cdj::envelope_slot_of_place(andere);
        PRUEF(slot >= static_cast<int>(CDJ_HUELLEN_KANAELE));
        if (slot < static_cast<int>(CDJ_HUELLEN_KANAELE)) continue;
        double pk = 0.0;
        for (uint64_t rr = w - 2000; rr < w; ++rr)
          pk = std::max(pk, static_cast<double>(cdj_huellen_zusatz_ort(h, rr, static_cast<unsigned>(slot) - CDJ_HUELLEN_KANAELE)->spitze));
        std::printf("19: group on %s: ring slot %d (%s) peak %.4f\n", KANAL_PFAD[nr - 1], slot, KANAL_PFAD[andere - 1], pk);
        if (andere == nr) PRUEF(pk > 0.05);
        else PRUEF(pk == 0.0);
      }
      std::free(h);
    }
    PRUEF(ohne_player == KAN - cdj::PULT_PLAYERS);
  }
  {  // 20 a recording of place E lands with its code: the take on that code carries the module of E, the take on the code of F is silent
    k35::Arbeitsbestand ab("test_arr_dj_kanal_ab20");
    const int e = cdj::PULT_PLAYERS + 1, f = e + 1;   // the first two places without a player
    auto code_von = [](int platz) {
      for (const cdj::PultRecCode& c : cdj::PULT_REC_CODE)
        if (c.kind == cdj::PultRecKind::place && c.member == platz) return c.code;
      return -1;
    };
    PRUEF(code_von(e) == 25 && code_von(f) == 26);
    arr35::Lauf x(ab.pfad, "test_arr_dj_kanal_rec");
    const std::string ordner = ab.pfad + "/rec";
    PRUEF(std::system(("mkdir -p " + ordner).c_str()) == 0);
    cdj::AufnahmeFaden faden(ordner);
    const int64_t FR = 400000;
    const std::string a = x.ordner.audio('a', FR, 0.25f);
    modul_quelle(x, e);
    x.lauf(4 * k35::N);
    lade_roh(x, 1, live_datei_n(x, 1, a, FR, {e}));
    x.lauf(x.kern->sample() + 8 * k35::N);
    const int codes[2] = {code_von(e), code_von(f)};
    cdj::RecSpur* ps[2];
    for (int i = 0; i < 2; ++i) {
      ps[i] = cdj::RecSpur::neu(4 + i, codes[i]);
      faden.anmelden(ps[i]);
      const int64_t ra = x.rec_spur(4 + i, 1, codes[i], ps[i]);
      x.lauf(x.kern->sample() + 3 * k35::N);
      PRUEF(x.quittung(ra, 3) != nullptr);
    }
    const int64_t r60 = x.rec_start(60, 0);
    x.start(0.0, 0);
    for (int i = 0; i < 700; ++i) { x.lauf(x.kern->sample() + k35::N); faden.durchgang(); }
    PRUEF(x.quittung(r60, 2) != nullptr);
    x.stopp(0);
    for (int i = 0; i < 40; ++i) { x.lauf(x.kern->sample() + k35::N); faden.durchgang(); }
    for (int i = 0; i < 20; ++i) faden.durchgang();
    float pk[2] = {};
    for (int i = 0; i < 2; ++i) {
      std::ifstream in(ordner + "/aufnahme-" + std::to_string(4 + i) + "-60.f32", std::ios::binary);
      const std::string roh((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
      PRUEF(!roh.empty());
      for (size_t k = 0; k + 4 <= roh.size(); k += 4) {
        float v;
        std::memcpy(&v, roh.data() + k, 4);
        pk[i] = std::max(pk[i], std::fabs(v));
      }
    }
    std::printf("20: take of code %d peak %.4f, of code %d peak %.4f\n", codes[0], pk[0], codes[1], pk[1]);
    PRUEF(pk[0] > 0.05f);
    PRUEF(pk[1] == 0.0f);
    for (int i = 0; i < 2; ++i) {
      x.rec_spur(4 + i, 0, 0, nullptr);
      x.lauf(x.kern->sample() + 3 * k35::N);
      faden.abmelden(ps[i]);
      cdj::RecSpur::frei(ps[i]);
    }
  }
  {  // 12 the swap that clears the module, at three quanta
    k35::Arbeitsbestand ab("test_arr_dj_kanal_ab12");
    for (int Q : {256, 512, 1024}) {
      size_t swap = 0;
      const std::vector<float> l = kern_swap(ab.pfad, Q, &swap);
      const double steady = spitze(l, swap - 2000, swap - 1000);
      double pk = 0.0, sprung = 0.0;
      for (size_t i = swap; i < swap + 4096; ++i) {
        pk = std::max(pk, static_cast<double>(std::fabs(l[i])));
        sprung = std::max(sprung, static_cast<double>(std::fabs(l[i] - l[i - 1])));
      }
      std::printf("12: quantum %d: steady %.4f, peak after the swap %.4f, largest step %.4f\n", Q, steady, pk, sprung);
      PRUEF(steady > 0.01);
      PRUEF(pk <= steady * 1.2);   // no click, no leak past the channel fader
      PRUEF(sprung < 0.01);
      PRUEF(spitze(l, swap + 8192, l.size()) < 1e-6);   // and then silent
    }
  }
  PRUEF_ENDE();
}

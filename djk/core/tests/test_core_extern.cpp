// External instruments as the sound of a track (playback geraet "ext", arr_extern_sink.h): what leaves the device port. Real kernel, no JACK.
// Cases:
//   1 notes, velocity, channel, transpose and gate leave `lead` samples before their beat; program change and bank before the first note; only named knobs are sent
//   2 the track's offset moves every note by that much
//   3 a mute on the bar silences the leaving pattern (its held note ends) and the entering one has its note on the bar, although it leaves before the bar
//   4 a transport stop ends what sounds and sends all notes off; nothing follows
//   5 a track that leaves the playback ends its notes
//   6 a geraet lane moves its controller, unchanged values are not repeated
//   7 a machine track (free box) plays the hardware on the same grid
//   8 a device that is not set up (port 0) stays silent; a port that is no device port is refused
//   9 a knob changed in the project is sent; a track that turns into another instrument ends its note
#include <algorithm>
#include <cstdlib>
#include <new>

#include "arr_run.h"

bool g_waechter = false;
static long g_allokationen = 0;
void* operator new(std::size_t n) {
  if (g_waechter) ++g_allokationen;
  void* p = std::malloc(n ? n : 1);
  if (!p) throw std::bad_alloc();
  return p;
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, std::size_t) noexcept { std::free(p); }

using namespace k35;

namespace {
constexpr int P = cdj::PULT_DEVICE_PORT[0];
constexpr int LEAD = 1000;

struct Ev {
  int64_t s;
  uint8_t st, d1, d2;
};

struct Aufbau {
  arr35::Lauf x;
  std::vector<Ev> midi;
  Aufbau(const std::string& ab, const char* name) : x(ab, name) {
    cdj::Befehl b = x.neu(cdj::Befehl::EXT_LEAD, "andreas");
    b.nr = P;
    b.versatz_f = LEAD;
    x.sende(b);
  }
  void bis(int64_t s) {
    while (x.kern->sample() < s) {
      x.ein_zyklus();
      const int64_t s0 = x.kern->sample() - N;
      const cdj::MidiAus& m = x.kern->midi_aus(P);
      std::vector<Ev> je;
      for (int i = 0; i < m.n; ++i) je.push_back({s0 + m.ev[i].t, m.ev[i].b[0], m.ev[i].b[1], m.ev[i].b[2]});
      std::stable_sort(je.begin(), je.end(), [](const Ev& a, const Ev& b) { return a.s < b.s; });
      midi.insert(midi.end(), je.begin(), je.end());
    }
    x.frei();
  }
  // starts the transport and runs until the core says at which sample it started (the head start of the hardware is longer than a few cycles)
  int64_t los() {
    const int64_t id = x.start(0.0, 0), bis_hier = x.kern->sample() + 100 * N;
    while (!x.quittung(id, 2) && x.kern->sample() < bis_hier) bis(x.kern->sample() + N);
    const Q* q = x.quittung(id, 2);
    PRUEF(q != nullptr);
    return q ? q->sample : 0;
  }
  std::vector<Ev> art(uint8_t status) const {
    std::vector<Ev> v;
    for (const Ev& e : midi)
      if (e.st == status) v.push_back(e);
    return v;
  }
  int index(uint8_t status, int d1 = -1) const {
    for (size_t i = 0; i < midi.size(); ++i)
      if (midi[i].st == status && (d1 < 0 || midi[i].d1 == d1)) return static_cast<int>(i);
    return -1;
  }
};

std::string note(const char* id, double beat, double laenge, int ton, int vel = 100) {
  char b[200];
  std::snprintf(b, sizeof b, "{\"id\":\"%s\",\"beat\":%.6f,\"laenge\":%.6f,\"ton\":%d,\"vel\":%d}", id, beat, laenge, ton, vel);
  return b;
}
std::string spur(int nr, const std::string& ext, const std::string& noten, const std::string& mehr = "", int port = P) {
  return "{\"nr\":" + std::to_string(nr) + ",\"art\":\"intern\",\"geraet\":\"ext\",\"ext\":{\"port\":" + std::to_string(port) + "," + ext + "},\"noten\":[" + noten + "]" + mehr + "}";
}
std::string ext(int kanal, int transpose = 0, double offset = 0, int program = -1, int bank = -1) {
  char b[240];
  std::snprintf(b, sizeof b, "\"channel\":%d,\"transpose\":%d,\"offset_ms\":%.3f,\"program\":%d,\"bank\":%d,\"cc\":[74,71,-1,-1,-1,-1,-1,-1]", kanal, transpose, offset, program, bank);
  return b;
}
}  // namespace

int main() {
  Arbeitsbestand ab("test_kern_extern");
  const int64_t BEAT = SPB;

  {  // 1 and 4: grid, velocity, channel, transpose, gate, program, knobs, stop
    Aufbau a(ab.pfad, "ext1");
    a.x.laden(1, spur(1, ext(3, 12, 0, 7, 1), note("n1", 0, 0.25, 36, 100) + "," + note("n2", 1, 0.25, 38, 80) + "," + note("n3", 2, 8.0, 40), ",\"parameter\":{\"k1\":1.0}"));
    a.bis(2 * N);
    const int64_t start = a.los();
    a.x.bewachen = true;
    a.bis(start + 3 * BEAT);
    a.x.bewachen = false;
    const std::vector<Ev> an = a.art(0x92), aus = a.art(0x82);
    PRUEF(an.size() == 3);
    if (an.size() == 3) {
      PRUEF(std::llabs(an[0].s - (start - LEAD)) <= 1 && an[0].d1 == 48 && an[0].d2 == 100);
      PRUEF(std::llabs(an[1].s - (start + BEAT - LEAD)) <= 1 && an[1].d1 == 50 && an[1].d2 == 80);
      PRUEF(std::llabs(an[2].s - (start + 2 * BEAT - LEAD)) <= 1 && an[2].d1 == 52);
    }
    PRUEF(aus.size() == 2 && std::llabs(aus[0].s - (start + BEAT / 4 - LEAD)) <= 1);
    const int pc = a.index(0xC2), bank = a.index(0xB2, 32), erste = a.index(0x92), k1 = a.index(0xB2, 74);
    PRUEF(pc >= 0 && a.midi[pc].d1 == 7 && bank >= 0 && a.midi[bank].d2 == 1 && bank < pc && pc < erste);
    PRUEF(k1 >= 0 && k1 < erste && a.midi[k1].d2 == 127);
    PRUEF(a.index(0xB2, 71) < 0);   // k2 was never set: the hardware keeps what it has
    PRUEF(a.art(0xC2).size() == 1);
    const size_t vorher = a.midi.size();
    a.x.stopp(0);
    a.bis(a.x.kern->sample() + 4 * N);
    PRUEF(a.art(0x82).size() == 3 && a.art(0x82)[2].d1 == 52);
    PRUEF(a.index(0xB2, 123) >= static_cast<int>(vorher));
    const size_t nach = a.midi.size();
    a.bis(a.x.kern->sample() + 2 * BEAT);
    PRUEF(a.midi.size() == nach);
  }

  {  // 2: the offset of the track
    Aufbau a(ab.pfad, "ext2");
    a.x.laden(1, spur(1, ext(1, 0, -10.0), note("n1", 1, 0.25, 36)), "andreas", true);
    a.bis(2 * N);
    const int64_t start = a.los();
    a.bis(start + 2 * BEAT);
    PRUEF(a.art(0x90).size() == 1 && std::llabs(a.art(0x90)[0].s - (start + BEAT - LEAD - 480)) <= 1);
  }

  {  // 3: a scene: at beat 4 track 1 is muted and track 2 unmuted, both rows 640 samples before the bar, as the page sends them
    Aufbau a(ab.pfad, "ext3");
    a.x.laden(1, spur(1, ext(1, 0, 0, 1), note("a", 0, 8.0, 36) + "," + note("a2", 4, 0.25, 41)) + "," + spur(2, ext(2, 0, 0, 2), note("b", 4, 0.25, 60), ",\"stumm_start\":true"), "andreas", true);
    a.bis(2 * N);
    const int64_t start = a.los();
    const double takt = a.x.kern->karte().beat_at(static_cast<double>(start)) + 4.0;
    const double vor = 640.0 / static_cast<double>(BEAT);
    a.x.teil("spur/1/mute", 1.0f, takt - vor, 0.0, "andreas");
    a.x.teil("spur/2/mute", 0.0f, takt - vor, 0.0, "andreas");
    a.bis(start + 5 * BEAT);
    const std::vector<Ev> an1 = a.art(0x90), aus1 = a.art(0x80), an2 = a.art(0x91);
    PRUEF(an1.size() == 1);   // the note on the bar of the leaving pattern is not played
    PRUEF(an2.size() == 1 && std::llabs(an2[0].s - (start + 4 * BEAT - LEAD)) <= 1);
    PRUEF(aus1.size() == 1 && aus1[0].d1 == 36 && aus1[0].s <= start + 4 * BEAT - LEAD && aus1[0].s > start + 4 * BEAT - LEAD - 640 - 2 * N);
    PRUEF(a.art(0xC1).size() == 1 && an2.size() == 1 && a.art(0xC1)[0].s <= an2[0].s - 1500);   // the program of the entering pattern is ahead of its first note
  }

  {  // 5: the track leaves the playback while its note sounds
    Aufbau a(ab.pfad, "ext5");
    a.x.laden(1, spur(1, ext(1), note("n1", 0, 16.0, 36)));
    a.bis(2 * N);
    const int64_t start = a.los();
    a.bis(start + BEAT);
    PRUEF(a.art(0x90).size() == 1 && a.art(0x80).empty());
    a.x.laden(2, "");
    a.bis(a.x.kern->sample() + 4 * N);
    PRUEF(a.art(0x80).size() == 1);
  }

  {  // 6: a knob lane
    Aufbau a(ab.pfad, "ext6");
    a.x.laden(1, spur(1, ext(1), "", ",\"auto\":[" + arrdatei::Ordner::auto_lane({{0.0, 0.0, 2}, {1.0, 1.0, 2}}, "geraet.k2") + "]"), "andreas", true);
    a.bis(2 * N);
    const int64_t start = a.los();
    a.bis(start + 2 * BEAT);
    const std::vector<Ev> cc = a.art(0xB0);
    std::vector<int> werte;
    for (const Ev& e : cc)
      if (e.d1 == 71) werte.push_back(e.d2);
    PRUEF(werte.size() == 2 && werte[0] == 0 && werte[1] == 127);
  }

  {  // 7: a machine track
    Aufbau a(ab.pfad, "ext7");
    const std::string pass = "{\"n\":[[0,36,100,1],[0.25,36,0,0],[1,38,90,1,[[0,0.5,0]]],[1.25,38,0,0]]}";
    const std::string text = "{\"format\":\"cypherdj-arr/4\",\"nr\":1,\"spuren\":[" +
                             spur(1, ext(10), "", ",\"id\":\"m1\",\"maschine\":1,\"mzellen\":[{\"pass_beats\":4,\"einlauf\":" + pass + ",\"schleife\":[" + pass + "]}]") + "]}";
    a.x.ordner.roh(1, text);
    cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(a.x.ordner.pfad, 1, a.x.cache);
    PRUEF(e.snap != nullptr);
    if (e.snap) {
      cdj::Befehl b = a.x.neu(cdj::Befehl::ARR_LADEN, "andreas");
      b.zeiger = e.snap.release();
      b.arr_nr = 1;
      a.x.sende(b);
      a.bis(4 * N);
      cdj::Befehl z = a.x.neu(cdj::Befehl::ARR_ZELLE_START, "andreas");
      std::snprintf(z.pfad, sizeof z.pfad, "m1");
      z.nr = 1;
      z.ab_beat = 4.0;
      a.x.sende(z);
      a.bis(9 * BEAT + BEAT / 2);
      const std::vector<Ev> an = a.art(0x99);
      PRUEF(an.size() == 4);
      if (an.size() == 4) {
        const int64_t ab4 = std::llround(a.x.kern->karte().sample_at(4.0));
        PRUEF(std::llabs(an[0].s - (ab4 - LEAD)) <= 1);
        PRUEF(std::llabs(an[1].s - (ab4 + BEAT - LEAD)) <= 1);
        PRUEF(std::llabs(an[2].s - (ab4 + 4 * BEAT - LEAD)) <= 1);
      }
      PRUEF(a.index(0xB9, 74) >= 0 && a.index(0xB9, 74) < a.index(0x99, 38));   // the knob value of a step goes ahead of its note
    }
  }

  {  // 8: not set up, and a port that is no device port
    Aufbau a(ab.pfad, "ext8");
    a.x.laden(1, spur(1, ext(1), note("n1", 0, 1.0, 36), "", 0));
    a.bis(2 * N);
    a.x.start(0.0, 0);
    a.bis(2 * BEAT);
    PRUEF(a.midi.empty());
    a.x.ordner.wiedergabe(2, spur(1, ext(1), "", "", 1));
    cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(a.x.ordner.pfad, 2, a.x.cache);
    PRUEF(e.snap == nullptr);
  }

  {  // 9: a knob the project changes is sent; the track that turns into another instrument ends its note on the cable
    Aufbau a(ab.pfad, "ext9");
    a.x.laden(1, spur(1, ext(1), note("n1", 0, 16.0, 36), ",\"parameter\":{\"k1\":1.0}"));
    a.bis(2 * N);
    const int64_t start = a.los();
    a.bis(start + BEAT);
    a.x.laden(2, spur(1, ext(1), note("n1", 0, 16.0, 36), ",\"parameter\":{\"k1\":0.5}"));
    a.bis(a.x.kern->sample() + 4 * N);
    int werte = 0, letzter = -1;
    for (const Ev& e : a.art(0xB0))
      if (e.d1 == 74) ++werte, letzter = e.d2;
    PRUEF(werte == 3 && letzter == 64);   // at the load, again at the transport start, then the change
    a.x.laden(3, "{\"nr\":1,\"art\":\"intern\",\"geraet\":\"rb338\",\"noten\":[]}");
    a.bis(a.x.kern->sample() + 4 * N);
    PRUEF(a.art(0x80).size() >= 1 && a.art(0x80).back().d1 == 36);
  }

  {  // 10: a mute LANE (the automated drop of an arrangement): muted on beats 0..4 and from 8, one note per beat; only beats 4..7 reach the cable
    Aufbau a(ab.pfad, "ext10");
    std::string nn;
    for (int i = 0; i < 12; ++i) {
      char id[8];
      std::snprintf(id, sizeof id, "n%d", i);
      nn += (i ? "," : "") + note(id, i, 0.25, 36 + i);
    }
    a.x.laden(1, spur(1, ext(1), nn, ",\"auto\":[" + arrdatei::Ordner::auto_lane({{0.0, 1.0, 2}, {4.0, 0.0, 2}, {8.0, 1.0, 2}}, "mute") + "]"), "andreas", true);
    a.bis(2 * N);
    const int64_t start = a.los();
    a.x.bewachen = true;
    a.bis(start + 13 * BEAT);
    a.x.bewachen = false;
    const std::vector<Ev> an = a.art(0x90);
    PRUEF(an.size() == 4);
    if (an.size() == 4) PRUEF(an[0].d1 == 40 && an[3].d1 == 43 && std::llabs(an[0].s - (start + 4 * BEAT - LEAD)) <= 1);
  }

  {  // 11: a held note ends where the mute lane begins, not at its own end
    Aufbau a(ab.pfad, "ext11");
    a.x.laden(1, spur(1, ext(1), note("n1", 0, 16.0, 36), ",\"auto\":[" + arrdatei::Ordner::auto_lane({{0.0, 0.0, 2}, {2.0, 1.0, 2}}, "mute") + "]"), "andreas", true);
    a.bis(2 * N);
    const int64_t start = a.los();
    a.bis(start + 3 * BEAT);
    const std::vector<Ev> aus = a.art(0x80);
    PRUEF(a.art(0x90).size() == 1 && aus.size() == 1);
    if (a.art(0x90).size() != 1 || aus.size() != 1)
      for (const Ev& e : a.midi) std::printf("  %+.4f beats: %02x %d %d\n", static_cast<double>(e.s - start) / BEAT, e.st, e.d1, e.d2);
    if (aus.size() == 1) PRUEF(aus[0].s <= start + 2 * BEAT - LEAD + 1 && aus[0].s >= start + 2 * BEAT - LEAD - 2 * N);
  }

  {  // 12: a solo lane on another track silences the hardware on beats 2..4
    Aufbau a(ab.pfad, "ext12");
    std::string nn;
    for (int i = 0; i < 8; ++i) {
      char id[8];
      std::snprintf(id, sizeof id, "n%d", i);
      nn += (i ? "," : "") + note(id, i, 0.25, 36 + i);
    }
    a.x.laden(1, spur(1, ext(1), nn) + "," + spur(2, ext(2), "", ",\"auto\":[" + arrdatei::Ordner::auto_lane({{0.0, 0.0, 2}, {2.0, 1.0, 2}, {4.0, 0.0, 2}}, "solo") + "]"), "andreas",
              true);
    a.bis(2 * N);
    const int64_t start = a.los();
    a.bis(start + 9 * BEAT);
    std::vector<int> toene;
    for (const Ev& e : a.art(0x90)) toene.push_back(e.d1);
    PRUEF((toene == std::vector<int>{36, 37, 40, 41, 42, 43}));
  }

  {  // 13: the hand takes the mute over (/k/arr/auto an 0) and unmutes: the lane, muted throughout, no longer speaks
    Aufbau a(ab.pfad, "ext13");
    std::string nn;
    for (int i = 0; i < 8; ++i) {
      char id[8];
      std::snprintf(id, sizeof id, "n%d", i);
      nn += (i ? "," : "") + note(id, i, 0.25, 36 + i);
    }
    a.x.laden(1, spur(1, ext(1), nn, ",\"auto\":[" + arrdatei::Ordner::auto_lane({{0.0, 1.0, 2}}, "mute") + "]"), "andreas", true);
    a.bis(2 * N);
    const int64_t start = a.los();
    a.bis(start + 2 * BEAT);
    PRUEF(a.art(0x90).empty());
    cdj::Befehl b = a.x.neu(cdj::Befehl::ARR_AUTO, "andreas");
    b.nr = 1;
    b.politik = 2;   // mute
    b.an = 0;        // 0: the hand overrides the lane
    a.x.sende(b);
    a.x.teil("spur/1/mute", 0.0f, a.x.kern->karte().beat_at(static_cast<double>(start + 3 * BEAT)), 0.0, "andreas");
    a.bis(start + 9 * BEAT);
    const std::vector<Ev> an = a.art(0x90);
    PRUEF(an.size() >= 4 && an.back().d1 == 43);
  }

  {  // 14: the orderly end of the core: what sounds gets its note off and nothing new starts, although the callback keeps playing until the process is gone
    Aufbau a(ab.pfad, "ext14");
    std::string nn = note("lang", 0, 16.0, 30);
    for (int i = 0; i < 32; ++i) {
      char id[8];
      std::snprintf(id, sizeof id, "n%d", i);
      nn += "," + note(id, i * 0.25, 0.2, 36 + i);
    }
    a.x.laden(1, spur(1, ext(1), nn));
    a.bis(2 * N);
    const int64_t start = a.los();
    a.bis(start + BEAT);
    a.x.kern->ext_schluss();
    const size_t ons = a.art(0x90).size();
    a.bis(a.x.kern->sample() + 2 * BEAT);
    PRUEF(a.art(0x90).size() == ons);
    PRUEF(a.art(0x80).size() == ons);
  }

  {  // the event path of the callback takes no memory
    PRUEF(g_allokationen == 0);
  }

  PRUEF_ENDE();
}

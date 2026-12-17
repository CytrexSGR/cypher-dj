// Live capture K2 (INTERFACES 4.7 /k/live/pads, 5.8 /e/pad) in the real core. Tracks 1 and 2 are internal RB-338 tracks; track 2 is armed for MIDI (the focus track), track 1 is the target
// of the pads. midi_ein_1, channel 1 unless a case says otherwise.
//   P1 a pad hit plays only its target track (the armed track stays silent), is reported as /e/pad (quelle, kanal, ton, vel, spur, ton_ziel, stamp) and not as /e/note; its off closes it;
//      a note that is not in the map (negative control) plays the armed track and gives /e/note, no /e/pad
//   P2 note book: a map change (also an empty map) while a pad is held: the off still closes the track and note the on went to and is reported with them; the next on follows the new map
//   P3 a learned note stays a button also when it is in the pad map: /e/seitenziel, no /e/pad, nothing on the target; and the armed track no longer plays a learned note (K2: it respects the table)
//   P4 the sustain pedal does not hold a pad hit (a normal key stays held, negative control)
//   P5 a lost midi_ein port: held pad hits end (the track is silent, /e/pad vel 0 each), the book is empty afterwards
//   P6 command /k/live/pads: receipts 1 and 3 (no 2), replace, bad port or kanal or ton or spur or ton_ziel or a ton twice or 17 triples refused ausserhalb_bereich and the old map stays,
//      cypher refused ki_gestoppt after the AI stop (andreas still maps)
//   P7 the same pad twice before its off: one held entry, both ons reported, the off closes it
//   P8 a map is for one (port, channel): another channel or another port is a miss
//   P9 rack W3-C: spur 129 + n is the kit stream n: a hit plays a pad voice of that stream at the stamp with velocity / 127 (a pad note up to 255 reaches the extra kit), the focus track and
//      the target tracks stay silent, /e/pad reports spur 129 + n and the pad note, the off ends no voice but is reported, a map change while held reports the off with the old target;
//      a stream without a kit takes the hit without effect
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <initializer_list>
#include <string>
#include <vector>

#include "arr_run.h"
#include "cypherdj/arr_maske.h"
#include "cypherdj/kit.h"
#include "cypherdj/quellpuffer.h"
#include "measure.h"

bool g_waechter = false;
using k35::N;
using B = cdj::Befehl;
using E = cdj::Ereignis;

namespace {

const char* ZWEI_RB =
    "{\"nr\":1,\"art\":\"intern\",\"geraet\":\"rb338\",\"parameter\":{\"cutoff\":0.6,\"resonanz\":0.3},\"noten\":[]},"
    "{\"nr\":2,\"art\":\"intern\",\"geraet\":\"rb338\",\"parameter\":{\"cutoff\":0.6,\"resonanz\":0.3},\"noten\":[]}";

float spitze(const std::vector<float>& v, int64_t a, int64_t b) { return messen::spitze_f_geklammert_a(v, a, b); }

struct Dreier {
  int ton, spur, ziel;
};

struct Rig {
  arr35::Lauf x;
  cdj::RecMidi* m = cdj::RecMidi::neu();
  bool adoptiert = false;
  Rig(const std::string& ab, const char* name) : x(ab, name) {
    x.laden(5, ZWEI_RB);
    x.lauf(12 * N);
    B b = x.neu(B::REC_SPUR, "andreas");   // track 2 armed for MIDI: the focus track
    b.nr = 2; b.an = 1; b.deck = 30; b.zeiger = m;
    const int64_t id = x.sende(b);
    x.lauf(x.kern->sample() + 3 * N);
    PRUEF(x.quittung(id, 3) != nullptr);
    adoptiert = true;
  }
  int64_t voraus() const { return (x.kern->sample() / N + 2) * N; }
  void ein(int64_t s, uint8_t st, uint8_t ton, uint8_t vel, int port = 0) { x.midi_ein_bei(s, st, ton, vel, port); }
  int live(int spur) const { return x.kern->arrangement().live_offene_noten(spur - 1); }   // spur 1..128
  int64_t karte(int port, int kanal, const std::vector<Dreier>& d, const char* quelle = "andreas") {
    B b = x.neu(B::LIVE_PADS, quelle);
    b.deck = port; b.fassung = kanal; b.nr = static_cast<int32_t>(d.size());
    for (size_t i = 0; i < d.size(); ++i) {
      b.liste[3 * i] = static_cast<char>(d[i].ton);
      b.liste[3 * i + 1] = static_cast<char>(d[i].spur);
      b.liste[3 * i + 2] = static_cast<char>(d[i].ziel);
    }
    const int64_t id = x.sende(b);
    x.lauf(x.kern->sample() + 3 * N);
    return id;
  }
  // one cycle-aligned event, then the cycles until it is through
  int64_t tipp(uint8_t st, uint8_t ton, uint8_t vel, int port = 0) {
    const int64_t z = voraus() + 100;
    ein(z, st, ton, vel, port);
    x.lauf(z + 4 * N);
    return z;
  }
  void ende() {
    if (adoptiert) {
      if (m->phase.load() == 2) m->phase.store(3, std::memory_order_release);
      if (x.kern->aufnahme().midi_spur() == m) {
        B b = x.neu(B::REC_SPUR, "andreas");
        b.nr = 2; b.an = 0; b.deck = 30; b.zeiger = nullptr;
        x.sende(b);
        x.lauf(x.kern->sample() + 3 * N);
      }
    }
    cdj::RecMidi::frei(m);
  }
};

// a learn table (geraet "lernen") into slot 1 (midi_ein_1)
bool lerntabelle(Rig& r, const std::string& eintraege) {
  const std::string t = "{\"version\":1,\"geraet\":\"lernen\",\"quelle_port\":\"midi_ein_1\",\"eintraege\":[" + eintraege + "]}";
  hand::Fehler f{};
  *r.x.lern = hand::Mapping{};
  const bool ok = hand::lade(t.c_str(), r.x.kern->stellwerk().tabelle(), r.x.lern.get(), &f);
  if (!ok) std::fprintf(stderr, "learn mapping: %s\n", f.text);
  PRUEF(ok);
  if (ok) r.x.kern->setze_lern_mapping(r.x.lern.get());
  return ok;
}

}  // namespace

int main() {
  k35::Arbeitsbestand ab("test_kern_pad_karte");
  {  // P1
    Rig r(ab.pfad, "test_kern_pad_karte_p1");
    const int64_t idk = r.karte(1, 1, {{36, 1, 60}, {38, 1, 62}});
    PRUEF(r.x.quittung(idk, 1) != nullptr && r.x.quittung(idk, 3) != nullptr && r.x.quittung(idk, 2) == nullptr && r.x.quittung(idk, 6) == nullptr);
    const int64_t Z = r.tipp(0x90, 36, 100);
    const auto pad = r.x.alle(E::PAD);
    PRUEF(pad.size() == 1);
    if (pad.size() == 1) {
      PRUEF(pad[0].deck == 1 && pad[0].fassung == 1 && pad[0].teil == 36 && pad[0].status == 100 && pad[0].alt == 1 && pad[0].neu == 60 && pad[0].sample == Z);
      PRUEF(std::fabs(pad[0].beat - static_cast<double>(Z) / k35::SPB) < 1e-6);
    }
    PRUEF(r.x.alle(E::NOTE).empty());   // not an /e/note
    PRUEF(r.live(1) == 1 && r.live(2) == 0);   // the target holds it, the focus track does not
    PRUEF(spitze(r.x.pm_l, Z, Z + 4 * N) > 0.001f);
    PRUEF(r.x.kern->arr_rb().verloren() == 0);
    r.tipp(0x80, 36, 0);
    const auto pad2 = r.x.alle(E::PAD);
    PRUEF(pad2.size() == 2);
    if (pad2.size() == 2) PRUEF(pad2[1].status == 0 && pad2[1].alt == 1 && pad2[1].neu == 60 && pad2[1].teil == 36);
    PRUEF(r.live(1) == 0 && r.live(2) == 0 && r.x.alle(E::NOTE).empty());
    // negative control: a note that is not in the map plays the armed track and is an /e/note
    r.tipp(0x90, 40, 90);
    PRUEF(r.live(2) == 1 && r.live(1) == 0 && r.x.alle(E::PAD).size() == 2);
    const auto note = r.x.alle(E::NOTE);
    PRUEF(note.size() == 1 && note[0].teil == 40 && note[0].status == 90 && note[0].deck == 1);
    r.tipp(0x80, 40, 0);
    PRUEF(r.live(2) == 0 && r.x.alle(E::NOTE).size() == 2);
    // an 0x90 with velocity 0 is an off of the pad too
    r.tipp(0x90, 38, 80);
    PRUEF(r.live(1) == 1);
    r.tipp(0x90, 38, 0);
    PRUEF(r.live(1) == 0 && r.x.alle(E::PAD).size() == 4);
    r.ende();
  }
  {  // P2: the note book
    Rig r(ab.pfad, "test_kern_pad_karte_p2");
    r.karte(1, 1, {{36, 1, 60}});
    r.tipp(0x90, 36, 100);
    PRUEF(r.live(1) == 1);
    r.karte(1, 1, {{36, 2, 70}});   // the map changes while the pad is held: the same ton now means another track and note
    r.tipp(0x80, 36, 0);
    PRUEF(r.live(1) == 0 && r.live(2) == 0);   // the off went to the old track
    auto pad = r.x.alle(E::PAD);
    PRUEF(pad.size() == 2);
    if (pad.size() == 2) PRUEF(pad[1].status == 0 && pad[1].alt == 1 && pad[1].neu == 60);   // reported with the old spur and ton_ziel
    r.tipp(0x90, 36, 100);   // the next on follows the new map
    PRUEF(r.live(2) == 1 && r.live(1) == 0);
    pad = r.x.alle(E::PAD);
    PRUEF(pad.size() == 3 && pad[2].alt == 2 && pad[2].neu == 70);
    r.karte(1, 1, {});   // an empty map clears it, the held pad still ends right
    r.tipp(0x80, 36, 0);
    PRUEF(r.live(2) == 0 && r.x.alle(E::PAD).size() == 4);
    r.tipp(0x90, 36, 100);   // now a miss: the focus track plays it and it is an /e/note
    PRUEF(r.live(2) == 1 && r.x.alle(E::PAD).size() == 4 && r.x.alle(E::NOTE).size() == 1);
    r.tipp(0x80, 36, 0);
    PRUEF(r.live(2) == 0);
    // an off without a book entry is not a pad event, whatever the map says
    r.karte(1, 1, {{36, 1, 60}});
    r.tipp(0x80, 36, 0);
    PRUEF(r.x.alle(E::PAD).size() == 4);
    r.ende();
  }
  {  // P3: a learned note stays a button
    Rig r(ab.pfad, "test_kern_pad_karte_p3");
    PRUEF(lerntabelle(r, "{\"nachricht\":{\"typ\":\"note\",\"kanal\":1,\"nr\":38},\"ziel\":\"modul/A/x\",\"art\":\"taste\"}"));
    r.karte(1, 1, {{36, 1, 60}, {38, 1, 62}});
    r.tipp(0x90, 38, 100);
    PRUEF(r.x.alle(E::PAD).empty());                    // not a pad hit
    PRUEF(r.live(1) == 0 && r.live(2) == 0);            // not on the target, and the armed track respects the learn table too
    const auto sz = r.x.alle(E::SEITENZIEL);
    PRUEF(sz.size() == 1 && sz[0].status == 1 && std::string(sz[0].pfad) == "modul/A/x");
    PRUEF(r.x.alle(E::NOTE).size() == 1);               // the played key is still an /e/note
    r.tipp(0x80, 38, 0);
    PRUEF(r.x.alle(E::PAD).empty() && r.live(1) == 0 && r.live(2) == 0 && r.x.alle(E::SEITENZIEL).size() == 2);
    r.tipp(0x90, 36, 100);   // the other pad of the map still hits
    PRUEF(r.x.alle(E::PAD).size() == 1 && r.live(1) == 1);
    r.tipp(0x80, 36, 0);
    r.ende();
  }
  {  // P4: the pedal does not hold a pad hit
    Rig r(ab.pfad, "test_kern_pad_karte_p4");
    r.karte(1, 1, {{36, 1, 60}});
    r.tipp(0xB0, 64, 127);   // pedal down
    r.tipp(0x90, 36, 100);
    r.tipp(0x80, 36, 0);
    PRUEF(r.live(1) == 0);   // the pad off is not held back
    r.tipp(0x90, 41, 100);   // negative control: a normal key
    r.tipp(0x80, 41, 0);
    PRUEF(r.live(2) == 1);   // held by the pedal
    r.tipp(0xB0, 64, 0);
    PRUEF(r.live(2) == 0);
    r.ende();
  }
  {  // P5: a lost port
    Rig r(ab.pfad, "test_kern_pad_karte_p5");
    r.x.kern->ein_verbunden(1u << 8);
    r.x.lauf(r.x.kern->sample() + 3 * N);
    r.karte(1, 1, {{36, 1, 60}, {37, 2, 61}});
    r.tipp(0x90, 36, 100);
    r.tipp(0x90, 37, 100);
    PRUEF(r.live(1) == 1 && r.live(2) == 1);
    const int64_t t = r.x.kern->sample();
    r.x.kern->ein_verbunden(0);
    r.x.lauf(t + 4800 + 2400 + N);
    PRUEF(r.live(1) == 0 && r.live(2) == 0);
    PRUEF(spitze(r.x.pm_l, t + 4800, t + 4800 + 2400) < 1e-4f);
    const auto pad = r.x.alle(E::PAD);
    PRUEF(pad.size() == 4);
    int offs = 0;
    for (const auto& e : pad)
      if (e.status == 0) {
        ++offs;
        PRUEF((e.teil == 36 && e.alt == 1 && e.neu == 60) || (e.teil == 37 && e.alt == 2 && e.neu == 61));
      }
    PRUEF(offs == 2);
    r.x.kern->ein_verbunden(1u << 8);
    r.x.lauf(r.x.kern->sample() + 3 * N);
    r.tipp(0x80, 36, 0);   // the book is empty: this off is no pad event
    PRUEF(r.x.alle(E::PAD).size() == 4);
    r.ende();
  }
  {  // P6: the command
    Rig r(ab.pfad, "test_kern_pad_karte_p6");
    const int64_t i1 = r.karte(1, 1, {{36, 1, 60}});
    PRUEF(r.x.quittung(i1, 1) && r.x.quittung(i1, 3) && !r.x.quittung(i1, 2) && !r.x.quittung(i1, 6));
    std::vector<Dreier> siebzehn;
    for (int i = 0; i < 17; ++i) siebzehn.push_back({40 + i, 1, 60});
    std::vector<int64_t> schlecht = {r.karte(9, 1, {{40, 1, 60}}),         r.karte(0, 1, {{40, 1, 60}}),          r.karte(1, 17, {{40, 1, 60}}),
                                      r.karte(1, 0, {{40, 1, 60}}),         r.karte(1, 1, {{128, 1, 60}}),         r.karte(1, 1, {{40, 0, 60}}),
                                      r.karte(1, 1, {{40, 145, 60}}),       r.karte(1, 1, {{40, 1, 128}}),         r.karte(1, 1, {{40, 1, 60}, {40, 2, 61}}),
                                      r.karte(1, 1, siebzehn)};
    for (const int64_t id : schlecht) PRUEF(r.x.quittung(id, 6) && r.x.quittung(id, 6)->grund == "ausserhalb_bereich" && !r.x.quittung(id, 1));
    r.tipp(0x90, 36, 100);   // the old map stayed after every refusal
    PRUEF(r.live(1) == 1 && r.x.alle(E::PAD).size() == 1);
    r.tipp(0x80, 36, 0);
    const int64_t i2 = r.karte(1, 1, {{40, 1, 64}});   // replace: ton 36 is no pad any more
    PRUEF(r.x.quittung(i2, 3) != nullptr);
    r.tipp(0x90, 36, 100);
    PRUEF(r.live(2) == 1 && r.live(1) == 0 && r.x.alle(E::PAD).size() == 2);
    r.tipp(0x80, 36, 0);
    r.tipp(0x90, 40, 100);
    PRUEF(r.live(1) == 1);
    r.tipp(0x80, 40, 0);
    // Stop Cypher
    const int64_t c0 = r.karte(1, 1, {{41, 1, 60}}, "cypher");
    PRUEF(r.x.quittung(c0, 3) != nullptr);   // before the stop: negative control
    r.x.sende(r.x.neu(B::KI_STOPP, "andreas"));
    r.x.lauf(r.x.kern->sample() + 3 * N);
    const int64_t c1 = r.karte(1, 1, {{42, 1, 60}}, "cypher");
    const int64_t a1 = r.karte(1, 1, {{43, 1, 60}}, "andreas");
    PRUEF(r.x.quittung(c1, 6) && r.x.quittung(c1, 6)->grund == "ki_gestoppt" && !r.x.quittung(c1, 1));
    PRUEF(r.x.quittung(a1, 3) != nullptr);
    r.tipp(0x90, 43, 100);
    PRUEF(r.live(1) == 1);
    r.tipp(0x80, 43, 0);
    r.ende();
  }
  {  // P7: the same pad twice before its off
    Rig r(ab.pfad, "test_kern_pad_karte_p7");
    r.karte(1, 1, {{36, 1, 60}});
    r.tipp(0x90, 36, 100);
    r.tipp(0x90, 36, 110);
    PRUEF(r.live(1) == 1 && r.x.alle(E::PAD).size() == 2);
    r.tipp(0x80, 36, 0);
    PRUEF(r.live(1) == 0 && r.x.alle(E::PAD).size() == 3);
    r.ende();
  }
  {  // P8: a map is for one (port, channel)
    Rig r(ab.pfad, "test_kern_pad_karte_p8");
    r.karte(1, 10, {{36, 1, 60}});
    r.tipp(0x90, 36, 100);   // channel 1: a miss, the focus track plays it
    PRUEF(r.x.alle(E::PAD).empty() && r.live(2) == 1 && r.live(1) == 0);
    r.tipp(0x80, 36, 0);
    r.tipp(0x90, 36, 100, 1);   // port midi_ein_2: a miss as well
    PRUEF(r.x.alle(E::PAD).empty() && r.live(1) == 0);
    r.tipp(0x80, 36, 0, 1);
    r.tipp(0x99, 36, 100);   // channel 10 on port 1: the hit
    PRUEF(r.x.alle(E::PAD).size() == 1 && r.live(1) == 1);
    const auto pad = r.x.alle(E::PAD);
    if (pad.size() == 1) PRUEF(pad[0].fassung == 10 && pad[0].deck == 1);
    r.tipp(0x89, 36, 0);
    PRUEF(r.live(1) == 0 && r.x.alle(E::PAD).size() == 2);
    r.ende();
  }
  {  // P9: a pad of the map plays a kit stream (rack W3-C)
    cdj::Kit kit;   // declared before the rig: the core holds its address until the rig is gone
    Rig r(ab.pfad, "test_kern_pad_karte_p9");
    kit.klang[36].frames = 1;
    kit.klang[36].daten = {0.5f, 0.5f};
    kit.klang[130].frames = 1;   // note 130 = pad 2 of the extra kit of kit:<a>+<b>
    kit.klang[130].daten = {0.25f, 0.25f};
    kit.n = 2;
    {
      B s = r.x.neu(B::ERZ_STROM, "erzeuger");
      s.nr = 1;
      std::snprintf(s.pfad, sizeof s.pfad, "erz/1");
      s.zeiger = &kit;
      r.x.sende(s);
      r.x.lauf(r.x.kern->sample() + 3 * N);
    }
    // 36 -> pad 36 of stream 1, 37 -> pad 130 of stream 1, 38 -> track 1 (a track target still works beside), 39 -> stream 2 (no kit there)
    const int64_t idk = r.karte(1, 1, {{36, 129, 36}, {37, 129, 130}, {38, 1, 60}, {39, 130, 36}});
    PRUEF(r.x.quittung(idk, 1) != nullptr && r.x.quittung(idk, 3) != nullptr && r.x.quittung(idk, 6) == nullptr);
    // plays one note at the next cycle boundary plus 100 samples and reads the stream buffers of stream 1 and 2 until the cycles are through
    struct Spur { int64_t erste = -1; float spitze = 0.0f, spitze2 = 0.0f; int64_t z = 0; };
    auto spiele = [&](uint8_t st, uint8_t ton, uint8_t vel) {
      Spur sp;
      sp.z = r.voraus() + 100;
      r.ein(sp.z, st, ton, vel);
      for (int i = 0; i < 6; ++i) {
        const int64_t n0 = r.x.kern->sample();
        r.x.lauf(n0 + N);
        const cdj::Quellpuffer& qp = r.x.kern->quellpuffer();
        for (int j = 0; j < N; ++j) {
          const float v = std::fabs(qp.strom_l[0][j]);
          if (v > 0.0f && sp.erste < 0) sp.erste = n0 + j;
          sp.spitze = std::max(sp.spitze, v);
          sp.spitze2 = std::max(sp.spitze2, std::fabs(qp.strom_l[1][j]));
        }
      }
      return sp;
    };
    const Spur a = spiele(0x90, 36, 100);
    std::printf("pad hit on stream 1: stamp %lld, first sample %lld, peak %.4f\n", (long long)a.z, (long long)a.erste, a.spitze);
    PRUEF(a.erste >= a.z && a.erste < a.z + N);   // within one block of the stamp
    PRUEF(std::fabs(a.spitze - 0.5f * 100.0f / 127.0f) < 1e-3f);   // the velocity of the pad (100 / 127) scales the pad voice
    PRUEF(a.spitze2 == 0.0f);
    PRUEF(r.live(1) == 0 && r.live(2) == 0);   // no track note: the target is a stream, the focus track stays silent
    auto pad = r.x.alle(E::PAD);
    PRUEF(pad.size() == 1 && r.x.alle(E::NOTE).empty());
    if (pad.size() == 1) PRUEF(pad[0].teil == 36 && pad[0].status == 100 && pad[0].alt == 129 && pad[0].neu == 36 && pad[0].sample == a.z);
    const Spur off = spiele(0x80, 36, 0);   // a hit has no release: the off plays nothing, but it is reported
    PRUEF(off.erste < 0 && off.spitze == 0.0f);
    pad = r.x.alle(E::PAD);
    PRUEF(pad.size() == 2);
    if (pad.size() == 2) PRUEF(pad[1].status == 0 && pad[1].alt == 129 && pad[1].neu == 36);
    // the extra kit: a pad note past 127 reaches the byte of the map and the sound at that note
    const Spur b = spiele(0x90, 37, 127);
    PRUEF(b.erste >= b.z && b.erste < b.z + N && std::fabs(b.spitze - 0.25f) < 1e-3f);
    pad = r.x.alle(E::PAD);
    PRUEF(pad.size() == 3);
    if (pad.size() == 3) PRUEF(pad[2].alt == 129 && pad[2].neu == 130);
    spiele(0x80, 37, 0);
    // a map change while a stream pad is held: the off is reported with the old target; the next on follows the new map
    spiele(0x90, 36, 90);
    r.karte(1, 1, {{36, 1, 60}});
    spiele(0x80, 36, 0);
    pad = r.x.alle(E::PAD);
    PRUEF(pad.size() == 6);
    if (pad.size() == 6) PRUEF(pad[5].status == 0 && pad[5].alt == 129 && pad[5].neu == 36 && r.live(1) == 0);
    const Spur c = spiele(0x90, 36, 100);   // now track 1
    PRUEF(c.erste < 0 && r.live(1) == 1);
    spiele(0x80, 36, 0);
    // a stream without a kit: the hit is reported and plays nothing
    r.karte(1, 1, {{39, 130, 36}});
    const Spur d = spiele(0x90, 39, 100);
    PRUEF(d.erste < 0 && d.spitze2 == 0.0f && r.x.alle(E::PAD).back().alt == 130);
    spiele(0x80, 39, 0);
    r.ende();
  }
  PRUEF_ENDE();
}

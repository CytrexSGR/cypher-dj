// Studio jam (/k/arr/laden_ab, plan studio-jam-stage1 task A2): a pending playback swaps inside the block at the sample where the master beat reaches ab_beat.
// The harness is the one of test_kern_arr_wirt: a host track with a long note shows the swap at the sample (the off of an open note without a partner goes out at
// the swap sample), arrangement().snapshot()->nr shows which playback plays. 128 BPM: 22500 samples a beat; ab_beat 8.25 is sample 185625, inside the block
// 185600..185856 (quantum 256), 25 samples after its start.
//  1 tausch_am_beat          playback 1 plays; the load for 8.25: receipt 3 carries llround(sample_at(8.25)) exactly; nr is 1 after the cycle that ends at 185600 and 2 after the next;
//                            the open note of playback 1 gets its off at that very sample
//  2 nicht_vorher            nothing changes before the beat; only receipt 1 is out; nothing is returned
//  3 note_ohne_partner_endet a note sounding across the swap whose id is absent in playback 2: off at the swap sample (sample + sink lead, reported at the sample)
//  4 note_mit_partner_klingt the same note with the same id, pitch and end beat in playback 2: no off, no second on
//  5 neuer_ersetzt           a second pending load: the first gets 7 abbruch and goes back, only the second swaps (two returns in all)
//  6 laden_laesst_wartenden  pending, then a plain load (swaps at once): at the beat the pending one swaps
//  7 vergangen_sofort        ab_beat before the cycle start: receipts 1, 5, 3 in that cycle at its first sample
//  8 stopp_verwirft          pending, then ARR_STOPP: 7 abbruch, the snapshot goes back, no swap at the beat
//  9 ki_stopp_am_beat        quelle cypher, Stop Cypher set before the beat: 6 ki_gestoppt at the beat, no swap, the snapshot goes back
// 10 set_neu_verwirft        pending, then /k/set/neu: 7 abbruch, no swap on the new axis
// 11 am_blockanfang          the beat falls exactly on a block start: swap at that sample, receipt 3 stamped there
// 12 erster_schlag_wirt      Wirt sink with a lead (512 samples): the old playback has note X on the swap beat, the new one note Y: the host gets Y (at d minus the lead), never X
// 13 erster_schlag_kit       a sink without a lead (kit): old impulse on the swap beat, new burst on it: the impulse never sounds, the burst starts at the swap sample
// 14 tempo_dazwischen        a tempo ramp between taking the load and the beat: the swap lies at the beat on the new map, not at the sample of the arrival
// 15 vergangen_ki            ab_beat in the past and cypher in the AI stop: receipts 1 and 6, no 5, no swap
// 16 ungueltig               NaN, infinity, negative ab_beat and a null snapshot are refused by the kern itself (6), nothing pending, an existing pending load stays
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstring>
#include <string>
#include <vector>

#include "arr_run.h"
#include "cypherdj/kit.h"

bool g_waechter = false;

using k35::N;
using k35::SPB;

namespace {

constexpr int64_t D = 185625;      // llround(sample_at(8.25)) at 128 BPM
constexpr int64_t BLOCK0 = 185600;  // the cycle that contains D starts here
constexpr int64_t V = 2 * N;        // the lead of the host sink: one round trip, two quanta (Arrangement/ArrWirtSenke)

struct Ev {
  int64_t sample;
  uint8_t b[3];
};

// the host return of the wirt test, reduced to what is read here: the MIDI of slot 1 after every cycle
struct Wirt {
  arr35::Lauf& x;
  std::vector<Ev> midi;
  explicit Wirt(arr35::Lauf& l) : x(l) {}
  void bis(int64_t ende) {
    while (x.kern->sample() < ende) {
      const int64_t n0 = x.kern->sample();
      x.lauf(n0 + N);
      const cdj::MidiAus& m = x.kern->arr_midi_aus(1);
      for (int i = 0; i < m.n; ++i) midi.push_back({n0 + m.ev[i].t, {m.ev[i].b[0], m.ev[i].b[1], m.ev[i].b[2]}});
    }
  }
  std::vector<int64_t> wo(uint8_t st, uint8_t d1) const {
    std::vector<int64_t> v;
    for (const Ev& e : midi)
      if (e.b[0] == st && e.b[1] == d1) v.push_back(e.sample);
    return v;
  }
};

std::string zahl(double v) {   // no locale (the test process may have LC_NUMERIC with a comma)
  char b[32];
  const auto r = std::to_chars(b, b + sizeof b, v);
  return std::string(b, r.ptr);
}

// one host track (slot 1) with one note, id c/n0, from beat 0, length 60 beats: it sounds from the start of the transport across every swap of this file
std::string spur(const char* clip = "c", double laenge = 60.0, int ton = 60) {
  return "{\"nr\":3,\"art\":\"wirt\",\"slot\":1,\"noten\":[{\"id\":\"" + std::string(clip) + "/n0\",\"beat\":0,\"laenge\":" + zahl(laenge) + ",\"ton\":" +
         std::to_string(ton) + ",\"vel\":90}]}";
}
const std::string LEER = "{\"nr\":3,\"art\":\"wirt\",\"slot\":1,\"noten\":[]}";

int64_t nr(arr35::Lauf& x) {
  const cdj::ArrSnapshot* s = x.kern->arrangement().snapshot();
  return s ? s->nr : -1;
}

int zurueck(const arr35::Lauf& x) { return static_cast<int>(x.alle(cdj::Ereignis::ARR_ALT).size()); }

// playback 1 loaded and started, the transport sounds (receipt 2 out), the note is open; quant 1 starts on a beat (the receipt-2 beat is a whole number)
struct Start {
  arr35::Lauf x;
  Wirt w;
  int64_t st = 0;
  Start(const std::string& ab, const char* name, const std::string& erste = spur(), int quant = 0, bool kits = false) : x(ab, name), w(x) {
    if (kits) {
      x.cache.setze_kit_ordner(std::string(CYPHERDJ_DJK) + "/core/tests/data/kits");
      x.cache.setze_kit_lader(cdj::lade_kit);
    }
    x.laden(1, erste);
    st = x.start(0.0, quant);
    w.bis((quant ? 120 : 40) * N);   // a start on the next beat waits up to one beat (88 cycles)
  }
  int64_t beat() const {   // the master beat of the transport entry, whole for quant 1
    const k35::Q* q = x.quittung(st, 2);
    PRUEF(q != nullptr);
    return q ? std::llround(q->beat) : 0;
  }
};

// a track with one note at project beat `beat`, tone `ton`, length 0.5: on the host (slot 1) or as a kit
std::string note_spur(const char* clip, double beat, int ton, bool kit = false) {
  const std::string n = "\"noten\":[{\"id\":\"" + std::string(clip) + "/n0\",\"beat\":" + zahl(beat) + ",\"laenge\":0.5,\"ton\":" + std::to_string(ton) + ",\"vel\":100}]}";
  return kit ? "{\"nr\":3,\"art\":\"intern\",\"geraet\":\"kit\",\"kit\":\"kit_zwei\"," + n : "{\"nr\":3,\"art\":\"wirt\",\"slot\":1," + n;
}

}  // namespace

int main() {
  k35::Arbeitsbestand ab("test_kern_arr_laden_ab");
  {  // 1 tausch_am_beat
    Start s(ab.pfad, "test_kern_arr_laden_ab_1");
    arr35::Lauf& x = s.x;
    const int64_t id = x.laden_ab(2, LEER, 8.25);
    s.w.bis(BLOCK0);
    PRUEF(x.kern->sample() == BLOCK0);
    PRUEF(nr(x) == 1);
    PRUEF(x.quittung(id, 1) != nullptr && x.quittung(id, 3) == nullptr);
    s.w.bis(BLOCK0 + N);
    PRUEF(nr(x) == 2);
    const k35::Q* q3 = x.quittung(id, 3);
    PRUEF(q3 != nullptr);
    if (q3) {
      PRUEF(q3->sample == std::llround(x.kern->karte().sample_at(8.25)));
      PRUEF(q3->sample == D);
      PRUEF_NAH(q3->beat, 8.25, 1e-4);
    }
    PRUEF(x.quittung(id, 5) == nullptr && x.quittung(id, 7) == nullptr);
    const auto off = s.w.wo(0x80, 60);
    PRUEF(off.size() == 1 && off[0] == D);   // the sample-exact witness: the off of the open note goes out at the swap sample, not at the block start
    std::printf("1: swap sample %lld, off at %lld, nr %lld\n", static_cast<long long>(q3 ? q3->sample : -1), static_cast<long long>(off.empty() ? -1 : off[0]),
                static_cast<long long>(nr(x)));
  }
  {  // 2 nicht_vorher
    Start s(ab.pfad, "test_kern_arr_laden_ab_2");
    arr35::Lauf& x = s.x;
    const int64_t id = x.laden_ab(2, LEER, 8.25);
    s.w.bis(BLOCK0 - 8 * N);
    PRUEF(nr(x) == 1);
    PRUEF(x.quittung(id, 1) != nullptr);
    for (int st : {2, 3, 4, 5, 6, 7}) PRUEF(x.quittung(id, st) == nullptr);
    PRUEF(s.w.wo(0x80, 60).empty());
    PRUEF(zurueck(x) == 0);
    x.stopp(0);   // the pending playback has not swapped: the stop drops it and hands it back, nothing is left for the leak checker
    s.w.bis(x.kern->sample() + 2 * N);
    PRUEF(x.quittung(id, 7) != nullptr && zurueck(x) == 1);
  }
  {  // 3 note_ohne_partner_endet
    Start s(ab.pfad, "test_kern_arr_laden_ab_3");
    s.x.laden_ab(2, LEER, 8.25);
    s.w.bis(BLOCK0 + 4 * N);
    const auto off = s.w.wo(0x80, 60);
    PRUEF(off.size() == 1 && off[0] == D);
  }
  {  // 4 note_mit_partner_klingt
    Start s(ab.pfad, "test_kern_arr_laden_ab_4");
    s.x.laden_ab(2, spur(), 8.25);
    s.w.bis(BLOCK0 + 8 * N);
    PRUEF(nr(s.x) == 2);
    PRUEF(s.w.wo(0x80, 60).empty());
    PRUEF(s.w.wo(0x90, 60).size() == 1);   // and the note is not struck again
  }
  {  // 5 neuer_ersetzt
    Start s(ab.pfad, "test_kern_arr_laden_ab_5");
    arr35::Lauf& x = s.x;
    const int64_t a = x.laden_ab(2, LEER, 8.25);
    s.w.bis(s.x.kern->sample() + 2 * N);
    PRUEF(zurueck(x) == 0);
    const int64_t b = x.laden_ab(3, LEER, 8.25);
    s.w.bis(s.x.kern->sample() + 2 * N);
    const k35::Q* q7 = x.quittung(a, 7);
    PRUEF(q7 != nullptr && q7->grund == "abbruch");
    PRUEF(zurueck(x) == 1);
    PRUEF(x.quittung(b, 1) != nullptr && nr(x) == 1);
    s.w.bis(BLOCK0 + 4 * N);
    PRUEF(nr(x) == 3);
    PRUEF(x.quittung(a, 3) == nullptr && x.quittung(b, 3) != nullptr && x.quittung(b, 3)->sample == D);
    PRUEF(zurueck(x) == 2);   // snapshot 2 (replaced) and snapshot 1 (swapped out)
  }
  {  // 6 laden_laesst_wartenden
    Start s(ab.pfad, "test_kern_arr_laden_ab_6");
    arr35::Lauf& x = s.x;
    const int64_t a = x.laden_ab(2, LEER, 8.25);
    s.w.bis(s.x.kern->sample() + 2 * N);
    const int64_t p = x.laden(3, spur("d"));
    s.w.bis(s.x.kern->sample() + 2 * N);
    PRUEF(nr(x) == 3 && x.quittung(p, 3) != nullptr);
    PRUEF(x.quittung(a, 7) == nullptr && x.quittung(a, 3) == nullptr);
    s.w.bis(BLOCK0 + 4 * N);
    PRUEF(nr(x) == 2);
    const k35::Q* q3 = x.quittung(a, 3);
    PRUEF(q3 != nullptr && q3->sample == D);
    PRUEF(zurueck(x) == 2);
  }
  {  // 7 vergangen_sofort
    Start s(ab.pfad, "test_kern_arr_laden_ab_7");
    arr35::Lauf& x = s.x;
    s.w.bis(BLOCK0 + 4 * N);   // beat 8.25 lies behind us
    const int64_t n0 = x.kern->sample();
    const int64_t id = x.laden_ab(2, LEER, 8.25);
    s.w.bis(n0 + N);
    PRUEF(nr(x) == 2);
    PRUEF(x.quittung(id, 1) != nullptr && x.quittung(id, 5) != nullptr);
    const k35::Q* q3 = x.quittung(id, 3);
    PRUEF(q3 != nullptr && q3->sample == n0);
    PRUEF(x.quittung(id, 7) == nullptr);
  }
  {  // 8 stopp_verwirft
    Start s(ab.pfad, "test_kern_arr_laden_ab_8");
    arr35::Lauf& x = s.x;
    const int64_t a = x.laden_ab(2, LEER, 8.25);
    s.w.bis(s.x.kern->sample() + 2 * N);
    x.stopp(0);
    s.w.bis(s.x.kern->sample() + 2 * N);
    const k35::Q* q7 = x.quittung(a, 7);
    PRUEF(q7 != nullptr && q7->grund == "abbruch");
    PRUEF(zurueck(x) == 1);
    s.w.bis(BLOCK0 + 4 * N);
    PRUEF(nr(x) == 1 && x.quittung(a, 3) == nullptr);
  }
  {  // 9 ki_stopp_am_beat
    Start s(ab.pfad, "test_kern_arr_laden_ab_9");
    arr35::Lauf& x = s.x;
    const int64_t a = x.laden_ab(2, LEER, 8.25, "cypher");
    s.w.bis(s.x.kern->sample() + 2 * N);
    PRUEF(x.quittung(a, 1) != nullptr);
    x.sende(x.neu(cdj::Befehl::KI_STOPP, "andreas"));
    s.w.bis(BLOCK0 + 4 * N);
    const k35::Q* q6 = x.quittung(a, 6);
    PRUEF(q6 != nullptr && q6->grund == "ki_gestoppt" && q6->sample == D);
    PRUEF(nr(x) == 1 && x.quittung(a, 3) == nullptr);
    PRUEF(zurueck(x) == 1);
  }
  {  // 10 set_neu_verwirft
    Start s(ab.pfad, "test_kern_arr_laden_ab_10");
    arr35::Lauf& x = s.x;
    const int64_t a = x.laden_ab(2, LEER, 8.25);
    s.w.bis(s.x.kern->sample() + 2 * N);
    cdj::Befehl b = x.neu(cdj::Befehl::SET_NEU);
    b.bpm = 128.0;
    x.sende(b);
    x.kern->zyklus(N, x.kern->sample() * 20833);
    s.w.bis(x.kern->sample() + N);
    PRUEF(x.quittung(a, 7) != nullptr);
    PRUEF(x.quittung(b.id, 1) != nullptr);
    s.w.bis(BLOCK0 + 4 * N);   // the new axis passes beat 8.25 too
    PRUEF(x.quittung(a, 3) == nullptr);
    PRUEF(zurueck(x) == 1);
  }
  {  // 11 am_blockanfang
    Start s(ab.pfad, "test_kern_arr_laden_ab_11");
    arr35::Lauf& x = s.x;
    const int64_t id = x.laden_ab(2, LEER, static_cast<double>(BLOCK0) / static_cast<double>(SPB));
    s.w.bis(BLOCK0 + 2 * N);
    PRUEF(nr(x) == 2);
    const k35::Q* q3 = x.quittung(id, 3);
    PRUEF(q3 != nullptr && q3->sample == BLOCK0);
    const auto off = s.w.wo(0x80, 60);
    PRUEF(off.size() == 1 && off[0] == BLOCK0);
  }
  {  // 12 erster_schlag_wirt
    Start s(ab.pfad, "test_kern_arr_laden_ab_12", "{\"nr\":3,\"art\":\"wirt\",\"slot\":1,\"noten\":[{\"id\":\"c/a\",\"beat\":2,\"laenge\":0.5,\"ton\":61,\"vel\":100},"
                                                 "{\"id\":\"c/x\",\"beat\":8,\"laenge\":0.5,\"ton\":60,\"vel\":100}]}", 1);
    arr35::Lauf& x = s.x;
    const double ab_beat = static_cast<double>(s.beat() + 8);
    const int64_t d = std::llround(x.kern->karte().sample_at(ab_beat));
    x.laden_ab(2, note_spur("d", 8.0, 62), ab_beat);
    s.w.bis(d + SPB);
    PRUEF(nr(x) == 2);
    PRUEF(s.w.wo(0x90, 61).size() == 1);   // the old playback sounds up to the swap
    PRUEF(s.w.wo(0x90, 60).empty());       // note X, on the swap beat of the old playback, is not sent
    const auto y = s.w.wo(0x90, 62);
    PRUEF(y.size() == 1 && y[0] == d - V);   // note Y, on the swap beat of the new one, reaches the host one lead before it
    PRUEF(s.w.wo(0x80, 62).size() == 1);
    std::printf("12: swap %lld, Y on at %lld (lead %lld), X sent %zu\n", static_cast<long long>(d), static_cast<long long>(y.empty() ? -1 : y[0]),
                static_cast<long long>(V), s.w.wo(0x90, 60).size());
  }
  {  // 13 erster_schlag_kit
    const std::string alt = note_spur("c", 8.0, 0, true), neu = note_spur("d", 8.0, 1, true);
    auto lauf_kit = [&](bool tausch, int64_t* d_aus) {
      Start s(ab.pfad, tausch ? "test_kern_arr_laden_ab_13" : "test_kern_arr_laden_ab_13r", alt, 1, true);
      arr35::Lauf& x = s.x;
      const double ab_beat = static_cast<double>(s.beat() + 8);
      const int64_t d = std::llround(x.kern->karte().sample_at(ab_beat));
      if (d_aus) *d_aus = d;
      if (tausch) x.laden_ab(2, neu, ab_beat);
      s.w.bis(d + 40 * N);
      int64_t e = arr35::Lauf::erster(x.l, 0, d + 40 * N);
      float p = 0.0f;
      for (int64_t i = e; e >= 0 && i < e + 3; ++i) p = std::max(p, std::fabs(x.l[static_cast<size_t>(i)]));
      return std::make_pair(e, p);
    };
    int64_t d = 0;
    const auto ref = lauf_kit(false, &d);   // the old playback alone: its impulse sounds at d (plus the limiter lead)
    PRUEF(ref.first == d + k35::Lauf(ab.pfad).vh && ref.second > 0.2f);
    const auto neu_ = lauf_kit(true, &d);
    std::printf("13: reference impulse at %lld peak %.3f; swapped: first sound %lld peak %.4f (d %lld)\n", static_cast<long long>(ref.first), ref.second,
                static_cast<long long>(neu_.first), neu_.second, static_cast<long long>(d));
    PRUEF(neu_.first >= d + k35::Lauf(ab.pfad).vh && neu_.first <= d + k35::Lauf(ab.pfad).vh + 3);   // the burst starts at the swap sample
    PRUEF(neu_.second < 0.2f);   // the old impulse (1.0) did not sound
  }
  {  // 14 tempo_dazwischen
    Start s(ab.pfad, "test_kern_arr_laden_ab_14");
    arr35::Lauf& x = s.x;
    const int64_t id = x.laden_ab(2, LEER, 12.0);
    s.w.bis(s.x.kern->sample() + 2 * N);
    cdj::Befehl r = x.neu(cdj::Befehl::TEMPO_RAMPE);   // from beat 2 on, two beats up to 200 BPM: beat 12 comes earlier than at 128 BPM
    r.ab_beat = 2.0;
    r.ziel_bpm = 200.0;
    r.dauer_beats = 2.0;
    x.sende(r);
    s.w.bis(270000 + 4 * N);
    const int64_t d = std::llround(x.kern->karte().sample_at(12.0));
    PRUEF(d < 270000 - 20000);   // the map really changed
    const k35::Q* q3 = x.quittung(id, 3);
    PRUEF(q3 != nullptr && q3->sample == d);
    PRUEF_NAH(q3 ? q3->beat : 0.0, 12.0, 1e-3);
    PRUEF(nr(x) == 2);
  }
  {  // 15 vergangen_ki
    Start s(ab.pfad, "test_kern_arr_laden_ab_15");
    arr35::Lauf& x = s.x;
    s.w.bis(BLOCK0 + 4 * N);
    x.sende(x.neu(cdj::Befehl::KI_STOPP, "andreas"));
    s.w.bis(x.kern->sample() + N);
    const int64_t n0 = x.kern->sample();
    const int64_t id = x.laden_ab(2, LEER, 8.25, "cypher");
    s.w.bis(n0 + N);
    PRUEF(x.quittung(id, 1) != nullptr && x.quittung(id, 6) != nullptr);
    PRUEF(x.quittung(id, 5) == nullptr && x.quittung(id, 3) == nullptr && nr(x) == 1);
    PRUEF(zurueck(x) == 1);
  }
  {  // 16 ungueltig
    Start s(ab.pfad, "test_kern_arr_laden_ab_16");
    arr35::Lauf& x = s.x;
    const int64_t gut = x.laden_ab(2, LEER, 8.25);
    s.w.bis(x.kern->sample() + 2 * N);
    int abgelehnt = 0;
    for (double b : {std::nan(""), HUGE_VAL, -1.0}) {
      const int64_t id = x.laden_ab(3, LEER, b);
      s.w.bis(x.kern->sample() + 2 * N);
      const k35::Q* q6 = x.quittung(id, 6);
      abgelehnt += q6 != nullptr && q6->grund == "ausserhalb_bereich" && x.quittung(id, 1) == nullptr;
    }
    PRUEF(abgelehnt == 3);
    cdj::Befehl b = x.neu(cdj::Befehl::ARR_LADEN);   // a null snapshot
    b.an = 1;
    b.ab_beat = 8.25;
    x.sende(b);
    s.w.bis(x.kern->sample() + 2 * N);
    const k35::Q* q6 = x.quittung(b.id, 6);
    PRUEF(q6 != nullptr && q6->grund == "format" && x.quittung(b.id, 1) == nullptr);
    PRUEF(x.quittung(gut, 7) == nullptr && zurueck(x) == 3);   // the three refused snapshots went back; the pending one stayed
    s.w.bis(BLOCK0 + 4 * N);
    PRUEF(nr(x) == 2 && x.quittung(gut, 3) != nullptr && x.quittung(gut, 3)->sample == D);
  }
  PRUEF_ENDE();
}

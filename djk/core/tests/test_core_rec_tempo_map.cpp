// Tempo map 2 task 13 (E6, core proof, no production code): the tempo map plays under a production take. The recording route of the core (/k/rec/start) has no tempo
// refusal and core.cpp is unchanged, so the map the playback carries is armed by tempo_karte_zyklus like for any playback, and a take across the changes of the map
// keeps the core's own sample clock.
//   The acceptance map {120; [64,140,1], [96,100,32]}; track 1 audio (armed on erz/1), track 2 an instrument (the MIDI bit); /k/rec/start, the transport start at 56.
//   (a) the take starts with the transport; receipt 2 of the take carries the project beat 56
//   (b) the "projekt" entries are armed and run during the take: their receipts 2 and 3 (negative ids) lie at the samples of the beats 64, 65, 96 and 128 of the reference
//       clock (a Karte alone at 120 BPM with the entries behind beat 56 armed relative to 56), within 2 samples
//   (c) MIDI note-ons injected at start + llround(ref.sample_at(b) - ref.sample_at(56)) for b in {60, 64, 70, 100, 131} are in the MIDI file at exactly those samples, and
//       the arrangement's project beat at those samples (read off the clock of the core right after the cycle) is b within one block, in fact within 2 samples
//   (d) the audio take starts at the take's start sample and is as long as the take, bit identical to the source from there
//   (e) a TEMPO_RAMPE of "leitstand" during the take is refused tempo_rampe; with no take the same ramp is taken (negative control)
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>

#include "arr_run.h"
#include "cypherdj/arr_tempo_map.h"
#include "cypherdj/recording_thread.h"
#include "cypherdj/clock.h"

bool g_waechter = false;

using k35::N;

namespace {

struct Eintrag {
  double beat, bpm, rampe;
};

const std::vector<Eintrag> KARTE = {{64.0, 140.0, 1.0}, {96.0, 100.0, 32.0}};

std::string karte_json(double basis, const std::vector<Eintrag>& e) {
  char b[160];
  std::snprintf(b, sizeof b, "{\"basis_bpm\":%.17g,\"punkte\":[", basis);
  std::string s = b;
  for (size_t i = 0; i < e.size(); ++i) {
    std::snprintf(b, sizeof b, "%s[%.17g,%.17g,%.17g]", i ? "," : "", e[i].beat, e[i].bpm, e[i].rampe);
    s += b;
  }
  return s + "]}";
}

std::string lies(const std::string& p) {
  std::ifstream f(p, std::ios::binary);
  return std::string((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
}

float sig(int64_t s) { return 0.0001f * static_cast<float>(s % 9973 + 1); }   // never 0

}  // namespace

int main() {
  k35::Arbeitsbestand ab("test_kern_rec_tempo_karte");
  arr35::Lauf x(ab.pfad, "test_kern_rec_tempo_karte");
  const std::string ordner = ab.pfad + "/rec";
  PRUEF(std::system(("mkdir -p " + ordner).c_str()) == 0);
  cdj::AufnahmeFaden faden(ordner);
  x.erz_quelle[0] = sig;   // erz/1: left sig, right -sig

  // the playback: the acceptance map, track 1 audio (a clip from beat 56), track 2 the internal RB-338 with a few notes
  const std::string audio = x.ordner.audio('a', 3000000, 0.1f);
  std::string sp1 = "{\"nr\":1,\"art\":\"audio\",\"clips\":[" + x.ordner.clip("c1", 56.0, 76.0, audio, 3000000) + "]}";
  std::string sp2 = "{\"nr\":2,\"art\":\"intern\",\"geraet\":\"rb338\",\"parameter\":{\"cutoff\":0.3},\"noten\":[";
  for (int i = 0; i < 20; ++i) {
    char n[120];
    std::snprintf(n, sizeof n, "%s{\"id\":\"c2/n%d\",\"beat\":%d,\"laenge\":0.25,\"ton\":45,\"vel\":100}", i ? "," : "", i, 56 + 4 * i);
    sp2 += n;
  }
  sp2 += "]}";
  x.ordner.roh(1, "{\"format\":\"cypherdj-arr/2\",\"nr\":1,\"tempo_karte\":" + karte_json(120.0, KARTE) + ",\"spuren\":[" + sp1 + "," + sp2 + "]}");
  cdj::ArrLadeErgebnis l = cdj::lade_wiedergabe(x.ordner.pfad, 1, x.cache);
  PRUEF(l.snap != nullptr);
  if (!l.snap) {
    std::printf("load: %s %s\n", l.grund.c_str(), l.meldung.c_str());
    PRUEF_ENDE();
    return 1;
  }
  {
    cdj::Befehl b = x.neu(cdj::Befehl::ARR_LADEN, "andreas");
    b.zeiger = l.snap.release();
    b.arr_nr = 1;
    x.sende(b);
  }
  x.lauf(x.kern->sample() + 4 * N);
  const auto arr = [&]() -> const cdj::Arrangement& { return x.kern->arrangement(); };
  const auto karte = [&]() -> const cdj::Karte& { return x.kern->karte(); };

  // what the server's tempoAnMaster does: the master to the map's tempo at beat 56 (120 BPM) over one beat of the source "andreas", then let the finished segments go
  {
    const double jetzt = karte().beat_at(static_cast<double>(x.kern->sample()));
    cdj::Befehl r = x.neu(cdj::Befehl::TEMPO_RAMPE, "andreas");
    r.ab_beat = std::ceil(jetzt) + 2.0;
    r.ziel_bpm = 120.0;
    r.dauer_beats = 1.0;
    const int64_t id = x.sende(r);
    for (int i = 0; i < 4000 && !x.quittung(id, 3); ++i) x.lauf(x.kern->sample() + N);
    PRUEF(x.quittung(id, 3) != nullptr);
    for (int i = 0; i < 16; ++i) x.lauf(x.kern->sample() + N);
  }

  // the reference clock: a Karte alone at the map's tempo at 56, the entries behind 56 armed relative to 56
  cdj::Karte ref(120.0, 0);
  for (const Eintrag& e : KARTE) {
    const double ende = e.beat + e.rampe, von = 56.0;
    if (ende <= von) continue;
    const double ab_b = e.beat < von ? von : e.beat;
    PRUEF(ref.rampe(ab_b - von, e.bpm, ende - ab_b));
  }
  const auto ref_s = [&](double b) { return ref.sample_at(b - 56.0); };   // samples from beat 56 to project beat b on the reference clock

  // arm: the audio track 1 on erz/1, the instrument track 2 as a MIDI input
  cdj::RecSpur* p = cdj::RecSpur::neu(1, 11);
  faden.anmelden(p);
  const int64_t rs = x.rec_spur(1, 1, 11, p);
  cdj::RecMidi* m = cdj::RecMidi::neu();
  faden.anmelden_midi(m);
  cdj::Befehl bm = x.neu(cdj::Befehl::REC_SPUR, "andreas");
  bm.nr = 2;
  bm.an = 1;
  bm.deck = 30;
  bm.zeiger = m;
  const int64_t rm = x.sende(bm);
  x.lauf(x.kern->sample() + 3 * N);
  PRUEF(x.quittung(rs, 3) != nullptr && x.quittung(rm, 3) != nullptr);
  PRUEF(x.kern->aufnahme().scharf() == 1 && x.kern->aufnahme().midi_scharf() == 1);

  // (a) /k/rec/start, the transport start at 56 in the same cycle
  const size_t z0 = x.ev.size();
  const size_t q0 = x.q.size();
  const int64_t r1 = x.rec_start(7, 0);
  const int64_t s1 = x.start(56.0, 0);
  for (int i = 0; i < 40 && !x.quittung(r1, 2); ++i) { x.lauf(x.kern->sample() + N); faden.durchgang(); }
  PRUEF(x.quittung(r1, 1) != nullptr && x.quittung(r1, 6) == nullptr && x.quittung(r1, 2) != nullptr && x.quittung(s1, 2) != nullptr);
  const int64_t E = x.quittung(r1, 2) ? x.quittung(r1, 2)->sample : -1;
  PRUEF(x.quittung(s1, 2) && x.quittung(s1, 2)->sample == E);
  PRUEF(x.quittung(r1, 2) && std::fabs(x.quittung(r1, 2)->beat - 56.0) < 1e-6);   // receipt 2 carries the project beat 56
  PRUEF(x.kern->aufnahme().status() == 3);
  std::printf("a: take starts at sample %lld, receipt 2 beat %.9f\n", static_cast<long long>(E), x.quittung(r1, 2) ? x.quittung(r1, 2)->beat : -1.0);

  // (c) the notes, queued from the core samples of the reference clock; the project beat of each target is read off the core's clock right after its cycle
  const double BEATS[5] = {60.0, 64.0, 70.0, 100.0, 131.0};
  int64_t ziel[5];
  double beat_am_ziel[5];
  bool gemessen[5] = {};
  for (int i = 0; i < 5; ++i) {
    ziel[i] = E + std::llround(ref_s(BEATS[i]) - ref_s(56.0));
    beat_am_ziel[i] = -1.0;
    x.midi_ein_bei(ziel[i], 0x90, static_cast<uint8_t>(40 + i), static_cast<uint8_t>(100 - i));
  }
  const int64_t ende_soll = E + std::llround(ref_s(132.0));
  bool abgelehnt = false;
  int64_t abgelehnt_id = -1;
  while (x.kern->sample() < ende_soll) {
    x.lauf(x.kern->sample() + N);
    faden.durchgang();
    for (int i = 0; i < 5; ++i)
      if (!gemessen[i] && ziel[i] < x.kern->sample()) {
        beat_am_ziel[i] = arr().projekt_beat_bei(karte(), ziel[i]);
        gemessen[i] = true;
      }
    if (!abgelehnt && x.kern->sample() > ziel[2]) {   // (e) during the take, behind the first ramp
      cdj::Befehl r = x.neu(cdj::Befehl::TEMPO_RAMPE, "leitstand");
      r.ab_beat = 4096.0;
      r.ziel_bpm = 90.0;
      r.dauer_beats = 8.0;
      abgelehnt_id = x.sende(r);
      abgelehnt = true;
      x.lauf(x.kern->sample() + 3 * N);
      faden.durchgang();
    }
  }
  PRUEF(x.kern->aufnahme().status() == 3);
  // (e) refused while the take runs
  PRUEF(abgelehnt_id >= 0 && x.quittung(abgelehnt_id, 6) != nullptr && x.quittung(abgelehnt_id, 6)->grund == "tempo_rampe" && x.quittung(abgelehnt_id, 1) == nullptr);
  // (c) the project beat at the targets: within a block (the stop rule), in fact within 2 samples
  for (int i = 0; i < 5; ++i) {
    PRUEF(gemessen[i]);
    const double bpm = ref.bpm_at(ref_s(BEATS[i]));   // the tempo of the reference clock at the note
    const double fehl_s = (beat_am_ziel[i] - BEATS[i]) * 60.0 / bpm * 48000.0;
    std::printf("c: note at beat %.0f, core sample %lld: project beat there %.9f, off %.3f samples (tempo %.4f BPM)\n", BEATS[i], static_cast<long long>(ziel[i]), beat_am_ziel[i],
                fehl_s, bpm);
    PRUEF(std::fabs(fehl_s) <= 256.0);   // the stop rule: within one block
    PRUEF(std::fabs(fehl_s) <= 2.0);
  }
  // (b) the receipts of the "projekt" entries: negative ids, receipt 2 at the start and 3 at the end of each ramp
  std::vector<std::pair<int64_t, int32_t>> proj;   // sample, status
  for (size_t i = q0; i < x.q.size(); ++i)
    if (x.q[i].id < 0 && (x.q[i].status == 2 || x.q[i].status == 3) && x.q[i].quelle == "projekt") proj.push_back({x.q[i].sample, x.q[i].status});
  std::sort(proj.begin(), proj.end());
  struct Soll { double beat; int32_t status; };
  const Soll SOLL[4] = {{64.0, 2}, {65.0, 3}, {96.0, 2}, {128.0, 3}};
  PRUEF(proj.size() == 4);
  for (size_t i = 0; i < proj.size() && i < 4; ++i) {
    const int64_t erwartet = E + std::llround(ref_s(SOLL[i].beat) - ref_s(56.0));
    std::printf("b: projekt receipt %d at sample %lld, the reference clock says %lld (beat %.0f), off %lld\n", proj[i].second, static_cast<long long>(proj[i].first),
                static_cast<long long>(erwartet), SOLL[i].beat, static_cast<long long>(proj[i].first - erwartet));
    PRUEF(proj[i].second == SOLL[i].status);
    PRUEF(std::llabs(proj[i].first - erwartet) <= 2);
  }
  // they lie inside the take, which runs (status 3 of /zustand/rec) while they are armed and started
  int status3 = 0;
  for (size_t i = z0; i < x.ev.size(); ++i)
    if (x.ev[i].art == cdj::Ereignis::REC_ZUSTAND && x.ev[i].status == 3 && x.ev[i].rec_scharf == 1 && x.ev[i].rec_midi_scharf == 1) ++status3;
  PRUEF(status3 >= 1);
  if (proj.size() == 4) PRUEF(proj[0].first > E && proj[3].first < ende_soll);

  // stop the take, then the transport; the files are closed by the thread
  x.rec_stopp();
  x.stopp(0);
  for (int i = 0; i < 20; ++i) { x.lauf(x.kern->sample() + N); faden.durchgang(); }
  for (int i = 0; i < 20; ++i) faden.durchgang();
  PRUEF(x.quittung(r1, 3) != nullptr);
  const int64_t Z = x.quittung(r1, 3) ? x.quittung(r1, 3)->sample : -1;
  cdj::TakeMeldung tm{};
  int audio_n = 0, midi_n = 0;
  int64_t audio_frames = 0;
  int64_t midi_frames = 0;
  int64_t audio_start = -1;
  while (faden.hole_meldung(tm)) {
    if (tm.kennung != 7) continue;
    PRUEF(tm.status == 0 && tm.luecken == 0);
    if (tm.art == 0 && tm.spur == 1) { ++audio_n; audio_frames = tm.frames; audio_start = tm.start_s; }
    if (tm.art == 1) { ++midi_n; midi_frames = tm.frames; PRUEF(tm.start_s == E); }
  }
  PRUEF(audio_n == 1 && midi_n == 1);
  // (c) the MIDI file: 12-byte records i64 sample, u8 status, d1, d2, pad; five note-ons at the injected samples, then the offs that close them at the end of the take
  {
    const std::string roh = lies(ordner + "/midi-7.bin");
    PRUEF(roh.size() % 12 == 0);
    PRUEF(midi_frames == 10 && roh.size() == 10 * 12);
    if (roh.size() == 10 * 12) {
      for (int i = 0; i < 10; ++i) {
        int64_t s;
        std::memcpy(&s, roh.data() + i * 12, 8);
        const int st = static_cast<uint8_t>(roh[i * 12 + 8]), d1 = static_cast<uint8_t>(roh[i * 12 + 9]);
        if (i < 5) {
          PRUEF(s == ziel[i] && st == 0x90 && d1 == 40 + i);
        } else {
          PRUEF(s == Z && st == 0x80);
        }
      }
    }
  }
  // (d) the audio take: its first sample at the take's start, as long as the take, bit identical to the source from there
  {
    PRUEF(audio_start == E && audio_frames == Z - E);
    const std::string roh = lies(ordner + "/aufnahme-1-7.f32");
    PRUEF(static_cast<int64_t>(roh.size()) == audio_frames * 8 && audio_frames > 0);
    bool gleich = !roh.empty();
    for (int64_t i = 0; i < audio_frames && gleich; ++i) {
      float lk, rk;
      std::memcpy(&lk, roh.data() + i * 8, 4);
      std::memcpy(&rk, roh.data() + i * 8 + 4, 4);
      gleich = lk == sig(E + i) && rk == -sig(E + i);
    }
    PRUEF(gleich);
    std::printf("d: take %lld frames (start %lld, end %lld); the 76 beats to 132 are %lld samples on the reference clock, the stop follows a few cycles later\n",
                static_cast<long long>(audio_frames), static_cast<long long>(E), static_cast<long long>(Z), static_cast<long long>(std::llround(ref_s(132.0))));
    PRUEF(audio_frames >= std::llround(ref_s(132.0)) && audio_frames < std::llround(ref_s(132.0)) + 8 * N);
  }
  // (e) negative control: no take, the same ramp is taken
  {
    PRUEF(x.kern->aufnahme().status() == 0);
    cdj::Befehl r = x.neu(cdj::Befehl::TEMPO_RAMPE, "leitstand");
    r.ab_beat = 4096.0;
    r.ziel_bpm = 90.0;
    r.dauer_beats = 8.0;
    const int64_t id = x.sende(r);
    x.lauf(x.kern->sample() + 3 * N);
    PRUEF(x.quittung(id, 1) != nullptr && x.quittung(id, 6) == nullptr);
  }
  // hand the tracks back
  {
    const int64_t d1 = x.rec_spur(1, 0, 0, nullptr);
    cdj::Befehl bd = x.neu(cdj::Befehl::REC_SPUR, "andreas");
    bd.nr = 2;
    bd.an = 0;
    bd.deck = 30;
    const int64_t d2 = x.sende(bd);
    x.lauf(x.kern->sample() + 3 * N);
    PRUEF(x.quittung(d1, 3) != nullptr && x.quittung(d2, 3) != nullptr);
  }
  faden.abmelden(p);
  cdj::RecSpur::frei(p);
  faden.abmelden_midi(m);
  cdj::RecMidi::frei(m);
  PRUEF_ENDE();
}

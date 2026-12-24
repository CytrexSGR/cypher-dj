// The user's way through the loop player: a source (a SEQ deck: an arrangement track in a group that leads into a place) plays on place C, REC takes it in
// front of the fader, the take is written as a loop file and plays from a loop lane (another arrangement track) on place D. The lane at fader 0 and pan
// centre is as loud as the source in front of the fader, within 0.1 dB. The track strip has the balance law of the groups and returns (centre 0 dB); with a
// law that takes something off at the centre the take comes back quieter than it was recorded.
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <string>
#include <vector>

#include "arr_run.h"
#include "cypherdj/loop.h"
#include "cypherdj/capture.h"
#include "core35.h"

bool g_waechter = false;

using k35::SPB;

namespace {

constexpr int64_t FRAMES = 16 * SPB;
constexpr float AMP = 0.25f;

// one track, in its own group, that leads into the DJ channel `dj` (3 = place C, 4 = place D); no insert, fader 0, pan centre. The audio (`frames` long)
// repeats over 16 beats, as a loop cell does
void load_track_on_place(arr35::Lauf& x, int dj, const std::string& sha, int64_t frames) {
  const double beats = static_cast<double>(frames) / SPB;
  std::string clips;
  for (int i = 0; i * beats < 16.0; ++i)
    clips += (i ? "," : "") + x.ordner.clip(("c" + std::to_string(i + 1)).c_str(), i * beats, beats, sha, frames);
  const std::string track = "{\"nr\":1,\"art\":\"audio\",\"ausgang\":{\"art\":\"gruppe\",\"nr\":1},\"clips\":[" + clips + "]}";
  x.ordner.roh(1, "{\"format\":\"cypherdj-arr/4\",\"nr\":1,\"spuren\":[" + track + "],\"live\":true,\"gruppen\":[{\"nr\":1,\"ausgang\":{\"art\":\"dj\",\"nr\":" +
                      std::to_string(dj) + "}}]}");
  cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(x.ordner.pfad, 1, x.cache);
  if (!e.snap) std::fprintf(stderr, "load: %s %s\n", e.grund.c_str(), e.meldung.c_str());
  PRUEF(e.snap != nullptr);
  if (!e.snap) return;
  cdj::Befehl b = x.neu(cdj::Befehl::ARR_LADEN, "andreas");
  b.zeiger = e.snap.release();
  b.arr_nr = 1;
  x.sende(b);
}

// place `dj` carries the playback; one bar in front of its fader (REC container/<place>/vor_fader) while the playback runs
cdj::Mitschnitt record_place(arr35::Lauf& x, int dj, const char* fader_path, float fader_db, const std::string& sha, int64_t frames) {
  PRUEF(x.kern->regler_setzen(fader_path, fader_db));
  auto module = x.neu(cdj::Befehl::CONTAINER_QUELLE, "andreas");
  module.nr = dj;
  module.an = cdj::Kern::CONTAINER_ART_MODUL;
  x.sende(module);
  load_track_on_place(x, dj, sha, frames);
  x.start(0.0, 2);   // on the next bar line
  x.lauf(6 * SPB);
  auto* take = new cdj::Mitschnitt();
  std::snprintf(take->name, sizeof take->name, "take%d", dj);
  take->beats = 4;
  take->frames = 4 * SPB;
  take->daten.assign(static_cast<size_t>(take->frames) * 2, 0.0f);
  take->abgriff = static_cast<int8_t>(cdj::MITSCHNITT_CONTAINER1 + dj - 1);
  take->vor_fader = true;
  auto rec = x.neu(cdj::Befehl::MITSCHNITT, "andreas");
  rec.zeiger = take;
  x.sende(rec);
  x.lauf(16 * SPB);
  PRUEF(take->gefuellt == take->frames);
  cdj::Mitschnitt done = *take;
  delete take;
  return done;
}

double rms_db(const std::vector<float>& lr, int channel) {
  double sum = 0.0;
  size_t n = 0;
  for (size_t f = 1000; f + 1000 < lr.size() / 2; ++f, ++n) sum += static_cast<double>(lr[2 * f + channel]) * lr[2 * f + channel];
  return n && sum > 0.0 ? 10.0 * std::log10(sum / static_cast<double>(n)) : -300.0;
}

}  // namespace

int main() {
  k35::Arbeitsbestand ab("test_kern_loop_same_level");
  const std::string loops = ab.pfad + "/loops";
  std::filesystem::create_directories(loops);

  cdj::Mitschnitt source;
  {   // the SEQ source on place C, its fader well down: the take is in front of it
    arr35::Lauf x(ab.pfad, "test_kern_loop_same_level_source");
    const std::string sine = x.ordner.sinus('a', FRAMES, 440.0, AMP);
    source = record_place(x, 3, "pad/1/fader", -6.0f, sine, FRAMES);
  }
  std::string error;
  PRUEF(cdj::schreibe_loop(loops, source, &error));
  if (!error.empty()) std::fprintf(stderr, "schreibe_loop: %s\n", error.c_str());

  cdj::Mitschnitt loop;
  {   // the take as the loop player plays it: the written file as a clip on a lane (fader 0, pan centre) that leads into place D
    arr35::Lauf x(ab.pfad, "test_kern_loop_same_level_lane");
    const std::string sha(64, 'b');
    std::filesystem::copy_file(loops + "/take3/loop.f32", x.ordner.pfad + "/audio/" + sha + ".f32");
    loop = record_place(x, 4, "pad/2/fader", 0.0f, sha, source.frames);
  }

  const double clip_db = 20.0 * std::log10(AMP / std::sqrt(2.0));
  for (int c = 0; c < 2; ++c) {
    const double s = rms_db(source.daten, c), l = rms_db(loop.daten, c);
    std::printf("channel %d: clip %.2f dB, source in front of its fader %.2f dB, loop lane %.2f dB (RMS)\n", c, clip_db, s, l);
    PRUEF_NAH(s, clip_db, 0.1);   // the SEQ source itself: fader 0 and centre take nothing off
    PRUEF_NAH(l, s, 0.1);         // and the take comes back as loud as it was recorded
  }
  PRUEF_ENDE();
}

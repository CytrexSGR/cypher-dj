// midi_stufen_kern: the reference of the deterministic MIDI stages (wave 28, K3). It runs a fixed set of clips through every deterministic stage kind of
// core/src/midi_stufe.cpp, the way the arrangement plays a track (Arrangement::block with ArrSpur::midi, a recording sink), one stage at a time and in
// chains of three, and writes the note events the sink received as JSON: {beat, note, velocity, length}. The same JSON describes the input clips and the
// stage settings in the shape of the page model (MidiStufe of ui/project/model_types.ts), so a page test can hand the identical input to the TypeScript
// port (ui/project/export_midi_stages.ts) and compare event for event. The output is checked in as ui/tests/fixtures/midi_stufen_kern.json.
//
// Call: midi_stufen_kern [--aus <file>] [--gegen <file>]
//   without options the JSON goes to stdout; --aus writes it to a file; --gegen compares it byte for byte with a file (exit 0 equal, 1 different, with the
//   first differing line on stderr). Exit 2: call, 3: a case left a note hanging or an event the pairing cannot explain.
// Time map: 128 BPM, 48 kHz, 22 500 samples per beat; the transport starts at beat 0 on sample 90 000 (quant 2, the bar after sample 0); a beat of an event is
// (sample - 90 000) / 22 500, the length is the distance of its OFF. Stages never draw random numbers here: no random arp, no free arp, no velocity
// zufall, chance 100, groove humanise 0 (those are the ones the page port names in nicht_angewandt).
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iterator>
#include <map>
#include <sstream>
#include <string>
#include <vector>

#include "arr_build.h"
#include "cypherdj/json_text.h"

using namespace arrtest;
using cdj::ArrArt;

namespace {

constexpr int64_t START = 90000;   // beat 0 of the first quant-2 start
constexpr double SPB_D = 22500.0;
constexpr int VORHALT = 537;

struct N { double beat, laenge; int ton, vel; };
// `bereich` is the end of the exported range on the project beat axis, `von` its start (the notes are relative to it, as the export hands them to the port)
struct ClipDef { std::string id; double bereich; std::vector<N> noten; double von = 0.0; };

// the page model of one stage chain (MidiStufe); an absent stage has its flag off
struct Stufe {
  std::vector<int> akkord;
  enum { OHNE, FEST, PROJEKT } skala = OHNE;
  int grundton = 0;
  std::string skala_name;
  bool arp = false;
  std::string muster, rate;
  int oktaven = 1;
  double gate = 0.5;
  bool vel = false;
  double kurve = 0.0;
  int fest = 0;
  bool groove = false;
  int swing = 50;
  std::string raster;
  bool chance = false;   // chance 100: the stage exists and passes everything
};

struct HarmonieEintrag { double beat; int grundton; std::string skala; };

struct Fall {
  std::string id, beschreibung, clip;
  Stufe st;
  bool tonart = false;
  int t_grundton = 0;
  std::string t_skala;
  std::vector<HarmonieEintrag> harmonie;
};

const std::map<std::string, std::vector<int>>& skalen() {
  static const std::map<std::string, std::vector<int>> m = {
    {"minor", {0, 2, 3, 5, 7, 8, 10}}, {"major", {0, 2, 4, 5, 7, 9, 11}}, {"dorian", {0, 2, 3, 5, 7, 9, 10}}};
  return m;
}
int maske_von(int grundton, const std::string& skala) {
  int m = 0;
  for (int i : skalen().at(skala)) m |= 1 << ((grundton + i) % 12);
  return m;
}
double rate_beats(const std::string& r) {
  static const std::map<std::string, double> m = {{"1/2", 2.0}, {"1/4", 1.0}, {"1/4t", 2.0 / 3.0}, {"1/8", 0.5}, {"1/8t", 1.0 / 3.0},
                                                  {"1/16", 0.25}, {"1/16t", 1.0 / 6.0}, {"1/32", 0.125}};
  return m.at(r);
}
cdj::ArpMuster muster_von(const std::string& s) {
  static const std::map<std::string, cdj::ArpMuster> m = {{"up", cdj::ArpMuster::up}, {"down", cdj::ArpMuster::down}, {"updown", cdj::ArpMuster::updown},
                                                          {"downup", cdj::ArpMuster::downup}, {"played", cdj::ArpMuster::played}, {"chord", cdj::ArpMuster::chord}};
  return m.at(s);
}

std::vector<ClipDef> clips() {
  std::vector<ClipDef> c;
  // a chord held for four beats
  c.push_back({"akkord", 8.0, {{0, 4, 60, 100}, {0, 4, 64, 100}, {0, 4, 67, 100}}});
  // eight notes on the 1/8 grid with the extreme velocities 1 and 127 and the pitches near both ends (43, 125)
  c.push_back({"melodie", 8.0, {{0, 0.5, 60, 100}, {0.5, 0.5, 61, 20}, {1, 0.5, 63, 80}, {1.5, 0.5, 66, 127}, {2, 0.5, 70, 50}, {2.5, 0.5, 72, 1},
                                {3, 0.5, 125, 90}, {3.5, 0.5, 43, 64}}});
  // sixteen hats on the 1/16 grid, alternating velocity
  ClipDef h{"hats", 8.0, {}};
  for (int i = 0; i < 16; ++i) h.noten.push_back({i * 0.25, 0.25, 42, i % 2 ? 70 : 100});
  c.push_back(h);
  // the same pitch twice with overlap, a note that starts a few samples after a grid point (arp step at once) and one that starts late (waits)
  c.push_back({"versetzt", 8.0, {{0, 0.4, 67, 100}, {1, 1.5, 60, 100}, {1.5, 1.0, 60, 90}, {2.02, 0.5, 64, 80}, {3.1, 0.5, 71, 110}}});
  // two chords handed over without a gap, then a gap, then a single note exactly on the grid (the arp phrase starts again, the held set changes under the stage)
  c.push_back({"wechsel", 8.0, {{0, 2, 60, 100}, {0, 2, 64, 90}, {2, 2, 62, 80}, {2, 2, 65, 70}, {5, 1, 67, 100}}});
  // a chord whose members have different velocities and different ends
  c.push_back({"akkord_vel", 8.0, {{0, 3, 48, 40}, {0, 2, 55, 90}, {0, 1, 64, 127}}});
  // a range that starts off the grid (beat 2.25): the arp grid, the swing grid and the harmony lane are on the project axis, the notes relative to the range
  ClipDef v{"ab_2_25", 8.0, {{0, 2, 60, 100}, {0, 2, 64, 100}, {0, 2, 67, 100}, {1.4, 1, 72, 80}, {2.75, 0.5, 65, 90}}, 2.25};
  c.push_back(v);
  return c;
}

std::vector<Fall> faelle() {
  std::vector<Fall> f;
  auto neu = [&](const char* id, const char* beschr, const char* clip) -> Fall& {
    f.push_back({});
    f.back().id = id;
    f.back().beschreibung = beschr;
    f.back().clip = clip;
    return f.back();
  };
  // one stage at a time
  neu("akkord_dur", "chord [4, 7] on a held chord", "akkord").st.akkord = {4, 7};
  neu("akkord_melodie", "chord [3, 7, 12] on the melody: pitches above 127 are dropped, duplicates stay one", "melodie").st.akkord = {3, 7, 12};
  { Fall& x = neu("skala_moll", "scale A minor: the nearest pitch in the scale, a tie goes down", "melodie"); x.st.skala = Stufe::FEST; x.st.grundton = 9; x.st.skala_name = "minor"; }
  { Fall& x = neu("skala_dur", "scale C major", "melodie"); x.st.skala = Stufe::FEST; x.st.grundton = 0; x.st.skala_name = "major"; }
  { Fall& x = neu("skala_projekt", "scale that follows the project key (D dorian), no harmony lane", "melodie");
    x.st.skala = Stufe::PROJEKT; x.tonart = true; x.t_grundton = 2; x.t_skala = "dorian"; }
  { Fall& x = neu("skala_lane", "scale that follows the harmony lane: C minor from beat 0, D major from beat 2, B dorian from beat 3.5; project key E minor", "melodie");
    x.st.skala = Stufe::PROJEKT; x.tonart = true; x.t_grundton = 4; x.t_skala = "minor";
    x.harmonie = {{0, 0, "minor"}, {2, 2, "major"}, {3.5, 11, "dorian"}}; }
  for (const char* m : {"up", "down", "updown", "downup", "played", "chord"}) {
    static std::vector<std::string> ids, beschr;
    ids.push_back(std::string("arp_") + m);
    beschr.push_back(std::string("arp ") + m + ", 1/16, 2 octaves, gate 0.5 over a held chord");
    Fall& x = neu(ids.back().c_str(), beschr.back().c_str(), "akkord");
    x.st.arp = true; x.st.muster = m; x.st.rate = "1/16"; x.st.oktaven = 2; x.st.gate = 0.5;
  }
  { Fall& x = neu("arp_versetzt", "arp up 1/16 over notes that start off the grid: an input 450 samples after a grid point steps at once, one 2250 samples late waits", "versetzt");
    x.st.arp = true; x.st.muster = "up"; x.st.rate = "1/16"; x.st.oktaven = 1; x.st.gate = 0.5; }
  { Fall& x = neu("arp_melodie_gespielt", "arp played, 1/8, 3 octaves, gate 0.25 over a melody of single notes", "melodie");
    x.st.arp = true; x.st.muster = "played"; x.st.rate = "1/8"; x.st.oktaven = 3; x.st.gate = 0.25; }
  { Fall& x = neu("arp_triole", "arp updown, 1/8 triplet, gate 0.8 over a held chord", "akkord");
    x.st.arp = true; x.st.muster = "updown"; x.st.rate = "1/8t"; x.st.oktaven = 1; x.st.gate = 0.8; }
  for (const char* r : {"1/4", "1/16t", "1/32"}) {
    static std::vector<std::string> ids, beschr;
    ids.push_back(std::string("arp_rate_") + (std::strcmp(r, "1/4") == 0 ? "1_4" : std::strcmp(r, "1/16t") == 0 ? "1_16t" : "1_32"));
    beschr.push_back(std::string("arp up at the rate ") + r + " over a held chord");
    Fall& x = neu(ids.back().c_str(), beschr.back().c_str(), "akkord");
    x.st.arp = true; x.st.muster = "up"; x.st.rate = r; x.st.oktaven = 1; x.st.gate = 0.5;
  }
  { Fall& x = neu("velocity_kurve_plus", "velocity curve +0.5", "melodie"); x.st.vel = true; x.st.kurve = 0.5; }
  { Fall& x = neu("velocity_kurve_minus", "velocity curve -1", "melodie"); x.st.vel = true; x.st.kurve = -1.0; }
  { Fall& x = neu("velocity_fest", "fixed velocity 100", "melodie"); x.st.vel = true; x.st.kurve = 0.0; x.st.fest = 100; }
  { Fall& x = neu("chance_100", "chance 100 percent passes every note", "melodie"); x.st.chance = true; }
  { Fall& x = neu("groove_swing66", "groove swing 66 on the 1/16 grid over sixteen hats", "hats"); x.st.groove = true; x.st.swing = 66; x.st.raster = "1/16"; }
  { Fall& x = neu("groove_swing75_achtel", "groove swing 75 on the 1/8 grid over the melody", "melodie"); x.st.groove = true; x.st.swing = 75; x.st.raster = "1/8"; }
  { Fall& x = neu("groove_swing58_ueberlapp", "groove swing 58 on the 1/16 grid over overlapping notes of one pitch", "versetzt"); x.st.groove = true; x.st.swing = 58; x.st.raster = "1/16"; }
  { Fall& x = neu("arp_wechsel", "arp up 1/8, gate 1.0, over two chords handed over without a gap, a gap and a late single note", "wechsel");
    x.st.arp = true; x.st.muster = "up"; x.st.rate = "1/8"; x.st.oktaven = 1; x.st.gate = 1.0; }
  { Fall& x = neu("arp_vel_akkord", "arp played 1/16 over a chord of members with different velocities and ends, velocity curve -0.5", "akkord_vel");
    x.st.arp = true; x.st.muster = "played"; x.st.rate = "1/16"; x.st.oktaven = 2; x.st.gate = 0.5; x.st.vel = true; x.st.kurve = -0.5; }
  { Fall& x = neu("arp_skala_wechsel", "scale C major, arp downup 1/8 triplet over the chord handover", "wechsel");
    x.st.skala = Stufe::FEST; x.st.grundton = 1; x.st.skala_name = "major";
    x.st.arp = true; x.st.muster = "downup"; x.st.rate = "1/8t"; x.st.oktaven = 2; x.st.gate = 0.5; }
  { Fall& x = neu("arp_groove_achtel", "arp chord 1/8 with groove swing 54 on the 1/8 grid", "wechsel");
    x.st.arp = true; x.st.muster = "chord"; x.st.rate = "1/8"; x.st.oktaven = 1; x.st.gate = 0.75; x.st.groove = true; x.st.swing = 54; x.st.raster = "1/8"; }
  { Fall& x = neu("akkord_velocity_wechsel", "chord [5, 9] and velocity curve +1 over the handover", "wechsel");
    x.st.akkord = {5, 9}; x.st.vel = true; x.st.kurve = 1.0; }
  { Fall& x = neu("groove_wechsel_16", "groove swing 70 on the 1/16 grid over notes that start on and between grid points", "wechsel");
    x.st.groove = true; x.st.swing = 70; x.st.raster = "1/16"; }
  { Fall& x = neu("ab_arp", "range from beat 2.25: arp updown 1/16 over a chord and later notes, the grid stays on the project axis", "ab_2_25");
    x.st.arp = true; x.st.muster = "updown"; x.st.rate = "1/16"; x.st.oktaven = 1; x.st.gate = 0.5; }
  { Fall& x = neu("ab_groove", "range from beat 2.25: groove swing 66 on the 1/8 grid, the swing grid stays on the project axis", "ab_2_25");
    x.st.groove = true; x.st.swing = 66; x.st.raster = "1/8"; }
  { Fall& x = neu("ab_lane", "range from beat 2.25: scale that follows the harmony lane (D major from beat 0, A minor from beat 3, C minor from beat 4.5)", "ab_2_25");
    x.st.skala = Stufe::PROJEKT; x.tonart = true; x.t_grundton = 4; x.t_skala = "minor";
    x.harmonie = {{0, 2, "major"}, {3, 9, "minor"}, {4.5, 0, "minor"}}; }
  // two chains of three, and one with the harmony lane
  { Fall& x = neu("kette_akkord_skala_velocity", "chain chord [4, 7], scale A minor, velocity curve +0.5 over the melody", "melodie");
    x.st.akkord = {4, 7}; x.st.skala = Stufe::FEST; x.st.grundton = 9; x.st.skala_name = "minor"; x.st.vel = true; x.st.kurve = 0.5; }
  { Fall& x = neu("kette_akkord_arp_groove", "chain chord [7], arp updown 1/16 2 octaves, groove swing 66 1/16 over a held chord", "akkord");
    x.st.akkord = {7}; x.st.arp = true; x.st.muster = "updown"; x.st.rate = "1/16"; x.st.oktaven = 2; x.st.gate = 0.5; x.st.groove = true; x.st.swing = 66; x.st.raster = "1/16"; }
  { Fall& x = neu("kette_lane_arp_velocity", "chain scale that follows the harmony lane (A minor, then D major from beat 2), arp down 1/8 over a held chord, fixed velocity 90", "akkord");
    x.st.skala = Stufe::PROJEKT; x.tonart = true; x.t_grundton = 0; x.t_skala = "major"; x.harmonie = {{0, 9, "minor"}, {2, 2, "major"}};
    x.st.arp = true; x.st.muster = "down"; x.st.rate = "1/8"; x.st.oktaven = 1; x.st.gate = 0.5; x.st.vel = true; x.st.fest = 90; }
  return f;
}

// the mask the core is given: the stage's own scale, or the project key (C minor when a lane is present and the project has no key, as midiSchluessel does)
int kern_maske(const Fall& f) {
  if (f.st.skala == Stufe::FEST) return maske_von(f.st.grundton, f.st.skala_name);
  if (f.st.skala == Stufe::PROJEKT) return f.tonart ? maske_von(f.t_grundton, f.t_skala) : maske_von(0, "minor");
  return 0;
}

struct Ereignis { double beat, laenge; int note, velocity; };

// plays the case through the arrangement and pairs the sink's ONs with their OFFs; false when a note is left hanging
bool spiele(const Fall& f, const ClipDef& c, std::vector<Ereignis>& aus, int& maske) {
  Treiber t;
  PruefSenke rb(0);
  t.senken.push_back(&rb);
  t.arr.setze_senke_intern(&rb);
  Bau b;
  b.spur(1, ArrArt::intern);
  int i = 0;
  for (const N& n : c.noten) b.note(1, ("n/" + std::to_string(i++)).c_str(), c.von + n.beat, n.laenge, n.ton, n.vel);
  cdj::ArrMidiParam p;
  p.an = true;
  for (size_t k = 0; k < f.st.akkord.size(); ++k) p.akkord[p.akkord_n++] = static_cast<int8_t>(f.st.akkord[k]);
  maske = kern_maske(f);
  p.skala_maske = static_cast<uint16_t>(maske);
  p.skala_lane = f.st.skala == Stufe::PROJEKT && !f.harmonie.empty();
  if (f.st.arp) {
    p.arp = true;
    p.muster = muster_von(f.st.muster);
    p.sync = true;
    p.rate_beats = rate_beats(f.st.rate);
    p.oktaven = static_cast<uint8_t>(f.st.oktaven);
    p.gate = static_cast<float>(f.st.gate);
  }
  if (f.st.vel) {
    p.vel = true;
    p.vel_kurve = static_cast<float>(f.st.kurve);
    p.vel_zufall = 0;
    p.vel_fest = static_cast<uint8_t>(f.st.fest);
  }
  p.chance = 100;
  p.groove = f.st.groove && f.st.swing > 50;
  p.swing = static_cast<uint8_t>(f.st.swing);
  p.groove_raster = f.st.groove ? rate_beats(f.st.raster) : 0.25;
  p.humanise = 0;
  b.midi(1, p);
  cdj::ArrSnapshot* s = b.fertig();
  if (!f.harmonie.empty()) {
    s->n_harmonie = 0;
    for (const HarmonieEintrag& e : f.harmonie) {
      s->harmonie_beat[s->n_harmonie] = e.beat;
      s->harmonie_maske[s->n_harmonie] = static_cast<uint16_t>(maske_von(e.grundton, e.skala));
      ++s->n_harmonie;
    }
  }
  t.laden(s);
  t.arr.start(0.0, 2, false, 0, VORHALT, 256, t.k);
  t.lauf(START + static_cast<int64_t>((c.bereich + 4.0) * SPB_D));
  std::map<int, size_t> offen;
  for (const PruefSenke::Ev& e : rb.ev) {
    if (e.an) {
      if (offen.count(e.ton)) return false;   // an ON of a sounding pitch: the stage never does that
      offen[e.ton] = aus.size();
      aus.push_back({(e.ziel - START) / SPB_D - c.von, -1.0, e.ton, e.vel});
    } else if (offen.count(e.ton)) {
      Ereignis& x = aus[offen[e.ton]];
      x.laenge = (e.ziel - START) / SPB_D - c.von - x.beat;
      offen.erase(e.ton);
    }
  }
  return offen.empty();
}

std::string zahl(double v) {
  char b[48];
  std::snprintf(b, sizeof b, "%.6f", v);
  return b;
}

std::string stufe_json(const Fall& f) {
  const Stufe& s = f.st;
  std::string o = "{";
  auto komma = [&] { if (o.size() > 1) o += ","; };
  if (!s.akkord.empty()) {
    komma();
    o += "\"akkord\":{\"intervalle\":[";
    for (size_t i = 0; i < s.akkord.size(); ++i) o += (i ? "," : "") + std::to_string(s.akkord[i]);
    o += "]}";
  }
  if (s.skala == Stufe::FEST) { komma(); o += "\"skala\":{\"grundton\":" + std::to_string(s.grundton) + ",\"skala\":" + cdj::json_text(s.skala_name) + "}"; }
  if (s.skala == Stufe::PROJEKT) { komma(); o += "\"skala\":{\"quelle\":\"projekt\"}"; }
  if (s.arp) {
    komma();
    o += "\"arp\":{\"muster\":" + cdj::json_text(s.muster) + ",\"sync\":true,\"rate\":" + cdj::json_text(s.rate) + ",\"oktaven\":" + std::to_string(s.oktaven) +
         ",\"gate\":" + zahl(s.gate) + "}";
  }
  if (s.vel) {
    komma();
    o += "\"velocity\":{\"kurve\":" + zahl(s.kurve) + ",\"zufall\":0" + (s.fest > 0 ? ",\"fest\":" + std::to_string(s.fest) : std::string()) + "}";
  }
  if (s.chance) { komma(); o += "\"chance\":100"; }
  if (s.groove) { komma(); o += "\"groove\":{\"swing\":" + std::to_string(s.swing) + ",\"raster\":" + cdj::json_text(s.raster) + ",\"humanise\":0}"; }
  return o + "}";
}

std::string projekt_json(const Fall& f) {
  std::string o = "{";
  if (f.tonart) o += "\"tonart\":{\"grundton\":" + std::to_string(f.t_grundton) + ",\"skala\":" + cdj::json_text(f.t_skala) + "}";
  if (!f.harmonie.empty()) {
    if (o.size() > 1) o += ",";
    o += "\"harmonie\":{\"eintraege\":[";
    for (size_t i = 0; i < f.harmonie.size(); ++i)
      o += std::string(i ? "," : "") + "{\"beat\":" + zahl(f.harmonie[i].beat) + ",\"grundton\":" + std::to_string(f.harmonie[i].grundton) + ",\"skala\":" +
           cdj::json_text(f.harmonie[i].skala) + "}";
    o += "]}";
  }
  return o + "}";
}

}  // namespace

int main(int argc, char** argv) {
  std::string aus_pfad, gegen_pfad;
  for (int i = 1; i < argc; ++i) {
    if (!std::strcmp(argv[i], "--aus") && i + 1 < argc) aus_pfad = argv[++i];
    else if (!std::strcmp(argv[i], "--gegen") && i + 1 < argc) gegen_pfad = argv[++i];
    else {
      std::fprintf(stderr, "usage: midi_stufen_kern [--aus <file>] [--gegen <file>]\n");
      return 2;
    }
  }
  const std::vector<ClipDef> cs = clips();
  std::map<std::string, const ClipDef*> clip_nach_id;
  for (const ClipDef& c : cs) clip_nach_id[c.id] = &c;

  std::string j;
  j += "{\n\"schema\":1,\n";
  j += "\"beschreibung\":\"Note events of the deterministic MIDI stages as the core plays them (core/tests/midi_stages_core_main.cpp, tool midi_stufen_kern). "
       "clips: the input notes (beat, laenge in beats, ton, vel), von_beats and bereich_beats = the exported range on the project beat axis (the notes are relative to von_beats; the port gets them as von and bis). faelle: stufe = the chain in the shape of the page model "
       "MidiStufe, projekt = tonart and harmonie of the project, kern_skala_maske = the pitch class mask the core was given, erwartet = the note events the core played: "
       "beat and length in beats from von_beats of the clip, note, velocity. One sample is 1/22500 beat (toleranz_samples).\",\n";
  j += "\"tempo\":{\"bpm\":128,\"samples_je_beat\":22500,\"start_sample\":90000},\n\"toleranz_samples\":1,\n";
  j += "\"clips\":{\n";
  for (size_t ci = 0; ci < cs.size(); ++ci) {
    const ClipDef& c = cs[ci];
    j += "  " + cdj::json_text(c.id) + ":{\"von_beats\":" + zahl(c.von) + ",\"bereich_beats\":" + zahl(c.bereich) + ",\"noten\":[";
    for (size_t i = 0; i < c.noten.size(); ++i)
      j += std::string(i ? "," : "") + "{\"beat\":" + zahl(c.noten[i].beat) + ",\"laenge\":" + zahl(c.noten[i].laenge) + ",\"ton\":" + std::to_string(c.noten[i].ton) +
           ",\"vel\":" + std::to_string(c.noten[i].vel) + "}";
    j += std::string("]}") + (ci + 1 < cs.size() ? "," : "") + "\n";
  }
  j += "},\n\"faelle\":[\n";
  const std::vector<Fall> fs = faelle();
  for (size_t fi = 0; fi < fs.size(); ++fi) {
    const Fall& f = fs[fi];
    std::vector<Ereignis> ev;
    int maske = 0;
    if (!spiele(f, *clip_nach_id.at(f.clip), ev, maske)) {
      std::fprintf(stderr, "case %s left a note hanging or sent an ON of a sounding pitch\n", f.id.c_str());
      return 3;
    }
    j += "{\"id\":" + cdj::json_text(f.id) + ",\"beschreibung\":" + cdj::json_text(f.beschreibung) + ",\"clip\":" + cdj::json_text(f.clip) + ",\n \"stufe\":" + stufe_json(f) +
         ",\n \"projekt\":" + projekt_json(f) + ",\n \"kern_skala_maske\":" + std::to_string(maske) + ",\n \"erwartet\":[";
    for (size_t i = 0; i < ev.size(); ++i)
      j += std::string(i ? "," : "") + "\n  {\"beat\":" + zahl(ev[i].beat) + ",\"note\":" + std::to_string(ev[i].note) + ",\"velocity\":" + std::to_string(ev[i].velocity) +
           ",\"length\":" + zahl(ev[i].laenge) + "}";
    j += std::string("\n ]}") + (fi + 1 < fs.size() ? "," : "") + "\n";
  }
  j += "]\n}\n";

  if (!gegen_pfad.empty()) {
    std::ifstream in(gegen_pfad, std::ios::binary);
    if (!in) {
      std::fprintf(stderr, "%s: cannot be read\n", gegen_pfad.c_str());
      return 1;
    }
    const std::string soll((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    if (soll != j) {
      std::istringstream a(soll), b(j);
      std::string za, zb;
      for (int n = 1;; ++n) {
        const bool ga = static_cast<bool>(std::getline(a, za)), gb = static_cast<bool>(std::getline(b, zb));
        if (!ga && !gb) break;
        if (!ga || !gb || za != zb) {
          std::fprintf(stderr, "%s differs from the tool's output at line %d:\n  file: %s\n  tool: %s\n", gegen_pfad.c_str(), n, ga ? za.c_str() : "(end)", gb ? zb.c_str() : "(end)");
          break;
        }
      }
      return 1;
    }
    std::printf("midi_stufen_kern: %s equals the tool's output (%zu cases)\n", gegen_pfad.c_str(), fs.size());
    return 0;
  }
  if (!aus_pfad.empty()) {
    std::ofstream out(aus_pfad, std::ios::binary);
    out << j;
    return out ? 0 : 1;
  }
  std::fputs(j.c_str(), stdout);
  return 0;
}

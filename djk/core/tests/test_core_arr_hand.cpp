// D1 K1 Slice 10: Hand-Zielart arr/start_stopp (INTERFACES §7.2, Spec D1 3.1, L4). Aus dem Mapping (MIDI am
// Versatz) und über /test/hand: erster Druck startet an der letzten Startposition nach der Start-Regel (ohne laufendes
// Deck sofort: Druck-Sample + Vorhalt 537 + 256), zweiter Druck stoppt am Sample des Drucks; /e/hand meldet jeden Druck;
// läuft ein Deck, setzt der Start auf den Takt (Quant 2); ohne Wiedergabe ohne Wirkung.
// Mutation: ARR_HAND_IMMER_SOFORT (Quant ohne Rücksicht auf das Deck) macht Fall 3 rot.
#include <unistd.h>

#include <cstdio>
#include <fstream>

#include "arr_run.h"

bool g_waechter = false;

using k35::N;
using cdj::ArrStatus;

int main() {
  k35::Arbeitsbestand ab("test_kern_arr_hand");
  const std::string mapping = "/dev/shm/test_kern_arr_hand_" + std::to_string(getpid()) + ".json";   // nicht im
  // Arbeitsbestand: carrier_rendition.py legt den neu an
  std::ofstream(mapping) << R"({"version":1,"geraet":"arrhand","quelle_port":"q","ziel_port":"z","eintraege":[
    {"nachricht":{"typ":"note","kanal":1,"nr":60},"ziel":"arr/start_stopp","art":"taste"}],"leds":[]})";
  const std::string spur = "{\"nr\":1,\"art\":\"audio\",\"clips\":[]}";
  {  // 1: Mapping: Druck bei 5 000 startet (sofort: 5 000 + 537 + 256), Druck bei 20 000 stoppt dort
    arr35::Lauf x(ab.pfad, "test_kern_arr_hand", mapping.c_str());
    x.lauf(2 * N);
    x.laden(1, spur);
    x.midi_bei(5000, 0x90, 60, 100);
    x.midi_bei(5100, 0x80, 60, 0);   // Loslassen: ohne Wirkung
    x.lauf(10000);
    PRUEF(x.kern->arrangement().status() == ArrStatus::spielt);
    PRUEF(x.kern->arrangement().zustand(x.kern->karte(), 10000).ursprung_sample == 5000 + 2 * N + N);
    x.midi_bei(20000, 0x90, 60, 100);
    x.lauf(21000);
    PRUEF(x.kern->arrangement().status() == ArrStatus::steht);
    const auto hand = x.alle(cdj::Ereignis::HAND, "arr/start_stopp");
    PRUEF(hand.size() == 2 && hand[0].sample == 5000 && hand[1].sample == 20000);
  }
  {  // 2: /test/hand arr/start_stopp wirkt gleich; ohne Wiedergabe ohne Wirkung
    arr35::Lauf x(ab.pfad, "test_kern_arr_hand");
    x.test_hand("arr/start_stopp", 1.0f, 3000);
    x.lauf(8000);
    PRUEF(x.kern->arrangement().status() == ArrStatus::steht);
    x.laden(1, spur);
    x.lauf(9000);
    x.test_hand("arr/start_stopp", 1.0f, 9300);
    x.lauf(12000);
    PRUEF(x.kern->arrangement().status() == ArrStatus::spielt);
    PRUEF(x.kern->arrangement().zustand(x.kern->karte(), 12000).ursprung_sample == 9300 + 2 * N + N);
  }
  {  // 3: ein Deck läuft: Start auf den Takt (Kern-Beat ≡ start_beat mod 4)
    k35::traeger(ab.pfad, "a2a0000000000e01", "--ohne-klick --traeger 0.1");
    arr35::Lauf x(ab.pfad, "test_kern_arr_hand", mapping.c_str());
    x.k35::Lauf::laden(1, "a2a0000000000e01");
    x.laden(1, spur);
    x.lauf(4 * N);
    x.k35::Lauf::start(1, 2.0);   // Deck 1 spielt ab Kern-Beat 2 (45 000)
    x.lauf(50000);
    PRUEF(x.kern->deck(1).laeuft());
    x.midi_bei(50500, 0x90, 60, 100);
    x.lauf(100000);
    const int64_t u = x.kern->arrangement().zustand(x.kern->karte(), 100000).ursprung_sample;
    PRUEF(u == 90000);   // nächster Takt nach 50 500 + 537 + 256 mit start_beat 0: Kern-Beat 4
  }
  {  // 4: a loop deck cell runs (no DJ deck): the start waits for the bar too
    arr35::Lauf x(ab.pfad, "test_kern_arr_hand", mapping.c_str());
    const std::string sha = x.ordner.audio('e', 4 * k35::SPB, 0.1f);
    const std::string zelle = "{\"index\":1,\"sha256\":\"" + sha + "\",\"datei\":\"" + x.ordner.pfad + "/audio/" + sha +
                              ".f32\",\"frames\":90000,\"beats\":4,\"art\":\"loop\",\"gain_db\":0,\"modus\":2}";
    x.laden2(1, "{\"nr\":1,\"art\":\"audio\",\"id\":\"s1\",\"zellen\":[" + zelle + "],\"clips\":[" + x.ordner.clip("c1", 0.0, 1.0, sha, 4 * k35::SPB) + "]}", "");
    x.lauf(4 * N);
    cdj::Befehl b = x.neu(cdj::Befehl::ARR_ZELLE_START, "andreas");
    std::snprintf(b.pfad, sizeof b.pfad, "s1");
    b.nr = 1;
    b.ab_beat = 2.0;
    x.sende(b);
    x.lauf(50000);
    PRUEF(x.kern->arrangement().launch_stimmen() == 1);   // positive control: the cell sounds
    x.midi_bei(50500, 0x90, 60, 100);
    x.lauf(100000);
    const int64_t u = x.kern->arrangement().zustand(x.kern->karte(), 100000).ursprung_sample;
    std::printf("4: running loop cell, origin %lld (bar: 90000)\n", static_cast<long long>(u));
    PRUEF(u == 90000);
  }
  {  // 5: a groove machine runs (no DJ deck, no cell voice): the start waits for the bar too
    arr35::Lauf x(ab.pfad, "test_kern_arr_hand", mapping.c_str());
    const std::string strom = "{\"pass_beats\":4,\"einlauf\":{\"n\":[[0,36,100,1],[0.5,36,0,0]]},\"schleife\":[{\"n\":[[0,36,100,1],[0.5,36,0,0]]}]}";
    std::string mz = "[" + strom;
    for (int c = 2; c <= 16; ++c) mz += ",null";
    mz += "]";
    x.ordner.wiedergabe2(1, "{\"nr\":1,\"art\":\"intern\",\"id\":\"m1\",\"geraet\":\"rb338\",\"parameter\":{},\"noten\":[],\"maschine\":1,\"mzellen\":" + mz + "}", "",
                         "cypherdj-arr/4");
    cdj::ArrLadeErgebnis le = cdj::lade_wiedergabe(x.ordner.pfad, 1, x.cache);
    PRUEF(le.snap != nullptr);
    if (!le.snap) std::printf("5: load failed: %s %s\n", le.grund.c_str(), le.meldung.c_str());
    cdj::Befehl lb = x.neu(cdj::Befehl::ARR_LADEN, "andreas");
    lb.zeiger = le.snap.release();
    lb.arr_nr = 1;
    x.sende(lb);
    x.lauf(4 * N);
    cdj::Befehl b = x.neu(cdj::Befehl::ARR_ZELLE_START, "andreas");
    std::snprintf(b.pfad, sizeof b.pfad, "m1");
    b.nr = 1;
    b.ab_beat = 2.0;
    x.sende(b);
    x.lauf(50000);
    PRUEF(!x.kern->arrangement().launch_ruhig() && x.kern->arrangement().launch_stimmen() == 0);   // positive control: the machine track runs
    x.midi_bei(50500, 0x90, 60, 100);
    x.lauf(100000);
    const int64_t u = x.kern->arrangement().zustand(x.kern->karte(), 100000).ursprung_sample;
    std::printf("5: running machine, origin %lld (bar: 90000)\n", static_cast<long long>(u));
    PRUEF(u == 90000);
  }
  std::remove(mapping.c_str());
  PRUEF_ENDE();
}

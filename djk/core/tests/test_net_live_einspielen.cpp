// Live capture K1 and K2 in the net thread (INTERFACES 4.7, 5.8): /k/live/klick ,hsidi and /k/live/pads ,hsii + n * iii, and the event /e/pad ,iiiiiihd.
//   (a) /k/live/klick: good commands become Befehl LIVE_KLICK (an, ab_beat, nr = takte), every known source; an outside 0..1, ab_beat negative or not finite, takte outside 0..16 and an unknown
//       source are refused as /q 6 ausserhalb_bereich with nothing in the ring
//   (b) /k/live/pads: 0, 1 and 16 triples become Befehl LIVE_PADS (deck = port, fassung = kanal, nr = triples, liste = the bytes); 17 triples, a ton twice, ton/spur/ton_ziel/port/kanal out of
//       range and an unknown source are refused ausserhalb_bereich; a tail that is not whole triples (or of other types) is the protocol error falsche_typen and queues nothing;
//       rack W3-C: spur 129..144 (a kit stream) takes a ton_ziel up to 255, spur 145 and a ton_ziel 128 on a track are refused
//   (c) Ereignis PAD goes out as /e/pad ,iiiiiihd
#include <cmath>
#include <cstdio>
#include <cstring>
#include <memory>
#include <string>
#include <vector>

#include "cypherdj/net.h"
#include "peer.h"
#include "check.h"

namespace v = cypherdj::osc;

int main() {
  auto bef = std::make_unique<cdj::Befehlsring>();
  auto ere = std::make_unique<cdj::Ereignisring>();
  cdj::Befehl b;
  {
    cdj::Netz netz(0, false, bef.get(), ere.get());
    Gegenstelle g;
    {
      cdj::osc::Schreiber s(v::k_hallo);
      s.s("x").i(g.port).i(1);
      netz.paket(s.daten(), s.groesse());
      PRUEF(g.warte("/k/willkommen", 200));
    }
    auto abgelehnt = [&](int64_t id, const char* grund) {
      return g.warte("/q", 200) && g.m.werte[0].h == id && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), grund) && !bef->hole(b);
    };
    int64_t id = 1000;
    {  // (a)
      auto klick = [&](int64_t i, const char* quelle, int32_t an, double ab, int32_t takte) {
        cdj::osc::Schreiber s(v::k_live_klick);
        s.h(i).s(quelle).i(an).d(ab).i(takte);
        netz.paket(s.daten(), s.groesse());
      };
      klick(++id, "andreas", 1, 12.5, 0);
      PRUEF(bef->hole(b) && b.art == cdj::Befehl::LIVE_KLICK && b.id == id && b.an == 1 && b.ab_beat == 12.5 && b.nr == 0 && !std::strcmp(b.quelle, "andreas"));
      klick(++id, "leitstand", 0, 0.0, 16);
      PRUEF(bef->hole(b) && b.art == cdj::Befehl::LIVE_KLICK && b.an == 0 && b.ab_beat == 0.0 && b.nr == 16 && !std::strcmp(b.quelle, "leitstand"));
      klick(++id, "cypher", 1, 8.0, 2);   // cypher passes the net thread (Stop Cypher is checked in the kern)
      PRUEF(bef->hole(b) && b.art == cdj::Befehl::LIVE_KLICK && !std::strcmp(b.quelle, "cypher") && b.nr == 2);
      klick(++id, "andreas", 2, 1.0, 0);
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      klick(++id, "andreas", -1, 1.0, 0);
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      klick(++id, "andreas", 1, -0.5, 0);
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      klick(++id, "andreas", 1, std::nan(""), 0);
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      klick(++id, "andreas", 1, INFINITY, 0);
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      klick(++id, "andreas", 1, 1.0, 17);
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      klick(++id, "andreas", 1, 1.0, -1);
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      klick(++id, "gibtsnicht", 1, 1.0, 0);
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      PRUEF(!bef->hole(b));
    }
    {  // (b)
      // the tail is built by hand: Schreiber wants its type string up front
      auto pads = [&](int64_t i, const char* quelle, int32_t port, int32_t kanal, const std::vector<int32_t>& dreier, const char* typen_schwanz = nullptr) {
        std::string typen = "hsii";
        typen += typen_schwanz ? typen_schwanz : std::string(dreier.size(), 'i');
        cdj::osc::Schreiber s("/k/live/pads", typen.c_str());
        s.h(i).s(quelle).i(port).i(kanal);
        for (int32_t x : dreier) s.i(x);
        netz.paket(s.daten(), s.groesse());
      };
      pads(++id, "andreas", 3, 10, {});
      PRUEF(bef->hole(b) && b.art == cdj::Befehl::LIVE_PADS && b.id == id && b.deck == 3 && b.fassung == 10 && b.nr == 0 && !std::strcmp(b.quelle, "andreas"));
      pads(++id, "andreas", 1, 1, {36, 5, 60});
      PRUEF(bef->hole(b) && b.art == cdj::Befehl::LIVE_PADS && b.deck == 1 && b.fassung == 1 && b.nr == 1 && b.liste[0] == 36 && b.liste[1] == 5 && b.liste[2] == 60);
      std::vector<int32_t> sechzehn;
      for (int i = 0; i < 16; ++i) { sechzehn.push_back(36 + i); sechzehn.push_back(1 + 7 * i); sechzehn.push_back(127 - i); }
      pads(++id, "cypher", 8, 16, sechzehn);
      PRUEF(bef->hole(b) && b.art == cdj::Befehl::LIVE_PADS && b.deck == 8 && b.fassung == 16 && b.nr == 16 && !std::strcmp(b.quelle, "cypher"));
      for (int i = 0; i < 16 && b.nr == 16; ++i)
        PRUEF(static_cast<unsigned char>(b.liste[3 * i]) == 36 + i && static_cast<unsigned char>(b.liste[3 * i + 1]) == 1 + 7 * i && static_cast<unsigned char>(b.liste[3 * i + 2]) == 127 - i);
      pads(++id, "andreas", 9, 1, {});   // port 9
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      pads(++id, "andreas", 0, 1, {});
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      pads(++id, "andreas", 1, 17, {});
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      pads(++id, "andreas", 1, 0, {});
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      pads(++id, "andreas", 1, 1, {128, 1, 1});   // ton 128
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      pads(++id, "andreas", 1, 1, {-1, 1, 1});
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      pads(++id, "andreas", 1, 1, {36, 0, 60});   // spur 0
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      pads(++id, "andreas", 1, 1, {36, 145, 60});   // spur 145: past the stream targets 129..144 (stream 1..16)
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      pads(++id, "andreas", 1, 1, {36, 1, 128});   // ton_ziel 128 on a track
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      pads(++id, "andreas", 1, 1, {36, 129, 256});   // a note past 255, also for a stream target
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      // rack W3-C: spur 129..144 is the kit stream 1..16, its ton_ziel is a pad note 0..255 (the extra kit lies from 128 on)
      pads(++id, "andreas", 1, 1, {36, 129, 200, 37, 144, 255, 38, 1, 127});
      PRUEF(bef->hole(b) && b.art == cdj::Befehl::LIVE_PADS && b.nr == 3 && static_cast<unsigned char>(b.liste[1]) == 129 && static_cast<unsigned char>(b.liste[2]) == 200
            && static_cast<unsigned char>(b.liste[4]) == 144 && static_cast<unsigned char>(b.liste[5]) == 255);
      pads(++id, "andreas", 1, 1, {36, 1, 60, 36, 2, 61});   // the same ton twice
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      std::vector<int32_t> siebzehn = sechzehn;
      siebzehn.push_back(60); siebzehn.push_back(1); siebzehn.push_back(60);
      pads(++id, "andreas", 1, 1, siebzehn);   // 17 triples
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      pads(++id, "gibtsnicht", 1, 1, {});
      PRUEF(abgelehnt(id, "ausserhalb_bereich"));
      PRUEF(!bef->hole(b));
      // not whole triples, or other types in the tail: a protocol error, nothing queued
      pads(++id, "andreas", 1, 1, {36, 1}, "ii");
      PRUEF(g.warte("/e/protokollfehler", 300) && !std::strcmp(g.s(0), "/k/live/pads") && !std::strcmp(g.s(1), "falsche_typen") && !bef->hole(b));
      pads(++id, "andreas", 1, 1, {36, 1, 60, 5}, "iiii");
      PRUEF(g.warte("/e/protokollfehler", 300) && !std::strcmp(g.s(1), "falsche_typen") && !bef->hole(b));
      {
        cdj::osc::Schreiber s("/k/live/pads", "hsiiiif");
        s.h(++id).s("andreas").i(1).i(1).i(36).i(1).f(60.0f);
        netz.paket(s.daten(), s.groesse());
        PRUEF(g.warte("/e/protokollfehler", 300) && !std::strcmp(g.s(1), "falsche_typen") && !bef->hole(b));
      }
    }
    {  // (c) Ereignis PAD goes out as /e/pad ,iiiiiihd (quelle, kanal, ton, vel, spur, ton_ziel, sample, beat)
      cdj::Ereignis e{};
      e.art = cdj::Ereignis::PAD;
      e.deck = 2;
      e.fassung = 10;
      e.teil = 38;
      e.status = 101;
      e.alt = 7;
      e.neu = 36;
      e.sample = 4'567'890;
      e.beat = 15.75;
      PRUEF(ere->schiebe(e));
      netz.ereignisse_senden();
      PRUEF(g.warte("/e/pad", 300) && !std::strcmp(g.m.typen, "iiiiiihd") && g.m.werte[0].i == 2 && g.m.werte[1].i == 10 && g.m.werte[2].i == 38 && g.m.werte[3].i == 101 &&
            g.m.werte[4].i == 7 && g.m.werte[5].i == 36 && g.m.werte[6].h == 4'567'890 && g.m.werte[7].d == 15.75);
    }
  }
  PRUEF_ENDE();
}

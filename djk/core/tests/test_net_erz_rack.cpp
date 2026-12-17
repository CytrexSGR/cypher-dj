// Strudel machine (drum rack), plan 2026-12-16 W2-C: the net side of the kit sound path (INTERFACES 4.8).
//   1  the tail codes 80..106 arrive in ErzEv::kp, clamped to the limits of kit_param.h, with a bit in `gesetzt` for every key that was carried; code 107 sets
//      `variante`; a switch (loop) is 0 or 1, the filter type (ftype) is 0..2; a repeated code: the last one wins; an event without a tail has gesetzt 0
//   2  NaN on any of the codes 80..107 is a format error (/e/protokollfehler "protokoll", nothing in the ring); +-Inf clamps to the limit; unknown codes stay skipped
//   3  /erz/pad ,iif: a valid hit becomes the command ERZ_PAD (nr = strom, politik = note, wert = velocity) without a receipt; strom, note and velocity out of
//      range, and NaN, are a protocol error and queue nothing; inside a bundle it is no member and is refused
#include <arpa/inet.h>

#include <cmath>
#include <cstring>
#include <string>
#include <vector>

#include "cypherdj/generator.h"
#include "cypherdj/kit_param_ev.h"
#include "cypherdj/net.h"
#include "peer.h"
#include "check.h"

namespace v = cypherdj::osc;

static std::vector<char> bundle(std::initializer_list<const cdj::osc::Schreiber*> msgs) {
  std::vector<char> b(16, 0);
  std::memcpy(b.data(), "#bundle", 8);
  b[15] = 1;
  for (const auto* m : msgs) {
    const uint32_t n = htonl((uint32_t)m->groesse());
    const char* p = reinterpret_cast<const char*>(&n);
    b.insert(b.end(), p, p + 4);
    b.insert(b.end(), m->daten(), m->daten() + m->groesse());
  }
  return b;
}

int main() {
  auto* bef = new cdj::Befehlsring();
  auto* ere = new cdj::Ereignisring();
  cdj::Befehl b;
  {
    cdj::Netz netz(0, false, bef, ere);
    Gegenstelle g;
    {
      cdj::osc::Schreiber s(v::k_hallo);
      s.s("x").i(g.port).i(1);
      netz.paket(s.daten(), s.groesse());
      PRUEF(g.warte("/k/willkommen", 200));
    }
    cdj::osc::Schreiber f(v::erz_fenster);
    f.i(1).i(9).i(66).i(0).d(4.0).d(12.0).h(0);
    // one event with the given (code, value) pairs; true when the ring holds a window afterwards (then b is the command)
    const auto sende = [&](std::initializer_list<std::pair<int, float>> paare) {
      std::string typen = "iiiiddf";
      for (size_t i = 0; i < paare.size(); ++i) typen += "if";
      cdj::osc::Schreiber c("/erz/ev", typen.c_str());
      c.i(1).i(3).i(20).i(0).d(8.0).d(0.25).f(0.8f);
      for (const auto& pr : paare) c.i(pr.first).f(pr.second);
      const auto paket = bundle({&f, &c});
      netz.paket(paket.data(), paket.size());
      b = cdj::Befehl{};
      return bef->hole(b) && b.art == cdj::Befehl::ERZ_FENSTER && b.zeiger;
    };
    const float inf = std::numeric_limits<float>::infinity();
    // 1. the codes land in kp, clamped; the untouched keys keep their bit clear
    {
      PRUEF(sende({{80, 0.25f}, {81, 500.0f}, {101, 2.0f}, {103, 7.0f}, {92, 1.4f}, {106, 0.1f}, {107, 1.0f}}));
      const auto* fe = static_cast<const cdj::ErzFenster*>(b.zeiger);
      if (fe && fe->n == 1) {
        const cdj::ErzEv& e = fe->ev[0];
        const uint32_t soll = (1u << cdj::KP_PAN) | (1u << cdj::KP_CUTOFF) | (1u << cdj::KP_GAIN) | (1u << cdj::KP_LOOP) | (1u << cdj::KP_FTYPE) | (1u << cdj::KP_NUDGE);
        PRUEF(e.kp.gesetzt == soll);
        PRUEF(e.kp.pan == 0.25f && e.kp.cutoff == 500.0f && e.kp.gain == 2.0f && e.kp.nudge == 0.1f);
        PRUEF(e.kp.loop);                 // a switch: any non-zero is 1
        PRUEF(e.kp.ftype == 1);           // 1.4 -> 1
        PRUEF(e.variante);
        PRUEF(e.velocity == 0.8f);        // the base fields are as before
      } else {
        PRUEF(false);
      }
      delete fe;
    }
    {  // clamping: out of range goes to the limit, +-Inf too; ftype 2.6 and -3 stay inside 0..2
      PRUEF(sende({{80, 3.0f}, {81, 1.0f}, {101, 9.0f}, {106, -inf}, {92, 2.6f}, {95, inf}, {103, 0.0f}}));
      const auto* fe = static_cast<const cdj::ErzFenster*>(b.zeiger);
      if (fe && fe->n == 1) {
        const cdj::ErzEv& e = fe->ev[0];
        PRUEF(e.kp.pan == 1.0f && e.kp.cutoff == 20.0f && e.kp.gain == 4.0f && e.kp.nudge == -0.5f && e.kp.ftype == 2 && e.kp.crush == 16.0f);
        PRUEF(!e.kp.loop && (e.kp.gesetzt & (1u << cdj::KP_LOOP)));   // a 0 is a value: the loop is switched off explicitly
        PRUEF(!e.variante);
      } else {
        PRUEF(false);
      }
      delete fe;
    }
    {  // a repeated code: the last one wins; an event without a tail carries nothing; an unknown code (108..111, 15) is skipped with its value
      PRUEF(sende({{80, 0.2f}, {80, 0.7f}, {108, 5.0f}, {111, 5.0f}, {15, 1.0f}}));
      const auto* fe = static_cast<const cdj::ErzFenster*>(b.zeiger);
      if (fe && fe->n == 1) PRUEF(fe->ev[0].kp.gesetzt == (1u << cdj::KP_PAN) && fe->ev[0].kp.pan == 0.7f);
      else PRUEF(false);
      delete fe;
      PRUEF(sende({}));
      fe = static_cast<const cdj::ErzFenster*>(b.zeiger);
      if (fe && fe->n == 1) PRUEF(fe->ev[0].kp.gesetzt == 0 && !fe->ev[0].variante && !fe->ev[0].pad);
      else PRUEF(false);
      delete fe;
    }
    // 2. NaN on any of 80..107 is a format error
    for (int code = 80; code <= 107; ++code) {
      PRUEF(!sende({{code, std::nanf("")}}));
      PRUEF(g.warte("/e/protokollfehler", 200) && !std::strcmp(g.s(1), "protokoll"));
    }
    b = cdj::Befehl{};
    PRUEF(!bef->hole(b));
    // 3. /erz/pad
    const auto pad = [&](int strom, int note, float vel) {
      cdj::osc::Schreiber p(v::erz_pad);
      p.i(strom).i(note).f(vel);
      netz.paket(p.daten(), p.groesse());
    };
    pad(3, 37, 0.5f);
    b = cdj::Befehl{};
    PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_PAD && b.nr == 3 && b.politik == 37 && b.wert == 0.5f);
    PRUEF(!bef->hole(b));
    pad(1, 255, 0.0f);   // the limits
    PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_PAD && b.nr == 1 && b.politik == 255 && b.wert == 0.0f);
    pad(16, 0, 1.0f);
    PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_PAD && b.nr == 16 && b.politik == 0 && b.wert == 1.0f);
    const struct { int strom, note; float vel; } schlecht[] = {
        {0, 0, 0.5f}, {17, 0, 0.5f}, {1, -1, 0.5f}, {1, 256, 0.5f}, {1, 0, -0.1f}, {1, 0, 1.1f}, {1, 0, std::nanf("")}, {1, 0, inf}};
    for (const auto& x : schlecht) {
      pad(x.strom, x.note, x.vel);
      PRUEF(g.warte("/e/protokollfehler", 200) && !std::strcmp(g.s(0), "/erz/pad") && !std::strcmp(g.s(1), "protokoll"));
      b = cdj::Befehl{};
      PRUEF(!bef->hole(b));
    }
    {  // /erz/pad is no bundle member: inside a bundle it is a protocol error and queues nothing
      cdj::osc::Schreiber p(v::erz_pad);
      p.i(2).i(4).f(0.25f);
      const auto paket = bundle({&p});
      netz.paket(paket.data(), paket.size());
      PRUEF(g.warte("/e/protokollfehler", 200));
      b = cdj::Befehl{};
      PRUEF(!bef->hole(b));
    }
  }
  delete bef;
  delete ere;
  PRUEF_ENDE();
}

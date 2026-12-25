// Scheibe 25: der Mixer als Zuweisungstabelle (mixer.h). Offline, ohne Kern und ohne Stellwerk-Zyklus.
//  1. Tabelle: jeder Regler des Stellwerks hat eine Zuweisung; die Vorgaben aus §1.5 stimmen zwischen Stellwerk
//     (Scheibe 11) und Kanalzug-Bibliothek (Scheibe 04) überein.
//  2. Negativ-Kontrolle: alle Regler auf Vorgabe, Rauschen in allen 8 Eingängen → Master und Cue exakt 0.
//  3. Weg: deck/2 mit Fader 0 dB ist bitgleich zu einem allein gerechneten Kanalzug; pad/1 über bus/1 bitgleich zu
//     zwei Kanalzügen hintereinander; Crossfader Mixxx additiv (A bei +0,5 halb, bei +1 still; B bei +1 voll).
//  4. Zielwechsel: 10-ms-Blende (480 Samples, S-Kurve) statt Sprung.
//  5. master/pegel, PFL vor dem Fader (Vorhören hinter geschlossenem Fader), cue/mix, cue/split, cue/pegel.
#include <cmath>
#include <cstdint>
#include <cstring>
#include <memory>
#include <vector>

#include "cypherdj/arr_playback.h"
#include "cypherdj/mixer.h"
#include "cypherdj/signalbox/insert_zahlen.h"
#include "check.h"

static constexpr int RET_MIT_GRAPH = 2;   // fx/3 and fx/4 carry graph knobs like a place strip

namespace sw = cypherdj::stellwerk;
namespace iz = cypherdj::insert_zahlen;
namespace dsp = cypherdj::dsp;

static float rauschen(uint32_t& z) {  // deterministisch, −0,5 .. 0,5
  z = z * 1664525u + 1013904223u;
  return static_cast<float>(z >> 8) / 16777216.0f - 0.5f;
}

struct Pruefling {
  sw::ReglerTabelle tab;
  std::unique_ptr<cdj::Mixer> m;
  float ml[256], mr[256], cl[256], cr[256];
  Pruefling() : m(std::make_unique<cdj::Mixer>(tab)) {}
  int r(const char* pfad) const { return tab.suche(pfad); }
  void setze(const char* pfad, float w) { m->setze_sofort(r(pfad), w); }
  void block(int k, const float* x) {  // Eingang von Kanal k (links = rechts), ein Block
    std::memcpy(m->eingang_l(k), x, sizeof(float) * 256);
    std::memcpy(m->eingang_r(k), x, sizeof(float) * 256);
    m->verarbeite(256, ml, mr, cl, cr);
  }
};

int main() {
  // 1. Tabelle
  {
    constexpr int STREIFEN = cdj::PULT_PLACES + cdj::PULT_BUSSE;
    Pruefling p;
    int n[32] = {};   // MixRolle has 19 values; [16] was read out of bounds (found by UBSan with -fno-sanitize-recover)
    for (int r = 0; r < p.tab.anzahl(); ++r) ++n[static_cast<int>(p.m->zuweisung(r).rolle)];
    std::printf("Regler %d: ohne %d, spaeter %d, kanalzug %d, ziel %d, xseite %d, pfl %d, global %d\n", p.tab.anzahl(),
                n[0], n[1], n[2], n[3], n[4], n[5], n[6] + n[7] + n[8] + n[9] + n[10]);
    PRUEF(n[static_cast<int>(cdj::MixRolle::kanalzug)] == STREIFEN * dsp::kAnzahlRegler);   // K9: every place and bus strip x 13 knobs
    PRUEF(n[static_cast<int>(cdj::MixRolle::ziel)] == cdj::PULT_PLACES);              // the containers have one, the buses do not
    PRUEF(n[static_cast<int>(cdj::MixRolle::xseite)] == STREIFEN && n[static_cast<int>(cdj::MixRolle::pfl)] == STREIFEN);
    PRUEF(n[static_cast<int>(cdj::MixRolle::ohne)] == 4);                            // deck/<n>/transport
    for (int g = static_cast<int>(cdj::MixRolle::xfader); g <= static_cast<int>(cdj::MixRolle::cue_split); ++g)
      PRUEF(n[g] == 1);
    PRUEF(n[static_cast<int>(cdj::MixRolle::duck_tiefe)] == 1 && n[static_cast<int>(cdj::MixRolle::duck_release)] == 1);
    PRUEF(n[static_cast<int>(cdj::MixRolle::master_kleber)] == 1);
    // stem/* (31), fx/notenwert, fx/rueckkopplung (47); keylock (Kern, Keylock 3); D1 K1: spur/<n>/* (4 je Spur-Slot, Modul Arrangement);
    // 1.10 Slice 1: grp/<n>/* (4 je Gruppen-Slot) und pm/fader, ebenfalls Modul Arrangement (der Mischer kennt die Rollen nicht, I8)
    // S5r: dazu 12 Graph-Kanäle x 8 `bk/<n>` (der Mischer ignoriert sie, die Werte trägt der Kern an die Graph-Handles)
    // 1.10 Slice 3: dazu 204 Send-, Return- und Hall-Regler (spur|grp/<n>/send/<r>, ret/<r>/*), ebenfalls Modul Arrangement
    // S14: fx/3, fx/4 x 8 bk/<n>, global, the Mixer ignores them (the kern ctor carries the values to the send graphs)
    // 1.10 slice 4a T1: plus the 120 ins/komp/<n>/* rows, global, owned by the Arrangement module (the Mixer ignores them)
    // strand 5 slice 3: trans 6 rows x 32, bild 7 rows x 16 (saett 32 through the constant)
    // strand 1 slices 4 and 5: lim 3 rows x 8, host 1 row x 8, gate 8 rows x 16, mb 24 rows x 8 (34 since strand 13 slice 4: u1..u3 x 3, sc), written from the constants
    // strand 1 slices 1, 3 and 3b: the komp and eq rows follow the pool sizes (10 per compressor, 12 since strand 13 slice 1 (glue, auto), 59 per EQ, 85 since strand 5 slice 2; saett 6 rows since strand 5 slice 1, 7 since strand 13 slice 2; 160 + 160 since slice 3b), so they are written from the constants
    // slice 6.1: + 24 rows for tracks 33..128 (the in-place blocks count
    // SPUR_REGLER_SPUREN_ALT tracks, slice 6.3)
    // effect chains: <slot>/on and <slot>/mix of every chain slot and one <strip>/order per chain strip; the bk rows of slots 2.. are the kern's
    PRUEF(n[static_cast<int>(cdj::MixRolle::chain_on)] == cdj::CHAIN_STRIPS * cdj::CHAIN_SLOTS && n[static_cast<int>(cdj::MixRolle::chain_mix)] == cdj::CHAIN_STRIPS * cdj::CHAIN_SLOTS);
    PRUEF(n[static_cast<int>(cdj::MixRolle::chain_order)] == cdj::CHAIN_STRIPS);
    PRUEF(n[static_cast<int>(cdj::MixRolle::spaeter)] == cdj::CHAIN_STRIPS * (cdj::CHAIN_SLOTS - 1) * sw::BK_REGLER_N +
          16 + 4 + 1 + 4 * sw::SPUR_REGLER_SPUREN_ALT + 4 * sw::GRP_REGLER_GRUPPEN_ALLE + 1 + cdj::PULT_PLACES * 8 +   // bk/1..8 of every place strip
          204 + 4 * sw::GRP_REGLER_GRUPPEN_NEU + 2 * 8 + iz::ZEILEN_GESAMT +   // every insert row, from insert_module.json
           (cdj::PULT_PLACES + RET_MIT_GRAPH) * 56 + sw::GRP_REGLER_GRUPPEN_ALLE +
          sw::BK_REGLER_N + sw::SPUR_BK_SLOTS * sw::SPUR_BK_KNOEPFE + sw::SPUR_FILTER_N + 3 * sw::SPUR_EQ_N +
          sw::STROM_BK_STROEME * sw::BK_REGLER_N + 5 * sw::SPUR_REGLER_SPUREN_ALT + 3 * sw::SPUR_REGLER_SPUREN_ALT +
          (sw::RET_REGLER_RETURNS - sw::RET_REGLER_RETURNS_ALT) * (sw::SPUR_REGLER_SPUREN_ALT + sw::GRP_REGLER_GRUPPEN_ALLE + 11) +
          (sw::SPUR_REGLER_SPUREN - sw::SPUR_REGLER_SPUREN_ALT) * 24 +
          sw::REGLER_PLUG_HOSTS * sw::REGLER_PLUG_KNOEPFE +   // strand 2 slice 2: plug/<h>/k<m>, global, no consumer in the core
          sw::REGLER_PLUGI_HOSTS * sw::REGLER_PLUG_KNOEPFE +   // ADR 052: plugi/<s>/k<m> (the same role, so the same class)
          sw::MASCHINE_PLAETZE +   // groove machines K4: maschine/<platz>/fill (spur/17..32/bk/* of K5 are inside SPUR_BK_SLOTS above)
          1 +   // link and clock task 6: the clock switch (Rolle::clock falls into spaeter)
          sw::SPUR_REGLER_SPUREN);   // colour type per track: spur/<n>/color/art (Rolle::color_art_spur falls into spaeter; the 8 strip rows have their own role color_art_kanal)
    // + container core K6/K7 rows (ret/5..8, spur pfl/trim/kill);   // loop deck channel strip KZ1: + 96 spur/<n>/eq/<band> rows   // production plan task 8: + the 256 spur/<slot>/bk/<k> rows (role spur_bk, class spaeter); live modules task 6: + the 16 grp/<n>/cue rows (role class spaeter);   // arr-bk: + 8 bk instances x 9 rows; arr-fx: pools 8 eq, 4 saett, 2 lim and 8 utilities x 5 rows; master limiter: + 3 ins/lim rows (role class spaeter); 1.10 slice 4b: + 59 eq and 4 saett insert rows (eq pool 2 since 2026-11-06: 2 x 59); slice 4c T15: + 48 rack macro rows rack/<k>/m<n>   // loop lane strip K1: + 96 spur/<n>/fx/1..3 rows
    PRUEF(n[static_cast<int>(cdj::MixRolle::fx_rueckweg)] == 4);                     // fx/1..4/rueckweg (K2 Slice 2)
    int abweichend = 0;
    for (int r = 0; r < p.tab.anzahl(); ++r) {
      const cdj::MixZuweisung& z = p.m->zuweisung(r);
      if (z.rolle != cdj::MixRolle::kanalzug || z.kanal == cdj::Mixer::PRODUKTION_ZUG) continue;   // K3: the hidden production strip ignores the table
      const float w = p.m->kanalzug(z.kanal).wert(z.regler);
      // The fader of the loop player is the one row whose default comes from the kind of its place (pult.json: open, 0 dB), not from the strip.
      const bool offen = std::strcmp(p.tab.def(r).pfad, "loops/1/fader") == 0;
      if (offen) PRUEF(p.tab.def(r).vorgabe == 0.0f);
      if (w != p.tab.def(r).vorgabe || (!offen && dsp::info(z.regler).vorgabe != p.tab.def(r).vorgabe)) {
        std::printf("Vorgabe weicht ab: %s Stellwerk %g, dsp %g\n", p.tab.def(r).pfad, p.tab.def(r).vorgabe,
                    dsp::info(z.regler).vorgabe);
        ++abweichend;
      }
    }
    PRUEF(abweichend == 0);
    PRUEF(cdj::Mixer::kanal_index("deck/2") == 1 && cdj::Mixer::kanal_index("bus/1") == cdj::PULT_PLACES);
    PRUEF(cdj::Mixer::kanal_index("master") == -1 && cdj::Mixer::kanal_index("deck/5") == -1);
    PRUEF(p.m->zuweisung(p.r("deck/2/eq/tief")).rolle == cdj::MixRolle::kanalzug &&
          p.m->zuweisung(p.r("deck/2/eq/tief")).kanal == 1 &&
          p.m->zuweisung(p.r("deck/2/eq/tief")).regler == dsp::Regler::eq_tief);
  }
  float x[256];
  uint32_t z = 12345;
  for (float& v : x) v = rauschen(z);

  // 2. Negativ-Kontrolle: Vorgaben (alle Fader −200, PFL aus, cue/mix −1) → Master und Cue exakt 0
  const int loops_zug = cdj::Mixer::kanal_index("loops/1");
  PRUEF(loops_zug >= 0);
  {
    Pruefling p;
    for (int b = 0; b < 4; ++b) {
      // Der Produktionszug (versteckt, fest neutral, 0 dB) ist keine Vorgabe-Stille: er bleibt unbeschickt. The strip of the loop player is open by
      // default (0 dB, contract pult.json): it is not fed here either, the next block shows that it is the one strip that sounds without a move.
      for (int k = 0; k < cdj::MIX_KANAELE; ++k) {
        if (k == cdj::Mixer::PRODUKTION_ZUG || k == loops_zug) continue;
        std::memcpy(p.m->eingang_l(k), x, sizeof x);
        std::memcpy(p.m->eingang_r(k), x, sizeof x);
      }
      p.m->verarbeite(256, p.ml, p.mr, p.cl, p.cr);
      for (int i = 0; i < 256; ++i) PRUEF(p.ml[i] == 0.0f && p.mr[i] == 0.0f && p.cl[i] == 0.0f && p.cr[i] == 0.0f);
    }
  }
  {
    Pruefling p;
    double e = 0.0;
    for (int b = 0; b < 4; ++b) {
      std::memcpy(p.m->eingang_l(loops_zug), x, sizeof x);
      std::memcpy(p.m->eingang_r(loops_zug), x, sizeof x);
      p.m->verarbeite(256, p.ml, p.mr, p.cl, p.cr);
      for (int i = 0; i < 256; ++i) { e += p.ml[i] * p.ml[i]; PRUEF(p.cl[i] == 0.0f && p.cr[i] == 0.0f); }
    }
    PRUEF(e > 1.0);
  }

  // 3. Weg: deck/2 direkt, pad/1 über bus/1, Crossfader
  {
    Pruefling p;
    auto ref = std::make_unique<dsp::Kanalzug>();
    auto ref_bus = std::make_unique<dsp::Kanalzug>();
    ref->zuruecksetzen();
    ref_bus->zuruecksetzen();
    ref->setze_sofort(dsp::Regler::fader, 0.0f);
    ref_bus->setze_sofort(dsp::Regler::fader, 0.0f);
    p.setze("deck/2/fader", 0.0f);
    float rl[256], rr[256], bl[256], br[256];
    dsp::KanalzugAusgang ra, ba;
    ra.haupt_l = rl;
    ra.haupt_r = rr;
    ba.haupt_l = bl;
    ba.haupt_r = br;
    bool gleich = true;
    for (int b = 0; b < 8; ++b) {
      p.block(1, x);
      ref->verarbeite(x, x, 256, ra);
      for (int i = 0; i < 256; ++i) gleich = gleich && p.ml[i] == rl[i] && p.mr[i] == rr[i];
    }
    PRUEF(gleich);
    // deck/2 aus, pad/1 auf bus/1 (Fader 0), bus/1 Fader 0
    p.setze("deck/2/fader", -200.0f);
    p.setze("pad/1/fader", 0.0f);
    p.setze("pad/1/ziel", 1.0f);
    p.setze("bus/1/fader", 0.0f);
    PRUEF(p.m->ziel_ist(2) == 1);
    ref->zuruecksetzen();
    ref->setze_sofort(dsp::Regler::fader, 0.0f);
    for (int k = 0; k < 2; ++k) p.block(1, x);  // deck/2 klingt aus (Fader −200: exakt 0)
    gleich = true;
    for (int b = 0; b < 8; ++b) {
      p.block(2, x);
      ref->verarbeite(x, x, 256, ra);
      ref_bus->verarbeite(rl, rr, 256, ba);
      for (int i = 0; i < 256; ++i) gleich = gleich && p.ml[i] == bl[i] && p.mr[i] == br[i];
    }
    PRUEF(gleich);
    // Crossfader an pad/1 wirkt nicht (Ziel Bus), an bus/1 schon: Seite A, +0,5 → halb, +1 → still
    p.setze("bus/1/xseite", 0.0f);
    p.setze("xfader", 0.5f);
    gleich = true;
    for (int b = 0; b < 4; ++b) {
      p.block(2, x);
      ref->verarbeite(x, x, 256, ra);
      ref_bus->verarbeite(rl, rr, 256, ba);
      for (int i = 0; i < 256; ++i) gleich = gleich && p.ml[i] == bl[i] * 0.5f;
    }
    PRUEF(gleich);
    p.setze("xfader", 1.0f);
    p.block(2, x);
    ref->verarbeite(x, x, 256, ra);
    ref_bus->verarbeite(rl, rr, 256, ba);
    for (int i = 0; i < 256; ++i) PRUEF(p.ml[i] == 0.0f);
    p.setze("bus/1/xseite", 2.0f);  // Seite B bei +1: voll
    p.block(2, x);
    ref->verarbeite(x, x, 256, ra);
    ref_bus->verarbeite(rl, rr, 256, ba);
    for (int i = 0; i < 256; ++i) PRUEF(p.ml[i] == bl[i]);
    PRUEF(cdj::seitengewicht(0, -0.3f) == 1.0f && cdj::seitengewicht(2, -0.25f) == 0.75f &&
          cdj::seitengewicht(1, 1.0f) == 1.0f);
  }

  // 4. Zielwechsel mit Blende: Gleichspannung 1,0 in deck/1 (Fader 0), eingeschwungen; bus/1 Fader −200.
  //    Bei Sample 10 wechselt deck/1/ziel von 0 auf 1: der Master fällt über 480 Samples in S-Form auf 0.
  {
    Pruefling p;
    float eins[256];
    for (float& v : eins) v = 1.0f;
    p.setze("deck/1/fader", 0.0f);
    for (int b = 0; b < 400; ++b) p.block(0, eins);  // LR8 schwingt ein (Gruppenlaufzeit einige ms)
    const float voll = p.ml[255];
    PRUEF_NAH(voll, 1.0, 1e-3);
    float zv[256];
    for (int i = 0; i < 256; ++i) zv[i] = i < 10 ? 0.0f : 1.0f;
    float m[512];
    p.m->verlauf(p.r("deck/1/ziel"), zv);
    p.block(0, eins);
    std::memcpy(m, p.ml, sizeof p.ml);
    p.block(0, eins);
    std::memcpy(m + 256, p.ml, sizeof p.ml);
    PRUEF_NAH(m[9], voll, 1e-6);
    PRUEF_NAH(m[10], voll, 1e-6);                      // erstes Sample der Blende: noch voll
    PRUEF_NAH(m[10 + 240], 0.5 * voll, 2e-3);          // Mitte der S-Kurve
    PRUEF_NAH(m[10 + 120], (1.0 - 0.15625) * voll, 2e-3);  // u = 0,25: 3u² − 2u³ = 0,15625
    bool monoton = true;
    for (int i = 11; i < 512; ++i) monoton = monoton && m[i] <= m[i - 1] + 1e-6f;
    PRUEF(monoton);
    PRUEF(m[10 + 479] > 0.0f && m[10 + 480] == 0.0f);  // nach genau 480 Samples ganz auf bus/1 (stumm)
    PRUEF(p.m->ziel_ist(0) == 1);
  }

  // 4b. audit U35: a second retarget while the first blend is still open must not step. deck/1/ziel 0 -> 1 at sample 10, then 1 -> 2 at sample 250 of the
  //     same block (the blend of the first runs until sample 490, in the next block). The master share fades out as one S-curve (no step bigger than its steepest
  //     slope, 1.5 / 480 per sample), the second blend starts when the first has ended, and the channel ends on bus/2.
  {
    Pruefling p;
    float eins[256];
    for (float& v : eins) v = 1.0f;
    p.setze("deck/1/fader", 0.0f);
    for (int b = 0; b < 400; ++b) p.block(0, eins);
    const float voll = p.ml[255];
    PRUEF_NAH(voll, 1.0, 1e-3);
    float zv[256];
    for (int i = 0; i < 256; ++i) zv[i] = i < 10 ? 0.0f : (i < 250 ? 1.0f : 2.0f);
    p.m->verlauf(p.r("deck/1/ziel"), zv);
    std::vector<float> m;
    for (int b = 0; b < 5; ++b) {
      p.block(0, eins);
      m.insert(m.end(), p.ml, p.ml + 256);
    }
    float schritt = 0.0f;
    for (size_t i = 11; i < m.size(); ++i) schritt = std::fmax(schritt, std::fabs(m[i] - m[i - 1]));
    std::printf("mixer 4b: second retarget inside an open blend: biggest master step %.6f (S-curve slope limit %.6f), ziel_ist %d\n", schritt, 1.5 / 480.0, p.m->ziel_ist(0));
    PRUEF(schritt < 0.01f);
    PRUEF(m[10 + 479] > 0.0f && m[10 + 480] == 0.0f);   // the master share ends with the first blend, as without a second retarget
    PRUEF(p.m->ziel_ist(0) == 2);                       // and the second target is reached, not lost when the block ends
  }

  // 5. master/pegel, PFL, cue/mix, cue/split, cue/pegel
  {
    Pruefling p;
    p.setze("deck/1/pfl", 1.0f);  // Fader bleibt −200: Vorhören hinter geschlossenem Fader
    p.block(0, x);
    const float g_cue = static_cast<float>(dsp::db_zu_linear(-12.0));  // cue/pegel Vorgabe −12 dB
    const float* al = p.m->kanalzug(0).abgriff(0);
    bool ok = true;
    for (int i = 0; i < 256; ++i) ok = ok && p.ml[i] == 0.0f && p.cl[i] == al[i] * g_cue;
    PRUEF(ok);
    p.setze("deck/2/fader", 0.0f);
    p.setze("master/pegel", -6.0206f);
    p.setze("cue/mix", 1.0f);  // nur Master im Kopfhörer
    std::memcpy(p.m->eingang_l(1), x, sizeof x);
    std::memcpy(p.m->eingang_r(1), x, sizeof x);
    p.block(0, x);
    const float g_m = static_cast<float>(dsp::db_zu_linear(-6.0206));
    const float* hl = p.m->kanalzug(1).abgriff(0);  // Fader 0 dB: Haupt = Abgriff
    ok = true;
    for (int i = 0; i < 256; ++i) ok = ok && p.ml[i] == hl[i] * g_m && p.cl[i] == p.ml[i] * 1.0f * g_cue;
    PRUEF(ok);
    PRUEF_NAH(g_m, 0.5, 1e-5);
    p.setze("cue/split", 1.0f);  // links Kopf mono, rechts Master mono
    std::memcpy(p.m->eingang_l(1), x, sizeof x);
    std::memcpy(p.m->eingang_r(1), x, sizeof x);
    p.block(0, x);
    ok = true;
    for (int i = 0; i < 256; ++i)
      ok = ok && std::fabs(p.cr[i] - 0.5f * (p.ml[i] + p.mr[i]) * g_cue) < 1e-7f &&
           std::fabs(p.cl[i] - 0.5f * (p.ml[i] + p.mr[i]) * g_cue) < 1e-7f;  // Kopf = Master (cue/mix +1)
    PRUEF(ok);
  }

  // 5b. master/pfl (Andreas 2026-10-10: „master braucht auch pfl“, MASTER CUE wie am DJM): der Master geht auf die
  //     PFL-Seite des Kopfhörers. Negativ-Kontrolle: Master läuft, cue/mix −1 (nur PFL), kein PFL → Cue exakt 0.
  {
    Pruefling p;
    PRUEF(p.r("master/pfl") >= 0);
    PRUEF(!p.tab.def(p.r("master/pfl")).nur_hand);   // strand 11: everybody may
    p.setze("deck/2/fader", 0.0f);
    p.block(1, x);
    const float g_cue = static_cast<float>(dsp::db_zu_linear(-12.0));
    bool still = true, gleich = true, summe = true;
    float spitze = 0.0f;
    for (int i = 0; i < 256; ++i) { still = still && p.cl[i] == 0.0f && p.cr[i] == 0.0f; spitze = std::max(spitze, std::fabs(p.ml[i])); }
    PRUEF(still && spitze > 0.01f);
    p.setze("master/pfl", 1.0f);
    p.block(1, x);
    for (int i = 0; i < 256; ++i) gleich = gleich && p.cl[i] == p.ml[i] * g_cue && p.cr[i] == p.mr[i] * g_cue;
    PRUEF(gleich);
    p.setze("deck/1/pfl", 1.0f);  // Deck 1 dazu: PFL-Summe = Abgriff Deck 1 + Master
    std::memcpy(p.m->eingang_l(0), x, sizeof x);
    std::memcpy(p.m->eingang_r(0), x, sizeof x);
    p.block(1, x);
    const float* al = p.m->kanalzug(0).abgriff(0);
    for (int i = 0; i < 256; ++i) summe = summe && std::fabs(p.cl[i] - (al[i] + p.ml[i]) * g_cue) < 1e-7f;
    PRUEF(summe);
  }

  // 5c. Previewer service (plan Mediathek-Browser S7, container core K3 F3): vorhoer_eingang puts the preview pair into the PFL sum ONLY, raw (no strip), never into the master, a bus or a send,
  //     whatever the rows of a strip say. Negative control: the same signal as the input of the strip pad/2 sounds in the master (so the test can fail).
  {
    const int k8 = cdj::Mixer::kanal_index("pad/2");   // K9: the former erz/8 strip is gone; pad/2 (container D) is the negative control
    PRUEF(k8 == 3);
    auto aufbau = [&](Pruefling& p) {   // everything that could carry a strip into the master, wide open
      p.setze("pad/2/fader", 0.0f);
      p.setze("pad/2/send/2", 0.0f);
      p.setze("fx/2/rueckweg", 0.0f);
      p.setze("pad/2/pfl", 0.0f);
    };
    Pruefling ohne;
    aufbau(ohne);
    ohne.block(k8, x);
    float m_ohne = 0.0f;
    for (int i = 0; i < 256; ++i) m_ohne = std::max(m_ohne, std::fabs(ohne.ml[i]));
    PRUEF(m_ohne > 0.01f);               // negative control: as a strip input pad/2 sounds in the master

    Pruefling p;
    aufbau(p);
    const float g_cue = static_cast<float>(dsp::db_zu_linear(-12.0));
    bool master_still = true, cue_pfl = true;
    for (int b = 0; b < 8; ++b) {        // several blocks: the hall tail stays 0 as well
      p.m->vorhoer_eingang(x, x, 256);
      p.m->verarbeite(256, p.ml, p.mr, p.cl, p.cr);
      for (int i = 0; i < 256; ++i) {
        master_still = master_still && p.ml[i] == 0.0f && p.mr[i] == 0.0f;
        cue_pfl = cue_pfl && std::fabs(p.cl[i] - x[i] * g_cue) < 1e-7f && std::fabs(p.cr[i] - x[i] * g_cue) < 1e-7f;
      }
    }
    PRUEF(master_still);
    PRUEF(cue_pfl);
    for (int s = 0; s < 4; ++s) PRUEF(p.m->fx_l(s)[0] == 0.0f && p.m->fx_l(s)[255] == 0.0f);   // no send sum
    p.setze("pad/2/ziel", 1.0f);         // bus/1 instead of the master: bus/1 stays empty
    p.setze("bus/1/fader", 0.0f);
    p.m->vorhoer_eingang(x, x, 256);
    p.m->verarbeite(256, p.ml, p.mr, p.cl, p.cr);
    bool bus_still = true;
    for (int i = 0; i < 256; ++i) bus_still = bus_still && p.ml[i] == 0.0f;
    PRUEF(bus_still);
  }

  // 5e. Review-Kern m4: a NaN of the preview leaves the master alone. vorhoer_eingang drops the non-finite sample pair itself, so the PFL guard of verarbeite does not empty hall, glue, beat FX
  //     and all strips. Reference: the same run without the NaN, the master must be bit-identical.
  {
    Pruefling mit, ohne;
    for (Pruefling* p : {&mit, &ohne}) { p->setze("pad/1/fader", 0.0f); p->setze("pad/1/send/2", -6.0f); p->setze("fx/2/rueckweg", -6.0f); }
    bool master_gleich = true, endlich = true, cue_zurueck = false;
    float y[256];
    for (int blk = 0; blk < 30; ++blk) {
      std::memcpy(y, x, sizeof y);
      if (blk == 10) y[17] = std::nanf("");
      mit.m->vorhoer_eingang(y, y, 256);
      ohne.m->vorhoer_eingang(x, x, 256);
      mit.block(2, x);
      ohne.block(2, x);
      master_gleich = master_gleich && !std::memcmp(mit.ml, ohne.ml, sizeof mit.ml) && !std::memcmp(mit.mr, ohne.mr, sizeof mit.mr);
      for (int i = 0; i < 256; ++i) endlich = endlich && std::isfinite(mit.ml[i]) && std::isfinite(mit.cl[i]);
      if (blk >= 13) for (int i = 0; i < 256; ++i) cue_zurueck = cue_zurueck || std::fabs(mit.cl[i]) > 0.001f;
    }
    PRUEF(master_gleich);                    // master bit-identical, also in the block with the NaN and after it (the hall tail lives)
    PRUEF(endlich);
    PRUEF(cue_zurueck);                      // the headphones recover
    PRUEF(mit.m->nan_treffer() >= 1 && ohne.m->nan_treffer() == 0);
  }

  // Audit 2026-10-01 F01 (Paket „Nie still"): ein einziges NaN auf einem geschlossenen Kanal (pad/2, Fader −200)
  // vergiftete die Filterzustände; NaN · 0 bleibt NaN, die Summe war ab da für immer NaN (am Ausgang still). Jetzt:
  // der Block mit dem Treffer ist still, ab dem übernächsten klingt pad/1 wieder endlich. Negativ-Kontrolle: bis zum
  // Treffer ist der Lauf bitgleich zu einem Lauf ohne NaN.
  {
    Pruefling mit, ohne;
    for (Pruefling* p : {&mit, &ohne}) p->setze("pad/1/fader", 0.0f);
    uint32_t z1 = 7, z2 = 7;
    float x[256], y[256];
    bool vorher_gleich = true, nachher_endlich = true;
    float nachher_max = 0.0f;
    for (int blk = 0; blk < 30; ++blk) {
      for (int i = 0; i < 256; ++i) { x[i] = 0.2f * rauschen(z1); y[i] = 0.2f * rauschen(z2); }
      for (Pruefling* p : {&mit, &ohne}) {
        std::memset(p->m->eingang_l(3), 0, sizeof(float) * 256);
        std::memset(p->m->eingang_r(3), 0, sizeof(float) * 256);
      }
      if (blk == 10) mit.m->eingang_l(3)[17] = std::nanf("");
      mit.block(2, x);
      ohne.block(2, y);
      if (blk < 10) vorher_gleich = vorher_gleich && !std::memcmp(mit.ml, ohne.ml, sizeof mit.ml);
      if (blk >= 12)
        for (int i = 0; i < 256; ++i) {
          nachher_endlich = nachher_endlich && std::isfinite(mit.ml[i]) && std::isfinite(mit.cl[i]);
          nachher_max = std::max(nachher_max, std::fabs(mit.ml[i]));
        }
    }
    std::printf("F01: nach dem NaN Master max %.4f, endlich %d\n", nachher_max, (int)nachher_endlich);
    PRUEF(vorher_gleich);
    PRUEF(nachher_endlich);
    PRUEF(nachher_max > 0.01f);
    PRUEF(mit.m->nan_treffer() >= 1 && ohne.m->nan_treffer() == 0);
  }
  PRUEF_ENDE();
}

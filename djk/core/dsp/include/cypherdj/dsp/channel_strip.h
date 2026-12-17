// Kanalzug eines Kanals (INTERFACES §1.5, §1.6; ADR 008 Entscheidung 1):
//   Trim → LR8-Isolator mit Kill → DJ-Filter oder Color-FX → [Abgriff: PFL und Mess-Abgriff] → Fader → Haupt
//                                                                             └→ Sends 1..4 (nach dem Fader)
// DIE NAHT zu Scheibe 25 (Kern-Kanalzug). Spätere Scheiben (14, 22) ergänzen nur additiv:
// keine bestehende Signatur ändern, keine Bedeutung ändern (tests/test_seam.cpp hält das fest).
//
// Echtzeit: verarbeite(), setze(), setze_sofort(), rampe(), verlauf() und alle Lesezugriffe allokieren
// nicht, sperren nicht und werfen nicht. Konstruktor und zuruecksetzen() nur außerhalb des Callbacks.
// Ein Objekt ist groß (feste Puffer für kMaxFrames): auf dem Heap anlegen, nicht auf dem Stack.
//
// Sample-genau: Ereignisse mitten im Block setzt der Aufrufer, indem er den Block am Ereignis
// teilt (verarbeite für den Teil davor, dann setze/rampe, dann verarbeite für den Rest), oder er
// reicht je Regler einen Verlauf je Sample (verlauf(), aus dem Stellwerk).
// Zwei Teilaufrufe liefern bitgleich dasselbe wie ein Aufruf ohne Ereignis (Test).
#pragma once

#include <cstdint>

#include <cypherdj/dsp/path.h>
#include <cypherdj/dsp/colorfx.h>
#include <cypherdj/dsp/djfilter.h>
#include <cypherdj/dsp/isolator.h>
#include <cypherdj/dsp/controls.h>
#include <cypherdj/dsp/values.h>

namespace cypherdj::dsp {

inline constexpr int kAnzahlSends = 4;

struct KanalzugAusgang {
    float* haupt_l = nullptr;                   // Pflicht: nach dem Fader, wird überschrieben
    float* haupt_r = nullptr;
    float* send_l[kAnzahlSends] = {};           // optional: += Haupt · Send-Gain; nullptr = kein Bus
    float* send_r[kAnzahlSends] = {};
    // Loop lane strip K4 (additive, at the end): a second input pair that gets the same TRIM and FADER gains as the main path in this block (the diverted FX 3 share of the arrangement tracks; without the trim a
    // lane through FX 3 was off by the trim, acceptance measurement 2026-11-23). The two gains are applied as ONE product, so the result can differ from the main path's two separate multiplications in the last
    // bit; EQ, kill, isolator and filter do not act on it. nullptr = nothing: the stage does not run and the main path is unchanged.
    const float* zus_ein_l = nullptr;
    const float* zus_ein_r = nullptr;
    float* zus_aus_l = nullptr;                 // gets zus_ein * trim * fader (overwritten)
    float* zus_aus_r = nullptr;
    // Strudel machine W2-G (additive, at the end): the stream send shares of the container strip, one extra pair per send (0 = fx/3, 1 = fx/4). Same rule as the pair above: each gets the TRIM and FADER gain of
    // this block as ONE product; EQ, kill, isolator and filter do not act on it. A pair with any of the four pointers null does not run.
    const float* zus2_ein_l[2] = {};
    const float* zus2_ein_r[2] = {};
    float* zus2_aus_l[2] = {};                  // gets zus2_ein * trim * fader (overwritten)
    float* zus2_aus_r[2] = {};
};

class Kanalzug {
public:
    explicit Kanalzug(double fs = kAbtastrate);

    // Alle Regler auf ihre Vorgabe (§1.5), Filterzustände leer. Nicht im Callback.
    void zuruecksetzen();
    // Nur die Filterzustände (Isolator, DJ-Filter) leeren, Regler bleiben. Echtzeitfest (Audit F01: NaN-Riegel).
    void zustaende_leeren();

    // Ohne Rampe (Laden, Neustart-Zustand): nur an stummen Kanälen benutzen.
    void setze_sofort(Regler r, float wert);
    // Setzen (dauer_beats = 0) mit der Schaltrampe des Reglers.
    void setze(Regler r, float wert);
    // Planteil-Segment in Samples, linear oder S in der Einheit des Reglers (§4.3), dB mit §1.2.
    // false bei Schaltern (kill/*), dauer_samples < 1 oder NaN.
    bool rampe(Regler r, float nach, std::int64_t dauer_samples, Form form);
    // Verlauf je Sample für den nächsten verarbeite()-Aufruf (Stellwerk, Scheibe 11 und 25); werte muss
    // so viele Samples tragen wie dieser Aufruf und bis dahin gültig bleiben. Semantik: Bahn::verlauf.
    bool verlauf(Regler r, const float* werte);

    float wert(Regler r) const { return bahn_[static_cast<int>(r)].wert(); }
    float ziel(Regler r) const { return bahn_[static_cast<int>(r)].ziel(); }
    bool faehrt(Regler r) const { return bahn_[static_cast<int>(r)].faehrt(); }
    // §1.6: Kanalpegel = Trim + Fader (Ist-Werte), stumm als −200.
    float kanalpegel_db() const { return dsp::kanalpegel_db(wert(Regler::trim), wert(Regler::fader)); }

    // Güte des DJ-Filters (A27 Weg a, kern.toml `filter_guete`, Scheibe 25 liest sie ein): Semantik
    // DjFilter::setze_guete (NaN verworfen, auf [kGueteMin, kGueteMax] geklemmt). Konfig, kein Regler:
    // zuruecksetzen() lässt sie stehen. Echtzeitfest.
    void setze_filter_guete(double q) { filter_.setze_guete(q); }
    double filter_guete() const { return filter_.guete(); }

    // SOUND COLOR FX (additiv zur Naht, 2026-10-11): Art 0..5 (ColorArt, 0 = FILTER = der DJ-Filter wie bisher),
    // PARAMETER 0..1, Samples je Beat (DUB ECHO). Der Regler `filter` ist der COLOR-Regler aller Arten. Echtzeitfest;
    // ein Artwechsel leert die Zustände der Color-FX. Semantik: ColorFx::setze.
    void setze_color(int art, float param, double samples_pro_beat) { color_.setze(art, param, samples_pro_beat); }
    ColorArt color_art() const { return color_.art(); }

    // 1 ≤ n ≤ kMaxFrames. `in` darf gleich `aus.haupt` sein.
    void verarbeite(const float* in_l, const float* in_r, int n, const KanalzugAusgang& aus);

    // Geteilter Weg (Ohr Task 16, additiv zur Naht; `verarbeite` ruft beide nacheinander, bitgleich):
    //   verarbeite_vor:  Trim, Isolator, Filter, füllt den Abgriff (1 ≤ n ≤ kMaxFrames, `in` wird nur gelesen).
    //   verarbeite_nach: Fader und Sends, gelesen aus dem Abgriff (`aus.haupt` wird überschrieben).
    // Dazwischen darf der Aufrufer den Abgriff verändern (Beat-FX als Insert vor dem Fader, ADR 008 Punkt 4):
    // abgriff_schreibbar(kanal) ist derselbe Puffer wie abgriff(kanal), n Samples gültig. Echtzeitfest wie verarbeite.
    void verarbeite_vor(const float* in_l, const float* in_r, int n);
    float* abgriff_schreibbar(int kanal) { return abgriff_[kanal]; }
    void verarbeite_nach(int n, const KanalzugAusgang& aus);

    // Abgriff nach Filter, vor dem Fader (PFL und Mess-Abgriff; ADR 008 Punkt 4, INTERFACES §6.2),
    // aus dem letzten verarbeite().
    const float* abgriff(int kanal) const { return abgriff_[kanal]; }
    // Sleep query (mixer): true if verarbeite() on an all-zero input block would write exactly zeros on the tap and
    // every output and leave the whole object as it is. That holds when no Bahn runs (a knob move by setze, rampe or verlauf starts a
    // Bahn or flips a switch, so a moved strip is never quiet in that block; setze_sofort starts NO Bahn, it sets the value at once and
    // is harmless on a sleeping strip: zero input and zero filter states give exact zeros for any gain, and the colour knob is read from
    // the value itself by ColorFx::ruhig), the colour fx would produce nothing at zero input (ColorFx::ruhig), and the isolator and
    // (in art FILTER) the DJ filter states are exactly zero.
    bool ruhig() const;
    // True while the post-fader send s (0..kAnzahlSends-1) is open: its gain is above silence or still moving. Read-only, for the send return idle gate of the mixer.
    bool send_offen(int s) const;
    // Band vor dem Band-Gain des Isolators (§5.6), aus dem letzten verarbeite(). Note: while the mixer lets the strip sleep it does
    // not call verarbeite(), so the value is the one of the last awake block (the mixer reads the tap, never the bands).
    const float* band(Band b, int kanal) const { return iso_.band(b, kanal); }

private:
    // Füllt g[0..n) mit dem linearen Gain des dB-Reglers r; false, wenn er ruht (dann gilt konst).
    bool db_gains(Regler r, float* g, int n, double& konst);

    Bahn bahn_[kAnzahlRegler];
    Isolator iso_;
    DjFilter filter_;
    ColorFx color_;
    double werte_[kMaxFrames] = {};          // Arbeitsspeicher für Bahn::block
    double k_filter_[kMaxFrames] = {};
    float g_trim_[kMaxFrames] = {};
    float g_band_[3][kMaxFrames] = {};
    float g_fader_[kMaxFrames] = {};
    float g_send_[kMaxFrames] = {};
    float abgriff_[2][kMaxFrames] = {};
    // The trim gain of the last verarbeite_vor block (per sample in g_trim_ while the trim ramps, else the constant): the extra pair takes it too, as it is part of the level of the dry path.
    bool trim_rampe_ = false;
    float trim_konst_ = 1.0f;
};

}  // namespace cypherdj::dsp

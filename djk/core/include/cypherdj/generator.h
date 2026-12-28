// Plan 2026-09-27 (Strudel im Kern, Stufe 1; INTERFACES §4.8, ADR 024): Erzeuger-Schlange je Strom und Stimmen
// eines Kits. Ereignisse tragen den Beat der Kern-Karte; block() setzt jedes am Sample llround(sample_at(beat)) ein und
// addiert die Stimmen in den Eingang ihres Mixer-Kanals (vor Trim). Außer dem Konstruktor läuft alles im Callback:
// keine Allokation, feste Größen.
#pragma once

#include <cmath>
#include <cstdint>

#include "cypherdj/bk_declick.h"
#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/graph_factory.h"
#include "cypherdj/kit.h"
#include "cypherdj/kit_group.h"
#include "cypherdj/kit_klangweg.h"
#include "cypherdj/kit_param_ev.h"
#include "cypherdj/kit_voice.h"
#include "cypherdj/mixer.h"
#include "cypherdj/pult_table.h"
#include "cypherdj/clock.h"

namespace cdj {

constexpr int ERZ_STROEME = PULT_STREAMS;     // §4.8 strom 1 bis 16
constexpr int ERZ_FENSTER_EV = 64;  // /erz/ev je Bundle (der Erzeuger schickt höchstens 20, §2)
constexpr int ERZ_FENSTER_CC = 64;  // /erz/cc per bundle (a 1400 byte packet holds fewer than 32; the net thread refuses a 65th)
constexpr int ERZ_SCHLANGE = 1024;  // offene Ereignisse je Strom (zwei Takte Vorlauf mit großer Reserve)
constexpr int ERZ_STIMMEN = 64;     // gleichzeitig klingende Einsätze aller Ströme (Rack W2-C: 32 -> 64, ADR 024: 64 full sound-path voices cost about a tenth of a block)
constexpr int ERZ_PAD_EV = 128;     // Rack W2-C: pad hits (/erz/pad, keys on a kit stream) waiting for the next block; a hit beyond it is counted, not played
constexpr int ERZ_MIDI_PORTS = PULT_STREAM_MIDI_PORTS;   // Studio S5: §7.1 midi_aus_1 bis _4
constexpr int ERZ_MIDI_EV = 256;    // MIDI-Ereignisse je Port und Zyklus
constexpr int ERZ_OFFEN = 64;       // klingende MIDI-Noten je Strom (Note-Off ausstehend)
constexpr int ERZ_TASTEN_EV = 256;  // Task N2: live key events waiting for their sample (all keys of one cycle fit; the sinks take 256 per block as well)
// Glanz 2.5/2.4 (Erhebung Klickfrei 2026-10-01, Längen UNGEHÖRT, Ohr-Termin mit Andreas steht aus):
constexpr int ERZ_EIN = 32;         // F46: Einblende bei begin > 0 (0,67 ms), höchstens 1/4 des Ausschnitts
constexpr int ERZ_AUS = 96;         // F46/F50: Ausblende am Ende des gespielten Bereichs (2 ms), höchstens 1/4
constexpr int ERZ_AUSKLANG = 240;   // F16/F11: Ausklang einer abgelösten Stimme (5 ms, wie kit_build.py AUSBLENDE)
// Plätze für Ausklänge. Ein Ausklang (240 Frames) endet im Block nach seiner Entstehung, aber ein Raub im Block B und ein
// Kit-Tausch vor Block B+1 belegen zusammen bis zu 2 · ERZ_STIMMEN Plätze (Prüfung 06.10.: bei nur ERZ_STIMMEN harter Abbruch).
constexpr int ERZ_AUSKLAENGE = 2 * ERZ_STIMMEN;
// Rack plan W1-A (soft kit swap): a kit that a swap replaced stays readable while voices still play from it. Retire slots per stream, and the longest
// time such a kit is kept (4 s of output); after that the voices that still read it get the 5 ms fade copy and the kit goes back.
constexpr int ERZ_RETIRE = 2;
constexpr int64_t ERZ_RETIRE_MAX = 4 * 48000;
constexpr float ERZ_KANTE = 0.001f; // -60 dBFS: leiser ist keine Kante, keine Rampe, Ausgabe bitgleich
// Baukasten S3a: Graphen, die nach einem Wechsel ausklingen oder auf Freigabe warten (je Strom einer im Ausklang, einer
// sofort frei, wenn er während eines Ausklangs abgelöst wird).
constexpr int ERZ_BK_FREI = 2 * ERZ_STROEME;

// Glanz 2.7 (F19), corrected 2026-11-10 (wirt-timing): MIDI streams sound only after the round trip core -> host -> core: two cycles
// (the JACK graph loop closes one cycle after each of the two hops, the offset inside the cycle is kept). The core sends Note-On/Off
// that much earlier; kit streams are untouched. The lead is exactly the round trip, nothing is added: until 2026-11-10 it was
// 2 * n + 25, taken from 545 samples measured on 2026-09-30 (rundweg.md, 50 % of the band peak of a bass patch, a method with a
// bias of +14 on a synthetic test and the envelope of the patch on top), and every note of the host path started 24 samples (0.5 ms)
// before its grid point. With 2 * n the onset on the real host is the grid point plus the attack of the synth (Surge +2/+1,
// reasonablesynth +3/+2, RB-338 0/0, Vital +3/+3 at the -80 dBFS threshold; `test_kern_arr_wirt` case 9 pins the arithmetic,
// part 3 of `acceptance_p1.mjs` measures the real hosts; docs/architecture/stand/plugins-1-11.md "note timing"). A host with a
// declared plugin latency would add that latency to the lead; the four instruments measured here sit on the grid without it, other plugins are not measured.
constexpr int ERZ_MIDI_RUNDWEG_ZYKLEN = 2;
constexpr int64_t erz_midi_vorhalt(int64_t n) { return static_cast<int64_t>(ERZ_MIDI_RUNDWEG_ZYKLEN) * n; }

// Studio S5: MIDI eines Zyklus je Port, im Callback gefüllt, in main.cpp nach zyklus() auf JACK ausgegeben.
// t = Versatz im Zyklus (Samples). Reihenfolge ist NICHT garantiert aufsteigend; main.cpp sortiert vor der Ausgabe.
struct MidiAus {
  struct Ev { uint32_t t; uint8_t b[3]; };
  Ev ev[ERZ_MIDI_EV];
  int n = 0;
  int verloren = 0;  // voll oder t < 0: gezählt, nicht geschrieben
  void leer() { n = 0; }
  void schreibe(int64_t t, uint8_t s, uint8_t d1, uint8_t d2) {
    if (n >= ERZ_MIDI_EV || t < 0) { ++verloren; return; }
    ev[n++] = Ev{static_cast<uint32_t>(t), {s, d1, d2}};
  }
};

// Instrument controls of one event (§4.8 tail codes 16..79 knob, 128..255 CC): applied at the sample of the event, before its note.
constexpr int ERZ_CTL_MAX = 4;
enum : uint8_t { ERZ_CTL_REGLER = 1, ERZ_CTL_CC = 2 };
struct ErzCtl { uint8_t art = 0; uint8_t nr = 0; float wert = 0.0f; };   // art ERZ_CTL_*; nr knob 1..64 or CC 0..127; wert 0..1

struct ErzEv {
  double beat;
  int32_t note;
  int32_t muster;
  float velocity;
  float begin = 0.0f, end = 1.0f;  // Scheibe 3: Anteil der Klanglänge (§4.8 Parameter-Schwanz, nr 0 und 1)
  double dauer = 0.0;  // Studio S5: Länge in Beats (§4.8 dauer_beats), für das Note-Off eines MIDI-Stroms
  // 8E-4d (§4.8 tail codes 2 to 8): per-event kit parameters, neutral defaults (an event without them plays as before)
  float speed = 1.0f;          // 2: multiplies the rate, < 0 reversed, 0 no voice
  float halbton = 0.0f;        // 3: semitones, added to the sound's
  int16_t cut = -1;            // 4: choke group of this voice (0 none), -1: the sound's choke
  int8_t halten = -1;          // 7: 1 hold until dauer, then release; 0 one-shot; -1: the sound's halten
  float attack = -1.0f;        // 5: seconds, -1: the sound's attack_ms
  float release = -1.0f;       // 6: seconds, -1: the sound's release_ms
  float laenge_beats = 0.0f;   // 8: > 0: the window plays in this many beats (rate from the tempo map at the onset)
  uint8_t n_ctl = 0;           // 16..255: instrument controls, at most ERZ_CTL_MAX (a fifth is ignored), reset per event
  ErzCtl ctl[ERZ_CTL_MAX];
  bool ctl_vorab = false;      // core only: the CC of this event already went out in the look-ahead one quantum ahead (never set by the net thread)
  // Rack W2-C (tail codes 80..107): the per-hit values of the kit sound path. `kp.gesetzt` has a bit for every key the hap carried (already clamped to
  // the table of kit_param.h); a clear bit means "the pad value applies". An event without a tail has gesetzt 0.
  KitKlangParam kp;
  bool variante = false;       // 107: the pattern named the variant (`n`) itself, the group pick (W3-A) is off for this hit
  bool pad = false;            // core only: a pad hit (/erz/pad, key): a one-shot with the pad defaults of the sound (never set by the net thread)
};

// One CC event of a stream window (/erz/cc, §4.8): MIDI controller `cc` (0..127) with `wert` (0..1, sent as round(wert * 127)) at `beat`.
struct ErzCc { double beat = 0.0; uint8_t cc = 0; float wert = 0.0f; };

// Ein Fenster-Bundle, im Netz-Faden gebaut und geprüft: ev nach beat aufsteigend, jedes in [ab_beat, bis_beat).
// The CCs (n_cc, in arrival order, each in [ab_beat, bis_beat) too) are sorted by the core when it inserts them.
struct ErzFenster {
  int32_t strom = 0, sendung = 0;
  double ab_beat = 0.0, bis_beat = 0.0;
  int32_t kappe = 0;  // Bug t_bffc3708 (stille): 1 = Noten des Stroms, die bei max(ab_beat, jetzt) noch klingen, enden dort (/erz/fenster, §4.8)
  int32_t n = 0;
  ErzEv ev[ERZ_FENSTER_EV];
  int32_t n_cc = 0;
  ErzCc cc[ERZ_FENSTER_CC];
};

struct ErzZaehler {  // Felder von /erz/quittung (§4.8) außer strom und sendung
  int32_t verworfen = 0, verworfen_anderes_muster = 0, eingefuegt = 0, zu_spaet = 0, ungehoert = 0;
  int32_t voll = 0;   // events and CCs that found the stream's queue full (ERZ_SCHLANGE); not part of zu_spaet
};

// K2 Task 1.2: Kick-Auslöser eines block(): absolute Samples der gespielten Kit-Klänge mit duck = true
struct ErzAusloeser {
  static constexpr int MAX = 16;
  int64_t sample[MAX];
  int n = 0;
};

// Strudel machine W2-G (ADR 024, Sends): the stream send buses. Per stream and send (0 = room = fx/3, 1 = delay = fx/4) one fixed buffer
// pair next to the stream buffer; block() ADDS the share of each voice there (the voice output after the sound path times the pad/hit send
// level) and sets da[s][k]. The owner zeroes a pair lazily, only when its flag was set in the previous block (Quellpuffer::leeren).
constexpr int ERZ_SENDS = PULT_STREAM_SENDS;
struct ErzSend {
  float* l[ERZ_SENDS][ERZ_STROEME] = {};
  float* r[ERZ_SENDS][ERZ_STROEME] = {};
  bool da[ERZ_SENDS][ERZ_STROEME] = {};
};

class Erzeuger {
 public:
  // Strom (1..16) auf ein Kit legen (container core K1: a stream has no mixer channel any more; block() writes into the buffer of
  // its own index). Rack plan W1-A, soft swap (ADR 024, replaces rule F11): voices of this stream whose sound buffer is also in the new kit move to the
  // new KitKlang and sound on unchanged; the others play on from the old kit. Returns the kit the caller may free OUTSIDE the callback right now (nullptr:
  // none, the same kit, or the old kit is parked while voices read it; then alt_frei() hands it back later). Invalid stream: the kit passed in.
  // With ERZ_RETIRE kits already parked for the stream the old kit goes back at once and its voices fade out over ERZ_AUSKLANG frames (F11).
  const Kit* setze_strom(int strom, const Kit* kit);
  // Kits parked by setze_strom that no voice reads any more (or that passed ERZ_RETIRE_MAX), at most max, after block(): the Kern sends them as ERZ_ALT.
  int alt_frei(const Kit** aus, int max);
  int retire_belegt() const;   // kits parked right now (tests, state)
  // Parking slots per stream in use, 0..ERZ_RETIRE (default ERZ_RETIRE). 0 restores rule F11 (every sounding voice of the old kit fades out over ERZ_AUSKLANG frames
  // from a copy, the old kit is free at once): the tests of that path (the steal-and-swap capacity of the fade places) run with it; the full-slot case runs for real.
  void setze_retire(int n) { retire_plaetze_ = n < 0 ? 0 : (n > ERZ_RETIRE ? ERZ_RETIRE : n); }
  // True once setze_strom gave this stream a kit, a MIDI sink or a graph (setze_bk with a graph). Events of a stream that was never
  // set are dropped, as before the stream had a channel.
  bool strom_gesetzt(int strom) const noexcept { return strom >= 1 && strom <= ERZ_STROEME && st_[strom - 1].gesetzt; }
  // Studio S5: Strom als MIDI-Strom (port 1..ERZ_MIDI_PORTS, midi_kanal 1..16); port 0 = kein MIDI (Kit wie bisher).
  // Offene Noten gehen im nächsten block() auf dem ALTEN Port/Kanal aus. Solange MIDI gilt, spielt das Kit nicht.
  void setze_midi(int strom, int port, int midi_kanal);
  // Glanz 2.7 (F19): Note-On/Off der MIDI-Ströme gehen um samples früher hinaus. Der Kern setzt das je Zyklus auf
  // erz_midi_vorhalt(n) = ERZ_MIDI_RUNDWEG_ZYKLEN · n; 0 (Vorgabe) = am Sample des Beats.
  void setze_midi_vorhalt(int64_t samples) { midi_vorhalt_ = samples > 0 ? samples : 0; }
  // Rollslip task 11 (/k/latenz): the return latency a host declares for stream `strom` (0..48000 samples) is added to the lead of that stream's
  // notes, CCs and tail CCs (2 * n + samples). Streams that play in the core (kit, graph) store it without effect. Callback thread only.
  void setze_latenz(int strom, int samples) {
    if (strom >= 1 && strom <= ERZ_STROEME) st_[strom - 1].latenz_extra = samples > 0 ? samples : 0;
  }
  // Baukasten S3a: Strom als Baukasten-Graph (bk aus cypher_bk_neu, nullptr = keiner). Der Erzeuger
  // besitzt ihn bis bk_frei(). Solange ein Graph gilt, spielen Kit und MIDI dieses Stroms nicht; Noten gehen am Sample
  // des Beats ohne Vorhalt an den Graphen, das Off nach dauer. Ein abgelöster Graph klingt mit seinen gehaltenen Noten
  // ERZ_AUSKLANG Frames linear aus und kommt danach über bk_frei() zurück. Allokiert nicht.
  void setze_bk(int strom, CypherBk* bk);
  // Baukasten S3b: Graphen im Graph-Werk mit einem Block Vorlauf (nullptr = S3a im Callback). Vor dem ersten block().
  // Mit Werk wartet ein neuer Graph (setze_bk) in Strom::bk_neu, bis die Plätze des Stroms frei sind; der alte spielt im
  // Wechselblock seinen vorgerechneten Block mit der Ausklang-Rampe ab 0, der neue klingt ab dem Folgeblock.
  void setze_graph_werk(GraphWerk* w) { werk_ = w; }
  // S5r: die Werte der Graph-Regler der Ströme strom/<n>/bk/<k>, vom Kern geführt: w[strom - 1][k - 1] (container core K2: row = stream - 1, the
  // rows of the stream matrix, not of a mixer channel). nullptr (Tests ohne Kern): keine
  // Meldung, der Graph bleibt auf seinen Werten (K10). Der Erzeuger meldet sie je Block an den Graphen des Stroms, nie an einen
  // Platz, an dem ein Faden rechnet.
  void setze_bk_wert(const float (*w)[cypherdj::stellwerk::BK_REGLER_N]) { bk_wert_ = w; }
  // Abgelöste und ausgeklungene Graphen zur Freigabe außerhalb des Callbacks (höchstens max), nach block() aufrufen.
  int bk_frei(CypherBk** aus, int max);
  // voll: Freigabeliste voll, Graph nicht freigegeben. verspaetet (S3b): Blöcke, in denen ein Faden den Graphen noch rechnete (Stille)
  struct BkStand { uint32_t verloren = 0, panik = 0, voll = 0, verspaetet = 0; };
  BkStand bk_stand() const { return bk_stand_; }
  // Blocks the graph of stream `strom` (1..16) stayed silent since the core started because it was not computed in time (no
  // thread was done with it and the callback had no time for it). The first block of a newly loaded graph does not count.
  uint32_t bk_silent(int strom) const noexcept { return strom >= 1 && strom <= ERZ_STROEME ? bk_silent_[strom - 1] : 0; }
  // The audio cycle around the block() calls: the graph werk decides from it what the callback may compute itself
  // (graph_factory.h). start_ns: CLOCK_MONOTONIC at the start of the cycle, n: its frames. Without a werk nothing happens.
  void begin_cycle(int64_t start_ns, int n) noexcept {
    cycle_frames_ = n;
    if (werk_) werk_->begin_cycle(start_ns, static_cast<int64_t>(n * 1e9 / RATE));
  }
  void end_cycle() noexcept {
    if (werk_) werk_->end_cycle();
  }
  // §4.8 „Fenster ersetzen“. jetzt_beat: Beat des ersten noch nicht gespielten Samples. Für MIDI-Ströme (Glanz 2.7) gilt als
  // "jetzt" das tatsächlich schon Gesendete (Strom::gesendet_bis, Sample + Vorhalt des letzten block()), nicht Sample + Vorhalt
  // des neuen Quantums (Re-Prüfung N2: das wäre bei wachsendem Quantum zu weit vorn, ein Ersatz noch nicht gesendeter Noten fiele aus).
  ErzZaehler fenster(const ErzFenster& f, double jetzt_beat);
  // Samples [n0, n0 + n), n <= MIX_BLOCK. ein_l[i], ein_r[i]: output buffer of the stream with index i = strom - 1 (added; a null entry: the stream is not mixed). midi (ERZ_MIDI_PORTS
  // Puffer oder nullptr): Note-On/Off der MIDI-Ströme mit t = Sample − zyklus_n0. ausl (oder nullptr): K2, meldet die
  // Einsatz-Samples der gespielten Klänge mit duck (höchstens ErzAusloeser::MAX, der Rest verfällt still).
  // snd (or nullptr): W2-G, the send buffers of the streams (see ErzSend); nullptr: the sends of the voices stay silent.
  void block(const Karte& k, int64_t n0, int n, float* const* ein_l, float* const* ein_r, MidiAus* midi = nullptr,
             int64_t zyklus_n0 = 0, ErzAusloeser* ausl = nullptr, ErzSend* snd = nullptr);
  void leeren();  // neue Zeitachse (§4.2): offene Ereignisse fallen weg, Kits und Stimmen bleiben
  // Task N2 (live keys, /k/live/tasten): the stream that plays the keys of all midi_ein places, 0 = none (the state after start). Callback thread only,
  // no allocation. A key is played through the SAME sink a pattern note of that stream uses: a `bk:` stream through its graph instance (cypher_bk_note_an/aus,
  // velocity vel/127, at the key's sample, no lead, like the graph events of the stream), a `midi:<port>:<ch>` stream as note on/off on its port and channel
  // (at the key's sample, no lead: a key cannot be played ahead). A kit stream plays a key as a pad hit (velocity/127, the release is ignored); a stream without a sink takes no keys. Held keys are closed with a per-note off
  // (never an all-off: the notes of the patterns keep sounding) when the target changes, when the stream changes graph or MIDI target, and on tasten_alle_aus().
  // A key and a pattern note of the same pitch: the sink has one voice per pitch, so the key's On first ends a sounding one (the retrigger the patterns already use),
  // the off of a pattern note is held back while a key holds the pitch, and the off of a key is held back while a pattern note of that pitch is still scheduled.
  void tasten_ziel(int strom);
  int tasten_ziel() const { return tz_; }
  // One key event of this cycle. sample = its stamp (first sub-block of the cycle, Arrangement::live_ziel); an false = off. vel 1..127 for an On.
  void taste(int note, int vel, bool an, int64_t sample);
  // Rack W2-C (/erz/pad): a hit of pad `note` (0..255) of the kit on stream `strom` (1..16) with velocity 0..1. The voice starts at the first sample of the next block with the
  // pad defaults of the sound (no tail), a one-shot: the whole window plays once, a held sound is released at the window end, a loop is ignored. A stream without a kit (a MIDI or
  // graph stream), a note without a sound and an invalid stream take it without effect. A key on a kit stream is the same hit (velocity vel / 127, at the key's sample);
  // its key-off is ignored. More than ERZ_PAD_EV hits waiting for one block: the later ones are counted (pad_verloren), never played. Callback thread only, no allocation.
  void pad(int strom, int note, float velocity);
  // Rack W3-C: the same hit at a sample stamp (a pad of a controller, /k/live/pads with a stream target); the voice starts at max(sample, start of its block).
  void pad(int strom, int note, float velocity, int64_t sample);
  uint32_t pad_verloren() const { return pad_verloren_; }
  // Voices ended early because all ERZ_STIMMEN were busy (the oldest fades out over ERZ_AUSKLANG frames), counted since the start.
  uint32_t gestohlen() const { return gestohlen_; }
  // The pitch wheel of the keyboard (0xE0, 14 bit, 8192 = centre) for the stream of the keys: the LAST value of a cycle counts (one event per cycle, stamped like a key; the Kern
  // coalesces, a second call overwrites). A graph stream gets a glided bend of +-BEND_BEREICH_ST semitones (cypher_bk_bend_bei, BEND_GLEIT samples), a MIDI stream the raw 0xE0 on its
  // port and channel; a kit stream or a stream without a sink takes none. A value equal to the one in force sends nothing (a wheel that never moved leaves the stream bit-identical). When
  // the target stream changes, or the stream changes its graph or MIDI place, the old place gets the centre back. Callback thread only, no allocation.
  void bend(int wert14, int64_t sample);
  // The mod wheel (CC1, 0..127) for the stream of the keys, same rules as bend(): last value of the cycle counts, a graph stream gets a glided value 0..1 on the `mod` output of its `note`
  // block (cypher_bk_mod_bei, MOD_GLEIT samples), a MIDI stream the raw CC1 on its port and channel; a kit stream or one without a sink takes none; an unchanged value sends nothing; a
  // change of target or place gives rest (0) back. Callback thread only, no allocation.
  void mod(int wert7, int64_t sample);
  void tasten_alle_aus();   // close what the keys hold (a midi_ein went away); the events not yet played are dropped
  int tasten_offen() const;   // keys held on any stream (including those waiting to be closed)
  uint32_t tasten_verloren() const { return tz_verloren_; }   // On events that did not fit the queue (the offs are never lost: see taste())
  int offen(int strom) const { return (strom >= 1 && strom <= ERZ_STROEME) ? st_[strom - 1].n : 0; }
  int stimmen() const;
  int ausklaenge() const;  // F16/F11: belegte Ausklang-Plätze

 private:
  struct Strom {
    const Kit* kit = nullptr;
    KitGruppenZaehler gz;   // Rack W3-A: the round robin counters of the groups of `kit` (kit_group.h), cleared by setze_strom when the kit changes
    bool gesetzt = false;   // setze_strom / setze_bk gave the stream a place; replaces the old "kanal >= 0"
    int n = 0;
    int midi_port = 0, midi_kanal = 1;  // Studio S5: 0 = Kit-Strom
    CypherBk* bk = nullptr;  // Baukasten S3a: Graph, Vorrang vor Kit und MIDI
    // Baukasten S3b (mit Werk): ein neuer Graph wartet in bk_neu (auch nullptr: Graph ab), bis aktiver und Ausklang-Platz frei sind (D6).
    CypherBk* bk_neu = nullptr;
    bool bk_neu_gesetzt = false;
    // Glanz 2.7 Prüfung R3: Beat, bis zu dem MIDI dieses Stroms schon hinaus ist (alles mit beat < gesendet_bis). Wächst mit
    // jedem block() um n + Vorhalt; schrumpft das Quantum, liegt es weiter vorn als Sample + neuer Vorhalt.
    double gesendet_bis = -HUGE_VAL;
    struct Offen { int64_t aus; uint8_t note, port, kanal; int64_t an = 0; };   // an: Sample des On (die Kappe setzt aus nie davor)
    Offen offen[ERZ_OFFEN];
    int n_offen = 0;
    // Bug t_bffc3708 (stille): ein Fenster mit kappe = 1 merkt den Beat, an dem noch klingende Noten enden; angewendet im block(), sobald dieser
    // Beat im bearbeiteten Block liegt (nach allen Ereignissen davor, vor den neuen ab dort)
    bool kappe = false;
    double kappe_beat = 0.0;
    ErzEv ev[ERZ_SCHLANGE];  // nach beat aufsteigend
    // Rollslip Task 9 (/erz/cc): the CC lane of the stream, sorted by beat, same capacity as the event queue; generator_cc.cpp
    ErzCc cc[ERZ_SCHLANGE];
    int n_cc = 0;
    int32_t latenz_extra = 0;  // Rollslip task 11: declared return latency of the host behind this stream, samples (kept across setze_strom)
    // Task N2: keys held on this stream (bit = note), the sink they went to (taste_port 0 = graph, else the MIDI port and channel at the first key) and a
    // request to close them at the next safe point of the sink (taste_zu). All zero while no key is held.
    uint64_t taste[2] = {0, 0};
    uint8_t taste_port = 0, taste_kanal = 0;
    bool taste_zu = false;
    // Pitch wheel: the value last handed to this stream's sink (8192 = centre, nothing to give back) and the place it went to (bend_port 0 = graph, else MIDI port and channel).
    int bend_wert = 8192;
    uint8_t bend_port = 0, bend_kanal = 0;
    // Mod wheel: the same bookkeeping (0 = rest, nothing to give back).
    int mod_wert = 0;
    uint8_t mod_port = 0, mod_kanal = 0;
    // Pattern hold of graph knobs (bit = knob nr - 1), D1: the pattern owns a knob while its events carry a control for it. halt_wert is the
    // last value an event set; halt_sw is the Stellwerk value seen at the FIRST event of the hold (later events do not refresh it).
    // bk_regler_melden plays the held value instead of the Stellwerk value until the Stellwerk value differs from halt_sw (the human moved
    // the knob). An event that plays a note without a control for a held knob releases it at that event (ctl_bk); a new graph on the
    // stream (setze_bk, bk_wechsel) clears all holds.
    uint64_t halt_maske = 0;
    float halt_wert[cypherdj::stellwerk::BK_REGLER_N] = {};
    float halt_sw[cypherdj::stellwerk::BK_REGLER_N] = {};
    float told[cypherdj::stellwerk::BK_REGLER_N] = {};   // the knob values the werk has last taken note of (bk_regler_melden)
  };
  struct Stimme {
    const KitKlang* klang = nullptr;   // the sound whose data play (the source of a key-follow alias)
    int strom = 0;   // 0-based stream index: the output buffer ein_l[strom]
    // 8E-4d: the general reader (rate != 1, envelope, hold) through KitLeser; schnell: the old frame loop below, bit for bit
    KitLeser les;
    int gruppe = 0;  // choke group, 0 none
    int64_t pos = 0;
    int64_t ende = 0;  // Scheibe 3: floor(end · frames), die Stimme endet dort
    float g = 0.0f;
    int64_t start = 0;  // F46: erster Frame des Ausschnitts
    int ein = 0, aus = 0;  // F46/F50: Rampenlängen dieser Stimme, 0 = keine (bitgleich)
    uint64_t nr = 0;  // F16: Einsatzfolge, die kleinste wird geraubt
    // Rack W2-C: the sound path (filters, shaping, gain, pan), applied to the output of the reader after the click ramps. Neutral (f == 0) touches nothing.
    KitKlangweg kw;
    int64_t wart = 0;       // output samples this voice still waits before it sounds (a positive nudge past the end of its block)
    bool duck_aus = false;  // the duck trigger of a waiting voice is still to be reported (the sample it starts at)
  };
  // Baukasten S3b (D8): welche fälligen Offs noten_aus hinausgibt. ALLE ohne Werk; mit Werk NUR_GRAPH (nur bei freiem Platz)
  // und OHNE_GRAPH (Kit/MIDI-Weg). MIDI-Offs (port != 0) bleiben stehen, solange kein midi-Puffer da ist (B1).
  enum class OffsWahl { ALLE, NUR_GRAPH, OHNE_GRAPH };
  void noten_aus(Strom& s, int64_t bis, MidiAus* midi, int64_t n0, int64_t zyklus_n0, OffsWahl wahl);
  // Bug t_bffc3708: die offenen Noten enden spätestens am Kappe-Beat (ihr Off nie vor ihrem On); Graph-Noten am Sample, MIDI-Noten um den Vorhalt früher
  void kappe_anwenden(Strom& s, const Karte& k, int64_t vor);
  // Rack W1-A (generator_kit.cpp): the onset of a kit voice for event e at output sample smp (the start moved out of block()); false: nothing started
  bool kit_start(Strom& s, int si, const ErzEv& e, const Karte& k, int64_t smp, int64_t n0, int n, float* const* ein_l, float* const* ein_r,
                 ErzAusloeser* ausl);
  // Rack W2-C: the pad hits of stream si that are due in this block (stamp < n0 + n) start now, before the pattern events of the stream
  void pad_spielen(Strom& s, int si, const Karte& k, int64_t n0, int n, float* const* ein_l, float* const* ein_r, ErzAusloeser* ausl);
  void retire_pruefen(int n);
  void spiele(Stimme& v, int von, int bis, float* const* ein_l, float* const* ein_r);
  ErzSend* snd_ = nullptr;   // W2-G: the send buffers of the running block() (nullptr outside it and when the caller gave none)
  static constexpr int64_t PAD_SOFORT = INT64_MIN;   // stamp of a pad hit that plays at the start of the next block
  static float huelle(const Stimme& v, int64_t p);
  static float klick(const Stimme& v, int64_t t);                // 8E-4d: the F46/F50 ramps of the general path, by output sample t
  static bool schritt(Stimme& v, float& l, float& r);            // 8E-4d: one output sample of the general path (gain included)
  void ausklingen(Stimme& v);
  Strom st_[ERZ_STROEME];
  Stimme sti_[ERZ_STIMMEN];
  struct Retire { const Kit* kit = nullptr; int64_t seit = 0; };   // seit: lauf_ at the swap
  Retire ret_[ERZ_STROEME][ERZ_RETIRE];
  const Kit* alt_frei_[ERZ_STROEME * ERZ_RETIRE] = {};
  int n_alt_frei_ = 0;
  int retire_plaetze_ = ERZ_RETIRE;
  int64_t lauf_ = 0;   // output samples rendered by block() (own clock: the Kern's sample counter restarts with a new time axis)
  // F16/F11 (Glanz 2.5.2): Kopie der nächsten ERZ_AUSKLANG Frames einer abgelösten Stimme, Hüllkurve und Ausblende
  // eingerechnet. Liest nach dem Kopieren kein Kit mehr: das alte Kit darf sofort zur Freigabe (ERZ_ALT).
  struct Ausklang {
    int strom = 0, n = 0, pos = 0;
    float room = 0.0f, delay = 0.0f;   // W2-G: the send levels of the voice that left (the tail feeds the sends like the voice did)
    float d[2 * ERZ_AUSKLANG];
  };
  Ausklang ak_[ERZ_AUSKLAENGE];  // 128 · 240 · 2 · 4 B = 245 KB (Erhebung nannte 32 Slots, die Prüfung 06.10. zeigte: 2 · ERZ_STIMMEN), im Kern-Konstruktor angelegt
  struct BkAus { CypherBk* bk = nullptr; int strom = 0, pos = 0; bool late = false; };  // Baukasten S3a: Ausklang eines abgelösten Graphen
  BkAus bk_aus_[ERZ_STROEME];
  CypherBk* bk_frei_[ERZ_BK_FREI] = {};
  int n_bk_frei_ = 0;
  BkStand bk_stand_;
  uint32_t bk_silent_[ERZ_STROEME] = {};
  BkFade bk_fade_[ERZ_STROEME + ERZ_STROEME];   // declick, one per werk slot (stream a, and ERZ_STROEME + a for the graph ringing out)
  void bk_play(int slot, const float* q_l, const float* q_r, int n, float* const* ein_l, float* const* ein_r, int ausblende_ab, int ausblende_n);
  void bk_tails(int n, float* const* ein_l, float* const* ein_r);
  // The core may compute a cycle in parts (block() more than once, an arrangement swap inside the block). The threads compute
  // a whole cycle ahead: each part takes its share of that block, and the next one is handed out in the last part.
  // cycle_frames_ 0 (no begin_cycle()) or longer than a graph block: every block is a cycle of its own.
  int cycle_frames_ = 0;
  int rest_ = 0;    // frames of this cycle behind the block being computed
  int ahead_ = 0;   // frames of the block to hand out after this one, 0: none (more of this cycle follows)
  float bk_l_[MIX_BLOCK], bk_r_[MIX_BLOCK];  // Baukasten S3a: Ausgabe eines Graphen vor dem Addieren
  void bk_zur_freigabe(CypherBk* bk);
  // Wave 26 C1: beat and tempo of the map at sample s to the graph, like the mixer, the inserts and the bk tracks pass them (cypher_bk_takt: beat of the first
  // sample of the next block, beats per sample). Before every block the graph computes: tempo bound blocks (delay `takt`, LFO `takt`) count in beats of the studio.
  // Callback thread, no allocation; only on a handle nobody computes on (not between auftrag and abholen).
  static void bk_takt(CypherBk* bk, const Karte& k, int64_t s) noexcept;
  void bk_addiere(const float* q_l, const float* q_r, int strom, int n, float* const* ein_l, float* const* ein_r, int ausblende_ab,
                  int ausblende_n);
  // Baukasten S3b
  GraphWerk* werk_ = nullptr;
  const float (*bk_wert_)[cypherdj::stellwerk::BK_REGLER_N] = nullptr;
  void bk_regler_melden(CypherBk* bk, int strom);
  // Instrument controls of event e at sample offset versatz of the graph's next block (graph) or at cycle offset t of the MIDI port (MIDI).
  void ctl_bk(Strom& s, const ErzEv& e, int64_t versatz);
  static void ctl_midi(const ErzEv& e, MidiAus& m, int64_t t, uint8_t ch);
  void bk_wechsel(Strom& s, CypherBk* bk);
  // Graph-Ereignisse mit Sample < bis an den Graphen (Versatz relativ zu von, frühere am Fensteranfang), dann die Offs bis bis.
  void bk_noten(Strom& s, const Karte& k, int64_t von, int64_t bis);
  void bk_ausklang_werk(int a, const Karte& k, int64_t n0, int n, float* const* ein_l, float* const* ein_r);
  void bk_vorlauf(Strom& s, int a, const Karte& k, int64_t n0, int n, float* const* ein_l, float* const* ein_r, bool darf);
  void bk_vorlauf_alle(int* stroeme, int anzahl, const Karte& k, int64_t n0, int n, float* const* ein_l, float* const* ein_r);
  uint64_t gezaehlt_ = 0;
  uint32_t gestohlen_ = 0;
  struct PadEv { int64_t smp; int16_t note; uint8_t strom; float vel; };   // strom: 0-based index
  PadEv pad_ev_[ERZ_PAD_EV];
  int n_pad_ = 0;
  uint32_t pad_verloren_ = 0;
  void pad_einreihen(int si, int note, float vel, int64_t smp);
  int64_t midi_vorhalt_ = 0;  // Glanz 2.7 (F19), im Callback gesetzt
  // The lead of the events of a stream: the round trip plus the declared latency for a MIDI stream, none for kit and graph streams.
  int64_t vorhalt(const Strom& s) const { return s.midi_port > 0 ? midi_vorhalt_ + s.latenz_extra : 0; }
  // Task N2: live keys
  struct TastenEv { int64_t smp; uint8_t note, vel; bool an; };
  TastenEv tev_[ERZ_TASTEN_EV];
  int n_tev_ = 0;
  int tz_ = 0;                    // target stream 1..16, 0 = none
  uint64_t tz_aus_[2] = {0, 0};   // offs that did not fit tev_: applied once the queue is empty
  uint32_t tz_verloren_ = 0;
  int bend_neu_ = -1;             // the pitch wheel value of this cycle waiting for the next tasten_spielen of the target stream (-1: none)
  int64_t bend_smp_ = 0;
  int mod_neu_ = -1;              // the mod wheel value of this cycle waiting for the next tasten_spielen of the target stream (-1: none)
  int64_t mod_smp_ = 0;
  static bool taste_gehalten(const Strom& s, uint8_t note) { return (s.taste[note >> 6] >> (note & 63)) & 1u; }
  // true while a key holds `note` on the sink (port, kanal) of the pattern note o
  static bool taste_haelt(const Strom& s, const Strom::Offen& o) {
    return taste_gehalten(s, o.note) && o.port == s.taste_port && (o.port == 0 || o.kanal == s.taste_kanal);
  }
  void tasten_graph_weg(Strom& s);
  // Rollslip Task 9 (generator_cc.cpp): the window's CCs replace the stream's CCs in [lo, bis) like the events (verworfen, eingefuegt, zu_spaet
  // of z); cc_block writes the CCs due in this block to the MIDI port of a MIDI stream (lead as the notes, before a note of the same sample)
  // and drops them on every other stream. No allocation.
  static void cc_einsetzen(Strom& s, const ErzFenster& f, double lo, ErzZaehler& z);
  void cc_block(Strom& s, const Karte& k, int64_t n0, int n, MidiAus* midi, int64_t zyklus_n0);
  void tasten_midi_zu(Strom& s, MidiAus* midi, int64_t n0, int64_t zyklus_n0);
  void tasten_spielen(Strom& s, int64_t von, int64_t bis, MidiAus* midi, int64_t zyklus_n0);
};

}  // namespace cdj

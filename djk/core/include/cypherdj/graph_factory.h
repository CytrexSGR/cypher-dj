// Baukasten S3b: das Graph-Werk. Baukasten-Graphen rechnen auf Arbeitsfäden einen Block voraus: der Callback erteilt in
// Zyklus t den Auftrag für Block t+1 (auftrag) und holt in Zyklus t+1 ab (abholen). Was ein Faden noch nicht angefangen
// hat, rechnet der Callback beim Abholen selbst (stehlen); was ein Faden gerade rechnet, ist verspätet (Stille, gezählt).
// Plätze außerhalb 0..GW_PLAETZE-1: auftrag false, abholen LEER, frei false, anlauf tut nichts, l()/r() nullptr.
// Besitz: FREI (Callback darf das Handle anfassen), AUFTRAG/RECHNET (nur der Rechner), FERTIG (Puffer gültig).
// Was der Callback nie tut: warten, sperren, allokieren. faeden 0 = synchron: auftrag rechnet sofort im Aufrufer.
// Die Puffer l()/r() eines Platzes gelten bis zum nächsten auftrag/anlauf auf demselben Platz.
//
// Time budget (2026-12-22, active from the first begin_cycle()): the werk measures what one block of each graph costs (thread
// time, up at once and falling slowly) and the callback computes a graph itself only when the slower-falling peak of it fits
// into what is left of the block (limit: GW_LIMIT_PERCENT of the period, minus what the rest of the callback needed lately). A
// graph nobody has measured yet is never computed in the callback. Another block length scales the estimates. A job the
// callback may not take over is not computed for its block (VERSPAETET): its notes are in the handle, and the caller takes it
// back (cancel) and hands it out again for the next block.
// Who is served: a thread only starts jobs handed out in the running cycle (the ones due now are the callback's), and a second
// job of the same cycle only when it can finish before the next one begins. Thread 0 takes the cheapest job (an unmeasured one
// first), so the cheap graphs stay whole; the others take the one that has been silent most lately, so what does not fit is
// shared by the rest. A single thread alternates between the two. A graph dearer than a whole block twice in a row (one cold
// first block does not count) can never be on time: it is parked, and the threads compute it again only to measure it, after
// 8, 16, 32 and then every GW_STALE_BLOCKS blocks (one outlier costs little, a graph that stays too dear is rarely touched),
// or soon after its knobs change (retry). Without begin_cycle() and without threads the callback computes whatever no
// thread has started.
//
// Sleep (2026-12-23): a graph at rest skips its own block (baukasten/sleep.rs) and returns at once. The werk hands it out and collects
// it like any other, so the block that wakes it is computed at its sample; a skipped block is not measured, the estimate stays what
// the graph cost while it was computed, and graphs that wake together are reckoned at their full price.
#pragma once

#include <cstddef>
#include <cstdint>
#include <memory>

#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/mixer.h"   // MIX_BLOCK

namespace cdj {

constexpr int GW_PLAETZE = PULT_STREAMS + PULT_STREAMS;   // active + fade-out per stream
constexpr int GW_FAEDEN_MAX = 8;
constexpr int GW_LIMIT_PERCENT = 80;   // of the period: the callback's own graph blocks end here; the rest is for wake-up jitter and the clients after the core
constexpr int GW_OWED_MISS = 64;       // weight of one silent block in the order of who is served first; a served block takes an eighth off
constexpr int GW_STALE_BLOCKS = 64;    // after this many blocks without output a cost estimate is measured afresh (an outlier must not mute a graph for good)
constexpr int GW_PARK_BLOCKS = 8;      // the first park of a graph dearer than a block; it doubles with every further dear measurement, up to GW_STALE_BLOCKS
constexpr int GW_COST_FALL = 8;        // the threads' estimate falls by this fraction of the distance per measurement
constexpr int GW_PEAK_FALL = 64;       // the callback's: it must still know about a chord attack some blocks later
constexpr int GW_RETRY_BLOCKS = 8;     // the soonest a parked graph is measured again because its knobs changed

struct GraphZaehler {
  uint64_t auftraege = 0, gestohlen = 0, anlauf = 0, verspaetet = 0, verworfen = 0, haengt = 0, panik = 0;
  uint64_t cancelled = 0;   // jobs that left their slot without having been computed
};

using GraphRechne = int32_t (*)(CypherBk*, float*, float*, size_t);   // Vorgabe cypher_bk_block; Tests setzen einen Stub

// Was the block just computed skipped because the graph is at rest (cypher_bk_slept)? Such a block says nothing about its cost.
using GraphSlept = uint32_t (*)(const CypherBk*);

// Test-Naht für prioritaet(): setzt SCHED_FIFO `prio` auf den Faden (pthread_t); Rückgabe 0 oder errno-Wert. nullptr: pthread_setschedparam.
using GraphPrioSetzer = int (*)(unsigned long faden, int prio);

struct GraphWerkOptionen {
  int faeden = 0;                  // 0 synchron, 1..GW_FAEDEN_MAX
  GraphRechne rechne = nullptr;    // nullptr: cypher_bk_block
  GraphPrioSetzer prio_setzen = nullptr;   // nur Tests
  bool stepped = false;                // tests only: no threads are started, the test drives `faeden` workers with take_job/finish_job
  int64_t (*clock)() = nullptr;        // tests only: ns, replaces both the elapsed time and the thread time
  GraphSlept slept = nullptr;          // nullptr: cypher_bk_slept, none with a stub in `rechne`
};

enum class Abholung { GUELTIG, VERSPAETET, VERWORFEN, LEER };

// Zuständigkeit: auftrag, abholen, anlauf, frei, l, r, zaehler gehören dem Callback (ein Faden). stoppe() und prioritaet()
// verbinden Fäden (join) und laufen nie im Callback, nie nebenläufig zueinander und nie nebenläufig zum Destruktor: ein
// zweiter stoppe()-Aufrufer kehrt zurück, ohne auf den Join des ersten zu warten. Aus dem Callback ruft sie niemand
// (sie blockieren); der Besitzer des Werks ruft sie vor der Freigabe der Plätze.
class GraphWerk {
 public:
  virtual ~GraphWerk() = default;   // Implementierung: Destruktor ruft stoppe() (m8)
  // ---- Callback
  virtual bool frei(int platz) const noexcept = 0;
  // Nur auf FREIem Platz: bk rechnet n Frames (n <= MIX_BLOCK) für Ziel-Sample s. false: Platz nicht frei.
  virtual bool auftrag(int platz, CypherBk* bk, int64_t s, int n) noexcept = 0;
  // Ausgabe für Ziel-Sample s und Länge n. GUELTIG: l()/r() gelten, Platz ist FREI. VERSPAETET: ein Faden rechnet noch,
  // Platz bleibt besetzt. VERWORFEN: fertig, aber für ein anderes s oder n; Platz ist FREI. LEER: kein Auftrag.
  // A cycle computed in parts takes its block in parts: `rest` frames of the cycle follow after s + n. The job fits when it
  // ends where the cycle ends and begins at or before s; l()/r() then point at s, and with rest > 0 the slot stays FERTIG
  // until the last part or release().
  virtual Abholung abholen(int platz, int64_t s, int n, int rest = 0) noexcept = 0;
  // Callback rechnet n Frames selbst (Anlauf, D5); nur auf FREIem Platz; Ergebnis in l()/r().
  virtual void anlauf(int platz, CypherBk* bk, int n) noexcept = 0;
  virtual const float* l(int platz) const noexcept = 0;
  virtual const float* r(int platz) const noexcept = 0;
  // ---- Callback: time budget. begin_cycle() with the start of the audio cycle (CLOCK_MONOTONIC ns; a value that is not from
  // this cycle means "now") and its length, end_cycle() when the callback's work of the cycle is done.
  virtual void begin_cycle(int64_t start_ns, int64_t period_ns) noexcept = 0;
  virtual void end_cycle() noexcept = 0;
  // True: abholen(slot, s, n, rest) would not find a finished block; the callback may have to compute (ask reserve() first).
  virtual bool waits_for_callback(int slot, int64_t s, int n, int rest = 0) const noexcept = 0;
  // May the callback compute bk on this slot in this cycle? true books its cost until abholen/anlauf has run it.
  virtual bool reserve(int slot, const CypherBk* bk) noexcept = 0;
  virtual int owed(int slot) const noexcept = 0;               // how much the slot has been silent lately: the order of who is served first
  virtual void forget(const CypherBk* bk) noexcept = 0;        // bk is released: its cost estimate must not outlive it
  // Jobs handed out between hold_jobs() and post_jobs() wake the threads only at post_jobs(), so they choose among all of them
  virtual void hold_jobs() noexcept = 0;
  virtual void post_jobs() noexcept = 0;
  // The slot's graph changed its knobs: if it is parked as too dear, it is measured again. false: it is parked, but was
  // measured less than GW_RETRY_BLOCKS ago; ask again (a swept knob must not keep a thread busy with such a graph).
  virtual bool retry(int slot) noexcept = 0;
  // Takes a job back that no thread has started (the graph is leaving): true and the slot is free. false: none, or a thread has it.
  virtual bool cancel(int slot) noexcept = 0;
  virtual void release(int slot) noexcept = 0;   // a finished block of which no further part is wanted: the slot is free
  // ---- Worker threads (and the stepped test): take_job claims the slot the worker is to compute next (-1: none), finish_job computes it.
  virtual int take_job(int worker) noexcept = 0;
  virtual void finish_job(int slot) noexcept = 0;
  // ---- Betrieb
  virtual int faeden() const noexcept = 0;
  virtual int prioritaet(int jack_prio) = 0;   // SCHED_FIFO jack_prio − 7; jp <= 0 oder ein Faden scheitert: synchron (D10). Rückgabe: Anzahl Fäden ohne SCHED_FIFO
  virtual void stoppe() = 0;                   // idempotent; danach synchron
  virtual GraphZaehler zaehler() const noexcept = 0;
};

std::unique_ptr<GraphWerk> graph_werk_neu(const GraphWerkOptionen& o);

}  // namespace cdj

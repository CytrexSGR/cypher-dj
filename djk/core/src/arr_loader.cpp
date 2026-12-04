// D1 K1: Arrangement-Lade-Faden (arr_loader.h). Muster Lader::einmal/laufen (loader.cpp). Paket K3: Freeze-Aufträge
// anlegen, beendete schreiben und freigeben (arr_freeze_file.cpp).
#include "cypherdj/arr_loader.h"

#include <unistd.h>

#include <cstdio>
#include <cstring>
#include <memory>

#include "cypherdj/arrangement.h"
#include "cypherdj/core.h"

namespace cdj {

ArrLader::ArrLader(std::string ordner, SpeicherKonto* konto, int64_t arr_budget_bytes, bool sperren)
    : ordner_(std::move(ordner)), cache_(konto, arr_budget_bytes, sperren) {}

// Paket K3: beendeter Freeze. Fertig: Datei schreiben (status 0, sonst 2); abgebrochen: keine Datei (1); abgelehnt
// (Quittung 6 kam vom Kern): nur freigeben. Die Meldung geht an das Netz (/e/freeze), der Puffer wird hier frei.
void ArrLader::freeze_fertig(ArrLaderRinge& r, ArrFreeze* roh) {
  std::unique_ptr<ArrFreeze> f(roh);
  if (!f || f->status == ARR_FREEZE_ABGELEHNT) return;
  ArrFreezeMeldung m{f->spur, f->kennung, f->status == 0 ? 0 : 1, 0};
  if (f->status == 0) {
    std::string fehler;
    bool besteht = false;
    if (schreibe_freeze(ordner_, *f, fehler, &besteht)) {
      m.frames = f->frames;
      std::fprintf(stderr, "Arrangement: Freeze Spur %d Kennung %d geschrieben, %lld Frames\n", f->spur, f->kennung,
                   (long long)f->frames);
    } else {
      m.status = 2;
      std::fprintf(stderr, "Arrangement: Freeze nicht geschrieben (%s): %s\n", besteht ? "Datei besteht schon" : "Fehler",
                   fehler.c_str());
    }
  }
  for (int versuche = 0; !r.freeze_meldungen.schiebe(m); ++versuche) {   // höchstens ein Freeze läuft: kommt nicht vor
    if (versuche > 1000) {
      std::fprintf(stderr, "Arrangement: Meldering voll, /e/freeze Spur %d Kennung %d verloren\n", m.spur, m.kennung);
      break;
    }
    usleep(1000);
  }
}

// 1.10 slice 7: a finished tap. Done: write the file (status 0, else 2); aborted: no file (1); refused (the receipt 6 came from the kern): free only.
void ArrLader::abgriff_fertig(ArrLaderRinge& r, ArrAbgriff* roh) {
  std::unique_ptr<ArrAbgriff> f(roh);
  if (!f || f->status == ARR_ABGRIFF_ABGELEHNT) return;
  ArrAbgriffMeldung m{f->art, f->nr, f->kennung, f->status == 0 ? 0 : 1, 0};
  if (f->status == 0) {
    std::string fehler;
    bool besteht = false;
    if (schreibe_abgriff(ordner_, *f, fehler, &besteht)) {
      m.frames = f->frames;
      std::fprintf(stderr, "Arrangement: tap art %d nr %d id %d written, %lld frames\n", f->art, f->nr, f->kennung, (long long)f->frames);
    } else {
      m.status = 2;
      std::fprintf(stderr, "Arrangement: tap not written (%s): %s\n", besteht ? "file exists" : "error", fehler.c_str());
    }
  }
  for (int versuche = 0; !r.abgriff_meldungen.schiebe(m); ++versuche) {
    if (versuche > 1000) {
      std::fprintf(stderr, "Arrangement: message ring full, /e/abgriff art %d nr %d id %d lost\n", m.art, m.nr, m.kennung);
      break;
    }
    usleep(1000);
  }
}

// Slice 2: ein abgelöster Schnappschuss geht erst, wenn das Warp-Werk ihn nicht mehr liest (ein Faden rechnet vielleicht noch aus seinem Audio)
void ArrLader::rueckgabe_frei(ArrSnapshot* s, bool& arbeit) {
#ifdef CYPHERDJ_MUTATION_ARR_LADER_OHNE_WERK
  gib_wiedergabe(s, cache_);   // Fehlerfall: ohne die Frage an das Werk
  arbeit = true;
  return;
#else
  if (werk_ && werk_->liest(s)) {
    aufgeschoben_[n_aufgeschoben_++] = s;
    return;
  }
  gib_wiedergabe(s, cache_);
  arbeit = true;
#endif
}

bool ArrLader::einmal(ArrLaderRinge& r) {
  bool arbeit = cache_.audio_nachholen(werk_) > 0;   // K4: audio that a launcher voice held past its snapshot
  arbeit |= cache_.mstrom_nachholen() > 0;   // groove machines K1: streams a machine voice held past its snapshot
  arbeit |= cache_.bk_nachholen();   // S20: graph instances whose free waited for the sink
#ifndef CYPHERDJ_MUTATION_ARR_KIT_OHNE_NACHHOLEN
  arbeit |= cache_.kit_nachholen();      // 1.9: kits whose free waited for the sink
#endif
  for (int i = 0; i < n_aufgeschoben_;) {   // zuerst, was auf das Werk wartet
    ArrSnapshot* s = aufgeschoben_[i];
    if (werk_ && werk_->liest(s)) {
      ++i;
      continue;
    }
    gib_wiedergabe(s, cache_);
    aufgeschoben_[i] = aufgeschoben_[--n_aufgeschoben_];
    arbeit = true;
  }
  ArrSnapshot* alt = nullptr;
  while (n_aufgeschoben_ < WARTE_MAX && r.rueckgabe.hole(alt)) rueckgabe_frei(alt, arbeit);   // ist die Warteliste voll, bleibt der Rest im Ring
  ArrFreeze* fz = nullptr;
  while (r.freeze_zurueck.hole(fz)) {   // Paket K3
    freeze_fertig(r, fz);
    arbeit = true;
  }
  ArrAbgriff* ab = nullptr;
  while (r.abgriff_zurueck.hole(ab)) {   // 1.10 slice 7
    abgriff_fertig(r, ab);
    arbeit = true;
  }
  if (wartet_) {   // K1-Fix 9: ein Ergebnis wartet auf Platz; erst danach ein neuer Auftrag
    if (!r.ergebnisse.schiebe(wartend_)) return arbeit;
    wartet_ = false;
    arbeit = true;
  }
  ArrAuftrag a;
  if (!r.auftraege.hole(a)) return arbeit;
  ArrErgebnis e{};
  e.auftrag = a;
  if (a.art == ArrAuftrag::FREEZE) {   // Paket K3 (Spec 6.29): Auftrag samt Puffer hier, nicht im Netz-Faden
    e.freeze = freeze_anlegen(a, e.grund, sizeof e.grund);
    if (!e.freeze)
      std::fprintf(stderr, "Arrangement: Freeze Spur %d abgelehnt (%s)\n", a.spur, e.grund);
  } else if (a.art == ArrAuftrag::ABGRIFF) {   // 1.10 slice 7: the buffer of the tap is allocated here, never in the net thread
    e.abgriff = abgriff_anlegen(a, e.grund, sizeof e.grund);
    if (!e.abgriff) std::fprintf(stderr, "Arrangement: tap art %d nr %d refused (%s)\n", a.strang_art, a.spur, e.grund);
  } else if (ArrLadeErgebnis l = lade_wiedergabe(ordner_, a.nr, cache_); l.snap) {
    e.snap = l.snap.release();
    std::fprintf(stderr, "Arrangement: Wiedergabe %lld geladen, %lld MiB Audio gesperrt\n", (long long)a.nr,
                 (long long)(cache_.gesperrt() >> 20));
  } else {
    std::snprintf(e.grund, sizeof e.grund, "%s", l.grund.c_str());
    std::fprintf(stderr, "Arrangement: Wiedergabe %lld abgelehnt (%s): %s\n", (long long)a.nr, l.grund.c_str(),
                 l.meldung.c_str());
  }
  for (int versuche = 0; !r.ergebnisse.schiebe(e); ++versuche) {   // das Netz leert je Runde; steht es, nach 1 s aufgeben
    if (versuche > 1000) {
      std::fprintf(stderr, "Arrangement: Ergebnisring voll, Wiedergabe %lld verworfen (zu_spaet)\n", (long long)a.nr);
      gib_wiedergabe(e.snap, cache_);
      delete e.freeze;   // Paket K3
      e.freeze = nullptr;
      delete e.abgriff;   // 1.10 slice 7
      e.abgriff = nullptr;
#ifndef CYPHERDJ_MUTATION_ARR_ERGEBNIS_VERWORFEN
      // die id endet trotzdem genau einmal: als Fehler zu_spaet (/q 4 im Netz), sobald der Ring Platz hat
      e.snap = nullptr;
      std::snprintf(e.grund, sizeof e.grund, "zu_spaet");
      wartend_ = e;
      wartet_ = true;
#endif
      break;
    }
    usleep(1000);
  }
  return true;
}

void ArrLader::laufen(ArrLaderRinge& r, const std::atomic<bool>& stop) {
  while (!stop.load(std::memory_order_relaxed))
    if (!einmal(r)) usleep(1000);
}

}  // namespace cdj

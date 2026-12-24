// Pins the player parsers of the audio thread's /test/hand path (deck_taste_pfad) and of the kern's own LED names
// (led_kern_eigen) in cypherdj/hand_in.h: the accepted set and every refusal stay the same while the bound comes from
// the generated header. Both are one-digit forms (deck/<n>/..., deck<n>_...).
#include "cypherdj/hand_in.h"

#include "check.h"

int main() {
  // deck_taste_pfad: accepted forms
  {
    int deck = 77;
    bool play = false;
    PRUEF(cdj::deck_taste_pfad("deck/1/play", &deck, &play));
    PRUEF(deck == 1 && play);
    PRUEF(cdj::deck_taste_pfad("deck/4/cue", &deck, &play));
    PRUEF(deck == 4 && !play);
    PRUEF(cdj::deck_taste_pfad("deck/2/cue", &deck, &play));
    PRUEF(deck == 2 && !play);
    PRUEF(cdj::deck_taste_pfad("deck/3/play", &deck, &play));
    PRUEF(deck == 3 && play);
  }

  // deck_taste_pfad: refusals, the outputs stay untouched
  const char* const refused[] = {"deck/0/play", "deck/5/play", "deck/05/play", "deck/12/play", "deck/1/plays", "deck/1/play/x",
                                 "deck/1",      "deck/1/",      "deck1/play",   "pad/1/play",   "deck/4/cues",  "deck/9/cue"};
  for (const char* p : refused) {
    int deck = 77;
    bool play = true;
    PRUEF(!cdj::deck_taste_pfad(p, &deck, &play));
    PRUEF(deck == 77);
    PRUEF(play == true);
  }

  // led_kern_eigen
  PRUEF(cdj::led_kern_eigen("ki_gestoppt") == 0);
  PRUEF(cdj::led_kern_eigen("deck1_loop") == 1);
  PRUEF(cdj::led_kern_eigen("deck4_loop") == 4);
  PRUEF(cdj::led_kern_eigen("deck2_roll") == 12);
  PRUEF(cdj::led_kern_eigen("deck4_roll") == 14);
  const char* const led_refused[] = {"deck0_loop", "deck5_loop", "deck05_loop", "deck12_loop",
                                     "deck1_loops", "deck_loop", "deck1",       "pad1_loop"};
  for (const char* n : led_refused) PRUEF(cdj::led_kern_eigen(n) == -1);
  PRUEF_ENDE();
}

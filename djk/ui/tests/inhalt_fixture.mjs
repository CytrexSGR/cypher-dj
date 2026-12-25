// Shared stand-in view for the content lane tests: 8 beats at 40 px, one bar line every 4 beats, two keys, three chords (one a gap), tuning +12 ct.
export const sicht = (extra = {}) => ({
  clip_id: 'c1', quelle_sha: 'a'.repeat(64), von_beat: 0, bis_beat: 8, px_je_beat: 40, hoehe: 90, taktart: { zaehler: 4, nenner: 4 },
  arten: {
    beats: { grad: 'erkannt', eintraege: Array.from({ length: 8 }, (_, i) => ({ s: 0.5 * i + 0.1, eins: i % 4 === 1, konf: null, grad: 'erkannt', beat: i, quell_s: 0.5 * i + 0.1, viertel: i + 0.2 })) },
    takte: { grad: 'erkannt', eintraege: [{ zaehler: 4, nenner: 4, s: 0.6, viertel: 1.2, grad: 'erkannt', beat: 1, quell_s: 0.6, stueck_von_s: 0, stueck_bis_s: 1e9 }] },
    tonarten: { grad: 'erkannt', eintraege: [
      { grundton: 0, intervalle: [255, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 1], name: 'C major', s: 0, viertel: 0, grad: 'erkannt', beat: 0, quell_s: 0, stueck_von_s: 0, stueck_bis_s: 2 },
      { grundton: 2, intervalle: [255, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 1], name: 'D major', s: 2, viertel: 4, grad: 'justiert', beat: 4, quell_s: 2, stueck_von_s: 2, stueck_bis_s: 1e9 }] },
    akkorde: { grad: 'erkannt', eintraege: [
      { grundton: 0, bass: 0, intervalle: [1, 0, 0, 0, 2, 0, 0, 3, 0, 0, 0, 0], name: 'C', s: 0, viertel: 0, grad: 'erkannt', beat: 0, quell_s: 0, stueck_von_s: 0, stueck_bis_s: 1 },
      { grundton: 0, bass: 0, intervalle: Array(12).fill(0), name: '', s: 1, viertel: 2, grad: 'erkannt', beat: 2, quell_s: 1, stueck_von_s: 1, stueck_bis_s: 2 },
      { grundton: 7, bass: 7, intervalle: [1, 0, 0, 0, 2, 0, 0, 3, 0, 0, 0, 0], name: 'G', s: 2, viertel: 4, grad: 'bestaetigt', beat: 4, quell_s: 2, stueck_von_s: 2, stueck_bis_s: 1e9 }] },
    stimmung: { grad: 'erkannt', eintraege: [{ a4_hz: 443.1, cent: Array(12).fill(0), grundton: 0, name: 'x', grad: 'erkannt', beat: 0, quell_s: 0 }] },
  },
  ...extra,
});

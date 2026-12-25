// The two learn targets of the XY pad: a controller knob each for X and Y. The core knows them as page targets of the prefix `modul/` (mapping.cpp,
// section 7.2): it runs nothing and reports every CC as /e/seitenziel, areas/lernziele hands it to the pad. Pure, no I/O.
export const PAD_ZIEL = /^modul\/pad\/(x|y)$/;
/** What a person reads for a pad target ("XY pad X"), or null for any other path. */
export const padName = (p: string): string | null => { const m = PAD_ZIEL.exec(p); return m ? `XY pad ${m[1]!.toUpperCase()}` : null; };

// Expectation helpers of probe_browse.mjs (moved verbatim); `b` and `pruefe` are passed in by the probe.
export function erwartungen(b, pruefe) {
// Konsole (Plan-Review M4): Chrome meldet jede Antwort ≥ 400 als level error („Failed to load resource … status of N"),
// auch wenn die Seite sie abfängt. Erwartete Fehler meldet die Probe VORHER an (Pfad + Status) und prüft am Ende, dass jeder
// genau so auftrat. Alles andere — Exceptions, andere Pfade, andere Status — ist rot.
const erwartet = [];   // { pfad: RegExp, status: number, gesehen: 0 }
const erwarte = (pfad, status) => erwartet.push({ pfad, status, gesehen: 0 });
function konsolePruefen() {
  const fremd = [];
  for (const k of b.konsole) {
    if (k.typ !== 'exception' && k.typ !== 'error') continue;
    const st = Number(/status of (\d{3})/.exec(k.text ?? '')?.[1]);
    const passt = (x) => x.status === st && x.pfad.test(k.url ?? '');
    const e = erwartet.find((x) => passt(x) && x.gesehen === 0) ?? erwartet.find(passt);   // zwei gleiche Erwartungen: jede bekommt ihren Treffer
    if (e) e.gesehen++; else fremd.push(k);
  }
  pruefe(fremd.length === 0, `Konsole ohne unerwartete Fehler ${JSON.stringify(fremd)}`);
  for (const e of erwartet) pruefe(e.gesehen > 0, `erwarteter Fehler ${e.status} an ${e.pfad} kam wirklich`);
}
  return { erwartet, erwarte, konsolePruefen };
}

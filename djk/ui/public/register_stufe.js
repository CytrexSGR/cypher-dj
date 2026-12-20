// Controllers window, effect in front (stage 3): SAVE FOR <effect> and the rows its knobs drive. Pure helpers; register_view.js hooks them in.

/** The SAVE FOR button for a target focus (an effect stage, group, return or master in front): { an, graph, text, titel }, or null when the focus is not a target. */
export function stufenSpeicherAngebot(stand) {
  const f = stand?.fokus;
  if (!(f?.ziel || ((f?.kanal || f?.spur_id) && f.zeilen)) || !f.basis || !f.graph) return null;   // the live MASTER card reports { kanal: 'master', zeilen }, a track strip { spur_id, zeilen }: no ziel
  const name = f.ziel_name ?? f.ziel ?? f.kanal ?? f.spur_id;
  return { an: true, graph: f.graph, text: `SAVE FOR ${name}`, titel: `Save the assignments that point at ${name} as the mapping for this kind of effect on this device` };
}

/** Puts the rows the knobs of the target in front drive (fokus.zeilen, knob 1..n) first, in knob order; the other rows keep their order. */
export function stufenVorn(zeilen, fokus) {
  const z = (fokus?.ziel || fokus?.kanal || fokus?.spur_id) && Array.isArray(fokus.zeilen) ? fokus.zeilen : null;
  if (!z || !z.length) return zeilen;
  const rang = new Map(z.map((p, i) => [p, i]));
  return [...zeilen.filter((r) => rang.has(r.pfad)).sort((a, b) => rang.get(a.pfad) - rang.get(b.pfad)), ...zeilen.filter((r) => !rang.has(r.pfad))];
}

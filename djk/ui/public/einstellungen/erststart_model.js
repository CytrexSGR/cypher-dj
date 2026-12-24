// Guide of the first start, pure part (settings plan task 12, spec section 7): the step state machine, the write plan, the progress text. No DOM.
export const SCHRITTE = ['musik', 'ausgabe', 'heim', 'abschluss'];
const NAME_MAX = 40;

/** The welcome line above step 1; later steps have none. */
export const willkommen = (s) => (s.schritt === 'musik' ? 'Welcome to cypher-dj. Three short steps, then the studio is ready.' : null);

/** The first state. `heim` is the resolved home folder of this instance (shown, kept unless changed). */
export const neu = ({ testinstanz = false, heim = '' } = {}) => ({
  schritt: 'musik', musik: null, senke: null, headphones: '', heimStandard: heim, heimWert: heim, heimGeaendert: false, testinstanz, fehler: null,
});

export function setzeMusik(s, pfad) {
  if (typeof pfad !== 'string' || !pfad.startsWith('/')) return { ...s, musik: null, fehler: 'musik_fehlt' };
  return { ...s, musik: pfad, fehler: null };
}
// the headphones cannot stay on the pair the speakers now play on: back to automatic
export const setzeSenke = (s, name) => ({ ...s, senke: name || null, headphones: s.headphones === name ? '' : s.headphones, fehler: null });
export const setzeHeadphones = (s, value) => ({ ...s, headphones: value || '', fehler: null });   // '' = automatic (nothing is written)
export const setzeHeim = (s, pfad) => ({ ...s, heimWert: pfad, heimGeaendert: pfad !== s.heimStandard && pfad !== '', fehler: null });

/** One step on, when the step is complete; else the same step with the reason in `fehler`. */
export function weiter(s) {
  if (s.schritt === 'musik') return s.musik ? { ...s, schritt: 'ausgabe', fehler: null } : { ...s, fehler: 'musik_fehlt' };
  if (s.schritt === 'ausgabe') return s.senke ? { ...s, schritt: 'heim', fehler: null } : { ...s, fehler: 'ausgabe_fehlt' };
  if (s.schritt === 'heim') return { ...s, schritt: 'abschluss', fehler: null };
  return s;
}
export function zurueck(s) {
  const i = SCHRITTE.indexOf(s.schritt);
  return i <= 0 || s.schritt === 'abschluss' ? s : { ...s, schritt: SCHRITTE[i - 1], fehler: null };
}

/** The name of a library source for a folder: its base name, no slash, at most 40 characters, not among `vorhandene` (then -2, -3, ...). */
export function quellenName(pfad, vorhandene) {
  const teile = String(pfad).split('/').filter(Boolean);
  const basis = (teile.at(-1) ?? 'music').slice(0, NAME_MAX - 4);
  const da = new Set(vorhandene);
  if (!da.has(basis)) return basis;
  for (let n = 2; ; n++) { const k = `${basis}-${n}`; if (!da.has(k)) return k; }
}

/** What the page writes when the steps are done, in this order. The home folder only when it was changed: keeping it writes nothing (in a test instance too,
 *  so an instance never gets the owner's default pinned into its own file). */
export function schreibPlan(s, vorhandeneNamen = []) {
  const plan = [];
  if (s.musik) plan.push({ art: 'quelle', name: quellenName(s.musik, vorhandeneNamen), pfad: s.musik, quellenart: 'track' });
  if (s.senke) plan.push({ art: 'einstellung', id: 'audio.master', wert: s.senke });
  if (s.headphones) plan.push({ art: 'einstellung', id: 'audio.cue', wert: s.headphones });
  if (s.heimGeaendert) plan.push({ art: 'einstellung', id: 'orte.heim', wert: s.heimWert });
  return plan;
}

/** The progress of the closing run (GET .../stand) as one line and flags. */
export function fortschritt(st) {
  const probleme = st?.probleme ?? [];
  if (!st || st.phase === 'leer') return { text: 'Waiting to start', fertig: false, problem: false, probleme: [] };
  if (st.phase === 'laeuft') return { text: st.schritt === 'doctor' ? 'Checking the system (up to a minute)' : 'Preparing starter content', fertig: false, problem: probleme.length > 0, probleme };
  return { text: probleme.length ? 'Done, with something to look at' : 'All set', fertig: true, problem: probleme.length > 0, probleme };
}

const TEXTE = { musik_fehlt: 'Choose your music folder first.', ausgabe_fehlt: 'Choose where the sound should come out.' };
export const fehlerText = (k) => TEXTE[k] ?? '';

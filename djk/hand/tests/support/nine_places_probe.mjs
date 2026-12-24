// Child process of hand_nine_places.test.mjs: runs the hand's place logic against the tree whose pult.ts was generated from the
// target source of phase 3 (nine places). Started with --preserve-symlinks so that the tree's own pult.ts is the one that loads.
// Prints one JSON object: what the hand does at every place.
const tree = process.env.NINE_TREE;
const hand = (f) => import(`${tree}/djk/hand/${f}`);
const places = await hand('hand_places.ts');
const { masterStillSatz } = await hand('hand_signal.ts');
const { streifenZuSatz } = await hand('hand_klingt.ts');
const { baueUeberblick } = await hand('hand_ueberblick.ts');
const { freiesDeck } = await hand('hand_weiter.ts');

const out = { places: places.PLACES, slot: places.placeSlot(), rows: [] };
const kan = { master: { n: 9, max_db: -120 }, 'grp/1': { n: 9, max_db: -10 } };
for (let n = 1; n <= places.PLACES; n++) {
  const strip = places.stripOfPlace(n), letter = places.PLACE_LETTERS[n - 1];
  const plaetze = Array.from({ length: places.PLACES }, (_x, i) => (i === n - 1 ? { typ: 'strudel', gruppe: 'g1' } : { typ: 'leer' }));
  const projekt = { plaetze, gruppen: [{ id: 'g1', nr: 1 }], spuren: [{ art: 'strom', strom: 3, nr: 12, ausgang: { art: 'gruppe', id: 'g1' } }] };
  const lage = { regler: { [`${strip}/fader`]: -90 } };
  const typen = plaetze.map((p) => p.typ);
  const ub = baueUeberblick({
    lage: { uhr: { beat: 0, takt: 1, schlag: 1, bpm: 124 }, ki: { gestoppt: false }, plaetze: typen.map((typ) => ({ typ })), regler: { [`${strip}/fader`]: -3 }, studio: { stroeme: [] } },
    strudel: {}, graphen: null, graphPlaetze: null, routing: null, maschine: null, loopdeck: null, mitschnitt: null, pegel: null, kits: null, loops: null, bestand: null, presets: null, klang: null,
  });
  const fr = freiesDeck({ plaetze: typen.map((typ) => ({ typ: n === 1 || n === 5 ? 'track' : typ })), decks: [{ deck: 1, offen: false }, { deck: 2, offen: false }, { deck: 3, offen: false }, { deck: 4, offen: false }] }, n);
  out.rows.push({
    n, letter, strip, kind: places.kindOfPlace(n), fixed: places.isFixedPlace(n),
    still: masterStillSatz(kan, projekt),
    streifen: streifenZuSatz(3, { master: { max_db: -200 } }, lage, projekt),
    ueberblick: ub.plaetze.find((x) => x.platz === letter) ?? null,
    ueberblickAnzahl: ub.plaetze.length,
    freiesDeck: fr,
  });
}
out.jenseits = freiesDeck({ plaetze: [], decks: [] }, places.PLACES + 1);
console.log(JSON.stringify(out));

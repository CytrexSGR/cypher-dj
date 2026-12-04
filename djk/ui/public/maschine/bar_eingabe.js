// REC pads of the TAKT face in the housing: while REC is lit on the selected track the 16 trig keys play that track (POST /maschine/note through the shared
// note sender) instead of editing the cell. A pressed pad remembers the track and the pitch it was sent with, so its off always matches its on (a track change,
// leaving REC or closing the face never strands a note).
// baueTaktEingabe({ sender: { an(platz, spur, ton, vel), aus(platz, spur, ton) }, platz, spur(): 1..n, ton(): number, vel(): number })
//   -> { druck(i), los(i), aus() }. `aus()` resolves when the off of every held pad is posted.
export function baueTaktEingabe(o) {
  const gehalten = new Map();   // pad -> { spur, ton }
  function druck(i) {
    if (gehalten.has(i)) return Promise.resolve();
    const g = { spur: o.spur(), ton: o.ton() };
    gehalten.set(i, g);
    return o.sender.an(o.platz, g.spur, g.ton, o.vel());
  }
  function los(i) {
    const g = gehalten.get(i);
    if (!g) return Promise.resolve();
    gehalten.delete(i);
    return o.sender.aus(o.platz, g.spur, g.ton);
  }
  return { druck, los, aus: () => Promise.all([...gehalten.keys()].map(los)).then(() => undefined) };
}

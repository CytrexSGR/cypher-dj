// Live capture (INTERFACES §4.7 `/k/live/klick`, `/k/live/pads`, §5.8 `/e/pad`; plan 2026-12-16-live-einspielen, block K).
// The stand-in holds the state and answers like the core; it has no audio and no MIDI port.
//  - `/k/live/klick`: validates (an 0/1, ab_beat finite and >= 0, takte 0..16) and keeps the continuous click in `K.liveKlick`
//    ({ abBeat } or null) and the count-in in `K.liveVorzaehl` ({ abBeat, takte } or null). Sofort command: receipts 1, 2, 3.
//    Source cypher gets 6 ki_gestoppt while Stop Cypher is set (the generic check of Kern.nachricht).
//  - `/k/live/pads`: replaces the pad map of (port 1..8, kanal 1..16) with the triples (ton, spur, ton_ziel) of the tail, at most 16,
//    ton 0..127, spur 1..128 with ton_ziel 0..127, or spur 129..144 (the kit of stream 1..16, rack W3-C) with ton_ziel 0..255, no ton twice; an empty tail clears the map. Anything out of range: 6 ausserhalb_bereich and
//    the old map stays. The maps are in `K.padKarten` (Map "port:kanal" -> [{ ton, spur, tonZiel }]).
//  - `K.padTreffer(port, kanal, ton, vel)` is a TEST HOOK, not an address: it plays one pad hit like the core. A note on with a map entry
//    starts a note-book entry and emits `/e/pad` (never `/e/note`); a note off takes its target from the note book, so it still ends the
//    note it began after the map was replaced. Returns true when an event went out. A note off without a note-book entry is not a pad
//    event, whatever the map says now (nothing is hanging).

const MAX_EINTRAEGE = 16;

export default {
  name: 'live_einspielen',
  init(K) {
    K.liveKlick = null;
    K.liveVorzaehl = null;
    K.padKarten = new Map();
    K.padBuch = new Map();   // "port:kanal:ton" -> { spur, tonZiel } of the held pad notes
    K.padTreffer = (port, kanal, ton, vel) => {
      const schluessel = `${port}:${kanal}:${ton}`;
      let ziel;
      if (vel > 0) {
        ziel = (K.padKarten.get(`${port}:${kanal}`) ?? []).find((e) => e.ton === ton);
        if (!ziel) return false;
        K.padBuch.set(schluessel, { spur: ziel.spur, tonZiel: ziel.tonZiel });
      } else {
        ziel = K.padBuch.get(schluessel);
        if (!ziel) return false;
        K.padBuch.delete(schluessel);
      }
      const s = K.jetzt;
      K.aus('/e/pad', [port, kanal, ton, vel, ziel.spur, ziel.tonZiel, BigInt(s), K.uhr.beat(s)]);
      return true;
    };
  },
  befehle: {
    '/k/live/klick': (K, a, b) => {
      if (!(a.an === 0 || a.an === 1) || !Number.isFinite(a.ab_beat) || a.ab_beat < 0 || !Number.isInteger(a.takte) || a.takte < 0 || a.takte > 16)
        return K.q(b, 6, 'ausserhalb_bereich');
      K.sofort(b, () => {
        if (a.takte === 0) K.liveKlick = a.an === 1 ? { abBeat: a.ab_beat } : null;
        else K.liveVorzaehl = a.an === 1 ? { abBeat: a.ab_beat, takte: a.takte } : null;
        return null;
      });
    },
    '/k/live/pads': (K, a, b) => {
      const t = a.schwanz;
      const bereich = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
      if (!bereich(a.port, 1, 8) || !bereich(a.kanal, 1, 16) || t.length % 3 !== 0 || t.length / 3 > MAX_EINTRAEGE) return K.q(b, 6, 'ausserhalb_bereich');
      const karte = [];
      for (let i = 0; i < t.length; i += 3) {
        const [ton, spur, tonZiel] = [t[i], t[i + 1], t[i + 2]];
        if (!bereich(ton, 0, 127) || !bereich(spur, 1, 144) || !bereich(tonZiel, 0, spur > 128 ? 255 : 127) || karte.some((e) => e.ton === ton)) return K.q(b, 6, 'ausserhalb_bereich');
        karte.push({ ton, spur, tonZiel });
      }
      K.sofort(b, () => {
        if (karte.length) K.padKarten.set(`${a.port}:${a.kanal}`, karte);
        else K.padKarten.delete(`${a.port}:${a.kanal}`);
        return null;
      });
    },
  },
};

// The page server's event stream (GET /strom) as a test reads it: `sse(url)` collects every event in `ereignisse` until `zu()`.
//
// `anfangsbild()` waits for the first picture {a:'stand', f:{...}} the server sends on connect. It is the barrier a test needs before it acts: an event
// that the server sends before the stream is connected is lost, and a fixed sleep after `sse(url)` only hopes the connection was quick enough.
// Option `waechter`: a predicate the picture must satisfy. The first picture of the stream is a snapshot that never changes, so while it does not
// satisfy the predicate the helper reads fresh pictures on short extra connections (20 ms apart) until one does and returns that one. It returns the
// last picture it saw (undefined if none came) when `cap` ms are over, so that the assertion after it names what was seen: the cap only bounds a hang.
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

const lies = (puffer, dec, teil, aus) => {
  puffer += dec.decode(teil, { stream: true });
  let i;
  while ((i = puffer.indexOf('\n\n')) >= 0) { aus(JSON.parse(puffer.slice(6, i))); puffer = puffer.slice(i + 2); }
  return puffer;
};

export function sse(url) {
  const ereignisse = [];
  const ac = new AbortController();
  (async () => {
    const r = await fetch(`${url}/strom`, { signal: ac.signal });
    const dec = new TextDecoder();
    let puffer = '';
    for await (const teil of r.body) puffer = lies(puffer, dec, teil, (e) => ereignisse.push(e));
  })().catch(() => {});

  // one fresh connection, only up to its first event
  async function frischesBild(signal) {
    const ende = new AbortController();
    const abbruch = () => ende.abort();
    signal.addEventListener('abort', abbruch);
    try {
      const r = await fetch(`${url}/strom`, { signal: ende.signal });
      const dec = new TextDecoder();
      let puffer = '', bild;
      for await (const teil of r.body) { puffer = lies(puffer, dec, teil, (e) => { bild ??= e; }); if (bild) break; }
      return bild;
    } catch { return undefined; } finally { signal.removeEventListener('abort', abbruch); ende.abort(); }
  }

  async function anfangsbild({ waechter = () => true, cap = 30000 } = {}) {
    const ende = Date.now() + cap, stopp = new AbortController();
    try {
      while (ereignisse.length === 0 && Date.now() < ende) await warte(10);
      let bild = ereignisse[0];
      while (bild && !waechter(bild) && Date.now() < ende) {
        await warte(20);
        bild = (await frischesBild(stopp.signal)) ?? bild;
      }
      return bild;
    } finally { stopp.abort(); }
  }
  return { ereignisse, zu: () => ac.abort(), anfangsbild };
}

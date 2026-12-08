// One decision for every test that needs a real Icecast: in the CI container (CDJCI_CONTAINER=1) a missing Icecast is a hard failure that
// names the stale image; anywhere else the test skips with the reason and the stage report lists the read-back as a gap, not as green.
import { holeIcecast, icecastCache } from '../../testserver/icecast.ts';

let gemerkt = null;

/** Resolves to `{ cache, binaer, version }`, or to null after the test was skipped. Throws in the container when no Icecast is there. */
export async function icecastOderSkip(t) {
  if (gemerkt === null) {
    const cache = icecastCache();
    gemerkt = { cache, antwort: await holeIcecast(cache) };
  }
  const { cache, antwort } = gemerkt;
  if ('fehlt' in antwort) {
    if (process.env.CDJCI_CONTAINER === '1') {
      throw new Error(`no Icecast in the CI container, the image is stale (rebuild it with build.sh): ${antwort.fehlt}`);
    }
    t.skip(`no Icecast available: ${antwort.fehlt}`);
    return null;
  }
  return { cache, binaer: antwort.binaer, version: antwort.version };
}

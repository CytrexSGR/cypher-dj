// Detects a core restart that the generation number does not show. A core without continuation (no state file, --ohne-zustand, crash-loop brake) starts
// at generation 0 and sends only /k/willkommen, never /e/neustart (net.cpp: /e/neustart only from generation 1 on). What still tells: the sample counter
// of /k/willkommen falls (it only grows inside one core life), or kern_version / protokoll differ from the last hello. No contract change.
// The class lives in public/core_leben.js so the page (stream.js) and the server share one implementation.
import { KernLeben } from '../../public/core_leben.js';

export { KernLeben };

/** For an area that keeps what one core life told it: true when this word starts another life (/e/neustart, another generation, or what KernLeben sees).
 *  The core answers EVERY keep-alive hello with /k/willkommen, so a greeting alone says nothing. False for every other address. */
export function kernLebenMelder(): (adresse: string, f: Record<string, unknown>) => boolean {
  const leben = new KernLeben();
  let generation: number | null = null;
  return (adresse, f) => {
    if (adresse !== '/k/willkommen' && adresse !== '/e/neustart') return false;
    const g = Number(f.generation);
    const neu = adresse === '/e/neustart' || leben.willkommen(f) || g !== generation;
    generation = g;
    return neu;
  };
}

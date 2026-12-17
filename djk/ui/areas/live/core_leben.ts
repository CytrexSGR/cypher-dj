// Detects a core restart that the generation number does not show. A core without continuation (no state file, --ohne-zustand, crash-loop brake) starts
// at generation 0 and sends only /k/willkommen, never /e/neustart (net.cpp: /e/neustart only from generation 1 on). What still tells: the sample counter
// of /k/willkommen falls (it only grows inside one core life), or kern_version / protokoll differ from the last hello. No contract change.
// The class lives in public/core_leben.js so the page (stream.js) and the server share one implementation.
export { KernLeben } from '../../public/core_leben.js';

// What a visitor reads while preparing tracks is not set up yet (`cypher-dj workshop`, djk/start/workshop_setup.py). The size is the one of
// djk/config/workshop.json, which the command prints too.
import fs from 'node:fs';
import path from 'node:path';

export const WORKSHOP_MB: number = (JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'config', 'workshop.json'), 'utf8')) as { download_mb: number }).download_mb;

/** The reason code of every refusal. */
export const WORKSHOP_MISSING = 'workshop_missing';

export const WORKSHOP_MISSING_TEXT = `Preparing tracks and stems needs a one-time setup: run  cypher-dj workshop  in a terminal (downloads about ${WORKSHOP_MB} MB), then try again.`;

/** MAKE STEMS on a deck while it cannot work: those four stems come from the GPU, and `cypher-dj workshop` sets up PyTorch for the CPU only. */
export const DECK_STEMS_GPU_TEXT = 'MAKE STEMS on a deck needs an NVIDIA GPU and its setup (INSTALL.md, With an NVIDIA GPU). Without them, split a clip in PRODUCTION on the CPU.';

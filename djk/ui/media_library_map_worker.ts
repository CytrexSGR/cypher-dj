// The worker of Mediathek.karteImHintergrund (GET /klaenge/karte): the two aggregations of karte() over the whole library take
// about 2.7 s of CPU on a 338 MB library, too long for the event loop of the page server. One run per worker.
import { parentPort, workerData } from 'node:worker_threads';
import { Mediathek } from './media_library.ts';

const { pfad, host } = workerData as { pfad: string; host: string };
parentPort!.postMessage(new Mediathek(pfad, host).karte());

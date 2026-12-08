// Child process of obs_client.test.mjs: connects the client to the fake, loses the server, closes the client. When any timer or socket of the client
// stays alive (the reconnect wait, a request timeout, the socket), this process does not end and the parent kills it after 8 s.
import { ObsClient } from '../../obs/client.ts';
import { fakeObs } from '../fakes/obs_ws.mjs';

const fake = await fakeObs();
const c = new ObsClient({ adresse: fake.adresse, passwort: () => null, timeoutMs: 5000, wartezeitenMs: [30000] });
c.on('getrennt', () => {});
await c.verbinde();
await c.anfrage('GetVersion');
const offen = c.anfrage('GetVersion');
await offen;
fake.kappe();                 // the client schedules a reconnect in 30 s
await new Promise((ok) => setTimeout(ok, 100));
c.schliesse();
await fake.stopp();
console.log('fertig');

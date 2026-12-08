// The source client of a target: the one place that chooses the protocol by the target type (Icecast PUT or Shoutcast v1).
import { IcecastQuelle } from './icecast.ts';
import type { Quelle, QuellKopf, QuellOptionen, QuellZugang } from './icecast.ts';
import { ShoutcastQuelle } from './shoutcast.ts';
import type { Ziel } from './target.ts';

/** A not yet connected source client for `ziel`; its `verbinde()` does the login. The Shoutcast client takes the password only (the user name is unused). */
export function macheQuelle(ziel: Ziel, zugang: QuellZugang, kopf: QuellKopf, opt: QuellOptionen = {}): Quelle {
  return ziel.typ === 'shoutcast' ? new ShoutcastQuelle(ziel, zugang, kopf, opt) : new IcecastQuelle(ziel, zugang, kopf, opt);
}

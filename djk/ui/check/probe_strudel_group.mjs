// Instance check of the group PLAY (plan 2026-12-04-strudel-common-bar, task 5). Not part of any suite; the coordinator runs it
// against a TEST instance (never the studio, port 47300 is refused):
//   node djk/ui/check/probe_strudel_group.mjs --seite http://127.0.0.1:52300 [--stroeme 1,2,5] [--runden 10]
// Per round: three distinct short patterns, one POST /strudel/gruppe (as andreas), then GET /strudel?strom=n of every stream until its
// status carries the round's group id or `verpasst` (2 s cap). A round is ok when every stream landed and all landing beats are equal
// and equal to the answer's ab_beat. Waits one bar between rounds. Exit 0 when every round is ok, else 1.
import { parseArgs } from 'node:util';

const { values: opt } = parseArgs({ options: { seite: { type: 'string' }, stroeme: { type: 'string', default: '1,2,5' }, runden: { type: 'string', default: '10' } } });
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const nutzung = 'usage: node probe_strudel_group.mjs --seite <page url of a test instance> [--stroeme 1,2,5] [--runden 10]';

if (!opt.seite) { console.error(nutzung); process.exit(2); }
let basis;
try { basis = new URL(opt.seite); } catch { console.error(`bad --seite: ${opt.seite}\n${nutzung}`); process.exit(2); }
const port = Number(basis.port || (basis.protocol === 'https:' ? 443 : 80));
if (port === 47300) { console.error('refused: port 47300 is the studio; use a test instance'); process.exit(2); }
const stroeme = opt.stroeme.split(',').map((s) => Number(s.trim()));
const runden = Number(opt.runden);
if (!stroeme.length || stroeme.some((s) => !Number.isInteger(s) || s < 1) || new Set(stroeme).size !== stroeme.length || stroeme.length > 8) {
  console.error(`bad --stroeme: ${opt.stroeme}`); process.exit(2);
}
if (!Number.isInteger(runden) || runden < 1) { console.error(`bad --runden: ${opt.runden}`); process.exit(2); }
const URL_BASIS = `${basis.protocol}//${basis.host}`;

// Even rounds start with the first pair, odd rounds with the second: the text of a stream always changes from round to round.
const trommel = ['s("bd*4")', 's("bd*2 hh*2")'];
const note = ['note("c2 e2")', 'note("c2 g2")'];
const muster = (strom, runde) => (strom <= 3 ? trommel : note)[(runde + strom) % 2];

async function sende(weg, koerper) {
  const r = await fetch(URL_BASIS + weg, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(koerper) });
  return { code: r.status, j: await r.json().catch(() => null) };
}
const lies = async (strom) => (await (await fetch(`${URL_BASIS}/strudel?strom=${strom}`)).json()).status ?? null;

const fehler = [];
for (let runde = 1; runde <= runden; runde++) {
  const a = await sende('/strudel/gruppe', { muster: stroeme.map((strom) => ({ strom, text: muster(strom, runde) })) });
  if (a.code !== 200 || !a.j?.ok) {
    console.log(`round ${runde}: refused ${a.code} ${JSON.stringify(a.j)}`);
    fehler.push(runde); await warte(1000); continue;
  }
  const { gruppe, ab_beat: ziel, takt } = a.j;
  const stand = {}, ab = Date.now();
  for (const strom of stroeme) {
    let st = null;
    while (Date.now() - ab < 2000) {   // the server already waited for the landing beat; 2 s cap from its answer
      st = await lies(strom);
      if (st?.gruppe === gruppe || st?.verpasst?.gruppe === gruppe) break;
      await warte(25);
    }
    stand[strom] = st?.gruppe === gruppe ? { ab: st.ab_beat } : st?.verpasst?.gruppe === gruppe ? { verpasst: true } : { offen: true };
  }
  const beats = stroeme.map((s) => stand[s].ab);
  const gleich = beats.every((b) => b !== undefined && b === ziel);
  const marke = gleich ? 'ok' : stroeme.some((s) => stand[s].verpasst) ? 'MISSED' : 'UNEQUAL';
  console.log(`round ${runde}: gruppe ${gruppe} ab_beat ${ziel} bar ${takt} · ${stroeme.map((s) => `${s}:${stand[s].ab ?? (stand[s].verpasst ? 'verpasst' : 'offen')}`).join(' ')} · ${marke}`);
  if (!gleich) fehler.push(runde);
  const lage = await (await fetch(`${URL_BASIS}/lage`)).json().catch(() => null);
  const bpm = lage?.bpm ?? lage?.tempo ?? 120;
  const proTakt = lage?.taktart ?? 4;
  await warte(Math.min(4000, (proTakt * 60000) / (typeof bpm === 'number' && bpm > 0 ? bpm : 120)));   // one bar
}
console.log(fehler.length ? `${runden - fehler.length}/${runden} equal, failing rounds: ${fehler.join(', ')}` : `${runden}/${runden} equal`);
process.exit(fehler.length ? 1 : 0);

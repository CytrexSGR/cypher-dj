// The chip row of one strip as data: four cells in playing order, each free or holding an effect (or its tail), the texts of a chip and the sources of
// the effect picker. No DOM. Snapshot fields read: geladen {slot: graph}, regler {path: value}, graphen [{name, art, latenz, anzeige?, verborgen?}],
// latenzMax {place: samples}, chain (chain_state.js), now (ms).
import { chainSlotOf, CHAIN_NUMBERS, slotName, orderDecode, orderRow, onRow, mixRow } from '../chain_names.js';
import { CHAIN_REPORT_MS, TAIL_GRACE_MS } from './chain_state.js';
import { knownTitle, shortTitle, deviceTip } from '../device_names.js';
import { CHAIN_ROWS, chainRowLine } from './chain_rows.js';

const KEIN_STAND = { reports: {}, overload: {}, tails: {} };

/** { strip, order: slot numbers in playing order, cells: one per position }. A cell: { pos (1-based), slot, id, graph ('' = none), name (graph, or the
 *  one ringing out), state: 'empty'|'on'|'off'|'asleep'|'leaving'|'protected', on, mix, asleep, leaving, cost (per cent or null), overload, first (the
 *  first free cell) }. */
export function chainOf(stand, strip) {
  const regler = stand?.regler ?? {}, chain = stand?.chain ?? KEIN_STAND, now = stand?.now ?? Date.now();
  const order = orderDecode(regler[orderRow(strip)] ?? 0);
  let frei = false;
  const cells = order.map((slot, i) => {
    const id = slotName(strip, slot), graph = stand?.geladen?.[id] ?? '';
    const r = chain.reports[id], fresh = r && now - r.at < CHAIN_REPORT_MS ? r : null, tail = chain.tails[id];
    const tailing = !graph && (!!fresh?.leaving || (!!tail && now - tail.at < TAIL_GRACE_MS && !(fresh && fresh.at > tail.at)));
    const on = (regler[onRow(id)] ?? 1) >= 0.5, asleep = !!(graph && fresh?.asleep);
    const overload = graph && !on ? chain.overload[id] ?? null : null;
    const state = !graph ? (tailing ? 'leaving' : 'empty') : !on ? (overload ? 'protected' : 'off') : asleep ? 'asleep' : 'on';
    const first = state === 'empty' && !frei;
    if (first) frei = true;
    return { pos: i + 1, slot, id, graph, name: graph || (tailing ? tail?.name ?? 'tail' : ''), state, on, mix: regler[mixRow(id)] ?? 1, asleep,
      leaving: tailing || !!(graph && fresh?.leaving), cost: graph && fresh ? fresh.cost : null, overload, first };
  });
  return { strip, order, cells };
}

/** The name on a chip: the short title of the graph (the tooltip carries title and file name); a graph the server never named shows its file name
 *  without the effect prefix. */
export const chipLabel = (name) => { const t = knownTitle(name); return t === null ? String(name ?? '').replace(/^fx-/, '') : shortTitle(t); };

const GESTEN = 'click: open · dot: on/off · drag: reorder · right click or hold: replace, remove';
/** The title of a filled cell: the one place where numbers in per cent stand (they show under the pointer). */
export function cellTitle(cell) {
  const kopf = `${deviceTip(cell.name)} · position ${cell.pos} · ${cell.id}`;
  if (cell.state === 'leaving') return `${kopf} · taken out, its tail is ringing out · click: load a new effect here`;
  const teile = [kopf];
  if (cell.state === 'protected') teile.push(`switched off by the overload protection: it took ${Math.round(cell.overload.cost)} % of the audio period while the whole callback took ${Math.round(cell.overload.load)} %; the dot switches it on again`);
  else if (cell.state === 'off') teile.push('off (its input is closed, the tail rings out)');
  else if (cell.state === 'asleep') teile.push('asleep: silent, not computed');
  else teile.push('on');
  teile.push(`mix ${Math.round(cell.mix * 100)} %`);
  if (cell.cost !== null) teile.push(`${cell.cost} % of the audio period`);
  if (cell.leaving) teile.push('the effect before it is still ringing out');
  teile.push(GESTEN);
  return teile.join(' · ');
}

/** The sources of the picker (instrument_choice.js) for the slot `id`: Recent (the names in `recent` that fit here), all effects by name, and the devices
 *  that do not fit, each with the reason. The room is the latency the chain may hold minus what its other slots hold already. */
export function effectSources(stand, id, recent) {
  const { strip } = chainSlotOf(id) ?? { strip: id };
  const benannt = (g) => g.titel ?? knownTitle(g.name) ?? g.anzeige ?? chipLabel(g.name);
  const effekte = (stand?.graphen ?? []).filter((g) => g && g.art === 'effekt').sort((a, b) => benannt(a).localeCompare(benannt(b)));
  const latenz = new Map(effekte.map((g) => [g.name, g.latenz ?? 0]));
  const andere = CHAIN_NUMBERS.map((n) => slotName(strip, n)).filter((x) => x !== id).reduce((sum, x) => sum + (latenz.get(stand?.geladen?.[x]) ?? 0), 0);
  const platz = stand?.latenzMax?.[id] ?? stand?.latenzMax?.[strip];
  const passt = (g) => !g.latenz || platz === undefined || g.latenz + andere <= platz;
  const eintrag = (g) => ({ name: g.name, text: benannt(g), ...(g.verborgen ? { verborgen: true } : {}), ...(g.card_line ? { card_line: g.card_line } : {}) });
  const gehen = effekte.filter(passt).map(eintrag);
  const zuletzt = recent.map((n) => gehen.find((e) => e.name === n)).filter(Boolean);
  const nicht = effekte.filter((g) => !passt(g)).map((g) => {
    const grund = `latency ${g.latenz} samples, ${Math.max(0, platz - andere)} left in this chain`;
    return { ...eintrag(g), text: `${benannt(g)} (${grund})`, grund };
  });
  const abschnitt = (sid, name, eintraege) => (eintraege.length ? [{ id: sid, name, eintraege }] : []);
  // the ready rows (chain_rows.js) whose devices all exist here and fit the latency of the strip; one of them replaces the whole chain, so they start
  // closed and come last in a search
  const da = new Set(effekte.map((g) => g.name));
  const fits = (r) => r.slots.every((s) => da.has(s.graph)) && (platz === undefined || r.slots.reduce((sum, s) => sum + latenz.get(s.graph), 0) <= platz);
  const reihen = chainSlotOf(id) ? CHAIN_ROWS.filter(fits).map((r) => ({ name: `row:${r.id}`, row: r.id, text: chainRowLine(r) })) : [];
  const zeilen = abschnitt('rows', 'Whole rows: replaces the chain', reihen).map((a) => ({ ...a, zu: true, nachSuche: true }));
  return { eintraege: [], zusatz: [...abschnitt('recent', 'Recent', zuletzt), ...zeilen, ...abschnitt('effects', 'Effects', gehen), ...abschnitt('blocked', 'Not possible here', nicht)] };
}

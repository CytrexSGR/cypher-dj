// What the chip row of the live dock does: pick an effect for a slot (the shared picker with search), switch, mix, reorder, remove, open the device.
// On and mix are ordinary control rows (POST /regler, like every control of the page), order and remove go through POST /graph/chain, loading through
// POST /graph with the slot name (waehleGraph). A switch and a new order show at once and go back when the server refuses them.
// ctx = the live dock's (host.js): { host, stand(), tick() }.
import { zustand, postJson, melde } from '../page_state.js';
import { waehleGraph, graphenGeladen } from '../graphs_view.js';
import { oeffneInstrumentWahl } from '../instrument_choice.js';
import { onRow, mixRow, orderRow, orderEncode, moveInOrder, stripOfSlot } from '../chain_names.js';
import { effectSources, chipLabel } from './chain_model.js';
import { chainRowById, chainRowHands } from './chain_rows.js';
import { chainState } from './chain_state.js';
import { effektFlaeche } from './graph.js';

const MIX_MS = 40;   // the latest value per row, every 40 ms (as the strip sliders)
const RECENT_KEY = 'djk-effect-recent', RECENT_MAX = 6;
export const EFFECT_TEXTS = { search: 'Search effects', title: 'Choose an effect', list: 'Effects', noMatch: 'No effect matches', none: 'No effects', axis: false };

function recent() {
  try { const x = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]'); return Array.isArray(x) ? x.filter((n) => typeof n === 'string') : []; } catch { return []; }
}
function remember(name) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([name, ...recent().filter((n) => n !== name)].slice(0, RECENT_MAX))); } catch { /* without storage: no Recent */ }
}

/** POST and say why when the server or the core refuses; returns whether it was taken. */
async function send(path, body, what) {
  let r;
  try { r = await postJson(path, body); } catch (e) { melde(`Page server unreachable: ${e.message}`, true); return false; }
  window.djkGesendet?.push({ chain: body, code: r.code, antwort: r.j });
  if (!r.ok) { melde(`${what} refused: ${r.j?.text ?? r.j?.fehler ?? r.code}`, true); return false; }
  if (r.j?.quittung?.status === 6) { melde(`${what} refused: ${r.j.quittung.grund}`, true); return false; }
  return true;
}

const waiting = new Map();   // mix row -> { value, timer }
function sendMix(pfad, value) {
  const x = waiting.get(pfad);
  if (x) { x.value = value; return; }
  const neu = { value, timer: null };
  waiting.set(pfad, neu);
  neu.timer = setTimeout(() => { waiting.delete(pfad); send('/regler', { pfad, nach: neu.value, ab: 'jetzt' }, 'Effect mix'); }, MIX_MS);
}

export function chainActions(ctx) {
  /** Write a row and show it at once; put the old value back when it is refused. */
  async function show(pfad, value, path, body, what) {
    const before = zustand.regler[pfad];
    zustand.regler[pfad] = value;
    ctx.tick();
    if (await send(path, body, what)) return;
    if (before === undefined) delete zustand.regler[pfad]; else zustand.regler[pfad] = before;
    ctx.tick();
  }

  function pick(cell, anchor) {
    const sources = effectSources(ctx.stand(), cell.id, recent());
    if (!sources.zusatz.length) { melde('No effect graph to load here', true); return; }
    const r = anchor.getBoundingClientRect();
    oeffneInstrumentWahl({
      ...sources, texte: EFFECT_TEXTS, behalte: graphenGeladen[cell.id] || undefined, x: r.left, y: r.bottom,
      beiWahl: async (e) => {
        if (e.row) {   // a ready row: the whole chain of this strip
          // once it is loaded, say what the two hands do: the picker line that named them is closed by now
          if (await send('/graph/chain', { channel: stripOfSlot(cell.id), row: e.row }, 'Row')) melde(chainRowHands(chainRowById(e.row)));
          ctx.tick();
          return;
        }
        if (e.grund) { melde(`${chipLabel(e.name)} does not fit here: ${e.grund}`, true); return; }
        remember(e.name);
        await waehleGraph(cell.id, e.name);
        ctx.tick();
      },
    });
  }

  const actions = {
    add: pick,
    // a chip whose effect is only ringing out offers the picker: a new effect goes into its slot
    open: (cell, anchor) => (cell.graph ? effektFlaeche(ctx, cell.id, anchor) : pick(cell, anchor)),
    power(cell) {
      if (!cell.graph) return;
      const on = cell.on ? 0 : 1;
      if (on) delete chainState.overload[cell.id];
      show(onRow(cell.id), on, '/regler', { pfad: onRow(cell.id), nach: on, ab: 'jetzt' }, 'Effect switch');
    },
    mix(cell, value) {
      if (!cell.graph) return;
      zustand.regler[mixRow(cell.id)] = value;
      sendMix(mixRow(cell.id), value);
    },
    move(chain, from, to) {
      const order = moveInOrder(chain.order, from, to);
      show(orderRow(chain.strip), orderEncode(order), '/graph/chain', { channel: chain.strip, order }, 'New order');
    },
    async remove(cell) {
      if (!cell.graph) return;
      await send('/graph/chain', { channel: stripOfSlot(cell.id), slot: cell.slot, remove: true }, 'Remove');
      ctx.tick();
    },
    menu(cell, x, y) {
      if (!cell.graph) return;
      const anchor = { getBoundingClientRect: () => ({ left: x, bottom: y, top: y }) };
      // the menu belongs to the effect it was opened on: once the agent has put another one there, its keys do nothing to that one
      const same = (fn) => () => {
        if (graphenGeladen[cell.id] === cell.graph) fn();
        else melde(`${chipLabel(cell.graph)} is no longer in this slot: nothing changed`, true);
      };
      ctx.host.oeffneMenue([
        { text: 'Replace…', aktion: same(() => pick(cell, anchor)) },
        { text: 'Remove', aktion: same(() => actions.remove(cell)) },
      ], x, y);
    },
  };
  return actions;
}

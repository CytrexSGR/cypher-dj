// Settings page, building blocks section (settings plan task 15). Own module: it only touches #einst-bausteine.
// GET /bausteine gives the blocks with their measured cost (the answer takes about two seconds: CPU is measured over that time),
// POST /bausteine/<id> switches one, the autostart switch of a block is the registry entry it names (GET and PUT /einstellungen).
const NAECHSTE_MS = 15000;

export const ramText = (b) => (b === null || b === undefined ? '–' : b < 1048576 ? `${Math.max(b > 0 ? 1 : 0, Math.round(b / 1024))} KiB` : `${(b / 1048576).toFixed(b < 104857600 ? 1 : 0)} MiB`);
export const cpuText = (c) => (c === null || c === undefined ? '–' : `${c.toFixed(1)} %`);
const AN = ['1', 'true', 'on', 'yes'];
export const autostartAn = (x) => (x ? AN.includes(String(x.wert ?? (x.vorgabe === true ? '1' : '0')).toLowerCase()) : false);
const ARTEN = [
  ['schaltbar', 'Switchable', 'Switch these off when you do not use them. They stop and start while the studio runs.'],
  ['fest', 'Always on', 'The studio needs these to run.'],
  ['bei_bedarf', 'On demand', 'These start when a job needs them and end by themselves.'],
];

export function baueBausteine({ doc, sek, api, zeit = { setze: (f, ms) => setTimeout(f, ms) } }) {
  const el = (tag, o = {}, ...kinder) => {
    const e = doc.createElement(tag);
    if (o.klasse) e.className = o.klasse;
    if (o.text !== undefined) e.textContent = o.text;
    for (const [k, v] of Object.entries(o.eig ?? {})) e[k] = v;
    for (const [k, v] of Object.entries(o.attr ?? {})) e.setAttribute(k, v);
    for (const [n, f] of Object.entries(o.auf ?? {})) e.addEventListener(n, f);
    e.append(...kinder.filter(Boolean));
    return e;
  };
  const fehler = new Map();    // block id -> last refusal text
  let stand = null;            // last GET /bausteine
  let eintraege = [];          // the registry entries (autostart)
  let beschaeftigt = new Set();
  let geladen = false;

  const okAntwort = (r) => r.code >= 200 && r.code < 300 && r.j?.ok !== false;
  const text = (r) => (r.j?.text ? `${r.j.text}${r.j.detail && !/^[a-z_]+$/.test(r.j.detail) ? ` (${r.j.detail})` : ''}` : `The request failed (${r.code}).`);

  async function schalte(b, an) {
    beschaeftigt.add(b.id); zeichne();
    const r = await api.post(`/bausteine/${encodeURIComponent(b.id)}`, { an });
    beschaeftigt.delete(b.id);
    if (okAntwort(r)) fehler.delete(b.id); else fehler.set(b.id, text(r));
    await lade();
  }
  async function autostart(b, an) {
    const x = eintraege.find((e) => e.id === b.autostart);
    const r = await api.put(`/einstellungen/${encodeURIComponent(b.autostart)}`, { wert: an });
    if (okAntwort(r)) fehler.delete(b.id); else fehler.set(b.id, text(r));
    void x;
    await lade();
  }

  function zeile(b) {
    const laeuft = b.zustand === 'an', schaltbar = b.art === 'schaltbar', sperre = beschaeftigt.has(b.id);
    const z = el('div', { klasse: 'baustein', attr: { 'data-baustein': b.id, 'data-zustand': b.zustand, 'data-art': b.art } });
    const kopf = el('div', {},
      el('div', { klasse: 'titel', text: b.titel }),
      b.hilfe ? el('div', { klasse: 'hilfe', text: b.hilfe }) : null);
    const schalter = schaltbar
      ? el('label', { klasse: 'schalter' }, el('input', { eig: { type: 'checkbox', checked: laeuft, disabled: sperre || !!b.gesperrt }, attr: { 'aria-label': `${b.titel} running`, 'data-rolle': 'baustein-schalter' }, auf: { change: (e) => schalte(b, e.target.checked) } }), el('span', { text: sperre ? 'working' : laeuft ? 'on' : 'off' }))
      : el('span', { klasse: `zustand ${laeuft ? 'an' : 'aus'}`, text: laeuft ? 'running' : 'idle' });
    const kosten = el('div', { klasse: 'kosten', attr: { 'aria-label': 'cost' } },
      el('span', { klasse: 'ram', text: laeuft ? ramText(b.ram_bytes) : '–', attr: { title: 'Memory in use' } }),
      el('span', { klasse: 'cpu', text: laeuft ? cpuText(b.cpu_prozent) : '–', attr: { title: 'Processor time, one core = 100 %' } }));
    z.append(kopf, schalter, kosten);
    if (schaltbar && b.autostart) {
      const x = eintraege.find((e) => e.id === b.autostart);
      if (x) z.append(el('label', { klasse: 'autostart' }, el('input', { eig: { type: 'checkbox', checked: autostartAn(x), disabled: !!x.gesperrt }, attr: { 'aria-label': `${b.titel} starts with the studio`, 'data-rolle': 'autostart' }, auf: { change: (e) => autostart(b, e.target.checked) } }), el('span', { text: 'with the studio' })));
    }
    const ax = b.autostart ? eintraege.find((e) => e.id === b.autostart) : null;
    const grund = b.gesperrt ?? ax?.gesperrt ?? null;
    if (grund) z.append(el('div', { klasse: 'sperre', text: grund }));
    z.append(el('div', { klasse: 'zeilenfehler', text: fehler.get(b.id) ?? '', attr: { role: 'alert' } }));
    return z;
  }

  function zeichne() {
    if (!stand) return;
    sek.hidden = false;
    sek.textContent = '';
    sek.append(el('h2', { text: 'Building blocks' }),
      el('p', { klasse: 'hilfe', text: 'What the studio runs and what it costs right now. Memory is measured per block; processor time over the last two seconds.' }),
      el('div', { klasse: 'summe', attr: { 'data-rolle': 'summe' } }, el('span', { text: 'Total' }), el('span', { klasse: 'ram', text: ramText(stand.summe.ram_bytes) }), el('span', { klasse: 'cpu', text: cpuText(stand.summe.cpu_prozent) })));
    for (const [art, titel, hilfe] of ARTEN) {
      const liste = stand.bausteine.filter((b) => b.art === art);
      if (!liste.length) continue;
      sek.append(el('h3', { text: titel }), el('p', { klasse: 'hilfe', text: hilfe }), ...liste.map(zeile));
    }
    if (stand.bausteine.every((b) => b.ram_bytes === null)) sek.append(el('p', { klasse: 'hilfe', text: 'Memory and processor time are not measured on this system (systemd accounting is off).' }));
  }

  async function lade() {
    const [b, e] = await Promise.all([api.get('/bausteine'), api.get('/einstellungen')]);
    if (okAntwort(e)) eintraege = e.j?.eintraege ?? eintraege;
    if (!okAntwort(b)) {
      if (!geladen) { sek.hidden = false; sek.textContent = ''; sek.append(el('h2', { text: 'Building blocks' }), el('p', { klasse: 'zeilenfehler', text: text(b), attr: { role: 'alert' } })); }
      return false;
    }
    stand = b.j; geladen = true;
    zeichne();
    return true;
  }
  function fortlaufend(sichtbar) {
    const schritt = async () => { if (sichtbar()) await lade(); zeit.setze(schritt, NAECHSTE_MS); };
    zeit.setze(schritt, NAECHSTE_MS);
  }
  return { lade, zeichne, fortlaufend };
}

async function rufe(methode, pfad, body) {
  try {
    const r = await fetch(pfad, { method: methode, cache: 'no-store', ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
    let j = null;
    try { j = await r.json(); } catch { /* an answer without a body */ }
    return { code: r.status, j };
  } catch { return { code: 0, j: null }; }
}

function boot() {
  const d = globalThis.document, sek = d.getElementById('einst-bausteine');
  if (!sek) return;
  const s = baueBausteine({ doc: d, sek, api: { get: (p) => rufe('GET', p), put: (p, b) => rufe('PUT', p, b), post: (p, b) => rufe('POST', p, b ?? {}) } });
  s.lade();
  s.fortlaufend(() => !d.hidden && !d.activeElement?.matches?.('input, select'));
}

if (typeof globalThis.document?.getElementById === 'function') boot();

// Settings page, the section of the optional add-on cypher-vision. Own module: it only touches #einst-stage.
// GET /stage is read when the section is opened, after START or STOP, and when the page comes back to the front with the section open. No timer.
const WHAT = 'cypher-vision is a visual stage for this studio: it draws moving pictures from what is playing, for a projector or a stream. cypher-dj is complete without it.';

/** What the names of cypher-vision mean; a name that is not here is shown as it is. */
const LABELS = {
  insel: 'Island', hoehle: 'Cave', unterwasser: 'Deep sea', halle: 'Factory', dach: 'Rooftop',
  none: 'none', club: 'Club', dachgarten: 'Roof garden', flut: 'Under water', maschinen: 'Machines', orbit: 'Space', trommeln: 'Stones and drums',
};

export function baueStage({ doc, box, api }) {
  const el = (tag, o = {}, ...children) => {
    const e = doc.createElement(tag);
    if (o.klasse) e.className = o.klasse;
    if (o.text !== undefined) e.textContent = o.text;
    for (const [k, v] of Object.entries(o.eig ?? {})) e[k] = v;
    for (const [n, f] of Object.entries(o.auf ?? {})) e.addEventListener(n, f);
    e.append(...children.filter(Boolean));
    return e;
  };
  let state = null, error = '', busy = false;

  async function load() {
    const r = await api.get('/stage');
    if (r.code === 200) state = r.j; else error = `The state could not be read (${r.code}).`;
    draw();
  }
  async function act(action) {
    busy = true; error = ''; draw();
    const r = action === 'start' ? await api.post('/stage/start') : action === 'stop' ? await api.post('/stage/stop') : await api.post('/stage/show', action);
    busy = false;
    if (r.code === 200) { state = r.j; draw(); return; }
    error = r.j?.text ?? `The request failed (${r.code}).`;
    await load();
  }
  const button = (text, action) => el('button', { klasse: 'taste', text, eig: { type: 'button', disabled: busy }, auf: { click: () => act(action) } });
  const line = (text, klasse = 'hilfe') => el('p', { klasse, text });

  /** A choice of names; picking one sends it at once. */
  const choice = (label, name, names, now) => el('label', { klasse: 'hilfe', text: `${label} ` }, el('select', {
    eig: { disabled: busy, name: `stage-${name}` }, auf: { change: (e) => act({ [name]: e.target.value }) },
  }, ...names.map((n) => el('option', { text: LABELS[n] ?? n, eig: { value: n, selected: n === now } }))));
  /** What the open windows say they draw. */
  const seen = (views) => {
    if (!views.length) return 'No window shows it yet.';
    const v = views[0], what = LABELS[v.set ?? v.world] ?? v.set ?? v.world ?? 'the stage';
    return `${views.length === 1 ? 'One window shows' : `${views.length} windows show`} it: ${what}${v.fps === null ? '' : `, ${Math.round(v.fps)} pictures a second`}.`;
  };

  function content() {
    if (!state) return [];
    const version = state.version ? ` (version ${state.version})` : '';
    if (state.state === 'absent') return [
      line(WHAT),
      state.repository
        ? el('p', { klasse: 'hilfe' }, el('a', { text: 'Repository of cypher-vision', eig: { href: state.repository, target: '_blank', rel: 'noopener' } }))
        : line('It is not published yet.'),
      line(`${state.repository ? 'To install it, get' : 'Once it is, you get'} the repository and run its install.sh. cypher-dj downloads nothing itself.`),
    ];
    if (state.state === 'unreadable') return [line('cypher-vision is installed, but its status could not be read. Update it with its own install.sh, or run "cypher-vision status" in a terminal to see why.')];
    if (state.state === 'stopped') return [line(`Installed${version}, not running.`), el('div', { klasse: 'stage-tasten' }, button('START', 'start'))];
    const connected = state.studio_connected === true ? ' It is connected to the studio.' : state.studio_connected === false ? ' It is not connected to the studio yet.' : '';
    return [
      line(`Running${version}${state.port ? ` on port ${state.port}` : ''}.${connected}`),
      state.url ? el('p', { klasse: 'hilfe' }, el('a', { text: 'Open the stage', eig: { href: state.url, target: '_blank', rel: 'noopener' } })) : null,
      state.sets?.length ? line(seen(state.views ?? [])) : null,
      state.sets?.length ? el('div', { klasse: 'stage-tasten' },
        choice('World', 'world', state.worlds, state.show?.world),
        state.show?.world === 'insel' ? choice('Set', 'set', ['none', ...state.sets], state.show?.set ?? 'none') : null) : null,
      el('div', { klasse: 'stage-tasten' }, button('STOP', 'stop')),
    ];
  }
  function draw() {
    box.replaceChildren(...content().filter(Boolean), ...(busy ? [line('working')] : []), ...(error ? [line(error, 'meldung fehler')] : []));
  }
  return { load };
}

function boot() {
  const section = document.getElementById('einst-stage'), box = document.getElementById('einst-stage-inhalt');
  if (!section || !box) return;
  const call = async (path, options) => {
    try {
      const r = await fetch(path, options);
      return { code: r.status, j: await r.json() };
    } catch { return { code: 0, j: null }; }
  };
  const post = (p, body = {}) => call(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const stage = baueStage({ doc: document, box, api: { get: (p) => call(p), post } });
  const read = () => { if (section.open) void stage.load(); };
  section.addEventListener('toggle', read);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') read(); });
}
if (typeof globalThis.document?.getElementById === 'function') boot();

// PRODUCTION: the core refused the playback of the open project (GET /proj/aktuell, kern.nicht_geladen). Without a word the page would show "playing"
// over silence, so a note with the reason lies over the arrangement until a playback of this project is loaded, and the core state says it too.
// Pure part first (tested without a browser), then the binding.
export const NOT_LOADED_STATE = 'project not loaded';

export function notLoadedText(n) {
  const head = n.silent ? 'This project is silent: the core could not load it.'
    : 'The core could not load the last change: it still plays the version before it, or nothing.';
  const who = (u) => (String(u.spur).startsWith('insert ') ? 'an insert effect' : `track "${u.spur}"`);
  const causes = (n.ursachen ?? []).map((u) => (!u.kit ? `The sound file ${u.datei} of ${who(u)} is missing.`
    : `${u.datei ? `The sound file ${u.datei} in the kit "${u.kit}"` : `The kit "${u.kit}"`} of ${who(u)} is missing or damaged.`));
  if (causes.length) return `${head} ${[...new Set(causes)].join(' ')}`;
  return `${head} ${n.kern_grund === 'datei_fehlt' ? 'An audio file of the project is missing.' : 'The reason is in the log of the core.'}`;
}

export function bindeCoreRefusal(ctx) {
  const { st, wurzel } = ctx;
  const note = document.createElement('p');
  note.className = 'p-refused'; note.dataset.p = 'refused'; note.setAttribute('role', 'alert'); note.hidden = true;
  wurzel.querySelector('.p-arr').append(note);
  ctx.beimProjekt.push(() => {
    const n = st.projekt ? st.notLoaded : null;
    note.hidden = !n;
    note.textContent = n ? notLoadedText(n) : '';
  });
}

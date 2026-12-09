// A module is being created or opened: the server answers only after it closed the project that was open (it saves the plugin state of that
// project first, which can take a few seconds), so the page shows no module meanwhile. TO TRACK must not be dead for that time: it is usable
// as soon as the request is out, and the click waits for the module (ctx.warteAufModul, set by werkbank.js) and then runs once.
export const ENTSTEHT_TITEL = 'The module is being created. The track is added as soon as it stands.';

// disabled state of a TO TRACK button: a module stands, or one is on its way, and no request of this tab runs
export const spurGesperrt = (st, macht) => (!st.projekt && !st.entsteht) || macht;

// title of a TO TRACK button
export const spurTitel = (st, normal, keinModul) => (st.projekt ? normal : st.entsteht ? ENTSTEHT_TITEL : keinModul);

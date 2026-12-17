// Opens the guided first start (settings plan task 12): when the page server says there is no marker and no music source, this studio page goes to the
// settings page in guide mode. A quiet page (?erststart=0), a failed or foreign answer never opens it.
if (!/[?&]erststart=0\b/.test(location.search)) {
  fetch('/einstellungen/erststart', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => { if (j?.zeigen === true) location.assign('einstellungen/index.html?erststart=1'); })
    .catch(() => {});
}

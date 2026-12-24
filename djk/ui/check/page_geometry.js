// The geometry record of a page, run in Chrome. Classic script: no import, no export (like layout_check.js).
// For every rendered element of the body (it has a box) it gives a key and the rectangle. The key is the tag, the id, the sorted data-* attributes
// with their values, the sorted classes and the index among the elements of the same key in document order. Two pages are the same page when
// both lists hold the same keys and the same rectangles. Rectangles are rounded to 0.01 px.
// Usage in the page: seitenGeometrie(document) returns [[key, left, top, width, height], ...] in document order.
function seitenGeometrie(doc) {
  const ohne = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TITLE', 'NOSCRIPT', 'TEMPLATE']);
  const rund = (n) => Math.round(n * 100) / 100;
  const gesehen = new Map();
  const aus = [];
  for (const e of Array.from(doc.body.querySelectorAll('*'))) {
    if (ohne.has(e.tagName.toUpperCase()) || e.getClientRects().length === 0) continue;
    const daten = Array.from(e.attributes).filter((a) => a.name.indexOf('data-') === 0).map((a) => a.name + '=' + a.value).sort().join(',');
    const klassen = (e.getAttribute('class') || '').split(/\s+/).filter(Boolean).sort().join('.');
    const basis = e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (daten ? '[' + daten + ']' : '') + (klassen ? '.' + klassen : '');
    const nr = gesehen.get(basis) || 0;
    gesehen.set(basis, nr + 1);
    const r = e.getBoundingClientRect();
    aus.push([basis + '~' + nr, rund(r.left), rund(r.top), rund(r.width), rund(r.height)]);
  }
  return aus;
}

// A small Surge patch file (.fxp) for tests: the fxp header, the "sub3" patch header, an XML with a global volume and, on demand,
// bytes standing for wavetable data. Not a sound Surge would play; the store, the routes and the plans only look at its bytes.
export function surgePatch({ volume = 0, cutoff = 3, wellen = 0 } = {}) {
  const xml = Buffer.from(`<?xml version="1.0" ?><patch revision="20"><parameters><volume type="2" value="${volume.toFixed(6)}" />`
    + `<a_filter1_cutoff type="2" value="${cutoff}" /></parameters></patch>`);
  const kopf = Buffer.alloc(32);
  kopf.write('sub3', 0, 'latin1'); kopf.writeUInt32LE(xml.length, 4); kopf.writeUInt32LE(wellen, 8);
  return Buffer.concat([kopf, xml, Buffer.alloc(wellen, 7)]);
}

export function surgeFxp(opt = {}) {
  const patch = surgePatch(opt), kopf = Buffer.alloc(60);
  kopf.write('CcnK', 0, 'latin1'); kopf.writeUInt32BE(52 + patch.length, 4); kopf.write('FPCh', 8, 'latin1'); kopf.writeUInt32BE(1, 12);
  kopf.write('cjs3', 16, 'latin1'); kopf.writeUInt32BE(1, 20); kopf.writeUInt32BE(1, 24); kopf.write(opt.name ?? 'Test', 28, 'latin1');
  kopf.writeUInt32BE(patch.length, 56);
  return Buffer.concat([kopf, patch]);
}

export const BESCHR_SURGE = { art: 'bass', unterart: 'acid', charakter: ['warm'], genre: ['techno'], einsatz: ['drop'], energie: 3, text: 'A Surge test sound.' };

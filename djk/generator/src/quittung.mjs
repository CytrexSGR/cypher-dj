// What the log says about /erz/quittung (INTERFACES §4.8): events that came late and events that found the stream's queue full are
// different faults with different remedies. A core built before `voll` sends one value less: then only the late line can come.
export function lossLines(werte) {
  const [, sendung, , , , late, , full] = werte;
  const lines = [];
  if (late > 0) lines.push(`shipment ${sendung}: ${late} events late`);
  if (full > 0) lines.push(`shipment ${sendung}: ${full} events did not fit into the stream's full queue and were not played: `
    + 'use fewer events in this stream or split the part over two streams');
  return lines;
}

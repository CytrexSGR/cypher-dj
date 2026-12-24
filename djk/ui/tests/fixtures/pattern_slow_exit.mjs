// Stand-in for generator/djk-muster on a loaded computer: with "written" in the pattern it stores it and then takes too long to end,
// without it it takes too long before it stores anything.
import fs from 'node:fs';
const text = fs.readFileSync(0, 'utf8');
if (text.includes('written')) fs.writeSync(1, 'djk-muster: geschrieben\n');
setInterval(() => {}, 1000);

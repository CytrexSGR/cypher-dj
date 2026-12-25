// First module script of the DJ page: builds the places, strips and heads from the pult table before the other modules look them up (plan U2).
import { SEITE } from './page_layout.js';
import { baueSeite } from './page_build.js';
import { ladeFelder, bindeBank } from './bank_switch.js';
import { platzFensterAn, schuetzeSpeicher } from './platz_target.js';

if (platzFensterAn) schuetzeSpeicher();   // a window of one place never writes the view of the main page (before anything writes)
baueSeite(document, SEITE, ladeFelder());
bindeBank(document);

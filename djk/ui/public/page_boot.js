// First module script of the DJ page: builds the places, strips and heads from the pult table before the other modules look them up (plan U2).
import { SEITE } from './page_layout.js';
import { baueSeite } from './page_build.js';
import { ladeBank, bindeBank } from './bank_switch.js';

baueSeite(document, SEITE, ladeBank());
bindeBank(document);

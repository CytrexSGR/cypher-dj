// The text of proj_aendern as it was before the per-command text moved into commands_help.ts (finding 19): the index that the client
// sees plus every command entry. A test that looks for a phrase of a command text reads this; a test of the description the
// client really gets (length, index) reads the description itself.
import { befehlVolltext } from '../../commands_help.ts';

export const projAendernVoll = (beschreibung) => `${beschreibung}\n${befehlVolltext()}`;

// The tools whose description is only a summary (langText in commands_help.ts): the description plus the full text.
import '../../hand_sampler.ts';
import '../../hand_proj.ts';
import { langTextVon } from '../../commands_help.ts';

export const werkzeugVoll = (name, beschreibung) => `${beschreibung}\n${langTextVon(name) ?? ''}`;

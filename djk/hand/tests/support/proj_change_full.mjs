// The text of proj_aendern as it was before the per-command text moved into commands_help.ts (finding 19): the index that the client
// sees plus every command entry. A test that looks for a phrase of a command text reads this; a test of the description the
// client really gets (length, index) reads the description itself.
import { befehlVolltext } from '../../commands_help.ts';

export const projAendernVoll = (beschreibung) => `${beschreibung}\n${befehlVolltext()}`;

// The tools whose description is only a summary (langText in commands_help.ts): the description plus the full text.
// every module that cuts a tool with langText, so that langTextVon knows the text whichever of them the test imported
import '../../hand_sampler.ts';
import '../../hand_proj.ts';
import '../../hand_live.ts';
import '../../hand_machine.ts';
import '../../hand_gewissen.ts';
import '../../hand_schwarm.ts';
import '../../hand_verhalten.ts';
import '../../hand_jam.ts';
import '../../hand_proj_clips.ts';
import '../../hand_sendung.ts';
import '../../hand_ueberblick.ts';
import '../../hand_vox.ts';
import '../../hand_wave.ts';
import { langTextVon } from '../../commands_help.ts';

export const werkzeugVoll = (name, beschreibung) => `${beschreibung}\n${langTextVon(name) ?? ''}`;

/** The description of a tool object as the agent reads it plus, for a tool cut with langText, its long text behind proj_befehl; any other object (a tool without a long text, a graph, a preset) gives its own description. */
export const voll = (t) => (t && typeof t.name === 'string' && langTextVon(t.name) !== undefined ? werkzeugVoll(t.name, t.description) : t?.description);

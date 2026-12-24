// A refusal of the loop player routes: {ok: false, grund, text} with a status code. `grund` is a contract name and stays.
export class LoopFehler extends Error {
  readonly code: number;
  readonly grund: string;
  readonly text: string;
  constructor(code: number, grund: string, text: string = LOOP_TEXTS[grund] ?? grund) { super(grund); this.code = code; this.grund = grund; this.text = text; }
}

export const LOOP_TEXTS: Record<string, string> = {
  kein_loopdeck: 'No loop player: no live container is open.', zelle_leer: 'That cell is empty.', zelle_laedt: 'That cell is still loading.',
  nichts_gespielt: 'Nothing played on that track yet.', nur_loop: 'A one-shot has no slices to jump to.',
  spur_still: 'Nothing plays on that track, so there is nothing to swap.', keine_uhr: 'No core clock yet.', ki_gestoppt: 'Stop Cypher is on.',
  kein_platz: 'No room left in the live container.', graph_unbekannt: 'That graph is not an effect for the loop player.',
  deck_voll: 'No empty cell there.', audio_budget: 'The distinct audio of the live project would exceed 512 MiB.',
  zu_lang: 'A cell holds at most 60 s of audio.', quelle_unbekannt: 'The source was not found.',
  projekt_offen: 'A project is open. Open the live container first (LIVE); the loop player never closes a project by itself.',
  seq_leer: 'The SEQ deck has no pattern that plays.', seq_still: 'The render of the SEQ deck is silent.',
  seq_wirt: 'A pattern plays a host instrument; the offline export cannot render it, move it to an internal instrument.',
  abgebrochen: 'The request ended before the render did.',
  render_fehlt: 'The offline render program is not installed.', render_fehlgeschlagen: 'The offline render of the SEQ deck failed.',
  kein_kern: 'The core did not answer.', argument_ungueltig: 'Invalid argument.', argument_unbekannt: 'Unknown argument.',
};

export const invalid = (text: string): never => { throw new LoopFehler(400, 'argument_ungueltig', text); };

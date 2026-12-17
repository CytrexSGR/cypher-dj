// Audio onto pads (Strudel machine W4-B): what a caller that holds audio in memory (a slice of the wave editor, a resample of the master, a slice of a
// workbench cut) hands to the rack. The rack writes it through the same writer as POST /rack/pad_setzen (pad_setzen.ts): in place, live, one undo step per pad.
// Types only, so the wave area can name the hook without importing the rack.

/** One piece of audio for one pad: raw stereo float32 at 48 kHz. `name` is the bank name; without it a replaced pad keeps its name and a new pad is named by its sound. */
export interface PadStueck { daten: Float32Array; quelle: string; name?: string }

/** The pieces go onto the notes `note`, `note + 1`, ... of the kit the stream plays (`kit`, when given, must be one of its parts). The fields are untrusted request values. */
export interface PadAuftrag { strom?: unknown; kit?: unknown; note: unknown; stuecke: PadStueck[] }

/** What was written. */
export interface PadErgebnis { note: number; name: string; fassung: string | null; frames: number }

/** The hook the rack gives to the areas that put audio on pads. It checks every target first and writes then; a refusal is a KitFehler (project/kit_storage.ts). */
export type PadLeger = (a: PadAuftrag) => Promise<PadErgebnis[]>;

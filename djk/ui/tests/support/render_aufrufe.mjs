// The render calls of the offline renderer stand-in (support/../../check/render_attrappe.mjs), as a test reads them. A test that sets
// RENDER_ATTRAPPE_PROTOKOLL to `protokollDatei(a)` finds one JSON line per call in `renderAufrufe(a)` (argv, instance, controls, playback).
// `a` is the harness of the test: only its `tmp` folder is used. The folder name render.jsonl lives here and nowhere else.
import path from 'node:path';
import { protokollRoh, protokollZeilen } from './protokoll.mjs';

export const protokollDatei = (a) => path.join(a.tmp, 'render.jsonl');
// the complete lines as text, for a test that only counts them
export const renderAufrufeRoh = (a) => protokollRoh(protokollDatei(a));
// the parsed calls; a file that is not there yet is no calls
export const renderAufrufe = (a) => protokollZeilen(protokollDatei(a));

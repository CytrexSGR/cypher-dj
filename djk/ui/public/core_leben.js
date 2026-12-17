// Detects a core restart that the generation number does not show. A core without continuation (no state file, --ohne-zustand, crash-loop brake) starts
// at generation 0 and sends only /k/willkommen, never /e/neustart (net.cpp: /e/neustart only from generation 1 on). What still tells: the sample counter
// of /k/willkommen falls (it only grows inside one core life), or kern_version / protokoll differ from the last hello. No contract change.
/** @typedef {Record<string, unknown>} Felder */
export class KernLeben {
  /** @type {number | null} */ sample = null;
  /** @type {string | null} */ version = null;
  /** @type {string | null} */ protokoll = null;

  /** Feed every /k/willkommen; true when it proves another core life than the previous hello (the first hello proves nothing).
   * @param {Felder} f
   * @returns {boolean} */
  willkommen(f) {
    let neu = false;
    const s = Number(f.sample);
    if (f.sample !== undefined && Number.isFinite(s)) {
      if (this.sample !== null && s < this.sample) neu = true;
      this.sample = s;
    }
    if (f.kern_version !== undefined) {
      const v = String(f.kern_version);
      if (this.version !== null && v !== this.version) neu = true;
      this.version = v;
    }
    if (f.protokoll !== undefined) {
      const p = String(f.protokoll);
      if (this.protokoll !== null && p !== this.protokoll) neu = true;
      this.protokoll = p;
    }
    return neu;
  }
}

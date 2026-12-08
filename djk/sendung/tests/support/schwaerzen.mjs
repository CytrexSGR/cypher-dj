// Redaction helper for tests: every secret is replaced by *** before any text reaches a test message or a log line.
export function schwaerze(text, geheim) {
  let aus = String(text);
  for (const g of geheim) {
    if (typeof g !== 'string' || g === '') continue;
    aus = aus.split(g).join('***');
  }
  return aus;
}

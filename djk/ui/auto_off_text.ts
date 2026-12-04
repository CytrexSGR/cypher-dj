// The text of the refusal auto_aus (AUTO of a Strudel stream is off), one place for the page server and the hand: what to do instead of a bare "no".
// Nothing in the hand, the agent routes or the server switches AUTO on (POST /strudel/autonom answers nur_andreas to the agent).
export function autoAusText(strom?: number | number[]): string {
  const streams = Array.isArray(strom) ? strom : strom === undefined ? [] : [strom];
  const wo = streams.length === 0 ? '' : streams.length === 1 ? ` for stream ${streams[0]}` : ` for streams ${streams.join(', ')}`;
  return `AUTO is off${wo}: only the human can switch it on (the AUTO button of that stream on the studio page); no tool can. `
    + 'Ask the human, or make music where AUTO does not matter: a jam module (tool jam) or a production project (proj_*).';
}

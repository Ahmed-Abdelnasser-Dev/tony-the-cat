/** False when every change happened inside a terminal, which redraws its rows on each output. */
export function hasRelevantMutation(records: MutationRecord[]): boolean {
  return records.some(({ target }) => !(target instanceof Element && target.closest(".xterm")));
}

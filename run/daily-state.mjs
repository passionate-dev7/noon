/** Which file under .stellar/ holds the steps of a daily round: one per round, so a finished round never blocks the next. */
export const stateName = (first, round) => (first?.round === String(round) ? "state.json" : `state-${round}.json`);

/** What the same euros fetch at the small-order rate: the amount paid, grossed up by the share lost. */
export const fairUsdc = (out: bigint, loss: number) => Number(out) / 1e7 / (1 - loss);

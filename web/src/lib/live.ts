import { useCallback, useEffect, useState } from 'react';
import * as a from './auction.ts';
import { placedOrders, sealedOrders } from './events.ts';

export type Live = {
  config: a.Config;
  market: a.Market;
  imbalance: a.Imbalance;
  result: a.RoundResult | null;
  orders: a.Placed[];
  /** sealed orders of this round that are still closed */
  sealed: a.SealedOrder[];
};

export async function readLive(id: string, config?: a.Config): Promise<Live> {
  const c = config ?? (await a.config(id));
  const market = await a.market(id);
  const [imbalance, result, found] = await Promise.all([
    a.imbalance(id, market.round),
    market.phase === a.CLEAR ? a.result(id, market.round) : null,
    a.events(id, a.roundStart(c, market.round)),
  ]);
  const here = (o: { round: bigint }) => o.round === market.round;
  return {
    config: c,
    market,
    imbalance,
    result,
    orders: placedOrders(found).filter(here),
    sealed: sealedOrders(found).filter((s) => here(s) && !s.revealed),
  };
}

/** The running round, read again every 6 seconds while the page is visible. */
export function useLive(id: string | undefined) {
  const [live, setLive] = useState<(Live & { id: string }) | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (!id) return;
    let stop = false;
    let config: a.Config | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        if (!document.hidden || !config) {
          const next = await readLive(id, config);
          config = next.config;
          if (stop) return;
          setLive({ ...next, id });
          setError('');
        }
      } catch {
        if (!stop) setError('Testnet did not answer. Trying again.');
      }
      if (!stop) timer = setTimeout(load, 6000);
    };
    void load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [id, tick]);
  return { live: live?.id === id ? live : null, error, refresh };
}

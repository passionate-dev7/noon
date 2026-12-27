import { useCallback, useEffect, useState } from 'react';
import * as a from './auction.ts';

export type Live = {
  config: a.Config;
  market: a.Market;
  imbalance: a.Imbalance;
  result: a.RoundResult | null;
  orders: a.Placed[];
};

export async function readLive(id: string, config?: a.Config): Promise<Live> {
  const c = config ?? (await a.config(id));
  const market = await a.market(id);
  const [imbalance, result, all] = await Promise.all([
    a.imbalance(id, market.round),
    market.phase === a.CLEAR ? a.result(id, market.round) : null,
    a.orders(id, a.roundStart(c, market.round)),
  ]);
  return { config: c, market, imbalance, result, orders: all.filter((o) => o.round === market.round) };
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

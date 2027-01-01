import { useCallback, useEffect, useRef, useState } from 'react';
import { Asset, Keypair } from '@stellar/stellar-sdk';
import { Book } from '../components/Book.tsx';
import { Clock, useNow } from '../components/Clock.tsx';
import { ContractLink, TxLink } from '../components/TxLink.tsx';
import { DEPLOYMENT, LOAD_ERROR } from '../config.ts';
import * as a from '../lib/auction.ts';
import { balance, buyWithXlm, friendbot, keypairSigner, trust, type Sent, type Signer } from '../lib/chain.ts';
import { UNIT, fromDecimal } from '../lib/depth.ts';
import { UserError, explain, notSent } from '../lib/errors.ts';
import { money, price } from '../lib/format.ts';
import { clearing, unfunded } from '../lib/order.ts';
import { drop, encode, keep, restorable, stored, type Stored } from '../lib/hidden.ts';
import { useLive } from '../lib/live.ts';
import { bondFor, sealHash, type Hidden } from '../lib/seal.ts';
import { connectWallet, disconnectWallet } from '../lib/wallet.ts';
import { Link } from '../router.tsx';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { TableBody } from '@/components/ui/table';
import { Disclosure, Notice, PageHead, Records, RecordHead, Row, Seg, Status, Td, Th, Ticket, Tr } from '../components/site.tsx';
import { TokenMark } from '../components/Token.tsx';

const PAST = 12;
const WEEK = 6 * 86_400;

type Mine = a.Placed & { open: boolean };
// a sealed order this browser can open, with the bond the contract holds for it
type Closed = Stored & { bond: bigint };
type Past = { round: bigint; result: a.RoundResult };
type Note = { text: string; hash?: string; bad?: boolean };
type Wallet = { base: bigint | null; quote: bigint | null };

// a testnet-only key that lasts as long as the tab, so a reload does not lose the orders
const KEY = 'noon-throwaway';
const throwaway = () => {
  const secret = sessionStorage.getItem(KEY) ?? Keypair.random().secret();
  sessionStorage.setItem(KEY, secret);
  return keypairSigner(secret, 'Throwaway account');
};

const parse = (s: string) => {
  try {
    return fromDecimal(s);
  } catch {
    return 0n;
  }
};

export function Trade() {
  const [which, setWhich] = useState<'daily' | 'short'>('daily');
  const id = DEPLOYMENT?.[which];
  const { live, error, refresh } = useLive(id);
  const [signer, setSigner] = useState<Signer | null>(() => (sessionStorage.getItem(KEY) ? throwaway() : null));
  const [assets, setAssets] = useState<{ base: Asset; quote: Asset } | null>(null);
  const [held, setHeld] = useState<Wallet | null>(null);
  const [mine, setMine] = useState<Mine[] | null>(null);
  const [past, setPast] = useState<Past[] | null>(null);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState<Note | null>(null);
  const [hidden, setHidden] = useState<Closed[] | null>(null);
  const [side, setSide] = useState(a.SELL);
  const [kind, setKind] = useState<'open' | 'sealed'>('open');
  const [amount, setAmount] = useState('10');
  const [limit, setLimit] = useState('');
  const now = useNow();
  const tried = useRef(new Set<string>());

  const config = live?.config;
  const round = live?.market.round;
  const phase = live?.market.phase;

  useEffect(() => {
    setAssets(null);
    if (config) a.assets(config).then(setAssets, () => setNote({ text: 'Could not read the token names.', bad: true }));
  }, [config?.base, config?.quote]);

  const load = useCallback(async () => {
    if (!id || !config || round === undefined) return;
    const rounds = Array.from({ length: PAST }, (_, i) => round - BigInt(i)).filter((r) => r >= 0n);
    const results = await Promise.all(rounds.map((r) => a.result(id, r)));
    setPast(results.flatMap((result, i) => (result ? [{ round: rounds[i], result }] : [])));
    if (!signer) return;
    const all = await a.orders(id, Math.max(Number(config.genesis), Date.now() / 1000 - WEEK));
    const own = all.filter((o) => o.owner === signer.address && !o.cancelled);
    setMine(await Promise.all(own.map(async (o) => ({ ...o, open: (await a.getOrder(id, o.owner, o.id)) !== null }))));
    const closed = await Promise.all(
      stored(id, signer.address).map(async (s): Promise<Closed[]> => {
        const on = await a.getSealed(id, s.owner, s.id);
        if (on) return [{ ...s, bond: on.bond }];
        // off the chain: opened, or never sealed. A send that may still land is kept for a little while.
        const landing = Date.now() / 1000 < a.roundStart(config, s.round) + Number(config.order_secs) + 30;
        if (!landing || own.some((o) => o.id === s.id)) drop(s);
        return [];
      }),
    );
    setHidden(closed.flat());
    if (assets) {
      const [base, quote] = await Promise.all([balance(config.base, signer.address), balance(config.quote, signer.address)]);
      setHeld({ base, quote });
    }
  }, [id, config, round, phase, signer, assets]);
  useEffect(() => {
    void load().catch(() => setNote({ text: 'Testnet did not answer. Reload to try again.', bad: true }));
  }, [load]);

  const switchTo = (next: 'daily' | 'short') => {
    setWhich(next);
    setMine(null);
    setHidden(null);
    setPast(null);
    setHeld(null);
    setLimit('');
    setNote(null);
  };

  async function act(label: string, fn: () => Promise<Sent | void>) {
    setBusy(label);
    setNote(null);
    try {
      const sent = await fn();
      refresh();
      await load();
      if (sent) setNote({ text: `${label}: done.`, hash: sent.hash });
      // RPC reads can trail the ledger by a few seconds, so read once more
      if (sent) setTimeout(() => void load().catch(() => {}), 6000);
    } catch (err) {
      setNote({ text: err instanceof UserError ? err.message : explain(err), hash: (err as UserError).hash, bad: true });
    } finally {
      setBusy('');
    }
  }

  const connect = () => act('Connect wallet', async () => setSigner(await connectWallet()));

  const fund = () =>
    act('Get test funds', async () => {
      await friendbot(signer!.address);
      await trust(signer!, [assets!.base, assets!.quote]);
      return buyWithXlm(signer!, [
        { asset: assets!.base, amount: '20' },
        { asset: assets!.quote, amount: '30' },
      ]);
    });

  const units = parse(amount);
  const shownLimit = limit || (live ? price(live.market.reference) : '');
  const limitUnits = parse(shownLimit);
  const sealedOn = !!config && config.reveal_secs > 0n;
  const sealing = sealedOn && kind === 'sealed';
  const bond = live ? bondFor(live.market.reference, live.market.tick_bps, units) : 0n;
  // what this account must still hold when its sealed orders of this round open: the bonds come back first
  const due = (hidden ?? []).filter((s) => s.round === round);
  const sells = due.reduce((n, s) => n + (s.side === a.SELL ? s.amount : 0n), 0n) + (side === a.SELL ? units : 0n);
  const buys =
    due.reduce((n, s) => n + (s.side === a.BUY ? a.buyCost(s.amount, s.limit) : 0n), 0n) + (side === a.BUY ? a.buyCost(units, limitUnits) : 0n);
  const bonds = due.reduce((n, s) => n + s.bond, 0n);
  const sealBlock = !live
    ? ''
    : phase !== a.ORDER
      ? 'Sealed orders can only be sent while orders are open.'
      : limitUnits < live.market.min_price || limitUnits > live.market.max_price
        ? `The limit must be from ${price(live.market.min_price)} to ${price(live.market.max_price)}. Outside it the order cannot open and the bond is lost.`
        : !held
          ? 'Reading your balance.'
          : (held.quote ?? 0n) < bond
            ? `The bond is ${money(bond)} USDC and this account holds less. Get test funds first.`
            : unfunded(held, sells, buys, bonds)
              ? `This account would not hold enough ${side === a.SELL ? 'euros' : 'USDC'} to fund the order when it opens, so the bond would be lost.`
              : '';
  // a maker may take up to the whole other side, filled or not
  const other = live ? (side === a.BUY ? live.imbalance.sell_left : live.imbalance.buy_left) : 0n;
  const makerLeft = live ? other + live.imbalance.matched : 0n;
  const blocked = !live
    ? 'Reading the auction.'
    : phase === a.CLEAR
      ? 'This round is closed. Orders open with the next round.'
      : phase === a.REVEAL
        ? 'Sealed orders are opening now. No new order can come in.'
        : units < UNIT
          ? 'The smallest order is 1 euro.'
          : limitUnits <= 0n
            ? 'Enter a limit price.'
            : sealing
              ? sealBlock
              : phase === a.IMBALANCE && units > makerLeft
                ? makerLeft === 0n
                  ? 'Makers only: nothing is left to fill on this side.'
                  : `Makers only: the order can be at most ${money(makerLeft)} euros.`
                : '';

  // an empty field, as after a send, is not an order: the button stays off and nothing is said
  const untyped = amount === '' && blocked === 'The smallest order is 1 euro.';

  // the secret stays in this browser until the chain holds the hash; a refused send leaves nothing to lose
  const seal = () =>
    act('Seal order', async () => {
      const m = live!.market;
      const h: Hidden = { round: m.round, side, amount: units, limit: limitUnits, salt: crypto.getRandomValues(new Uint8Array(32)) };
      const own = { contract: id!, owner: signer!.address, id: a.newId() };
      keep({ ...own, ...h });
      try {
        return await clearing(() => a.seal(signer!, id!, m.round, sealHash(id!, own.owner, h), bond, own.id), setAmount);
      } catch (err) {
        if (notSent(err)) drop(own);
        throw err;
      }
    });
  const reveal = (s: Closed) =>
    act('Reveal', async () => {
      const sent = await a.reveal(signer!, id!, s.id, s);
      drop(s);
      return sent;
    });
  // the file holds the order, never a key: only the account that sealed it can open it
  const backup = ({ bond: _bond, ...order }: Closed) => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([encode([order])], { type: 'application/json' }));
    link.download = `noon-sealed-order-round-${order.round}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  };
  const restore = (file: File) =>
    act('Restore', async () => {
      for (const s of await restorable(await file.text(), id!, signer!.address, (s) => a.getSealed(id!, s.owner, s.id))) keep(s);
    });
  // a throwaway account has no wallet to ask, so it opens its orders by itself, once each
  const auto = !!signer && !!sessionStorage.getItem(KEY);
  useEffect(() => {
    if (!auto || busy || phase !== a.REVEAL) return;
    const next = hidden?.find((s) => s.round === round && !tried.current.has(String(s.id)));
    if (!next) return;
    tried.current.add(String(next.id));
    void reveal(next);
  }, [auto, busy, phase, round, hidden]);
  const sealedState = (s: Closed) => (!live || (s.round === round && phase === a.ORDER) ? 'wait' : s.round === round && phase === a.REVEAL ? 'open' : 'lost');

  const ready = (r: bigint) => config && now > a.imbalanceEnd(config, r) + 5;
  const cancellable = (r: bigint) => r === round && phase === a.ORDER;

  const legend = 'mb-2 text-[15px] font-medium';
  const cost = side === a.SELL ? `${money(units)} euros` : `up to ${money(a.buyCost(units, limitUnits))} USDC`;

  return (
    <>
      <PageHead title="Trade">
        Send an order with your own testnet wallet, cancel it while orders are open, and claim your fill after the round.
        {sealedOn && ' A sealed order stays hidden until the reveal window.'}
      </PageHead>
      {!DEPLOYMENT ? (
        <Notice tone="bad" className="mt-10">
          {LOAD_ERROR}
        </Notice>
      ) : (
        <div className="mt-10 grid gap-8">
          <div className="flex flex-wrap items-center gap-3">
            <Seg aria-pressed={which === 'daily'} onClick={() => switchTo('daily')}>
              Daily auction
            </Seg>
            <Seg aria-pressed={which === 'short'} onClick={() => switchTo('short')}>
              Short rounds
            </Seg>
            <ContractLink id={id!} className="ml-1 inline-flex min-h-11 items-center text-[15px]">
              Contract
            </ContractLink>
          </div>

          <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-[1fr_440px]">
            <Ticket id="order-h" title="Your order" className="lg:col-start-2 lg:row-start-1 lg:sticky lg:top-24">
              <div className="grid gap-6">
                {!signer ? (
                  <div className="grid gap-3">
                    <Button size="lg" className="w-full" disabled={!!busy} onClick={connect}>
                      Connect wallet
                    </Button>
                    <Button size="lg" variant="outline" className="w-full" disabled={!!busy} onClick={() => setSigner(throwaway())}>
                      Use a throwaway account
                    </Button>
                  </div>
                ) : (
                  <div className="grid gap-4">
                    <div className="flex items-center justify-between gap-4">
                      <span className="flex items-center gap-2 font-mono text-[13px]">
                        <TokenMark code="USDC" className="size-6" />
                        {signer.address.slice(0, 6)}…{signer.address.slice(-6)}
                      </span>
                      <Button
                        variant="ghost"
                        className="h-11"
                        onClick={() => {
                          if (sessionStorage.getItem(KEY)) sessionStorage.removeItem(KEY);
                          else void disconnectWallet();
                          setSigner(null);
                          setMine(null);
                          setHidden(null);
                          setHeld(null);
                        }}
                      >
                        Disconnect
                      </Button>
                    </div>
                    {held ? (
                      <dl className="grid gap-1.5">
                        <Row label={`Holds ${assets?.base.getCode() ?? 'euros'}`}>{held.base === null ? 'none' : money(held.base)}</Row>
                        <Row label={`Holds ${assets?.quote.getCode() ?? 'USDC'}`}>{held.quote === null ? 'none' : money(held.quote)}</Row>
                      </dl>
                    ) : (
                      <p className="text-[15px] text-muted-foreground">Reading your balance.</p>
                    )}
                    <Button size="lg" variant="outline" className="w-full" disabled={!!busy || !assets} onClick={fund}>
                      Get test funds
                    </Button>
                    <p className="text-sm text-muted-foreground">Uses friendbot XLM to buy 20 TESTEUR and 30 USDC on the testnet exchange.</p>
                  </div>
                )}

                <form
                  className="grid gap-5 border-t pt-6"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (sealing) void seal();
                    else void act('Order', () => clearing(() => a.placeOrder(signer!, id!, side, units, limitUnits), setAmount));
                  }}
                >
                  <fieldset>
                    <legend className={legend}>I want to</legend>
                    <div className="grid grid-cols-2 gap-2">
                      <Seg aria-pressed={side === a.SELL} onClick={() => setSide(a.SELL)}>
                        Sell euros
                      </Seg>
                      <Seg aria-pressed={side === a.BUY} onClick={() => setSide(a.BUY)}>
                        Buy euros
                      </Seg>
                    </div>
                  </fieldset>
                  {sealedOn && (
                    <fieldset>
                      <legend className={legend}>Order type</legend>
                      <div className="grid grid-cols-2 gap-2">
                        <Seg aria-pressed={kind === 'open'} onClick={() => setKind('open')}>
                          Open order
                        </Seg>
                        <Seg aria-pressed={kind === 'sealed'} onClick={() => setKind('sealed')}>
                          Sealed order
                        </Seg>
                      </div>
                    </fieldset>
                  )}
                  <div className="grid gap-2">
                    <Label htmlFor="trade-euros" className="text-[15px]">
                      Euros
                    </Label>
                    <Input id="trade-euros" className="h-11 text-[17px] tabular-nums" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="trade-limit" className="text-[15px]">
                      {side === a.SELL ? 'Lowest' : 'Highest'} USDC per euro
                    </Label>
                    <Input id="trade-limit" className="h-11 text-[17px] tabular-nums" inputMode="decimal" value={shownLimit} onChange={(e) => setLimit(e.target.value)} />
                  </div>

                  {sealing && (
                    <div className="grid gap-3 text-[15px] leading-6 text-muted-foreground">
                      <p>A sealed order hides its side, size and limit until the reveal window. You lock a bond now and get it back when the order opens.</p>
                      <Notice tone="warn">This browser holds the only copy of a sealed order until you save a backup of it. Open it in the reveal window, or the bond is lost.</Notice>
                      <p>
                        An agent can open it for you without holding your money.{' '}
                        <Link to="/agent" className="text-foreground underline decoration-border underline-offset-4">
                          See how a mandate works.
                        </Link>
                      </p>
                    </div>
                  )}

                  <div className="grid gap-2 border-t pt-5">
                    {blocked ? (
                      !untyped && <Notice tone={live ? 'warn' : 'info'}>{blocked}</Notice>
                    ) : (
                      <dl className="grid gap-1.5">
                        {sealing ? <Row label="Bond, locked now">{money(bond)} USDC</Row> : <Row label={side === a.SELL ? 'Locks until you claim' : 'Locks up to'}>{cost}</Row>}
                      </dl>
                    )}
                    {!blocked && (
                      <p className="text-sm text-muted-foreground">
                        {sealing
                          ? 'The order itself locks when it opens.'
                          : side === a.BUY && 'What the price does not use comes back when you claim.'}
                      </p>
                    )}
                    {live && (
                      <dl>
                        <Row label="This round accepts limits near">
                          {price(live.market.min_price)} to {price(live.market.max_price)}
                        </Row>
                      </dl>
                    )}
                  </div>
                  <Button type="submit" size="lg" className="w-full" disabled={!signer || !!busy || !!blocked}>
                    {sealing ? (busy === 'Seal order' ? 'Sealing' : 'Seal order') : busy === 'Order' ? 'Sending' : 'Send order'}
                  </Button>
                  <div aria-live="polite" className="empty:hidden">
                    {busy && <p className="text-[15px] text-muted-foreground">{busy}: waiting for testnet.</p>}
                    {note && (
                      <Notice tone={note.bad ? 'bad' : 'good'}>
                        {note.text} {note.hash && <TxLink hash={note.hash} />}
                      </Notice>
                    )}
                  </div>
                </form>
              </div>
            </Ticket>

            <div className="grid min-w-0 gap-8 lg:col-start-1 lg:row-start-1">
              <Ticket
                id="trade-book-h"
                title="This round"
                flat
                aside={<Status tone={live ? 'good' : error ? 'bad' : 'idle'}>{live ? 'Testnet, live' : error ? 'No answer' : 'Reading testnet'}</Status>}
              >
                {!live ? (
                  <p className="text-[15px] text-muted-foreground">{error || 'Reading the auction from testnet.'}</p>
                ) : (
                  <div className="grid gap-6">
                    <Clock market={live.market} periodSecs={live.config.period_secs} />
                    <Book live={live} />
                  </div>
                )}
              </Ticket>
              <Ticket id="past-h" title="Past rounds" flat pad={false}>
                {!past ? (
                  <p className="p-5 text-[15px] text-muted-foreground sm:p-6">Reading past rounds.</p>
                ) : (
                  <>
                    {past.length === 0 ? (
                      <p className="p-5 text-[15px] text-muted-foreground sm:p-6">{round === 0n && phase !== a.CLEAR ? 'Round 0, the first round, is running now. It is listed here once it clears.' : `No cleared round among the last ${PAST}.`}</p>
                    ) : (
                      <Records>
                        <RecordHead>
                          <Tr className="hover:bg-transparent md:h-11">
                            <Th>Round</Th>
                            <Th className="text-right">Euros traded</Th>
                            <Th className="text-right">Price</Th>
                          </Tr>
                        </RecordHead>
                        <TableBody>
                          {past.map(({ round: r, result }) => (
                            <Tr key={String(r)}>
                              <Td label="Round" className="max-md:col-span-2">
                                <span className="flex items-center gap-3">
                                  <span aria-hidden="true" className={`size-2 rounded-full ${result.matched > 0n ? 'bg-good' : 'bg-muted-foreground/50'}`} />
                                  Round {String(r)}
                                </span>
                              </Td>
                              <Td label="Euros traded" className="tabular-nums md:text-right">
                                {result.matched > 0n ? `${money(result.matched)} euros` : 'no trade'}
                              </Td>
                              <Td label="Price" className="tabular-nums md:text-right">
                                {result.matched > 0n ? price(result.price) : ''}
                              </Td>
                            </Tr>
                          ))}
                        </TableBody>
                      </Records>
                    )}
                    {/* orders from an ended round wait here until anyone clears it */}
                    {live && live.market.phase === a.CLEAR && !live.result && live.orders.some((o) => !o.cancelled) && (
                      <div className="border-t p-5 sm:p-6">
                        <Button variant="outline" size="lg" className="max-md:w-full" disabled={!signer || !!busy} onClick={() => act('Clear round', () => a.clear(signer!, id!, live.market.round))}>
                          Clear round {String(live.market.round)}
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </Ticket>
            </div>
          </div>

          {signer && (
            <Ticket id="mine-h" title="Your orders" flat pad={false}>
              {!mine ? (
                <p className="p-5 text-[15px] text-muted-foreground sm:p-6">Reading your orders.</p>
              ) : mine.length === 0 && !hidden?.length ? (
                <p className="p-5 text-[15px] text-muted-foreground sm:p-6">No orders from this wallet in the last week.</p>
              ) : (
                <Records>
                  <RecordHead>
                    <Tr className="hover:bg-transparent md:h-11">
                      <Th>Order</Th>
                      <Th className="text-right">Limit</Th>
                      <Th>Status</Th>
                      <Th className="w-40" />
                    </Tr>
                  </RecordHead>
                  <TableBody>
                    {(hidden ?? []).map((s) => {
                      const state = sealedState(s);
                      return (
                        <Tr key={`sealed-${s.id}`}>
                          <Td label="Order" className="max-md:col-span-2">
                            <span className="flex items-center gap-3">
                              <TokenMark code="TESTEUR" className="size-8" />
                              <span>
                                Sealed {s.side === a.SELL ? 'sell' : 'buy'} {money(s.amount)} euros
                                <span className="block text-sm text-muted-foreground">Round {String(s.round)}</span>
                              </span>
                            </span>
                          </Td>
                          <Td label="Limit" className="tabular-nums md:text-right">
                            {price(s.limit)}
                          </Td>
                          <Td label="Status" className="md:whitespace-normal">
                            {state === 'open' ? (
                              <Status tone="warn">reveal window open</Status>
                            ) : state === 'wait' ? (
                              <Status tone="idle">waiting for the reveal phase</Status>
                            ) : (
                              <span className="text-sm text-bad">not revealed in time, the bond of {money(s.bond)} USDC is lost</span>
                            )}
                          </Td>
                          <Td className="max-md:col-span-2 md:text-right">
                            <span className="flex flex-wrap gap-2 md:justify-end">
                              {state !== 'lost' && (
                                <Button variant="outline" className="h-11 max-md:w-full" onClick={() => backup(s)}>
                                  Save a backup
                                </Button>
                              )}
                              {state === 'open' && (
                                <Button className="h-11 max-md:w-full" variant={auto ? 'outline' : 'default'} disabled={!!busy} onClick={() => reveal(s)}>
                                  Reveal
                                </Button>
                              )}
                            </span>
                          </Td>
                        </Tr>
                      );
                    })}
                    {mine.map((o) => (
                      <Tr key={String(o.id)}>
                        <Td label="Order" className="max-md:col-span-2">
                          <span className="flex items-center gap-3">
                            <TokenMark code="TESTEUR" className="size-8" />
                            <span>
                              {o.side === a.SELL ? 'Sell' : 'Buy'} {money(o.amount)} euros
                              <span className="block text-sm text-muted-foreground">Round {String(o.round)}</span>
                            </span>
                          </span>
                        </Td>
                        <Td label="Limit" className="tabular-nums md:text-right">
                          {price(o.limit)}
                        </Td>
                        <Td label="Status" className="md:whitespace-normal">
                          {!o.open ? (
                            <Status tone="idle">claimed or cancelled</Status>
                          ) : cancellable(o.round) ? (
                            <Status tone="good">open</Status>
                          ) : ready(o.round) ? (
                            <Status tone="good">round ended</Status>
                          ) : (
                            <Status tone="idle">waiting for the round to end</Status>
                          )}
                        </Td>
                        <Td className="max-md:col-span-2 md:text-right">
                          {o.open && cancellable(o.round) ? (
                            <Button variant="outline" className="h-11 max-md:w-full" disabled={!!busy} onClick={() => act('Cancel', () => a.cancel(signer, id!, o.id))}>
                              Cancel
                            </Button>
                          ) : o.open && ready(o.round) ? (
                            <Button variant="outline" className="h-11 max-md:w-full" disabled={!!busy} onClick={() => act('Claim', () => a.claim(signer, id!, o.id))}>
                              Claim
                            </Button>
                          ) : null}
                        </Td>
                      </Tr>
                    ))}
                  </TableBody>
                </Records>
              )}
              {sealedOn && (
                <div className="grid gap-2 border-t p-5 sm:p-6">
                  <Label htmlFor="trade-restore" className="text-[15px]">
                    Restore a sealed order from its backup
                  </Label>
                  <Input
                    id="trade-restore"
                    type="file"
                    accept="application/json,.json"
                    className="h-11 max-w-[420px] py-2.5"
                    disabled={!!busy}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void restore(file);
                    }}
                  />
                  <p className="text-sm text-muted-foreground">Use it on another browser or computer with the same account, before the reveal window ends.</p>
                </div>
              )}
            </Ticket>
          )}

          <Ticket id="before-h" title="Before you trade" flat>
            <ul className="grid gap-3 text-[15px] leading-6">
              <li>Orders are public once sent or revealed, and everyone sees the leftover before the price is set.</li>
              <li>A sealed order you do not reveal in time loses its whole bond, from 1% to 16% of your size.</li>
              <li>Trading with yourself above 1% of the matched size can move the price. Set the worst price you accept.</li>
            </ul>
            <div className="mt-4">
              <Disclosure summary="The full rules">
                <ul className="grid gap-4 text-[15px] leading-6 text-muted-foreground">
              <li>
                An open order is public as soon as you send it. A sealed order is public from the reveal on. Everyone sees the leftover size
                before the price is set, because makers need it. Your limit protects you from a bad price, not from being seen.
              </li>
              <li>
                A sealed order that is not revealed in the reveal window loses its bond. The bond equals the full width of the price window on
                your size: 1% in a normal round, up to 16% after twelve rounds without a trade of 1,000 euros. It stays in the contract and nobody can collect it.
              </li>
              <li>
                One person can buy and sell in the same round. A trade with oneself above 1% of the matched size can move the price inside
                the window for the cost of network fees. You never trade past your own limit, so set the worst price you accept.
              </li>
              <li>
                The reference is the last price of the auction, or its starting price before the first trade. If you buy below it, your match is
                final only when the makers' phase ends: until then the seller can buy from themself at the reference, and you get your dollars
                back instead of euros.
              </li>
            </ul>
              </Disclosure>
            </div>
          </Ticket>
        </div>
      )}
    </>
  );
}

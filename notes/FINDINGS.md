# Noon auction: adversarial audit

Scope: `contracts/auction`. The web app and scripts were not audited. Everything outside `notes/` was read only.
Start: commit 3905452 (lib.rs sha256 90ae19ee). Final: commit e279984 (lib.rs sha256 b75a7fd0, Wasm 4e20fbbb). Both testnet auctions in `deployments/testnet-v1.json` run that Wasm, checked with `stellar contract fetch`. The sealed order phase came later and has its own section.

| id | severity | what | at e279984 |
|---|---|---|---|
| F-01 | High | a last second order shuts makers out | fixed |
| F-02 | High | a one coin self-trade sets the price | reduced: now needs over 1% of the size, still free |
| F-07 | High | an order that never trades sets the price | fixed |
| F-05 | High | a late order takes or cancels a finished match | fixed for matches at the reference |
| F-08 | High (liveness) | two orders prepared together, only one lands | fixed |
| F-03 | Medium | free self-trades walk or freeze the reference | reduced: now needs 1,000 coins, still free |
| F-04 | Medium | a far bid lets a late seller pass the treasurer | fixed |
| F-06 | Medium | one coin keeps makers from a passive buyer | fixed, found in a version that was never deployed |

No way was found to take another trader's funds, to be paid twice, or to make the contract owe more than it holds. Every finding moves the price inside the traders' limits, or denies a trade.

## How to run

```
cd notes/poc && ./sync.sh && cargo test                                      # current contract, 31 green
cd notes/poc && SRC=../versions/23c4d170.rs ./sync.sh && cargo test f0       # first rules, findings red
```

- `findings.rs`: each test states the safe property, red means open. `sound.rs`: attacks that failed. `measured.rs`: what still works, green means still there.
- `versions/`: 23c4d170 has the rules of 3905452 plus order ids chosen by the owner, 4a626646 and ed067428 are later uncommitted versions.
- `fixes/`: f04-f05.patch applies to 4a626646, f06-f07.patch to ed067428. Use `PATCH=../fixes/<name>.patch` with `SRC`.
- `testnet/orders.sh WASM`: the two tests that need a real network.

Line numbers below refer to 3905452 unless another version is named. The example is always a treasurer who sells 100,000 with a limit 20 bp below the reference of 1.17.

## Findings

### F-01 High: a last second order shuts makers out
- Where: lib.rs:306, the maker cap is the unfilled size.
- Steps: in the last second of ORDER a sniper buys 100,000 at the treasurer's public limit. Nothing is unfilled, so every maker gets NoImbalance.
- Measured: a maker offered -5 bp and was refused. The treasurer got 116,766.00 instead of 116,941.50 USDC.
- Test: `f01_a_last_second_snipe_must_not_shut_makers_out`.
- Fix, by the builder: makers may offer up to the whole other side, filled or not.

### F-02 High: a one coin self-trade sets the price
- Where: lib.rs:595, the most matched tick wins by any margin.
- Steps: sell 100,000 at -20 and buy 100,000 at +10 clear at the reference. The buyer adds a buy and a sell of 1 coin at -20. That tick now matches 100,001 and wins.
- Measured: the price falls 20 bp, 234 USDC per 100,000. The coin comes back.
- Tests: `f02_a_one_coin_self_trade_must_not_set_the_price`, `f02_a_one_coin_self_trade_must_not_beat_the_makers`.
- Fix, tested: volumes within 1% of the most count as equal. Cost: up to 1% of the size may stay unmatched.
- **Still open:** a self-trade of 2% does the same. A lone maker can bid -5 bp and then do it after the cutoff: the price falls from 1.169415 to 1.167777, 163.80 USDC per 100,000. Tests: `measured_a_two_percent_self_trade_sets_the_price`, `measured_a_two_percent_self_trade_after_the_cutoff_lowers_the_price`. A second maker with enough size defeats the late form. No full fix was found without a fee.

### F-07 High: an order that never trades sets the price
- Where: lib.rs:595, the leftover tie rule.
- Steps: sell 100,000 at +1 and buy 100,000 at +50 clear at +1. The seller adds a bid of 1 coin at +49. The tick with the smallest leftover is now +50.
- Measured in ed067428, where the 1% band applied: a 2,000 bid at +40 moves the price from +1 to +41, 468 USDC per 100,000. The bid is refunded in full. In the same version one late coin moved it back.
- Tests: `f07_an_order_that_does_not_trade_must_not_set_the_price`, `f07_a_one_coin_bid_that_does_not_trade_must_not_set_the_price`, `f07_one_late_coin_must_not_move_the_price`.
- Fix, tested: leftovers no longer count. Most matched, then nearest the reference, then the lower price.

### F-05 High: a late order takes or cancels a finished match
- Where: 4a626646 and da8a195b let makers sell up to the whole buy side. In the first rules the per order cap allowed it whenever the buyer had some size left over.
- Steps: treasurer and importer are matched at the reference at the cutoff. The importer sells to itself with a limit at -50. The price drops one tick below the treasurer's limit.
- Measured: the treasurer sells 0 of 100,000 and the importer has every coin back. It is a free cancel after the cutoff. With a cap on the unfilled size, eleven orders of 10,000 did the same.
- Tests: four named `f05_...` and `f05_random_late_orders_must_not_undo_a_match`: 300 random books, 1,558 late orders accepted, no ORDER phase order lost more than the 1% band allows. The same test showed a loss of 100% in 4a626646.
- Fix, by the builder: a late order ranks behind the ORDER phase orders that accept the reference (e279984, lib.rs:345).
- **Still open:** a match away from the reference is not final. A seller matched at -20 can buy from itself at the reference after the cutoff and the matched buyer gets nothing. This is the price of the F-01 fix. Test: `measured_a_match_off_the_reference_is_not_final`.

### F-08 High (liveness): two orders prepared together, only one lands
- Where: lib.rs:330, one counter numbers all orders. The number is part of the storage key, and a transaction names its keys before it is sent.
- Steps: two traders prepare an order, then both send it. Whoever lands first changes the number, and the other transaction traps. One order per ledger is enough to keep others out near a deadline. That sustained form was not run.
- Testnet, 3905452: first order 3869f6e7cfcf61bcc005b36228a61a7acde890484cb54f3c8952dae9de5b7898 landed, second 468718fa90996eb20c9607775e2ea88c5c163b1187e09732079dd836101937fe Trapped.
- Fix, found and made by the builder: the key is the owner and an id the owner picks. Testnet, e279984: 76f2f45a291743544828f580a19f85650ccb57c8be95f06b4cdaecac8727a70c and eb23b351f7660d099b267ce0253a753fcad779b05dd0a3f9c28fe33ceab0ab40 both landed.

### F-03 Medium: free self-trades walk or freeze the reference
- Where: lib.rs:670, any trade moves the reference and resets the tick.
- Steps: trade one coin with yourself at the window bottom in each round.
- Measured: after 10 rounds the reference is 4.9% lower and a seller at the old price gets LimitOutsideWindow. Trading one coin at the reference each round keeps the window at 0.5%, so a 2% market move never fits. After 3,474 rounds the reference is 12, where all 101 ticks are one price, for good. That is 7.2 days with 180 second rounds. The coins come back.
- Tests: three named `f03_...`.
- Fix, tested: trades below 1,000 coins do not move the reference or reset the tick, and the reference stops at 10,000.
- **Still open:** 1,000 coins a round do the same, except for the collapse. Test: `measured_a_thousand_coins_a_round_walk_the_reference`. Anyone can walk it back the same way.
- CALLS.md says the window "widens again". It does not while the attacker keeps trading 1,000 a round. Correct that line, and add the 2% self-trade from F-02.

### F-04 Medium: a far bid lets a late seller pass the treasurer
- Where: lib.rs:307, any unfilled bid opens IMBALANCE to sellers.
- Steps: bid 100,000 at -50 in ORDER. After the cutoff a maker bids -5 for the treasurer's order (limit -10 here) and the attacker sells 100,000 at -50.
- Measured: the price is -11 bp, the treasurer sells nothing, the far bid costs 0.
- Test: `f04_a_far_bid_must_not_let_a_late_seller_pass_the_treasurer`. Fixed by the same rule as F-05.

### F-06 Medium: one coin keeps makers from a passive buyer
- Where: 4a626646 and ed067428 only, not in a commit.
- Steps: a buyer bids 100,000 at -10. A griefer sells 1 coin at -9. Late sellers are refused or held above the bid, and nothing trades.
- Test: `f06_one_coin_must_not_keep_makers_from_a_passive_buyer`.
- Fix, tested: the rank rule applies only when the protected side is at least a tenth of the other side's unfilled size. A griefer now needs that tenth.

## Attacks that failed

Run in `sound.rs` on e279984:
- Price and matched size against a brute force over all 101 prices: 400 random books with ties, dust and orders up to the maximum. 309 trades, 64 rounds without one, 409 maker orders, 409 rationed fills.
- Solvency on both tokens with claims in random order. Base dust stayed at one unit per order or less, quote dust at four or less.
- Every phase boundary to the second, also with no gap between rounds: cancel, order, clear and claim one second early and late, second clear, future round.
- A round nobody clears, claimed 1,000 rounds later with the sequence number far past every entry's time to live.
- Double claim, a claim sent by a third party, a claim under another owner's id, and reuse of an open id.
- A frozen owner blocks only their own claim, and it pays after the freeze ends.
- A 5,000,000 order cancelled in the last second leaves the price as it was. Whether people react to it was not tested.
- Cost of clear on the real Wasm: 1,916,128, 1,880,032 and 1,880,544 instructions for 2, 202 and 2,020 orders, 2 entries written each time.

Run on testnet with `orders.sh`, Wasm 4e20fbbb: a filled buyer without a trustline gets token error 13, the others are paid, and the claim pays in full after the trustline is added. Second claim: error 11. The auction ended with 0 of both tokens.

## Sealed orders, contract 571b0e3b (Wasm be437041)

Reviewed on 2026-12-28 before it was deployed. The suites above ran again on this version without a REVEAL phase: 31 green.

| id | severity | what | now |
|---|---|---|---|
| S-01 | Medium | a revealed sale below the reference can be bought back | open, the same rule as the rest of F-05 |
| S-02 | Medium | a REVEAL phase of a few seconds keeps every bond | fixed before deployment: at least 30 seconds, or none |
| S-03 | Low | a small sealed order next to a large open one may be worth abandoning | open, by design |

### S-01 Medium: a revealed sale below the reference can be bought back
- Steps: seal a sale of 100,000 at -20 and reveal it, so the bond comes back. A buyer rests at -10. After the cutoff the seller buys 100,000 from itself at the reference.
- Measured: the buyer gets nothing and the seller has every coin and the bond. A buyer who bids at the reference keeps the fill.
- Test: `measured_a_revealed_sale_below_the_reference_can_still_be_bought_back` in `contracts/auction/src/test/sealed.rs`.
- It needs the dollars for the whole size, and any trader can do it with an open order too. Closing it would let a last second order shut the makers out again (F-01).

### S-02 Medium: a REVEAL phase of a few seconds keeps every bond
- A ledger closes about every five seconds, so with `reveal_secs = 1` most rounds have no moment to reveal in.
- Fix: the constructor refuses 1 to 29. Test: `a_reveal_phase_too_short_to_use_is_refused`. The daily auction gives 1,800 seconds.

### S-03 Low: a small sealed order next to a large open one
- The bond makes walking away the worse choice for that one order. A trader who also sells 100,000 openly and sealed 2,000 more can gain 215 USDC on the large order by leaving the small one shut, for a bond of 23.40.
- It moves the price inside the window only, and nobody trades past their limit.

### Attacks on sealing that failed
- Opening someone else's hash, another round's, another size, side, limit or salt.
- A second reveal, an open order under a sealed id, a seal where no REVEAL phase exists.
- Sealing a buy and a sell of 100,000 and opening the useful one: gains 234 USDC at most and costs a bond of 1,170.
- Collecting an abandoned bond through any function, in the same round or 50 rounds later.
- Random sessions with sealed, abandoned and open orders against a model: what stays in the contract is the abandoned bonds and rounding dust.
- Whether an attacker can fill the ledgers of a REVEAL phase to keep others from opening was not run.

## Mandate, the agent's account

Reviewed on 2026-12-28 before the recorded deployment. Tests: `contracts/mandate/src/test.rs`. The agent's calls in them go through the host's own authorization check, with a test signer in place of a key. The key signature is in the testnet run.

| id | severity | what | now |
|---|---|---|---|
| A-01 | Critical | the agent can send the sell cap to the auction without an order | fixed before release |
| A-02 | Medium | the agent can make a withdrawal of the full balance fail | the owner sets the caps to 0 first |
| A-03 | Low | a signed call that was never sent can be sent later by anyone | signatures of about a minute |

### A-01 Critical: money out ahead of its order
- Steps: the agent signs a tree whose outer call is `transfer(mandate, auction, X)` with an `order` for X listed inside it, then sends only the transfer. The first version added up both calls and saw a balance of zero. The network checks the signature at the outer call and does not require the inner one to run.
- Effect: X stays in the auction with no order behind it, and nobody can take it out.
- The same shape with a `seal` listed under a transfer of dollars reaches the bond cap. The test covers both.
- Fix: the outer call must be the auction's. Test: `a_transfer_cannot_go_out_ahead_of_its_order`, seen red on the first version.

### A-02 Medium: a withdrawal that keeps failing
- An order for 1 euro that lands just before `withdraw` leaves the balance 1 short, so the transfer fails. `set_terms` does not depend on the balance: set the caps to 0, then withdraw.

### Attacks on the mandate that failed
- Another signer, the old agent after a change, a call to `__check_auth` from outside.
- A buy, a limit one unit under the lowest price, one unit over a cap, two orders or cancel and order again to pass the cap.
- A transfer to another address, of another token or amount, an approval, a burn, a contract deployment.
- A sealed order that hides a buy, a larger sale or a lower limit: refused when it opens.
- Several signatures in one transaction: each reads what the one before used. Traced in the host source, not run.

## UNPROVEN

- Archived entries were tested on the local host only, not restored on the network.
- Whether an attacker can keep others out by filling ledgers near a deadline. All orders of a round write the same entry.
- An issuer that freezes the auction contract itself would block payouts in that token. Not run.
- Tokens other than Stellar Asset Contracts.
- How real makers behave. The fixes for F-01 and F-02 help only if a second maker is watching.

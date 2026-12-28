extern crate std;

use super::*;
use soroban_sdk::testutils::{Address as _, EnvTestConfig, Ledger as _};
use std::cell::RefCell;
use std::vec::Vec as V;

include!("test/settings.rs");

const U: i128 = SCALE;
const PERIOD: u64 = 200;
const ORDER: u64 = 100;
const IMBALANCE: u64 = 60;
const START: i128 = 11_700_000;
const T0: u64 = 1_000_000;

struct World {
    env: Env,
    id: Address,
    base: Address,
    quote: Address,
    /// Owner of order n + 1. The tests number orders across all owners.
    owners: RefCell<V<Address>>,
}

impl World {
    fn with(period: u64, start: i128) -> World {
        let env = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        env.mock_all_auths();
        env.cost_estimate().disable_resource_limits();
        env.ledger().set_timestamp(T0);
        let issuer = Address::generate(&env);
        let base = env
            .register_stellar_asset_contract_v2(issuer.clone())
            .address();
        let quote = env.register_stellar_asset_contract_v2(issuer).address();
        let id = env.register(
            Auction,
            settings!(&base, &quote, period, start),
        );
        World {
            env,
            id,
            base,
            quote,
            owners: RefCell::default(),
        }
    }

    fn new() -> World {
        World::with(PERIOD, START)
    }

    fn c(&self) -> AuctionClient<'_> {
        AuctionClient::new(&self.env, &self.id)
    }

    fn rich(&self, amount: i128) -> Address {
        let who = Address::generate(&self.env);
        for asset in [&self.base, &self.quote] {
            token::StellarAssetClient::new(&self.env, asset).mint(&who, &amount);
        }
        who
    }

    fn trader(&self) -> Address {
        self.rich(100_000_000 * U)
    }

    fn bal(&self, who: &Address) -> (i128, i128) {
        (
            token::TokenClient::new(&self.env, &self.base).balance(who),
            token::TokenClient::new(&self.env, &self.quote).balance(who),
        )
    }

    fn at(&self, round: u64, secs: u64) {
        self.env.ledger().set_timestamp(T0 + round * PERIOD + secs);
    }

    fn try_order(&self, who: &Address, side: Side, amount: i128, limit: i128) -> Result<u64, Error> {
        let id = 1 + self.owners.borrow().len() as u64;
        match self.c().try_order(who, &side, &amount, &limit, &id) {
            Ok(_) => {
                self.owners.borrow_mut().push(who.clone());
                Ok(id)
            }
            Err(e) => Err(e.unwrap()),
        }
    }

    fn buy(&self, who: &Address, amount: i128, limit: i128) -> u64 {
        self.try_order(who, Side::Buy, amount, limit).unwrap()
    }

    fn sell(&self, who: &Address, amount: i128, limit: i128) -> u64 {
        self.try_order(who, Side::Sell, amount, limit).unwrap()
    }

    /// The contract's error, or None when the order was accepted.
    fn refusal(&self, who: &Address, side: Side, amount: i128, limit: i128) -> Option<Error> {
        self.try_order(who, side, amount, limit).err()
    }

    fn owner(&self, id: u64) -> Address {
        self.owners.borrow()[id as usize - 1].clone()
    }

    fn claim(&self, id: u64) -> Payout {
        self.c().claim(&self.owner(id), &id)
    }

    fn claim_error(&self, id: u64) -> Option<Error> {
        match self.c().try_claim(&self.owner(id), &id) {
            Ok(_) => None,
            Err(e) => Some(e.unwrap()),
        }
    }

    fn cancel(&self, id: u64) {
        self.c().cancel(&self.owner(id), &id);
    }

    fn cancel_error(&self, id: u64) -> Option<Error> {
        match self.c().try_cancel(&self.owner(id), &id) {
            Ok(_) => None,
            Err(e) => Some(e.unwrap()),
        }
    }
}

/// Price k basis points from START.
fn p(k: i128) -> i128 {
    START + START * k / 10_000
}

mod findings;
mod measured;
mod sound;

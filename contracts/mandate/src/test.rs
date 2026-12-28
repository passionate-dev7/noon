extern crate std;

use super::*;
use auction::{Auction, AuctionClient, Phase, Side, SCALE as U};
use soroban_sdk::{
    auth::{ContractExecutable, CreateContractHostFnContext},
    contract, contractimpl,
    testutils::{Address as _, Ledger as _},
    vec,
    xdr::{
        InvokeContractArgs, ScVal, SorobanAddressCredentials,
        SorobanAddressCredentialsWithDelegates, SorobanAuthorizationEntry,
        SorobanAuthorizedFunction, SorobanAuthorizedInvocation, SorobanCredentials,
        SorobanDelegateSignature, StringM, ToXdr, VecM,
    },
    IntoVal,
};

const T0: u64 = 1_000_000;
const ORDER: u64 = 100;
const REVEAL: u64 = 40;
const PERIOD: u64 = 200;
const START: i128 = 11_700_000;
const FLOOR: i128 = START - START * 20 / 10_000;
const CAP: i128 = 50_000 * U;

/// Signs whatever it is asked to. The real agent on testnet is a key.
#[contract]
struct Signer;

#[contractimpl]
impl CustomAccountInterface for Signer {
    type Signature = ();
    type Error = Error;
    fn __check_auth(_e: Env, _p: Hash<32>, _s: (), _c: Vec<Context>) -> Result<(), Error> {
        Ok(())
    }
}

struct World {
    env: Env,
    owner: Address,
    agent: Address,
    auction: Address,
    id: Address,
    base: Address,
    quote: Address,
    nonce: core::cell::Cell<i64>,
}

fn terms(sell_cap: i128, bond_cap: i128, min_price: i128) -> Terms {
    Terms {
        sell_cap,
        bond_cap,
        min_price,
    }
}

impl World {
    fn new() -> World {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(T0);
        let issuer = Address::generate(&env);
        let token = || {
            env.register_stellar_asset_contract_v2(issuer.clone())
                .address()
        };
        let (base, quote) = (token(), token());
        let auction = env.register(
            Auction,
            (&base, &quote, PERIOD, ORDER, REVEAL, 40u64, START, 1u32),
        );
        let (owner, agent) = (Address::generate(&env), env.register(Signer, ()));
        let id = env.register(
            MandateAccount,
            (&owner, &agent, &auction, terms(CAP, 600 * U, FLOOR)),
        );
        for asset in [&base, &quote] {
            token::StellarAssetClient::new(&env, asset).mint(&id, &(1_000_000 * U));
        }
        World {
            env,
            owner,
            agent,
            auction,
            id,
            base,
            quote,
            nonce: core::cell::Cell::new(0),
        }
    }

    fn c(&self) -> MandateAccountClient<'_> {
        MandateAccountClient::new(&self.env, &self.id)
    }

    fn a(&self) -> AuctionClient<'_> {
        AuctionClient::new(&self.env, &self.auction)
    }

    fn at(&self, round: u64, secs: u64) {
        self.env.ledger().set_timestamp(T0 + round * PERIOD + secs);
    }

    fn bal(&self, asset: &Address) -> i128 {
        token::TokenClient::new(&self.env, asset).balance(&self.id)
    }

    fn call(&self, contract: &Address, name: &str, args: Vec<Val>) -> InvokeContractArgs {
        let args: std::vec::Vec<ScVal> = args
            .iter()
            .map(|v| ScVal::try_from_val(&self.env, &v).unwrap())
            .collect();
        InvokeContractArgs {
            contract_address: contract.into(),
            function_name: StringM::try_from(name).unwrap().into(),
            args: args.try_into().unwrap(),
        }
    }

    /// The authorization the network checks: `signer` signs, as a delegate of the account,
    /// for one auction call and the transfer inside it. Nothing is mocked after this.
    fn sign(&self, signer: &Address, name: &str, args: Vec<Val>, lock: Option<(&Address, i128)>) {
        let root = self.call(&self.auction, name, args);
        let inside = lock.map(|(asset, amount)| {
            self.call(asset, "transfer", self.transfer(&self.auction, amount))
        });
        self.sign_tree(signer, root, inside);
    }

    fn sign_tree(
        &self,
        signer: &Address,
        root: InvokeContractArgs,
        inside: Option<InvokeContractArgs>,
    ) {
        let sub: std::vec::Vec<_> = inside
            .into_iter()
            .map(|call| SorobanAuthorizedInvocation {
                function: SorobanAuthorizedFunction::ContractFn(call),
                sub_invocations: VecM::default(),
            })
            .collect();
        self.nonce.set(self.nonce.get() + 1);
        self.env.set_auths(&[SorobanAuthorizationEntry {
            credentials: SorobanCredentials::AddressWithDelegates(
                SorobanAddressCredentialsWithDelegates {
                    address_credentials: SorobanAddressCredentials {
                        address: (&self.id).into(),
                        nonce: self.nonce.get(),
                        signature_expiration_ledger: 100,
                        signature: ScVal::Void,
                    },
                    delegates: std::vec![SorobanDelegateSignature {
                        address: signer.into(),
                        signature: ScVal::Void,
                        nested_delegates: VecM::default(),
                    }]
                    .try_into()
                    .unwrap(),
                },
            ),
            root_invocation: SorobanAuthorizedInvocation {
                function: SorobanAuthorizedFunction::ContractFn(root),
                sub_invocations: sub.try_into().unwrap(),
            },
        }]);
    }

    fn locks(&self, side: Side, amount: i128, limit: i128) -> (&Address, i128) {
        match side {
            Side::Sell => (&self.base, amount),
            Side::Buy => (&self.quote, (amount * limit + U - 1) / U),
        }
    }

    fn sell_as(&self, signer: &Address, side: Side, amount: i128, limit: i128, id: u64) -> bool {
        let args = (&self.id, side, amount, limit, id).into_val(&self.env);
        self.sign(signer, "order", args, Some(self.locks(side, amount, limit)));
        self.a()
            .try_order(&self.id, &side, &amount, &limit, &id)
            .is_ok()
    }

    fn sell(&self, amount: i128, limit: i128, id: u64) -> bool {
        self.sell_as(&self.agent, Side::Sell, amount, limit, id)
    }

    fn hash(&self, side: Side, amount: i128, limit: i128, salt: &BytesN<32>) -> BytesN<32> {
        let round = self.a().market().round;
        let content = (
            self.auction.clone(),
            self.id.clone(),
            round,
            side,
            amount,
            limit,
            salt.clone(),
        );
        self.env
            .crypto()
            .sha256(&content.to_xdr(&self.env))
            .to_bytes()
    }

    fn seal(&self, hash: &BytesN<32>, bond: i128, id: u64) -> bool {
        let round = self.a().market().round;
        let args = (&self.id, round, hash, bond, id).into_val(&self.env);
        self.sign(&self.agent, "seal", args, Some((&self.quote, bond)));
        self.a()
            .try_seal(&self.id, &round, hash, &bond, &id)
            .is_ok()
    }

    fn reveal(
        &self,
        signer: &Address,
        id: u64,
        side: Side,
        amount: i128,
        limit: i128,
        salt: &BytesN<32>,
    ) -> bool {
        let args = (&self.id, id, side, amount, limit, salt).into_val(&self.env);
        self.sign(
            signer,
            "reveal",
            args,
            Some(self.locks(side, amount, limit)),
        );
        self.a()
            .try_reveal(&self.id, &id, &side, &amount, &limit, salt)
            .is_ok()
    }

    /// The reason the account gives. The auction only sees a refused signature.
    fn verdict(&self, calls: &[(&Address, &str, Vec<Val>)]) -> Result<Used, Error> {
        let mut contexts = Vec::new(&self.env);
        for (contract, name, args) in calls {
            contexts.push_back(Context::Contract(ContractContext {
                contract: (*contract).clone(),
                fn_name: Symbol::new(&self.env, name),
                args: args.clone(),
            }));
        }
        self.env
            .as_contract(&self.id, || spend(&self.env, &load(&self.env), contexts))
    }

    fn order(&self, side: Side, amount: i128, limit: i128) -> Vec<Val> {
        (&self.id, side, amount, limit, 1u64).into_val(&self.env)
    }

    fn transfer(&self, to: &Address, amount: i128) -> Vec<Val> {
        (&self.id, to, amount).into_val(&self.env)
    }
}

#[test]
fn the_agent_sells_within_the_cap_and_the_cap_returns_with_the_next_round() {
    let w = World::new();
    assert!(w.sell(30_000 * U, START, 1));
    assert!(!w.sell(20_000 * U + 1, START, 2));
    assert!(w.sell(20_000 * U, START, 3));
    assert!(!w.sell(U, START, 4));
    assert_eq!(w.c().used().sold, CAP);
    assert_eq!(w.bal(&w.base), 950_000 * U);
    w.at(1, 0);
    assert_eq!(w.c().used().sold, 0);
    assert!(w.sell(CAP, START, 5));
}

#[test]
fn a_cancelled_order_comes_back_but_still_counts() {
    let w = World::new();
    assert!(w.sell(CAP, START, 1));
    w.sign(&w.agent, "cancel", (&w.id, 1u64).into_val(&w.env), None);
    w.a().cancel(&w.id, &1);
    assert_eq!(w.bal(&w.base), 1_000_000 * U);
    assert!(!w.sell(U, START, 2));
}

#[test]
fn a_sealed_sale_runs_to_the_payout_on_the_agents_signature_alone() {
    let w = World::new();
    let buyer = Address::generate(&w.env);
    token::StellarAssetClient::new(&w.env, &w.quote).mint(&buyer, &(100_000 * U));
    let salt = BytesN::from_array(&w.env, &[7; 32]);
    let hash = w.hash(Side::Sell, CAP, FLOOR, &salt);
    assert!(w.seal(&hash, 585 * U, 1));
    assert_eq!(w.c().used().bonded, 585 * U);
    assert_eq!(w.c().used().sold, 0);
    w.at(0, ORDER);
    assert!(w.reveal(&w.agent, 1, Side::Sell, CAP, FLOOR, &salt));
    assert_eq!(w.c().used().sold, CAP);
    assert_eq!(w.bal(&w.quote), 1_000_000 * U);
    w.at(0, ORDER + REVEAL);
    assert_eq!(w.a().market().phase, Phase::Imbalance);
    w.env.mock_all_auths();
    w.a().order(&buyer, &Side::Buy, &CAP, &START, &1);
    w.at(1, 0);
    w.env.set_auths(&[]);
    let paid = w.a().claim(&w.id, &1);
    assert_eq!((paid.filled, paid.base), (CAP, 0));
    assert_eq!(w.bal(&w.quote), 1_000_000 * U + 58_500 * U);
}

#[test]
fn the_bonds_at_risk_in_a_round_are_capped() {
    let w = World::new();
    let hash = BytesN::from_array(&w.env, &[1; 32]);
    assert!(w.seal(&hash, 400 * U, 1));
    assert!(!w.seal(&hash, 200 * U + 1, 2));
    assert!(w.seal(&hash, 200 * U, 3));
    assert_eq!(w.bal(&w.quote), 1_000_000 * U - 600 * U);
}

#[test]
fn a_sealed_order_cannot_hide_what_the_terms_refuse() {
    let w = World::new();
    let salt = BytesN::from_array(&w.env, &[7; 32]);
    let below = FLOOR - 1;
    assert!(w.seal(&w.hash(Side::Sell, CAP + U, START, &salt), 600 * U, 1));
    w.at(1, 0);
    assert!(w.seal(&w.hash(Side::Sell, U, below, &salt), 600 * U, 2));
    w.at(2, 0);
    assert!(w.seal(&w.hash(Side::Buy, U, START, &salt), 600 * U, 3));
    w.at(0, ORDER);
    assert!(!w.reveal(&w.agent, 1, Side::Sell, CAP + U, START, &salt));
    w.at(1, ORDER);
    assert!(!w.reveal(&w.agent, 2, Side::Sell, U, below, &salt));
    w.at(2, ORDER);
    assert!(!w.reveal(&w.agent, 3, Side::Buy, U, START, &salt));
    assert_eq!(w.bal(&w.base), 1_000_000 * U);
}

#[test]
fn nobody_else_can_sign_for_the_account() {
    let w = World::new();
    let stranger = w.env.register(Signer, ());
    assert!(!w.sell_as(&stranger, Side::Sell, U, START, 1));
    // the owner names a new agent: the old one is out
    w.env.mock_all_auths();
    w.c().set_terms(&stranger, &terms(CAP, 0, FLOOR));
    assert!(w.sell_as(&stranger, Side::Sell, U, START, 1));
    assert!(!w.sell(U, START, 2));
}

#[test]
fn every_refusal_has_its_reason() {
    let w = World::new();
    let other = Address::generate(&w.env);
    let (a, b, q) = (&w.auction, &w.base, &w.quote);
    let one = |contract, name, args| w.verdict(&[(contract, name, args)]);
    let order = |side, amount, limit| one(a, "order", w.order(side, amount, limit));

    assert_eq!(order(Side::Buy, U, START), Err(Error::OnlySells));
    assert_eq!(order(Side::Sell, U, FLOOR - 1), Err(Error::BelowMinPrice));
    assert_eq!(order(Side::Sell, CAP + 1, FLOOR), Err(Error::AboveSellCap));
    assert_eq!(order(Side::Sell, 0, FLOOR), Err(Error::AboveSellCap));
    assert_eq!(order(Side::Sell, -1, FLOOR), Err(Error::AboveSellCap));
    assert_eq!(order(Side::Sell, CAP, FLOOR).unwrap().sold, CAP);

    // the same call on another contract, another call on the auction
    let sale = w.order(Side::Sell, U, START);
    assert_eq!(one(&other, "order", sale.clone()), Err(Error::NotAllowed));
    assert_eq!(one(a, "clear", vec![&w.env]), Err(Error::NotAllowed));

    let deploy = Context::CreateContractHostFn(CreateContractHostFnContext {
        executable: ContractExecutable::Wasm(BytesN::from_array(&w.env, &[1; 32])),
        salt: BytesN::from_array(&w.env, &[1; 32]),
    });
    let deployed = w
        .env
        .as_contract(&w.id, || spend(&w.env, &load(&w.env), vec![&w.env, deploy]));
    assert_eq!(deployed, Err(Error::NotAllowed));

    // money leaves only with an order that asks for it, and only to the auction
    for asset in [b, q] {
        let gift = one(asset, "transfer", w.transfer(a, U));
        assert_eq!(gift, Err(Error::NotAllowed));
        let theft = one(asset, "transfer", w.transfer(&other, U));
        assert_eq!(theft, Err(Error::NotAllowed));
        let burn = one(asset, "burn", (&w.id, U).into_val(&w.env));
        assert_eq!(burn, Err(Error::NotAllowed));
        let approval = one(asset, "approve", w.transfer(a, U));
        assert_eq!(approval, Err(Error::NotAllowed));
    }
    let with = |asset, to, amount| {
        w.verdict(&[
            (a, "order", sale.clone()),
            (asset, "transfer", w.transfer(to, amount)),
        ])
    };
    assert!(with(b, a, U).is_ok());
    assert_eq!(with(b, a, U + 1), Err(Error::NotAllowed));
    assert_eq!(with(b, &other, U), Err(Error::NotAllowed));
    assert_eq!(with(q, a, U), Err(Error::NotAllowed));
    assert_eq!(with(&other, a, U), Err(Error::NotAllowed));
    assert_eq!(with(b, a, -U), Err(Error::NotAllowed));

    let approve = [(a, "order", sale.clone()), (b, "approve", w.transfer(a, U))];
    assert_eq!(w.verdict(&approve), Err(Error::NotAllowed));
    let twice = [(a, "order", sale.clone()), (a, "order", sale.clone())];
    assert_eq!(w.verdict(&twice), Err(Error::NotAllowed));
    let cancel: Vec<Val> = (&w.id, 1u64).into_val(&w.env);
    assert!(one(a, "cancel", cancel.clone()).is_ok());
    let with_cancel = [(a, "cancel", cancel), (b, "transfer", w.transfer(a, U))];
    assert_eq!(w.verdict(&with_cancel), Err(Error::NotAllowed));
    let seal: Vec<Val> = (
        &w.id,
        0u64,
        BytesN::from_array(&w.env, &[1; 32]),
        0i128,
        1u64,
    )
        .into_val(&w.env);
    assert_eq!(one(a, "seal", seal), Err(Error::AboveBondCap));
}

#[test]
fn only_the_owner_changes_terms_and_withdraws() {
    let w = World::new();
    w.env.set_auths(&[]);
    assert!(w
        .c()
        .try_set_terms(&w.agent, &terms(2 * CAP, 0, 1))
        .is_err());
    assert!(w.c().try_withdraw(&w.base, &w.agent, &U).is_err());

    w.env.mock_all_auths();
    w.c().withdraw(&w.base, &w.owner, &(400_000 * U));
    assert_eq!(w.env.auths()[0].0, w.owner);
    assert_eq!(w.bal(&w.base), 600_000 * U);
    w.c().set_terms(&w.agent, &terms(0, 0, FLOOR));
    assert_eq!(w.env.auths()[0].0, w.owner);
    assert!(!w.sell(U, START, 1));
}

#[test]
fn terms_must_make_sense() {
    let w = World::new();
    for bad in [terms(-1, 0, 1), terms(0, -1, 1), terms(0, 0, 0)] {
        assert_eq!(
            w.c().try_set_terms(&w.agent, &bad),
            Err(Ok(Error::BadTerms))
        );
    }
    let m = w.c().mandate();
    assert_eq!((m.base, m.quote), (w.base.clone(), w.quote.clone()));
    assert_eq!((m.genesis, m.period_secs), (T0, PERIOD));
    assert_eq!(m.terms, terms(CAP, 600 * U, FLOOR));
}

/// The network does not run every call a signature lists. A transfer signed as the outer
/// call, with an order listed inside it, would move money and never place the order.
#[test]
fn a_transfer_cannot_go_out_ahead_of_its_order() {
    let w = World::new();
    for (asset, name, args) in [
        (&w.base, "order", w.order(Side::Sell, U, START)),
        (
            &w.quote,
            "seal",
            (&w.id, 0u64, BytesN::from_array(&w.env, &[1; 32]), U, 1u64).into_val(&w.env),
        ),
    ] {
        w.sign_tree(
            &w.agent,
            w.call(asset, "transfer", w.transfer(&w.auction, U)),
            Some(w.call(&w.auction, name, args)),
        );
        let sent = token::TokenClient::new(&w.env, asset).try_transfer(&w.id, &w.auction, &U);
        assert!(sent.is_err());
        assert_eq!(w.bal(asset), 1_000_000 * U);
    }
}

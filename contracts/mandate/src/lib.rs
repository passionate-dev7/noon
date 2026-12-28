//! Mandate: an account that holds an owner's euros and lets one agent sell them in
//! one auction, within terms the owner sets. The terms are in contracts/CALLS.md.
#![no_std]

use soroban_sdk::{
    auth::{Context, ContractContext, CustomAccountInterface},
    contract, contracterror, contractevent, contractimpl, contracttype,
    crypto::Hash,
    token, Address, BytesN, Env, Map, Symbol, TryFromVal, Val, Vec,
};

/// The auction's code for a sell order.
const SELL: u32 = 1;
const TTL_THRESHOLD: u32 = 120_960;
const TTL_EXTEND: u32 = 518_400;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    BadTerms = 1,
    /// Not a call the agent may make: anything but `order`, `seal`, `reveal` and
    /// `cancel` in the one auction, with the transfer inside it.
    NotAllowed = 2,
    OnlySells = 3,
    BelowMinPrice = 4,
    AboveSellCap = 5,
    AboveBondCap = 6,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Terms {
    /// Base the agent may offer in one auction round.
    pub sell_cap: i128,
    /// Quote the agent may put at risk as sealed order bonds in one round.
    pub bond_cap: i128,
    /// The lowest limit an order may carry, in quote per base times SCALE.
    pub min_price: i128,
}

/// What the agent signed for in one round. A cancelled order still counts.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Used {
    pub round: u64,
    pub sold: i128,
    pub bonded: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Mandate {
    pub owner: Address,
    pub agent: Address,
    pub auction: Address,
    pub base: Address,
    pub quote: Address,
    pub genesis: u64,
    pub period_secs: u64,
    pub terms: Terms,
}

#[contracttype]
enum Key {
    Mandate,
    Used,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct MandateSet {
    #[topic]
    pub owner: Address,
    #[topic]
    pub agent: Address,
    pub sell_cap: i128,
    pub bond_cap: i128,
    pub min_price: i128,
}

#[contract]
pub struct MandateAccount;

#[contractimpl]
impl MandateAccount {
    /// The auction and the owner are fixed for good. The pair and the round clock are
    /// read from the auction once: it has no way to change them.
    pub fn __constructor(
        env: Env,
        owner: Address,
        agent: Address,
        auction: Address,
        terms: Terms,
    ) -> Result<(), Error> {
        let config: Map<Symbol, Val> =
            env.invoke_contract(&auction, &Symbol::new(&env, "config"), Vec::new(&env));
        let mandate = Mandate {
            owner,
            agent,
            auction,
            base: field(&env, &config, "base"),
            quote: field(&env, &config, "quote"),
            genesis: field(&env, &config, "genesis"),
            period_secs: field(&env, &config, "period_secs"),
            terms,
        };
        set(&env, &mandate)
    }

    /// Replace the agent and the terms, at any time. Caps of 0 stop the agent. An owner
    /// who names themself can cancel the agent's open orders, and can open a sealed one if
    /// the agent shared its content.
    pub fn set_terms(env: Env, agent: Address, terms: Terms) -> Result<(), Error> {
        let mut mandate = load(&env);
        mandate.owner.require_auth();
        mandate.agent = agent;
        mandate.terms = terms;
        set(&env, &mandate)
    }

    /// Move funds out. Set the caps to 0 first: an order the agent lands just before this
    /// call takes its funds out of the balance.
    pub fn withdraw(env: Env, asset: Address, to: Address, amount: i128) {
        load(&env).owner.require_auth();
        token::TokenClient::new(&env, &asset).transfer(
            &env.current_contract_address(),
            &to,
            &amount,
        );
    }

    pub fn mandate(env: Env) -> Mandate {
        load(&env)
    }

    /// What the agent used of its caps in the running round.
    pub fn used(env: Env) -> Used {
        used(&env, &load(&env))
    }
}

#[contractimpl]
impl CustomAccountInterface for MandateAccount {
    /// The agent signs as a delegate of this account (CAP-71), so it can be a key, a
    /// multisig account or another contract.
    type Signature = ();
    type Error = Error;

    fn __check_auth(
        env: Env,
        _payload: Hash<32>,
        _signature: (),
        contexts: Vec<Context>,
    ) -> Result<(), Error> {
        let mandate = load(&env);
        env.custom_account().delegate_auth(&mandate.agent);
        let used = spend(&env, &mandate, contexts)?;
        env.storage().instance().set(&Key::Used, &used);
        extend(&env);
        Ok(())
    }
}

/// Check the call the agent signed for against the terms. Returns the caps used after it.
///
/// The network lists a call before the calls inside it, and does not promise that the inner
/// ones run. So the outer one must be the auction's: then a transfer listed with it can
/// only happen inside it.
fn spend(env: &Env, mandate: &Mandate, contexts: Vec<Context>) -> Result<Used, Error> {
    let call = match contexts.first() {
        Some(Context::Contract(call)) if call.contract == mandate.auction => call,
        _ => return Err(Error::NotAllowed),
    };
    let mut used = used(env, mandate);
    let locks = if is(env, &call, "order") {
        let (_, side, amount, limit, _): (Address, u32, i128, i128, u64) = args(env, &call)?;
        Some((
            &mandate.base,
            sale(mandate, &mut used, side, amount, limit)?,
        ))
    } else if is(env, &call, "reveal") {
        let (_, _, side, amount, limit, _): (Address, u64, u32, i128, i128, BytesN<32>) =
            args(env, &call)?;
        Some((
            &mandate.base,
            sale(mandate, &mut used, side, amount, limit)?,
        ))
    } else if is(env, &call, "seal") {
        let (_, _, _, bond, _): (Address, u64, BytesN<32>, i128, u64) = args(env, &call)?;
        if bond <= 0 || bond > mandate.terms.bond_cap - used.bonded {
            return Err(Error::AboveBondCap);
        }
        used.bonded += bond;
        Some((&mandate.quote, bond))
    } else if is(env, &call, "cancel") {
        None
    } else {
        return Err(Error::NotAllowed);
    };
    // Inside it: the transfer of what the call locks, nothing else.
    for context in contexts.iter().skip(1) {
        let (Context::Contract(inner), Some((asset, amount))) = (context, locks) else {
            return Err(Error::NotAllowed);
        };
        if inner.contract != *asset || !is(env, &inner, "transfer") {
            return Err(Error::NotAllowed);
        }
        let (_, to, moved): (Address, Address, i128) = args(env, &inner)?;
        if to != mandate.auction || moved != amount {
            return Err(Error::NotAllowed);
        }
    }
    Ok(used)
}

/// Check a sale against the terms and count it. Returns what it locks.
fn sale(
    mandate: &Mandate,
    used: &mut Used,
    side: u32,
    amount: i128,
    limit: i128,
) -> Result<i128, Error> {
    if side != SELL {
        return Err(Error::OnlySells);
    }
    if limit < mandate.terms.min_price {
        return Err(Error::BelowMinPrice);
    }
    if amount <= 0 || amount > mandate.terms.sell_cap - used.sold {
        return Err(Error::AboveSellCap);
    }
    used.sold += amount;
    Ok(amount)
}

fn is(env: &Env, call: &ContractContext, name: &str) -> bool {
    call.fn_name == Symbol::new(env, name)
}

fn args<T: TryFromVal<Env, Val>>(env: &Env, call: &ContractContext) -> Result<T, Error> {
    T::try_from_val(env, call.args.as_val()).map_err(|_| Error::NotAllowed)
}

fn field<T: TryFromVal<Env, Val>>(env: &Env, config: &Map<Symbol, Val>, name: &str) -> T {
    let value = config.get_unchecked(Symbol::new(env, name));
    T::try_from_val(env, &value).unwrap_or_else(|_| panic!())
}

fn set(env: &Env, mandate: &Mandate) -> Result<(), Error> {
    let terms = &mandate.terms;
    if terms.sell_cap < 0 || terms.bond_cap < 0 || terms.min_price <= 0 {
        return Err(Error::BadTerms);
    }
    env.storage().instance().set(&Key::Mandate, mandate);
    extend(env);
    MandateSet {
        owner: mandate.owner.clone(),
        agent: mandate.agent.clone(),
        sell_cap: terms.sell_cap,
        bond_cap: terms.bond_cap,
        min_price: terms.min_price,
    }
    .publish(env);
    Ok(())
}

fn load(env: &Env) -> Mandate {
    env.storage().instance().get(&Key::Mandate).unwrap()
}

fn used(env: &Env, mandate: &Mandate) -> Used {
    let round = (env.ledger().timestamp() - mandate.genesis) / mandate.period_secs;
    env.storage()
        .instance()
        .get(&Key::Used)
        .filter(|used: &Used| used.round == round)
        .unwrap_or(Used {
            round,
            sold: 0,
            bonded: 0,
        })
}

fn extend(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

#[cfg(test)]
mod test;

#![no_std]

//! One immutable close per contract. All customer rows in the public demo are
//! synthetic. A real distributor must never publish a client file here.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    token::TokenClient, Address, Env, Map, String, Vec,
};

#[cfg(test)]
mod test;

const NEW: u32 = 0;
const PROPOSED: u32 = 1;
const LOCKED: u32 = 2;
const CORRECTED: u32 = 3;
const FUNDED: u32 = 4;
const SETTLED: u32 = 5;
const MAX_ROWS: u32 = 16;
const SHARE_SCALE: i128 = 100_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadSetup = 1,
    WrongStage = 2,
    InvalidBook = 3,
    Duplicate = 4,
    Unbalanced = 5,
    BookMismatch = 6,
    BadPrice = 7,
    BadFunding = 8,
    UnknownOrder = 9,
    NotSeller = 10,
    AlreadyPaid = 11,
    Overflow = 12,
    PriceMismatch = 13,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Order {
    pub brokered: bool,
    pub id: u32,
    pub recipient: Address,
    pub sell: bool,
    /// Positive hundred-thousandths of one share. Side is encoded separately.
    pub units: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Summary {
    pub admin: Address,
    pub attested_price: i128,
    pub broker: Address,
    /// Immutable class, currency, applicable NAV date and source revision.
    pub case_id: String,
    pub corrected: i128,
    pub liability: i128,
    pub paid: i128,
    pub price: i128,
    pub reserved: i128,
    pub reviewer: Address,
    pub stage: u32,
    pub token: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Claim {
    /// Original entitlement, retained after payment for auditing.
    pub amount: i128,
    pub paid: bool,
    pub recipient: Address,
}

#[contracttype]
enum Key {
    State,
    Executions,
    Paid(u32),
}

#[contractevent]
pub struct Proposed {
    pub count: u32,
    pub price: i128,
}

#[contractevent]
pub struct ExecutionsAttested {
    pub case_id: String,
    pub count: u32,
    pub price: i128,
}

#[contractevent]
pub struct PriceAttested {
    pub case_id: String,
    pub price: i128,
}

#[contractevent]
pub struct Locked {
    pub case_id: String,
    pub price: i128,
}

#[contractevent]
pub struct Corrected {
    pub price: i128,
    pub liability: i128,
}

#[contractevent]
pub struct Funded {
    #[topic]
    pub sponsor: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Paid {
    #[topic]
    pub id: u32,
    #[topic]
    pub recipient: Address,
    pub amount: i128,
    pub remaining: i128,
}

#[contract]
pub struct ExitParity;

fn save(env: &Env, state: &Summary) {
    // One bounded persistent instance includes the rows and spent markers.
    // None can expire separately and reopen a paid claim.
    let instance = env.storage().instance();
    instance.set(&Key::State, state);
    let horizon = env.storage().max_ttl().min(518_400);
    instance.extend_ttl(horizon / 2, horizon);
}

fn require_stage(state: &Summary, expected: u32) -> Result<(), Error> {
    if state.stage != expected {
        return Err(Error::WrongStage);
    }
    Ok(())
}

fn validate(env: &Env, orders: &Vec<Order>) -> Result<(), Error> {
    if !(3..=MAX_ROWS).contains(&orders.len()) {
        return Err(Error::InvalidBook);
    }
    let mut ids = Map::<u32, bool>::new(env);
    let mut recipients = Map::<Address, bool>::new(env);
    let mut direct = false;
    let mut redeemed = 0_i128;
    let mut purchased = 0_i128;
    let vault = env.current_contract_address();
    for row in orders.iter() {
        if row.id == 0 || row.units <= 0 || row.recipient == vault {
            return Err(Error::InvalidBook);
        }
        if ids.contains_key(row.id) || recipients.contains_key(row.recipient.clone()) {
            return Err(Error::Duplicate);
        }
        ids.set(row.id, true);
        recipients.set(row.recipient, true);
        match (row.brokered, row.sell) {
            (false, true) => direct = true,
            (false, false) => return Err(Error::InvalidBook),
            (true, true) => redeemed = redeemed.checked_add(row.units).ok_or(Error::Overflow)?,
            (true, false) => purchased = purchased.checked_add(row.units).ok_or(Error::Overflow)?,
        }
    }
    if !direct || redeemed == 0 || purchased == 0 {
        return Err(Error::InvalidBook);
    }
    if redeemed != purchased {
        return Err(Error::Unbalanced);
    }
    Ok(())
}

fn entitlement(row: &Order, delta: i128) -> Result<i128, Error> {
    if !row.sell || delta == 0 {
        return Ok(0);
    }
    // Round each seller to the nearest token atom, ties up. Split both
    // factors so intermediate multiplication cannot overflow a valid result.
    let whole = row.units / SHARE_SCALE;
    let part = row.units % SHARE_SCALE;
    let fractional = part * (delta / SHARE_SCALE);
    let rounded = (part * (delta % SHARE_SCALE) + SHARE_SCALE / 2) / SHARE_SCALE;
    let amount = whole
        .checked_mul(delta)
        .and_then(|n| n.checked_add(fractional))
        .and_then(|n| n.checked_add(rounded))
        .ok_or(Error::Overflow)?;
    if amount == 0 {
        return Err(Error::BadPrice);
    }
    Ok(amount)
}

fn total_due(env: &Env, delta: i128) -> Result<i128, Error> {
    let mut total = 0_i128;
    for row in ExitParity::executions(env.clone()).iter() {
        total = total
            .checked_add(entitlement(&row, delta)?)
            .ok_or(Error::Overflow)?;
    }
    Ok(total)
}

#[contractimpl]
impl ExitParity {
    pub fn __constructor(
        env: Env,
        admin: Address,
        broker: Address,
        token: Address,
        case_id: String,
        reviewer: Address,
    ) {
        if admin == broker
            || reviewer == admin
            || reviewer == broker
            || case_id.len() == 0
            || case_id.len() > 96
            || token == env.current_contract_address()
        {
            panic_with_error!(&env, Error::BadSetup);
        }
        save(
            &env,
            &Summary {
                admin,
                attested_price: 0,
                broker,
                reviewer,
                case_id,
                corrected: 0,
                liability: 0,
                paid: 0,
                price: 0,
                reserved: 0,
                stage: NEW,
                token,
            },
        );
    }

    /// A separate execution desk signs the full journal once, before the
    /// broker's export. The journal must come from an independent source.
    pub fn attest_book(env: Env, price: i128, orders: Vec<Order>) -> Result<(), Error> {
        let mut state = Self::summary(env.clone());
        state.reviewer.require_auth();
        require_stage(&state, NEW)?;
        if state.price != 0 {
            return Err(Error::WrongStage);
        }
        if price <= 0 {
            return Err(Error::BadPrice);
        }
        validate(&env, &orders)?;
        env.storage().instance().set(&Key::Executions, &orders);
        state.price = price;
        save(&env, &state);
        ExecutionsAttested {
            case_id: state.case_id,
            count: orders.len(),
            price,
        }
        .publish(&env);
        Ok(())
    }

    /// The broker signs the entire gross book, even though its net units are zero.
    pub fn propose(env: Env, price: i128, orders: Vec<Order>) -> Result<(), Error> {
        let mut state = Self::summary(env.clone());
        state.broker.require_auth();
        require_stage(&state, NEW)?;
        if state.price == 0 {
            return Err(Error::WrongStage);
        }
        if state.price != price || Self::executions(env.clone()) != orders {
            return Err(Error::BookMismatch);
        }
        state.stage = PROPOSED;
        save(&env, &state);
        Proposed {
            count: orders.len(),
            price,
        }
        .publish(&env);
        Ok(())
    }

    /// Exact typed equality includes order, side, owner, route, units and price.
    pub fn verify(env: Env, price: i128, orders: Vec<Order>) -> Result<bool, Error> {
        let state = Self::summary(env.clone());
        if state.stage == NEW {
            return Err(Error::WrongStage);
        }
        if state.price != price || Self::orders(env) != orders {
            return Err(Error::BookMismatch);
        }
        Ok(true)
    }

    /// The transfer agent countersigns precisely the previously proposed rows.
    pub fn accept(env: Env, price: i128, orders: Vec<Order>) -> Result<(), Error> {
        let mut state = Self::summary(env.clone());
        state.admin.require_auth();
        require_stage(&state, PROPOSED)?;
        Self::verify(env.clone(), price, orders)?;
        state.stage = LOCKED;
        save(&env, &state);
        Locked {
            case_id: state.case_id,
            price,
        }
        .publish(&env);
        Ok(())
    }

    /// Match the signed price record to the pre-bound case. Arithmetic is
    /// checked before locking a revision to avoid stranding unfundable claims.
    pub fn attest_price(env: Env, case_id: String, new_price: i128) -> Result<(), Error> {
        let mut state = Self::summary(env.clone());
        state.reviewer.require_auth();
        require_stage(&state, LOCKED)?;
        if state.attested_price != 0 {
            return Err(Error::WrongStage);
        }
        if case_id != state.case_id {
            return Err(Error::PriceMismatch);
        }
        if new_price <= state.price {
            return Err(Error::BadPrice);
        }
        total_due(&env, new_price - state.price)?;
        state.attested_price = new_price;
        save(&env, &state);
        PriceAttested {
            case_id,
            price: new_price,
        }
        .publish(&env);
        Ok(())
    }

    /// Check a candidate against the price record even after settlement.
    pub fn verify_price(env: Env, case_id: String, new_price: i128) -> Result<bool, Error> {
        let state = Self::summary(env);
        if new_price <= 0 || case_id != state.case_id || state.attested_price != new_price {
            return Err(Error::PriceMismatch);
        }
        Ok(true)
    }

    /// The administrator countersigns the exact reviewed key and value.
    pub fn correct(env: Env, case_id: String, new_price: i128) -> Result<(), Error> {
        let mut state = Self::summary(env.clone());
        state.admin.require_auth();
        require_stage(&state, LOCKED)?;
        if new_price <= state.price {
            return Err(Error::BadPrice);
        }
        Self::verify_price(env.clone(), case_id, new_price)?;
        let liability = total_due(&env, new_price - state.price)?;
        state.corrected = new_price;
        state.liability = liability;
        state.stage = CORRECTED;
        save(&env, &state);
        Corrected {
            price: new_price,
            liability,
        }
        .publish(&env);
        Ok(())
    }

    /// Funding must cover the entire liability in a single authenticated transfer.
    pub fn fund(env: Env, sponsor: Address, amount: i128) -> Result<(), Error> {
        let mut state = Self::summary(env.clone());
        require_stage(&state, CORRECTED)?;
        let vault = env.current_contract_address();
        if amount != state.liability || sponsor == vault {
            return Err(Error::BadFunding);
        }
        sponsor.require_auth();
        let token = TokenClient::new(&env, &state.token);
        let before = token.balance(&vault);
        token.transfer(&sponsor, &vault, &amount);
        if token.balance(&vault).checked_sub(before) != Some(amount) {
            return Err(Error::BadFunding);
        }
        state.reserved = amount;
        state.stage = FUNDED;
        save(&env, &state);
        Funded { sponsor, amount }.publish(&env);
        Ok(())
    }

    /// Anyone may relay one payout. There is deliberately no destination argument.
    pub fn pay(env: Env, id: u32) -> Result<(), Error> {
        let mut state = Self::summary(env.clone());
        let claim = Self::claim(env.clone(), id)?;
        if claim.paid {
            return Err(Error::AlreadyPaid);
        }
        require_stage(&state, FUNDED)?;
        if claim.amount == 0 {
            return Err(Error::NotSeller);
        }
        // A failed SAC call aborts this invocation. Other orders settle separately.
        TokenClient::new(&env, &state.token).transfer(
            &env.current_contract_address(),
            &claim.recipient,
            &claim.amount,
        );
        env.storage().instance().set(&Key::Paid(id), &true);
        state.paid = state
            .paid
            .checked_add(claim.amount)
            .ok_or(Error::Overflow)?;
        state.reserved = state.liability - state.paid;
        if state.reserved == 0 {
            state.stage = SETTLED;
        }
        save(&env, &state);
        Paid {
            id,
            recipient: claim.recipient,
            amount: claim.amount,
            remaining: state.reserved,
        }
        .publish(&env);
        Ok(())
    }

    pub fn summary(env: Env) -> Summary {
        env.storage().instance().get(&Key::State).unwrap()
    }

    pub fn orders(env: Env) -> Vec<Order> {
        if Self::summary(env.clone()).stage == NEW {
            return Vec::new(&env);
        }
        Self::executions(env)
    }

    pub fn executions(env: Env) -> Vec<Order> {
        env.storage()
            .instance()
            .get(&Key::Executions)
            .unwrap_or_else(|| Vec::new(&env))
    }

    pub fn claim(env: Env, id: u32) -> Result<Claim, Error> {
        let state = Self::summary(env.clone());
        let row = Self::orders(env.clone())
            .iter()
            .find(|r| r.id == id)
            .ok_or(Error::UnknownOrder)?;
        let delta = if state.stage >= CORRECTED {
            state.corrected - state.price
        } else {
            0
        };
        Ok(Claim {
            amount: entitlement(&row, delta)?,
            paid: env.storage().instance().has(&Key::Paid(id)),
            recipient: row.recipient,
        })
    }
}

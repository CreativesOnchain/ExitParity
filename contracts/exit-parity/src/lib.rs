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
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Order {
    pub brokered: bool,
    pub id: u32,
    pub recipient: Address,
    pub sell: bool,
    /// Whole shares, always positive. The side is encoded separately.
    pub units: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Summary {
    pub admin: Address,
    pub broker: Address,
    pub case_id: String,
    pub corrected: i128,
    pub liability: i128,
    pub paid: i128,
    pub price: i128,
    pub reserved: i128,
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
    Orders,
    Paid(u32),
}

#[contractevent]
pub struct Proposed {
    pub count: u32,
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
    if row.sell {
        row.units.checked_mul(delta).ok_or(Error::Overflow)
    } else {
        Ok(0)
    }
}

#[contractimpl]
impl ExitParity {
    pub fn __constructor(
        env: Env,
        admin: Address,
        broker: Address,
        token: Address,
        case_id: String,
    ) {
        if admin == broker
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
                broker,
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

    /// The broker signs the entire gross book, even though its net units are zero.
    pub fn propose(env: Env, price: i128, orders: Vec<Order>) -> Result<(), Error> {
        let mut state = Self::summary(env.clone());
        state.broker.require_auth();
        require_stage(&state, NEW)?;
        if price <= 0 {
            return Err(Error::BadPrice);
        }
        validate(&env, &orders)?;
        env.storage().instance().set(&Key::Orders, &orders);
        state.stage = PROPOSED;
        state.price = price;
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

    /// One authorized upward correction. No new payees or payout file are accepted.
    pub fn correct(env: Env, new_price: i128) -> Result<(), Error> {
        let mut state = Self::summary(env.clone());
        state.admin.require_auth();
        require_stage(&state, LOCKED)?;
        if new_price <= state.price {
            return Err(Error::BadPrice);
        }
        let delta = new_price - state.price;
        let mut liability = 0_i128;
        for row in Self::orders(env.clone()).iter() {
            liability = liability
                .checked_add(entitlement(&row, delta)?)
                .ok_or(Error::Overflow)?;
        }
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
        env.storage()
            .instance()
            .get(&Key::Orders)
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

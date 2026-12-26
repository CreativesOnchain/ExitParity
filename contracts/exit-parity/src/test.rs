use super::*;
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, IssuerFlags, MockAuth, MockAuthInvoke},
    token::StellarAssetClient,
    vec, IntoVal,
};

// The contract stores prices and settlement amounts as 10^-7 of one test token.
// 10,000 shares x (10.80 - 10.77) = exactly 300.0000000 per full exit.
const ORIGINAL: i128 = 107_700_000;
const UPDATED: i128 = 108_000_000;
const EACH: i128 = 3_000_000_000;
const TOTAL: i128 = EACH * 2;

struct Fixture {
    e: Env,
    admin: Address,
    broker: Address,
    sponsor: Address,
    token: Address,
    vault: Address,
    orders: Vec<Order>,
}

fn setup() -> Fixture {
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.mock_all_auths();
    let admin = Address::generate(&e);
    let broker = Address::generate(&e);
    let sponsor = Address::generate(&e);
    let asset = e.register_stellar_asset_contract_v2(Address::generate(&e));
    asset.issuer().set_flag(IssuerFlags::RevocableFlag);
    let token = asset.address();
    StellarAssetClient::new(&e, &token).mint(&sponsor, &TOTAL);
    let vault = e.register(
        ExitParity,
        (
            &admin,
            &broker,
            &token,
            String::from_str(&e, "DEMO-H-2016-02-23"),
        ),
    );
    let order = |id: u32, sell: bool, brokered: bool| Order {
        id,
        brokered,
        sell,
        recipient: Address::generate(&e),
        units: 10_000,
    };
    let orders = vec![
        &e,
        order(1, true, false),
        order(2, true, true),
        order(3, false, true),
    ];
    Fixture {
        e,
        admin,
        broker,
        sponsor,
        token,
        vault,
        orders,
    }
}

impl Fixture {
    fn contract(&self) -> ExitParityClient<'_> {
        ExitParityClient::new(&self.e, &self.vault)
    }
    fn balance(&self, address: &Address) -> i128 {
        TokenClient::new(&self.e, &self.token).balance(address)
    }
    fn lock(&self) {
        let c = self.contract();
        c.propose(&ORIGINAL, &self.orders);
        c.accept(&ORIGINAL, &self.orders);
    }
    fn fund(&self) {
        self.lock();
        let c = self.contract();
        c.correct(&UPDATED);
        c.fund(&self.sponsor, &TOTAL);
    }
}

#[test]
fn equal_cash_for_equal_exits_and_no_buyer_payment() {
    let f = setup();
    let c = f.contract();
    assert_eq!(c.summary().stage, NEW);
    assert!(c.orders().is_empty());
    f.fund();
    let s = c.summary();
    assert_eq!(s.stage, FUNDED);
    assert_eq!(s.liability, TOTAL);
    assert_eq!(s.reserved, TOTAL);
    assert_eq!(f.balance(&f.vault), TOTAL);
    assert_eq!(f.balance(&f.sponsor), 0);
    assert_eq!(c.claim(&1).amount, EACH);
    assert_eq!(c.claim(&2).amount, EACH);
    assert_eq!(c.claim(&3).amount, 0);
    assert_eq!(c.try_pay(&3), Err(Ok(Error::NotSeller)));
    assert_eq!(c.try_claim(&999), Err(Ok(Error::UnknownOrder)));
    assert_eq!(c.try_pay(&999), Err(Ok(Error::UnknownOrder)));
    // No payout requires the original investor or the broker to be online.
    f.e.mock_auths(&[]);
    for id in [2, 1] {
        c.pay(&id);
        assert!(f.e.auths().is_empty());
        assert_eq!(f.balance(&f.orders.get(id - 1).unwrap().recipient), EACH);
        let s = c.summary();
        assert_eq!(s.paid + s.reserved, TOTAL);
        assert_eq!(f.balance(&f.vault), s.reserved);
        assert!(c.claim(&id).paid);
        assert_eq!(c.claim(&id).amount, EACH);
        assert_eq!(c.try_pay(&id), Err(Ok(Error::AlreadyPaid)));
    }
    assert_eq!(c.summary().stage, SETTLED);
    assert_eq!(c.summary().reserved, 0);
    assert_eq!(f.balance(&f.orders.get(2).unwrap().recipient), 0);
    assert_eq!(c.try_pay(&2), Err(Ok(Error::AlreadyPaid)));
}

#[test]
fn same_totals_wrong_customer_and_deleted_offsetting_pair_both_fail() {
    let f = setup();
    let c = f.contract();
    c.propose(&ORIGINAL, &f.orders);
    let mut wrong = f.orders.clone();
    let mut seller = wrong.get(1).unwrap();
    let mut buyer = wrong.get(2).unwrap();
    core::mem::swap(&mut seller.recipient, &mut buyer.recipient);
    wrong.set(1, seller);
    wrong.set(2, buyer);
    let missing = vec![&f.e, f.orders.first().unwrap()];
    let mut reordered = f.orders.clone();
    reordered.set(1, f.orders.last().unwrap());
    reordered.set(2, f.orders.get(1).unwrap());
    for bad in [&wrong, &missing, &reordered] {
        assert_eq!(c.try_accept(&ORIGINAL, bad), Err(Ok(Error::BookMismatch)));
        assert_eq!(c.summary().stage, PROPOSED);
    }
    assert_eq!(
        c.try_accept(&(ORIGINAL + 1), &f.orders),
        Err(Ok(Error::BookMismatch))
    );
    c.accept(&ORIGINAL, &f.orders);
    assert_eq!(c.summary().stage, LOCKED);
    assert!(c.verify(&ORIGINAL, &f.orders));
    for bad in [&wrong, &missing, &reordered] {
        assert_eq!(c.try_verify(&ORIGINAL, bad), Err(Ok(Error::BookMismatch)));
    }
    assert_eq!(c.orders(), f.orders);
    assert_eq!(c.try_propose(&ORIGINAL, &wrong), Err(Ok(Error::WrongStage)));
}

#[test]
fn rejects_unsigned_calls_and_cross_role_signatures() {
    let f = setup();
    let c = f.contract();
    f.e.mock_auths(&[]);
    assert!(c.try_propose(&ORIGINAL, &f.orders).is_err());
    let signed = |method, address: &Address| {
        f.e.mock_auths(&[MockAuth {
            address,
            invoke: &MockAuthInvoke {
                contract: &f.vault,
                fn_name: method,
                args: (ORIGINAL, f.orders.clone()).into_val(&f.e),
                sub_invokes: &[],
            },
        }]);
    };
    signed("propose", &f.admin);
    assert!(c.try_propose(&ORIGINAL, &f.orders).is_err());
    signed("propose", &f.broker);
    c.propose(&ORIGINAL, &f.orders);
    signed("accept", &f.broker);
    assert!(c.try_accept(&ORIGINAL, &f.orders).is_err());
    signed("accept", &f.admin);
    c.accept(&ORIGINAL, &f.orders);
    f.e.mock_auths(&[]);
    assert!(c.try_correct(&UPDATED).is_err());
    assert_eq!(c.summary().stage, LOCKED);
    f.e.mock_all_auths();
    c.correct(&UPDATED);
    assert_eq!(f.e.auths()[0].0, f.admin);
    f.e.mock_auths(&[]);
    assert!(c.try_fund(&f.sponsor, &TOTAL).is_err());
    assert_eq!(c.summary().stage, CORRECTED);
    assert_eq!(f.balance(&f.sponsor), TOTAL);
}

#[test]
fn failed_sac_transfer_preserves_claim_and_other_seller_can_settle() {
    let f = setup();
    f.fund();
    let c = f.contract();
    let broker_customer = c.claim(&2).recipient;
    let issuer = StellarAssetClient::new(&f.e, &f.token);
    issuer.set_authorized(&broker_customer, &false);
    assert!(c.try_pay(&2).is_err());
    assert_eq!(c.summary().reserved, TOTAL);
    assert_eq!(f.balance(&f.vault), TOTAL);
    c.pay(&1);
    let half = c.summary();
    assert!(c.try_pay(&2).is_err());
    assert_eq!(c.summary(), half);
    assert_eq!(half.reserved, EACH);
    assert_eq!(f.balance(&f.vault), EACH);
    assert!(!c.claim(&2).paid);
    issuer.set_authorized(&broker_customer, &true);
    c.pay(&2);
    assert!(c.claim(&2).paid);
    assert_eq!(c.summary().stage, SETTLED);
    assert_eq!(f.balance(&broker_customer), EACH);
}

#[test]
fn exact_funding_and_correction_are_one_time_operations() {
    let f = setup();
    let c = f.contract();
    assert_eq!(c.try_correct(&UPDATED), Err(Ok(Error::WrongStage)));
    assert_eq!(
        c.try_verify(&ORIGINAL, &f.orders),
        Err(Ok(Error::WrongStage))
    );
    assert_eq!(
        c.try_accept(&ORIGINAL, &f.orders),
        Err(Ok(Error::WrongStage))
    );
    f.lock();
    assert_eq!(c.claim(&1).amount, 0);
    assert_eq!(c.try_correct(&ORIGINAL), Err(Ok(Error::BadPrice)));
    assert_eq!(c.try_correct(&(ORIGINAL - 1)), Err(Ok(Error::BadPrice)));
    assert_eq!(c.try_fund(&f.sponsor, &TOTAL), Err(Ok(Error::WrongStage)));
    c.correct(&UPDATED);
    assert_eq!(c.try_correct(&(UPDATED + 1)), Err(Ok(Error::WrongStage)));
    for amount in [0, TOTAL - 1, TOTAL + 1, 599 * 10_000_000] {
        assert_eq!(c.try_fund(&f.sponsor, &amount), Err(Ok(Error::BadFunding)));
        assert_eq!(c.summary().stage, CORRECTED);
        assert_eq!(c.summary().reserved, 0);
        assert_eq!(f.balance(&f.sponsor), TOTAL);
        assert_eq!(c.try_pay(&1), Err(Ok(Error::WrongStage)));
    }
    let empty = Address::generate(&f.e);
    assert!(c.try_fund(&empty, &TOTAL).is_err());
    assert_eq!(c.summary().reserved, 0);
    c.fund(&f.sponsor, &TOTAL);
    assert_eq!(f.e.auths()[0].0, f.sponsor);
    assert_eq!(c.try_fund(&f.sponsor, &TOTAL), Err(Ok(Error::WrongStage)));
    assert_eq!(
        c.try_accept(&ORIGINAL, &f.orders),
        Err(Ok(Error::WrongStage))
    );
}

#[test]
fn reject_invalid_or_ambiguous_initial_orders() {
    let f = setup();
    let c = f.contract();
    assert_eq!(c.try_propose(&0, &f.orders), Err(Ok(Error::BadPrice)));
    let mut rows = f.orders.clone();
    let mut buyer = rows.last().unwrap();
    buyer.units = 9_999;
    rows.set(2, buyer.clone());
    assert_eq!(c.try_propose(&ORIGINAL, &rows), Err(Ok(Error::Unbalanced)));
    buyer.units = 0;
    rows.set(2, buyer.clone());
    assert_eq!(c.try_propose(&ORIGINAL, &rows), Err(Ok(Error::InvalidBook)));
    buyer.units = 10_000;
    buyer.id = 1;
    rows.set(2, buyer.clone());
    assert_eq!(c.try_propose(&ORIGINAL, &rows), Err(Ok(Error::Duplicate)));
    buyer.id = 3;
    buyer.recipient = f.orders.first().unwrap().recipient;
    rows.set(2, buyer);
    assert_eq!(c.try_propose(&ORIGINAL, &rows), Err(Ok(Error::Duplicate)));
    rows = f.orders.clone();
    let mut direct = rows.first().unwrap();
    direct.brokered = true;
    rows.set(0, direct);
    assert_eq!(c.try_propose(&ORIGINAL, &rows), Err(Ok(Error::InvalidBook)));
    assert_eq!(c.summary().stage, NEW);
    assert!(c.orders().is_empty());
}

#[test]
fn checked_math_cannot_wrap_into_smaller_liability() {
    let f = setup();
    f.lock();
    let c = f.contract();
    assert_eq!(c.try_correct(&i128::MAX), Err(Ok(Error::Overflow)));
    // Each individual entitlement fits, but their sum would overflow.
    let huge = ORIGINAL + i128::MAX / 10_000;
    assert_eq!(c.try_correct(&huge), Err(Ok(Error::Overflow)));
    assert_eq!(c.summary().stage, LOCKED);
    assert_eq!(c.summary().liability, 0);
    c.correct(&(ORIGINAL + 1));
    assert_eq!(c.claim(&1).amount, 10_000);
    assert_eq!(c.summary().liability, 20_000);
}

#[test]
fn same_recipients_swapped_sides_fail_even_when_totals_match() {
    let f = setup();
    let c = f.contract();
    f.lock();
    let mut forged = f.orders.clone();
    for index in [1, 2] {
        let mut changed = forged.get(index).unwrap();
        changed.sell = !changed.sell;
        forged.set(index, changed);
    }
    // The altered book is well formed in isolation. Only the earlier close catches it.
    f.e.as_contract(&f.vault, || {
        assert_eq!(validate(&f.e, &forged), Ok(()));
    });
    assert_eq!(
        c.try_verify(&ORIGINAL, &forged),
        Err(Ok(Error::BookMismatch))
    );
    c.correct(&UPDATED);
    assert_eq!(c.claim(&2).amount, EACH);
    assert_eq!(c.claim(&3).amount, 0);
    assert_eq!(c.orders(), f.orders);
}

#[test]
fn unequal_sellers_are_paid_by_volume_and_unsolicited_cash_is_excluded() {
    let f = setup();
    let c = f.contract();
    let mut rows = f.orders.clone();
    let mut direct = rows.first().unwrap();
    direct.units = 5_000;
    rows.set(0, direct);
    // A second historical price pair, 3 February 2016. Two cents per share.
    c.propose(&103_400_000, &rows);
    c.accept(&103_400_000, &rows);
    c.correct(&103_600_000);
    assert_eq!(c.claim(&1).amount, 1_000_000_000);
    assert_eq!(c.claim(&2).amount, 2_000_000_000);
    let donation = 12_345;
    StellarAssetClient::new(&f.e, &f.token).mint(&f.vault, &donation);
    assert_eq!(c.summary().reserved, 0);
    assert_eq!(c.try_pay(&1), Err(Ok(Error::WrongStage)));
    let required = c.summary().liability;
    c.fund(&f.sponsor, &required);
    assert_eq!(c.summary().reserved, required);
    c.pay(&1);
    c.pay(&2);
    assert_eq!(c.summary().paid, required);
    assert_eq!(c.summary().reserved, 0);
    assert_eq!(f.balance(&f.vault), donation);
}

#[test]
fn largest_supported_batch_reconciles_without_dropping_small_orders() {
    let f = setup();
    let c = f.contract();
    let mut rows = f.orders.clone();
    for id in 4..=MAX_ROWS + 1 {
        rows.push_back(Order {
            id,
            sell: true,
            brokered: false,
            recipient: Address::generate(&f.e),
            units: 1,
        });
    }
    assert_eq!(c.try_propose(&ORIGINAL, &rows), Err(Ok(Error::InvalidBook)));
    rows.pop_back();
    c.propose(&ORIGINAL, &rows);
    c.accept(&ORIGINAL, &rows);
    c.correct(&(ORIGINAL + 1));
    assert_eq!(c.summary().liability, 20_013);
    c.fund(&f.sponsor, &20_013);
    for id in (1..=MAX_ROWS).rev().filter(|id| *id != 3) {
        c.pay(&id);
        let state = c.summary();
        assert_eq!(state.paid + state.reserved, 20_013);
        assert_eq!(state.reserved, f.balance(&f.vault));
    }
    assert_eq!(c.summary().stage, SETTLED);
    assert_eq!(c.summary().paid, 20_013);
}

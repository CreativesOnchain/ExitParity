//! Exercise the published code in the native Soroban test environment.
//! The notice supplies only class / date / currency / price facts.
//! Wallets, trades, authorizations and seeded balances are invented for this test.
use exit_parity::{Error, ExitParity, ExitParityClient, Order};
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig},
    token::{Client as TokenClient, StellarAssetClient},
    vec, Address, Env, String as ScString,
};
use std::collections::{BTreeMap, BTreeSet};

const CENT: i128 = 100_000;
const SHARE: i128 = 100_000;

fn run_case(
    case_id: &str,
    original: i128,
    update: i128,
    direct: i128,
    broker: i128,
) -> (i128, i128) {
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.mock_all_auths();
    let admin = Address::generate(&e);
    let desk = Address::generate(&e);
    let sponsor = Address::generate(&e);
    let reviewer = Address::generate(&e);
    let key = ScString::from_str(&e, case_id);
    let token = e
        .register_stellar_asset_contract_v2(Address::generate(&e))
        .address();
    let vault = e.register(ExitParity, (&admin, &desk, &token, &key, &reviewer));
    let c = ExitParityClient::new(&e, &vault);
    let cash = TokenClient::new(&e, &token);
    let order = |id, units| Order {
        brokered: id != 1,
        sell: id != 3,
        recipient: Address::generate(&e),
        id,
        units: units * SHARE,
    };
    let a = order(1, direct);
    let b = order(2, broker);
    let d = order(3, broker);
    let trades = vec![&e, a.clone(), b.clone(), d.clone()];
    let p = original * CENT;
    c.attest_book(&p, &trades);
    c.propose(&p, &trades);
    c.accept(&p, &trades);
    assert!(c.verify(&p, &trades));
    let mut wrong = trades.clone();
    let mut wrong_sale = b.clone();
    let mut wrong_buy = d.clone();
    wrong_sale.sell = false;
    wrong_buy.sell = true;
    wrong.set(1, wrong_sale);
    wrong.set(2, wrong_buy);
    assert_eq!(c.try_verify(&p, &wrong), Err(Ok(Error::BookMismatch)));
    c.attest_price(&key, &(update * CENT));
    c.correct(&key, &(update * CENT));
    // Recalculate the two complete redemption proceeds in cents independently.
    let due = |units| (update * units - original * units) * CENT;
    let total = due(direct) + due(broker);
    assert_eq!(c.summary().liability, total);
    StellarAssetClient::new(&e, &token).mint(&sponsor, &total);
    c.fund(&sponsor, &total);
    assert_eq!(cash.balance(&vault), total);
    assert_eq!(c.try_pay(&3), Err(Ok(Error::NotSeller)));
    c.pay(&2);
    assert_eq!(c.try_pay(&2), Err(Ok(Error::AlreadyPaid)));
    c.pay(&1);
    assert_eq!(cash.balance(&d.recipient), 0);
    assert_eq!(cash.balance(&vault), 0);
    assert_eq!(c.summary().reserved, 0);
    assert_eq!(c.summary().paid, total);
    let seen = (cash.balance(&a.recipient), cash.balance(&b.recipient));
    assert_eq!(seen, (due(direct), due(broker)));
    (seen.0 / CENT, seen.1 / CENT)
}

#[test]
fn published_redemption_answer() {
    // SITCA 5(I)(3): 100 redeemed at 8 instead of 10 -> a 200 shortfall.
    // Only this one redemption is independently specified. The other legs
    // are synthetic to satisfy the direct + matched broker case constraint.
    let (_, seller) = run_case("SITCA-5-I-3", 800, 1000, 100, 100);
    assert_eq!(seller, 20_000);
    println!("CONTROL published example returned 200.00 for 100 units");
}

#[test]
fn shared_omission_date_collision_and_fractional_delivery() {
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.mock_all_auths();
    let admin = Address::generate(&e);
    let broker = Address::generate(&e);
    let reviewer = Address::generate(&e);
    let sponsor = Address::generate(&e);
    let key = ScString::from_str(&e, "LU0783530669-2023-11-23-EUR-R1");
    let other_day = ScString::from_str(&e, "LU0783530669-2023-11-24-EUR-R1");
    let token = e
        .register_stellar_asset_contract_v2(Address::generate(&e))
        .address();
    let vault = e.register(ExitParity, (&admin, &broker, &token, &key, &reviewer));
    let c = ExitParityClient::new(&e, &vault);
    let cash = TokenClient::new(&e, &token);
    let order = |id, sell, units| Order {
        brokered: id != 1,
        id,
        sell,
        units,
        recipient: Address::generate(&e),
    };
    // Sellers together redeem exactly 2,000 units. The last seller accounts
    // for one 0.00001-unit sale, matched by a purchase of the same size.
    let direct = order(1, true, 1250 * SHARE);
    let seller = order(2, true, 750 * SHARE - 1);
    let buyer = order(3, false, 750 * SHARE - 1);
    let small_sale = order(4, true, 1);
    let small_buy = order(5, false, 1);
    let omitted = vec![&e, direct.clone(), seller.clone(), buyer.clone()];
    let mut full = omitted.clone();
    full.push_back(small_sale.clone());
    full.push_back(small_buy.clone());
    let p = 9645 * CENT;
    let correct = 9710 * CENT;
    let wrong = 9711 * CENT;
    c.attest_book(&p, &full);
    assert_eq!(c.try_propose(&p, &omitted), Err(Ok(Error::BookMismatch)));
    c.propose(&p, &full);
    c.accept(&p, &full);
    // Both dates had a 96.45 original price. The date of the attestation,
    // the date of correction and the price must all match separately.
    assert_eq!(
        c.try_attest_price(&other_day, &wrong),
        Err(Ok(Error::PriceMismatch))
    );
    c.attest_price(&key, &correct);
    assert_eq!(
        c.try_correct(&other_day, &correct),
        Err(Ok(Error::PriceMismatch))
    );
    assert_eq!(c.try_correct(&key, &wrong), Err(Ok(Error::PriceMismatch)));
    assert_eq!(c.summary().liability, 0);
    c.correct(&key, &correct);
    let total = 130_000 * CENT;
    assert_eq!(c.summary().liability, total);
    StellarAssetClient::new(&e, &token).mint(&sponsor, &total);
    c.fund(&sponsor, &total);
    for id in [1, 2, 4] {
        c.pay(&id);
    }
    // 0.00001 shares times 0.65 per unit = 65 seven-decimal asset atoms.
    assert_eq!(cash.balance(&small_sale.recipient), 65);
    assert_eq!(cash.balance(&seller.recipient), 48_750 * CENT - 65);
    assert_eq!(cash.balance(&direct.recipient), 81_250 * CENT);
    assert_eq!(cash.balance(&buyer.recipient), 0);
    assert_eq!(cash.balance(&small_buy.recipient), 0);
    assert_eq!(cash.balance(&vault), 0);
    assert_eq!(c.summary().reserved, 0);
    assert_eq!(c.summary().paid, total);
}

#[test]
fn public_price_grid_synthetic_orders() {
    let prices = include_str!("../../../validation/price-inputs.csv");
    let mut keys = BTreeSet::new();
    let mut classes = BTreeSet::new();
    let mut dates = BTreeSet::new();
    let mut currencies = BTreeSet::new();
    let mut by_price = BTreeMap::<(&str, i128), Vec<i128>>::new();
    println!("\nROW date,isin,currency,source_pdf_page,initial_minor,restated_minor,direct_paid_minor,broker_seller_paid_minor,buyer_paid_minor,closing_reserve_minor");
    for line in prices.trim().lines().skip(1) {
        let fields: Vec<_> = line.trim().split(',').collect();
        let &[date, isin, ccy, old, new, page] = fields.as_slice() else {
            panic!("bad price row")
        };
        assert!(keys.insert((date, isin)));
        dates.insert(date);
        classes.insert(isin);
        currencies.insert(ccy);
        let p: i128 = old.parse().unwrap();
        let q: i128 = new.parse().unwrap();
        assert!(q > p);
        by_price.entry((isin, p)).or_default().push(q);
        let (a, b) = run_case(&format!("{isin}-{date}-{ccy}-R1"), p, q, 1250, 750);
        println!("ROW {date},{isin},{ccy},{page},{p},{q},{a},{b},0,0");
        if isin == "LU0783530669" && date == "2023-11-23" {
            assert_eq!((a, b), (81_250, 48_750));
        }
        if isin == "LU0783530669" && date == "2023-11-24" {
            assert_eq!((a, b), (82_500, 49_500));
        }
    }
    let ambiguous: Vec<_> = by_price
        .values()
        .filter(|v| v.iter().any(|x| x != &v[0]))
        .collect();
    let overlaps: usize = ambiguous.iter().map(|v| v.len()).sum();
    assert_eq!(
        (keys.len(), dates.len(), classes.len(), currencies.len()),
        (231, 21, 11, 5)
    );
    assert_eq!((ambiguous.len(), overlaps), (13, 28));
    println!(
        "GRID {} class-date cases; {} ambiguous class/original-price groups across {} rows",
        keys.len(),
        ambiguous.len(),
        overlaps
    );
}

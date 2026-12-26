# ExitParity · CreativesOnChain

[Live app](https://creativesonchain.github.io/ExitParity/) · [Challenge](https://creativesonchain.github.io/ExitParity/#lab) · [Video](https://creativesonchain.github.io/ExitParity/walkthrough.mp4) · [Public source](https://github.com/CreativesOnchain/ExitParity)

## One-line pitch

The broker reported zero net units. ExitParity found the seller still owed 300 THKD in the original broker record and paid him on Stellar Testnet.

## Project description

A fund discovers that yesterday’s share price was too low. Two investors already sold every share. Ada traded directly. Bo used a broker that offset his sale against another customer’s purchase. A calculation based on the broker’s net units would miss Bo entirely.

ExitParity lets the broker and transfer agent sign the same individual orders before a correction is known. A Soroban contract binds each order’s side, amount and recipient. Once the administrator corrects the price, a sponsor must fully cover the obligation. Each seller can then be paid separately. Changing the payee or paying an order twice fails.

In our completed Testnet run, the two eligible sellers received 300 THKD each. Bo’s first simulated payment failed because he lacked a trustline. His claim remained open until his account could accept THKD. The buyer received zero. The final reserve was zero.

The demonstration uses synthetic broker records and the historical prices in a [published fund notice](https://www.dbs.com.hk/iwov-resources/pdf/investments/fundshareholders/ea10-Value-026-en.pdf#page=4). The original broker-level cash entries are illustrative. Stellar Testnet records share issuance, a direct redemption, two separate approvals, reserve funding and both corrective transfers. One demo application controls the independent test keys.

## What to try

1. Open the live app. Select **Swap buyer and seller**. Two read-only simulations compare the approved trades with a changed file. Both total 600 THKD. Soroban accepts the original and rejects the swap.
2. Select the verification status under Bo’s 300 THKD. Inspect the payment events, balances and contract state. **View breakdown → Replay case** shows why the first attempt to pay Bo failed.
3. Open **Challenge** and repeat Ada’s payment. The contract refuses a second payout.
4. Open **[Reconcile](https://creativesonchain.github.io/ExitParity/#reconcile)**. In this separate five-order exercise, a missing pair passes the zero-net check and fails the independent totals. Swapping roles passes those totals and fails the individual order check. These fictional files stay in the browser and are never signed or submitted.
5. Choose **New run → Run all stages** for a separate Testnet deployment. Keep the tab open. Choose **Open completed run** to check the new receipts.

## Testnet proof

- [Deployed Soroban instance](https://stellar.expert/explorer/testnet/contract/CCFPEF7AQTDJ2OTJIFA643HDE73V366BZD74VCGAOEZXJR4HPEVH7X6M)
- [Direct investor’s correction](https://stellar.expert/explorer/testnet/tx/d6238489bf99a5e15f562618d37d1079c0797486f169487f4bdb9494335c0712)
- [Broker investor’s correction](https://stellar.expert/explorer/testnet/tx/626969b658a05d7fb509eb815aa44b4bd553ce74c7610160cc1c5d5dcf90a31e)
- [Completed run and simulation evidence](../public/evidence.json)
- [Local instructions](../README.md)

## Limits and next validation

The contract can enforce a committed record. It cannot infer missing offchain orders or determine legal eligibility. A production deployment would need private data handling, identified approved payment destinations, a canonical case registry, an exception process, and independent review. Our next validation would be a redacted correction exercise with a transfer agent and a broker.

No live fund integration, regulatory endorsement or production use is claimed.

# ExitParity · CreativesOnChain

[Live app](https://creativesonchain.github.io/ExitParity/) · [Challenge](https://creativesonchain.github.io/ExitParity/#lab) · [Watch the narrated demo](https://creativesonchain.github.io/ExitParity/walkthrough.mp4?v=proof2) · [Public source](https://github.com/CreativesOnchain/ExitParity) · [Market evidence](https://creativesonchain.github.io/ExitParity/market.html) · [Operator trial](https://creativesonchain.github.io/ExitParity/trial.html)

## One-line pitch

Find investors who were paid too little. ExitParity identifies and pays sellers even when their broker reports zero net change.

## Why this matters

A fund discovers that it underpaid sellers. Some of them have already left. Our example uses **THKD**, a Stellar Testnet token with no monetary value.

Ada’s sale appears directly on the register. Bo sold 10,000 shares through a broker. Chi bought the same number through that broker, so the fund saw no net change. ExitParity found the **300 THKD** still owed to Bo and paid his approved account.

The [SEC’s Calvert order, paragraph 20](https://www.sec.gov/files/litigation/admin/2016/ia-4554.pdf#page=5) describes how intermediary-level netting could understate harm to individual customers. Prices in that case were overstated. ExitParity demonstrates the reverse direction, an upward correction for underpaid sellers. A [Value Partners notice, pp. 3–4](https://www.dbs.com.hk/iwov-resources/pdf/investments/fundshareholders/ea10-Value-026-en.pdf#page=3) reports approximately HKD 41,000 in compensation to affected sellers across its correction period. Our demo uses the published prices from 23 February 2016. The trades, customers and THKD asset are fictional.

## What the contract does

A reviewer signs an independent execution journal. The broker and transfer agent each approve the same rows, including the original price, sides and recipients. When a correction becomes necessary, the reviewer attests to the revision for the specific class, currency and pricing date. The agent can apply only that reviewed key and price.

A sponsor deposits the exact amount the contract calculates. Anyone can relay a payment. Only the customer already bound to the order can receive it. A missing trustline can temporarily block one customer without exhausting the reserve or changing that customer’s destination.

## Try it yourself

1. On the [home page](https://creativesonchain.github.io/ExitParity/), choose **Explore example** to open [Bo’s payment](https://creativesonchain.github.io/ExitParity/#overview). After the automatic checks pass, select **Verified on Stellar** to inspect them. Close the panel and choose **Swap buyer and seller**. Switching Bo and Chi preserves the 600.00375 THKD total. The contract compares the orders and rejects the changed book.
2. In [Check files](https://creativesonchain.github.io/ExitParity/#reconcile) choose **Stellar example → Check on Stellar**. Both the orders and price should match. Swap the buyer and seller and recheck to see the order rejection (#6). Restore the original, change 10.80 to 10.81 and check again for a price rejection (#13). Only known demo variants are reconstructed for these read-only simulations. In [Challenge](https://creativesonchain.github.io/ExitParity/#lab), test a second payment.
3. In [Check files](https://creativesonchain.github.io/ExitParity/#reconcile), select **Shared omission**. Three files agree while the journal reveals that Dee’s 4,000-unit sale and Eli’s purchase are missing. A 0.03 price increase leaves a 120 THKD shortfall. Change the corrected price to 10.81 to see the gap rise to 160. **Export review** saves the unsigned comparison locally. The fictional files never enter a Testnet transaction.
4. Inspect the [market evidence](https://creativesonchain.github.io/ExitParity/market.html). Then try the [eight timed operator tasks](https://creativesonchain.github.io/ExitParity/trial.html) to compare assisted and unaided decisions using unfamiliar fictional records. No real customer data is needed.
5. Return to the [payment example](https://creativesonchain.github.io/ExitParity/#overview) and choose **New run → Run all stages** to deploy and exercise a separate Testnet case. Keep the tab open through settlement. Testnet availability, account funding and public RPC capacity can affect the wait.

## Inspect the published Testnet run

[Deployed instance](https://stellar.expert/explorer/testnet/contract/CD66YU2XOVDZOCCWXXUEZAIUWEMOAW4DYGHOYP6BCTH7DJMOO4SH6NBY) · [Evidence JSON](../public/evidence.json) · [Contract and arithmetic](contract.md) · [Run locally](../README.md)

Case `EP/FUND/A-HKD/2016-02-23/R1` applied a change from 10.77 to 10.80. The corrections below are additional payments. Ada’s original redemption proceeds are separate.

| Customer | Order | Correction | Proof |
| --- | --- | ---: | --- |
| Ada | Direct sale of 10,000.125 shares | 300.00375 THKD | [Payment](https://stellar.expert/explorer/testnet/tx/66e47cab90fb30615867940dc4de885387c0373a6fb28779d01d0f957cb59bd4) |
| Bo | Broker sale of 10,000 shares | 300 THKD | [Payment](https://stellar.expert/explorer/testnet/tx/e7c1d0ea62d17257e0ec1c742bbe47c6ab0aa8adf5189e67ee06981f47545a1d) |
| Chi | Broker purchase of 10,000 shares | 0 THKD | [Signed journal](https://stellar.expert/explorer/testnet/tx/a56b69543d2147dd9909f38e2c634069aaa11d01bd0f19cf1041034a1ebc8188) |

The [Receipts](https://creativesonchain.github.io/ExitParity/#ledger) page shows **16 successful transactions** and **11 deliberately failing simulations**. The [reviewed price](https://stellar.expert/explorer/testnet/tx/7329646e9e67cca5b98cd40bb08fdf5274c0d476f9986ad78b62ef2ae9efd797) and [administrator approval](https://stellar.expert/explorer/testnet/tx/23bdd304ee497d26fdb5c2544ad162eb33d41b54798104d30e662609b741d240) preceded [full funding](https://stellar.expert/explorer/testnet/tx/583cdca49b1afa43dbf469c3390b6ad35a858db12ebe25028121af67dd8eb870). A simulated transfer to Bo failed while his account lacked a THKD trustline. His claim remained open. After [creating the trustline](https://stellar.expert/explorer/testnet/tx/e5b6bbe8a9ef0bfc373ec0cbaf126686b60a7acd54bdd64a29b8af2b77996f4d), Bo received all 300 THKD. Total paid reached **600.00375 THKD** with **zero reserve** and **zero unpaid claims**.

The simulated checks cover an omission against the reviewer’s journal, a wrong signer, switched sides, a missing pair, a non-increasing price, a wrong date, an incorrect revised price, insufficient funding, a buyer claim, a missing trustline and a repeated payment. These are separate from the confirmed transactions.

## Where the proof stops

The demonstration controls all test identities. It cannot detect an omission shared by every source, authenticate the external valuation itself, determine legal eligibility or prove a customer received fiat off-chain. Production deployment would require independent institutional signers, private records, an authoritative case registry, customer-level delivery evidence and exception handling.

The public documents establish the underlying process. Our next test is for an operator to contribute an unseen fictional case, compare results with existing controls and identify any incremental benefit. We have no verified institutional adoption, purchase commitment or endorsement.

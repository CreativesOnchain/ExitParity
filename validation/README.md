# Reproduce the ExitParity checks

The public prices come from one real fund notice. Each trade, wallet, signature and quantity in these checks is fictional. The local tests use the current [Soroban contract](../contracts/exit-parity/src/lib.rs) and [browser reconciliation code](../public/reconcile.js). These tests measure contract behavior and do not establish adoption or interest from the institutions named here.

## Run from the repository root

Use Node.js 22.14 or later. The first two commands run locally without installed npm dependencies, a wallet or a network connection.

```sh
node validation/check.mjs
node validation/catalogue.mjs
```

For a fresh Soroban replay use the Rust toolchain in the [repository instructions](../README.md). Cache the locked dependencies once with `cargo fetch --locked` if needed. The replay invokes Cargo offline and compares every emitted row with [observed.csv](observed.csv).

```sh
node validation/check.mjs --rerun
```

## What the historical replay covers

- The [25 March 2024 BlackRock Strategic Funds letter, pp. 2–13](https://www.cnmv.es/webservices/verdocumento/ver?e=ffH3VuEGTwKvlnX8OMS12rojc5caDaczWitwUsYwRmRQSRh0dt1K2vXNhAR3mLSV#page=2) provides the 231 original and revised prices in [price-inputs.csv](price-inputs.csv). Dates use ISO format. The page is one-based. Prices and observed balances are integer hundredths of the currency in that row. Do not sum amounts across currencies.
- The [native test](../contracts/exit-parity/tests/external_prices.rs) creates a new local Soroban environment with mocked authorizations for every row. A reviewer attests the executions, the broker proposes them, and the transfer agent accepts. The reviewer attests the pricing key and amount before the transfer agent corrects. The key includes ISIN, pricing date, currency and a fictional revision identifier. The 1,250-unit direct sale and 750-unit broker sale receive the price difference. A matched 750-unit purchase receives zero. The test rejects reversed broker roles, a buyer payout and repeat payment. It checks both seller balances and the empty reserve before exporting each row.
- A [Taiwan industry association example, point 5](https://www.selaw.com.tw/Chinese/RegulatoryInformationResult/Article?isIntegratedSearch=True&sysNumber=LW10861102) independently specifies a redemption of 100 at 8 instead of 10. The broker seller receives the stated difference of 200. Companion orders were invented for the contract.

## Controls that can fail

**Wrong day or wrong price.** Thirteen groups of ISIN, currency and original price have different corrected values across 28 observations. Class LU0783530669 started at €96.45 on [23 November](https://www.cnmv.es/webservices/verdocumento/ver?e=ffH3VuEGTwKvlnX8OMS12rojc5caDaczWitwUsYwRmRQSRh0dt1K2vXNhAR3mLSV#page=7) and [24 November 2023](https://www.cnmv.es/webservices/verdocumento/ver?e=ffH3VuEGTwKvlnX8OMS12rojc5caDaczWitwUsYwRmRQSRh0dt1K2vXNhAR3mLSV#page=8). Applying €97.11 rather than €97.10 to 2,000 fictional units would add €20. The separate native test rejects the wrong date at attestation, the wrong date at correction, and the wrong price under the correct key. A source still needs to verify the pricing date and amount independently. The contract cannot tell whether two parties jointly accepted incorrect source data.

**Shared omission.** The native control splits one 0.00001-unit sale and purchase from the original broker pair. Omitting both leaves a balanced three-row proposal. The reviewer's full execution record prevents that proposal. The four-file JavaScript test separately adds a 400-unit pair to each historical example. Removing both rows from the input, reference and gross totals still fails against an intact journal. A missing journal fails closed. If the journal itself shares the omission, consistent files alone cannot detect it.

**Fractional delivery.** The separate native control pays 65 seven-decimal cash atoms for the 0.00001-unit seller at €0.65 per unit, preserving the total of €1,300. The four-file checker parses five decimals exactly and checks for one-atom imbalances. The two test designs and the historical replay use different synthetic order quantities.

## Public catalogue

[catalogue.json](catalogue.json) is a projection of Spiko's public [fund](https://public-api.spiko.io/v0/funds/) and [share-class](https://public-api.spiko.io/v0/share-classes) directories, joined by fund ID on 26 December 2026. Eleven of fourteen classes listed Stellar. All fourteen specified six NAV decimals and five share decimals. The catalogue test uses the synthetic 1.123456 NAV and 10,000.00001-unit matched pair. These are field compatibility tests. No distributor records or private API access were used.

The [order lifecycle](https://docs.spiko.io/embedded/distributor_api_recipes/order_lifecycle/) explains why the applicable NAV date may differ from the execution date. The optional `node validation/catalogue.mjs --live` command queries the two public directories and prints a fresh projection without rewriting the dated snapshot. Current values may change.

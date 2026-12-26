# ExitParity v2 contract

A single Soroban instance settles one upward price correction for one share class, currency, NAV date and source revision. An execution reviewer, a broker and a transfer agent approve the record in sequence. The reviewer must use an execution journal independent of the broker’s export. A sponsor can fund the resulting liability.

[Contract source](../contracts/exit-parity/src/lib.rs) · [Rust tests](../contracts/exit-parity/src/test.rs) · [Market evidence](https://creativesonchain.github.io/ExitParity/market.html) · [Operator trial](https://creativesonchain.github.io/ExitParity/trial.html)

## Reproduce the Testnet arithmetic

The case `EP/FUND/A-HKD/2016-02-23/R1` uses the 10.77 to 10.80 change from a [published price table, p. 4](https://www.dbs.com.hk/iwov-resources/pdf/investments/fundshareholders/ea10-Value-026-en.pdf#page=4). The names, orders and assets below are fictional. THKD is a Stellar Testnet token.

| ID | Customer | Route | Side | Shares | Contract units | Due in THKD |
| --- | --- | --- | --- | ---: | ---: | ---: |
| 1 | Ada | Direct | Sale | 10,000.125 | 1,000,012,500 | 300.00375 |
| 2 | Bo | Broker | Sale | 10,000 | 1,000,000,000 | 300 |
| 3 | Chi | Broker | Purchase | 10,000 | 1,000,000,000 | 0 |

Bo and Chi cancel out in the broker’s net position. The two seller claims total **600.00375 THKD**. Swapping Bo and Chi preserves that total. Checking the journal against the broker proposal binds the money to the original recipients.

### Integer units and rounding

- Each order’s `units` is a positive `i128` count of **0.00001 share** increments. Prices and payments use a separate scale of **0.0000001 token**. Clients must encode the correct scales before calling the contract.
- The original price is `107700000` and the revised price is `108000000` in token atoms per share. The delta is `300000`. For a seller, the payment in atoms is `floor((units × delta + 50000) / 100000)`. The implementation decomposes the factors into whole parts and remainders so an unnecessary intermediate multiplication cannot overflow. Each seller rounds once to the nearest token atom, with ties rounded up.
- Ada receives `3000037500` atoms and Bo receives `3000000000`. The reserve is the sum of the rounded seller amounts, `6000037500` atoms. A buyer receives zero. A positive sale that would round to zero blocks the revision with `BadPrice #7`. Exceeding the integer range fails with `Overflow #12`.

## Lifecycle

`__constructor(admin, broker, token, case_id, reviewer)` binds three distinct approval addresses and a settlement token. The case key must contain 1–96 bytes. It is an opaque string. Verify the fund, class, currency, applicable NAV date, source version and token before any signature. An execution date and an applicable pricing date can differ.

| From | Call | Authorization | Effect |
| --- | --- | --- | --- |
| 0 New | `attest_book(price, orders)` | Reviewer | Stores the independently sourced executions and original price once. Remains at stage 0. |
| 0 New | `propose(price, orders)` | Broker | Requires a complete match to the signed journal. Advances to 1 Proposed. |
| 1 Proposed | `accept(price, orders)` | Transfer agent | Checks the entire proposed book again. Advances to 2 Locked. |
| 2 Locked | `attest_price(case_id, new_price)` | Reviewer | Checks the case key and validates the upward correction and all amounts. Records the revision once. Remains at stage 2. |
| 2 Locked | `correct(case_id, new_price)` | Transfer agent | Requires the exact reviewed date key and revised price. Computes liability. Advances to 3 Corrected. |
| 3 Corrected | `fund(sponsor, amount)` | Sponsor | Requires the full liability in one deposit. Checks the actual balance increase. Advances to 4 Funded. |
| 4 Funded | `pay(id)` | Any relayer | Pays the fixed recipient once. The last payment advances to 5 Settled. |

Events in order are `ExecutionsAttested`, `Proposed`, `Locked`, `PriceAttested`, `Corrected`, `Funded` and one `Paid` per successful claim. Each `Paid` event indexes the order ID and recipient and includes the amount and remaining reserve.

### Inputs and read-only methods

An `Order` contains `brokered: bool`, `id: u32`, `recipient: Address`, `sell: bool` and `units: i128`. There must be 3–16 orders, unique positive IDs, distinct recipients, a direct seller, a broker seller and a broker buyer. Broker purchases must equal broker sales in share increments. The contract rejects direct purchases and transfers to the vault itself.

- `executions()` returns the reviewer’s original journal. `orders()` returns an empty vector until proposal, then the signed rows.
- `verify(price, orders)` checks every field and the sequence from proposal through settlement. A different original price, recipient, trade side, order or omitted pair raises `BookMismatch #6`.
- `verify_price(case_id, new_price)` compares the supplied key and value with the attestation. Missing attestation, a wrong day or a wrong revised value raises `PriceMismatch #13`. The check remains available after settlement. The mutating correction call separately rejects downward or unchanged prices with `BadPrice #7`.
- `summary()` returns `admin, attested_price, broker, case_id, corrected, liability, paid, price, reserved, reviewer, stage, token`. Stage is a `u32`. The amounts are `i128` values.
- `claim(id)` returns `amount, paid, recipient`. The amount remains visible after payment. A relay cannot choose a different recipient or amount.

### Accounting and failure rules

1. After correction and before funding, the liability is an obligation without a spendable reserve. Partial funding and overfunding both fail. No first-come payment can consume another seller's share.
2. From funding onward, `reserved + paid = liability`. Only an authenticated deposit counts as funding. Unsolicited transfers do not change the tracked reserve or increase a claim. The demo has no recovery path for those extra tokens.
3. Each payout invokes the SAC separately. If the receiving account cannot accept the asset, the transaction aborts. The claim remains open and the next seller can settle independently. After restoring the original destination's ability to receive, retry the same ID. A paid claim fails with error 11 even after the last payout.
4. The state, gross rows and spent markers share one bounded instance entry. Writes request a lifetime of up to 518,400 ledgers when the time left drops below half that horizon. An archived instance requires restoration before use. Paid flags cannot expire independently.

See Stellar's guides to [authorization](https://developers.stellar.org/docs/learn/fundamentals/contract-development/authorization), [independent payouts](https://developers.stellar.org/docs/build/guides/tokens/pay-out-from-a-contract), [asset contracts](https://developers.stellar.org/docs/tokens/stellar-asset-contract) and [storage lifetime](https://developers.stellar.org/docs/build/guides/storage/choosing-the-right-storage).

### Diagnostic codes

| Code | Contract error | Meaning |
| ---: | --- | --- |
| 1 | BadSetup | Identical approval roles, invalid case identifier or self-referencing token |
| 2 | WrongStage | Operation is out of sequence |
| 3 | InvalidBook | Missing required side, unsupported route, invalid size, ID, amount or recipient |
| 4 | Duplicate | ID or recipient reused in this book |
| 5 | Unbalanced | Broker purchase and sale totals differ |
| 6 | BookMismatch | Original price or gross rows differ from the independent journal or proposal |
| 7 | BadPrice | Nonpositive initial price, non-increase or a seller claim that rounds to zero |
| 8 | BadFunding | Incorrect amount, self-funding vault or unexpected reserve increase |
| 9 | UnknownOrder | ID absent from the book |
| 10 | NotSeller | A buyer has no upward seller reimbursement |
| 11 | AlreadyPaid | This order has already settled |
| 12 | Overflow | Arithmetic exceeded the supported integer range |
| 13 | PriceMismatch | Revision key or revised value is missing or disagrees with the reviewer |

Read a numeric error in the context of the failing invocation. In the recorded run, `#13` on ExitParity’s price check means a mismatched key or value. The underlying Stellar Asset Contract (SAC) also returned `#13` when attempting payment to Bo without a THKD trustline. Those failures originate in different contracts. An unauthorized signature produces a host authorization error.

## Trust boundaries

- Three distinct signing addresses are mandatory. For reproducibility, one demo application controls all the disposable Testnet keys. The contract cannot establish that the signers belong to separate institutions.
- A missing trade can be caught when the independent journal contains it. If every input including that journal omits the trade, the contract cannot discover it. A reviewer and administrator who approve the same faulty source price can still settle it. The contract performs no external price lookup.
- Only synthetic records belong on this public ledger. Production use would require private customer mapping, eligibility and destination checks, intervention for an inaccessible payee, and proof of final customer credit. A token transfer to an intermediary alone cannot supply that proof.
- The chosen token must be a trusted seven-decimal SAC. There is no in-place edit, upgrade, cancellation, substitute destination or discretionary withdrawal. Different deployments can share a case ID. An authoritative registry would be needed to prevent duplicate cases across deployments.
- Interest, de minimis policies, subscriptions, downward revisions, multi-day netting and fund-level adjustments remain outside this demonstration. The reviewer must verify the underlying policy before attestation.

## Published deployment

[Stellar Testnet instance](https://stellar.expert/explorer/testnet/contract/CD66YU2XOVDZOCCWXXUEZAIUWEMOAW4DYGHOYP6BCTH7DJMOO4SH6NBY) · [Execution attestation](https://stellar.expert/explorer/testnet/tx/a56b69543d2147dd9909f38e2c634069aaa11d01bd0f19cf1041034a1ebc8188) · [Price attestation](https://stellar.expert/explorer/testnet/tx/7329646e9e67cca5b98cd40bb08fdf5274c0d476f9986ad78b62ef2ae9efd797) · [Evidence JSON](../public/evidence.json)

`CD66YU2XOVDZOCCWXXUEZAIUWEMOAW4DYGHOYP6BCTH7DJMOO4SH6NBY`

The [bundled WASM](../artifacts/exit_parity.wasm) has SHA-256 `c0bccf89a27649c41f774764b3cae76964d542ff055070398e65188344098f8b`. The recorded case includes 16 successful transactions and 11 deliberately failing simulations. The simulations did not move funds. For the observed balances and links to each payout, see the [submission walkthrough](submission.md).

## Build and test

Run at the repository root with Rust 1.89 or a compatible later toolchain.

```sh
rustup target add wasm32v1-none
cargo test --workspace --locked
cargo build --target wasm32v1-none --release --locked
```

The deployable artifact is `target/wasm32v1-none/release/exit_parity.wasm`. The locked build uses Soroban SDK 25.3.0. Native tests use the SDK host and its built-in Stellar Asset Contract (SAC). The Testnet exercise separately verifies actual ledger behavior. Reproducing a byte-identical binary can require the same Rust toolchain and path environment.

[CI](../.github/workflows/test.yml) pins Rust 1.89.0, checks formatting, runs the native tests and prints the SHA-256 digest of its release build. Compare a known deployment against the exact bytes uploaded for that deployment. CI records its digest independently because a rebuild on a different operating system or checkout path may vary. Keep `Cargo.lock` when testing. The host test dependency graph uses `ed25519-dalek` 2.2.0 to match the random source API required by this SDK.

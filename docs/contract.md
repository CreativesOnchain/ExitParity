# ExitParity contract

One contract governs one synthetic fund, share class and dealing day. The demo covers an upward price correction after full redemptions, with one broker whose customer purchases and sales cancel out in the net report. Read [the Rust implementation](../contracts/exit-parity/src/lib.rs) and [its executable tests](../contracts/exit-parity/src/test.rs).

## What the contract settles

| Row | Side | Shares | Cash entitlement at a 0.03 increase |
| --- | --- | ---: | ---: |
| Direct investor | Sell | 10,000 | 300 |
| Investor using a broker | Sell | 10,000 | 300 |
| Other customer of the same broker | Buy | 10,000 | 0 |

The broker reports zero net units. The combined seller liability is 600. The calculation takes the original signed gross rows into account even if neither seller holds shares today.

Prices and cash use the settlement asset's seven decimal places. The contract accepts positive whole share counts. For this example the original price is `107700000` and the approved price is `108000000`. Each seller receives `10000 × 300000 = 3000000000` base units. A signed 128-bit integer stores each monetary amount. Checked multiplication and addition reject overflow. All purchases receive zero under this seller-only policy.

## Build and test

Run at the repository root with Rust 1.89 or a compatible later toolchain.

```sh
rustup target add wasm32v1-none
cargo test --workspace --locked
cargo build --target wasm32v1-none --release --locked
```

The deployable artifact is `target/wasm32v1-none/release/exit_parity.wasm`. The locked build uses Soroban SDK 25.3.0. Native tests use the SDK host and its built-in Stellar Asset Contract (SAC). The Testnet exercise separately verifies actual ledger behavior. Reproducing a byte-identical binary can require the same Rust toolchain and path environment.

[CI](../.github/workflows/test.yml) pins Rust 1.89.0, checks formatting, runs the native tests and prints the SHA-256 digest of its release build. Compare a known deployment against the exact bytes uploaded for that deployment. CI records its digest independently because a rebuild on a different operating system or checkout path may vary. Keep `Cargo.lock` when testing. The host test dependency graph uses `ed25519-dalek` 2.2.0 to match the random source API required by this SDK.

## Lifecycle

`__constructor(admin: Address, broker: Address, token: Address, case_id: String)` fixes the transfer agent, broker, settlement token and case identifier. The two approval addresses must be different. The case identifier takes 1–96 bytes. The deployer must select the intended SAC and verify the role addresses before anyone signs a book.

| From | Method | Required authorization | Outcome |
| --- | --- | --- | --- |
| 0 New | `propose(price: i128, orders: Vec<Order>)` | Broker | 1 Proposed. Writes the gross rows and price exactly once. |
| 1 Proposed | `accept(price: i128, orders: Vec<Order>)` | Transfer agent | 2 Locked. Compares every field and the original sequence, including the settlement destinations. |
| 2 Locked | `correct(new_price: i128)` | Transfer agent | 3 Corrected. Computes all entitlements from the locked book. |
| 3 Corrected | `fund(sponsor: Address, amount: i128)` | Sponsor | 4 Funded. Transfers the full liability into the vault and checks the increase in its actual token balance. |
| 4 Funded | `pay(id: u32)` | Any relayer | Sends one claim to its recorded destination. The last payout advances to 5 Settled. |

The mutating functions return void on success. The corresponding events are `Proposed`, `Locked`, `Corrected`, `Funded` and `Paid`. Each `Paid` event indexes the order ID and recipient and carries the amount and remaining reserve. A relayer pays network fees and has no ability to choose the amount or reroute the transfer. Once locked, there is no edit, administrator withdrawal, additional incident label, replacement list, cancellation or code upgrade method.

### Inputs and reads

Order fields in symbol order are `brokered: bool`, `id: u32`, `recipient: Address`, `sell: bool`, `units: i128`. The bounded book permits 3–16 rows. IDs must be positive and unique. Each destination must be distinct and cannot be the vault itself. The supplied book needs at least one direct seller, a brokered buyer and a brokered seller. Broker purchase units must equal broker redemption units. Direct purchases fall outside this policy.

- `verify(price, orders) -> bool` compares the entire proposed or locked record. A mismatch raises error 6 even after settlement. A caller cannot replace rows by changing their order, removing an offsetting pair or swapping the seller and buyer.
- `orders() -> Vec<Order>` returns the complete ordered book. An empty vector means the broker has yet to propose one.
- `summary() -> Summary` reports `admin, broker, case_id, corrected, liability, paid, price, reserved, stage, token`. The stage is a u32. The monetary fields are i128.
- `claim(id) -> Claim` returns `amount: i128, paid: bool, recipient: Address`. Before correction the amount is zero. After payment the original entitlement stays visible alongside its paid flag.

### Accounting and failure rules

1. Before funding, the liability is an obligation without a spendable reserve. Partial funding and overfunding both fail. No first-come payment can consume another seller's share.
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
| 6 | BookMismatch | Presented price or gross rows differ from the broker proposal |
| 7 | BadPrice | Nonpositive initial price or a correction that fails to increase it |
| 8 | BadFunding | Incorrect amount, self-funding vault or unexpected reserve increase |
| 9 | UnknownOrder | ID absent from the book |
| 10 | NotSeller | A buyer has no upward seller reimbursement |
| 11 | AlreadyPaid | This order has already settled |
| 12 | Overflow | Arithmetic exceeded the supported integer range |

Host authorization errors and token transfer failures are separate. Inspect the failing contract address and invocation context when interpreting a numeric code.

## Trust boundary

The broker and agent attest to economic facts. The contract cannot discover an originally omitted customer, link a wallet to a legal identity, determine a correct valuation or decide who qualifies. The agent must independently reconcile the initial record, including approval for payment to individual wallets. The SAC is trusted to perform standard settlement. A token burn alone does not certify a redemption.

The case identifier describes this instance. Deployments are independent. Use the agreed contract address as the source of truth. A separate deployment with the same label is possible. Production use would require an authoritative registry, eligibility review, an approved private data design, recovery procedures and independent review. Never put actual investor identifiers or sensitive trade records into this public demonstration.

Only synthetic Testnet assets belong here. Multi-day offsets, threshold policies, fund-side adjustments, incorrect approvals and unavailable recipients requiring alternative destinations need a separate operational process.

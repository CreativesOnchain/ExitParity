# ExitParity

**The broker reported zero net shares. Bo was still owed 300 THKD.**

[Open ExitParity](https://creativesonchain.github.io/ExitParity/) · [Watch the demo](https://creativesonchain.github.io/ExitParity/walkthrough.mp4) · [Check a sample broker file](https://creativesonchain.github.io/ExitParity/#reconcile) · [Inspect transactions](https://creativesonchain.github.io/ExitParity/#ledger)

A fund’s transfer agent needs to compensate investors who sold at the wrong price, including people who have left. Bo sold 10,000 units and Chi bought 10,000 through the same broker. The fund sees zero change. Without individual trades, the agent cannot tell who to pay.

The [Calvert order, ¶¶17–21](https://www.sec.gov/files/litigation/admin/2016/ia-4554.pdf#page=5) describes the consequences of netting in a real compensation exercise. [Spiko’s omnibus account model](https://docs.spiko.io/embedded/distribute_with_your_license/with_omnibus_account/omnibus_account/) illustrates where the customer records sit. Our case is synthetic and uses an upward correction. The original Calvert case involved overvaluation.

[![ExitParity’s Stellar Testnet settlement view showing Bo’s 300 THKD payout on zero net broker units](docs/settlement.png)](https://creativesonchain.github.io/ExitParity/)

## Try to pay the wrong person

Open the **[live case](https://creativesonchain.github.io/ExitParity/)** and choose **Swap buyer and seller**. The browser sends two unsigned simulations to the deployed Soroban contract. Both versions balance. Only one matches the individual orders locked before the price changed.

| Testnet case | Approved orders | Swapped roles |
| --- | ---: | ---: |
| Ada · direct seller | 300 THKD | 300 THKD |
| Bo · broker seller | **300 THKD** | 0 THKD |
| Chi · broker buyer | 0 THKD | **300 THKD** |
| Broker net | 0 units | 0 units |
| Total due | 600 THKD | 600 THKD |
| Contract response | Accepted | `BookMismatch #6` |

The swapped file is a test input. Only Ada and Bo were paid. The broker signs the orders, the transfer agent accepts the same record, and a sponsor funds the entire correction. Anyone can trigger payment by order ID. The destination stays fixed.

[Deployed contract](https://stellar.expert/explorer/testnet/contract/CCFPEF7AQTDJ2OTJIFA643HDE73V366BZD74VCGAOEZXJR4HPEVH7X6M) · [Ada’s payment](https://stellar.expert/explorer/testnet/tx/d6238489bf99a5e15f562618d37d1079c0797486f169487f4bdb9494335c0712) · [Bo’s payment](https://stellar.expert/explorer/testnet/tx/626969b658a05d7fb509eb815aa44b4bd553ce74c7610160cc1c5d5dcf90a31e) · [Evidence JSON](public/evidence.json) · [Contract design](docs/contract.md)

## Review in 90 seconds

1. **Settlement** opens with Bo’s payment. The browser checks the case automatically. Select the status under the amount for all six checks. Choose **View breakdown → Bo Chen → Open payment receipt** to inspect the actual payment. **Replay case** steps through nine recorded states, including the temporary trustline failure.
2. **[Challenge](https://creativesonchain.github.io/ExitParity/#lab)** lets you change the records, redirect the recipient or repeat a paid claim. Select **Run on Testnet**. Repeating Ada’s claim returns `AlreadyPaid #11`. These read-only simulations move no funds.
3. **[Reconcile](https://creativesonchain.github.io/ExitParity/#reconcile)** opens a separate five-order rehearsal. Removing an offsetting pair passes the zero-net check but fails the gross totals. Swapping two roles passes both totals and fails the individual comparison. Edit the fictional CSVs locally. This tool compares files, cannot establish their authenticity and never feeds the Testnet runner.
4. **[Transactions](https://creativesonchain.github.io/ExitParity/#ledger)** shows the 14 confirmed transactions and the eight recorded rejection simulations separately. **Export evidence** downloads the selected run. The verifier checks historical inputs and snapshot consistency. Historical rejection outcomes are recorded observations.

## Make your own deployment

Choose **New run → Run all stages**. Keep the tab open for about two minutes. Choose **Open completed run** for a fresh verification, then export the receipts before closing the tab. No sign-in, extension or personal wallet is required.

<details>
<summary>Testnet availability, keys and recovery</summary>

The published app creates disposable Testnet signers in memory only after you choose to start. It checks the network passphrase and the Wasm digest, asks Stellar Friendbot to fund a new sponsor and submits directly to Stellar Testnet. The GitHub Pages host never receives a signing key. A refresh ends that run’s local session. Faucet rate limits or Testnet maintenance can interrupt a fresh deployment. **Resume** rechecks progress in the same tab. The existing case and its live challenges do not require faucet access.

The public case was recorded on December 26, 2026 UTC. Its IDs are on Stellar Testnet only. A Testnet reset can remove state. RPC retains a limited transaction window. The browser also checks Horizon for missing transaction history. A partial or unavailable result is distinct from a verified run.

</details>

## Review locally

For a local review, use Node 24. The SDK and fonts are included. Start the viewer from the repository root without installing packages.

```sh
node server.mjs --read-only
```

Open [http://127.0.0.1:4786](http://127.0.0.1:4786). A different port can be set with the `PORT` environment variable. The portable HTML distribution also opens directly in a modern browser. Use an internet connection for live reads. No extension, personal wallet or account import is required.

## The case

The [Value Partners notice, appendix p. 4](https://www.dbs.com.hk/iwov-resources/pdf/investments/fundshareholders/ea10-Value-026-en.pdf#page=4) supplies the historical February 23, 2016 price pair for a hedged class. Everything about the customer orders, Aster Growth Fund and intermediary in our demonstration is fictional. FUND and THKD are issued Testnet assets with no monetary value.

| Investor | Original instruction | Visible to the fund | Actual correction |
| --- | --- | --- | ---: |
| Ada Cole | Direct full exit of 10,000 | 10,000 units returned to issuer | 300 THKD |
| Bo Chen | Broker full exit of 10,000 | Offsets Chi’s buy | 300 THKD |
| Chi Lau | Broker purchase of 10,000 | Broker net change is zero | 0 THKD |

Each seller initially receives 10,000 × 10.77 = 107,700 in the scenario. The administrator approves 10.80. A separate sponsor locks exactly 600. The two corrections are both 10,000 × 0.03 = 300. The contract uses integer units and seven-decimal fixed-point prices. It takes a price for the correction and an order ID for each payment. It accepts no new destination on a payment call.

Ada’s original redemption and cash transfer are atomic operations in one Stellar transaction. Bo’s original proceeds are on the synthetic broker subledger. His first onchain THKD is the 300 correction. All three individual trades are signed into the contract as one proposed record. Every signer has a distinct key. The demo controls all of them to make a repeatable test possible.

| Checkpoint | Paid | Owed | Escrow balance | What was tested |
| --- | ---: | ---: | ---: | --- |
| Correction approved | 0 | 600 | 0 | Reject 599 of funding |
| Funded | 0 | 600 | 600 | Reject payment to Chi |
| Ada paid | 300 | 300 | 300 | Independent settlement |
| Bo lacks trustline | 300 | 300 | 300 | Failed simulation leaves his claim open |
| Bo restores trustline and receives payment | 600 | 0 | 0 | Duplicate refused |

## Run a new case locally

Stop the read-only viewer first, or choose another port. The full runner needs Node 24 and pnpm 11.25.0. The bundled [Wasm](artifacts/exit_parity.wasm) enables redeployment without a Rust build. This fixed example uses one Friendbot-funded disposable sponsor and six additional generated accounts.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm start
```

Choose **New run** and either advance stage by stage or run the whole case. Expect around two minutes depending on RPC, Friendbot and ledger timing. After completion choose **Open completed run**, then verify that deployment. **Return to published case** restores the original view. The server accepts only loopback connections. Keep it private. A deployment and public Testnet transactions occur when running the interactive workflow.

For unattended reproduction or an independent audit, run these from the repository root.

```sh
node scripts/testnet.mjs --wasm artifacts/exit_parity.wasm
node scripts/verify.mjs .testnet/evidence.json
node scripts/verify.mjs
node scripts/verify.mjs --offline public/testnet-receipts.json
```

The first command creates or resumes a local case. The second checks that new run. The third checks the bundled case online. The fourth checks consistency of captured transaction envelopes, operations and events without claiming current ledger inclusion. [Captured receipts](public/testnet-receipts.json) are public test data. To save another capture use `node scripts/verify.mjs .testnet/evidence.json --save .testnet/receipts.json`.

- Select `--stage setup|close|correct|fund|ada|block|retry|complete` on the runner to stop at a checkpoint. Reuse the same `--state` and `--out` paths to continue. Use `--fresh` for a new identity set.
- The CLI checkpoints under `.testnet/`. Local web sessions live in `.local/sessions/`. Both are excluded from version control. Never publish those directories or use real keys. Resume a web session after server restart with `node scripts/testnet.mjs --state .local/sessions/ID.private.json --out .local/sessions/ID.public.json` using the matching session ID from the filenames.
- If Friendbot limits requests, wait and resume. For a pending broadcast the runner checks its exact hash before repeating the same envelope. A transaction with an unknown outcome should be investigated before starting another case.
- The runner prefers a locally compiled release Wasm if present. For a custom build, pass the same `--wasm path` to the verifier. To pin the bundled build explicitly add `--wasm artifacts/exit_parity.wasm` to the runner.

## Build and test

Rust 1.89.0, Soroban SDK 25.3.0 and the committed Cargo lockfile were used for the published build. No Stellar CLI is needed. The official JS SDK handles deployment and XDR.

```sh
rustup target add wasm32v1-none
cargo test --workspace --locked
cargo build --target wasm32v1-none --release --locked
node --test tests-js/*.test.mjs
node scripts/standalone.mjs ExitParity.html
```

The last command builds the portable, offline-readable review page. The [GitHub Pages workflow](.github/workflows/pages.yml) publishes only `public/` over HTTPS. That version supports fresh runs with [the browser runner](public/browser-run.js), independent verification and live read-only challenges. The portable file supports verification and challenges. The loopback server adds resumable disk checkpoints. Regenerate the bundled SDK, font files and license notices with `node scripts/vendor.mjs` after changing dependency versions.

| Component | Location |
| --- | --- |
| Soroban state machine and 10 Rust tests | [Contract](contracts/exit-parity/src/lib.rs) · [Tests](contracts/exit-parity/src/test.rs) |
| Signing, deploy and replay | [Runner](scripts/testnet.mjs) · [Stellar helpers](scripts/stellar.mjs) |
| Independent transaction and current state checks | [CLI verifier](scripts/verify.mjs) · [Browser verifier](public/live.js) |
| Interactive challenges, reconciliation and local server | [File comparison](public/reconcile.js) · [Challenges](public/challenge.js) · [Server](server.mjs) |
| Automated checks | [JS tests](tests-js) · [CI workflow](.github/workflows/test.yml) |

Deployed contract ID

```text
CCFPEF7AQTDJ2OTJIFA643HDE73V366BZD74VCGAOEZXJR4HPEVH7X6M
```

Bundled WebAssembly SHA-256

```text
d73d63c4f2ce314f4b353ea4f64fba0eaa1e4a06767d9e1444f4510f1bbc8111
```

## Why Stellar

The [Full Orbit brief](https://www.risein.com/programs/stellar-hacks-full-orbit) highlights tokenized funds on Stellar. The [SWEEP launch](https://stellar.org/press/state-street-galaxy-onchain-liquidity-sweep-fund-goes-live-on-stellar) provides a real example of that market. ExitParity is an independent demonstration and has no integration with that fund.

In our case, the original redemption uses classic Stellar operations. The [Stellar Asset Contract](https://developers.stellar.org/docs/tokens/anatomy-of-an-asset) lets the Soroban contract hold and pay the same issued THKD asset the accounts already use. A broker and transfer agent can check the same reserve, approvals and transfer events. The missing trustline demonstrates an actual delivery constraint. The broker still has to supply the customer records.

## Who would use this

The first user would be a transfer agent handling a corrected price for a tokenized fund distributed through an omnibus broker. The broker needs to supply individual, dated orders and an independently generated control report. The agent needs to match those records before any correction. A sponsor must be able to fund the resulting obligations. Without that cooperation the workflow stops.

A useful pilot would replay one de-identified class and date alongside the existing process, without moving customer money. Measure seller omissions found, disagreements between files, minutes to reconcile, and unresolved destinations. Stop if the parties cannot provide a reliable independent order record or an acceptable privacy model. No operator pilot or adoption is claimed.

## Why this workflow matters

The [SEC Calvert order, paragraphs 17–21](https://www.sec.gov/files/litigation/admin/2016/ia-4554.pdf#page=5) describes how intermediary netting and missing underlying trades can distort investor compensation. Its overvaluation was the opposite price direction. [CSSF Circular 24/856, paragraphs 120–122](https://www.cssf.lu/wp-content/uploads/cssf24_856.pdf#page=38) addresses compensation through intermediaries and [paragraphs 131–132](https://www.cssf.lu/wp-content/uploads/cssf24_856.pdf#page=40) address former investors. [Spiko’s omnibus account documentation](https://docs.spiko.io/embedded/distribute_with_your_license/with_omnibus_account/omnibus_account/) describes how a distributor maintains end-customer mapping. These are context and precedents. None of these organizations endorses ExitParity.

Ordinary record exchanges can already reveal gross activity. [NAV Desk](https://github.com/brilliantnodes/nav-desk#version-2-nav-error-claims) also describes retroactive corrections for filled orders. ExitParity focuses on a seller with no separate order on the fund’s register. The earlier broker record, counterapproval and funded payments are enforced by the same contract. Each party can inspect exactly how that reserve was spent.

## Trust and scope

- The administrator supplies the corrected price and preapproved recipients. Neither the chain nor the UI discovers a trade hidden before the first signed proposal. A zero net report alone is insufficient. The contract rejects a book lacking either broker side. It cannot prove that every customer was included.
- The single-case contract enforces one upward adjustment and one payment per eligible seller within that instance. A separate instance could duplicate a case. A production registrar would have to designate a canonical instance for each fund, share class and date.
- This exercise assumes one order per recipient, whole shares, a zero-net broker, a single affected day, no fees or offsets, and individual payout wallets. No live broker feed, price oracle or legal eligibility engine is connected. Purchaser effects and fund-side compensation need separate review.
- The test record is public. Never load real customer trades. The design has no production privacy controls, sanctions adjudication, wallet recovery, appeal process or regulatory approval. A lost destination can leave money locked. Monitor storage lifetime and plan for archival recovery before extended use. This is unaudited Testnet software.
- No Mainnet assets are used. No real-world payout is represented. The eight rejection cases are simulated at specific ledger states. In particular the temporary trustline failure was simulated before the real retry. Native tests independently exercise rollback.

## Credits

Built by CreativesOnChain for Stellar Hacks Full Orbit using the Stellar Rust and JavaScript SDKs. The distribution includes the open-source SDK browser build and locally packaged Inter and Manrope variable fonts. Their notices are retained in [public/vendor](public/vendor). Code and test artifacts use the [MIT license](LICENSE) except for separately licensed dependencies. Historical price facts and linked source materials belong to their respective publishers.


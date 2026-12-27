# ExitParity

**Find investors who were paid too little.**

[Open ExitParity](https://creativesonchain.github.io/ExitParity/) · [Watch the narrated demo with captions](https://creativesonchain.github.io/ExitParity/walkthrough.mp4?v=proof2) · [Check files](https://creativesonchain.github.io/ExitParity/#reconcile) · [Receipts](https://creativesonchain.github.io/ExitParity/#ledger) · [Market evidence](https://creativesonchain.github.io/ExitParity/market.html) · [Operator trial](https://creativesonchain.github.io/ExitParity/trial.html)

When a fund corrects its price, the transfer agent needs to find and pay investors who sold at the old price, even if they’ve already left the fund. A broker’s total can hide who sold.

**Run from a fresh clone** with Node 24. From the repository root, run `node server.mjs --read-only` and open [localhost](http://127.0.0.1:4786). No package installation or wallet is required for the viewer. [Deploy a fresh case](#run-a-new-case-locally) for the full signing workflow.

**Try the contract in under a minute.** Choose [Check files](https://creativesonchain.github.io/ExitParity/#reconcile) → **Stellar example → Check on Stellar**. Click **Swap buyer and seller**, then check again. The total is unchanged, but 300 would go to the wrong person. The contract rejects the orders. Choose **Restore original**, enter **10.81** and check again. The orders match and the price fails.

Suppose you sold 10,000 shares at 10.77 each. The correct price was 10.80. You were underpaid by 0.03 per share, so the fund owes you **10,000 × 0.03 = 300**. Here the amounts are in **THKD**, a Stellar Testnet token with no cash value.

In the [worked example](https://creativesonchain.github.io/ExitParity/#overview), Bo is the seller. Chi bought 10,000 shares through the same broker. That left the broker’s balance unchanged. ExitParity uses the original orders to find Bo and pay the difference.

The [Calvert order, ¶¶17–21](https://www.sec.gov/files/litigation/admin/2016/ia-4554.pdf#page=5) describes the consequences of netting in a real compensation exercise. [Spiko’s omnibus account model](https://docs.spiko.io/embedded/distribute_with_your_license/with_omnibus_account/omnibus_account/) illustrates where the customer records sit. Our case is synthetic and uses an upward correction. The original Calvert case involved overvaluation.

[![ExitParity shows a sample sale and how a price correction adds up to 300 test tokens](docs/settlement.png)](https://creativesonchain.github.io/ExitParity/)

## Who would use it?

The first user is the transfer agent responsible for closing an intermediary’s correction batch. The broker has the underlying orders. The fund administrator approves the price. If their separate systems already deliver a recipient-level payment receipt and safely retry blocked transfers, a new contract adds little. The proposed pilot targets a gap between these systems.

A [fund accounting agreement filed with the SEC](https://www.sec.gov/Archives/edgar/data/313212/000031321217000073/bnymello-renewedevery10years.htm) describes reimbursing full exits after a material underpricing and correcting investors in pooled accounts. Its thresholds are specific to that agreement. ExitParity starts after the fund has determined eligibility. No institution has independently validated the demo or committed to adopt it.

## Try to pay the wrong person

On the [home page](https://creativesonchain.github.io/ExitParity/), choose **Explore example** to open [Bo’s payment](https://creativesonchain.github.io/ExitParity/#overview). Select **Swap buyer and seller**. The browser sends two unsigned simulations to the deployed Soroban contract. Both versions balance. Only one matches the individual orders locked before the price changed.

| Testnet case | Approved orders | Swapped roles |
| --- | ---: | ---: |
| Ada · fractional direct sale | 300.00375 THKD | 300.00375 THKD |
| Bo · broker seller | **300 THKD** | 0 THKD |
| Chi · broker buyer | 0 THKD | **300 THKD** |
| Broker net | 0 units | 0 units |
| Total due | 600.00375 THKD | 600.00375 THKD |
| Contract response | Accepted | `BookMismatch #6` |

The swapped file is a test input. Only Ada and Bo were paid. A reviewer signs the execution journal. The broker and transfer agent must agree on those orders before the price correction. The reviewer attests the class, currency, NAV date, revision and price. The administrator must match that attestation. A sponsor funds the entire correction and anyone can relay payment by order ID to the original recipient.

[Deployed contract](https://stellar.expert/explorer/testnet/contract/CD66YU2XOVDZOCCWXXUEZAIUWEMOAW4DYGHOYP6BCTH7DJMOO4SH6NBY) · [Ada’s payment](https://stellar.expert/explorer/testnet/tx/66e47cab90fb30615867940dc4de885387c0373a6fb28779d01d0f957cb59bd4) · [Bo’s payment](https://stellar.expert/explorer/testnet/tx/e7c1d0ea62d17257e0ec1c742bbe47c6ab0aa8adf5189e67ee06981f47545a1d) · [Evidence JSON](public/evidence.json) · [Contract design](docs/contract.md)

## Review in 90 seconds

1. The **[payment example](https://creativesonchain.github.io/ExitParity/#overview)** opens with Bo’s payment. The browser checks the case automatically. When all six checks pass, select **Verified on Stellar** to inspect them. Choose **View breakdown → Bo Chen → Open payment receipt** to inspect the actual payment. **Replay case** steps through nine recorded states, including the temporary trustline failure.
2. **[Challenge](https://creativesonchain.github.io/ExitParity/#lab)** tests a wrong date and a substituted price against the signed revision. Both return `PriceMismatch #13`. You can also swap two traders, redirect a payment, omit a pair, repeat a paid claim or restore the original orders. Read-only simulations move no funds.
3. **[Check files](https://creativesonchain.github.io/ExitParity/#reconcile)** opens with **Shared omission**, a separate five-order example. Three records agree, but the journal exposes two missing orders. Dee would be short **120 THKD**. Change the corrected price to 10.81 and the gap rises to 160. Choose **Swapped roles** and the total stays at 720 while 300 goes to the wrong person. **Export review** saves the comparison as unsigned JSON. For **Stellar example** only, an explicit check reconstructs public demo inputs for two unsigned contract simulations. Original or swapped orders and 10.80 or 10.81 are supported. Arbitrary edits stay local. No raw CSV is uploaded or signed.
4. The **[Receipts](https://creativesonchain.github.io/ExitParity/#ledger)** page shows 16 confirmed transactions and 11 recorded simulated refusals separately. Export the public record from the breakdown. The historical refusals can be reproduced at their original stages in a new run.
5. **[Evidence](https://creativesonchain.github.io/ExitParity/market.html)** links to the original notices and agreements. Explore all 231 price observations, then try the [operator study](https://creativesonchain.github.io/ExitParity/trial.html) with eight fictional decisions.

## Make your own deployment

From the [payment example](https://creativesonchain.github.io/ExitParity/#overview), choose **New run → Run all stages**. Keep the tab open for a few minutes. Choose **Open completed run** for a fresh verification, then export the receipts before closing the tab. No sign-in, extension or personal wallet is required.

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
| Ada Cole | Direct full exit of 10,000.125 | 10,000.125 units returned to issuer | 300.00375 THKD |
| Bo Chen | Broker full exit of 10,000 | Offsets Chi’s buy | 300 THKD |
| Chi Lau | Broker purchase of 10,000 | Broker net change is zero | 0 THKD |

Ada redeems for 107,701.34625 THKD. Bo’s original 107,700 is on the fictional broker ledger. After the price changes from 10.77 to 10.80, the sponsor deposits exactly 600.00375. Shares use 100,000 atoms per unit and prices use 10,000,000 atoms per token. The contract multiplies each seller’s quantity by the price difference and rounds once to the nearest payment atom, with ties up. A seller rounding to zero blocks the revision. No payout call accepts a new destination.

Ada’s original redemption and cash transfer are atomic operations in one Stellar transaction. Bo’s original proceeds are on the synthetic broker subledger. His first onchain THKD is the 300 correction. All three individual trades are signed into the contract as one proposed record. Every signer has a distinct key. The demo controls all of them to make a repeatable test possible.

| Checkpoint | Paid | Owed | Escrow balance | What was tested |
| --- | ---: | ---: | ---: | --- |
| Correction approved | 0 | 600.00375 | 0 | Reject 599 of funding |
| Funded | 0 | 600.00375 | 600.00375 | Reject payment to Chi |
| Ada paid | 300.00375 | 300 | 300 | Independent settlement |
| Bo lacks trustline | 300.00375 | 300 | 300 | Failed simulation leaves his claim open |
| Bo restores trustline and receives payment | 600.00375 | 0 | 0 | Duplicate refused |

## Run a new case locally

Stop the read-only viewer first, or choose another port. The full runner needs Node 24 and pnpm 11.25.0. The bundled [Wasm](artifacts/exit_parity.wasm) enables redeployment without a Rust build. This fixed example uses one Friendbot-funded disposable sponsor and seven additional generated accounts. The reviewer, broker and transfer agent sign with distinct keys in one process using the same fictional data. Production use would require separately sourced records and independent custody of those keys.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm start
```

Choose **Example → New run** and either advance stage by stage or run the whole case. Expect a few minutes depending on RPC, Friendbot and ledger timing. After completion choose **Open completed run**, then verify that deployment. **Return to published case** restores the original view. The server accepts only loopback connections. Keep it private. A deployment and public Testnet transactions occur when running the interactive workflow.

For unattended reproduction or an independent audit, run these from the repository root.

```sh
node scripts/testnet.mjs --wasm artifacts/exit_parity.wasm
node scripts/verify.mjs .testnet/evidence.json
node scripts/verify.mjs
node scripts/verify.mjs --offline public/testnet-receipts.json
```

The first command creates or resumes a local case. The second checks that new run. The third checks the bundled case online. The fourth checks consistency of captured transaction envelopes, operations and events without claiming current ledger inclusion. [Captured receipts](public/testnet-receipts.json) are public test data. To save another capture use `node scripts/verify.mjs .testnet/evidence.json --save .testnet/receipts.json`.

**If receipts expire**, the command-line verifier lists missing transaction IDs and checks current state separately. Exit code 2 means that history was incomplete even though the live state checks passed. A mismatch or failed live check exits 1. For the published case, compare the offline capture separately or use **New run** to reproduce all stages with fresh receipts.

The browser reads all three live claims, the contract’s THKD balance and the signers’ approved record. It checks the funding and both payout transfers against transaction records. When RPC history has expired, the browser can use Horizon transaction records, which may lack full event metadata. The command-line audit requires full transaction metadata.

- Select `--stage setup|close|correct|fund|ada|block|retry|complete` on the runner to stop at a checkpoint. Reuse the same `--state` and `--out` paths to continue. Use `--fresh` for a new identity set.
- The CLI checkpoints under `.testnet/`. Local web sessions live in `.local/sessions/`. Both are excluded from version control. Never publish those directories or use real keys. Resume a web session after server restart with `node scripts/testnet.mjs --state .local/sessions/ID.private.json --out .local/sessions/ID.public.json` using the matching session ID from the filenames.
- If Friendbot limits requests, wait and resume. For a pending broadcast the runner checks its exact hash before repeating the same envelope. A transaction with an unknown outcome should be investigated before starting another case.
- The runner prefers a locally compiled release Wasm if present. For a custom build, pass the same `--wasm path` to the verifier. To pin the bundled build explicitly add `--wasm artifacts/exit_parity.wasm` to the runner.

## Build and test

Rust 1.89.0, Soroban SDK 25.3.0 and the committed Cargo lockfile were used for the published build. No Stellar CLI is needed. The official JS SDK handles deployment and XDR.

```sh
node validation/check.mjs
node validation/catalogue.mjs
rustup target add wasm32v1-none
cargo test --workspace --locked
cargo build --target wasm32v1-none --release --locked
node --test tests-js/*.test.mjs
node scripts/standalone.mjs ExitParity.html
```

The last command builds the portable, offline-readable review page. The [GitHub Pages workflow](.github/workflows/pages.yml) publishes only `public/` over HTTPS. That version supports fresh runs with [the browser runner](public/browser-run.js), independent verification and live read-only challenges. The portable file supports verification and challenges. The loopback server adds resumable disk checkpoints. Regenerate the bundled SDK, font files and license notices with `node scripts/vendor.mjs` after changing dependency versions.

| Component | Location |
| --- | --- |
| Soroban state machine and 17 Rust tests | [Contract](contracts/exit-parity/src/lib.rs) · [Unit tests](contracts/exit-parity/src/test.rs) · [Historical tests](contracts/exit-parity/tests/external_prices.rs) |
| Signing, deploy and replay | [Runner](scripts/testnet.mjs) · [Stellar helpers](scripts/stellar.mjs) |
| Independent transaction and current state checks | [CLI verifier](scripts/verify.mjs) · [Browser verifier](public/live.js) |
| Interactive challenges, reconciliation and local server | [File comparison](public/reconcile.js) · [Challenges](public/challenge.js) · [Server](server.mjs) |
| Automated checks | [JS tests](tests-js) · [CI workflow](.github/workflows/test.yml) |

Deployed contract ID

```text
CD66YU2XOVDZOCCWXXUEZAIUWEMOAW4DYGHOYP6BCTH7DJMOO4SH6NBY
```

Bundled WebAssembly SHA-256

```text
c0bccf89a27649c41f774764b3cae76964d542ff055070398e65188344098f8b
```

## Why Stellar

The [Full Orbit brief](https://www.risein.com/programs/stellar-hacks-full-orbit) highlights tokenized funds on Stellar. The [SWEEP launch](https://stellar.org/press/state-street-galaxy-onchain-liquidity-sweep-fund-goes-live-on-stellar) provides a real example of that market. ExitParity is an independent demonstration and has no integration with that fund.

In our case, the original redemption uses classic Stellar operations. The [Stellar Asset Contract](https://developers.stellar.org/docs/tokens/anatomy-of-an-asset) lets the Soroban contract hold and pay the same issued THKD asset the accounts already use. A broker and transfer agent can check the same reserve, approvals and transfer events. The missing trustline demonstrates an actual delivery constraint. The broker still has to supply the customer records.

## Market evidence and operator study

A transfer agent has to reconcile an approved revision with the broker who holds individual trades. [Value Partners](https://www.dbs.com.hk/iwov-resources/pdf/investments/fundshareholders/ea10-Value-026-en.pdf#page=3) reports about HKD 41,000 paid to affected redeeming investors over the period behind the demo’s price pair. [BlackRock](https://www.cnmv.es/webservices/verdocumento/ver?e=ffH3VuEGTwKvlnX8OMS12rojc5caDaczWitwUsYwRmRQSRh0dt1K2vXNhAR3mLSV) instructed nominees to pass compensation to clients. The [GMO and VALIC agreement, §3](https://www.sec.gov/Archives/edgar/data/1521894/000119312514327495/d763346dex99m17.htm) allocates qualifying manual reprocessing costs. [Trading 212](https://helpcentre.trading212.com/hc/en-us/articles/40477589650333-What-happens-if-my-mutual-fund-transaction-is-corrected) already automates corrections and calls them rare. Whether a second control saves an operator work remains an open question.

**[Reproducible benchmark](validation/README.md)** · The [published appendix](https://www.cnmv.es/webservices/verdocumento/ver?e=ffH3VuEGTwKvlnX8OMS12rojc5caDaczWitwUsYwRmRQSRh0dt1K2vXNhAR3mLSV#page=2) supplied 231 prices from one event across 11 classes and 21 dates. We used fictional trades and mocked authorizations in native Soroban tests. All 231 seller allocations matched. The old contract accepted a mismatched price that added €20 to one fictional case. The current test refuses both the wrong day and the substituted value. The [dated Spiko catalogue](validation/catalogue.json) records the share and price precision behind the fractional examples. These are technical checks. No institution has endorsed or trialled the product to our knowledge.

**[Eight operator tasks](https://creativesonchain.github.io/ExitParity/trial.html)** · Compare four unaided and four assisted reviews of different fictional orders in random block order. Identify the sellers and the discrepancy. Results show false matches, unnecessary holds, missed sellers and median review times. The user can inspect, edit and export a text response locally. No telemetry or automatic feedback submission. These small tasks cannot establish time savings against an actual broker system. A useful next test is a practitioner-authored fictional case with a predeclared expected result and an independent control report.

## Why this workflow matters

The [SEC Calvert order, paragraphs 17–21](https://www.sec.gov/files/litigation/admin/2016/ia-4554.pdf#page=5) describes how intermediary netting and missing underlying trades can distort investor compensation. Its overvaluation was the opposite price direction. [CSSF Circular 24/856, paragraphs 120–122](https://www.cssf.lu/wp-content/uploads/cssf24_856.pdf#page=38) addresses compensation through intermediaries and [paragraphs 131–132](https://www.cssf.lu/wp-content/uploads/cssf24_856.pdf#page=40) address former investors. [Spiko’s omnibus account documentation](https://docs.spiko.io/embedded/distribute_with_your_license/with_omnibus_account/omnibus_account/) describes how a distributor maintains end-customer mapping. These are context and precedents. None of these organizations endorses ExitParity.

Ordinary record exchanges can already reveal gross activity. [NAV Desk](https://github.com/brilliantnodes/nav-desk#version-2-nav-error-claims) also describes retroactive corrections for filled orders. ExitParity focuses on a seller with no separate order on the fund’s register. The earlier broker record, counterapproval and funded payments are enforced by the same contract. Each party can inspect exactly how that reserve was spent.

## Trust and scope

- The case key binds an agreed share class, currency, NAV date and revision. It is a signed identifier, not a calendar oracle. The reviewer must independently source the execution journal and price. An omission in all four records or a price that both authorized parties mistakenly accept is still possible. Testnet uses separate keys controlled by a single demo. No live broker or fund accountant is connected.
- The single-case contract enforces one upward adjustment and one payment per eligible seller within that instance. A separate instance could duplicate a case. A production registrar would have to designate a canonical instance for each fund, share class and date.
- This exercise assumes one order per recipient, up to five fractional share places, a zero-net broker, a single affected day, no fees or offsets, and individual payout wallets. No live broker feed, price oracle or legal eligibility engine is connected. Purchaser effects and fund-side compensation need separate review.
- The test record is public. Never load real customer trades. The design has no production privacy controls, sanctions adjudication, wallet recovery, appeal process or regulatory approval. A lost destination can leave money locked. Monitor storage lifetime and plan for archival recovery before extended use. This is unaudited Testnet software.
- No Mainnet assets are used. No real-world payout is represented. The eleven rejection cases are simulated at specific ledger states. In particular the temporary trustline failure was simulated before the real retry. Native tests independently exercise rollback.

## Credits

Built by CreativesOnChain for Stellar Hacks Full Orbit using the Stellar Rust and JavaScript SDKs. The distribution includes the open-source SDK browser build and locally packaged Inter and Manrope variable fonts. Their notices are retained in [public/vendor](public/vendor). Code and test artifacts use the [MIT license](LICENSE) except for separately licensed dependencies. Historical price facts and linked source materials belong to their respective publishers.


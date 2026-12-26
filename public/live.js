// Read-only browser verifier for the ExitParity Testnet demonstration.
// The RPC host, share count, two prices and payout routes are independent of the receipt.
const RPC = 'https://soroban-testnet.stellar.org';
const HORIZON = 'https://horizon-testnet.stellar.org/transactions/';
const SCALE = 10_000_000n;
const PAYOUT = 300n * SCALE;
const HASH = /^[0-9a-f]{64}$/i;
const requiredReceipts = [
  'accounts',
  'issue',
  'redeem',
  'token',
  'shares',
  'wasm',
  'deploy',
  'propose',
  'accept',
  'correct',
  'fund',
  'pay-ada',
  'restore',
  'pay-bo',
];
const titles = {
  network: 'Stellar Testnet',
  contract: 'Deployed contract',
  transactions: 'Transaction receipts',
  payments: 'Seller payments',
  balances: 'Current balances',
  settlement: 'Settlement and original orders',
  evidence: 'Evidence file',
};

class VerificationError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function requireMatch(value, detail) {
  if (!value) throw new VerificationError('mismatch', detail);
}
function unavailable(detail) {
  throw new VerificationError('unavailable', detail);
}
function partial(detail) {
  throw new VerificationError('partial', detail);
}

function validateManifest(e, sdk) {
  if (!e || e.network !== 'testnet') return 'Expected a Stellar Testnet receipt.';
  const { StrKey, Asset, Networks } = sdk;
  const { accounts: a, assets, transactions: txs } = e;
  if (!a || !StrKey.isValidContract(e.contract ?? '') || !HASH.test(e.wasmHash))
    return 'Missing contract ID or Wasm digest.';
  for (const key of ['issuer', 'admin', 'broker', 'sponsor', 'ada', 'bo', 'chi']) {
    if (!StrKey.isValidEd25519PublicKey(a[key] ?? '')) return 'Missing account for ' + key + '.';
  }
  if (new Set([a.ada, a.bo, a.chi]).size !== 3 || a.admin === a.broker)
    return 'Expected three different customers and two independent signers.';
  for (const code of ['THKD', 'FUND']) {
    const asset = assets?.[code];
    if (
      asset?.issuer !== a.issuer ||
      new Asset(code, a.issuer).contractId(Networks.TESTNET) !== asset.contract
    )
      return code + ' does not match the Testnet issuer.';
  }
  if (e.caseId !== 'EP/FUND/A-HKD/2016-02-23') return 'Unexpected fund, class or valuation date.';
  if (e.price !== 10.77 || e.correctedPrice !== 10.8)
    return 'Price pair differs from the published example.';
  if (
    !Array.isArray(txs) ||
    !txs.length ||
    txs.length > 64 ||
    txs.some((t) => !t?.id || !HASH.test(t.hash) || !Number.isSafeInteger(t.ledger)) ||
    new Set(txs.map((t) => t.hash.toLowerCase())).size !== txs.length ||
    new Set(txs.map((t) => t.id)).size !== txs.length
  )
    return 'Missing, invalid or duplicated transaction records.';
  if (e.stage === 'complete' && requiredReceipts.some((id) => !txs.some((t) => t.id === id)))
    return 'Incomplete history for a finished run.';
  return null;
}

function compareBook(e, orders) {
  const routes = [
    [e.accounts.ada, true, false, 'Ada', 1],
    [e.accounts.bo, true, true, 'Bo', 2],
    [e.accounts.chi, false, true, 'Chi', 3],
  ];
  requireMatch(orders.length === 3 && e.orders?.length === 3, 'Expected all three original orders.');
  for (const [account, sell, brokered, name, id] of routes) {
    const stored = orders.find((order) => order.recipient === account);
    const saved = e.orders.find((order) => order.address === account);
    requireMatch(
      stored &&
        saved &&
        saved.id === id &&
        saved.name === name &&
        stored.sell === sell &&
        stored.brokered === brokered &&
        stored.id === saved.id &&
        stored.units === 10_000n &&
        saved.units === 10_000 &&
        saved.side === (sell ? 'sell' : 'buy') &&
        saved.route === (brokered ? 'broker' : 'direct'),
      'A customer, order, amount or side differs from the original book.',
    );
  }
}

// Read the actual historical transactions. Replacing the broker proposal or
// acceptance with another successful transaction must not pass verification.
function verifyAction(sdk, receipt, record, e) {
  const { TransactionBuilder, Networks, Address, scValToNative } = sdk;
  const { admin, broker, sponsor, ada, issuer } = e.accounts;
  const role = { propose: broker, accept: admin, correct: admin, fund: sponsor };
  const method = record.id;
  if (method !== 'redeem' && !Object.hasOwn(role, method)) return;
  if (!receipt.envelopeXdr) partial('The original signed transaction is unavailable.');
  const tx = TransactionBuilder.fromXDR(receipt.envelopeXdr, Networks.TESTNET);
  if (method === 'redeem') {
    const [burn, cash] = tx.operations;
    requireMatch(
      tx.operations.length === 2 &&
        tx.source === sponsor &&
        burn.type === 'payment' &&
        burn.asset.getCode() === 'FUND' &&
        burn.asset.getIssuer() === issuer &&
        burn.source === ada &&
        burn.destination === issuer &&
        Number(burn.amount) === 10_000 &&
        cash.type === 'payment' &&
        cash.asset.getCode() === 'THKD' &&
        cash.asset.getIssuer() === issuer &&
        (cash.source || tx.source) === sponsor &&
        cash.destination === ada &&
        Number(cash.amount) === 107_700,
      'Direct redemption or the original cash payment differs.',
    );
    return;
  }
  const fn = tx.operations[0]?.func?.value;
  requireMatch(
    tx.operations.length === 1 &&
      tx.source === role[method] &&
      fn?.functionName?.toString() === method &&
      Address.fromScAddress(fn.contractAddress).toString() === e.contract,
    'Contract, source or method differs for ' + method + '.',
  );
  const [first, second] = fn.args.map(scValToNative);
  if (method === 'fund')
    requireMatch(first === sponsor && second === 2n * PAYOUT, 'Unexpected reserve funding.');
  else if (method === 'correct') requireMatch(first === 108_000_000n, 'Unexpected correction amount.');
  else {
    requireMatch(first === 107_700_000n, 'Original price differs on the signed order book.');
    compareBook(e, second);
  }
}

function transferEvents(sdk, tx) {
  const { ContractEvent, TransactionMeta } = sdk.xdr;
  const events = tx.events?.contractEventsXdr?.flat();
  if (events?.length) return events.map((x) => ContractEvent.fromXdr(x, 'base64'));
  if (!tx.resultMetaXdr) return [];
  const meta = TransactionMeta.fromXdr(tx.resultMetaXdr, 'base64');
  if (meta.type === 'v4') return meta.value.operations.flatMap((op) => op.events);
  return meta.value.sorobanMeta?.events || [];
}

function verifyPayment(sdk, tx, e, name) {
  if (tx.archived) {
    const op = tx.operations?.[0];
    if (!op?.asset_balance_changes) partial('The archive has no asset changes for this payout.');
    const changes = op.asset_balance_changes;
    const [change] = changes;
    requireMatch(
      tx.operations.length === 1 &&
        op.transaction_hash === tx.txHash &&
        op.transaction_successful &&
        op.type === 'invoke_host_function' &&
        changes.length === 1 &&
        change.type === 'transfer' &&
        change.asset_code === 'THKD' &&
        change.asset_issuer === e.accounts.issuer &&
        change.from === e.contract &&
        change.to === e.accounts[name] &&
        change.amount === '300.0000000',
      'Archived THKD transfer differs for ' + name + '.',
    );
    return;
  }
  const { scValToNative, StrKey } = sdk;
  const events = transferEvents(sdk, tx);
  if (!events.length) partial('Payment events are unavailable in the RPC response.');
  const transfers = events.filter(
    (event) =>
      event.type.name === 'contract' &&
      event.contractId &&
      StrKey.encodeContract(event.contractId.toBytes()) === e.assets.THKD.contract &&
      scValToNative(event.body.value.topics[0]) === 'transfer',
  );
  requireMatch(transfers.length === 1, 'Expected exactly one THKD transfer for ' + name + '.');
  const { topics, data } = transfers[0].body.value;
  requireMatch(
    scValToNative(topics[1]) === e.contract &&
      scValToNative(topics[2]) === e.accounts[name] &&
      scValToNative(data) === PAYOUT,
    'THKD source, destination or amount differs for ' + name + '.',
  );
}

// Anchor the check to the real contract and issued assets. Only view calls are simulated.
// No keypair secrets, signature requests or write endpoints are used.
export async function verifyLedger(e, options = {}) {
  const sdk = options.sdk ?? globalThis.StellarSdk;
  const transport = options.fetch ?? globalThis.fetch;
  const results = [];
  let latest = 0,
    sequence = 0;
  const add = (id, status, detail) => {
    const row = { id, title: titles[id], status, detail };
    results.push(row);
    options.onResult?.(row);
    return row;
  };
  const finish = () => {
    const status = results.some((r) => r.status === 'mismatch')
      ? 'mismatch'
      : results.every((r) => r.status === 'verified')
        ? 'verified'
        : results.every((r) => r.status === 'unavailable')
          ? 'unavailable'
          : 'partial';
    return { status, checkedAt: new Date().toISOString(), ledger: latest || null, results };
  };
  if (!sdk || !transport) {
    add('network', 'unavailable', 'A local SDK or browser networking feature is unavailable.');
    return finish();
  }
  if (!e?.contract && e?.network === 'testnet' && e?.stage !== 'complete') {
    add('evidence', 'partial', 'Deployment is still in progress.');
    return finish();
  }
  let invalid;
  try {
    invalid = validateManifest(e, sdk);
  } catch {
    invalid = 'Invalid receipt format.';
  }
  if (invalid) {
    add('evidence', 'mismatch', invalid);
    return finish();
  }
  const timeout = Math.min(30_000, Math.max(1, options.timeoutMs ?? 18_000));
  const deadline = AbortSignal.timeout(timeout);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  async function rpc(method, params = {}) {
    if (signal.aborted) unavailable('Verification stopped before the node responded.');
    let reply;
    try {
      const response = await transport(RPC, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        body: JSON.stringify({ jsonrpc: '2.0', id: ++sequence, method, params }),
      });
      if (!response.ok) unavailable('Testnet RPC returned HTTP ' + response.status + '.');
      reply = await response.json();
    } catch (err) {
      if (err instanceof VerificationError) throw err;
      unavailable(
        signal.aborted ? 'Testnet request stopped or timed out.' : 'Could not reach the Testnet RPC.',
      );
    }
    if (reply?.error || !reply?.result) unavailable('The Testnet node could not answer ' + method + '.');
    const result = reply.result;
    if (Number.isSafeInteger(result.latestLedger)) latest = Math.max(latest, result.latestLedger);
    return result;
  }
  async function check(id, read) {
    try {
      return add(id, 'verified', await read());
    } catch (error) {
      return error instanceof VerificationError
        ? add(id, error.status, error.message)
        : add(id, 'unavailable', 'The node response could not be decoded.');
    }
  }
  // RPC history rolls off after roughly a week. Horizon can still return signed
  // envelopes and the individual asset changes for a successful invocation.
  async function archive(hash, path = '') {
    const response = await transport(HORIZON + hash + path, {
      signal,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    });
    if (response.status === 404) return null;
    if (!response.ok) unavailable('Horizon history is temporarily unavailable.');
    return response.json();
  }
  async function receipt(tx) {
    const raw = await rpc('getTransaction', { hash: tx.hash });
    if (raw.status !== 'NOT_FOUND') return raw;
    const older = await archive(tx.hash);
    if (!older) return raw;
    const entry = {
      archived: true,
      status: older.successful ? 'SUCCESS' : 'FAILED',
      ledger: older.ledger,
      txHash: older.hash,
      envelopeXdr: older.envelope_xdr,
    };
    if (tx.id === 'pay-ada' || tx.id === 'pay-bo')
      entry.operations = (await archive(tx.hash, '/operations'))?._embedded?.records;
    return entry;
  }
  const identity = await check('network', async () => {
    const network = await rpc('getNetwork');
    requireMatch(network.passphrase === sdk.Networks.TESTNET, 'Unexpected Stellar network passphrase.');
    return 'Public Testnet RPC confirmed protocol ' + network.protocolVersion + '.';
  });
  if (identity.status !== 'verified') return finish();
  const { Account, Contract, TransactionBuilder, Asset, Keypair, Networks, xdr, scValToNative } = sdk;
  const contract = new Contract(e.contract);
  async function view(method) {
    const tx = new TransactionBuilder(new Account(e.accounts.admin, '0'), {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(contract.call(method))
      .setTimeout(30)
      .build();
    const sim = await rpc('simulateTransaction', { transaction: tx.toXDR() });
    if (sim.error || !sim.results?.[0]?.xdr)
      unavailable('Contract view is unavailable for ' + method + '.');
    return scValToNative(xdr.ScVal.fromXdr(sim.results[0].xdr, 'base64'));
  }
  const readEntries = async (keys) => {
    const data = await rpc('getLedgerEntries', { keys });
    return new Map(
      (data.entries || []).map((item) => [item.key, xdr.LedgerEntryData.fromXdr(item.xdr, 'base64')]),
    );
  };
  const verifyContract = check('contract', async () => {
    const key = contract.getFootprint().toXdr('base64');
    const entry = (await readEntries([key])).get(key);
    if (!entry) partial('Contract instance is absent or archived. Testnet may have reset.');
    const code = entry.value.val.value.executable;
    requireMatch(
      code.type === 'contractExecutableWasm' && code.wasmHash.toString() === e.wasmHash.toLowerCase(),
      'Deployed Wasm differs from the recorded digest.',
    );
    return 'Contract instance and Wasm digest match.';
  });
  const final = e.stage === 'complete';
  const settlement = check('settlement', async () => {
    if (!final) partial('Settlement has not finished.');
    const [state, orders] = await Promise.all([view('summary'), view('orders')]);
    requireMatch(
      state.admin === e.accounts.admin &&
        state.broker === e.accounts.broker &&
        state.token === e.assets.THKD.contract &&
        state.case_id === e.caseId,
      'Case ID, signer accounts or settlement asset differ from this receipt.',
    );
    requireMatch(
      state.stage === 5 &&
        state.price === 107_700_000n &&
        state.corrected === 108_000_000n &&
        state.liability === 2n * PAYOUT &&
        state.paid === state.liability &&
        state.reserved === 0n,
      'Live prices, settlement status or remaining liability differ.',
    );
    compareBook(e, orders);
    return 'Three orders match. Contract reports 600 THKD paid and zero outstanding.';
  });
  const balances = check('balances', async () => {
    if (!final) partial('End-of-run balances are not available yet.');
    const expected = [
      ['ada', 'THKD', 108000n],
      ['bo', 'THKD', 300n],
      ['chi', 'THKD', 0n],
      ['ada', 'FUND', 0n],
      ['broker', 'FUND', 10000n],
    ];
    const keys = expected.map(([name, code]) =>
      xdr.LedgerKey.trustline(
        new xdr.LedgerKeyTrustLine({
          accountId: Keypair.fromPublicKey(e.accounts[name]).xdrPublicKey(),
          asset: new Asset(code, e.accounts.issuer).toTrustLineXdrObject(),
        }),
      ).toXdr('base64'),
    );
    const entries = await readEntries(keys);
    for (const [i, key] of keys.entries()) {
      const line = entries.get(key);
      const [role, code, units] = expected[i];
      if (!line) partial('Missing current trustline for ' + role + ' in ' + code + '.');
      requireMatch(
        line.value.balance === units * SCALE,
        'Current ' + code + ' balance differs for ' + role + '. A later transfer could change this.',
      );
    }
    return 'All five live trustlines match the expected final balances.';
  });

  // Fetch real receipts once and reuse them for event checks. Older records can
  // leave the node’s retention window even while the instance remains live.
  const receipts = new Map();
  const transactions = check('transactions', async () => {
    let matched = 0,
      agedOut = 0,
      unavailableCount = 0,
      conflict;
    const queue = [...e.transactions];
    async function worker() {
      while (queue.length) {
        const tx = queue.shift();
        let raw;
        try {
          raw = await receipt(tx);
        } catch {
          unavailableCount++;
          continue;
        }
        if (raw.status === 'NOT_FOUND') {
          agedOut++;
          continue;
        }
        if (raw.status !== 'SUCCESS' || raw.ledger !== tx.ledger || raw.txHash !== tx.hash) {
          conflict = 'A receipt has a different status, ledger or hash.';
          continue;
        }
        matched++;
        receipts.set(tx.id, raw);
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker));
    if (conflict) requireMatch(false, conflict);
    for (const tx of e.transactions) {
      if (receipts.has(tx.id)) verifyAction(sdk, receipts.get(tx.id), tx, e);
    }
    const archived = [...receipts.values()].filter((t) => t.archived).length;
    const detail =
      matched +
      ' of ' +
      e.transactions.length +
      ' successful hashes and ledger numbers confirmed.' +
      (archived ? ' Testnet Horizon supplied ' + archived + ' archived receipts.' : '');
    if (unavailableCount === e.transactions.length)
      unavailable('Testnet transaction history is unavailable.');
    if (agedOut || unavailableCount)
      partial(
        detail + (agedOut ? ' Some receipts are outside available history.' : ' Some lookups failed.'),
      );
    return detail;
  });
  await transactions;
  await check('payments', async () => {
    if (!final) partial('Both payout receipts are required.');
    for (const name of ['ada', 'bo']) {
      const id = 'pay-' + name;
      requireMatch(
        e.transactions.some((t) => t.id === id),
        'The receipt is missing the payment for ' + name + '.',
      );
      const tx = receipts.get(id);
      if (!tx) partial('Could not retrieve both original payouts from Testnet history.');
      verifyPayment(sdk, tx, e, name);
    }
    const source =
      receipts.get('pay-ada').archived || receipts.get('pay-bo').archived
        ? 'Testnet transaction records'
        : 'Two THKD transfer events';
    return source + ' confirm 300 THKD each from the contract to Ada and Bo.';
  });
  await Promise.all([verifyContract, balances, settlement]);
  return finish();
}

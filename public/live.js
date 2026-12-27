// Read-only browser verifier for the ExitParity Testnet demonstration.
// The RPC host, share count, two prices and payout routes are independent of the receipt.
const RPC = 'https://soroban-testnet.stellar.org';
const HORIZON = 'https://horizon-testnet.stellar.org/transactions/';
const SCALE = 10_000_000n;
// Gold values are independent of the runner. The book uses 5 decimal places
// for shares, and THKD uses 7. Ada redeems 10,000.125 shares at 10.77.
const CASE = 'EP/FUND/A-HKD/2016-02-23/R1';
const QUANTITIES = [1_000_012_500n, 1_000_000_000n, 1_000_000_000n];
const PAYOUT = { ada: 3_000_037_500n, bo: 300n * SCALE };
const LIABILITY = PAYOUT.ada + PAYOUT.bo;
const HASH = /^[0-9a-f]{64}$/i;
const requiredReceipts = [
  'accounts',
  'issue',
  'redeem',
  'token',
  'shares',
  'wasm',
  'deploy',
  'attest_book',
  'propose',
  'accept',
  'attest_price',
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
  payments: 'Funding and seller payments',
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
  for (const key of ['issuer', 'admin', 'broker', 'reviewer', 'sponsor', 'ada', 'bo', 'chi']) {
    if (!StrKey.isValidEd25519PublicKey(a[key] ?? '')) return 'Missing account for ' + key + '.';
  }
  if (new Set([a.ada, a.bo, a.chi]).size !== 3 || new Set([a.admin, a.broker, a.reviewer]).size !== 3)
    return 'Expected three different customers and three distinct signers.';
  for (const code of ['THKD', 'FUND']) {
    const asset = assets?.[code];
    if (
      asset?.issuer !== a.issuer ||
      new Asset(code, a.issuer).contractId(Networks.TESTNET) !== asset.contract
    )
      return code + ' does not match the Testnet issuer.';
  }
  if (e.caseId !== CASE) return 'Unexpected class, currency, valuation date or revision.';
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
    const stored = orders[id - 1];
    const saved = e.orders[id - 1];
    requireMatch(
      stored &&
        saved &&
        stored.recipient === account &&
        saved.address === account &&
        saved.id === id &&
        saved.name === name &&
        stored.sell === sell &&
        stored.brokered === brokered &&
        stored.id === saved.id &&
        stored.units === QUANTITIES[id - 1] &&
        saved.units === (id === 1 ? 10_000.125 : 10_000) &&
        saved.side === (sell ? 'sell' : 'buy') &&
        saved.route === (brokered ? 'broker' : 'direct'),
      'A customer, order, amount or side differs from the original book.',
    );
  }
}

// Consistency of recorded examples is distinct from network inclusion. Each failed
// simulation is an unsigned request. The node does not retain proof of its outcome.
export function checkReplay(e, sdk) {
  const { TransactionBuilder, Networks, Address, scValToNative } = sdk;
  const a = e.accounts;
  requireMatch(e.schema === 2 && e.rpc === RPC, 'Unexpected evidence format or network endpoint.');
  requireMatch(e.caseId === CASE, 'Unexpected source key for corrected NAV.');
  requireMatch(
    new Set([a.issuer, a.admin, a.broker, a.reviewer, a.sponsor, a.ada, a.bo, a.chi]).size === 8,
    'The demonstration requires eight distinct Testnet identities.',
  );
  const tx = e.transactions;
  requireMatch(
    tx.length === requiredReceipts.length &&
      tx.every(
        (t, i) =>
          t.id === requiredReceipts[i] &&
          Number.isSafeInteger(t.ledger) &&
          t.ledger > 0 &&
          (!i || tx[i - 1].ledger <= t.ledger),
      ),
    'Unexpected receipt order, count or ledger.',
  );
  const stages = ['issue', 'setup', 'close', 'correct', 'fund', 'ada', 'block', 'retry', 'complete'];
  const anchors = [1, 6, 9, 11, 12, 13, 13, 15, 15];
  requireMatch(e.snapshots?.length === stages.length, 'Expected nine recorded stages.');
  for (const [i, s] of e.snapshots.entries()) {
    const paid = i < 5 ? 0 : i < 7 ? 300.00375 : 600.00375;
    const unpaid = i < 5 ? 600.00375 : i < 7 ? 300 : 0;
    const expected = {
      stage: stages[i],
      contractStage: [null, 0, 2, 3, 4, 4, 4, 5, 5][i],
      paid,
      owed: i < 3 ? 0 : unpaid,
      reserve: i < 4 ? 0 : unpaid,
      adaTHKD: i === 0 ? 0 : i < 5 ? 107701.34625 : 108001.35,
      boTHKD: i < 7 ? 0 : 300,
      chiTHKD: 0,
      sponsorTHKD: i === 0 ? 108301.35 : i < 4 ? 600.00375 : 0,
      boTrustline: i >= 7,
      adaFUND: i === 0 ? 10000.125 : 0,
      brokerFUND: 10000,
    };
    requireMatch(
      Number.isSafeInteger(s.ledger) &&
        s.ledger >= tx[anchors[i]].ledger &&
        (!i || s.ledger >= e.snapshots[i - 1].ledger) &&
        (!tx[anchors[i] + 1] || s.ledger <= tx[anchors[i] + 1].ledger) &&
        Object.entries(expected).every(([key, value]) => s[key] === value),
      'Recorded amounts, status or ledger differ at ' + stages[i] + '.',
    );
  }
  // Match the executable intent, including swap and omission which both return #6.
  const attempts = [
    ['shared_omission', a.broker, 'propose', 6, 7],
    ['wrong-signer', a.admin, 'propose', 'Error(Auth, InvalidAction)', 7],
    ['swap', a.admin, 'verify', 6, 8],
    ['omission', a.admin, 'verify', 6, 8],
    ['wrong-price', a.admin, 'correct', 7, 10],
    ['wrong_date', a.admin, 'correct', 13, 10],
    ['wrong_price', a.admin, 'correct', 13, 10],
    ['underfund', a.sponsor, 'fund', 8, 11],
    ['buyer', a.sponsor, 'pay', 10, 12],
    ['blocked', a.sponsor, 'pay', 13, 13],
    ['duplicate', a.admin, 'pay', 11, 15],
  ];
  requireMatch(e.checks?.length === attempts.length, 'Missing or extra simulation examples.');
  for (const [index, [id, source, method, code, after]] of attempts.entries()) {
    const c = e.checks[index];
    const message = 'Recorded simulation does not describe ' + id + '.';
    const expected = typeof code === 'number' ? 'Error(Contract, #' + code + ')' : code;
    requireMatch(
      c.id === id &&
        c.kind === 'simulation' &&
        c.error === expected &&
        c.detail?.includes(expected) &&
        c.mode === (id === 'wrong-signer' ? 'enforce' : 'record') &&
        Number.isSafeInteger(c.ledger) &&
        c.ledger >= tx[after].ledger &&
        (!tx[after + 1] || c.ledger <= tx[after + 1].ledger),
      message,
    );
    const env = TransactionBuilder.fromXDR(c.transaction, Networks.TESTNET);
    const op = env.operations[0];
    const fn = op?.func?.value;
    requireMatch(
      env.operations.length === 1 &&
        !env.signatures.length &&
        env.source === source &&
        !op.source &&
        fn?.functionName?.toString() === method &&
        Address.fromScAddress(fn.contractAddress).toString() === e.contract,
      message,
    );
    const args = fn.args.map((x) => scValToNative(x));
    if (method === 'propose' || method === 'verify') {
      const rows = args[1];
      const count = id === 'omission' || id === 'shared_omission' ? 1 : 3;
      requireMatch(args.length === 2 && args[0] === 107700000n && rows?.length === count, message);
      const people = [a.ada, a.bo, a.chi];
      for (let j = 0; j < count; j++) {
        const row = rows[j];
        requireMatch(
          row.id === j + 1 &&
            row.recipient === people[j] &&
            row.units === QUANTITIES[j] &&
            row.brokered === j > 0 &&
            row.sell === (id === 'swap' ? j !== 1 : j !== 2),
          message,
        );
      }
      if (id === 'wrong-signer') {
        const auth = op.auth?.[0];
        requireMatch(
          op.auth?.length === 1 &&
            auth.credentials.type === 'sorobanCredentialsSourceAccount' &&
            auth.rootInvocation.function.value.toXdr('base64') === fn.toXdr('base64'),
          message,
        );
      }
    } else {
      const want = {
        'wrong-price': [CASE, 107_600_000n],
        wrong_date: [CASE.replace('02-23', '02-24'), 108_000_000n],
        wrong_price: [CASE, 108_100_000n],
        underfund: [a.sponsor, 599n * SCALE],
        buyer: [3],
        blocked: [2],
        duplicate: [2],
      }[id];
      requireMatch(args.length === want.length && args.every((v, i) => v === want[i]), message);
    }
  }
}

// Recompute transaction hashes from the retrieved envelopes, including all
// setup operations. A valid unrelated transaction is not evidence for this case.
function verifyAction(sdk, receipt, record, e) {
  const { TransactionBuilder, Networks, Address, StrKey, hash, xdr, scValToNative } = sdk;
  const { admin, broker, reviewer, sponsor, ada, bo, issuer } = e.accounts;
  const method = record.id;
  const role = {
    attest_book: reviewer,
    propose: broker,
    accept: admin,
    attest_price: reviewer,
    correct: admin,
    restore: bo,
  };
  const mismatch = 'Signed transaction differs for ' + method + '.';
  if (!receipt.envelopeXdr) partial('The original signed transaction is unavailable.');
  const tx = TransactionBuilder.fromXDR(receipt.envelopeXdr, Networks.TESTNET);
  const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  requireMatch(
    tx.signatures.length > 0 &&
      hex(tx.hash()) === record.hash &&
      tx.source === (role[method] ?? sponsor) &&
      Number(receipt.createdAt) * 1000 === Date.parse(record.at),
    mismatch,
  );
  const ops = tx.operations;
  const firstOp = ops[0];
  const matchesAsset = (asset, code) => asset?.code === code && asset.issuer === issuer;
  if (method === 'accounts') {
    const members = [issuer, admin, broker, reviewer, ada, bo, e.accounts.chi];
    requireMatch(
      ops.length === members.length &&
        members.every((key) => ops.some((op) => op.type === 'createAccount' && op.destination === key)),
      mismatch,
    );
    return;
  }
  if (method === 'issue') {
    const lines = [
      [ada, 'FUND'],
      [broker, 'FUND'],
      [ada, 'THKD'],
      [e.accounts.chi, 'THKD'],
      [sponsor, 'THKD'],
    ];
    const payments = [
      [ada, 'FUND', 10000.125],
      [broker, 'FUND', 10000],
      [sponsor, 'THKD', 108301.35],
    ];
    requireMatch(
      ops.length === 8 &&
        lines.every(
          ([key, code], i) =>
            ops[i].type === 'changeTrust' && ops[i].source === key && matchesAsset(ops[i].line, code),
        ) &&
        payments.every(([key, code, amount], i) => {
          const op = ops[i + 5];
          return (
            op.type === 'payment' &&
            op.source === issuer &&
            op.destination === key &&
            matchesAsset(op.asset, code) &&
            Number(op.amount) === amount
          );
        }),
      mismatch,
    );
    return;
  }
  if (method === 'restore') {
    requireMatch(
      ops.length === 1 &&
        firstOp.type === 'changeTrust' &&
        (firstOp.source ?? tx.source) === bo &&
        matchesAsset(firstOp.line, 'THKD') &&
        Number(firstOp.limit) > 0,
      mismatch,
    );
    return;
  }
  if (method === 'wasm') {
    requireMatch(
      ops.length === 1 &&
        firstOp.func?.type === 'hostFunctionTypeUploadContractWasm' &&
        hex(hash(firstOp.func.value)) === e.wasmHash,
      mismatch,
    );
    return;
  }
  if (['shares', 'token', 'deploy'].includes(method)) {
    const body = firstOp?.func?.value;
    requireMatch(ops.length === 1 && body?.contractIdPreimage, mismatch);
    const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
      new xdr.HashIdPreimageContractId({
        networkId: hash(new TextEncoder().encode(Networks.TESTNET)),
        contractIdPreimage: body.contractIdPreimage,
      }),
    );
    const expected =
      method === 'deploy' ? e.contract : e.assets[method === 'shares' ? 'FUND' : 'THKD'].contract;
    requireMatch(
      StrKey.encodeContract(hash(preimage.toXdr())) === expected && record.created === expected,
      mismatch,
    );
    if (method === 'deploy') {
      const args = body.constructorArgs.map((x) => scValToNative(x));
      requireMatch(
        hex(body.executable.wasmHash.value) === e.wasmHash &&
          args.length === 5 &&
          args[0] === admin &&
          args[1] === broker &&
          args[2] === e.assets.THKD.contract &&
          args[3] === e.caseId &&
          args[4] === reviewer,
        mismatch,
      );
    }
    return;
  }
  if (method === 'pay-ada' || method === 'pay-bo') {
    const fn = firstOp?.func?.value;
    requireMatch(
      ops.length === 1 &&
        fn?.functionName?.toString() === 'pay' &&
        Address.fromScAddress(fn.contractAddress).toString() === e.contract &&
        fn.args.length === 1 &&
        scValToNative(fn.args[0]) === (method === 'pay-ada' ? 1 : 2),
      mismatch,
    );
    return;
  }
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
        Number(burn.amount) === 10_000.125 &&
        cash.type === 'payment' &&
        cash.asset.getCode() === 'THKD' &&
        cash.asset.getIssuer() === issuer &&
        (cash.source || tx.source) === sponsor &&
        cash.destination === ada &&
        Number(cash.amount) === 107_701.34625,
      'Direct redemption or the original cash payment differs.',
    );
    return;
  }
  const fn = tx.operations[0]?.func?.value;
  requireMatch(
    tx.operations.length === 1 &&
      tx.source === (role[method] ?? sponsor) &&
      fn?.functionName?.toString() === method &&
      Address.fromScAddress(fn.contractAddress).toString() === e.contract,
    'Contract, source or method differs for ' + method + '.',
  );
  requireMatch(fn.args.length === 2, mismatch);
  const [first, second] = fn.args.map((arg) => scValToNative(arg));
  if (method === 'fund')
    requireMatch(first === sponsor && second === LIABILITY, 'Unexpected reserve funding.');
  else if (method === 'correct' || method === 'attest_price')
    requireMatch(first === CASE && second === 108_000_000n, 'Unexpected correction price or source.');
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

function verifyTransfer(sdk, tx, e, id, from, to, amount) {
  if (tx.archived) {
    const op = tx.operations?.[0];
    if (!op?.asset_balance_changes) partial('The archive has no asset changes for ' + id + '.');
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
        change.from === from &&
        change.to === to &&
        change.amount === amount / SCALE + '.' + String(amount % SCALE).padStart(7, '0'),
      'Archived THKD transfer differs for ' + id + '.',
    );
    return;
  }
  const { scValToNative, StrKey } = sdk;
  const events = transferEvents(sdk, tx);
  if (!events.length) partial('Testnet has no transfer events available for ' + id + '.');
  const transfers = events.filter(
    (event) =>
      event.type.name === 'contract' &&
      event.contractId &&
      StrKey.encodeContract(event.contractId.toBytes()) === e.assets.THKD.contract &&
      scValToNative(event.body.value.topics[0]) === 'transfer',
  );
  requireMatch(transfers.length === 1, 'Expected exactly one THKD transfer for ' + id + '.');
  const { topics, data } = transfers[0].body.value;
  requireMatch(
    scValToNative(topics[1]) === from &&
      scValToNative(topics[2]) === to &&
      scValToNative(data) === amount,
    'THKD source, destination or amount differs for ' + id + '.',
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
    if (!invalid && e.stage === 'complete') checkReplay(e, sdk);
  } catch (err) {
    invalid = err instanceof VerificationError ? err.message : 'Invalid receipt format.';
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
      createdAt: Date.parse(older.created_at) / 1000,
    };
    if (tx.id === 'fund' || tx.id === 'pay-ada' || tx.id === 'pay-bo')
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
  async function view(target, method, ...args) {
    const tx = new TransactionBuilder(new Account(e.accounts.admin, '0'), {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(target.call(method, ...args))
      .setTimeout(30)
      .build();
    const sim = await rpc('simulateTransaction', { transaction: tx.toXDR() });
    if (sim.error || !sim.results?.[0]?.xdr)
      partial('Contract view is unavailable for ' + method + '.');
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
    const expected = [
      ['ada', PAYOUT.ada],
      ['bo', PAYOUT.bo],
      ['chi', 0n],
    ];
    const [state, orders, executions, ...claims] = await Promise.all([
      view(contract, 'summary'),
      view(contract, 'orders'),
      view(contract, 'executions'),
      ...expected.map((_, i) => view(contract, 'claim', sdk.nativeToScVal(i + 1, { type: 'u32' }))),
    ]);
    requireMatch(
      state.admin === e.accounts.admin &&
        state.broker === e.accounts.broker &&
        state.reviewer === e.accounts.reviewer &&
        state.token === e.assets.THKD.contract &&
        state.case_id === e.caseId,
      'Case ID, signer accounts or settlement asset differ from this receipt.',
    );
    requireMatch(
      state.stage === 5 &&
        state.price === 107_700_000n &&
        state.corrected === 108_000_000n &&
        state.attested_price === state.corrected &&
        state.liability === LIABILITY &&
        state.paid === state.liability &&
        state.reserved === 0n,
      'Live prices, settlement status or remaining liability differ.',
    );
    compareBook(e, orders);
    compareBook(e, executions);
    for (const [i, [name, amount]] of expected.entries()) {
      const claim = claims[i];
      requireMatch(
        claim?.recipient === e.accounts[name] &&
          claim.amount === amount &&
          claim.paid === (amount > 0n),
        'Claim recipient, amount or paid status differs for ' + name + '.',
      );
    }
    return 'Orders and reviewed price match. Ada and Bo are paid, Chi has no entitlement. Zero outstanding.';
  });
  const balances = check('balances', async () => {
    if (!final) partial('End-of-run balances are not available yet.');
    const expected = [
      ['ada', 'THKD', 1_080_013_500_000n],
      ['bo', 'THKD', PAYOUT.bo],
      ['chi', 'THKD', 0n],
      ['ada', 'FUND', 0n],
      ['broker', 'FUND', 10000n * SCALE],
      ['sponsor', 'THKD', 0n],
    ];
    const keys = expected.map(([name, code]) =>
      xdr.LedgerKey.trustline(
        new xdr.LedgerKeyTrustLine({
          accountId: Keypair.fromPublicKey(e.accounts[name]).xdrPublicKey(),
          asset: new Asset(code, e.accounts.issuer).toTrustLineXdrObject(),
        }),
      ).toXdr('base64'),
    );
    const [entries, vault] = await Promise.all([
      readEntries(keys),
      view(new Contract(e.assets.THKD.contract), 'balance', new sdk.Address(e.contract).toScVal()),
    ]);
    requireMatch(vault === 0n, 'The THKD vault has a nonzero balance. A later transfer could change this.');
    for (const [i, key] of keys.entries()) {
      const line = entries.get(key);
      const [role, code, units] = expected[i];
      if (!line) partial('Missing current trustline for ' + role + ' in ' + code + '.');
      requireMatch(
        line.value.balance === units,
        'Current ' + code + ' balance differs for ' + role + '. A later transfer could change this.',
      );
    }
    return 'All six trustlines match. The THKD contract confirms the vault balance is zero.';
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
    return (
      detail +
      (final
        ? ' Replay amounts and simulated requests match the case. Historical refusals are recorded, not confirmed transactions.'
        : '')
    );
  });
  await transactions;
  await check('payments', async () => {
    if (!final) partial('Funding and both payout receipts are required.');
    const transfers = [
      ['fund', e.accounts.sponsor, e.contract, LIABILITY],
      ['pay-ada', e.contract, e.accounts.ada, PAYOUT.ada],
      ['pay-bo', e.contract, e.accounts.bo, PAYOUT.bo],
    ];
    // An unavailable earlier event must not hide a conflicting later transfer.
    const missing = [];
    for (const [id, from, to, amount] of transfers) {
      const tx = receipts.get(id);
      if (!tx) {
        missing.push(id);
        continue;
      }
      try {
        verifyTransfer(sdk, tx, e, id, from, to, amount);
      } catch (error) {
        if (error.status !== 'partial') throw error;
        missing.push(id);
      }
    }
    if (missing.length) partial('Missing Testnet transfer evidence for ' + missing.join(', ') + '.');
    const source = transfers.some(([id]) => receipts.get(id).archived)
      ? 'Testnet transaction records'
      : 'Three THKD transfer events';
    return source + ' confirm 600.00375 funded, 300.00375 to Ada and 300 to Bo.';
  });
  await Promise.all([verifyContract, balances, settlement]);
  return finish();
}

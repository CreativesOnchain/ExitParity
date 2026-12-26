// Browser equivalent of scripts/testnet.mjs. The public evidence has the same shape.
// All eight signing identities and any unconfirmed envelope stay in this run's closure.
// No wallet connection, user credentials, local persistence, or privileged backend.
const RPC = 'https://soroban-testnet.stellar.org';
const FRIEND = 'https://friendbot.stellar.org';
const EXPECTED_WASM = 'c0bccf89a27649c41f774764b3cae76964d542ff055070398e65188344098f8b';
const hex = (bytes) => Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const assert = {
  ok(value, message = 'The Testnet receipt failed a consistency check.') {
    if (!value) throw new Error(message);
  },
  equal(actual, expected, message) {
    if (actual !== expected)
      throw new Error(
        message ?? 'Unexpected Testnet value. Expected ' + expected + ', observed ' + actual + '.',
      );
  },
};

export function createRun() {
  if (!globalThis.StellarSdk || !globalThis.crypto?.subtle) {
    throw new Error('Open the HTTPS site in a modern browser with the Stellar SDK enabled.');
  }
  const {
    Account,
    Address,
    Asset,
    Contract,
    Keypair,
    Networks,
    TransactionBuilder,
    nativeToScVal,
    scValToNative,
    xdr,
    Operation: Op,
    rpc,
  } = globalThis.StellarSdk;
  const NETWORK = Networks.TESTNET;
  const CASE = 'EP/FUND/A-HKD/2016-02-23/R1';
  const SCALE = 10_000_000n;
  const ORIGINAL = 107_700_000n;
  const CORRECTED = 108_000_000n;
  const STAGES = [
    'issue',
    'setup',
    'close',
    'correct',
    'fund',
    'ada',
    'block',
    'retry',
    'complete',
  ];
  const quantity = (amount) => Number(amount) / Number(SCALE);
  const money = (amount) => nativeToScVal(BigInt(amount), { type: 'i128' });
  const ident = (id) => nativeToScVal(id, { type: 'u32' });
  const address = (a) => new Address(a).toScVal();
  const call = (contract, fn, ...args) => new Contract(contract).call(fn, ...args);
  const asset = (accounts, code) => new Asset(code, accounts.issuer);
  const shares = (accounts, code) => asset(accounts, code).contractId(NETWORK);

  function ordersFor(accounts) {
    return ['ada', 'bo', 'chi'].map((who, i) => ({
      id: i + 1,
      name: ['Ada', 'Bo', 'Chi'][i],
      address: accounts[who],
      route: i ? 'broker' : 'direct',
      side: i === 2 ? 'buy' : 'sell',
      units: i === 0 ? 10_000.125 : 10_000,
    }));
  }

  function shareAtoms(units) {
    const value = String(units);
    if (!/^[0-9]+(?:\.[0-9]{1,5})?$/.test(value)) throw new Error('Invalid share precision');
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole) * 100000n + BigInt(fraction.padEnd(5, '0'));
  }

  function orderVector(orders) {
    return xdr.ScVal.scvVec(
      orders.map((o) =>
        nativeToScVal(
          {
            brokered: o.route === 'broker',
            id: o.id,
            recipient: o.address,
            sell: o.side === 'sell',
            units: shareAtoms(o.units),
          },
          {
            type: {
              brokered: ['symbol', 'bool'],
              id: ['symbol', 'u32'],
              recipient: ['symbol', 'address'],
              sell: ['symbol', 'bool'],
              units: ['symbol', 'i128'],
            },
          },
        ),
      ),
    );
  }

  async function jsonRequest(url, options, broadcast) {
    for (let n = 1; ; n++) {
      try {
        const response = await fetch(url, {
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          ...options,
          signal: AbortSignal.timeout(broadcast ? 12_000 : 25_000),
        });
        const text = await response.text();
        if (!response.ok) {
          const error = new Error('HTTP ' + response.status + ' from ' + new URL(url).host);
          error.permanent =
            response.status < 500 && response.status !== 429 && response.status !== 408;
          throw error;
        }
        return JSON.parse(text);
      } catch (error) {
        // After a lost acknowledgement, look up the signed hash before
        // attempting the same envelope again. Only reads can retry blindly.
        if (broadcast && !error.permanent) return null;
        if (error.permanent || n === 4) throw error;
        await sleep(800 * 2 ** n);
      }
    }
  }

  async function rpcCall(method, params) {
    const broadcast = method === 'sendTransaction';
    const data = await jsonRequest(
      RPC,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      },
      broadcast,
    );
    if (broadcast && data === null) return null;
    if (data.error) throw new Error(method + ' ' + JSON.stringify(data.error).slice(0, 800));
    return data.result;
  }

  async function requireTestnet() {
    const info = await rpcCall('getNetwork');
    assert.equal(info.passphrase, NETWORK, 'ExitParity runner supports Stellar Testnet only');
  }

  const accountId = (key) => Keypair.fromPublicKey(key).xdrPublicKey();
  async function accountFor(key) {
    const k = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: accountId(key) }));
    const r = await rpcCall('getLedgerEntries', { keys: [k.toXdr('base64')] });
    if (!r.entries?.length) return null;
    const entry = xdr.LedgerEntryData.fromXdr(r.entries[0].xdr, 'base64');
    return new Account(key, entry.value.seqNum.toString());
  }

  async function buildTx(signer, ops) {
    const acct = await accountFor(signer);
    if (!acct) throw new Error('Missing Testnet account ' + signer);
    const b = new TransactionBuilder(acct, { fee: '10000', networkPassphrase: NETWORK });
    for (const op of ops) b.addOperation(op);
    return b.setTimeout(180).build();
  }

  async function simulate(tx, mode = 'record') {
    return rpcCall('simulateTransaction', { transaction: tx.toXDR(), authMode: mode });
  }
  function resultOf(simulation) {
    if (simulation.error) throw new Error(simulation.error);
    return scValToNative(xdr.ScVal.fromXdr(simulation.results[0].xdr, 'base64'));
  }

  async function read(e, method, ...args) {
    const tx = await buildTx(e.accounts.sponsor, [call(e.contract, method, ...args)]);
    return resultOf(await simulate(tx));
  }

  async function balances(accounts) {
    const entries = {
      adaTHKD: ['ada', 'THKD'],
      boTHKD: ['bo', 'THKD'],
      chiTHKD: ['chi', 'THKD'],
      sponsorTHKD: ['sponsor', 'THKD'],
      adaFUND: ['ada', 'FUND'],
      brokerFUND: ['broker', 'FUND'],
    };
    const names = new Map();
    for (const [name, [who, code]] of Object.entries(entries)) {
      const k = xdr.LedgerKey.trustline(
        new xdr.LedgerKeyTrustLine({
          accountId: accountId(accounts[who]),
          asset: asset(accounts, code).toTrustLineXDRObject(),
        }),
      );
      names.set(k.toXdr('base64'), name);
    }
    const r = await rpcCall('getLedgerEntries', { keys: [...names.keys()] });
    const b = Object.fromEntries(Object.keys(entries).map((name) => [name, 0]));
    b.ledger = r.latestLedger;
    b.boTrustline = false;
    for (const entry of r.entries || []) {
      const name = names.get(entry.key);
      if (name === 'boTHKD') b.boTrustline = true;
      const line = xdr.LedgerEntryData.fromXdr(entry.xdr, 'base64');
      b[name] = quantity(line.value.balance);
    }
    assert.ok(r.entries?.length === (b.boTrustline ? 6 : 5), 'Unexpected trustline count');
    return b;
  }

  const roles = ['issuer', 'admin', 'broker', 'reviewer', 'sponsor', 'ada', 'bo', 'chi'];
  const sign = Object.fromEntries(roles.map((role) => [role, Keypair.random()]));
  const a = Object.fromEntries(roles.map((role) => [role, sign[role].publicKey()]));
  const state = {
    salt: crypto.getRandomValues(new Uint8Array(32)),
    pending: null,
    busy: false,
    faucetRequested: false,
  };
  const e = {
    schema: 2,
    network: 'testnet',
    rpc: RPC,
    caseId: CASE,
    generatedAt: new Date().toISOString(),
    stage: 'start',
    contract: null,
    wasmHash: null,
    accounts: a,
    assets: Object.fromEntries(
      ['THKD', 'FUND'].map((code) => [code, { issuer: a.issuer, contract: shares(a, code) }]),
    ),
    price: 10.77,
    correctedPrice: 10.8,
    orders: ordersFor(a),
    transactions: [],
    checks: [],
    snapshots: [],
  };
  const completed = (id) => e.transactions.find((t) => t.id === id);
  const getEvidence = () => structuredClone(e);
  let notify = () => {};
  function checkpoint(note) {
    e.generatedAt = new Date().toISOString();
    notify(getEvidence(), note);
  }

  let wasm, wasmDigest;
  async function loadWasm() {
    if (wasm) return;
    const response = await fetch(new URL('./exit_parity.wasm', import.meta.url), {
      signal: AbortSignal.timeout(20000),
      cache: 'no-store',
      credentials: 'omit',
    });
    assert.ok(response.ok, 'Cannot load the ExitParity contract. Refresh the page and try again.');
    const bytes = new Uint8Array(await response.arrayBuffer());
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    assert.equal(
      hex(digest),
      EXPECTED_WASM,
      'The WASM does not match the reviewed artifact. Reload the page.',
    );
    wasm = bytes;
    wasmDigest = digest;
    e.wasmHash = EXPECTED_WASM;
  }

  async function bootstrap() {
    if (completed('accounts') || (await accountFor(a.sponsor))) return;
    if (!state.faucetRequested) {
      checkpoint('Waiting for a new test account from Stellar Friendbot');
      state.faucetRequested = true;
      // A simple credential-free request works even where Friendbot doesn't expose
      // its response to JavaScript. Confirm funding by reading the account on RPC.
      // Send this request only once. A paused run can keep checking the same account.
      try {
        await fetch(FRIEND + '?addr=' + encodeURIComponent(a.sponsor), {
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
          mode: 'no-cors',
          signal: AbortSignal.timeout(25000),
        });
      } catch {
        // An aborted response may still have created the account.
      }
    }
    for (let tries = 0; tries < 15; tries++) {
      if (await accountFor(a.sponsor)) return;
      await sleep(1100);
    }
    throw new Error(
      'Friendbot funding is not visible yet. Resume to check again. If the faucet is rate limited, wait before starting a fresh run.',
    );
  }

  async function settlePending() {
    const p = state.pending;
    if (!p) return;
    const tx = TransactionBuilder.fromXDR(p.xdr, NETWORK);
    p.hash = hex(tx.hash());
    let result = await rpcCall('getTransaction', { hash: p.hash });
    for (let n = 0; result.status === 'NOT_FOUND' && n < 50; n++) {
      if (n === 0 || n % 6 === 0) {
        const submitted = await rpcCall('sendTransaction', { transaction: p.xdr });
        if (!submitted) {
          checkpoint('No acknowledgement. Checking the transaction on Stellar before retrying.');
          result = await rpcCall('getTransaction', { hash: p.hash });
          if (result.status !== 'NOT_FOUND') break;
          await sleep(1500);
          continue;
        }
        assert.equal(submitted.hash, p.hash);
        if (submitted.status === 'ERROR') {
          result = await rpcCall('getTransaction', { hash: p.hash });
          if (result.status === 'NOT_FOUND') {
            const error = xdr.TransactionResult.fromXdr(submitted.errorResultXdr, 'base64').result
              .type;
            if (error === 'txTooLate') {
              const account = await accountFor(tx.source);
              if (account && BigInt(account.sequenceNumber()) + 1n === BigInt(tx.sequence)) {
                delete state.pending;
                checkpoint('Expired unconsumed envelope discarded. Resume in this tab.');
              }
            }
            throw new Error(p.id + ' rejected ' + error);
          }
        }
      }
      if (!result || result.status === 'NOT_FOUND') {
        await sleep(n < 2 ? 1250 : 2100);
        result = await rpcCall('getTransaction', { hash: p.hash });
      }
      if (result.status !== 'NOT_FOUND') break;
    }
    if (result?.status === 'FAILED') {
      delete state.pending;
      checkpoint('Failed operation ' + p.id + ' ' + p.hash);
      throw new Error(p.id + ' failed on Testnet.');
    }
    assert.equal(result?.status, 'SUCCESS', p.id + ' pending. Resume in this tab.');
    let created;
    if (p.id === 'deploy' || p.id === 'token' || p.id === 'shares') {
      const meta = xdr.TransactionMeta.fromXdr(result.resultMetaXdr, 'base64');
      created = scValToNative(meta.value.sorobanMeta.returnValue);
      if (p.id === 'deploy') e.contract = created;
      else assert.equal(created, e.assets[p.id === 'token' ? 'THKD' : 'FUND'].contract);
    }
    e.transactions.push({
      id: p.id,
      title: p.title,
      hash: p.hash,
      ledger: Number(result.ledger),
      at: new Date(Number(result.createdAt) * 1000).toISOString(),
      ...(created ? { created } : {}),
    });
    delete state.pending;
    checkpoint('Confirmed ' + p.id + ' at ledger ' + result.ledger + ' ' + p.hash);
  }

  async function commit(id, title, role, ops, cosign = []) {
    if (completed(id)) return;
    const classic = Array.isArray(ops);
    let tx = await buildTx(a[role], classic ? ops : [ops]);
    if (!classic) {
      const result = await simulate(tx);
      if (result.error) throw new Error(id + ': ' + result.error.slice(0, 1200));
      tx = rpc.assembleTransaction(tx, rpc.parseRawSimulation(result)).build();
    }
    tx.sign(sign[role], ...cosign.map((r) => sign[r]));
    state.pending = { id, title, xdr: tx.toXDR(), hash: hex(tx.hash()) };
    checkpoint(title);
    await settlePending();
  }

  async function issue() {
    await bootstrap();
    const members = Object.keys(a).filter((r) => r !== 'sponsor');
    await commit(
      'accounts',
      'Create separate Testnet identities',
      'sponsor',
      members.map((role) =>
        Op.createAccount({
          destination: a[role],
          startingBalance: '40',
        }),
      ),
    );
    const fund = asset(a, 'FUND'),
      cash = asset(a, 'THKD');
    const line = (role, token) => Op.changeTrust({ asset: token, source: a[role] });
    const mint = (role, token, amount) =>
      Op.payment({ source: a.issuer, destination: a[role], asset: token, amount });
    await commit(
      'issue',
      'Issue two share positions and settlement funds',
      'sponsor',
      [
        line('ada', fund),
        line('broker', fund),
        line('ada', cash),
        line('chi', cash),
        line('sponsor', cash),
        mint('ada', fund, '10000.125'),
        mint('broker', fund, '10000'),
        mint('sponsor', cash, '108301.35'),
      ],
      ['ada', 'broker', 'chi', 'issuer'],
    );
  }

  async function setup() {
    await commit(
      'redeem',
      'Redeem Ada’s 10,000.125 shares for 107,701.34625 THKD',
      'sponsor',
      [
        Op.payment({
          asset: asset(a, 'FUND'),
          source: a.ada,
          destination: a.issuer,
          amount: '10000.125',
        }),
        Op.payment({ asset: asset(a, 'THKD'), destination: a.ada, amount: '107701.34625' }),
      ],
      ['ada'],
    );
    await commit(
      'token',
      'Deploy the THKD Stellar Asset Contract',
      'sponsor',
      Op.createStellarAssetContract({ asset: asset(a, 'THKD') }),
    );
    await commit(
      'shares',
      'Deploy the FUND Stellar Asset Contract',
      'sponsor',
      Op.createStellarAssetContract({ asset: asset(a, 'FUND') }),
    );
    await commit(
      'wasm',
      'Upload the ExitParity build artifact',
      'sponsor',
      Op.uploadContractWasm({ wasm }),
    );
    await commit(
      'deploy',
      'Initialize ExitParity for the affected share class',
      'sponsor',
      Op.createCustomContract({
        address: new Address(a.sponsor),
        salt: state.salt,
        wasmHash: wasmDigest,
        constructorArgs: [
          address(a.admin),
          address(a.broker),
          address(e.assets.THKD.contract),
          nativeToScVal(CASE, { type: 'string' }),
          address(a.reviewer),
        ],
      }),
    );
  }

  // Every red-path test uses a genuine Testnet RPC simulation and requires the precise
  // expected refusal. A transport fault, unrelated error or unexpected success fails the run.
  async function reject(id, title, role, op, expected, mode = 'record') {
    if (e.checks.some((c) => c.id === id)) return;
    const tx = await buildTx(a[role], [op]);
    const r = await simulate(tx, mode);
    const code = typeof expected === 'number' ? 'Error(Contract, #' + expected + ')' : expected;
    if (!r.error?.includes(code))
      throw new Error(id + ' expected ' + code + ', saw ' + (r.error?.slice(0, 1050) ?? 'success'));
    const extracted = r.error.match(/Error\([^)]+\)/)?.[0] ?? code;
    e.checks.push({
      id,
      title,
      kind: 'simulation',
      ledger: Number(r.latestLedger),
      error: extracted,
      detail: r.error.slice(0, 800),
      mode,
      transaction: tx.toXDR(),
      at: new Date().toISOString(),
    });
    checkpoint('Rejected ' + id + ' ' + extracted);
  }

  const invoke = (method, ...args) => call(e.contract, method, ...args);
  const book = (method, orders = e.orders) => invoke(method, money(ORIGINAL), orderVector(orders));
  const pay = (id) => invoke('pay', ident(id));
  const deposit = (atoms) => invoke('fund', address(a.sponsor), money(atoms));
  const change = (method, price, key = CASE) =>
    invoke(method, nativeToScVal(key, { type: 'string' }), money(price));

  async function close() {
    // In this fictional case the independent journal is fixed before any broker file arrives.
    await commit(
      'attest_book',
      'Reviewer signs the execution journal',
      'reviewer',
      book('attest_book'),
    );
    await reject(
      'shared_omission',
      'Submit a shortened book against the full execution journal',
      'broker',
      book('propose', e.orders.slice(0, 1)),
      6,
    );
    // Ask the RPC to record the proper broker source authorization. Reuse that exact
    // entry with a different source account and enforce authorization on simulation.
    if (!e.checks.some((c) => c.id === 'wrong-signer')) {
      const recorded = await simulate(await buildTx(a.broker, [book('propose')]));
      if (recorded.error) throw new Error(recorded.error);
      const auth = rpc.parseRawSimulation(recorded).result.auth;
      assert.ok(auth.length === 1, 'Expected one broker authorization');
      const spoofed = Op.invokeContractFunction({
        contract: e.contract,
        function: 'propose',
        args: [money(ORIGINAL), orderVector(e.orders)],
        auth,
      });
      await reject(
        'wrong-signer',
        'Substitute the transfer agent for the broker',
        'admin',
        spoofed,
        'Error(Auth,',
        'enforce',
      );
    }
    await commit('propose', 'Broker commits the original gross book', 'broker', book('propose'));
    const swapped = e.orders.map((r) =>
      r.route !== 'broker' ? r : { ...r, side: r.side === 'buy' ? 'sell' : 'buy' },
    );
    await reject(
      'swap',
      'Swap the broker buyer and seller without changing totals',
      'admin',
      book('verify', swapped),
      6,
    );
    await reject(
      'omission',
      'Omit both offsetting broker orders',
      'admin',
      book('verify', e.orders.slice(0, 1)),
      6,
    );
    await commit('accept', 'Transfer agent approves the identical book', 'admin', book('accept'));
    assert.equal(await read(e, 'verify', money(ORIGINAL), orderVector(e.orders)), true);
  }

  async function correct() {
    await commit(
      'attest_price',
      'Reviewer signs the class, currency, NAV date, revision and price',
      'reviewer',
      change('attest_price', CORRECTED),
    );
    await reject(
      'wrong-price',
      'Try a downward correction on the upward-only path',
      'admin',
      change('correct', ORIGINAL - 100000n),
      7,
    );
    await reject(
      'wrong_date',
      'Use the following NAV date',
      'admin',
      change('correct', CORRECTED, CASE.replace('02-23', '02-24')),
      13,
    );
    await reject(
      'wrong_price',
      'Substitute a higher price on the approved date',
      'admin',
      change('correct', CORRECTED + 100000n),
      13,
    );
    await commit(
      'correct',
      'Correct the approved price from 10.77 to 10.80',
      'admin',
      change('correct', CORRECTED),
    );
  }

  async function fund() {
    await reject(
      'underfund',
      'Offer 599 THKD against 600.00375 THKD due',
      'sponsor',
      deposit(599n * SCALE),
      8,
    );
    await commit(
      'fund',
      'Lock 600.00375 THKD for both sellers',
      'sponsor',
      deposit(6_000_037_500n),
    );
  }
  async function ada() {
    await reject('buyer', 'Request a seller payment for buyer Chi', 'sponsor', pay(3), 10);
    await commit('pay-ada', 'Deliver Ada’s 300.00375 THKD correction', 'sponsor', pay(1));
  }

  async function block() {
    await reject('blocked', 'Try paying Bo before a THKD trustline exists', 'sponsor', pay(2), 13);
    const bo = await read(e, 'claim', ident(2));
    assert.equal(bo.paid, false);
    assert.equal(bo.amount, 300n * SCALE);
  }

  async function retry() {
    await commit('restore', 'Bo authorizes his THKD trustline', 'bo', [
      Op.changeTrust({ asset: asset(a, 'THKD') }),
    ]);
    await commit('pay-bo', 'Deliver Bo’s 300 THKD correction', 'sponsor', pay(2));
  }

  async function complete() {
    await reject(
      'duplicate',
      'Submit Bo’s order once more from a different source',
      'admin',
      pay(2),
      11,
    );
    const claims = await Promise.all([1, 2, 3].map((id) => read(e, 'claim', ident(id))));
    for (const [i, row] of e.orders.entries()) {
      assert.equal(claims[i].recipient, row.address);
      assert.equal(claims[i].paid, row.side === 'sell');
      assert.equal(quantity(claims[i].amount), [300.00375, 300, 0][i]);
    }
  }

  async function snapshot(stage) {
    const b = await balances(a);
    const idx = STAGES.indexOf(stage);
    assert.equal(b.adaFUND, idx === 0 ? 10000.125 : 0);
    assert.equal(b.brokerFUND, 10000);
    assert.equal(b.adaTHKD, idx === 0 ? 0 : idx >= 5 ? 108001.35 : 107701.34625);
    assert.equal(b.boTHKD, idx >= 7 ? 300 : 0);
    assert.equal(b.boTrustline, idx >= 7);
    assert.equal(b.chiTHKD, 0);
    const s = e.contract ? await read(e, 'summary') : null;
    const reserve = quantity(s?.reserved || 0),
      paid = quantity(s?.paid || 0),
      owed = quantity((s?.liability || 0n) - (s?.paid || 0n));
    const cashAtoms = [b.sponsorTHKD, reserve, b.adaTHKD, b.boTHKD].reduce(
      (sum, amount) => sum + Math.round(amount * 1e7),
      0,
    );
    assert.equal(cashAtoms, 1_083_013_500_000);
    if (s) {
      assert.equal(s.stage, [null, 0, 2, 3, 4, 4, 4, 5, 5][idx]);
      assert.equal(s.admin, a.admin);
      assert.equal(s.reviewer, a.reviewer);
      assert.equal(s.attested_price, idx >= 3 ? CORRECTED : 0n);
      assert.equal(s.broker, a.broker);
      assert.equal(s.token, e.assets.THKD.contract);
      assert.equal(String(s.case_id), CASE);
      assert.equal(s.price, idx >= 2 ? ORIGINAL : 0n);
      assert.equal(s.corrected, idx >= 3 ? CORRECTED : 0n);
      assert.equal(s.liability, idx >= 3 ? 6_000_037_500n : 0n);
      assert.equal(reserve, idx >= 4 ? owed : 0);
      const backing = await read(
        { ...e, contract: e.assets.THKD.contract },
        'balance',
        address(e.contract),
      );
      assert.equal(quantity(backing), reserve);
    }
    e.snapshots.push({ stage, ...b, reserve, paid, owed, contractStage: s?.stage ?? null });
    e.stage = stage;
    checkpoint('Stage ' + stage + ' confirmed');
  }

  async function advance(stage = 'complete', onProgress = () => {}) {
    const target = STAGES.indexOf(stage);
    assert.ok(target >= 0, 'Unknown Testnet stage.');
    assert.ok(!state.busy, 'A Testnet step is already in progress in this tab.');
    if (target <= STAGES.indexOf(e.stage)) return getEvidence();
    state.busy = true;
    notify = onProgress;
    try {
      checkpoint('Checking Stellar Testnet and the contract artifact');
      await Promise.all([requireTestnet(), loadWasm()]);
      await settlePending();
      const handlers = { issue, setup, close, correct, fund, ada, block, retry, complete };
      for (let i = STAGES.indexOf(e.stage) + 1; i <= target; i++) {
        const step = STAGES[i];
        await handlers[step]();
        await snapshot(step);
      }
      return getEvidence();
    } finally {
      state.busy = false;
      notify = () => {};
    }
  }

  return { advance, getEvidence };
}

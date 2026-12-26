#!/usr/bin/env node
// A resumable, Testnet-only evidence builder. All roles are new test identities.
// Never import a wallet or use real assets. No third-party signing service is required.
import {
  Keypair,
  Operation as Op,
  TransactionBuilder,
  Address,
  nativeToScVal,
  rpc,
  xdr,
  scValToNative,
} from '@stellar/stellar-sdk';
import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, relative, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import {
  RPC,
  NETWORK,
  CASE,
  STAGES,
  SCALE,
  ORIGINAL,
  CORRECTED,
  address,
  call,
  ident,
  money,
  quantity,
  asset,
  shares,
  ordersFor,
  orderVector,
  jsonRequest,
  rpcCall,
  requireTestnet,
  accountFor,
  buildTx,
  simulate,
  read,
  balances,
  digest,
} from './stellar.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const { values: opts } = parseArgs({
  options: {
    state: { type: 'string' },
    out: { type: 'string' },
    stage: { type: 'string', default: 'complete' },
    fresh: { type: 'boolean' },
    wasm: { type: 'string' },
    help: { type: 'boolean' },
  },
});
if (opts.help) {
  console.log(
    [
      'ExitParity · disposable Testnet accounts only',
      'node scripts/testnet.mjs [--stage ' + STAGES.join('|') + ']',
      '  --out path     Public evidence JSON, default .testnet/evidence.json',
      '  --state path   PRIVATE resume data, default .testnet/testnet-private.json',
      '  --wasm path    Optional WASM, default target release or bundled artifacts/exit_parity.wasm',
      '  --fresh        Rotate the checkpoint and start a new Testnet contract',
      'Default action resumes this checkpoint through complete. Fresh identities are generated if absent.',
      'Verify this run with node scripts/verify.mjs .testnet/evidence.json',
      'Never publish the private state file or its backups.',
    ].join('\n'),
  );
  process.exit(0);
}
const statePath = resolve(opts.state ?? resolve(root, '.testnet/testnet-private.json'));
const out = resolve(opts.out ?? resolve(root, '.testnet/evidence.json'));
const built = resolve(root, 'target/wasm32v1-none/release/exit_parity.wasm');
const wasmPath = resolve(
  opts.wasm ?? (existsSync(built) ? built : resolve(root, 'artifacts/exit_parity.wasm')),
);
const target = STAGES.indexOf(opts.stage);
if (target < 0) throw new Error('Unrecognized stage');
const pubOffset = relative(resolve(root, 'public'), statePath);
if (
  !(pubOffset.startsWith('..' + sep) || /^[a-z]:/i.test(pubOffset)) ||
  statePath.toLowerCase() === out.toLowerCase()
) {
  throw new Error(
    'Keep disposable Testnet secrets outside public/ and separate from public output',
  );
}

function writeAtomic(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = path + '.' + process.pid + '.tmp';
  writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  renameSync(temp, path);
}

function initial() {
  const roles = ['issuer', 'admin', 'broker', 'reviewer', 'sponsor', 'ada', 'bo', 'chi'];
  const keys = roles.map((role) => [role, Keypair.random()]);
  const accounts = Object.fromEntries(keys.map(([role, key]) => [role, key.publicKey()]));
  const names = ['THKD', 'FUND'];
  return {
    secrets: Object.fromEntries(keys.map(([role, key]) => [role, key.secret()])),
    salt: randomBytes(32).toString('hex'),
    evidence: {
      schema: 2,
      network: 'testnet',
      rpc: RPC,
      caseId: CASE,
      generatedAt: new Date().toISOString(),
      stage: 'start',
      contract: null,
      wasmHash: null,
      accounts,
      assets: Object.fromEntries(
        names.map((name) => [name, { issuer: accounts.issuer, contract: shares(accounts, name) }]),
      ),
      price: 10.77,
      correctedPrice: 10.8,
      orders: ordersFor(accounts),
      transactions: [],
      checks: [],
      snapshots: [],
    },
  };
}

function loadRun() {
  if (existsSync(statePath)) {
    if (!opts.fresh) return JSON.parse(readFileSync(statePath, 'utf8'));
    const old = JSON.parse(readFileSync(statePath, 'utf8'));
    if (!old.evidence || old.evidence.network !== 'testnet')
      throw new Error('Refusing to rotate unknown state');
    renameSync(statePath, statePath + '.' + Date.now() + '.bak');
  }
  const value = initial();
  writeAtomic(statePath, value);
  return value;
}

const state = loadRun();
const e = state.evidence;
const a = e.accounts;
assert.equal(e.network, 'testnet');
assert.equal(e.caseId, CASE);
assert.deepEqual(e.orders, ordersFor(a));
const sign = Object.fromEntries(
  Object.entries(state.secrets).map(([role, seed]) => {
    const key = Keypair.fromSecret(seed);
    assert.equal(key.publicKey(), a[role]);
    return [role, key];
  }),
);
const completed = (id) => e.transactions.find((row) => row.id === id);

function checkpoint(note) {
  e.generatedAt = new Date().toISOString();
  writeAtomic(statePath, state);
  writeAtomic(out, e);
  console.log(note);
}

async function bootstrap() {
  if (completed('accounts')) return;
  if (!(await accountFor(a.sponsor))) {
    console.log('Funding one fresh sponsor with Testnet Friendbot');
    try {
      await jsonRequest('https://friendbot.stellar.org?addr=' + a.sponsor);
    } catch (problem) {
      if (!(await accountFor(a.sponsor))) throw problem;
    }
    for (let tries = 0; tries < 25; tries++) {
      if (await accountFor(a.sponsor)) return;
      await sleep(1000);
    }
    throw new Error('Sponsor not yet visible to RPC. Resume with the same --state.');
  }
}

// A crash after broadcast must not create a new transaction on retry. Persist the signed
// envelope before submitting and resolve its exact hash before any later operation.
async function settlePending() {
  const p = state.pending;
  if (!p) return;
  const tx = TransactionBuilder.fromXDR(p.xdr, NETWORK);
  p.hash = Buffer.from(tx.hash()).toString('hex');
  let result = await rpcCall('getTransaction', { hash: p.hash });
  for (let n = 0; result.status === 'NOT_FOUND' && n < 50; n++) {
    if (n === 0 || n % 6 === 0) {
      const submitted = await rpcCall('sendTransaction', { transaction: p.xdr });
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
              checkpoint('Expired unconsumed envelope discarded. Resume with the same --state.');
            }
          }
          throw new Error(p.id + ' rejected ' + error + ' ' + submitted.errorResultXdr);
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
    throw new Error(p.id + ' failed. Result ' + result.resultXdr);
  }
  assert.equal(result?.status, 'SUCCESS', p.id + ' pending. Resume with the same state file.');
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
  state.pending = { id, title, xdr: tx.toXDR(), hash: Buffer.from(tx.hash()).toString('hex') };
  writeAtomic(statePath, state);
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
  const wasm = readFileSync(wasmPath);
  const wasmHash = digest(wasm);
  if (e.wasmHash)
    assert.equal(
      e.wasmHash,
      wasmHash,
      'Wasm changed during deployment. Supply the original or use a fresh run.',
    );
  e.wasmHash = wasmHash;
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
      salt: Buffer.from(state.salt, 'hex'),
      wasmHash: Buffer.from(wasmHash, 'hex'),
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
  await commit('fund', 'Lock 600.00375 THKD for both sellers', 'sponsor', deposit(6_000_037_500n));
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

async function main() {
  await requireTestnet();
  await settlePending();
  const handlers = { issue, setup, close, correct, fund, ada, block, retry, complete };
  for (let i = STAGES.indexOf(e.stage) + 1; i <= target; i++) {
    const stage = STAGES[i];
    await handlers[stage]();
    await snapshot(stage);
  }
  checkpoint('Evidence saved through ' + e.stage + ' at ' + out);
}
main().catch((error) => {
  console.error(error.message);
  if (error.cause?.message) console.error(error.cause.message);
  if (process.env.EP_DEBUG === '1') console.error(error.stack);
  process.exitCode = 1;
});

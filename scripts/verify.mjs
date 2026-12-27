#!/usr/bin/env node
// Independent read-only receipt verifier. Never loads the signers' checkpoint.
// Online mode reads a fixed Testnet RPC. Offline mode checks captured XDR only.
import * as sdk from '@stellar/stellar-sdk';
import { checkReplay } from '../public/live.js';
import { parseArgs } from 'node:util';
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import assert from 'node:assert/strict';
import { Address, TransactionBuilder, StrKey, scValToNative, xdr } from '@stellar/stellar-sdk';
import {
  CASE,
  NETWORK,
  RPC,
  STAGES,
  ORIGINAL,
  CORRECTED,
  SCALE,
  ordersFor,
  orderVector,
  requireTestnet,
  rpcCall,
  balances,
  read,
  address,
  ident,
  digest,
  shares,
  money,
  simulate,
  buildTx,
  call,
} from './stellar.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    offline: { type: 'string' },
    save: { type: 'string' },
    wasm: { type: 'string' },
    help: { type: 'boolean' },
  },
});
if (values.help) {
  console.log(
    [
      'node scripts/verify.mjs [evidence.json] [--wasm path] [--save receipts.json | --offline receipts.json]',
      '  No arguments verifies the bundled public/evidence.json against live Testnet.',
      '  Verify your own run with node scripts/verify.mjs .testnet/evidence.json',
      '  Missing RPC receipts produce partial coverage (exit 2), with live state checked separately.',
      '  --save path      Capture the live RPC receipts after successful verification',
      '  --offline path   Check captured XDR consistency only. No network calls.',
      '  --wasm path      Compare deployed hash to a specific local WASM build',
    ].join('\n'),
  );
  process.exit(0);
}
assert.ok(!(values.save && values.offline), 'Choose live capture or offline verification');
assert.ok(positionals.length <= 1, 'Pass at most one evidence JSON file');
const manifest = resolve(positionals[0] ?? resolve(root, 'public/evidence.json'));
assert.ok(
  !values.save || resolve(values.save).toLowerCase() !== manifest.toLowerCase(),
  'Receipt archive and evidence JSON require different paths',
);
const e = JSON.parse(readFileSync(manifest, 'utf8'));
const a = e.accounts;
const ADA_PAYOUT = 3_000_037_500n;
const TOTAL = ADA_PAYOUT + 300n * SCALE;
const key = (value) => sdk.nativeToScVal(value, { type: 'string' });
const atoms = (amount) => {
  const [whole, fraction = ''] = String(amount).split('.');
  assert.match(whole, /^\d+$/);
  assert.match(fraction, /^\d{0,7}$/);
  return BigInt(whole + fraction.padEnd(7, '0'));
};
const ids = [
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
const capture = values.offline
  ? JSON.parse(readFileSync(values.offline, 'utf8'))
  : {
      schema: 2,
      network: NETWORK,
      contract: e.contract,
      capturedAt: new Date().toISOString(),
      receipts: {},
    };

function reviewManifest() {
  checkReplay(e, sdk);
  assert.equal(e.schema, 2);
  assert.equal(capture.schema, 2);
  assert.equal(e.network, 'testnet');
  assert.equal(e.rpc, RPC);
  assert.equal(capture.network, NETWORK);
  assert.equal(capture.contract, e.contract);
  assert.equal(e.stage, 'complete', 'The demonstration has not completed');
  assert.equal(e.caseId, CASE);
  assert.deepEqual(e.orders, ordersFor(a));
  assert.deepEqual(
    e.transactions.map((t) => t.id),
    ids,
  );
  assert.equal(new Set(e.transactions.map((t) => t.hash)).size, ids.length);
  assert.equal(e.price, 10.77);
  assert.equal(e.correctedPrice, 10.8);
  for (const code of ['THKD', 'FUND']) {
    assert.equal(e.assets[code].contract, shares(a, code));
    assert.equal(e.assets[code].issuer, a.issuer);
  }
  // These historical simulations are negative-test exhibits. They were not
  // broadcast. Additional checks against the current state follow below.
  const errors = {
    shared_omission: 6,
    'wrong-signer': 'Error(Auth, InvalidAction)',
    swap: 6,
    omission: 6,
    'wrong-price': 7,
    wrong_date: 13,
    wrong_price: 13,
    underfund: 8,
    buyer: 10,
    blocked: 13,
    duplicate: 11,
  };
  assert.deepEqual(
    e.checks.map((c) => c.id),
    Object.keys(errors),
  );
  for (const check of e.checks) {
    const err = errors[check.id];
    assert.equal(check.kind, 'simulation');
    assert.equal(check.error, typeof err === 'number' ? 'Error(Contract, #' + err + ')' : err);
    const op = TransactionBuilder.fromXDR(check.transaction, NETWORK).operations[0];
    assert.equal(Address.fromScAddress(op.func.value.contractAddress).toString(), e.contract);
  }
  assert.deepEqual(
    e.snapshots.map((s) => s.stage),
    STAGES,
  );
  for (const [i, s] of e.snapshots.entries()) {
    assert.equal(s.adaTHKD, i === 0 ? 0 : i < 5 ? 107701.34625 : 108001.35);
    assert.equal(s.chiTHKD, 0);
    assert.equal(s.boTHKD, i < 7 ? 0 : 300);
    assert.equal(s.boTrustline, i >= 7);
    assert.equal(s.adaFUND, i === 0 ? 10000.125 : 0);
    assert.equal(s.brokerFUND, 10000);
    assert.equal(atoms(s.paid), i < 5 ? 0n : i < 7 ? ADA_PAYOUT : TOTAL);
    assert.equal(atoms(s.owed), i < 3 ? 0n : TOTAL - atoms(s.paid));
    assert.equal(s.reserve, i < 4 ? 0 : s.owed);
    assert.equal(
      atoms(s.sponsorTHKD) + atoms(s.reserve) + atoms(s.adaTHKD) + atoms(s.boTHKD),
      atoms(108301.35),
    );
  }
  const artifact = resolve(root, 'artifacts/exit_parity.wasm');
  const file =
    values.wasm ??
    (existsSync(artifact) ? artifact : resolve(root, 'target/wasm32v1-none/release/exit_parity.wasm'));
  if (existsSync(file) || values.wasm) {
    assert.equal(
      digest(readFileSync(file)),
      e.wasmHash,
      'Local WASM artifact differs from the recorded deployment',
    );
    console.log('Local WASM hash matches', e.wasmHash);
  } else console.log('Local WASM unavailable. Checking uploaded bytes against the deployment hash.');
}

async function loadReceipt(tx) {
  const hash = tx.hash;
  let r = capture.receipts[tx.id];
  if (!values.offline) {
    const info = await rpcCall('getTransaction', { hash });
    // Aged-out RPC history says nothing about the current contract. Horizon
    // lacks the result metadata XDR needed for our event and deployment checks.
    if (info.status === 'NOT_FOUND') return [tx.id, null];
    const { status, txHash, ledger, createdAt, envelopeXdr, resultXdr, resultMetaXdr } = info;
    r = { status, txHash, ledger, createdAt, envelopeXdr, resultXdr, resultMetaXdr };
    capture.receipts[tx.id] = r;
  }
  assert.ok(r, 'Missing captured receipt: ' + tx.id);
  assert.equal(r.status, 'SUCCESS', tx.id);
  assert.equal(r.txHash, hash, tx.id);
  assert.equal(r.ledger, tx.ledger, tx.id);
  assert.equal(new Date(Number(r.createdAt) * 1000).toISOString(), tx.at);
  assert.equal(xdr.TransactionResult.fromXdr(r.resultXdr, 'base64').result.type, 'txSuccess');
  const envelope = TransactionBuilder.fromXDR(r.envelopeXdr, NETWORK);
  assert.equal(Buffer.from(envelope.hash()).toString('hex'), hash, tx.id);
  const meta = xdr.TransactionMeta.fromXdr(r.resultMetaXdr, 'base64').value;
  return [tx.id, { source: envelope.source, ops: envelope.operations, meta }];
}

function leg(op, from, to, code, amount, defaultSource) {
  assert.equal(op.type, 'payment');
  assert.equal(op.source ?? defaultSource, from);
  assert.equal(op.destination, to);
  assert.equal(op.asset.code, code);
  assert.equal(op.asset.issuer, a.issuer);
  assert.equal(atoms(op.amount), atoms(amount));
}

function checkTransfer(receipt, from, to, amount) {
  const relevant = receipt.meta.operations[0].events.filter(
    (x) => x.contractId && StrKey.encodeContract(x.contractId.value) === e.assets.THKD.contract,
  );
  assert.equal(relevant.length, 1, 'Require exactly one THKD transfer event');
  const v = relevant[0].body.value;
  assert.deepEqual(
    v.topics.map((n) => scValToNative(n)),
    ['transfer', from, to, 'THKD:' + a.issuer],
  );
  assert.equal(scValToNative(v.data), atoms(amount));
}

function inspectReceipts(t) {
  let last = 0;
  for (const row of e.transactions) {
    assert.ok(row.ledger >= last, 'Unexpected ordering');
    last = row.ledger;
  }
  if (t.accounts) {
    assert.deepEqual(
      t.accounts.ops.map((op) => op.destination).sort(),
      Object.values(a)
        .filter((v) => v !== a.sponsor)
        .sort(),
    );
    assert.ok(t.accounts.ops.every((op) => op.type === 'createAccount'));
  }
  if (t.issue) {
    assert.equal(t.issue.ops.length, 8);
    leg(t.issue.ops[5], a.issuer, a.ada, 'FUND', 10000.125, t.issue.source);
    leg(t.issue.ops[6], a.issuer, a.broker, 'FUND', 10000, t.issue.source);
    leg(t.issue.ops[7], a.issuer, a.sponsor, 'THKD', 108301.35, t.issue.source);
  }
  if (t.redeem) {
    assert.equal(t.redeem.ops.length, 2);
    leg(t.redeem.ops[0], a.ada, a.issuer, 'FUND', 10000.125, t.redeem.source);
    leg(t.redeem.ops[1], a.sponsor, a.ada, 'THKD', 107701.34625, t.redeem.source);
  }
  if (t.restore) {
    assert.equal(t.restore.source, a.bo);
    assert.equal(t.restore.ops[0].type, 'changeTrust');
    assert.equal(t.restore.ops[0].line.code, 'THKD');
    assert.equal(t.restore.ops[0].line.issuer, a.issuer);
  }
  for (const [id, created] of Object.entries({
    token: e.assets.THKD.contract,
    shares: e.assets.FUND.contract,
    deploy: e.contract,
  })) {
    if (t[id]) assert.equal(scValToNative(t[id].meta.sorobanMeta.returnValue), created);
  }
  if (t.wasm) assert.equal(digest(t.wasm.ops[0].func.value), e.wasmHash);
  if (t.deploy) {
    const deployed = t.deploy.ops[0].func.value;
    assert.equal(Buffer.from(deployed.executable.wasmHash.value).toString('hex'), e.wasmHash);
    assert.deepEqual(
      deployed.constructorArgs.map((x) => scValToNative(x)),
      [a.admin, a.broker, e.assets.THKD.contract, CASE, a.reviewer],
    );
  }
  const book = scValToNative(orderVector(ordersFor(a)));
  const expected = {
    attest_book: [a.reviewer, 'attest_book', [ORIGINAL, book]],
    propose: [a.broker, 'propose', [ORIGINAL, book]],
    accept: [a.admin, 'accept', [ORIGINAL, book]],
    attest_price: [a.reviewer, 'attest_price', [CASE, CORRECTED]],
    correct: [a.admin, 'correct', [CASE, CORRECTED]],
    fund: [a.sponsor, 'fund', [a.sponsor, TOTAL]],
    'pay-ada': [a.sponsor, 'pay', [1]],
    'pay-bo': [a.sponsor, 'pay', [2]],
  };
  for (const [id, [who, method, args]] of Object.entries(expected)) {
    if (!t[id]) continue;
    assert.equal(t[id].source, who);
    assert.equal(t[id].ops.length, 1);
    const f = t[id].ops[0].func.value;
    assert.equal(Address.fromScAddress(f.contractAddress).toString(), e.contract, id);
    assert.equal(f.functionName.toString(), method, id);
    assert.deepEqual(
      f.args.map((x) => scValToNative(x)),
      args,
      id,
    );
  }
  if (t.fund) checkTransfer(t.fund, a.sponsor, e.contract, 600.00375);
  if (t['pay-ada']) checkTransfer(t['pay-ada'], e.contract, a.ada, 300.00375);
  if (t['pay-bo']) checkTransfer(t['pay-bo'], e.contract, a.bo, 300);
  const missing = ids.filter((id) => !t[id]);
  if (missing.length) {
    console.error(
      'Partial RPC receipt coverage: ' + (ids.length - missing.length) + '/' + ids.length +
        ' verified. Missing: ' + missing.join(', ') + '.',
    );
    console.error(
      'Check the bundled case separately: node scripts/verify.mjs --offline public/testnet-receipts.json',
    );
    return false;
  }
  console.log(
    '16 successful receipts checked. Issuance, redemption, signed books and reviewed price agree.',
  );
  console.log('600.00375 THKD funded, 300.00375 to Ada, 300 to Bo.');
  return true;
}

async function verifyCurrent() {
  // The upload and deployment receipts may no longer be retained.
  const footprint = new sdk.Contract(e.contract).getFootprint().toXdr('base64');
  const instance = await rpcCall('getLedgerEntries', { keys: [footprint] });
  const entry = instance.entries?.find((row) => row.key === footprint);
  assert.ok(entry, 'Contract instance absent or archived. Testnet may have reset.');
  const code = xdr.LedgerEntryData.fromXdr(entry.xdr, 'base64').value.val.value.executable;
  assert.equal(code.type, 'contractExecutableWasm');
  assert.equal(code.wasmHash.toString(), e.wasmHash, 'Live contract WASM differs from the manifest.');
  const [summary, book, executions, priceOK, b, backing] = await Promise.all([
    read(e, 'summary'),
    read(e, 'orders'),
    read(e, 'executions'),
    read(e, 'verify_price', key(CASE), money(CORRECTED)),
    balances(a),
    read({ ...e, contract: e.assets.THKD.contract }, 'balance', address(e.contract)),
  ]);
  assert.deepEqual(summary, {
    admin: a.admin,
    reviewer: a.reviewer,
    attested_price: CORRECTED,
    broker: a.broker,
    case_id: CASE,
    corrected: CORRECTED,
    liability: TOTAL,
    paid: TOTAL,
    price: ORIGINAL,
    reserved: 0n,
    stage: 5,
    token: e.assets.THKD.contract,
  });
  assert.deepEqual(book, scValToNative(orderVector(ordersFor(a))));
  assert.deepEqual(executions, book);
  assert.equal(priceOK, true);
  for (const field of Object.keys(b))
    if (field !== 'ledger') assert.equal(b[field], e.snapshots.at(-1)[field], field);
  assert.equal(backing, 0n);
  const claims = await Promise.all([1, 2, 3].map((id) => read(e, 'claim', ident(id))));
  for (const [i, row] of e.orders.entries()) {
    const sold = row.side === 'sell';
    assert.deepEqual(claims[i], {
      recipient: row.address,
      paid: sold,
      amount: row.id === 1 ? ADA_PAYOUT : sold ? 300n * SCALE : 0n,
    });
  }
  const altered = e.orders.map((row) =>
    row.route === 'direct' ? row : { ...row, side: row.side === 'buy' ? 'sell' : 'buy' },
  );
  for (const [op, code] of [
    [call(e.contract, 'verify', money(ORIGINAL), orderVector(altered)), 6],
    [call(e.contract, 'verify', money(ORIGINAL), orderVector(e.orders.slice(0, 1))), 6],
    [call(e.contract, 'verify_price', key(CASE.replace('02-23', '02-24')), money(CORRECTED)), 13],
    [call(e.contract, 'verify_price', key(CASE), money(CORRECTED + 100_000n)), 13],
    [call(e.contract, 'pay', ident(2)), 11],
  ]) {
    const simulation = await simulate(await buildTx(a.sponsor, [op]));
    assert.ok(
      simulation.error?.includes('Error(Contract, #' + code + ')'),
      'Expected contract error ' + code,
    );
  }
  console.log(
    'Live state verified. Both sellers paid, buyer excluded, zero reserve. Swaps, omissions, wrong dates, wrong approved prices and duplicate payments rejected.',
  );
  console.log(
    'Other historical simulations describe earlier stages. Reproduce them by starting a fresh Testnet run.',
  );
}
async function main() {
  reviewManifest();
  if (!values.offline) await requireTestnet();
  const entries = [];
  for (let i = 0; i < e.transactions.length; i += 4) {
    entries.push(...(await Promise.all(e.transactions.slice(i, i + 4).map(loadReceipt))));
  }
  const complete = inspectReceipts(Object.fromEntries(entries));
  if (values.offline) {
    console.log(
      'Offline XDR consistency only. No live RPC state, network inclusion proof or fresh simulations.',
    );
  } else {
    try {
      await verifyCurrent();
    } catch (error) {
      throw new Error('Live state verification failed: ' + error.message, { cause: error });
    }
    if (!complete) {
      console.error('Verification is partial. No receipt archive was written.');
      process.exitCode = 2;
      return;
    }
    if (values.save) {
      mkdirSync(dirname(resolve(values.save)), { recursive: true });
      writeFileSync(values.save, JSON.stringify(capture, null, 2) + '\n');
      console.log('Saved public Testnet receipt capture.');
    }
  }
}
main().catch((error) => {
  console.error(error.stack);
  if (error.cause?.message) console.error(error.cause.message);
  process.exitCode = 1;
});

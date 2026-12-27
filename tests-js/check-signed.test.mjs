import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as sdk from '@stellar/stellar-sdk';
import { stellarFiles, swappedFiles, checkSigned, stellarReview } from '../public/check-signed.js';
import { reviewCorrection, reconciliationSamples } from '../public/reconcile.js';

const e = JSON.parse(readFileSync(new URL('../public/evidence.json', import.meta.url)));
const original = stellarFiles(e);
const swapped = swappedFiles(e);

test('a local match cannot clear an unchecked or rejected price in the export', async () => {
  const matched = await checkSigned(e, original, '10.80', mock(() => 0));
  const rejected = await checkSigned(e, original, '10.81', mock(method => method === 'verify_price' ? 13 : 0));
  const hold = stellarReview(e, original, '10.81', rejected);
  assert.equal(hold.checks.ok, true);
  assert.equal(hold.decision, 'Hold');
  assert.equal(hold.stellar.price.number, 13);
  assert.equal(hold.stellar.contract, e.contract);
  assert.equal(stellarReview(e, original, '10.80', matched).decision, 'Ready for review');
  assert.equal(stellarReview(e, original, '10.81', matched).decision, 'Hold');
  assert.equal(stellarReview(e, swapped, '10.80', matched).decision, 'Hold');
  assert.equal(stellarReview(e, original, '10.80').decision, 'Hold');
});

test('Stellar sample matches the published payouts and keeps the journal unchanged on a swap', () => {
  const clean = reviewCorrection(original, '10.80');
  assert.ok(clean.checks.ok);
  assert.equal(clean.incomingTotal, '600.00375');
  assert.equal(clean.checks.rows[0].units, '10000.125');
  assert.deepEqual(swapped, { ...original, orders: swapped.orders });
  const altered = reviewCorrection(swapped, '10.80');
  assert.equal(altered.checks.ok, false);
  assert.equal(altered.checks.controlsMatch, true);
  assert.equal(altered.checks.netZero, true);
  assert.equal(altered.incomingTotal, clean.incomingTotal);
  assert.equal(altered.shortfall, '300');
  assert.equal(altered.excess, '300');
  assert.deepEqual(stellarFiles(e), original);
});

function mock(respond) {
  const calls = [];
  const transport = async (url, opts) => {
    const body = JSON.parse(opts.body);
    const tx = sdk.TransactionBuilder.fromXDR(body.params.transaction, sdk.Networks.TESTNET);
    const fn = tx.operations[0].func.value;
    const method = fn.functionName.toString();
    const args = fn.args.map((arg) => sdk.scValToNative(arg));
    calls.push({ url, opts, body, tx, fn, method, args });
    const number = respond(method, args);
    const ledger = method === 'verify' ? 101 : 102;
    const result = number
      ? { latestLedger: ledger, error: 'HostError: Error(Contract, #' + number + ')' }
      : { latestLedger: ledger, results: [{ xdr: sdk.nativeToScVal(true).toXdr('base64') }] };
    return Response.json({ result });
  };
  return { sdk, transport, calls };
}

test('paired read-only simulations encode the selected three orders and price exactly', async () => {
  for (const files of [original, swapped]) {
    for (const revised of ['10.80', '10.81']) {
      const options = mock((method, args) => method === 'verify'
        ? (args[1][1].sell ? 0 : 6)
        : (args[1] === 108000000n ? 0 : 13));
      const result = await checkSigned(e, files, revised, options);
      const match = files === original && revised === '10.80';
      assert.equal(result.status, match ? 'matched' : 'rejected');
      assert.deepEqual(result.book, { accepted: files === original, number: files === original ? null : 6, ledger: 101 });
      assert.deepEqual(result.price, { accepted: revised === '10.80', number: revised === '10.80' ? null : 13, ledger: 102 });
      assert.deepEqual(options.calls.map((c) => c.method), ['verify', 'verify_price']);
      for (const { url, opts, body, tx, fn } of options.calls) {
        assert.equal(url, 'https://soroban-testnet.stellar.org');
        assert.equal(opts.credentials, 'omit');
        assert.equal(body.method, 'simulateTransaction');
        assert.deepEqual(Object.keys(body.params), ['transaction']);
        assert.equal(tx.signatures.length, 0);
        assert.equal(tx.operations.length, 1);
        assert.equal(tx.source, e.accounts.admin);
        assert.equal(sdk.Address.fromScAddress(fn.contractAddress).toString(), e.contract);
      }
      const [price, rows] = options.calls[0].args;
      assert.equal(price, 107700000n);
      assert.deepEqual(rows.map((r) => r.id), [1, 2, 3]);
      assert.deepEqual(rows.map((r) => r.units), [1000012500n, 1000000000n, 1000000000n]);
      assert.deepEqual(rows.map((r) => r.recipient), [e.accounts.ada, e.accounts.bo, e.accounts.chi]);
      assert.deepEqual(rows.map((r) => r.sell), [true, files === original, files === swapped]);
      assert.deepEqual(rows.map((r) => r.brokered), [false, true, true]);
      assert.deepEqual(options.calls[1].args, [e.caseId, revised === '10.80' ? 108000000n : 108100000n]);
    }
  }
});

test('non-demo records and other prices stay local, even when valid CSV', async () => {
  let requests = 0;
  const options = { sdk, transport: () => { requests++; throw Error('unexpected'); } };
  const edit = (from, to) => ({ ...original, orders: original.orders.replace(from, to) });
  for (const files of [
    reconciliationSamples.clean, null, {}, edit('Bo', 'PrivateClient'), edit(',1,Ada', ',4,Ada'),
    edit('10000.125', '9999'), edit('10.77', '10.7701'), edit('customer,', 'private,customer,'),
    { ...original, executions: swapped.orders }, { ...original, approved: '' },
    { ...original, controls: 'private' }, { ...original, unrelated: 'private' },
  ]) assert.equal((await checkSigned(e, files, '10.80', options)).status, 'local');
  for (const revised of ['10.801', '10.8e0', '100', '10.80,private', ''])
    assert.equal((await checkSigned(e, original, revised, options)).status, 'local');
  const altered = structuredClone(e);
  altered.orders[1].address = altered.accounts.sponsor;
  assert.equal((await checkSigned(altered, original, '10.80', options)).status, 'local');
  assert.equal(requests, 0);
});

test('unexpected RPC failures, unrelated errors and an accepted swap are never a match', async () => {
  for (const options of [
    { sdk, transport: async () => new Response('', { status: 503 }) },
    { sdk, transport: async () => Response.json({ result: { latestLedger: 123 } }) },
    mock(() => 2),
    mock(() => 0),
  ]) assert.equal((await checkSigned(e, swapped, '10.80', options)).status, 'unavailable');
  const inconsistent = mock((method) => method === 'verify' ? 6 : 0);
  assert.equal((await checkSigned(e, swapped, '10.81', inconsistent)).status, 'unavailable');
  const partial = await checkSigned(e, original, '10.80', mock((method) => method === 'verify' ? 0 : 2));
  assert.equal(partial.status, 'unavailable');
  assert.ok(partial.book.accepted);
  assert.equal(partial.price, null);
});

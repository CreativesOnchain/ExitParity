import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as sdk from '@stellar/stellar-sdk';
import { alter, challenge } from '../public/challenge.js';

const file = (name) => new URL('../' + name, import.meta.url);
const manifest = JSON.parse(readFileSync(file('public/evidence.json')));
const rows = manifest.orders;
const net = (orders) =>
  orders
    .filter((r) => r.route === 'broker')
    .reduce((a, r) => a + (r.side === 'buy' ? 1 : -1) * r.units, 0);
test('omission, substitution and original input are indistinguishable by net position alone', () => {
  const before = JSON.stringify(rows);
  for (const id of ['original', 'omit', 'swap', 'redirect']) {
    const fixture = alter(rows, id, manifest.accounts.sponsor);
    assert.equal(net(fixture), 0);
    if (id !== 'original') assert.notDeepEqual(fixture, rows);
  }
  assert.equal(JSON.stringify(rows), before);
});
test('simulation encodes a real Soroban call on Testnet and treats an unexpected error as a failure', async () => {
  let code = 6;
  const transport = async (url, { body }) => {
    const r = JSON.parse(body);
    assert.equal(r.method, 'simulateTransaction');
    assert.equal(url, 'https://soroban-testnet.stellar.org');
    const tx = sdk.TransactionBuilder.fromXDR(r.params.transaction, sdk.Networks.TESTNET);
    assert.equal(tx.operations[0].type, 'invokeHostFunction');
    assert.equal(tx.signatures.length, 0);
    return Response.json({
      result: { latestLedger: 42, error: 'HostError: Error(Contract, #' + code + ')' },
    });
  };
  assert.equal((await challenge(manifest, 'swap', { sdk, transport })).expected, true);
  code = 8;
  assert.equal((await challenge(manifest, 'swap', { sdk, transport })).expected, false);
  await assert.rejects(
    challenge(manifest, 'original', { sdk, transport: async () => new Response('', { status: 503 }) }),
    /503/,
  );
});
test('original Wasm and 14 captured transaction envelopes reconcile with payment events', () => {
  const wasm = readFileSync(file('artifacts/exit_parity.wasm'));
  assert.equal(createHash('sha256').update(wasm).digest('hex'), manifest.wasmHash);
  const result = execFileSync(
    process.execPath,
    [
      'scripts/verify.mjs',
      '--offline',
      'public/testnet-receipts.json',
      '--wasm',
      'artifacts/exit_parity.wasm',
    ],
    { cwd: file('.'), encoding: 'utf8' },
  );
  assert.match(result, /14 successful receipts/);
});
test('recording preserves open debt until a new THKD trustline and never pays the buyer', () => {
  const at = (s) => manifest.snapshots.find((r) => r.stage === s);
  assert.deepEqual(
    [at('fund').reserve, at('ada').reserve, at('block').reserve, at('retry').reserve],
    [600, 300, 300, 0],
  );
  assert.equal(at('block').boTrustline, false);
  assert.equal(at('retry').boTrustline, true);
  assert.equal(at('complete').paid, 600);
  for (const s of manifest.snapshots) {
    assert.equal(s.chiTHKD, 0);
    assert.equal(s.brokerFUND, 10000);
    if (s.contractStage >= 4) assert.equal(s.paid + s.reserve, 600);
  }
});

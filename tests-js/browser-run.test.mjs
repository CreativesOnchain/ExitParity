import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as StellarSdk from '@stellar/stellar-sdk';
import { createRun } from '../public/browser-run.js';

const bytes = readFileSync(new URL('../public/exit_parity.wasm', import.meta.url));
const rpc = 'https://soroban-testnet.stellar.org';
const network = StellarSdk.Networks.TESTNET;
const ok = (result) => Response.json({ jsonrpc: '2.0', id: 1, result });

function harness(t, transport) {
  const prior = globalThis.StellarSdk;
  globalThis.StellarSdk = StellarSdk;
  t.after(() => {
    if (prior === undefined) delete globalThis.StellarSdk;
    else globalThis.StellarSdk = prior;
  });
  t.mock.method(globalThis, 'fetch', transport);
  return createRun();
}

test('browser runs start offline, have isolated identities and expose only detached public evidence', async (t) => {
  const first = harness(t, () => assert.fail('Unexpected connection'));
  const second = createRun();
  const snapshot = first.getEvidence();
  const keys = Object.values(snapshot.accounts);
  assert.equal(new Set([...keys, ...Object.values(second.getEvidence().accounts)]).size, 14);
  assert.ok(keys.every((key) => StellarSdk.StrKey.isValidEd25519PublicKey(key)));
  assert.doesNotMatch(JSON.stringify(snapshot), /S[A-Z2-7]{55}/);
  snapshot.orders[1].address = snapshot.accounts.chi;
  assert.equal(first.getEvidence().orders[1].address, snapshot.accounts.bo);
  await assert.rejects(first.advance('mainnet'), /Unknown Testnet stage/);
  assert.equal(globalThis.fetch.mock.callCount(), 0);
});

test('untrusted network or WASM prevents Testnet funding and concurrent calls are rejected', async (t) => {
  let wrongContract = false;
  const run = harness(t, async (url, opts) => {
    if (url instanceof URL) return new Response(wrongContract ? 'altered' : bytes);
    assert.equal(url, rpc);
    assert.equal(JSON.parse(opts.body).method, 'getNetwork');
    return ok({ passphrase: wrongContract ? network : StellarSdk.Networks.PUBLIC });
  });
  const inFlight = run.advance();
  await assert.rejects(run.advance('close'), /already in progress/);
  await assert.rejects(inFlight, /Testnet only/);
  const next = createRun();
  wrongContract = true;
  await assert.rejects(next.advance(), /does not match/);
  assert.equal(next.getEvidence().transactions.length, 0);
});

test('ambiguous faucet response and RPC outage do not trigger a second funding request on resume', async (t) => {
  let fundingRequests = 0;
  let reads = 0;
  const run = harness(t, async (url, opts) => {
    if (url instanceof URL) return new Response(bytes);
    if (url.startsWith('https://friendbot.stellar.org?')) {
      fundingRequests++;
      assert.equal(new URL(url).searchParams.get('addr'), run.getEvidence().accounts.sponsor);
      assert.equal(opts.credentials, 'omit');
      throw new TypeError('opaque response');
    }
    assert.equal(url, rpc);
    const payload = JSON.parse(opts.body);
    if (payload.method === 'getNetwork') return ok({ passphrase: network });
    assert.equal(payload.method, 'getLedgerEntries');
    if (++reads % 2 === 1) return ok({ entries: [] });
    return new Response('', { status: 400 });
  });
  const onProgress = (e) => {
    e.accounts.sponsor = 'corrupted';
    e.orders.length = 0;
  };
  for (let i = 0; i < 2; i++) {
    await assert.rejects(run.advance('setup', onProgress), /HTTP 400/);
    assert.equal(fundingRequests, 1);
    assert.equal(run.getEvidence().orders.length, 3);
    assert.equal(run.getEvidence().stage, 'start');
  }
});

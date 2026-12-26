import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as sdk from '@stellar/stellar-sdk';
import { createRun } from '../public/browser-run.js';

const asset = (name) => readFileSync(new URL('../public/' + name, import.meta.url));
const example = JSON.parse(asset('evidence.json'));
const decode = (xdr) => sdk.TransactionBuilder.fromXDR(xdr, sdk.Networks.TESTNET);
const amount = (units) => BigInt(Math.round(units * 1e7));
const reply = (result) => Response.json({ result });

// Keep transaction construction, signing, hash lookup and the entire browser state
// machine intact. Stub network I/O, resource estimation and ledger-entry decoding.
test('lost submission and confirmation responses recover both payments by hash', async (t) => {
  const previous = globalThis.StellarSdk;
  const auth = decode(example.checks.find((c) => c.id === 'wrong-signer').transaction).operations[0]
    .auth;
  globalThis.StellarSdk = {
    ...sdk,
    rpc: {
      parseRawSimulation: () => ({ result: { auth } }),
      assembleTransaction: (tx) => ({ build: () => tx }),
    },
  };
  t.after(() => {
    if (previous === undefined) delete globalThis.StellarSdk;
    else globalThis.StellarSdk = previous;
  });
  t.mock.method(globalThis, 'setTimeout', (cb) => queueMicrotask(cb));
  t.mock.method(sdk.xdr.LedgerEntryData, 'fromXdr', (value) => ({ value }));
  t.mock.method(sdk.xdr.TransactionMeta, 'fromXdr', (id) => ({
    value: { sorobanMeta: { returnValue: new sdk.Address(id).toScVal() } },
  }));

  const run = createRun();
  const { accounts, assets, caseId } = run.getEvidence();
  const ledger = new Map();
  const sent = [];
  const payouts = [];
  let lostHash;
  let offline = true;
  const step = () => example.snapshots[run.getEvidence().snapshots.length];

  function simulate(params) {
    const fn = decode(params.transaction).operations[0].func?.value;
    const method = fn?.functionName?.toString();
    const [arg, rows] = fn?.args?.map(sdk.scValToNative) ?? [];
    const error = (code) =>
      reply({ error: 'Error(Contract, #' + code + ')', latestLedger: ledger.size });
    const result = (value, type) =>
      reply({
        results: [{ xdr: sdk.nativeToScVal(value, { type }).toXdr('base64') }],
      });
    const s = step();
    if (params.authMode === 'enforce') return reply({ error: 'Error(Auth, InvalidAction)' });
    if (method === 'verify') return rows.length === 3 && rows[1].sell ? result(true) : error(6);
    if (method === 'propose' && rows.length < 3) return error(6);
    if (method === 'correct' && rows < 107700000n) return error(7);
    if (method === 'correct' && (String(arg) !== caseId || rows !== 108000000n)) return error(13);
    if (method === 'fund' && rows < amount(600)) return error(8);
    if (method === 'pay' && arg === 3) return error(10);
    if (method === 'pay' && s.stage === 'block') return error(13);
    if (method === 'pay' && payouts.includes(arg)) return error(11);
    if (method === 'claim')
      return result({
        recipient: run.getEvidence().orders[arg - 1].address,
        paid: payouts.includes(arg),
        amount: amount([0, 300.00375, 300, 0][arg]),
      });
    if (method === 'balance') return result(amount(s.reserve));
    if (method === 'summary')
      return result(
        {
          admin: accounts.admin,
          broker: accounts.broker,
          reviewer: accounts.reviewer,
          attested_price: s.contractStage >= 3 ? 108000000n : 0n,
          token: assets.THKD.contract,
          case_id: caseId,
          stage: s.contractStage,
          price: s.contractStage >= 2 ? 107700000n : 0n,
          corrected: s.contractStage >= 3 ? 108000000n : 0n,
          reserved: amount(s.reserve),
          paid: amount(s.paid),
          liability: amount(s.owed + s.paid),
        },
        { stage: ['symbol', 'u32'] },
      );
    return reply({});
  }

  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url instanceof URL) return new Response(asset('exit_parity.wasm'));
    assert.equal(url, example.rpc);
    const { method, params } = JSON.parse(opts.body);
    if (method === 'getNetwork') return reply({ passphrase: sdk.Networks.TESTNET });
    if (method === 'getLedgerEntries') {
      if (params.keys.length === 1) return reply({ entries: [{ xdr: { seqNum: ledger.size + 1 } }] });
      const s = step();
      const names = ['adaTHKD', 'boTHKD', 'chiTHKD', 'sponsorTHKD', 'adaFUND', 'brokerFUND'];
      return reply({
        latestLedger: ledger.size,
        entries: params.keys
          .map((key, i) => ({ key, xdr: { balance: String(amount(s[names[i]])) } }))
          .filter((_, i) => i !== 1 || s.boTrustline),
      });
    }
    if (method === 'simulateTransaction') return simulate(params);
    if (method === 'getTransaction') {
      if (offline && lostHash && params.hash === lostHash) throw new TypeError('lost confirmation');
      return reply(ledger.get(params.hash) ?? { status: 'NOT_FOUND' });
    }
    assert.equal(method, 'sendTransaction');
    const tx = decode(params.transaction);
    const hash = Buffer.from(tx.hash()).toString('hex');
    sent.push(hash);
    const fn = tx.operations[0].func?.value;
    if (fn?.functionName?.toString() === 'pay') {
      const id = sdk.scValToNative(fn.args[0]);
      payouts.push(id);
      if (id === 2) lostHash = hash;
    }
    const id = example.transactions[ledger.size].id;
    const created = {
      token: assets.THKD.contract,
      shares: assets.FUND.contract,
      deploy: example.contract,
    };
    ledger.set(hash, {
      status: 'SUCCESS',
      ledger: sent.length,
      createdAt: 100,
      resultMetaXdr: created[id],
    });
    // Ada's broadcast reached Stellar, but the browser never got an acknowledgement.
    // A blind POST retry here would emit the same signed payment a second time.
    if (id === 'pay-ada') throw new DOMException('signal timed out', 'TimeoutError');
    return reply({ status: 'PENDING', hash });
  });

  await assert.rejects(run.advance(), /lost confirmation/);
  assert.equal(run.getEvidence().stage, 'block');
  assert.ok(!run.getEvidence().transactions.some((tx) => tx.id === 'pay-bo'));
  assert.deepEqual(payouts, [1, 2]);
  const count = sent.length;
  assert.equal(count, 16);
  assert.equal(new Set(sent).size, count);
  offline = false;
  const resumed = await run.advance();
  assert.equal(resumed.stage, 'complete');
  assert.deepEqual(
    resumed.transactions.filter((t) => t.id === 'pay-bo').map((t) => t.hash),
    [lostHash],
  );
  assert.deepEqual(await run.advance(), resumed);
  assert.equal(sent.length, count);
  assert.deepEqual(payouts, [1, 2]);
});

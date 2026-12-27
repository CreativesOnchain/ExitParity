import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

// Exercise the real CLI in a separate process. Replay the bundled XDR over
// an in-memory RPC stub. The tests never read a private checkpoint or broadcast.
function run(mode) {
  const program = `
    import { readFileSync } from 'node:fs';
    import { Networks, TransactionBuilder, scValToNative, nativeToScVal, xdr } from '@stellar/stellar-sdk';
    const e = JSON.parse(readFileSync('public/evidence.json'));
    const { receipts } = JSON.parse(readFileSync('public/testnet-receipts.json'));
    const mode = process.argv[1];
    process.argv.splice(1);
    const entries = new Map();
    let storage;
    const footprint = new (await import('@stellar/stellar-sdk')).Contract(e.contract).getFootprint();
    for (const tx of e.transactions) {
      const meta = xdr.TransactionMeta.fromXdr(receipts[tx.id].resultMetaXdr, 'base64').value;
      for (const change of [...meta.txChangesBefore, ...meta.operations.flatMap(op => op.changes)]) {
        if (!['ledgerEntryCreated', 'ledgerEntryUpdated'].includes(change.type)) continue;
        const row = change.value.data;
        const { accountId, asset, val } = row.value;
        let key;
        if (row.type === 'account') {
          key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId }));
        } else if (row.type === 'trustline') {
          key = xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({ accountId, asset }));
        } else if (val?.type === 'scvContractInstance' && tx.id === 'pay-bo') {
          key = footprint;
          storage = Object.fromEntries(val.value.storage.map(item => [scValToNative(item.key)[0], item.val]));
        }
        if (key) entries.set(key.toXdr('base64'), row.toXdr('base64'));
      }
    }

    function simulate(transaction) {
      const op = TransactionBuilder.fromXDR(transaction, Networks.TESTNET).operations[0].func.value;
      const name = op.functionName.toString();
      const args = op.args.map(x => scValToNative(x));
      const codes = { pay: 11, verify: 6, verify_price: 13 };
      if (name in codes && !(name === 'verify_price' && args[0] === e.caseId && args[1] === 108000000n)) {
        return { error: 'Error(Contract, #' + codes[name] + ')' };
      }
      let value = { summary: storage.State, orders: storage.Executions, executions: storage.Executions,
        balance: nativeToScVal(0n, {type:'i128'}), verify_price: nativeToScVal(true) }[name];
      if (name === 'claim') {
        const id = args[0];
        value = nativeToScVal({
          recipient: e.orders[id - 1].address, paid: id !== 3, amount: [3000037500n, 3000000000n, 0n][id - 1]
        }, {type:{recipient:['symbol','address'],paid:['symbol','bool'],amount:['symbol','i128']}});
      }
      return { results: [{ xdr: value.toXdr('base64') }] };
    }

    globalThis.fetch = async (_url, options) => {
      const {method, params} = JSON.parse(options.body);
      let result;
      if (method === 'getNetwork') result = { passphrase: Networks.TESTNET };
      else if (method === 'getTransaction') {
        const id = e.transactions.find(tx => tx.hash === params.hash).id;
        result = ['deploy', 'pay-bo'].includes(id) ? {status:'NOT_FOUND'} : receipts[id];
        if (id === 'fund' && mode === 'tamper') result = { ...result, ledger: result.ledger + 1 };
      } else if (method === 'getLedgerEntries') {
        result = { entries: mode === 'reset' ? [] : params.keys.map(key => ({ key, xdr: entries.get(key) })) };
      } else if (method === 'simulateTransaction') result = simulate(params.transaction);
      else return Response.json({error:{message:'Unexpected method ' + method}});
      return Response.json({ result });
    };
    await import('./scripts/verify.mjs');
  `;
  return spawnSync(process.execPath, ['--input-type=module', '-e', program, mode], {
    cwd: new URL('../', import.meta.url),
    encoding: 'utf8',
    timeout: 30_000,
  });
}

test('expired receipts still allow independent state checks but never a full pass', () => {
  const { status, stdout, stderr } = run('partial');
  assert.equal(status, 2, stderr);
  assert.match(stderr, /14\/16 verified\. Missing: deploy, pay-bo/);
  assert.match(stderr, /--offline public\/testnet-receipts.json/);
  assert.match(stdout, /Live state verified/);
  assert.doesNotMatch(stdout, /16 successful receipts/);
});

test('missing contract instance after a reset is a state failure, even with partial history', () => {
  const { status, stdout, stderr } = run('reset');
  assert.equal(status, 1, stderr);
  assert.match(stderr, /Live state verification failed: Contract instance absent/);
  assert.doesNotMatch(stdout, /Live state verified/);
});

test('an available but contradictory receipt is never excused by another missing receipt', () => {
  const { status, stdout, stderr } = run('tamper');
  assert.equal(status, 1, stderr);
  assert.match(stderr, /AssertionError.*fund/);
  assert.doesNotMatch(stderr, /Partial RPC receipt coverage/);
  assert.doesNotMatch(stdout, /Live state verified/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as sdk from '@stellar/stellar-sdk';
import { verifyLedger } from '../public/live.js';

const { Asset, Address, Networks, StrKey, TransactionBuilder, nativeToScVal, xdr } = sdk;
import { readFileSync } from 'node:fs';
const fixture = JSON.parse(readFileSync(new URL('../public/evidence.json', import.meta.url)));
const { receipts } = JSON.parse(
  readFileSync(new URL('../public/testnet-receipts.json', import.meta.url)),
);
const { accounts, contract, assets } = fixture;

function serializeEntry(key, i) {
  const obj = xdr.LedgerKey.fromXdr(key, 'base64');
  if (obj.type === 'contractData') {
    const entry = new xdr.ContractDataEntry({
      ext: xdr.ExtensionPoint.v0(),
      ...obj.value,
      val: xdr.ScVal.scvContractInstance(
        new xdr.ScContractInstance({
          executable: xdr.ContractExecutable.contractExecutableWasm(new xdr.Hash(fixture.wasmHash)),
          storage: null,
        }),
      ),
    });
    return { key, xdr: xdr.LedgerEntryData.contractData(entry).toXdr('base64') };
  }
  const line = new xdr.TrustLineEntry({
    ...obj.value,
    balance: [1_080_013_500_000n, 3_000_000_000n, 0n, 0n, 100_000_000_000n, 0n][i],
    limit: 1_000_000_000_000_000n,
    flags: 1,
    ext: xdr.TrustLineEntryExt.v0(),
  });
  return { key, xdr: xdr.LedgerEntryData.trustline(line).toXdr('base64') };
}

function transfer(id, mode) {
  const funding = id === 'fund';
  const sponsor = mode === 'wrong-sponsor' ? accounts.broker : accounts.sponsor;
  const vault = mode === 'wrong-vault' ? accounts.ada : contract;
  const bo = mode === 'wrong-payee' ? accounts.chi : accounts.bo;
  const [from, to, amount] = funding
    ? [sponsor, vault, 6_000_037_500n]
    : id === 'pay-ada'
      ? [contract, accounts.ada, 3_000_037_500n]
      : [contract, bo, 3_000_000_000n];
  const short = funding ? mode === 'fund-short' : mode === 'short';
  return new xdr.ContractEvent({
    ext: xdr.ExtensionPoint.v0(),
    type: xdr.ContractEventType.contract,
    contractId: new xdr.ContractId(StrKey.decodeContract(assets.THKD.contract)),
    body: xdr.ContractEventBody.v0(
      new xdr.ContractEventV0({
        topics: [
          xdr.ScVal.scvSymbol('transfer'),
          new Address(from).toScVal(),
          new Address(to).toScVal(),
        ],
        data: nativeToScVal(short ? amount - 1n : amount, { type: 'i128' }),
      }),
    ),
  }).toXdr('base64');
}
function view(transaction, mode) {
  const tx = TransactionBuilder.fromXDR(transaction, Networks.TESTNET);
  assert.equal(tx.signatures.length, 0);
  const fn = tx.operations[0].func.value;
  const method = fn.functionName.toString();
  const target = Address.fromScAddress(fn.contractAddress).toString();
  if (method === 'balance') {
    assert.equal(target, assets.THKD.contract);
    assert.deepEqual(fn.args.map((x) => sdk.scValToNative(x)), [contract]);
    if (mode === 'vault-unavailable') return null;
    return nativeToScVal(mode === 'vault-dust' ? 1n : 0n, { type: 'i128' }).toXdr('base64');
  }
  assert.equal(target, contract);
  assert.ok(['summary', 'orders', 'executions', 'claim'].includes(method));
  const state = {
    stage: 5,
    case_id: fixture.caseId,
    admin: accounts.admin,
    reviewer: accounts.reviewer,
    attested_price: mode === 'price-conflict' ? 108100000n : 108000000n,
    broker: accounts.broker,
    token: assets.THKD.contract,
    price: 107700000n,
    corrected: 108000000n,
    liability: 6_000_037_500n,
    paid: 6_000_037_500n,
    reserved: 0n,
  };
  const orders = fixture.orders.map((o) => ({
    id: o.id,
    recipient: o.address,
    units: o.id === 1 ? 1_000_012_500n : 1_000_000_000n,
    sell: o.side === 'sell',
    brokered: o.route === 'broker',
  }));
  if (method === 'executions' && mode === 'journal-conflict') orders[0].units--;
  const typed = (obj) =>
    nativeToScVal(obj, {
      type: Object.fromEntries(
        Object.entries(obj).map(([k, v]) => [
          k,
          [
            'symbol',
            typeof v === 'number'
              ? 'u32'
              : typeof v === 'boolean'
                ? 'bool'
                : typeof v === 'bigint'
                  ? 'i128'
                  : k === 'case_id'
                    ? 'string'
                    : 'address',
          ],
        ]),
      ),
    });
  if (method === 'claim') {
    assert.equal(fn.args.length, 1);
    assert.equal(fn.args[0].type, 'scvU32');
    const id = sdk.scValToNative(fn.args[0]);
    if (mode === 'claim-unavailable' && id === 2) return null;
    const claim = {
      recipient: orders[id - 1].recipient,
      amount: [3_000_037_500n, 3_000_000_000n, 0n][id - 1],
      paid: id !== 3,
    };
    if (mode === 'ada-short' && id === 1) claim.amount--;
    if (mode === 'bo-unpaid' && id === 2) claim.paid = false;
    if (mode === 'bo-redirected' && id === 2) claim.recipient = accounts.chi;
    if (mode === 'chi-entitled' && id === 3) claim.amount = 1n;
    if (mode === 'chi-paid' && id === 3) claim.paid = true;
    return typed(claim).toXdr('base64');
  }
  return (method === 'summary' ? typed(state) : xdr.ScVal.scvVec(orders.map(typed))).toXdr('base64');
}

function envelope(id) {
  return receipts[id].envelopeXdr;
}

// Real SDK/XDR round trips, with only HTTP replaced.
function client(mode = '') {
  return async (url, request) => {
    if (url.startsWith('https://horizon-testnet.stellar.org/transactions/')) {
      if (mode === 'expired') return { status: 404, ok: false };
      assert.ok(mode.startsWith('archive'));
      const [, hash, op] = new URL(url).pathname.split('/').slice(1);
      const tx = fixture.transactions.find((t) => t.hash === hash);
      const funding = tx.id === 'fund';
      const recipient = funding ? contract : tx.id === 'pay-ada' ? accounts.ada : accounts.bo;
      const fundingAmount = mode === 'archive-fund-short' ? '600.0037499' : '600.0037500';
      const boAmount = mode === 'archive-short' ? '299.9999999' : '300.0000000';
      const amount = funding ? fundingAmount : tx.id === 'pay-ada' ? '300.0037500' : boAmount;
      if (op === 'operations' && funding && mode === 'archive-fund-missing') return { status: 404 };
      return {
        ok: true,
        json: async () =>
          op === 'operations'
            ? {
                _embedded: {
                  records: [
                    {
                      transaction_hash: hash,
                      transaction_successful: true,
                      type: 'invoke_host_function',
                      asset_balance_changes: [
                        {
                          type: 'transfer',
                          asset_code: 'THKD',
                          asset_issuer: accounts.issuer,
                          from: funding ? accounts.sponsor : contract,
                          to: recipient,
                          amount,
                        },
                      ],
                    },
                  ],
                },
              }
            : {
                hash,
                ledger: tx.ledger,
                successful: true,
                created_at: tx.at,
                envelope_xdr: envelope(tx.id),
              },
      };
    }
    assert.equal(url, 'https://soroban-testnet.stellar.org');
    const { method, params } = JSON.parse(request.body);
    let result;
    if (mode === 'offline') throw Error('network offline');
    if (method === 'getNetwork')
      result = {
        passphrase: mode === 'wrong-network' ? Networks.PUBLIC : Networks.TESTNET,
        protocolVersion: 30,
      };
    else if (method === 'getLedgerEntries') result = { entries: params.keys.map(serializeEntry) };
    else if (method === 'simulateTransaction') result = { results: [{ xdr: view(params.transaction, mode) }] };
    else if (method === 'getTransaction') {
      const tx = fixture.transactions.find((t) => t.hash === params.hash);
      const missing = tx.id === 'fund' && ['fund-missing', 'wrong-payee'].includes(mode);
      result =
        mode === 'expired' || mode.startsWith('archive')
          ? { status: 'NOT_FOUND' }
          : {
              status: 'SUCCESS',
              txHash: tx.hash,
              createdAt: Date.parse(tx.at) / 1000,
              ledger: tx.ledger,
              envelopeXdr: envelope(
                mode === 'fake-approval' && tx.id === 'accept'
                  ? 'propose'
                  : mode === 'fake-setup' && tx.id === 'issue'
                    ? 'accounts'
                    : tx.id,
              ),
              ...(mode === 'captured'
                ? { resultMetaXdr: receipts[tx.id].resultMetaXdr }
                : { events: { contractEventsXdr: missing ? [] : [[transfer(tx.id, mode)]] } }),
            };
    } else throw Error('Unexpected method ' + method);
    return { ok: true, json: async () => ({ result: { ...result, latestLedger: 123 } }) };
  };
}

test('Read-only verifier checks funding, payouts, claims, orders, vault and trustlines with SDK XDR', async () => {
  const updates = [];
  const report = await verifyLedger(fixture, {
    sdk,
    fetch: client(),
    onResult: (r) => updates.push(r.id),
  });
  assert.equal(report.status, 'verified', JSON.stringify(report.results));
  assert.equal(report.ledger, 123);
  assert.deepEqual(updates.sort(), [
    'balances',
    'contract',
    'network',
    'payments',
    'settlement',
    'transactions',
  ]);
});
test('Captured Testnet metadata confirms all three transfers without an RPC events field', async () => {
  const report = await verifyLedger(fixture, { sdk, fetch: client('captured') });
  assert.equal(report.status, 'verified', JSON.stringify(report.results));
  assert.match(report.results.find((r) => r.id === 'payments').detail, /Three THKD/);
});
test('Contradictory claim details and residual vault funds fail despite an accurate summary', async () => {
  for (const mode of ['ada-short', 'bo-unpaid', 'bo-redirected', 'chi-entitled', 'chi-paid', 'vault-dust']) {
    const report = await verifyLedger(fixture, { sdk, fetch: client(mode) });
    const id = mode === 'vault-dust' ? 'balances' : 'settlement';
    assert.equal(report.results.find((r) => r.id === id).status, 'mismatch', mode);
    assert.equal(report.status, 'mismatch', mode);
  }
});
test('A successful fund call requires an exact transfer from the sponsor to the vault', async () => {
  for (const mode of ['wrong-sponsor', 'wrong-vault', 'fund-short', 'archive-fund-short']) {
    const report = await verifyLedger(fixture, { sdk, fetch: client(mode) });
    assert.equal(report.results.find((r) => r.id === 'payments').status, 'mismatch', mode);
    assert.equal(report.results.find((r) => r.id === 'transactions').status, 'verified', mode);
  }
});
test('Unavailable claims, vault or transfer details give partial results', async () => {
  for (const [mode, id] of [
    ['claim-unavailable', 'settlement'],
    ['vault-unavailable', 'balances'],
    ['fund-missing', 'payments'],
    ['archive-fund-missing', 'payments'],
  ]) {
    const report = await verifyLedger(fixture, { sdk, fetch: client(mode) });
    assert.equal(report.results.find((r) => r.id === id).status, 'partial', mode);
    assert.equal(report.status, 'partial', mode);
  }
});
test('Missing RPC history is partial, offline is unavailable, other network is a mismatch', async () => {
  for (const [mode, expected] of [
    ['expired', 'partial'],
    ['offline', 'unavailable'],
    ['wrong-network', 'mismatch'],
  ]) {
    const report = await verifyLedger(fixture, { sdk, fetch: client(mode) });
    assert.equal(report.status, expected, mode);
  }
});
test('Archived receipts require the exact transfer, including the last stroop', async () => {
  const report = await verifyLedger(fixture, { sdk, fetch: client('archive') });
  assert.equal(report.status, 'verified', JSON.stringify(report.results));
  assert.match(report.results.find((r) => r.id === 'transactions').detail, /Horizon/);
  const short = await verifyLedger(fixture, { sdk, fetch: client('archive-short') });
  assert.equal(short.results.find((r) => r.id === 'payments').status, 'mismatch');
});
test('Reject a different execution journal, reviewer price or payout short by one stroop', async () => {
  for (const [mode, id] of [
    ['journal-conflict', 'settlement'],
    ['price-conflict', 'settlement'],
    ['short', 'payments'],
  ]) {
    const report = await verifyLedger(fixture, { sdk, fetch: client(mode) });
    assert.equal(report.results.find((r) => r.id === id).status, 'mismatch', mode);
  }
});
test('A transfer to Chi instead of Bo fails even if the earlier funding event is unavailable', async () => {
  const report = await verifyLedger(fixture, { sdk, fetch: client('wrong-payee') });
  assert.equal(report.results.find((r) => r.id === 'payments').status, 'mismatch');
});
test('Replacing administrator approval with a broker proposal fails the receipt check', async () => {
  const report = await verifyLedger(fixture, { sdk, fetch: client('fake-approval') });
  assert.equal(report.results.find((r) => r.id === 'transactions').status, 'mismatch');
});
test('Detect tampered identities, prices, SDK asset IDs, duplicate hashes and Wasm', async () => {
  for (const [change, id] of [
    [
      (e) => {
        e.orders[0].units = 10000;
      },
      'settlement',
    ],
    [
      (e) => {
        e.orders[1].side = 'buy';
        e.orders[2].side = 'sell';
      },
      'settlement',
    ],
    [
      (e) => {
        e.orders[1].name = 'Chi';
        e.orders[2].name = 'Bo';
      },
      'settlement',
    ],
    [
      (e) => {
        e.transactions.shift();
      },
      'evidence',
    ],
    [
      (e) => {
        e.price = 10.79;
      },
      'evidence',
    ],
    [
      (e) => {
        e.assets.THKD.contract = e.assets.FUND.contract;
      },
      'evidence',
    ],
    [
      (e) => {
        e.transactions[1].hash = e.transactions[0].hash;
      },
      'evidence',
    ],
    [
      (e) => {
        e.wasmHash = 'cc'.repeat(32);
      },
      'contract',
    ],
    [
      (e) => {
        e.transactions[0].ledger += 1;
      },
      'transactions',
    ],
  ]) {
    const fake = structuredClone(fixture);
    change(fake);
    const report = await verifyLedger(fake, { sdk, fetch: client() });
    assert.equal(report.results.find((r) => r.id === id)?.status, 'mismatch', id);
  }
});

test('A real hash with an unrelated signed issuance envelope cannot pass verification', async () => {
  const result = await verifyLedger(fixture, { sdk, fetch: client('fake-setup') });
  assert.equal(result.status, 'mismatch');
});
test('Refuse tampering with the recorded timeline and the exact negative test requests', async () => {
  for (const alter of [
    (e) => {
      e.snapshots[6].owed = 0;
    },
    (e) => {
      e.snapshots[6].boTrustline = true;
    },
    (e) => {
      e.snapshots[0].sponsorTHKD += 50;
    },
    (e) => {
      e.snapshots[1].ledger = 0;
    },
    (e) => {
      e.checks[1].transaction = e.checks[2].transaction;
    },
    (e) => {
      e.checks[6].error = 'Error(Contract, #10)';
    },
    (e) => {
      e.checks.find((c) => c.id === 'wrong_date').transaction =
        e.checks.find((c) => c.id === 'wrong_price').transaction;
    },
    (e) => {
      e.checks.find((c) => c.id === 'shared_omission').transaction =
        e.checks.find((c) => c.id === 'omission').transaction;
    },
    (e) => {
      e.accounts.reviewer = e.accounts.broker;
    },
    (e) => {
      e.caseId = e.caseId.replace('/R1', '/R2');
    },
    (e) => {
      e.checks.length = 0;
    },
    (e) => {
      e.accounts.admin = e.accounts.sponsor;
    },
    (e) => {
      e.transactions.push({ ...e.transactions.at(-1), id: 'also', hash: '1'.repeat(64) });
    },
  ]) {
    const e = structuredClone(fixture);
    alter(e);
    let calls = 0;
    const result = await verifyLedger(e, {
      sdk,
      fetch: async () => {
        calls++;
        throw Error('No network needed');
      },
    });
    assert.equal(result.status, 'mismatch', String(alter));
    assert.equal(calls, 0);
  }
});

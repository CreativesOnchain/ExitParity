import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as sdk from '@stellar/stellar-sdk';
import { verifyLedger } from '../public/live.js';

const { Asset, Address, Networks, StrKey, TransactionBuilder, nativeToScVal, xdr } = sdk;
const accounts = Object.fromEntries(
  ['ada', 'bo', 'chi', 'admin', 'broker', 'issuer', 'sponsor'].map((name, i) => [
    name,
    StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(i + 1)),
  ]),
);
const contract = StrKey.encodeContract(new Uint8Array(32).fill(8));
const assets = Object.fromEntries(
  ['THKD', 'FUND'].map((code) => [
    code,
    {
      issuer: accounts.issuer,
      contract: new Asset(code, accounts.issuer).contractId(Networks.TESTNET),
    },
  ]),
);
const fixture = {
  network: 'testnet',
  rpc: 'https://ignored.invalid/',
  stage: 'complete',
  price: 10.77,
  correctedPrice: 10.8,
  contract,
  assets,
  accounts,
  caseId: 'EP/FUND/A-HKD/2016-02-23',
  wasmHash: 'ab'.repeat(32),
  orders: ['ada', 'bo', 'chi'].map((name, index) => ({
    id: index + 1,
    name: ['Ada', 'Bo', 'Chi'][index],
    address: accounts[name],
    units: 10000,
    route: index ? 'broker' : 'direct',
    side: index === 2 ? 'buy' : 'sell',
  })),
  transactions: [
    'accounts',
    'issue',
    'redeem',
    'token',
    'shares',
    'wasm',
    'deploy',
    'propose',
    'accept',
    'correct',
    'fund',
    'pay-ada',
    'restore',
    'pay-bo',
  ].map((id, i) => ({
    id,
    hash: (i + 1).toString(16).repeat(64),
    ledger: 5 + i,
  })),
};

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
    balance: [108000n, 300n, 0n, 0n, 10000n][i] * 10000000n,
    limit: 1_000_000_000_000_000n,
    flags: 1,
    ext: xdr.TrustLineEntryExt.v0(),
  });
  return { key, xdr: xdr.LedgerEntryData.trustline(line).toXdr('base64') };
}

function payout(to) {
  return new xdr.ContractEvent({
    ext: xdr.ExtensionPoint.v0(),
    type: xdr.ContractEventType.contract,
    contractId: new xdr.ContractId(StrKey.decodeContract(assets.THKD.contract)),
    body: xdr.ContractEventBody.v0(
      new xdr.ContractEventV0({
        topics: [
          xdr.ScVal.scvSymbol('transfer'),
          new Address(contract).toScVal(),
          new Address(to).toScVal(),
        ],
        data: nativeToScVal(3_000_000_000n, { type: 'i128' }),
      }),
    ),
  }).toXdr('base64');
}
function view(transaction) {
  const tx = TransactionBuilder.fromXDR(transaction, Networks.TESTNET);
  assert.equal(tx.signatures.length, 0);
  const method = tx.operations[0].func.value.functionName.toString();
  assert.ok(['summary', 'orders'].includes(method));
  const state = {
    stage: 5,
    case_id: fixture.caseId,
    admin: accounts.admin,
    broker: accounts.broker,
    token: assets.THKD.contract,
    price: 107700000n,
    corrected: 108000000n,
    liability: 6000000000n,
    paid: 6000000000n,
    reserved: 0n,
  };
  const orders = fixture.orders.map((o) => ({
    id: o.id,
    recipient: o.address,
    units: 10000n,
    sell: o.side === 'sell',
    brokered: o.route === 'broker',
  }));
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
  return (method === 'orders' ? xdr.ScVal.scvVec(orders.map(typed)) : typed(state)).toXdr('base64');
}

function envelope(id) {
  const { admin, broker, sponsor, ada, issuer } = accounts;
  const role = { propose: broker, accept: admin, correct: admin, fund: sponsor, redeem: sponsor };
  if (!role[id]) return;
  const tx = new sdk.TransactionBuilder(new sdk.Account(role[id], '0'), {
    fee: '100',
    networkPassphrase: Networks.TESTNET,
  });
  if (id === 'redeem') {
    tx.addOperation(
      sdk.Operation.payment({
        source: ada,
        asset: new Asset('FUND', issuer),
        destination: issuer,
        amount: '10000',
      }),
    ).addOperation(
      sdk.Operation.payment({
        asset: new Asset('THKD', issuer),
        destination: ada,
        amount: '107700',
      }),
    );
  } else {
    const orders = fixture.orders.map((o) =>
      nativeToScVal(
        {
          id: o.id,
          recipient: o.address,
          units: 10000n,
          sell: o.side === 'sell',
          brokered: o.route === 'broker',
        },
        { type: { id: ['symbol', 'u32'] } },
      ),
    );
    const args =
      id === 'correct'
        ? [nativeToScVal(108000000n)]
        : id === 'fund'
          ? [new Address(sponsor).toScVal(), nativeToScVal(6000000000n)]
          : [nativeToScVal(107700000n), xdr.ScVal.scvVec(orders)];
    tx.addOperation(new sdk.Contract(contract).call(id, ...args));
  }
  return tx.setTimeout(30).build().toXDR();
}

// Real SDK/XDR round trips, with only HTTP replaced.
function client(mode = '') {
  return async (url, request) => {
    if (url.startsWith('https://horizon-testnet.stellar.org/transactions/')) {
      if (mode === 'expired') return { status: 404, ok: false };
      assert.ok(mode.startsWith('archive'));
      const [, hash, op] = new URL(url).pathname.split('/').slice(1);
      const tx = fixture.transactions.find((t) => t.hash === hash);
      const recipient = tx.id === 'pay-ada' ? accounts.ada : accounts.bo;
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
                          from: contract,
                          to: recipient,
                          amount: mode === 'archive-short' ? '299.9999999' : '300.0000000',
                        },
                      ],
                    },
                  ],
                },
              }
            : { hash, ledger: tx.ledger, successful: true, envelope_xdr: envelope(tx.id) },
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
    else if (method === 'simulateTransaction') result = { results: [{ xdr: view(params.transaction) }] };
    else if (method === 'getTransaction') {
      const tx = fixture.transactions.find((t) => t.hash === params.hash);
      const recipient =
        tx.id === 'pay-ada' ? accounts.ada : mode === 'wrong-payee' ? accounts.chi : accounts.bo;
      result =
        mode === 'expired' || mode.startsWith('archive')
          ? { status: 'NOT_FOUND' }
          : {
              status: 'SUCCESS',
              txHash: tx.hash,
              ledger: tx.ledger,
              envelopeXdr: envelope(mode === 'fake-approval' && tx.id === 'accept' ? 'propose' : tx.id),
              events: { contractEventsXdr: [[payout(recipient)]] },
            };
    } else throw Error('Unexpected method ' + method);
    return { ok: true, json: async () => ({ result: { ...result, latestLedger: 123 } }) };
  };
}

test('Read-only verifier checks both events, book, ledger and trustlines with SDK XDR', async () => {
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
test('A transfer to Chi instead of Bo fails despite a successful transaction status', async () => {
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

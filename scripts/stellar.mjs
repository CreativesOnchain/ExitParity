// Wire format of the fixed, public Testnet teaching case. No key material here.
import {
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
} from '@stellar/stellar-sdk';
import { setTimeout as sleep } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

export const RPC = 'https://soroban-testnet.stellar.org';
export const NETWORK = Networks.TESTNET;
export const CASE = 'EP/FUND/A-HKD/2016-02-23/R1';
export const SCALE = 10_000_000n;
export const ORIGINAL = 107_700_000n;
export const CORRECTED = 108_000_000n;
export const STAGES = [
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
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const quantity = (amount) => Number(amount) / Number(SCALE);
export const money = (amount) => nativeToScVal(BigInt(amount), { type: 'i128' });
export const ident = (id) => nativeToScVal(id, { type: 'u32' });
export const address = (a) => new Address(a).toScVal();
export const call = (contract, fn, ...args) => new Contract(contract).call(fn, ...args);
export const asset = (accounts, code) => new Asset(code, accounts.issuer);
export const shares = (accounts, code) => asset(accounts, code).contractId(NETWORK);

export function ordersFor(accounts) {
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

export function orderVector(orders) {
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

export async function jsonRequest(url, options = {}) {
  for (let n = 1; ; n++) {
    try {
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(25_000) });
      const text = await response.text();
      if (!response.ok) {
        const error = new Error(
          'HTTP ' + response.status + ' from ' + new URL(url).host + ': ' + text.slice(0, 240),
        );
        error.permanent = response.status < 500 && response.status !== 429 && response.status !== 408;
        throw error;
      }
      return JSON.parse(text);
    } catch (error) {
      if (error.permanent || n === 4) throw error;
      await sleep(800 * 2 ** n);
    }
  }
}

export async function rpcCall(method, params) {
  const data = await jsonRequest(RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (data.error) throw new Error(method + ' ' + JSON.stringify(data.error).slice(0, 800));
  return data.result;
}

export async function requireTestnet() {
  const info = await rpcCall('getNetwork');
  assert.equal(info.passphrase, NETWORK, 'ExitParity runner supports Stellar Testnet only');
}

const accountId = (key) => Keypair.fromPublicKey(key).xdrPublicKey();
export async function accountFor(key) {
  const k = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: accountId(key) }));
  const r = await rpcCall('getLedgerEntries', { keys: [k.toXdr('base64')] });
  if (!r.entries?.length) return null;
  const entry = xdr.LedgerEntryData.fromXdr(r.entries[0].xdr, 'base64');
  return new Account(key, entry.value.seqNum.toString());
}

export async function buildTx(signer, ops) {
  const acct = await accountFor(signer);
  if (!acct) throw new Error('Missing Testnet account ' + signer);
  const b = new TransactionBuilder(acct, { fee: '10000', networkPassphrase: NETWORK });
  for (const op of ops) b.addOperation(op);
  return b.setTimeout(180).build();
}

export async function simulate(tx, mode = 'record') {
  return rpcCall('simulateTransaction', { transaction: tx.toXDR(), authMode: mode });
}
export function resultOf(simulation) {
  if (simulation.error) throw new Error(simulation.error);
  return scValToNative(xdr.ScVal.fromXdr(simulation.results[0].xdr, 'base64'));
}

export async function read(e, method, ...args) {
  const tx = await buildTx(e.accounts.sponsor, [call(e.contract, method, ...args)]);
  return resultOf(await simulate(tx));
}

export async function balances(accounts) {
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

import { challenge } from './challenge.js?v=signed1';
import { reviewCorrection } from './reconcile.js';

// The only files eligible for an RPC check are these public, fictional rows.
// All customer labels, batch IDs, controls and journals stay in the browser.
const BOOK = 'EP-STELLAR';
const HEADER = 'book,id,customer,route,side,units,nav';
const CONTROL_HEADER = 'book,sales_count,buys_count,sales_units,buys_units,nav';
const CASE_ID = 'EP/FUND/A-HKD/2016-02-23/R1';

// A matched local file can still use a price the reviewer never approved.
// Tie the exported decision to the current input and both live outcomes.
export function stellarReview(e, files, revisedNav, check) {
  const report = reviewCorrection(files, revisedNav);
  const result = check ?? { status: 'unchecked' };
  const consistent = report.checks.ok && report.revisedNav === '10.80' &&
    candidate(e, files, revisedNav) && result.status === 'matched' &&
    result.book?.accepted && result.price?.accepted;
  return {
    ...report,
    decision: consistent ? report.decision : 'Hold',
    stellar: {
      scope: 'Read-only Stellar Testnet simulation. No signature or payment.',
      contract: e.contract, caseId: e.caseId,
      status: result.status, orders: result.book ?? null, price: result.price ?? null,
    },
  };
}
const DEMO = [
  ['Ada', 'direct', 'sell', 10000.125],
  ['Bo', 'broker', 'sell', 10000],
  ['Chi', 'broker', 'buy', 10000],
];

function demoRows(e, swap) {
  if (e?.network !== 'testnet' || e.caseId !== CASE_ID || e.price !== 10.77 ||
      e.correctedPrice !== 10.8 || e.orders?.length !== DEMO.length) return null;
  const rows = [];
  for (const [i, [name, route, side, units]] of DEMO.entries()) {
    const o = e.orders[i];
    const address = e.accounts?.[name.toLowerCase()];
    if (!address || o?.id !== i + 1 || o.name !== name || o.address !== address ||
        o.units !== units || o.route !== route || o.side !== side) return null;
    const flipped = side === 'sell' ? 'buy' : 'sell';
    rows.push({ id: o.id, name, route, side: swap && route === 'broker' ? flipped : side, units, address });
  }
  return rows;
}

function orderFile(rows, price) {
  return [HEADER, ...rows.map((o) =>
    [BOOK, o.id, o.name, o.route, o.side, o.units, price].join(','),
  )].join('\n');
}

export function stellarFiles(e) {
  const rows = demoRows(e, false);
  if (!rows) throw Error('The three public example orders are unavailable.');
  const orders = orderFile(rows, e.price);
  const controls = CONTROL_HEADER + '\n' +
    [BOOK, 1, 1, rows[1].units, rows[2].units, e.price].join(',');
  return { orders, controls, approved: orders, executions: orders };
}

export function swappedFiles(e) {
  return { ...stellarFiles(e), orders: orderFile(demoRows(e, true), e.price) };
}

// Parse using the same exact decimal logic as the local report. Only allow
// known demo choices. Rebuild RPC arguments from the public manifest so no
// pasted value or arbitrary CSV field is ever forwarded to Stellar.
function candidate(e, files, revisedNav) {
  if (!files || !demoRows(e, false)) return null;
  const allowed = stellarFiles(e);
  if (Object.keys(files).some((key) => !Object.hasOwn(allowed, key))) return null;
  for (const key of ['approved', 'executions', 'controls']) {
    if (typeof files[key] !== 'string' || files[key].replaceAll('\r\n', '\n').trim() !== allowed[key])
      return null;
  }
  const report = reviewCorrection(files, String(revisedNav));
  const { rows, metrics, controlsMatch } = report.checks;
  if (report.reason || !controlsMatch || metrics.book !== BOOK ||
      !['10.80', '10.81'].includes(report.revisedNav) || rows.length !== DEMO.length) return null;
  const orders = demoRows(e, rows[1].side === 'buy');
  if (!rows.every((r, i) => {
    const o = orders[i];
    return r.id === o.id && r.customer === o.name && r.route === o.route &&
      r.side === o.side && String(r.units) === String(o.units);
  })) return null;
  return {
    accounts: { admin: e.accounts.admin },
    contract: e.contract,
    caseId: CASE_ID,
    price: e.price,
    correctedPrice: report.revisedNav === '10.81' ? '10.81' : '10.80',
    orders,
  };
}

function outcome(result, refusal) {
  if (!Number.isSafeInteger(result.ledger) || result.ledger < 1 ||
      (!result.accepted && result.number !== refusal)) return null;
  return {
    accepted: result.accepted,
    number: result.accepted ? null : refusal,
    ledger: result.ledger,
  };
}

export async function checkSigned(e, files, revisedNav, options = {}) {
  const input = candidate(e, files, revisedNav);
  if (!input) return {
    status: 'local', book: null, price: null,
    detail: 'No data sent. Restore the Stellar example or swap its buyer and seller. Use 10.80 or 10.81.',
  };
  const [book, price] = await Promise.all([
    challenge(input, 'original', options).then((r) => outcome(r, 6)).catch(() => null),
    challenge(input, 'verify_price', options).then((r) => outcome(r, 13)).catch(() => null),
  ]);
  if (!book || !price) return {
    status: 'unavailable', book, price,
    detail: 'Stellar Testnet could not confirm both checks. Try again. No payment was made.',
  };
  if ((book.accepted && input.orders[1].side !== 'sell') ||
      (price.accepted && input.correctedPrice !== '10.80')) return {
    status: 'unavailable', book, price,
    detail: 'The contract accepted a change to the published example. Check the contract and receipts.',
  };
  const reasons = [];
  if (!book.accepted) reasons.push('The orders differ from the signed trades (#6).');
  if (!price.accepted) reasons.push('The price differs from the signed correction (#13).');
  if (reasons.length) return { status: 'rejected', book, price, detail: reasons.join(' ') };
  return {
    status: 'matched', book, price,
    detail: 'The contract confirmed all three orders and the corrected price. No payment was made.',
  };
}

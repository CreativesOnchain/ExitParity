// Local rehearsal for one fund/class/day and one broker. These four inputs
// model distinct records. Callers must obtain them independently in practice.
// No signatures, RPC requests, browser storage, or customer data are required.

const ORDER_HEADER = 'book,id,customer,route,side,units,nav';
const CONTROL_HEADER = 'book,sales_count,buys_count,sales_units,buys_units,nav';
const MAX_ROWS = 16;
const ATOMS = 100_000n;
const MAX_UNITS = 999_999_999n;

const original = [
  ORDER_HEADER,
  'EP-001,1,Ada,direct,sell,10000,10.77',
  'EP-001,2,Bo,broker,sell,10000,10.77',
  'EP-001,3,Chi,broker,buy,10000,10.77',
  'EP-001,4,Dee,broker,sell,4000,10.77',
  'EP-001,5,Eli,broker,buy,4000,10.77',
];
const approved = original.join('\n');
const shortened = original.slice(0, -2).join('\n');
// Intentionally independent of the incoming rows, never calculated from them.
const controls = CONTROL_HEADER + '\nEP-001,2,2,14000,14000,10.77';
// These are static fictional snapshots. Editing any one text area leaves the
// other inputs untouched. No missing journal is inferred from the other files.
const sample = (orders, changes = {}) =>
  Object.freeze({ orders, controls, approved, executions: approved, ...changes });
const fractional = approved
  .replaceAll('10000', '10000.00001')
  .replaceAll('10.77', '1.123456');

export const reconciliationSamples = Object.freeze({
  clean: sample(approved),
  missing: sample(shortened),
  shared: sample(shortened, {
    controls: CONTROL_HEADER + '\nEP-001,1,1,10000,10000,10.77',
    approved: shortened,
  }),
  fractional: sample(fractional, {
    controls: CONTROL_HEADER + '\nEP-001,2,2,14000.00001,14000.00001,1.123456',
    approved: fractional,
    executions: fractional,
  }),
  swap: sample(
    approved.replace('Bo,broker,sell', 'Bo,broker,buy').replace('Chi,broker,buy', 'Chi,broker,sell'),
  ),
  duplicate: sample(approved + '\n' + original[2]),
  malformed: sample(approved.replace('sell,4000', 'sell,4.000001')),
});

// Strict CSV subset. Fields are single tokens with optional outer quotes.
// Embedded commas, line breaks, formulas and text outside those quotes fail.
function records(csv, header, name, max) {
  if (typeof csv !== 'string' || !csv.trim()) throw Error(name + ' is missing.');
  if (csv.length > 16_384) throw Error(name + ' is too large.');
  const lines = csv.trim().split(/\r\n?|\n/);
  const fields = (line) => line.split(',').map((part) => part.trim().replace(/^"([^"]*)"$/, '$1'));
  if (fields(lines[0]).join(',') !== header) throw Error(name + ' has an unexpected header.');
  if (lines.length < 2 || lines.length > max + 1)
    throw Error(name + ' needs ' + (max === 1 ? 'one data row.' : '1 to ' + max + ' orders.'));
  const width = header.split(',').length;
  return lines.slice(1).map((text, index) => {
    const cells = fields(text);
    const at = name + ', row ' + (index + 2);
    if (cells.length !== width || cells.some((v) => !v))
      throw Error(at + ' has extra or missing fields.');
    return { at, cells };
  });
}

function positive(text, max, label) {
  if (!/^[1-9]\d*$/.test(text) || Number(text) > max)
    throw Error(label + ' must be a whole number from 1 to ' + max + '.');
  return Number(text);
}

// Parse whole shares and their five-place fraction separately. Quantities
// never pass through a binary floating-point representation for arithmetic.
function shareAtoms(text, label, count = 1) {
  const limit = BigInt(count) * MAX_UNITS;
  if (!/^(0|[1-9]\d{0,10})(?:\.\d{1,5})?$/.test(text))
    throw Error(label + ' must be a positive quantity with up to five decimal places.');
  const [whole, fraction = ''] = text.split('.');
  const value = BigInt(whole) * ATOMS + BigInt(fraction.padEnd(5, '0'));
  if (value < BigInt(count) || value > limit * ATOMS)
    throw Error(label + ' must allow 0.00001 to ' + MAX_UNITS + ' units per order.');
  return value;
}

// Preserve the integer API for whole quantities. The largest aggregate is
// under 16 billion whole shares. Fractional output stays exact decimal text.
function shareValue(value) {
  if (value % ATOMS === 0n) return Number(value / ATOMS);
  const amount = value < 0n ? -value : value;
  const fraction = String(amount % ATOMS).padStart(5, '0').replace(/0+$/, '');
  return (value < 0n ? '-' : '') + String(amount / ATOMS) + '.' + fraction;
}

function unitTotals(sales, buys) {
  return {
    salesUnits: shareValue(sales),
    buysUnits: shareValue(buys),
    netUnits: shareValue(buys - sales),
  };
}

function identifier(text, label) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/.test(text))
    throw Error(label + ' must be a short fictional ID without spaces.');
  return text;
}

// Canonicalize by decimal digits. No price passes through floating point.
function price(text, at) {
  if (!/^(0|[1-9]\d{0,8})(?:\.\d{1,7})?$/.test(text) || !/[1-9]/.test(text))
    throw Error(at + ' needs a positive NAV with up to seven decimal places.');
  const [whole, fraction = ''] = text.split('.');
  return whole + '.' + fraction.replace(/0+$/, '').padEnd(2, '0');
}

function readBook(csv, name) {
  const ids = new Set();
  const customers = new Set();
  let book, nav;
  const rows = records(csv, ORDER_HEADER, name, MAX_ROWS).map(({ at, cells }) => {
    const [batch, rawId, customer, route, side, quantity, rawNav] = cells;
    const id = positive(rawId, 4_294_967_295, at + ' order ID');
    identifier(batch, at + ' book');
    identifier(customer, at + ' customer');
    const value = price(rawNav, at);
    book ??= batch;
    nav ??= value;
    if (batch !== book || value !== nav) throw Error(at + ' mixes books or prices.');
    if (ids.has(id)) throw Error(at + ' has a duplicate order ID.');
    if (customers.has(customer.toLowerCase())) throw Error(at + ' has a duplicate customer.');
    ids.add(id);
    customers.add(customer.toLowerCase());
    if (!['broker', 'direct'].includes(route) || !['buy', 'sell'].includes(side))
      throw Error(at + ' needs a valid route and trade side.');
    if (route === 'direct' && side !== 'sell')
      throw Error(at + ' is a direct purchase outside the full-exit policy.');
    return { id, customer, route, side, units: shareAtoms(quantity, at + ' units') };
  });

  const sales = rows.filter((row) => row.route === 'broker' && row.side === 'sell');
  const buys = rows.filter((row) => row.route === 'broker' && row.side === 'buy');
  const total = (list) => list.reduce((sum, row) => sum + row.units, 0n);
  return {
    rows: rows.map((row) => ({ ...row, units: shareValue(row.units) })),
    metrics: {
      book,
      nav,
      salesCount: sales.length,
      buysCount: buys.length,
      ...unitTotals(total(sales), total(buys)),
    },
  };
}

function readControls(csv) {
  const [{ cells, at }] = records(csv, CONTROL_HEADER, 'Broker controls', 1);
  const [batch, sales, buys, sold, bought, rawNav] = cells;
  const book = identifier(batch, at + ' book');
  const nav = price(rawNav, at);
  const salesCount = positive(sales, MAX_ROWS, 'Sale count');
  const buysCount = positive(buys, MAX_ROWS, 'Purchase count');
  if (salesCount + buysCount >= MAX_ROWS)
    throw Error('The controls leave no room for a direct seller within the 16-row limit.');
  const salesUnits = shareAtoms(sold, 'Units sold', salesCount);
  const buysUnits = shareAtoms(bought, 'Units bought', buysCount);
  return { book, nav, salesCount, buysCount, ...unitTotals(salesUnits, buysUnits) };
}

function compareRows(actual, reference, source) {
  const differences = [];
  const byId = new Map(actual.map((row) => [row.id, row]));
  for (const locked of reference) {
    const row = byId.get(locked.id);
    if (!row) {
      differences.push('Order ' + locked.id + ' is missing from the incoming file.');
      continue;
    }
    for (const field of ['customer', 'route', 'side', 'units']) {
      if (locked[field] !== row[field])
        differences.push(
          'Order ' + row.id + ' ' + field + ' changed from ' + locked[field] + ' to ' + row[field] + '.',
        );
    }
    byId.delete(locked.id);
  }
  for (const id of byId.keys()) differences.push('Order ' + id + ' is absent from the ' + source + '.');
  if (!differences.length && actual.some((row, i) => row.id !== reference[i].id))
    differences.push('The rows are out of sequence. The contract compares the entire ordered book.');
  return differences;
}

function compareBook(incoming, other, source) {
  const differences = compareRows(incoming.rows, other.rows, source);
  if (incoming.metrics.book !== other.metrics.book) differences.push('Book IDs differ.');
  if (incoming.metrics.nav !== other.metrics.nav) differences.push('Original NAV values differ.');
  return differences;
}

export function reconcile(ordersCsv, controlsCsv, approvedCsv, executionsCsv) {
  const issues = [];
  function parse(read) {
    try {
      return read();
    } catch (error) {
      issues.push(error.message);
      return null;
    }
  }
  const incoming = parse(() => readBook(ordersCsv, 'Incoming file'));
  const expected = parse(() => readControls(controlsCsv));
  const reference = parse(() => readBook(approvedCsv, 'Reference file'));
  const journal = parse(() => readBook(executionsCsv, 'Execution journal'));
  const metrics = incoming?.metrics ?? null;
  const rows = incoming?.rows ?? [];
  const netZero = metrics?.netUnits === 0;
  if (!incoming || !expected || !reference || !journal)
    return {
      ok: false,
      status: 'invalid',
      netZero,
      controlsMatch: false,
      bookMatch: false,
      journalMatch: false,
      metrics,
      expected,
      issues,
      differences: [],
      rows,
    };

  const labels = {
    book: 'Book',
    nav: 'Original NAV',
    salesCount: 'Sale count',
    buysCount: 'Purchase count',
    salesUnits: 'Units sold',
    buysUnits: 'Units bought',
  };
  for (const [key, label] of Object.entries(labels)) {
    if (metrics[key] !== expected[key])
      issues.push(label + ' expected ' + expected[key] + ', received ' + metrics[key] + '.');
  }
  if (!netZero) issues.push('The broker book must net to zero for this correction policy.');
  if (!rows.some((row) => row.route === 'direct')) issues.push('A direct exit is required.');
  const controlsMatch = issues.length === 0;
  const differences = compareBook(incoming, reference, 'reference');
  const bookMatch = differences.length === 0;
  const journalDifferences = compareBook(incoming, journal, 'journal');
  const journalMatch = journalDifferences.length === 0;
  for (const difference of journalDifferences) {
    if (!differences.includes(difference))
      differences.push('Execution journal · ' + difference);
  }
  const ok = controlsMatch && bookMatch && journalMatch;
  let status = 'ready';
  if (!controlsMatch) status = 'controls_failed';
  else if (!bookMatch) status = 'book_mismatch';
  else if (!journalMatch) status = 'journal_mismatch';
  return {
    ok, status, netZero, controlsMatch, bookMatch, journalMatch,
    metrics, expected, issues, differences, rows, journal,
  };
}

// Use the same order-level rounding as ExitParity::entitlement. A misplaced
// payment cannot offset a different seller's shortfall, even on the same book.
const moneyScale = 10_000_000n;
function moneyAtoms(nav) {
  const [whole, part] = nav.split('.');
  return BigInt(whole) * moneyScale + BigInt(part.padEnd(7, '0'));
}
function money(value) {
  const part = (value % moneyScale).toString().padStart(7, '0').replace(/0+$/, '');
  return String(value / moneyScale) + (part ? '.' + part : '');
}

export function reviewCorrection(files, revised) {
  const result = reconcile(files.orders, files.controls, files.approved, files.executions);
  const { journal, ...checks } = result;
  const report = {
    scope: 'Unsigned local estimate in fictional THKD. No payment or authorization.',
    decision: 'Hold',
    checks,
  };
  if (!journal) return { ...report, reason: 'Fix the records to calculate the correction.' };
  const { metrics, rows } = checks;
  if (journal.metrics.book !== metrics.book || journal.metrics.nav !== metrics.nav)
    return { ...report, reason: 'The file and journal must refer to the same book and original price.' };
  if (journal.metrics.netUnits !== 0 || !journal.metrics.salesCount ||
      !journal.rows.some((r) => r.route === 'direct'))
    return { ...report, reason: 'The journal must include a direct seller and offsetting broker trades.' };
  try {
    const revisedNav = price(revised.trim(), 'Corrected price');
    const delta = moneyAtoms(revisedNav) - moneyAtoms(metrics.nav);
    if (delta <= 0n) throw Error('Enter a corrected price above ' + metrics.nav + '.');
    const recipients = new Map();
    function collect(book, field) {
      for (const { id, customer, side, units } of book) {
        if (side !== 'sell') continue;
        const amount = (shareAtoms(String(units), 'Shares') * delta + ATOMS / 2n) / ATOMS;
        if (amount === 0n) throw Error('Order ' + id + ' rounds to zero. The contract would reject this price.');
        const key = id + ':' + customer;
        if (!recipients.has(key)) recipients.set(key, { id, customer, incoming: 0n, expected: 0n });
        recipients.get(key)[field] = amount;
      }
    }
    collect(journal.rows, 'expected');
    collect(rows, 'incoming');
    let incomingTotal = 0n, journalTotal = 0n, short = 0n, excess = 0n;
    const sellers = Array.from(recipients.values(), ({ id, customer, incoming, expected }) => {
      incomingTotal += incoming;
      journalTotal += expected;
      if (incoming < expected) short += expected - incoming;
      else excess += incoming - expected;
      return { id, customer, incoming: money(incoming), expected: money(expected) };
    });
    return {
      ...report,
      decision: result.ok ? 'Ready for review' : 'Hold',
      originalNav: metrics.nav, revisedNav, delta: money(delta),
      incomingTotal: money(incomingTotal), journalTotal: money(journalTotal),
      shortfall: money(short), excess: money(excess), sellers,
    };
  } catch (error) {
    return { ...report, reason: error.message };
  }
}

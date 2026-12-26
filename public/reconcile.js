// Local rehearsal for one fund/class/day and one broker. These three inputs
// model distinct records. Callers must obtain them independently in practice.
// No signatures, RPC requests, browser storage, or customer data are required.

const ORDER_HEADER = 'book,id,customer,route,side,units,nav';
const CONTROL_HEADER = 'book,sales_count,buys_count,sales_units,buys_units,nav';
const MAX_ROWS = 16;
const MAX_UNITS = 999_999_999; // Even a sum of 16 rows stays an exact JS integer.

const original = [
  ORDER_HEADER,
  'EP-001,1,Ada,direct,sell,10000,10.77',
  'EP-001,2,Bo,broker,sell,10000,10.77',
  'EP-001,3,Chi,broker,buy,10000,10.77',
  'EP-001,4,Dee,broker,sell,4000,10.77',
  'EP-001,5,Eli,broker,buy,4000,10.77',
];
const approved = original.join('\n');
// Intentionally independent of the incoming rows, never calculated from them.
const controls = CONTROL_HEADER + '\nEP-001,2,2,14000,14000,10.77';
const sample = (orders) => Object.freeze({ orders, controls, approved });

export const reconciliationSamples = Object.freeze({
  clean: sample(approved),
  missing: sample(original.slice(0, -2).join('\n')),
  swap: sample(
    approved.replace('Bo,broker,sell', 'Bo,broker,buy').replace('Chi,broker,buy', 'Chi,broker,sell'),
  ),
  duplicate: sample(approved + '\n' + original[2]),
  malformed: sample(approved.replace('sell,4000', 'sell,4.5')),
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
    return { id, customer, route, side, units: positive(quantity, MAX_UNITS, at + ' units') };
  });

  const sales = rows.filter((row) => row.route === 'broker' && row.side === 'sell');
  const buys = rows.filter((row) => row.route === 'broker' && row.side === 'buy');
  const total = (list) => list.reduce((sum, row) => sum + row.units, 0);
  const salesUnits = total(sales);
  const buysUnits = total(buys);
  return {
    rows,
    metrics: {
      book,
      nav,
      salesCount: sales.length,
      buysCount: buys.length,
      salesUnits,
      buysUnits,
      netUnits: buysUnits - salesUnits,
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
  const salesUnits = positive(sold, salesCount * MAX_UNITS, 'Units sold');
  const buysUnits = positive(bought, buysCount * MAX_UNITS, 'Units bought');
  if (salesUnits < salesCount || buysUnits < buysCount)
    throw Error('The controls allow fewer than one unit per order.');
  return { book, nav, salesCount, buysCount, salesUnits, buysUnits, netUnits: buysUnits - salesUnits };
}

function compareRows(actual, reference) {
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
  for (const id of byId.keys()) differences.push('Order ' + id + ' is absent from the reference.');
  if (!differences.length && actual.some((row, i) => row.id !== reference[i].id))
    differences.push('The rows are out of sequence. The contract compares the entire ordered book.');
  return differences;
}

export function reconcile(ordersCsv, controlsCsv, approvedCsv) {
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
  const metrics = incoming?.metrics ?? null;
  const rows = incoming?.rows ?? [];
  const netZero = metrics?.netUnits === 0;
  if (!incoming || !expected || !reference)
    return {
      ok: false,
      status: 'invalid',
      netZero,
      controlsMatch: false,
      bookMatch: false,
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
  const differences = compareRows(rows, reference.rows);
  if (metrics.book !== reference.metrics.book) differences.push('Reference book ID differs.');
  if (metrics.nav !== reference.metrics.nav) differences.push('Reference NAV differs.');
  const bookMatch = differences.length === 0;
  const ok = controlsMatch && bookMatch;
  const status = !controlsMatch ? 'controls_failed' : !bookMatch ? 'book_mismatch' : 'ready';
  return { ok, status, netZero, controlsMatch, bookMatch, metrics, expected, issues, differences, rows };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { reconciliationSamples as samples, reconcile } from '../public/reconcile.js';

const { orders, controls, approved, executions } = samples.clean;
const check = (s) => reconcile(s.orders, s.controls, s.approved, s.executions);

test('gross controls exclude direct trades and a complete ordered file reconciles', () => {
  const result = check(samples.clean);
  assert.equal(result.ok, true);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.metrics, {
    book: 'EP-001',
    nav: '10.77',
    salesCount: 2,
    buysCount: 2,
    salesUnits: 14000,
    buysUnits: 14000,
    netUnits: 0,
  });
  assert.deepEqual(result.metrics, result.expected);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.differences, []);
  assert.deepEqual(
    result.rows.map((row) => row.id),
    [1, 2, 3, 4, 5],
  );
});

test('deleting a matched pair still nets to zero but violates both control sources', () => {
  const result = check(samples.missing);
  assert.equal(result.status, 'controls_failed');
  assert.equal(result.netZero, true);
  assert.equal(result.controlsMatch, false);
  assert.equal(result.bookMatch, false);
  assert.equal(result.metrics.salesCount, 1);
  assert.equal(result.metrics.salesUnits, 10000);
  assert.equal(result.expected.salesUnits, 14000);
  assert.equal(result.issues.length, 4);
  assert.deepEqual(
    result.differences.map((line) => line.split(' ')[1]),
    ['4', '5'],
  );
  assert.equal(check(samples.clean).ok, true);
});

test('switching buyer and seller preserves every aggregate but changes the entitled investor', () => {
  const result = check(samples.swap);
  assert.equal(result.status, 'book_mismatch');
  assert.equal(result.ok, false);
  assert.equal(result.netZero, true);
  assert.equal(result.controlsMatch, true);
  assert.deepEqual(result.metrics, result.expected);
  assert.equal(result.bookMatch, false);
  assert.equal(result.differences.length, 2);
  assert.match(result.differences[0], /Order 2 side changed from sell to buy/);
  assert.match(result.differences[1], /Order 3 side changed from buy to sell/);
});

test('editing controls does not change the reference file or replay order', () => {
  const reduced = controls.replace('2,2,14000,14000', '1,1,10000,10000');
  const missing = reconcile(samples.missing.orders, reduced, approved, executions);
  assert.equal(missing.controlsMatch, true);
  assert.equal(missing.status, 'book_mismatch');
  const reordered = orders.split('\n');
  [reordered[1], reordered[3]] = [reordered[3], reordered[1]];
  assert.match(reconcile(reordered.join('\n'), controls, approved, executions).differences[0], /sequence/);
  const change = reconcile(orders.replace('Ada', 'Una'), controls, approved, executions);
  assert.equal(change.status, 'book_mismatch');
  assert.match(change.differences[0], /customer/);
});

test('two matching files cannot override an independent count, side or zero-net constraint', () => {
  const differentCount = reconcile(orders, controls.replace(',2,2,', ',1,2,'), approved, executions);
  assert.equal(differentCount.bookMatch, true);
  assert.equal(differentCount.status, 'controls_failed');
  const imbalance = orders.replace('buy,4000', 'buy,4001');
  const mismatch = reconcile(imbalance, controls.replace('14000,10.', '14001,10.'), imbalance, executions);
  assert.equal(mismatch.metrics.netUnits, 1);
  assert.equal(mismatch.status, 'controls_failed');
  assert.equal(mismatch.netZero, false);
  const noDirect = orders
    .split('\n')
    .filter((s) => !s.includes('direct'))
    .join('\n');
  assert.equal(reconcile(noDirect, controls, noDirect, noDirect).ok, false);
});

test('control NAV uses exact decimal digits and no rounding at a single stroop', () => {
  const padded = orders.replaceAll('10.77', '10.7700000');
  assert.equal(reconcile(padded, controls, approved, executions).ok, true);
  const altered = orders.replaceAll('10.77', '10.7700001');
  const result = reconcile(altered, controls, approved, executions);
  assert.equal(result.controlsMatch, false);
  assert.equal(result.bookMatch, false);
  assert.equal(result.metrics.nav, '10.7700001');
  assert.equal(reconcile(altered, controls.replace('10.77', '10.7700001'), altered, altered).ok, true);
  const renamed = orders.replaceAll('EP-001', 'EP-002');
  assert.equal(reconcile(renamed, controls, approved, executions).ok, false);
});

test('malformed, duplicated, mixed and absent rows fail closed without echoing arbitrary CSV text', () => {
  for (const sample of [samples.duplicate, samples.malformed]) {
    const result = check(sample);
    assert.equal(result.status, 'invalid');
    assert.equal(result.metrics, null);
    assert.equal(result.netZero, false);
    assert.deepEqual(result.rows, []);
  }
  for (const malformed of [
    undefined,
    '',
    orders.split('\n')[0],
    orders.replace('EP-001', 'EP-002'),
    orders.replace('Ada', 'bo'),
    orders.replace('Bo', '=formula'),
    orders.replace('10000', '1e4'),
    orders.replace('10000', '1000000000'),
    orders.replace('10000', '-1'),
    orders.replace('10.77', '10.77000001'),
    orders.replace('10.77', '10.76'),
    orders.replace('direct,sell', 'direct,buy'),
    orders.replace('Ada', '<img>'),
    orders.replace('broker', 'other'),
    orders.replace(',1,Ada', ',4294967296,Ada'),
    orders + ',',
    'x'.repeat(16385),
  ]) {
    const result = reconcile(malformed, controls, approved, executions);
    assert.equal(result.status, 'invalid');
    assert.doesNotMatch(JSON.stringify(result), /<img>|=formula/);
  }
  assert.equal(reconcile(orders, '', approved, executions).status, 'invalid');
  assert.equal(reconcile(orders, controls, undefined, executions).status, 'invalid');
  assert.equal(reconcile(orders, controls + '\n' + controls, approved, executions).status, 'invalid');
  assert.equal(reconcile(orders, controls.replace('2,2,', '9,7,'), approved, executions).ok, false);
});

test('spreadsheet CSV with a byte order mark, quoted cells and Windows endings is accepted', () => {
  const spreadsheet =
    '\uFEFF' +
    orders
      .split('\n')
      .map((line) =>
        line
          .split(',')
          .map((cell) => '"' + cell + '"')
          .join(','),
      )
      .join('\r\n') +
    '\r\n';
  const result = reconcile(spreadsheet, controls, approved, executions);
  assert.equal(result.ok, true);
  result.rows[0].units = 1;
  assert.equal(check(samples.clean).rows[0].units, 10000);
});

test('independent journal detects a common omission in all three downstream exports', () => {
  const result = check(samples.shared);
  assert.equal(result.controlsMatch, true);
  assert.equal(result.bookMatch, true);
  assert.equal(result.netZero, true);
  assert.equal(result.journalMatch, false);
  assert.equal(result.status, 'journal_mismatch');
  assert.equal(result.ok, false);
  assert.match(result.differences[0], /Execution journal.*Order 4 is missing/);
  assert.match(result.differences[1], /Execution journal.*Order 5 is missing/);
  // A consistency check cannot prove a journal's completeness or provenance.
  assert.equal(check({ ...samples.shared, executions: samples.shared.orders }).ok, true);
});

test('journal is mandatory, ordered and bound to all row values, book and original NAV', () => {
  for (const malformed of [undefined, '', 'bad', samples.duplicate.orders]) {
    const result = reconcile(orders, controls, approved, malformed);
    assert.equal(result.ok, false);
    assert.equal(result.status, 'invalid');
    assert.match(result.issues[0], /Execution journal/);
  }
  const moved = executions.split('\n');
  [moved[1], moved[2]] = [moved[2], moved[1]];
  for (const altered of [
    moved.join('\n'), executions.replaceAll('EP-001', 'EP-002'),
    executions.replaceAll('10.77', '10.7700001'), executions.replace(',1,Ada', ',6,Ada'),
    executions.replace('Bo', 'Other'), executions.replace('direct', 'broker'),
    samples.swap.orders, executions.replace('10000', '10000.00001'), samples.missing.orders,
  ]) {
    const result = reconcile(orders, controls, approved, altered);
    assert.equal(result.status, 'journal_mismatch');
    assert.equal(result.bookMatch, true);
    assert.equal(result.controlsMatch, true);
    assert.equal(result.ok, false);
    assert.match(result.differences.join('\n'), /Execution journal/);
  }
});

test('fractional orders and totals retain precision at five share and six price places', () => {
  const result = check(samples.fractional);
  assert.equal(result.ok, true);
  assert.equal(result.metrics.salesUnits, '14000.00001');
  assert.equal(result.metrics.netUnits, 0);
  assert.equal(result.metrics.nav, '1.123456');
  assert.equal(result.rows[1].units, '10000.00001');
  assert.doesNotThrow(() => JSON.stringify(result));
  const extra = samples.fractional.orders.replace('buy,4000', 'buy,4000.00001');
  const deficit = samples.fractional.orders.replace('sell,4000', 'sell,4000.00001');
  assert.equal(check({ ...samples.fractional, orders: extra }).metrics.netUnits, '0.00001');
  assert.equal(check({ ...samples.fractional, orders: deficit }).metrics.netUnits, '-0.00001');
  const f = (a, b, total) => {
    const trades = orders.replaceAll('10000', a).replaceAll('4000', b);
    const totals = controls.replaceAll('14000', total);
    return reconcile(trades, totals, trades, trades);
  };
  assert.equal(f('0.1', '0.20000', '0.3000').ok, true);
  assert.equal(f('0.00001', '0.00001', '0.00002').ok, true);
  assert.equal(f('0.00001', '0.00001', '0.00001').status, 'invalid');
  assert.equal(f('999999999', '999999998.99999', '1999999997.99999').ok, true);
  assert.equal(f('999999999', '999999999', '1999999998.00001').status, 'invalid');
  for (const invalid of ['0', '0.00000', '-0.1', '1e-5', '.1', '00.01', '1.', '1.000000', '999999999.00001']) {
    assert.equal(f(invalid, '1', '2').status, 'invalid', invalid);
    assert.equal(f('1', '1', invalid).ok, false, invalid);
  }
});

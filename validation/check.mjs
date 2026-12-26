// Offline checks of the published data and current CSV checker.
// Add --rerun to compile the current contract and replay the Soroban tests.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { reconcile } from '../public/reconcile.js';

const base = new URL('.', import.meta.url);
const read = (file) => readFileSync(new URL(file, base), 'utf8').replaceAll('\r\n', '\n').trim();
const table = (file) => read(file).split('\n').slice(1).map((line) => line.split(','));

if (process.argv.includes('--rerun')) {
  const run = spawnSync('cargo', [
    'test', '--locked', '--offline', '--test', 'external_prices', '--', '--nocapture', '--test-threads=1',
  ], { encoding: 'utf8', cwd: new URL('..', base), stdio: ['ignore', 'pipe', 'inherit'] });
  if (run.error) throw run.error;
  if (run.status !== 0) console.error(run.stdout.slice(-1400));
  assert.equal(run.status, 0, 'The native test run failed.');
  const replay = run.stdout.split(/\r?\n/)
    .filter((line) => line.startsWith('ROW '))
    .map((line) => line.slice(4));
  assert.equal(replay.join('\n'), read('observed.csv'), 'Contract results differ from saved balances.');
  console.log('Native replay matched observed.csv. Wrong date, wrong price and missing pair refused.');
  console.log('Smallest fractional seller received 65 asset atoms in the separate control case.');
}

function checkFiles(book, original) {
  // The file test adds a second broker pair to preserve zero net after omission.
  const nav = original.slice(0, -2) + '.' + original.slice(-2);
  const orderHeader = 'book,id,customer,route,side,units,nav';
  const controlHeader = 'book,sales_count,buys_count,sales_units,buys_units,nav';
  const total = (count, units) => controlHeader + '\n' + [book, count, count, units, units, nav].join(',');
  const line = (fields) => [book, fields, nav].join(',');
  const lines = [
    orderHeader,
    line('1,A,direct,sell,1250'),
    line('2,B,broker,sell,750'),
    line('3,C,broker,buy,750'),
    line('4,D,broker,sell,400'),
    line('5,E,broker,buy,400'),
  ];
  const full = lines.join('\n');
  const gross = total(2, '1150');
  assert.equal(reconcile(full, gross, full, full).status, 'ready');
  const swap = full.replace('B,broker,sell', 'C,broker,sell').replace('C,broker,buy', 'B,broker,buy');
  const switched = reconcile(swap, gross, full, full);
  assert(switched.netZero && switched.controlsMatch && !switched.bookMatch && !switched.journalMatch);
  assert.equal(switched.status, 'book_mismatch');
  assert.equal(reconcile(full + '\n' + lines[2], gross, full, full).status, 'invalid');
  assert.equal(reconcile(full.replaceAll(book, 'WRONG-DAY'), gross, full, full).status, 'controls_failed');
  const missing = lines.slice(0, -2).join('\n');
  assert.equal(reconcile(missing, gross, full, full).status, 'controls_failed');
  const shared = reconcile(missing, total(1, '750'), missing, full);
  assert(shared.netZero && shared.controlsMatch && shared.bookMatch && !shared.journalMatch);
  assert.equal(shared.status, 'journal_mismatch');
  assert.equal(shared.ok, false);
  assert.equal(reconcile(missing, total(1, '750'), missing).status, 'invalid');
  // An incomplete reviewer source that omits the same pair cannot reveal that omission.
  assert.equal(reconcile(missing, total(1, '750'), missing, missing).status, 'ready');
  const fractional = full.replaceAll(',750,', ',750.00001,');
  const match = reconcile(fractional, total(2, '1150.00001'), fractional, fractional);
  assert.equal(match.status, 'ready');
  assert.equal(match.metrics.salesUnits, '1150.00001');
}

const inputs = table('price-inputs.csv');
const outputs = table('observed.csv');
assert.equal(inputs.length, 231);
assert.equal(outputs.length, inputs.length);
const sources = new Map();
const groups = new Map();
const dates = new Set();
const classes = new Set();
const currencies = new Set();
for (const row of inputs) {
  assert.equal(row.length, 6);
  const [date, isin, currency, original, revised] = row;
  const key = [isin, date, currency, 'R1'].join('-');
  assert(!sources.has(key));
  sources.set(key, row);
  dates.add(date);
  classes.add(isin);
  currencies.add(currency);
  const partial = [isin, currency, original].join('/');
  if (!groups.has(partial)) groups.set(partial, []);
  groups.get(partial).push(revised);
}
assert.deepEqual([dates.size, classes.size, currencies.size], [21, 11, 5]);
for (const row of outputs) {
  assert.equal(row.length, 10);
  const [date, isin, currency, page, original, revised, direct, broker, buyer, reserve] = row;
  const key = [isin, date, currency, 'R1'].join('-');
  assert.deepEqual(sources.get(key), [date, isin, currency, original, revised, page]);
  sources.delete(key);
  const delta = BigInt(revised) - BigInt(original);
  assert(delta > 0n);
  assert.deepEqual([direct, broker, buyer, reserve].map(BigInt), [1250n * delta, 750n * delta, 0n, 0n]);
  checkFiles(key, original);
}
assert.equal(sources.size, 0);
const conflicts = [...groups.values()].filter((revisions) => new Set(revisions).size > 1);
assert.deepEqual([conflicts.length, conflicts.flat().length], [13, 28]);
console.log('231 class-dates across 21 dates, 11 classes and five currencies. All recorded balances match.');
console.log('Each four-file check caught the shared omission. Matched fractional pairs passed.');
console.log('13 class/currency/original-price groups have multiple corrections across 28 rows.');

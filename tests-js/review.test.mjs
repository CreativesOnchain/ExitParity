import test from 'node:test';
import assert from 'node:assert/strict';
import { reconciliationSamples as samples, reviewCorrection } from '../public/reconcile.js';

test('a missing pair hides 120 even when controls and reference match', () => {
  const review = reviewCorrection(samples.shared, '10.80');
  assert.equal(review.decision, 'Hold');
  assert.ok(review.checks.controlsMatch && review.checks.bookMatch && !review.checks.journalMatch);
  assert.equal(review.journalTotal, '720');
  assert.equal(review.incomingTotal, '600');
  assert.equal(review.shortfall, '120');
  assert.equal(review.excess, '0');
  assert.deepEqual(review.sellers.find(x => x.customer === 'Dee'),
    { id: 4, customer: 'Dee', incoming: '0', expected: '120' });
  assert.equal(reviewCorrection(samples.shared, '10.81').shortfall, '160');
  assert.deepEqual(JSON.parse(JSON.stringify(review)), review);
});

test('equal totals never cancel a wrong recipient or a flipped side', () => {
  const renamed = { ...samples.clean, orders: samples.clean.orders.replace('Bo,', 'Cyd,') };
  for (const files of [samples.swap, renamed]) {
    const r = reviewCorrection(files, '10.80');
    assert.equal(r.decision, 'Hold');
    assert.equal(r.incomingTotal, r.journalTotal);
    assert.equal(r.shortfall, '300');
    assert.equal(r.excess, '300');
    assert.equal(r.sellers.find(x => x.customer === 'Bo').incoming, '0');
  }
});

test('identical files use seven-place half-up rounding for each seller before adding', () => {
  const r = reviewCorrection(samples.fractional, '1.128456');
  assert.equal(r.decision, 'Ready for review');
  assert.equal(r.sellers[0].expected, '50.0000001');
  assert.equal(r.journalTotal, '120.0000002');
  assert.equal(r.shortfall, '0');
  assert.equal(r.excess, '0');
  assert.equal(reviewCorrection(samples.clean, '999999999.9999999').journalTotal, '23999999741519.9976');
});

test('malformed files, mismatched journals and unusable revisions cannot produce an allocation', () => {
  const otherBook = { ...samples.clean, executions: samples.clean.executions.replaceAll('EP-001', 'ALT') };
  const tiny = Object.fromEntries(Object.entries(samples.clean).map(([k, v]) =>
    [k, v.replace('direct,sell,10000,', 'direct,sell,0.00001,')]));
  for (const [files, revision] of [
    [samples.duplicate, '10.80'], [otherBook, '10.80'], [tiny, '10.7700001'],
    ...['', '10.77', '10.76', '1e4', '10.77000001'].map(v => [samples.clean, v]),
  ]) {
    const r = reviewCorrection(files, revision);
    assert.equal(r.decision, 'Hold');
    assert.ok(r.reason);
    assert.equal(r.sellers, undefined);
  }
});

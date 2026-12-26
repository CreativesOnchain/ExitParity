import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeCase } from '../public/trial-cases.js';
import { observations } from '../public/observations.js';

test('the public price explorer reproduces every observed result and source page', () => {
  const csv = readFileSync(new URL('../validation/observed.csv', import.meta.url), 'utf8').trim();
  assert.equal(observations.length, 231);
  assert.deepEqual(observations, csv.split(/\r?\n/).slice(1).map(row => row.split(',')));
});

test('all four operator scenarios have two journal sellers and the expected independent signal', () => {
  for (const [kind, expected] of Object.entries({
    clean: [true, true, true],
    pair: [false, false, false],
    shared: [true, true, false],
    swap: [true, false, false],
  })) {
    for (let i = 0; i < 8; i++) {
      const { check, locked, sellers, rows, reference } = makeCase(kind, i);
      assert.deepEqual([check.controlsMatch, check.bookMatch, check.journalMatch], expected);
      assert.equal(check.netZero, true);
      assert.equal(check.ok, kind === 'clean');
      assert.equal(locked.length, 5);
      assert.equal(new Set(sellers).size, 2);
      if (kind === 'shared') {
        assert.deepEqual(rows, reference);
        assert.equal(locked.length - rows.length, 2);
      }
    }
  }
});

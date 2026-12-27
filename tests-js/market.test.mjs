import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeCase, makePlan } from '../public/trial-cases.js';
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
    const layouts = [[2, 3], [2, 4], [2, 5], [3, 4], [3, 5], [4, 5]];
    for (const [i, layout] of layouts.entries()) {
      const { check, locked, sellers, rows, reference } = makeCase(kind, i, layout);
      assert.deepEqual(locked.map((row) => row.id), [1, 2, 3, 4, 5]);
      assert.deepEqual(locked.filter((r) => r.route === 'broker' && r.side === 'sell').map((r) => r.id), layout);
      assert.deepEqual(sellers, locked.filter((row) => layout.includes(row.id)).map((row) => row.customer).sort());
      assert.equal(rows.length, kind === 'pair' || kind === 'shared' ? 3 : 5);
      assert.deepEqual(rows[0], locked[0]);
      if (kind === 'swap') {
        const changed = rows.filter((row, index) => row.customer !== locked[index].customer);
        assert.equal(changed.length, 2);
        assert.notEqual(changed[0].side, changed[1].side);
        assert.equal(changed[0].units, changed[1].units);
      }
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

test('the eight timed reviews balance seller positions and error types within each mode', () => {
  const plan = makePlan();
  assert.equal(plan.length, 8);
  assert.notEqual(plan[0].assisted, plan[4].assisted);
  for (const start of [0, 4]) {
    const block = plan.slice(start, start + 4);
    assert.ok(block.every((entry) => entry.assisted === block[0].assisted));
    assert.deepEqual(block.map((entry) => entry.kind).sort(), ['clean', 'pair', 'shared', 'swap']);
    const layouts = block.map(({kind, sellerIds}, i) => {
      const { locked } = makeCase(kind, start + i, sellerIds);
      return locked.filter((row) => row.route === 'broker' && row.side === 'sell').map((row) => row.id);
    });
    assert.equal(new Set(layouts.map((ids) => ids.join(','))).size, 4);
    assert.deepEqual(layouts.flat().sort(), [2, 2, 3, 3, 4, 4, 5, 5]);
  }
});

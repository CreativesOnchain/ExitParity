import { reconcile } from './reconcile.js';
const ORDER_HEADER = 'book,id,customer,route,side,units,nav';
const CONTROL_HEADER = 'book,sales_count,buys_count,sales_units,buys_units,nav';

export const pick = (n) => Math.floor(Math.random() * n);
export function shuffled(items) {
  let list = [...items];
  for (let i = list.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
export function makeCase(kind, index) {
  const name = 'REV-' + (index + 1),
    nav = '96.45';
  const p = 500 + pick(20) * 25,
    q = 125 + pick(13) * 25;
  const ids = shuffled(['P1', 'P2', 'P3', 'P4']);
  const build = (i, side, units) => ({ id: i + 2, customer: ids[i], side, units, route: 'broker' });
  const pairs = [0, 2]
    .map((i) => shuffled([build(i, 'sell', i ? q : p), build(i + 1, 'buy', i ? q : p)]))
    .flat();
  const locked = [
    { id: 1, customer: 'D1', side: 'sell', units: 1250, route: 'direct' },
    ...pairs.sort((a, b) => a.id - b.id),
  ];
  const left = pick(2) * 2 + 1;
  const rows = locked.map((x) => ({ ...x }));
  if (kind === 'swap')
    [rows[left].customer, rows[left + 1].customer] = [rows[left + 1].customer, rows[left].customer];
  if (kind === 'pair' || kind === 'shared') rows.splice(left, 2);
  const csv = (v) =>
    [
      ORDER_HEADER,
      ...v.map((r) => [name, r.id, r.customer, r.route, r.side, r.units, nav].join(',')),
    ].join('\n');
  const reference = kind === 'shared' ? rows : locked;
  const count = kind === 'shared' ? 1 : 2;
  const gross = kind === 'shared' ? rows[1].units : p + q;
  const totals = CONTROL_HEADER + '\n' + [name, count, count, gross, gross, nav].join(',');
  const check = reconcile(csv(rows), totals, csv(reference), csv(locked));
  if (
    check.status !==
    { clean: 'ready', swap: 'book_mismatch', pair: 'controls_failed', shared: 'journal_mismatch' }[
      kind
    ]
  )
    throw Error('Fixture mismatch');
  const sellers = locked
    .filter((x) => x.route === 'broker' && x.side === 'sell')
    .map((x) => x.customer)
    .sort();
  return { locked, reference, rows, count, gross, totals, check, sellers, csv };
}

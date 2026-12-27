import { reconcile } from './reconcile.js';
const ORDER_HEADER = 'book,id,customer,route,side,units,nav';
const CONTROL_HEADER = 'book,sales_count,buys_count,sales_units,buys_units,nav';

const pick = (n) => Math.floor(Math.random() * n);
function shuffled(items) {
  let list = [...items];
  for (let i = list.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
const brokerIds = [2, 3, 4, 5];

export function makePlan() {
  const modes = pick(2) ? [true, false] : [false, true];
  return modes.flatMap((assisted) => {
    // Each broker row is a seller twice and a buyer twice in each block.
    // Randomize the four layouts separately from the four kinds of review.
    const [a, b, c, d] = shuffled(brokerIds);
    const layouts = shuffled([[a, b], [b, c], [c, d], [d, a]]);
    return shuffled(['clean', 'pair', 'swap', 'shared']).map((kind, i) => ({
      kind, assisted, sellerIds: layouts[i],
    }));
  });
}

export function makeCase(kind, index, sellerIds = shuffled(brokerIds).slice(0, 2)) {
  const name = 'REV-' + (index + 1),
    nav = '96.45';
  const p = 500 + pick(20) * 25,
    q = 125 + pick(13) * 25;
  const ids = shuffled(['P1', 'P2', 'P3', 'P4']);
  const buys = shuffled(brokerIds.filter((id) => !sellerIds.includes(id)));
  const sells = shuffled(sellerIds);
  const locked = [
    { id: 1, customer: 'D1', side: 'sell', units: 1250, route: 'direct' },
    ...brokerIds.map((id, i) => ({
      id, customer: ids[i], route: 'broker',
      side: sells.includes(id) ? 'sell' : 'buy',
      units: id === sells[0] || id === buys[0] ? p : q,
    })),
  ];
  // Match by quantity, since the two offsetting trades need not be adjacent.
  const amount = pick(2) ? p : q;
  const omit = kind === 'pair' || kind === 'shared';
  const rows = locked.filter((row) => !omit || row.units !== amount).map((row) => ({ ...row }));
  if (kind === 'swap') {
    const [first, second] = rows.filter((row) => row.units === amount);
    [first.customer, second.customer] = [second.customer, first.customer];
  }
  const csv = (v) =>
    [
      ORDER_HEADER,
      ...v.map((r) => [name, r.id, r.customer, r.route, r.side, r.units, nav].join(',')),
    ].join('\n');
  const reference = kind === 'shared' ? rows : locked;
  const count = kind === 'shared' ? 1 : 2;
  const gross = kind === 'shared' ? p + q - amount : p + q;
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

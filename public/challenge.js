// These are calls against the deployed contract, never signatures or submissions.
export const challenges = {
  swap: [
    'Swap buyer and seller',
    'Bo and Chi switch sides. The net quantity and total liability do not change.',
  ],
  omit: [
    'Remove broker trades',
    'Removing both broker trades leaves the net at zero and erases one seller.',
  ],
  redirect: [
    'Redirect Bo’s payment',
    'Replace the broker seller’s approved destination with the sponsor account.',
  ],
  wrong_date: [
    'Use the next day’s price',
    'Try the same revised price with the following day’s NAV date. The approved key must match.',
  ],
  wrong_price: [
    'Change the approved price',
    'Keep the date and revision but change 10.80 to 10.81 after independent approval.',
  ],
  original: ['Restore original trades', 'Run the original unmodified file as a positive control.'],
  replay: ['Repeat Ada’s payment', 'Ask for the direct seller’s payment again after settlement.'],
};
export function alter(orders, kind, sponsor) {
  if (!Object.hasOwn(challenges, kind)) throw Error('Choose a valid test.');
  return orders.flatMap((o) => {
    if (o.route !== 'broker') return [{ ...o }];
    if (kind === 'omit') return [];
    if (kind === 'swap') return [{ ...o, side: o.side === 'sell' ? 'buy' : 'sell' }];
    if (kind === 'redirect' && o.side === 'sell') return [{ ...o, address: sponsor }];
    return [{ ...o }];
  });
}

// Encode from decimal digits, preserving the same bounds as the Testnet case.
function fixed(value, precision) {
  const [integer, fraction = ''] = String(value).split('.');
  if (!/^[0-9]+$/.test(integer) || !/^[0-9]*$/.test(fraction) || fraction.length > precision)
    throw Error('Invalid decimal in the recorded Testnet case.');
  return BigInt(integer + fraction.padEnd(precision, '0'));
}

export async function challenge(
  e,
  kind,
  { sdk = globalThis.StellarSdk, transport = globalThis.fetch } = {},
) {
  const {
    Account,
    TransactionBuilder,
    Networks,
    Contract,
    nativeToScVal: val,
    xdr,
    scValToNative,
  } = sdk;
  // Check files supplies an already selected sample price. It needs the
  // unmodified verify_price call, unlike the two deliberately altered prices.
  const candidatePrice = kind === 'verify_price';
  const rows = alter(e.orders, candidatePrice ? 'original' : kind, e.accounts.sponsor);
  const book = xdr.ScVal.scvVec(
    rows.map((o) =>
      val(
        {
          brokered: o.route === 'broker',
          id: o.id,
          recipient: o.address,
          sell: o.side === 'sell',
          units: fixed(o.units, 5),
        },
        {
          type: {
            brokered: ['symbol', 'bool'],
            id: ['symbol', 'u32'],
            recipient: ['symbol', 'address'],
            sell: ['symbol', 'bool'],
            units: ['symbol', 'i128'],
          },
        },
      ),
    ),
  );
  const contract = new Contract(e.contract);
  const priceCheck = candidatePrice || kind === 'wrong_date' || kind === 'wrong_price';
  let op;
  if (priceCheck) {
    const key = kind === 'wrong_date' ? e.caseId.replace('02-23', '02-24') : e.caseId;
    const revised = fixed(e.correctedPrice, 7) + (kind === 'wrong_price' ? 100_000n : 0n);
    op = contract.call('verify_price', val(key, { type: 'string' }), val(revised, { type: 'i128' }));
  } else if (kind === 'replay') {
    op = contract.call('pay', val(rows.find((o) => o.address === e.accounts.ada).id, { type: 'u32' }));
  } else {
    op = contract.call('verify', val(fixed(e.price, 7), { type: 'i128' }), book);
  }
  const transaction = new TransactionBuilder(new Account(e.accounts.admin, '0'), {
    fee: '10000',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(op)
    .setTimeout(120)
    .build()
    .toXDR();
  const response = await transport('https://soroban-testnet.stellar.org', {
    method: 'POST',
    credentials: 'omit',
    signal: AbortSignal.timeout(18000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      method: 'simulateTransaction',
      id: 1,
      params: { transaction },
    }),
  });
  if (!response.ok) throw Error('Stellar RPC returned HTTP ' + response.status);
  const { result, error } = await response.json();
  if (error || !result?.latestLedger) throw Error(error?.message || 'No ledger response.');
  const number = Number(result.error?.match(/Error\(Contract,\s*#(\d+)\)/i)?.[1]);
  if (result.error && !number) throw Error('Simulation error. ' + String(result.error).slice(0, 160));
  let accepted = false;
  if (!result.error) {
    if (!result.results?.[0]?.xdr) throw Error('Missing simulation result.');
    accepted = scValToNative(xdr.ScVal.fromXdr(result.results[0].xdr, 'base64')) === true;
  }
  const errorCode = kind === 'replay' ? 11 : priceCheck ? 13 : 6;
  const expected = kind === 'original' || candidatePrice ? accepted : number === errorCode;
  const errors = {
    6: 'BookMismatch · #6',
    11: 'AlreadyPaid · #11',
    13: 'PriceMismatch · #13',
  };
  return {
    ledger: result.latestLedger,
    accepted,
    expected,
    refused: !!number,
    number,
    detail: number
      ? errors[number] ?? 'Contract error #' + number
      : accepted
        ? candidatePrice ? 'Approved price confirmed' : 'Original orders confirmed'
        : 'Call returned without an error',
  };
}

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
  const rows = alter(e.orders, kind, e.accounts.sponsor);
  const book = xdr.ScVal.scvVec(
    rows.map((o) =>
      val(
        {
          brokered: o.route === 'broker',
          id: o.id,
          recipient: o.address,
          sell: o.side === 'sell',
          units: BigInt(o.units),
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
  const op =
    kind === 'replay'
      ? contract.call('pay', val(rows.find((o) => o.address === e.accounts.ada).id, { type: 'u32' }))
      : contract.call('verify', val(BigInt(Math.round(e.price * 1e7)), { type: 'i128' }), book);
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
  const expected = kind === 'original' ? accepted : kind === 'replay' ? number === 11 : number === 6;
  return {
    ledger: result.latestLedger,
    expected,
    refused: !!number,
    number,
    detail:
      number === 6
        ? 'BookMismatch · #6'
        : number === 11
          ? 'AlreadyPaid · #11'
          : number
            ? 'Contract error #' + number
            : accepted
              ? 'Original orders confirmed'
              : 'Call returned without an error',
  };
}

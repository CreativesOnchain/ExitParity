import { icon as I, strands } from './icons.js';
import { challenge, alter, challenges } from './challenge.js?v=signed1';
import { verifyLedger } from './live.js';

import { reviewCorrection, reconciliationSamples } from './reconcile.js';
import { stellarFiles, swappedFiles, checkSigned, stellarReview } from './check-signed.js';
const $ = (x) => document.querySelector(x);
const main = $('#main'),
  dialog = $('#drawer'),
  pane = $('#pane');
const captions = {
  home: 'Home',
  overview: 'Example',
  reconcile: 'Check files',
  lab: 'Challenge',
  ledger: 'Receipts',
};
const fmt = (n, digits = 2) =>
  new Intl.NumberFormat('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: 7,
  }).format(n);
const qty = (n) => fmt(n, 0);
const esc = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[s],
  );
const short = (s, n = 5) => (s ? s.slice(0, n) + '…' + s.slice(-n) : '—');
const when = (x) =>
  new Date(x).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'UTC',
  }) + ' UTC';
const explorer = (kind, value) =>
  'https://stellar.expert/explorer/testnet/' + kind + '/' + encodeURIComponent(value);
const link = (url, t, cls = 'link') =>
  `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${t} ${I('external', 14)}</a>`;
const btn = (cmd, t, cls = 'btn outline', rest = '') =>
  `<button class="${cls}" data-action="${cmd}" ${rest}>${t}</button>`;
const copy = (s, t = 'Copy') =>
  btn(
    'copy',
    I('copy', 15),
    'copy',
    `data-value="${esc(s)}" aria-label="${esc(t)}" title="${esc(t)}"`,
  );
const label = (text, type = '', icon = '') =>
  `<span class="badge ${type}">${icon ? I(icon, 14) : ''}${esc(text)}</span>`;
const title = (text, sub, actions = '') =>
  `<div class="heading"><div><h1>${text}</h1><div class="caption">${sub}</div></div><div class="actions">${actions}</div></div>`;
const codeBlock = (label, s, kind) =>
  `<div class="address"><small>${label}</small><div><code>${esc(s)}</code>${copy(s, 'Copy ' + label)}</div>${kind ? link(explorer(kind, s), 'View in Stellar Expert') : ''}</div>`;
const fact = (k, v) => `<div class="fact"><span>${k}</span><strong>${v}</strong></div>`;
let e,
  original,
  runState,
  active = 'home',
  filter = 'all',
  term = '',
  selected = 'swap',
  running = false,
  verified = null;
let timer,
  runTimer,
  currentDialog = '',
  testResult = null,
  missedPolls = 0;
const tx = (id) => e.transactions.find((t) => t.id === id);
const charge = (o) =>
  o.side === 'sell' ? (Math.round((e.correctedPrice - e.price) * 1e7) * o.units) / 1e7 : 0;
const paid = (o) => o.side === 'sell' && !!tx(o.route === 'direct' ? 'pay-ada' : 'pay-bo');
const shownName = (o) => ({ Ada: 'Ada Cole', Bo: 'Bo Chen', Chi: 'Chi Lau' })[o.name] || o.name;
const avatar = (o) =>
  `<span class="avatar a${o.id}">${esc(
    shownName(o)
      .split(' ')
      .map((x) => x[0])
      .join(''),
  )}</span>`;
const table = (columns, rows, cls = '') =>
  `<div class="tablewrap"><table class="${cls}"><thead><tr>${columns.map((s) => `<th scope="col">${s}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
const runSteps = [
  ['setup', 'Deploy and issue assets'],
  ['close', 'Lock the trade record'],
  ['correct', 'Approve the correction'],
  ['fund', 'Fund the reserve'],
  ['ada', 'Pay Ada'],
  ['block', 'Test the blocked wallet'],
  ['retry', 'Restore Bo’s trustline and pay'],
  ['complete', 'Test duplicate and reconcile'],
];
function toast(msg) {
  $('#toast').textContent = msg;
  $('#toast').className = 'show';
  clearTimeout(timer);
  timer = setTimeout(() => ($('#toast').className = ''), 2800);
}
function openPane(k, heading, html, sub = '') {
  const same = currentDialog === k;
  currentDialog = k;
  pane.innerHTML = `<div class="dialogHead"><h2 id="dialogTitle">${heading}</h2>${btn('close', I('close', 21), 'sq', 'aria-label="Close panel"')}</div><div class="body">${sub ? `<p class="muted">${sub}</p>` : ''}${html}</div>`;
  if (!dialog.open) dialog.showModal();
  if (!same) dialog.scrollTop = 0;
}
function closePane() {
  dialog.close();
  currentDialog = '';
}
dialog.addEventListener('close', () => {
  currentDialog = '';
});
dialog.addEventListener('click', (ev) => {
  if (ev.target === dialog && ev.clientX < dialog.getBoundingClientRect().left) closePane();
});

function render() {
  active = Object.hasOwn(captions, location.hash.slice(1)) ? location.hash.slice(1) : 'home';
  document.body.classList.toggle('home-page', active === 'home');
  $('#nav').innerHTML =
    Object.entries(captions)
      .map(([k, v]) => `<a href="#${k}" ${active === k ? 'aria-current="page"' : ''}>${v}</a>`)
      .join('');
  paintRunButton();
  document.title = 'ExitParity · ' + (active === 'home' ? 'Find and pay underpaid fund investors' : captions[active]);
  if (!e) return;
  const banner =
    e !== original
      ? `<div class="session"><span>Your Testnet run · ${esc(short(e.contract))}</span>${btn('switch', 'Return to published case', 'link')}</div>`
      : '';
  main.innerHTML = banner + { home, overview, lab, ledger, reconcile: reconcileView }[active]();
  if (active === 'overview') paintCheck();
}

const movie = $('#walkthrough');
const video = movie.querySelector('video');
function watchDemo() {
  if (!video.hasAttribute('src')) {
    video.src = location.protocol === 'file:'
      ? 'https://creativesonchain.github.io/ExitParity/walkthrough.mp4?v=proof2'
      : './walkthrough.mp4?v=proof2';
  }
  movie.showModal();
  video.play().catch(() => {
    if (movie.open) video.focus();
  });
}
movie.addEventListener('close', () => video.pause());
movie.addEventListener('click', (event) => {
  if (event.target === movie) movie.close();
});

function ribbon() {
  // Two bends of one continuous band, like the fine lines on a banknote.
  const lines = Array.from({ length: 64 }, (_, i) => {
    const t = i / 63;
    return `<path d="M-80 ${350+t*200} C50 ${520-t*90} 110 ${380-t*350} 255 ${265-t*85} S420 ${510+t*210} 590 ${270+t*190} S790 ${-80+t*300} 970 ${30+t*100}"/>`;
  });
  return `<svg class="ribbon" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2" viewBox="0 0 900 600">
    ${lines.join('')}
  </svg>`;
}

function home() {
  const sale = e.orders.find((o) => o.route === 'broker' && o.side === 'sell');
  const purchase = e.orders.find((o) => o.route === 'broker' && o.side === 'buy');
  const shares = qty(sale.units);
  const difference = fmt(e.correctedPrice - e.price);
  const owed = qty(charge(sale));
  return `<section class="intro" aria-labelledby="promise">
    <div class="pitch">
      <div class="eyeline">Fund price corrections</div>
      <h1 id="promise">Find investors<br>who were paid<br><span>too little.</span></h1>
      <p>When a fund corrects its share price, ExitParity checks each sale, works out what the seller is owed and pays the difference on Stellar.</p>
      <div class="start-here">
        <a class="btn primary" href="#overview">Explore example ${I('arrow',21)}</a>
        ${btn('watch', '<span class="play-disc">'+I('play',15)+'</span>Watch demo','play-film')}
      </div>
      <span class="demo-note">Try it without a wallet · Test tokens only</span>
    </div>
    <div class="illustration">
      ${ribbon()}
      <div class="ticket-shadow">
        <section class="ticket" aria-labelledby="sale-title">
          <div class="ticket-top"><h2 id="sale-title">Sample sale</h2>${I('receipt',27)}</div>
          <dl>
            <div><dt>Shares sold</dt><dd>${shares}</dd></div>
            <div><dt>Price paid per share</dt><dd>${fmt(e.price)}</dd></div>
            <div><dt>Corrected price per share</dt><dd>${fmt(e.correctedPrice)}</dd></div>
            <div><dt>Underpaid per share</dt><dd>${difference}</dd></div>
          </dl>
          <div class="ticket-total">
            <h3>Extra payment owed</h3>
            <div>${shares} shares × ${difference}</div>
            <strong>${owed} <small>THKD</small></strong>
          </div>
          <p>THKD is a test token with no cash value.</p>
        </section>
      </div>
    </div>
    ${btn('explain','How can a sale be missed? '+I('down',18),'why-link')}
  </section>
  <section id="offsets" aria-labelledby="offset-title" tabindex="-1">
    <div>
      <div class="eyeline">Behind the numbers</div>
      <h2 id="offset-title">Two trades.<br>One unchanged balance.</h2>
      <p>One customer sells shares. Another buys the same number through the same broker. The broker’s total stays flat, so looking at the balance alone would miss the seller.</p>
      <p>ExitParity checks the original orders to find the seller, even if they’ve already left the fund.</p>
      <a class="link" href="#overview">See who got paid ${I('arrow',19)}</a>
    </div>
    <dl class="offset-math">
      <div><dt>${I('person',22)} Seller</dt><dd>−${shares} shares</dd></div>
      <div><dt>${I('person',22)} Buyer</dt><dd>+${qty(purchase.units)} shares</dd></div>
      <div><dt>Broker’s balance change</dt><dd>${qty(purchase.units - sale.units)} shares</dd></div>
      <div><dt>Still owed to the seller</dt><dd>${owed} THKD</dd></div>
    </dl>
  </section>
  <section class="next-step">
    <div><h2>Would your records catch it?</h2>
      <p>Compare a broker’s file with a trade journal to find a missing sale.</p></div>
    <a class="btn outline" href="#reconcile">Check sample files ${I('arrow',18)}</a>
  </section>`;
}

function readout() {
  const state = verified?.status;
  const messages = {
    verified: 'Verified on Stellar',
    partial: 'Partial verification',
    mismatch: 'Evidence mismatch',
    unavailable: 'Live check unavailable',
  };
  return `<button class="status ${state || 'checking'}" data-action="proof">
     ${!state ? '<i class="spin"></i>' : I(state === 'verified' ? 'shield' : 'alert', 18)}${messages[state] || 'Checking Stellar…'} ${I('chev', 14)}
    </button>`;
}

function overview() {
  const broker = e.orders.find((o) => o.route === 'broker' && o.side === 'sell');
  const buyer = e.orders.find((o) => o.route === 'broker' && o.side === 'buy');
  const payouts = e.orders.filter(paid);
  const total = payouts.reduce((sum, o) => sum + charge(o), 0);
  const delta = e.correctedPrice - e.price;
  const record = `
  <section class="stagefront" aria-labelledby="recovery">
    <div class="etch" aria-hidden="true">${strands()}</div>
    <div class="spot">
      <a href="#home" class="back-home">${I('left',15)} How ExitParity works</a>
      <h1 id="recovery">Extra payment to an underpaid seller</h1>
      <div class="figure"><strong>${qty(charge(broker))}</strong><div class="unit">THKD
      ${btn('refresh', I('reset', 23), 'redo', 'aria-label="Recheck on Stellar" title="Recheck on Stellar"')}</div></div>
      <div class="math-line">${qty(broker.units)} shares × ${fmt(delta)} more per share</div>
      <div class="proofstate" role="status">${readout()}</div>
      <h2>Why did the seller get paid?</h2>
      <p>Bo Chen sold ${qty(broker.units)} shares at ${fmt(e.price)}. The correct price was ${fmt(e.correctedPrice)}. Chi bought the same number of shares. The broker’s balance stayed flat, but Bo was owed ${qty(charge(broker))} THKD in test tokens.</p>
      <div class="decision">${btn('swap', I('swap', 20) + 'Swap buyer and seller', 'btn primary swap')}
      ${btn('more', 'View breakdown ' + I('down', 17), 'btn more')}</div>
    </div>
  </section>
  <section class="strip" aria-label="Settlement figures">
    <button data-action="basis"><small>Price per share ${I('info', 15)}</small><b>${fmt(e.price)} ${I('arrow', 24)} ${fmt(e.correctedPrice)}</b><span>+${fmt(delta)} THKD per share</span></button>
    <button data-action="investor:${broker.id}"><small>Broker’s balance change ${I('info', 15)}</small><b>${qty(buyer.units - broker.units)} <em>shares</em></b><span>${qty(broker.units)} sold · ${qty(buyer.units)} bought</span></button>
    <button data-action="step:8"><small>Total paid ${I('info', 15)}</small><b>${qty(total)} <em>THKD</em></b><span>${payouts.length} sellers · ${qty(e.snapshots.at(-1).owed)} outstanding</span></button>
  </section>
  <section id="detail" tabindex="-1">
   <div class="heading"><div><h2>Who got paid?</h2><div class="caption">Aster Growth Fund · Example orders ${btn('about', I('info', 16), 'copy', 'aria-label="About this example"')}</div></div>
   <div class="actions">${btn('step:0', I('play', 16) + 'Replay case') + btn('verify', I('shield') + 'Verify on Stellar') + btn('download', I('download'), 'btn outline export', 'aria-label="Export evidence" title="Export evidence"')}</div></div>
   <div class="row wrapsmall terms"><p>Only sellers were underpaid. Select an order to see the details.</p>
   <div class="segments" role="group" aria-label="Filter investors">${['all', 'direct', 'broker'].map((k, i) => btn('filter:' + k, ['All', 'Direct', 'Broker'][i], 'seg', `aria-pressed="${filter === k}"`)).join('')}</div></div>
   <div id="investors">${people()}</div>
   <div class="row summary wrapsmall">${btn('contract', I('lock', 16) + 'Contract ' + esc(short(e.contract)), 'link')}<a href="#ledger" class="link">${e.transactions.length} transactions ${I('arrow', 16)}</a>${btn('checks', e.checks.length + ' simulated rejections ' + I('arrow', 16), 'link')}</div>
  </section>
  <section class="context">
    <div><div class="eyeline">Why Stellar</div><h2>What if the seller can’t receive payment?</h2></div>
    <div><p>In this example, Bo’s account couldn’t accept THKD. The attempted transfer failed in simulation. The contract kept his ${qty(charge(broker))} THKD in reserve while Ada got paid.</p>
    <p>Once Bo enabled the token, anyone could retry. Only Bo’s original wallet could receive the payment. The contract rejected a second request in simulation.</p>
    <div class="proof-links">${btn('step:6', 'Replay the blocked payment '+I('arrow',16),'link')}${btn('signed', 'Check these orders on Stellar '+I('arrow',16),'link')}</div>
    <p>Fictional trades, real Testnet transfers. ${btn('basis','See the published price correction','link')}</p>
    <p>${link('./trial.html', 'Take the operator trial')} · ${link('./market.html', 'Explore market evidence')}</p></div>
  </section>`;
  return record;
}

function people() {
  return table(
    ['Investor', 'Route', 'Order', 'Shares', 'Extra payment', 'Status', ''],
    e.orders
      .filter((o) => filter === 'all' || filter === o.route)
      .map((o) => {
        const route = o.route === 'direct' ? 'Direct' : 'Broker',
          side = o.side === 'sell' ? 'Sell' : 'Buy';
        return `<tr tabindex="0" data-action="investor:${o.id}" aria-label="Details for ${esc(shownName(o))}">
    <td><div class="person">${avatar(o)}<div><b>${esc(shownName(o))}</b><code>${esc(short(o.address))}</code><small>${route} · ${side} ${qty(o.units)}</small></div></div></td>
    <td>${route}</td><td>${side}</td><td>${qty(o.units)}</td>
    <td class="amount">${fmt(charge(o))} <span>THKD</span></td>
    <td>${o.side !== 'sell' ? label('Buyer', 'neutral') : paid(o) ? label('Paid', 'mint', 'check') : label('Pending', 'gold', 'clock')}</td>
    <td class="last">${I('chev', 16)}</td></tr>`;
      })
      .join(''),
    'people',
  );
}

function comparison() {
  const rows = alter(e.orders, 'swap', e.accounts.sponsor);
  const total = (orders) => qty(orders.reduce((s, o) => s + charge(o), 0));
  const net = (orders) =>
    qty(
      orders
        .filter((o) => o.route === 'broker')
        .reduce((s, o) => s + (o.side === 'sell' ? -1 : 1) * o.units, 0),
    );
  const result = (r) =>
    !r
      ? '<i class="spin"></i> Checking…'
      : `<strong class="${r.expected ? 'ok' : 'amber'}">${r.error ? 'Unavailable' : !r.expected ? 'Unexpected' : r.refused ? 'Rejected' : 'Accepted'}</strong>${r.ledger ? `<small>Ledger ${qty(r.ledger)}</small>` : ''}`;
  const matched = pair?.every((r) => r.expected);
  const error = pair?.find((r) => !r.expected);
  openPane(
    'compare',
    'Swap buyer and seller',
    `<h3 class="bigger">Same total. Different recipient.</h3>
 <p>Bo sold the shares. Chi bought them. Swapping their roles would pay Chi instead of Bo, even though the total stays the same.</p>
 ${table(['THKD', 'Original', 'Swapped'], e.orders.map((o, i) => `<tr><td>${esc(shownName(o))}</td><td>${qty(charge(o))}</td><td class="${o.side !== rows[i].side ? 'edit' : ''}">${qty(charge(rows[i]))}</td></tr>`).join('') + `<tr><td>Total due</td><td>${total(e.orders)}</td><td>${total(rows)}</td></tr><tr><td>Broker net</td><td>${net(e.orders)} units</td><td>${net(rows)} units</td></tr><tr><td>Soroban</td><td>${result(pair?.[0])}</td><td>${result(pair?.[1])}</td></tr>`, 'compare')}
 <div role="status">${pair ? `<div class="result ${matched ? 'good' : 'warn'}"><b>${I(matched ? 'shield' : 'alert')}${matched ? 'Swap blocked · BookMismatch #6' : error?.error ? 'Check incomplete' : 'Unexpected contract response'}</b><p>${matched ? 'The contract accepted the approved trades and rejected the swap. Only Bo can receive this order’s payout.' : esc(error?.detail)}</p></div>` : ''}</div>
 <p class="tiny">Two live Stellar Testnet simulations. No signatures or transfers. Amounts show who would be owed money under each file.</p>
 ${btn('signed', 'Check the same file on Stellar ' + I('arrow',17), 'btn primary wide')}
 <a href="#lab" class="btn outline wide" data-action="close">Try another change ${I('arrow', 17)}</a>
 ${pair ? btn('swap', I('reset') + 'Run both again', 'btn outline wide') : ''}`,
  );
}
let pair = null,
  pairId = 0;
async function compare() {
  const version = ++pairId;
  pair = null;
  comparison();
  const result = await Promise.all(
    ['original', 'swap'].map((k) =>
      challenge(e, k).catch((err) => ({ error: true, detail: err.message })),
    ),
  );
  if (version === pairId && currentDialog === 'compare') {
    pair = result;
    comparison();
  }
}

const sampleNames = {
  stellar: 'Stellar example',
  clean: 'Matched files',
  missing: 'Missing pair',
  shared: 'Shared omission',
  fractional: 'Fractional shares',
  swap: 'Swapped roles',
  duplicate: 'Duplicate ID',
  malformed: 'Bad quantity',
};
let preset = 'shared',
  revisedNav = '10.80',
  files = { ...reconciliationSamples.shared },
  fileCheck = null,
  fileVersion = 0;
function resetFileCheck() {
  fileCheck = null;
  fileVersion++;
}
function chooseFile(id, swapped = false) {
  resetFileCheck();
  preset = id;
  revisedNav = id === 'fractional' ? '1.153456' : '10.80';
  files = id === 'stellar'
    ? (swapped ? swappedFiles(e) : stellarFiles(e))
    : { ...reconciliationSamples[id] };
}
function signedPanel() {
  const busy = fileCheck?.status === 'checking';
  const title = {
    matched: 'Orders and price confirmed',
    rejected: 'Stellar rejected the change',
    local: 'Local review only',
    unavailable: 'Check incomplete',
  }[fileCheck?.status];
  const row = (label, check) => check
    ? `<span>${label} <b>${check.accepted ? 'Matched' : 'Rejected #' + check.number}</b> · Ledger ${qty(check.ledger)}</span>` : '';
  return `<div class="signed-box">
    <div class="signed-actions">
      ${btn('check-file',busy ? '<i class="spin"></i>Checking…' : I('shield',17)+'Check on Stellar','btn primary',busy ? 'disabled' : '')}
      ${btn('flip-file',I('swap',16)+'Swap buyer and seller','btn outline')}
      ${btn('reset-file',I('reset',15)+'Restore original','link')}
    </div>
    <div class="signed-status" role="status">
      ${title ? `<div class="file-verdict ${fileCheck.status}"><b>${title}</b>
        <p>${esc(fileCheck.detail)}</p>
        <div class="check-rows">${row('Orders',fileCheck.book)}${row('Price',fileCheck.price)}</div>
        ${fileCheck.status === 'matched' ? btn('verify','Verify the actual payments '+I('arrow',15),'link') : ''}</div>`
        : `<span>${busy ? 'Running two read-only Testnet simulations…' : 'Only the public demo orders and prices can be checked on Testnet. Your CSV stays in this tab.'}</span>`}
    </div>
  </div>`;
}
async function runFileCheck() {
  if (preset !== 'stellar' || fileCheck?.status === 'checking') return;
  const version = ++fileVersion;
  const source = e;
  fileCheck = { status: 'checking' };
  $('#signed').innerHTML = signedPanel();
  let result;
  try {
    result = await checkSigned(source, { ...files }, revisedNav);
  } catch {
    result = { status:'unavailable',detail:'Could not verify this example. Restore it and try again.' };
  }
  if (version !== fileVersion || source !== e) return;
  fileCheck = result;
  if (active === 'reconcile' && $('#signed')) {
    $('#signed').innerHTML = signedPanel();
    $('#report').innerHTML = reconciliationReport();
  }
}
function reconcileView() {
  return (
    title(
      'Check a broker’s trades',
      'Compare sample files to find missing sales before anyone gets paid. This check moves no money.',
      link('./trial.html', 'Take the operator trial', 'btn outline'),
    ) +
    `<div class="reconcile"><div class="scenarios" role="group" aria-label="Examples">${Object.entries(
      sampleNames,
    )
      .map(([k, v]) => btn('sample:' + k, v, 'seg', `aria-pressed="${preset === k}"`))
      .join('')}</div>
 <p>${preset === 'stellar' ? 'These are the three orders from Example. Check them on Stellar, then swap the buyer and seller and check again. Or change the corrected price from 10.80 to 10.81.' : preset === 'shared' ? 'In this separate example, three files agree. Only the trade journal includes Dee’s sale of 4,000 shares. Try changing the corrected price to 10.81.' : preset === 'fractional' ? 'One order includes 10,000.00001 shares. Each payment rounds separately to the nearest token unit.' : preset === 'swap' ? 'The file lists the buyer as the seller. The total stays the same. Compare the individual payments.' : 'In this separate example, one customer sells 4,000 shares and another buys them. If both trades disappear, the broker’s balance still looks right.'}</p>
 ${preset === 'stellar' ? `<div id="signed">${signedPanel()}</div>` : ''}
 <div class="inputs">
 <section class="files"><h2>${preset === 'stellar' ? 'Example orders' : 'Broker orders'}</h2>
 <div class="navinput"><label for="revised">Corrected price (THKD)</label><input id="revised" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" maxlength="17" value="${esc(revisedNav)}"></div>
 <label for="orders">Paste or edit fictional CSV. All four files stay in this tab.</label>
 <textarea id="orders" spellcheck="false" autocomplete="off" maxlength="10000" rows="8" wrap="off">${esc(files.orders)}</textarea>
 <details><summary>Independent records</summary>
 ${['controls', 'approved', 'executions'].map((k, i) => `<label for="${k}">${['Broker’s gross totals', 'Transfer agent’s reference orders', 'Independent execution journal'][i]}</label><textarea id="${k}" spellcheck="false" autocomplete="off" maxlength="10000" rows="${i ? 7 : 3}" wrap="off">${esc(files[k])}</textarea>`).join('')}</details>
 ${btn('sample:' + preset, I('reset', 15) + 'Restore example', 'link')}
 </section>
 <section id="report" aria-live="polite">${reconciliationReport()}</section></div>
 <div class="context"><h2>Before approval</h2><div><p>Compare the incoming file with the journal by order ID and customer. Each seller’s shares are multiplied by the price increase and rounded to seven decimal places. Overpaying one customer never offsets another’s shortfall.</p><p>The report is an unsigned estimate. Confirm the price, recipient addresses and source independence separately. Trades omitted everywhere remain invisible. Use fictional data. These files never enter a signed Testnet run.</p>
 <a href="#lab" class="link">Test the signed three-order case ${I('arrow', 16)}</a></div></div></div>`
  );
}
function impactReport(report) {
  if (report.reason) return `<p class="price-error">${esc(report.reason)}</p>`;
  const { shortfall, excess, sellers, journalTotal, incomingTotal, delta } = report;
  const asAmount = (s) => s.replace(/^[0-9]+/, (whole) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, ','));
  const discrepancy = shortfall !== '0' || excess !== '0';
  const amount = shortfall !== '0' ? shortfall : excess !== '0' ? excess : journalTotal;
  const meaning = shortfall !== '0' ? 'Missing seller payments' : excess !== '0' ? 'Excess payments' : 'Total owed to sellers';
  const changed = sellers.filter((r) => r.incoming !== r.expected);
  const row = (customer, incoming, expected) =>
    `<tr><td>${esc(customer)}</td><td${incoming === expected ? '' : ' class="edit"'}>${asAmount(incoming)}</td><td>${asAmount(expected)}</td></tr>`;
  return `<div class="impact">
    <span>${meaning} · THKD</span><strong>${asAmount(amount)}</strong>
    <div>${asAmount(delta)} per share${shortfall !== '0' && excess !== '0' ? ' · ' + asAmount(excess) + ' THKD would be overpaid' : ''}</div>
    ${table([discrepancy ? 'Affected' : 'Seller', 'Incoming', 'Journal'],
      (discrepancy ? changed : sellers).map(r => row(r.customer + ' · ' + r.id, r.incoming, r.expected)).join('') +
      row('All sellers', incomingTotal, journalTotal), 'audit')}
    <div class="row wrapsmall"><span>Local estimate · No payment</span>${btn('review', I('download', 15) + 'Export review', 'link')}</div>
  </div>`;
}
function currentReview() {
  return preset === 'stellar' ? stellarReview(e,files,revisedNav,fileCheck) : reviewCorrection(files,revisedNav);
}
function reconciliationReport() {
  const report = currentReview();
  const {
    ok,
    status,
    controlsMatch,
    bookMatch,
    journalMatch,
    metrics: m,
    expected: t,
    issues,
    differences,
  } = report.checks;
  const name = ok && report.reason ? 'Review the price' : {
    invalid: 'Fix the file',
    ready: preset === 'stellar' ? 'Local files agree' : 'Ready for review',
    controls_failed: 'Hold for reconciliation',
    book_mismatch: 'Hold for review',
    journal_mismatch: 'Journal mismatch',
  }[status];
  const lines = [...issues, ...differences];
  const ready = report.decision !== 'Hold';
  const awaiting = report.stellar && ok && !report.reason && ['unchecked','checking'].includes(report.stellar.status);
  return `<div class="row wrapsmall"><h2>${name}</h2>${label(ready ? 'Matched' : awaiting ? 'Awaiting Stellar' : 'On hold', ready ? 'mint' : 'gold', ready ? 'check' : 'alert')}</div>
 ${report.stellar?.status === 'rejected' && ok ? '<p>The file totals agree, but this price was never approved. Restore 10.80 before checking again.</p>' : ''}
 ${impactReport(report)}
 ${status !== 'invalid' ? fact('Broker totals', controlsMatch ? 'Match' : 'Mismatch') + fact('Reference orders', bookMatch ? 'Match' : 'Mismatch') + fact('Execution journal', journalMatch ? 'Match' : 'Mismatch') : ''}
 ${
   m && t
     ? '<details class="gross"><summary>Compare broker totals</summary>' + table(
         ['Broker', 'Orders', 'Control'],
         [
           ['Net units', 'netUnits'],
           ['Sold', 'salesUnits'],
           ['Bought', 'buysUnits'],
           ['Sell orders', 'salesCount'],
           ['Buy orders', 'buysCount'],
         ]
           .map(
             ([title, k]) =>
               `<tr><td>${title}</td><td class="${m[k] === t[k] ? '' : 'edit'}">${qty(m[k])}</td><td>${qty(t[k])}</td></tr>`,
           )
           .join(''),
         'audit',
       ) + '</details>'
     : ''
 }
 ${
   lines.length
     ? `<ul>${lines
         .slice(0, 8)
         .map((s) => '<li>' + esc(s) + '</li>')
         .join(
           '',
         )}</ul>${lines.length > 8 ? '<p>And ' + (lines.length - 8) + ' more differences.</p>' : ''}`
     : '<p>All four records agree. Confirm their sources before signing.</p>'
 }`;
}

function lab() {
  const priceCheck = selected === 'wrong_date' || selected === 'wrong_price';
  const rows = alter(e.orders, selected, e.accounts.sponsor);
  const net = rows
    .filter((o) => o.route === 'broker')
    .reduce((n, o) => n + o.units * (o.side === 'sell' ? -1 : 1), 0);
  return (
    title(
      'Test the payment rules',
      'Change one detail and see if the Stellar contract rejects it. This simulation moves no money.',
      btn('checks', I('receipt') + 'Recorded checks'),
    ) +
    `
 <div class="labarea"><section class="card options"><h2>Choose a test</h2>
 ${Object.entries(challenges)
   .map(([k, [name]], i) =>
     btn(
       'choose:' + k,
       `<span>0${i + 1}</span>${name}${I('chev', 16)}`,
       'option',
       `aria-pressed="${selected === k}"`,
     ),
   )
   .join('')}</section>
 <section class="card challenge"><div class="row"><h2>${challenges[selected][0]}</h2>${label('Testnet RPC', 'lavender', 'lab')}</div>
 <p>${challenges[selected][1]}</p>
 ${
   priceCheck
     ? table(
         ['Field', 'Reviewer signed', 'Test input'],
         [
           ['Fund / Class', 'EP / A-HKD', 'EP / A-HKD'],
           ['NAV date', '2016-02-23', selected === 'wrong_date' ? '2016-02-24' : '2016-02-23'],
           ['Revision', 'R1', 'R1'],
           ['New NAV', '10.80', selected === 'wrong_price' ? '10.81' : '10.80'],
         ]
           .map(
             ([title, source, trial]) =>
               '<tr><td>' +
               title +
               '</td><td>' +
               source +
               '</td><td class="' +
               (source !== trial ? 'edit' : '') +
               '">' +
               trial +
               '</td></tr>',
           )
           .join(''),
         'book',
       )
     : table(
         ['Investor', 'Locked order', 'Test input', 'Units'],
         e.orders
           .map((o) => {
             const row = rows.find((r) => r.id === o.id),
               different = !row || row.address !== o.address || row.side !== o.side;
             const text = !row
               ? 'Removed'
               : row.address !== o.address
                 ? 'Sponsor wallet'
                 : selected === 'replay' && o.id === 1
                   ? 'Pay again'
                   : row.side === 'buy'
                     ? 'Buy'
                     : 'Sell';
             return `<tr><td>${esc(shownName(o))}</td><td>${o.side === 'sell' ? 'Sell' : 'Buy'}</td><td class="${different || text === 'Pay again' ? 'edit' : ''}">${text}</td><td>${row ? qty(row.units) : '—'}</td></tr>`;
           })
           .join(''),
         'book',
       )
 }
 <div class="equation"><div><small>Broker net</small><b>${qty(net)} units</b></div><div><small>Gross orders</small><b>${rows.length} of 3</b></div><div><small>Target function</small><b>${priceCheck ? 'verify_price' : selected === 'replay' ? 'pay' : 'verify'}</b></div></div>
 <div class="row wrapsmall"><span class="quiet">${I('lock', 15)} No funds move</span>${btn('challenge', running ? '<i class="spin"></i>Checking…' : I('play', 16) + 'Run on Testnet', 'btn primary', running ? 'disabled' : '')}</div>
 <div aria-live="polite">${testResult ? `<div class="result ${testResult.expected ? 'good' : 'warn'}"><b>${testResult.expected ? I('shield') : I('alert')}${testResult.expected ? (testResult.refused ? 'Contract rejected the change' : 'Original book accepted') : testResult.error ? 'Simulation unavailable' : 'Unexpected contract response'}</b><p>${esc(testResult.detail)}${testResult.ledger ? ' · Ledger ' + qty(testResult.ledger) : ''}</p></div>` : ''}</div>
 </section></div>
 <section class="card sectionpad">${priceCheck ? '<h2>Why the date matters</h2><p>One published fund notice lists €96.45 on two dates but corrects them to €97.10 and €97.11. On 2,000 units a one-day mix-up costs €20. This separate THKD case uses the same safeguard. A reviewer commits the price for this class, currency, NAV date and revision before the administrator can apply it.</p><p>The reviewer must verify the source. The contract can enforce agreement, but cannot authenticate the fund’s price notice.</p>' : `<h2>Why the net can mislead</h2><p>Bo exits and Chi buys 10,000 units through one broker. The fund sees an unchanged position. If someone swaps their roles, both the broker balance and the total seller compensation stay the same. The wrong person would receive 300 THKD.</p><p>ExitParity compares the submitted file with the record the broker and transfer agent approved before the price correction. A payout can only reach its original destination. Try the original file to confirm that the contract still accepts an unchanged record.</p>`}
 ${btn('contract', 'Inspect deployed contract ' + I('arrow', 15), 'link')}</section>`
  );
}

function txRows() {
  const q = term.toLowerCase().trim();
  const found = e.transactions
    .filter((t) =>
      [t.id, t.title, t.hash, t.ledger].some((x) => String(x).toLowerCase().includes(q)),
    )
    .reverse();
  return found.length
    ? table(
        ['Transaction', 'Ledger', 'Time (UTC)', 'Hash', 'Result', ''],
        found
          .map(
            (t) => `<tr data-action="tx:${esc(t.id)}" tabindex="0">
 <td><b>${esc(t.title)}</b></td><td>${qty(t.ledger)}</td><td>${when(t.at).replace(' UTC', '')}</td><td><code>${short(t.hash, 6)}</code></td><td>${label('Success', 'mint', 'check')}</td><td class="last">${I('chev', 16)}</td></tr>`,
          )
          .join(''),
        'history',
      )
    : '<div class="empty">No matching transactions. Try the action, hash or ledger number.</div>';
}
function ledger() {
  return (
    title(
      'Payment receipts',
      'Follow the example from setup to payment. Select a transaction to check it on Stellar Testnet.',
      btn('download', I('download') + 'Export evidence') +
        btn('verify', I('shield') + 'Verify on Stellar', 'btn primary'),
    ) +
    `
 <section class="card group"><div class="sectionHead"><h2>Transaction history <span class="count">${e.transactions.length}</span></h2>
 <label class="search">${I('search', 16)}<input type="search" id="search" placeholder="Action, hash or ledger" value="${esc(term)}" aria-label="Search transactions"></label></div><div id="matches">${txRows()}</div></section>
 <section class="card sectionpad"><div class="row wrapsmall"><div><h2>Rejected simulations</h2><p>${e.checks.length} checks were run against Testnet without submitting failed payments.</p></div>${btn('checks', 'Inspect checks ' + I('arrow', 16))}</div></section>`
  );
}
function investor(o) {
  const seller = o.side === 'sell',
    t = seller ? tx(o.route === 'direct' ? 'pay-ada' : 'pay-bo') : null;
  openPane(
    'investor',
    'Investor details',
    `<div class="row identity"><div class="person">${avatar(o)}<h3>${esc(shownName(o))}</h3></div>${label(seller ? 'Paid' : 'Ineligible', seller ? 'mint' : 'neutral')}</div>
 ${fact('Route', o.route === 'broker' ? 'Broker account' : 'Direct holding')}
 ${fact('Original trade', (seller ? 'Sell ' : 'Buy ') + qty(o.units) + ' FUND')}
 ${fact('Original value', fmt(o.units * e.price) + ' THKD')}
 ${fact('Corrected value', fmt(o.units * e.correctedPrice) + ' THKD')}
 ${fact('Seller correction', fmt(charge(o)) + ' THKD')}
 <div class="box">${!seller ? 'Chi bought units and is outside this seller correction. A purchase-side adjustment would need a separate administrator review.' : o.route === 'direct' ? 'Ada redeemed all her shares for 107,701.34625 THKD. The price correction added 300.00375 THKD to that wallet.' : 'The broker recorded Bo’s original sale internally. Only the correction moves to his individual Testnet wallet. His first simulated payment failed until he opened a THKD trustline.'}</div>
 ${codeBlock('Bound wallet', o.address, 'account')}
 ${t ? btn('tx:' + t.id, 'Open payment receipt ' + I('arrow', 16), 'btn primary wide') : btn('tx:accept', 'View approved trade record ' + I('arrow', 16), 'btn outline wide')}`,
  );
}
function receipt(t) {
  openPane(
    'receipt',
    'Transaction receipt',
    `<div class="row wrapsmall">${label('Success', 'mint', 'circle')}<small>Stellar Testnet</small></div><h3 class="bigger">${esc(t.title)}</h3>
 ${fact('Ledger', qty(t.ledger))}${fact('Confirmed', when(t.at))}
 ${t.id.startsWith('pay-') ? fact('Correction', fmt(charge(e.orders[t.id === 'pay-ada' ? 0 : 1])) + ' THKD') + codeBlock('Destination', e.accounts[t.id.slice(4)], 'account') : ''}
 ${codeBlock('Transaction hash', t.hash, 'tx')}
 ${link('https://horizon-testnet.stellar.org/transactions/' + t.hash, 'Open raw Horizon receipt', 'btn outline wide')}
 ${btn('verify', I('shield') + 'Verify this case', 'btn primary wide')}`,
  );
}
function checks() {
  openPane(
    'checks',
    'Protection checks',
    `<div class="list">${e.checks.map((c) => `<article><div class="row"><small>Ledger ${qty(c.ledger)}</small>${label('Rejected', 'mint', 'check')}</div><h3>${esc(c.title)}</h3><code>${esc(c.error)}</code></article>`).join('')}</div>
 <a href="#lab" data-action="close" class="btn primary wide">Open challenges ${I('arrow')}</a>`,
    'These RPC simulations ran at the indicated points in the original Testnet session. No failed transaction was broadcast. The lab runs new checks against the current contract.',
  );
}
function contract() {
  openPane(
    'contract',
    'Contract & approvals',
    `
 ${codeBlock('Soroban contract', e.contract, 'contract')}
 ${fact('Case ID', esc(e.caseId))}
 ${codeBlock('Wasm SHA-256', e.wasmHash)}
 ${codeBlock('Independent reviewer', e.accounts.reviewer, 'account')}${btn('tx:attest_book', 'Execution journal ' + I('arrow', 15), 'link')} · ${btn('tx:attest_price', 'Signed price ' + I('arrow', 15), 'link')}
 ${codeBlock('Broker', e.accounts.broker, 'account')}${btn('tx:propose', 'View proposed orders ' + I('arrow', 15), 'link')}
 ${codeBlock('Transfer agent', e.accounts.admin, 'account')}${btn('tx:accept', 'View signed approval ' + I('arrow', 15), 'link')}
 ${codeBlock('THKD settlement asset', e.assets.THKD.contract, 'contract')}
 ${codeBlock('FUND share asset', e.assets.FUND.contract, 'contract')}`,
  );
}
const walkthrough = [
  [
    'Issue the initial positions',
    'Ada owns 10,000.125 shares directly. The broker holds 10,000 units for Bo in a pooled account. All positions and assets are synthetic.',
    'issue',
  ],
  [
    'Two exits, one visible redemption',
    'Ada redeems 10,000.125 shares for 107,701.34625 THKD on Stellar. Bo sells and Chi buys 10,000 shares on the broker’s books. The pooled balance stays at 10,000.',
    'redeem',
  ],
  [
    'Commit the individual orders',
    'A reviewer signs the independent execution journal first. The broker must submit all three rows, including both offsetting trades. The transfer agent signs the identical record. After approval neither can replace the payout list.',
    'accept',
  ],
  [
    'Correct the original price',
    'The reviewer signs 10.80 for the approved class, currency, date and revision. The administrator matches it. Ada is owed 300.00375 THKD and Bo is owed 300. A calculation on the broker net alone would miss Bo.',
    'correct',
  ],
  [
    'Lock the entire obligation',
    'Offering 599 failed in simulation. The sponsor deposits 600.00375 THKD into the contract, enough for both sellers.',
    'fund',
  ],
  [
    'Pay the direct holder',
    'Ada receives 300.00375 THKD. Her original redemption and correction now total 108,001.35 THKD. Bo’s share stays in the contract.',
    'pay-ada',
  ],
  [
    'A wallet cannot receive THKD',
    'The simulated transfer to Bo fails because he has no THKD trustline. His claim stays open, Ada keeps her payment and the reserve still holds 300.',
    'blocked',
  ],
  [
    'Restore access and retry',
    'Bo creates his trustline. The contract sends 300 THKD to the original wallet, exhausting the reserve. Chi was a buyer and receives no seller payment.',
    'pay-bo',
  ],
  [
    'Same outcome for both sellers',
    'Each seller recovered 0.03 THKD per unit. A second simulated request for Bo’s order failed with AlreadyPaid. You can challenge the recorded orders live.',
    'duplicate',
  ],
];
function replay(index) {
  const snap = e.snapshots[index],
    [name, explanation, proof] = walkthrough[index];
  const t = tx(proof),
    c = e.checks.find((x) => x.id === proof);
  openPane(
    'replay',
    'Settlement replay',
    `
  <div class="row">${label('Recorded step ' + (index + 1) + ' of ' + walkthrough.length, 'lavender', 'clock')}<small>Ledger ${qty(snap.ledger)}</small></div>
  <div class="progressRail">${walkthrough.map(([title], i) => btn('step:' + i, '', i <= index ? 'fill' : '', `aria-label="${esc(title)}" title="${esc(title)}"`)).join('')}</div>
  <h3 class="bigger">${name}</h3><p>${explanation}</p>
  <div class="box replayBalance">
   ${fact('Ada’s share balance', qty(snap.adaFUND) + ' FUND')}
   ${fact('Pooled share balance', qty(snap.brokerFUND) + ' FUND')}
   ${fact('Correction paid', fmt(snap.paid) + ' THKD')}
   ${fact('Still owed', fmt(snap.owed) + ' THKD')}
   ${fact('In reserve', fmt(snap.reserve) + ' THKD')}
  </div>
  <div class="proof">${t ? link(explorer('tx', t.hash), 'Open transaction ' + short(t.hash)) : `<small>RPC simulation · ${esc(c?.error)}</small>`}</div>
  <div class="row">${btn('step:' + (index - 1), I('left', 16) + 'Previous', 'btn outline', !index ? 'disabled' : '')}
  ${index === 8 ? `<a href="#lab" class="btn primary" data-action="close">Challenge records ${I('arrow', 16)}</a>` : btn('step:' + (index + 1), 'Next step ' + I('arrow', 16), 'btn primary')}</div>`,
  );
}
function about() {
  openPane(
    'about',
    'About ExitParity',
    `<p class="lead">Two sellers exited at the same incorrect price. Only one redemption appeared separately on the fund’s books.</p>
 <h3>How it works</h3><p>One broker combines Bo’s sale and Chi’s purchase. The matching trades cancel out in the broker’s total. A separate reviewer signs the execution journal. Before a correction, the broker signs all three orders, including Ada’s direct exit. The transfer agent approves the same record and must match the reviewer’s signed NAV date and price. A separate sponsor funds the shortfall.</p><p>The contract keeps the original recipient for each order. A failed transfer leaves a payable claim, and a completed one cannot be paid a second time.</p>
 <h3>What is real</h3><p>Testnet share issuance, Ada’s redemption, the journal and price approvals, the funded reserve and both correction payments have transaction receipts. The broker’s customer trades and the three names are synthetic. The demo controls all eight disposable identities. It demonstrates separate authorizations, with no participating institution.</p>
 <h3>What requires trust</h3><p>A reviewer must independently source the journal and the fund’s price revision. If every source omits a trade or both approvers accept a wrong price, a contract cannot infer the truth. One deployment covers one class and date. Fund-side adjustments, legal decisions and real customer data are outside this example.</p>
 <div class="box">Built by CreativesOnChain for Stellar Hacks Full Orbit. THKD and FUND are valueless test assets.</div>${btn('basis', 'Review the historical example ' + I('arrow', 16), 'btn outline wide')}`,
  );
}
function basis() {
  openPane(
    'basis',
    'Price correction source',
    `<h3>February 23, 2016</h3><p>The Value Partners China A-Share Select Fund disclosed an incorrect net asset value (NAV) for its Class A HKD Hedged units. The published price pair is the basis for this fictional case.</p>
 ${fact('Reported NAV', 'HK$10.77')}${fact('Restated NAV', 'HK$10.80')}${fact('Difference per unit', 'HK$0.03')}
 <p>A hypothetical full exit of 10,000 units therefore has a 300-dollar shortfall. The contract uses five decimals for shares and seven for money. Each sale rounds once to the nearest token atom, with ties rounded up.</p>
 ${link('https://www.dbs.com.hk/iwov-resources/pdf/investments/fundshareholders/ea10-Value-026-en.pdf#page=4', 'Open the price notice · p. 4', 'btn outline wide')}
 <h3>Why broker records matter</h3><p>In a separate case, the SEC found that netting at the intermediary level could leave investors with different compensation for identical trades. The Calvert case concerned an overvaluation. This example uses the opposite price direction.</p>
 ${link('https://www.sec.gov/files/litigation/admin/2016/ia-4554.pdf#page=5', 'SEC order · paragraphs 17–21')}<p>${link('./market.html', 'Explore 231 historical price rows')}</p>
 <div class="box">Aster Growth Fund and all customer details are fictional. Only the prices are historical. No claim is made that the named fund had a broker netting incident or used Stellar.</div>`,
  );
}

function receiptSummary(confirmed) {
  const final = e.snapshots.at(-1);
  const receiptRow = (id, name, value) =>
    btn('tx:' + id, `<span>${esc(name)}</span><b>${qty(value)} THKD ${I('chev',16)}</b>`, 'receipt-row');
  return `<div class="proof-receipts">
    <strong>${confirmed ? 'Verified transfers' : 'Recorded transfers · Not verified live'}</strong>
    ${receiptRow('fund','Reserve funded',e.snapshots.find(s => s.stage === 'fund').reserve)}
    ${e.orders.filter(paid).map(o => receiptRow(o.route === 'direct' ? 'pay-ada' : 'pay-bo',shownName(o),charge(o))).join('')}
    <div class="receipt-balance">Still owed <b>${qty(final.owed)} THKD</b></div>
    ${btn('contract', I('lock',15) + 'Contract ' + esc(short(e.contract)), 'link')}
  </div>`;
}
function verifyPane(result, pending) {
  const state = {
    verified: 'Verified on Stellar',
    unavailable: 'RPC unavailable',
    partial: 'Partial verification',
    mismatch: 'Evidence mismatch',
  };
  openPane(
    'verify',
    'Verify on Stellar',
    `<div class="verifyBox ${pending ? '' : result.status}">${pending ? '<i class="spin"></i>' : I(result.status === 'verified' ? 'shield' : 'info', 25)}
 <div><h3>${pending ? 'Contacting Stellar Testnet…' : state[result.status]}</h3><small>${pending ? 'Reading the contract and receipts' : (result.ledger ? 'Ledger ' + qty(result.ledger) + ' · ' : '') + when(result.checkedAt)}</small></div></div>
 ${receiptSummary(!pending && result.status === 'verified')}
 <p>${pending ? 'Checking live balances, transfers and receipts on Stellar Testnet…' : result.status === 'verified' ? 'Select an amount to open its transaction. The buyer received no seller payment.' : 'The amounts above come from the saved record. Review the live checks below before relying on it.'}</p>
 ${!pending && result.status !== 'verified' ? btn('run', 'Start a fresh Testnet run ' + I('arrow',16),'btn outline wide') : ''}
 ${result.results.map((r) => `<div class="verification"><i class="${r.status === 'verified' ? 'ok' : 'amber'}">${I(r.status === 'verified' ? 'circle' : 'alert', 20)}</i><div><b>${esc(r.title)}</b><p>${esc(r.detail)}</p></div></div>`).join('')}
 <p class="tiny">The browser checks Horizon if receipts expire from Stellar RPC. Testnet resets can also remove the contract.${e.contract === original?.contract ? ' ' + link('https://github.com/CreativesOnchain/ExitParity#run-a-new-case-locally', 'Check archived receipts offline') : ''}</p>
 ${pending ? '' : btn('verify', I('reset') + 'Verify again', 'btn outline wide')}`,
  );
}
let sequence = 0,
  pendingChecks = null;
function paintCheck() {
  const slot = $('.proofstate');
  if (slot) {
    const focused = slot.contains(document.activeElement);
    slot.innerHTML = readout();
    if (focused) slot.querySelector('button').focus({ preventScroll: true });
    $('.redo').disabled = !!pendingChecks;
    $('.stagefront').classList.toggle('reading', !!pendingChecks);
    $('.stagefront').classList.toggle('conflict', verified?.status === 'mismatch');
  }
}
async function verify(show = true) {
  if (pendingChecks) {
    if (show) verifyPane({ results: pendingChecks }, true);
    return;
  }
  const num = ++sequence,
    record = e,
    rows = [];
  pendingChecks = rows;
  verified = null;
  paintCheck();
  if (show) verifyPane({ results: [] }, true);
  let result;
  try {
    result = await verifyLedger(record, {
      timeoutMs: 30_000,
      onResult: (r) => {
        if (num !== sequence) return;
        rows.push(r);
        if (currentDialog === 'verify') verifyPane({ results: rows }, true);
      },
    });
  } catch {
    result = { status: 'unavailable', results: [], checkedAt: new Date().toISOString() };
  }
  if (num !== sequence || record !== e) return;
  pendingChecks = null;
  verified = result;
  if (currentDialog === 'verify') verifyPane(result, false);
  paintCheck();
}

function download(data = e, filename = 'exitparity-' + e.contract.slice(0, 8) + '.json') {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
const hosted = location.protocol === 'https:';
async function loadRun() {
  if (hosted) return runState || { browser: true, available: true, busy: false };
  if (location.protocol === 'file:') return null;
  try {
    const r = await fetch('./api/run', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
    if (!r.ok || !r.headers.get('content-type')?.includes('application/json')) return null;
    return await r.json();
  } catch {
    return null;
  }
}
function runPane() {
  const s = runState,
    ev = s?.evidence,
    final = ev?.stage === 'complete' && !s.busy && !s.error;
  const stage = runSteps.findIndex(([id]) => id === ev?.stage);
  const online = s?.available;
  if (s?.disconnected) {
    openPane(
      'run',
      'Connection interrupted',
      `<p>The local server stopped responding. A submitted payment may still complete. Check the current run before starting over.</p>${ev?.contract ? link(explorer('contract', ev.contract), 'Inspect the last known contract') : ''}<div class="box">The local runner stores checkpoints under .local/sessions. To continue after a server restart, use the matching session ID with the CLI as described in the README.</div>${btn('run', I('reset') + 'Check connection', 'btn outline wide')}`,
    );
    return;
  }
  const next = runSteps[stage + 1];
  openPane(
    'run',
    online ? 'New Testnet run' : 'Run from source',
    `<p>This creates disposable identities, issues test assets and deploys a separate contract. The published case stays available. No personal wallet or real funds are involved.</p>
 ${
   online
     ? `${progressMarkup(s, ev, final)}
 <div class="stages">${runSteps.map(([id, text], i) => `<div class="stage ${i <= stage ? 'done' : ''}"><span>${i <= stage ? I('check', 15) : i === stage + 1 && s.busy ? '<i class="spin"></i>' : i + 1}</span>${text}</div>`).join('')}</div>
 ${ev ? `<p class="tiny">${ev.transactions.length} confirmed transactions · ${ev.checks.length} simulated rejections</p>` : ''}
 ${ev?.contract ? link(explorer('contract', ev.contract), 'Inspect new contract') : ''}
 ${s.busy ? '' : final ? btn('use', 'Open completed run ' + I('arrow'), 'btn primary wide') + btn('start:complete:new', I('plus') + 'Run another case', 'btn outline wide') : btn('start:complete', I('play', 15) + (s.stage ? 'Resume to completion' : 'Run all stages'), 'btn primary wide') + (next ? btn('start:' + next[0], 'Next · ' + next[1], 'btn outline wide') : '') + (s.error ? btn('start:complete:new', 'Start over', 'btn outline wide') : '')}`
     : `<div class="box">You’re in the read-only viewer. For a fresh deployment, use the hosted example or start the full runner locally.</div>${link('https://creativesonchain.github.io/ExitParity/#overview','Open hosted example','btn outline wide')}<pre>pnpm install --frozen-lockfile\npnpm start</pre><p>Open <code>http://127.0.0.1:4786</code> and select Example → New run. The contract build is included.</p><p>You can verify the current case and challenge its records here without deploying another contract.</p>
 ${btn('verify', I('shield') + 'Verify existing case', 'btn primary wide')}`
 }`,
  );
}
function paintRunButton() {
  document.body.classList.toggle('has-run', !!(runState?.busy || runState?.evidence || runState?.error));
  $('#run').innerHTML = runState?.busy
    ? '<i class="spin"></i>Running…'
    : runState?.evidence
      ? I('layers', 16) + 'My run'
      : I('plus', 17) + 'New run';
}
function updateSession() {
  paintRunButton();
  if (currentDialog === 'run') runPane();
  clearTimeout(runTimer);
  if (runState?.busy && !runState.browser)
    runTimer = setTimeout(async () => {
      const v = await loadRun();
      if (v && v.csrf === runState?.csrf) {
        runState = v;
        missedPolls = 0;
      } else if (v || ++missedPolls >= 3) {
        runState = { ...runState, busy: false, disconnected: true };
        toast('Local runner disconnected. Check your session.');
      }
      updateSession();
    }, 2300);
}
// Hosted judges run their own disposable Testnet session in this tab.
// The local Node runner remains available for disk-backed checkpoints.
let browserRun;
async function launchInBrowser(stage, fresh) {
  if (runState?.busy) return;
  if (fresh) browserRun = undefined;
  runState = {
    browser: true,
    available: true,
    busy: true,
    stage,
    error: null,
    evidence: browserRun?.getEvidence(),
    note: 'Preparing a Testnet session…',
  };
  updateSession();
  try {
    if (!browserRun) {
      const { createRun } = await import('./browser-run.js');
      browserRun = createRun();
    }
    runState.evidence = await browserRun.advance(stage, (ev, note) => {
      runState.evidence = ev;
      runState.note = String(note)
        .replace(/[0-9a-f]{64}/gi, '')
        .trim();
      if (currentDialog === 'run') runPane();
    });
  } catch (err) {
    runState.error =
      err?.name === 'TimeoutError' || /timed out|failed to fetch/i.test(err?.message || '')
        ? 'Stellar did not respond in time. Keep this tab open and choose Resume to check progress before continuing.'
        : String(err?.message || 'Stellar Testnet is unavailable.').slice(0, 235);
  } finally {
    runState.busy = false;
    updateSession();
    if (currentDialog !== 'run')
      toast(runState.error ? 'Check your Testnet run' : 'Testnet stage complete');
  }
}

function progressMarkup(s, ev, final) {
  let message =
    'Run every stage in a few minutes or step through the settlement. Testnet faucet limits can affect timing.';
  if (s.busy) message = s.note || 'Running on Stellar Testnet…';
  else if (s.error) message = s.error;
  else if (final)
    message = 'All stages complete. Open this run to verify its contract and receipts.';
  const snapshot = ev?.snapshots?.at(-1);
  const stages = ev?.transactions?.length || 0;
  const amounts =
    snapshot?.contractStage >= 3
      ? `<div class="runBalance"><span>Paid <b>${qty(snapshot.paid)}</b></span><span>Owed <b>${qty(snapshot.owed)}</b></span><span>Reserved <b>${qty(snapshot.reserve)}</b></span></div>`
      : '';
  return `<div class="box" role="status">${esc(message)}
    ${s.browser && !final ? '<small>Keep this tab open. Each session uses new Testnet keys held only in memory.</small>' : ''}
    ${s.busy || stages ? `<progress value="${stages}" max="16" aria-label="Confirmed transactions"></progress>${amounts}` : ''}
  </div>`;
}

async function launch(stage, fresh) {
  if (hosted) return launchInBrowser(stage, fresh);
  if (!runState?.available || runState.busy) return;
  runState.busy = true;
  runPane();
  try {
    const response = await fetch(
      './api/run?stage=' + encodeURIComponent(stage) + (fresh ? '&new=yes' : ''),
      { method: 'POST', headers: { 'x-exitparity': runState.csrf } },
    );
    const v = await response.json();
    if (!response.ok) throw Error(v.error);
    runState = v;
  } catch (err) {
    runState.busy = false;
    runState.error = err.message;
  }
  updateSession();
}
function use(record) {
  if (!record || record.stage !== 'complete') return;
  resetFileCheck();
  closePane();
  e = record;
  sequence++;
  pendingChecks = null;
  verified = null;
  testResult = null;
  filter = 'all';
  term = '';
  selected = 'swap';
  location.hash = 'overview';
  render();
  verify(false);
  updateSession();
  window.scrollTo(0, 0);
}

async function go(b) {
  const [cmd, id, flag] = b.dataset.action.split(':');
  switch (cmd) {
    case 'watch':
      return watchDemo();
    case 'dismiss-movie':
      return $('#walkthrough').close();
    case 'explain':
      $('#offsets').focus({ preventScroll: true });
      return $('#offsets').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    case 'skip':
      main.focus();
      return;
    case 'close':
      return closePane();
    case 'step':
      return replay(Number(id));
    case 'about':
      return about();
    case 'network':
      return openPane(
        'network',
        'Stellar Testnet',
        `<p>All amounts in this case are valueless test tokens. Run a fresh check to verify balances and transfers.</p>
 ${fact('Record captured', when(e.generatedAt))}${fact('Confirmed transactions', e.transactions.length)}
 ${codeBlock('RPC', 'https://soroban-testnet.stellar.org')}
 ${btn('verify', I('shield') + 'Verify on Stellar', 'btn primary wide')}${btn('contract', 'Contract details', 'btn outline wide')}`,
      );
    case 'basis':
      return basis();
    case 'copy':
      try {
        await navigator.clipboard.writeText(b.dataset.value);
        b.innerHTML = I('check', 15);
        b.setAttribute('aria-label', 'Copied');
        setTimeout(() => {
          b.innerHTML = I('copy', 15);
          b.setAttribute('aria-label', b.title);
        }, 1600);
      } catch {
        const text = b.parentElement.querySelector('code');
        if (text) window.getSelection().selectAllChildren(text);
      }
      return;
    case 'download':
      return download();
    case 'review':
      return download(currentReview(), 'exitparity-local-review.json');
    case 'verify':
      return verify();
    case 'proof':
      return verified ? verifyPane(verified, false) : verify();
    case 'refresh':
      return verify(false);
    case 'more': {
      const el = $('#detail');
      el.focus({ preventScroll: true });
      el.scrollIntoView({
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
      return;
    }
    case 'swap':
      return compare();
    case 'signed':
      closePane();
      chooseFile('stellar');
      location.hash = 'reconcile';
      return;
    case 'check-file':
      return runFileCheck();
    case 'flip-file':
    case 'reset-file':
      if (cmd === 'flip-file') {
        resetFileCheck();
        files = swappedFiles(e);
      } else chooseFile('stellar');
      render();
      document.querySelector('[data-action="check-file"]').focus({ preventScroll: true });
      return;
    case 'sample':
      chooseFile(id);
      render();
      document
        .querySelector('[data-action="sample:' + preset + '"]')
        .focus({ preventScroll: true });
      return;
    case 'filter':
      filter = id;
      $('#investors').innerHTML = people();
      document
        .querySelectorAll('.segments button')
        .forEach((node) => node.setAttribute('aria-pressed', String(node === b)));
      return;
    case 'checks':
      return checks();
    case 'contract':
      return contract();
    case 'investor':
      return investor(e.orders.find((o) => o.id === Number(id)));
    case 'tx':
      return receipt(tx(id));
    case 'choose':
      if (!running) {
        selected = id;
        testResult = null;
        render();
      }
      return;
    case 'challenge': {
      if (running) return;
      running = true;
      testResult = null;
      const source = e,
        choice = selected;
      render();
      let result;
      try {
        result = await challenge(source, choice);
      } catch (err) {
        result = { error: true, detail: err.message };
      }
      if (source === e && choice === selected) testResult = result;
      running = false;
      if (active === 'lab') {
        render();
        $('.challenge .result')?.scrollIntoView({
          block: 'nearest',
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        });
      }
      return;
    }
    case 'run': {
      const next = await loadRun();
      if (!next && runState?.available) runState = { ...runState, busy: false, disconnected: true };
      else runState = next;
      missedPolls = 0;
      runPane();
      updateSession();
      return;
    }
    case 'start':
      return launch(id, flag === 'new');
    case 'use':
      return use(runState?.evidence);
    case 'switch':
      return use(original);
  }
}
document.addEventListener('click', (event) => {
  const b = event.target.closest('[data-action]');
  if (b?.dataset.action === 'skip') event.preventDefault();
  if (b) go(b);
});
document.addEventListener('keydown', (event) => {
  if (['Enter', ' '].includes(event.key) && event.target.matches('tr[data-action]')) {
    event.preventDefault();
    go(event.target);
  }
});
document.addEventListener('input', (event) => {
  if (['orders', 'controls', 'approved', 'executions', 'revised'].includes(event.target.id)) {
    resetFileCheck();
    if ($('#signed')) $('#signed').innerHTML = signedPanel();
  }
  if (event.target.id === 'revised') {
    revisedNav = event.target.value;
    $('#report').innerHTML = reconciliationReport();
  }
  if (['orders', 'controls', 'approved', 'executions'].includes(event.target.id)) {
    files[event.target.id] = event.target.value;
    $('#report').innerHTML = reconciliationReport();
    document
      .querySelectorAll('.scenarios button:not([data-action="sample:stellar"])')
      .forEach((node) => node.setAttribute('aria-pressed', 'false'));
  }
  if (event.target.id === 'search') {
    term = event.target.value;
    $('#matches').innerHTML = txRows();
  }
});
window.addEventListener('hashchange', () => {
  $('#walkthrough').close();
  closePane();
  render();
  if (active === 'overview' && !pendingChecks &&
      (!verified || verified.status !== 'verified' || Date.now() - Date.parse(verified.checkedAt) > 300000)) verify(false);
  updateSession();
  window.scrollTo(0, 0);
});
async function init() {
  try {
    original =
      globalThis.EXITPARITY_EVIDENCE ||
      (await fetch('./evidence.json', { cache: 'no-store' }).then((r) => r.json()));
    if (original.stage !== 'complete' || !original.contract) throw Error('Incomplete case');
    e = original;
    render();
    if (active === 'overview') verify(false);
    if (['127.0.0.1', 'localhost'].includes(location.hostname)) runState = await loadRun();
    updateSession();
  } catch (error) {
    console.error(error);
    main.innerHTML =
      '<section class="card sectionpad"><h1>Case unavailable</h1><p>A completed Testnet receipt is required. Run the demo or restore public/evidence.json, then reload this page.</p><a class="link" href="./">Reload</a></section>';
  }
}
init();

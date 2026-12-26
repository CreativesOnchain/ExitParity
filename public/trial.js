import { makeCase, pick, shuffled } from './trial-cases.js';

const el = (id) => document.getElementById(id),
  val = (id) => el(id).value.trim() || 'No answer';
function show(panel) {
  for (const id of ['intro', 'trialArea', 'feedback', 'results']) el(id).hidden = id !== panel;
  window.scrollTo(0, 0);
  el(panel).querySelector('h1,h2')?.focus({ preventScroll: true });
}
const roundModes = pick(2) ? [true, false] : [false, true];
const plan = roundModes.flatMap((assisted) =>
  shuffled(['clean', 'pair', 'swap', 'shared']).map((kind) => ({ kind, assisted })),
);
const labels = {
  clean: 'Files match',
  pair: 'Missing orders',
  swap: 'Wrong recipient',
  shared: 'Shared omission',
  unsure: 'Unsure',
};
const answers = [];
const renderTable = (title, lines) =>
  `<section><h2>${title}</h2><div class="scroll"><table><thead><tr><th>ID</th><th>Client</th><th>Side</th><th>Units</th></tr></thead><tbody>${lines.map((r) => `<tr><td>${r.id}</td><td>${r.customer}${r.route === 'direct' ? ' · direct' : ''}</td><td>${r.side}</td><td>${r.units}</td></tr>`).join('')}</tbody></table></div></section>`;
function draw() {
  const i = answers.length,
    { kind, assisted } = plan[i];
  const { locked, reference, rows, count, gross, totals, check, sellers, csv } = makeCase(kind, i);
  const message = assisted
    ? check.ok
      ? 'The submitted totals and each order agree.'
      : [...check.issues, ...check.differences].join(' ')
    : 'Review the records yourself. No checker output for this case.';
  el('trialArea').innerHTML =
    `<div class="bar"><span class="tag">Review ${i + 1} / 8</span><small>${assisted ? 'With ExitParity' : 'Unaided review'}</small></div><div id="progress"><div style="width:${(100 * (i + 1)) / 8}%"></div></div>
  <h1 tabindex="-1">Check the broker orders</h1><p class="sm">Broker totals · ${count} sell / ${count} buy · ${gross} units each side · 0 net · NAV 96.45</p>
  <div class="cols">${renderTable('Incoming', rows)}${renderTable('Reference', reference)}${renderTable('Execution journal', locked)}</div>
  <div class="box sm ${assisted ? '' : 'faded'}">${message}</div>
  <fieldset><legend>What did you find in the incoming file?</legend><div class="choices">${Object.entries(
    labels,
  )
    .map(
      ([key, label]) =>
        `<label><input type="radio" name="verdict" value="${key}"> ${label}</label>`,
    )
    .join('')}</div></fieldset>
  <fieldset><legend>Who are the two broker sellers in the execution journal?</legend><div class="choices">${['P1', 'P2', 'P3', 'P4'].map((id) => `<label><input type="checkbox" name="who" value="${id}"> ${id}</label>`).join('')}</div></fieldset>
  <div class="actions"><button class="main" id="confirm" disabled>Confirm review →</button><small id="tip">Choose one finding and two sellers.</small></div>
  <details style="margin-top:18px"><summary>Inspect fictional CSV files</summary>${[
    ['Broker orders', csv(rows)],
    ['Broker totals', totals],
    ['Reference', csv(reference)],
    ['Execution journal', csv(locked)],
  ]
    .map(
      ([k, s]) =>
        `<label>${k}<textarea readonly rows="${s.split('\n').length}">${s}</textarea></label>`,
    )
    .join('')}</details>`;
  show('trialArea');
  const finding = () => document.querySelector('input[name="verdict"]:checked')?.value;
  const who = () =>
    Array.from(document.querySelectorAll('input[name="who"]:checked'), (x) => x.value).sort();
  const update = () => {
    const enough = who().length === 2;
    el('confirm').disabled = !enough || !finding();
    el('tip').hidden = !el('confirm').disabled;
    document
      .querySelectorAll('input[name="who"]')
      .forEach((x) => (x.disabled = enough && !x.checked));
  };
  el('trialArea').onchange = update;
  const start = performance.now();
  el('confirm').onclick = () => {
    if (!finding() || who().length !== 2) return;
    const seconds = Math.round((performance.now() - start) / 100) / 10;
    answers.push({
      assisted,
      kind,
      response: finding(),
      sellers,
      chosen: who(),
      seconds,
      correct: finding() === kind && who().join() === sellers.join(),
      reference: csv(reference),
      journal: csv(locked),
      incoming: csv(rows),
      totals,
    });
    if (answers.length === 8) show('feedback');
    else draw();
  };
}
const sync = () => {
  el('start').disabled = !el('role').value || !el('experience').value;
};
el('experience').onchange = el('role').onchange = sync;
sync();
el('start').onclick = draw;
el('finish').onclick = () => {
  let report = [
    'ExitParity / v2 / private feedback / ' + new Date().toISOString(),
    'Fictional records. Self-reported role. No quote or attribution permission.',
    'Role • ' + val('role'),
    'Experience • ' + val('experience'),
    'Prior control • ' + val('baseline'),
    '',
  ];
  let summary = '';
  for (const mode of [false, true]) {
    const a = answers.filter((x) => x.assisted === mode),
      times = a.map((x) => x.seconds).sort((a, b) => a - b);
    const wrong = a.filter((x) => x.response === 'clean' && x.kind !== 'clean').length;
    const holds = a.filter(
      (x) => x.kind === 'clean' && ['swap', 'pair', 'shared'].includes(x.response),
    ).length;
    const missed = a.reduce((s, x) => s + x.sellers.filter((y) => !x.chosen.includes(y)).length, 0);
    const line = `${mode ? 'With checker' : 'Unaided'} • ${a.filter((x) => x.correct).length}/4 fully correct • ${((times[1] + times[2]) / 2).toFixed(2)}s median • ${wrong} false matches • ${holds} false holds • ${missed} missed sellers • ${a.filter((x) => x.response === 'unsure').length} unsure`;
    report.push(line);
    summary += '<p>' + line + '</p>';
  }
  el('scores').innerHTML =
    `<div class="box">${summary}</div><div class="scroll"><table><thead><tr><th>Case</th><th>Finding</th><th>Your choice</th><th>Sellers</th><th>You chose</th><th>Seconds</th></tr></thead><tbody>${answers.map((a, i) => `<tr><td>${i + 1} · ${a.assisted ? 'assisted' : 'unaided'}</td><td>${labels[a.kind]}</td><td>${labels[a.response]}</td><td>${a.sellers.join(', ')}</td><td>${a.chosen.join(', ')}</td><td>${a.seconds}</td></tr>`).join('')}</tbody></table></div>`;
  report.push(
    '',
    'Independent evidence • ' + val('gap'),
    'Current controls • ' + val('use'),
    'Objection • ' + val('objection'),
    'Next step • ' + val('nextstep'),
    'Conditions • ' + val('conditions'),
    '',
    'Session detail with fictional trades',
    JSON.stringify(answers, null, 2),
  );
  el('reporttext').value = report.join('\n');
  el('actionStatus').textContent = '';
  show('results');
};
el('amend').onclick = () => show('feedback');
el('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(el('reporttext').value);
    el('actionStatus').textContent = 'Response copied.';
  } catch {
    el('reporttext').select();
    el('actionStatus').textContent = 'Press Ctrl+C or ⌘C to copy.';
  }
};
el('save').onclick = () => {
  const url = URL.createObjectURL(
    new Blob([el('reporttext').value], { type: 'text/plain;charset=utf-8' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ExitParity-private-response.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};

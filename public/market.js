import { observations as data } from './observations.js';

const el = (id) => document.getElementById(id);
const code = el('class'),
  day = el('day'),
  amb = el('amb');
for (const [select, col] of [
  [code, 1],
  [day, 0],
])
  for (const v of [...new Set(data.map((r) => r[col]))].sort()) select.add(new Option(v, v));
const group = (r) => [r[1], r[2], r[4]].join('/');
const multi = new Set(
  data.filter((x) => data.some((y) => group(y) === group(x) && x[5] !== y[5])).map(group),
);
const money = (n) =>
  (Number(n) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function render() {
  const filtered = data.filter(
    (r) =>
      (!code.value || r[1] === code.value) &&
      (!day.value || r[0] === day.value) &&
      (!amb.checked || multi.has(group(r))),
  );
  el('total').textContent =
    filtered.length +
    ' of 231 rows · ' +
    filtered.filter((r) => multi.has(group(r))).length +
    ' with ambiguous original prices';
  el('rows').innerHTML = filtered
    .map(
      (r) =>
        '<tr><td>' +
        r[0] +
        '</td><td>' +
        r[1] +
        ' · ' +
        r[2] +
        '</td><td>' +
        money(r[4]) +
        (multi.has(group(r)) ? ' *' : '') +
        '</td>' +
        r
          .slice(5, 9)
          .map((x) => '<td>' + money(x) + '</td>')
          .join('') +
        '<td><a href="https://www.cnmv.es/webservices/verdocumento/ver?e=ffH3VuEGTwKvlnX8OMS12rojc5caDaczWitwUsYwRmRQSRh0dt1K2vXNhAR3mLSV#page=' +
        r[3] +
        '" target="_blank" rel="noopener">p. ' +
        r[3] +
        '</a></td></tr>',
    )
    .join('');
  el('rows').closest('.scroll').scrollTop = 0;
}
for (const sel of [amb, code, day]) sel.onchange = render;
el('clear').onclick = () => {
  code.value = day.value = '';
  amb.checked = false;
  render();
};
render();

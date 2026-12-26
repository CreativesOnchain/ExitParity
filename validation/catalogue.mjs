// Read-only public catalogue compatibility probe. Node 20+, no credentials.
// Default reads the archived projection. --live prints the current public projection.
// --from PATH accepts a local directory with pub-funds.json and pub-classes.json.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { reconcile, reconciliationSamples as samples } from '../public/reconcile.js';
const read = f=>JSON.parse(readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const project = (funds,classes)=>classes.map(c=>{
  const fund=funds.find(f=>f.id===c.fundId);
  assert(fund, 'Missing fund for '+c.symbol);
  return {symbol:c.symbol,isin:c.isin,currency:c.currency,fund:fund.slug,execution:fund.executionMethod,
    navDecimals:c.navDecimals,shareDecimals:c.shareDecimals,stellar:c.tokens.some(t=>t.network==='Stellar')};
}).sort((a,b)=>a.isin.localeCompare(b.isin));
async function get(suffix) {
  const r=await fetch('https://public-api.spiko.io/v0/'+suffix,{signal:AbortSignal.timeout(20000)});
  if(!r.ok)throw Error('Public API returned '+r.status);
  return r.json();
}
const flag=process.argv[2];
const rows=flag==='--live' ? project(...await Promise.all(['funds/','share-classes'].map(get))) :
  flag==='--from' ? project(...['pub-funds.json','pub-classes.json'].map(f=>read(join(process.argv[3],f)))) :
  read(new URL('catalogue.json',import.meta.url));
if(flag)console.log(JSON.stringify(rows,null,2));
const onStellar=rows.filter(r=>r.stellar);
const precision=rows.filter(r=>r.navDecimals===6 && r.shareDecimals===5);
const funds=new Set(rows.map(r=>r.fund));
const methods=new Set(rows.map(r=>r.execution));
const totals=[rows.length,funds.size,onStellar.length,precision.length,methods.size];
if(!flag) assert.deepEqual(totals,[14,5,11,14,2]);
console.error('Classes / funds / listing Stellar / six NAV and five share decimals / methods', totals);
// Synthetic balanced fixture, no fund positions, clients or provider orders.
const {orders, controls, approved, executions} = samples.fractional;
const match = reconcile(orders, controls, approved, executions);
assert.equal(match.status, 'ready');
assert.equal(match.metrics.nav, '1.123456');
assert.equal(match.metrics.salesUnits, '14000.00001');
assert.equal(match.metrics.netUnits, 0);
const imbalance = orders.replace('buy,10000.00001', 'buy,10000.00002');
const off = reconcile(imbalance, controls, approved, executions);
assert.equal(off.status, 'controls_failed');
assert.equal(off.metrics.netUnits, '0.00001');
const tooPrecise = orders.replace('10000.00001', '10000.000001');
assert.equal(reconcile(tooPrecise, controls, approved, executions).status, 'invalid');
console.error('Six-place price and five-place quantities accepted. Excess precision and one-atom imbalance refused.');

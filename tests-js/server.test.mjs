import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.mjs';
import { once } from 'node:events';
test('only static assets and authenticated local Testnet runs are exposed', async (t) => {
  const server = createApp();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const get = (path, opts) => fetch(base + path, opts);
  assert.equal((await get('/')).status, 200);
  for (const url of [
    '/.local/session.private.json',
    '/..%2f.env',
    '/.git/config',
    '/package.json',
    '/scripts/testnet.mjs',
  ])
    assert.equal((await get(url)).status, 404);
  const run = await (await get('/api/run')).json();
  assert.equal(run.busy, false);
  for (const headers of [
    {},
    { origin: base },
    { origin: 'https://invalid.example', 'x-exitparity': run.csrf },
  ])
    assert.equal((await get('/api/run?stage=setup', { method: 'POST', headers })).status, 403);
  assert.equal(
    (
      await get('/api/run?stage=invalid', {
        method: 'POST',
        headers: { origin: base, 'x-exitparity': run.csrf },
      })
    ).status,
    400,
  );
});

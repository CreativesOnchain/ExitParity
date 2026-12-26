import { createServer } from 'node:http';
import { readFile, mkdir, stat } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { join, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = fileURLToPath(new URL('.', import.meta.url));
const formats = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
};
const json = (res, code, value) => {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
};
const stages = ['setup', 'close', 'correct', 'fund', 'ada', 'block', 'retry', 'complete'];
const canRead = async (path) =>
  stat(path).then(
    (s) => s.isFile(),
    () => false,
  );

export function createApp({ readOnly = false, privateDir = join(root, '.local', 'sessions') } = {}) {
  const csrf = randomBytes(24).toString('hex');
  let current = null;
  let busy = false;
  async function snapshot() {
    if (!current) return { available: !readOnly, csrf, busy: false };
    const { output, stage, error, started } = current;
    const evidence = await readFile(output, 'utf8')
      .then((s) => JSON.parse(s))
      .catch(() => null);
    return { available: !readOnly, csrf, busy, stage, error, started, evidence };
  }
  async function run(stage, fresh) {
    await mkdir(privateDir, { recursive: true, mode: 0o700 });
    if (fresh || !current) {
      const id = randomBytes(12).toString('hex');
      current = {
        state: join(privateDir, id + '.private.json'),
        output: join(privateDir, id + '.public.json'),
      };
    }
    const run = current;
    Object.assign(run, { stage, error: null, started: new Date().toISOString() });
    const child = spawn(
      process.execPath,
      ['scripts/testnet.mjs', '--state', run.state, '--out', run.output, '--stage', stage],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        cwd: root,
      },
    );
    let tail = '';
    const collect = (chunk) => {
      tail = (tail + String(chunk)).slice(-5000);
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', () => {
      run.error = 'Could not start the local Testnet runner.';
      busy = false;
    });
    child.on('close', (code) => {
      if (code !== 0) {
        // Never send raw runner output, local paths or environment variables to the browser.
        const reason = /friendbot|429|rate.limit/i.test(tail)
          ? 'Faucet or service rate limit. Wait, then resume.'
          : /wasm|ENOENT|Cannot find package/i.test(tail)
            ? 'Check installed dependencies and the contract build.'
            : /fetch failed|network|ECONN|ENOTFOUND|timed out|timeout/i.test(tail)
              ? 'Check network access to Stellar Testnet and resume.'
              : 'The runner stopped before verification. Resume this session or run the CLI for diagnostics.';
        run.error = reason;
        console.error('Testnet run stopped at', stage, reason);
      }
      busy = false;
    });
  }

  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; connect-src 'self' https://soroban-testnet.stellar.org https://horizon-testnet.stellar.org; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
    const host = req.headers.host;
    const port = req.socket.localPort;
    if (!['127.0.0.1:' + port, 'localhost:' + port].includes(host))
      return json(res, 403, { error: 'Local use only' });
    try {
      const url = new URL(req.url, 'http://' + host);
      if (url.pathname === '/api/run') {
        if (req.headers.origin && req.headers.origin !== 'http://' + host)
          return json(res, 403, { error: 'Origin mismatch' });
        if (req.method === 'GET') return json(res, 200, await snapshot());
        if (
          req.method !== 'POST' ||
          readOnly ||
          req.headers.origin !== 'http://' + host ||
          req.headers['x-exitparity'] !== csrf
        )
          return json(res, 403, { error: 'Reload this page from the local ExitParity server.' });
        const stage = url.searchParams.get('stage');
        if (!stages.includes(stage)) return json(res, 400, { error: 'Invalid stage' });
        if (busy) return json(res, 409, { error: 'A Testnet session is already running.' });
        if (
          !(await canRead(join(root, 'scripts', 'testnet.mjs'))) ||
          !(await canRead(join(root, 'node_modules', '@stellar', 'stellar-sdk', 'package.json')))
        )
          return json(res, 400, {
            error: 'Install the locked dependencies before starting a new session.',
          });
        if (busy) return json(res, 409, { error: 'A Testnet session is already running.' });
        busy = true;
        try {
          await run(stage, url.searchParams.get('new') === 'yes');
        } catch {
          busy = false;
          return json(res, 500, { error: 'Cannot start a local session.' });
        }
        return json(res, 202, await snapshot());
      }
      if (!['GET', 'HEAD'].includes(req.method)) return json(res, 405, { error: 'Invalid method' });
      const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      if (!/^(vendor\/)?[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name) || !formats[extname(name)])
        throw Error();
      const data = await readFile(join(root, 'public', name));
      res.writeHead(200, { 'Content-Type': formats[extname(name)], 'Content-Length': data.length });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch {
      json(res, 404, { error: 'Missing resource' });
    }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 4786);
  createApp({ readOnly: process.argv.includes('--read-only') }).listen(port, '127.0.0.1', () =>
    console.log('ExitParity   http://127.0.0.1:' + port),
  );
}
